import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import {
  buildFacets,
  filterAndSortMonitors,
  getCatalog,
  withDisplayTechnology,
} from './server/catalog.ts';
import { ensureMonitorSpecs, getSpecCoverage } from './server/monitorSpecs.ts';
import {
  clearCache,
  getCachedPrice,
  getCacheSummary,
  getOrFetchMonitorPrice,
  listAllCachedEntries,
  setCacheTtlHours,
} from './server/priceService.ts';
import type { SearchFilters, SortOption } from './src/types/monitor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number.parseInt(process.env.PORT ?? '', 10) || 3000;
// Loopback by default: the API has no auth, so exposing it is an explicit opt-in (HOST=0.0.0.0).
const HOST = process.env.HOST?.trim() || '127.0.0.1';
// /api/catalog waits this long for monitor.deals detail specs before answering with partial
// coverage; the client re-polls while specCoverage.pending is true.
const SPEC_WAIT_MS = 2500;
// Each price fetch fans out to four retailer sites; cap it per client so the host IP is not banned.
const PRICE_FETCH_WINDOW_MS = 60_000;
const PRICE_FETCH_MAX_PER_WINDOW = 30;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

const priceFetchHits = new Map<string, { windowStart: number; count: number }>();

function takePriceFetchSlot(clientKey: string): number {
  const now = Date.now();
  for (const [key, entry] of priceFetchHits) {
    if (now - entry.windowStart >= PRICE_FETCH_WINDOW_MS) priceFetchHits.delete(key);
  }
  const entry = priceFetchHits.get(clientKey);
  if (!entry) {
    priceFetchHits.set(clientKey, { windowStart: now, count: 1 });
    return 0;
  }
  if (entry.count >= PRICE_FETCH_MAX_PER_WINDOW) {
    return Math.ceil((entry.windowStart + PRICE_FETCH_WINDOW_MS - now) / 1000);
  }
  entry.count += 1;
  return 0;
}

async function waitForSpecs(promise: Promise<void>, timeoutMs: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    promise,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}

const ALLOWED_SORTS = new Set<SortOption>([
  'best_it_price',
  'amazon_price',
  'mediaworld_price',
  'unieuro_price',
  'euronics_price',
  'refresh_desc',
  'size_desc',
  'deals_rank',
]);

function sanitizeStringArray(input: unknown, maxItems = 30): string[] {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .slice(0, maxItems)
    .map((item) => item.trim().slice(0, 80));
}

function sanitizeNumberArray(input: unknown, maxItems = 20): number[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((item) => Number(item))
    .filter((num) => Number.isFinite(num) && num > 0 && num < 1000)
    .slice(0, maxItems);
}

function parseSearchFilters(body: unknown): SearchFilters {
  const b = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const sortRaw = typeof b.sortBy === 'string' ? (b.sortBy as SortOption) : 'deals_rank';
  const minRefreshRaw =
    b.minRefresh !== null && b.minRefresh !== undefined && b.minRefresh !== ''
      ? Number(b.minRefresh)
      : null;
  const maxPriceRaw =
    b.maxPriceEur !== null && b.maxPriceEur !== undefined && b.maxPriceEur !== ''
      ? Number(b.maxPriceEur)
      : null;

  return {
    query: typeof b.query === 'string' ? b.query.trim().slice(0, 120) : '',
    panels: sanitizeStringArray(b.panels, 10),
    technologies: sanitizeStringArray(b.technologies, 10),
    resolutions: sanitizeStringArray(b.resolutions, 12),
    sizes: sanitizeNumberArray(b.sizes, 12),
    brands: sanitizeStringArray(b.brands, 30),
    minRefresh:
      minRefreshRaw !== null && Number.isFinite(minRefreshRaw) && minRefreshRaw > 0
        ? minRefreshRaw
        : null,
    maxPriceEur:
      maxPriceRaw !== null && Number.isFinite(maxPriceRaw) && maxPriceRaw > 0
        ? maxPriceRaw
        : null,
    recommended: sanitizeStringArray(b.recommended, 5),
    sortBy: ALLOWED_SORTS.has(sortRaw) ? sortRaw : 'deals_rank',
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  // 1. Live monitor.deals catalog metadata & facets
  app.get('/api/catalog', async (req, res) => {
    try {
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const catalog = await getCatalog(forceRefresh);
      const specSync = ensureMonitorSpecs(catalog.monitors);
      // Only block when some SKUs have never been classified; stale refreshes stay in the background.
      if (getSpecCoverage(catalog.monitors).pending) {
        await waitForSpecs(specSync, SPEC_WAIT_MS);
      }
      const facets = buildFacets(catalog.monitors, getCachedPrice);
      res.json({
        total: catalog.monitors.length,
        syncedAt: catalog.syncedAt,
        sourceUrl: 'https://monitor.deals/',
        facets,
        cacheSummary: getCacheSummary(),
        specCoverage: getSpecCoverage(catalog.monitors),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load monitor.deals catalog';
      res.status(502).json({ error: msg });
    }
  });

  // 2. Search monitors from monitor.deals using structured filters + attach cached IT prices
  app.post('/api/search', async (req, res) => {
    try {
      const filters = parseSearchFilters(req.body);
      const catalog = await getCatalog(false);
      const monitors = filterAndSortMonitors(catalog.monitors, filters, getCachedPrice);

      res.json({
        totalMatches: monitors.length,
        syncedAt: catalog.syncedAt,
        monitors,
        cacheSummary: getCacheSummary(),
        specCoverage: getSpecCoverage(catalog.monitors),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to search monitors';
      res.status(500).json({ error: msg });
    }
  });

  // 3. Fetch & cache Amazon.it, MediaWorld.it, Unieuro.it, and Euronics.it prices for up to 6 monitor SKUs per batch
  app.post('/api/prices/fetch', async (req, res) => {
    const retryAfter = takePriceFetchSlot(req.ip ?? 'unknown');
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      res.status(429).json({ error: `Too many price lookups. Try again in ${retryAfter} s.` });
      return;
    }
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
        string,
        unknown
      >;
      const rawSkus = sanitizeStringArray(body.skus, 6);
      const forceRefresh = body.forceRefresh === true;

      if (rawSkus.length === 0) {
        res.status(400).json({ error: 'Provide at least one valid monitor SKU.' });
        return;
      }

      const catalog = await getCatalog(false);
      const bySku = new Map(catalog.monitors.map((m) => [m.sku, m]));

      // Only allow SKUs that actually exist in the monitor.deals catalog
      const validMonitors = rawSkus
        .map((sku) => bySku.get(sku))
        .filter((m): m is NonNullable<typeof m> => Boolean(m));

      if (validMonitors.length === 0) {
        res.status(404).json({ error: 'None of the requested monitor SKUs exist in the catalog.' });
        return;
      }

      // Fetch concurrently (max 3 parallel calls per batch)
      const results = await Promise.all(
        validMonitors.map(async (monitor) => {
          const { record, fromCache } = await getOrFetchMonitorPrice(monitor, forceRefresh);
          return { sku: monitor.sku, record, fromCache };
        })
      );

      res.json({
        results,
        cacheSummary: getCacheSummary(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to fetch Italian retail prices';
      res.status(500).json({ error: msg });
    }
  });

  // 4. Inspect cached Italian retail prices
  app.get('/api/cache', async (_req, res) => {
    try {
      const catalog = await getCatalog(false);
      const catalogBySku = new Map(catalog.monitors.map((m) => [m.sku, m]));
      res.json({
        summary: getCacheSummary(),
        entries: listAllCachedEntries(catalogBySku).map((entry) => ({
          ...entry,
          monitor: entry.monitor ? withDisplayTechnology(entry.monitor, entry) : null,
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to read cache';
      res.status(500).json({ error: msg });
    }
  });

  // 5. Update cache TTL hours
  app.patch('/api/cache/config', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const ttlHours = Number(body.ttlHours);
    if (!Number.isFinite(ttlHours) || ttlHours < 1 || ttlHours > 168) {
      res.status(400).json({ error: 'ttlHours must be a number between 1 and 168.' });
      return;
    }
    const summary = setCacheTtlHours(ttlHours);
    res.json({ summary });
  });

  // 6. Clear all cache or a single SKU
  app.delete('/api/cache', (_req, res) => {
    const summary = clearCache();
    res.json({ summary });
  });

  app.delete('/api/cache/:sku', (req, res) => {
    const sku = String(req.params.sku ?? '').replace(/[^a-zA-Z0-9\-_]/g, '');
    if (!sku) {
      res.status(400).json({ error: 'Invalid SKU.' });
      return;
    }
    const summary = clearCache(sku);
    res.json({ summary });
  });

  // 7. Strictly allowlisted monitor thumbnail proxy (prevents hotlink issues & blocks SSRF)
  app.get('/api/monitor-image', async (req, res) => {
    const rawPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (
      !rawPath.startsWith('/unopim/public/storage/product/') ||
      rawPath.includes('..') ||
      !/^[a-zA-Z0-9/_\-.]+$/.test(rawPath)
    ) {
      res.status(400).send('Invalid image path');
      return;
    }

    const upstreamUrl = new URL(rawPath, 'https://monitor.deals');
    if (upstreamUrl.hostname !== 'monitor.deals') {
      res.status(400).send('Disallowed host');
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(upstreamUrl.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 Chrome/126.0.0.0',
          Referer: 'https://monitor.deals/',
        },
        signal: controller.signal,
      });

      if (!upstream.ok) {
        res.status(404).send('Image unavailable');
        return;
      }

      const contentType = upstream.headers.get('content-type') ?? 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        res.status(415).send('Unsupported media type');
        return;
      }

      const declaredLength = Number(upstream.headers.get('content-length') ?? 0);
      if (declaredLength > MAX_IMAGE_BYTES) {
        res.status(502).send('Image too large');
        return;
      }
      const arrayBuffer = await upstream.arrayBuffer();
      if (arrayBuffer.byteLength > MAX_IMAGE_BYTES) {
        res.status(502).send('Image too large');
        return;
      }
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(Buffer.from(arrayBuffer));
    } catch {
      res.status(502).send('Failed to fetch thumbnail');
    } finally {
      clearTimeout(timer);
    }
  });

  // Mount Vite middleware in development, static dist/ in production
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, HOST, () => {
    console.log(`[DisplayIndex] Server listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[DisplayIndex] Fatal startup error:', err);
  process.exit(1);
});
