#!/usr/bin/env node
/**
 * Read-only end-to-end smoke test for the DisplayIndex HTTP API.
 *
 * Usage:
 *   npm run smoke
 *   npm run smoke -- http://localhost:3000
 *   BASE_URL=http://127.0.0.1:3000 npm run smoke
 *
 * It never triggers live store lookups (no real SKUs are fetched) and never mutates the cache,
 * so it is safe to run against a dev server at any time.
 */

const base = (process.argv[2] || process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const REQUEST_TIMEOUT_MS = 20_000;

let passed = 0;
const failures = [];

async function request(path, init = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${base}${path}`, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function json(path, init) {
  const res = await request(path, init);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* non-JSON body */
  }
  return { res, body };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function check(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ok   ${name}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    failures.push({ name, message });
    console.log(`  FAIL ${name}`);
    console.log(`       ${message}`);
  }
}

function postJson(path, body) {
  return json(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function main() {
  console.log(`DisplayIndex smoke test -> ${base}\n`);

  // Fail fast with a helpful message when the server is not running.
  try {
    const res = await request('/');
    assert(res.ok, `GET / returned HTTP ${res.status}`);
  } catch (err) {
    console.error(`Cannot reach ${base}. Start it with: bun run dev`);
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
    return;
  }

  await check('SPA shell is served at /', async () => {
    const res = await request('/');
    const html = await res.text();
    assert(res.ok, `HTTP ${res.status}`);
    assert(html.includes('id="root"'), 'index.html is missing the React root element');
  });

  await check('GET /api/catalog returns monitors, facets and cache summary', async () => {
    const { res, body } = await json('/api/catalog');
    assert(res.ok, `HTTP ${res.status}`);
    assert(typeof body?.total === 'number' && body.total > 0, 'total should be > 0');
    assert(Array.isArray(body?.facets?.brands), 'facets.brands is missing');
    assert(Array.isArray(body?.facets?.technologies), 'facets.technologies is missing');
    assert(Array.isArray(body?.facets?.resolutions), 'facets.resolutions is missing');
    assert(
      typeof body?.specCoverage?.loaded === 'number' &&
        typeof body?.specCoverage?.total === 'number' &&
        typeof body?.specCoverage?.pending === 'boolean',
      'specCoverage is missing or malformed'
    );
    assert(
      body?.cacheSummary && typeof body.cacheSummary.ttlHours === 'number',
      'cacheSummary.ttlHours is missing'
    );
  });

  await check('POST /api/search with empty filters returns monitor rows', async () => {
    const { res, body } = await postJson('/api/search', {});
    assert(res.ok, `HTTP ${res.status}`);
    assert(typeof body?.totalMatches === 'number', 'totalMatches is not a number');
    assert(Array.isArray(body?.monitors), 'monitors is not an array');
    for (const monitor of body.monitors) {
      assert(typeof monitor.sku === 'string' && monitor.sku.length > 0, 'monitor without sku');
      assert('pricing' in monitor, `monitor ${monitor.sku} has no pricing field`);
      assert(typeof monitor.fromCache === 'boolean', `monitor ${monitor.sku} has no fromCache flag`);
      assert(
        typeof monitor.displayTechnology === 'string' && monitor.displayTechnology.length > 0,
        `monitor ${monitor.sku} has no displayTechnology`
      );
      assert('specs' in monitor, `monitor ${monitor.sku} has no specs field`);
      if (monitor.specs?.backlight === 'mini_led') {
        assert(
          monitor.displayTechnology === 'Mini LED',
          `monitor ${monitor.sku} has a Mini LED backlight but displayTechnology=${monitor.displayTechnology}`
        );
      }
      if (monitor.specs?.backlight === 'none' || monitor.specs?.backlight === 'edge_lit') {
        assert(
          monitor.displayTechnology !== 'Mini LED',
          `monitor ${monitor.sku} has no FALD backlight but is labelled Mini LED`
        );
      }
    }
  });

  await check('POST /api/search rejects unknown sortBy silently (falls back)', async () => {
    const { res, body } = await postJson('/api/search', { sortBy: 'not_a_real_sort' });
    assert(res.ok, `HTTP ${res.status}`);
    assert(Array.isArray(body?.monitors), 'monitors is not an array');
  });

  await check('POST /api/search sanitizes hostile filter payloads', async () => {
    const { res, body } = await postJson('/api/search', {
      query: 'x'.repeat(500),
      panels: 'not-an-array',
      technologies: 'not-an-array',
      sizes: [0, -1, 'abc', 99999],
      maxPriceEur: -50,
      sortBy: 'deals_rank',
    });
    assert(res.ok, `HTTP ${res.status}`);
    assert(Array.isArray(body?.monitors), 'monitors is not an array');
  });

  await check('POST /api/prices/fetch rejects an empty sku list with 400', async () => {
    const { res } = await postJson('/api/prices/fetch', { skus: [] });
    assert(res.status === 400, `expected 400, got ${res.status}`);
  });

  await check('POST /api/prices/fetch rejects unknown SKUs with 404 (no live store call)', async () => {
    const { res, body } = await postJson('/api/prices/fetch', {
      skus: ['__smoke-test-not-a-real-sku__'],
    });
    assert(res.status === 404, `expected 404, got ${res.status}`);
    assert(typeof body?.error === 'string', 'missing error message');
  });

  await check('GET /api/cache returns summary and entries', async () => {
    const { res, body } = await json('/api/cache');
    assert(res.ok, `HTTP ${res.status}`);
    assert(Array.isArray(body?.entries), 'entries is not an array');
    assert(typeof body?.summary?.totalCached === 'number', 'summary.totalCached is missing');
    assert(
      typeof body?.summary?.unieuroFoundCount === 'number',
      'summary.unieuroFoundCount is missing'
    );
    assert(
      typeof body?.summary?.euronicsFoundCount === 'number',
      'summary.euronicsFoundCount is missing'
    );
  });

  await check('PATCH /api/cache/config rejects TTL outside 1..168', async () => {
    const tooBig = await json('/api/cache/config', {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ttlHours: 999 }),
    });
    assert(tooBig.res.status === 400, `expected 400 for 999h, got ${tooBig.res.status}`);
  });

  await check('GET /api/monitor-image blocks path traversal', async () => {
    const res = await request('/api/monitor-image?path=..%2F..%2Fetc%2Fpasswd');
    assert(res.status === 400, `expected 400, got ${res.status}`);
  });

  await check('GET /api/monitor-image blocks non-allowlisted paths', async () => {
    const res = await request('/api/monitor-image?path=%2Fetc%2Fpasswd');
    assert(res.status === 400, `expected 400, got ${res.status}`);
  });

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    console.log('\nFailures:');
    for (const failure of failures) console.log(`  - ${failure.name}: ${failure.message}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('Smoke test crashed:', err);
  process.exitCode = 1;
});
