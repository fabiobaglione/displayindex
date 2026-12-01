import fs from 'node:fs';
import path from 'node:path';
import type {
  BacklightType,
  CatalogMonitor,
  MonitorSpecDetails,
  SpecCoverage,
} from '../src/types/monitor.ts';

// GetDeals.php (the catalog feed) only exposes panel_type. The per-SKU endpoint used by
// monitor.deals' own product page also carries panel_details and dimming_zones, which is the
// only upstream signal that distinguishes Mini LED backlights from plain IPS/VA LCDs.
const MONITOR_DEALS_SKU_ENDPOINT = 'https://monitor.deals/data/GetSku.php';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const SPEC_CACHE_PATH = path.resolve(DATA_DIR, 'spec-cache.json');
const SPEC_TTL_MS = 7 * 24 * 60 * 60 * 1000; // specs rarely change
const SPEC_MISSING_TTL_MS = 24 * 60 * 60 * 1000;
const SPEC_FETCH_TIMEOUT_MS = 6000;
const SPEC_CONCURRENCY = 6;
const MAX_CONSECUTIVE_FAILURES = 5;
const FAILURE_BACKOFF_MS = 5 * 60 * 1000;
const PERSIST_EVERY = 20;
// Full-array backlights with this many zones are Mini LED in practice even when the upstream
// panel_details omits the "Mini-LED Backlight" tag (e.g. KTC M27T6S, 1152 zones).
const MINI_LED_MIN_ZONES = 500;
const MINI_LED_PATTERN = /mini[\s-]*led/i;
const MAX_FIELD_LENGTH = 200;

interface SpecCacheEntry {
  fetchedAt: string;
  /** null when monitor.deals has no detail record for the SKU. */
  specs: MonitorSpecDetails | null;
}

interface SpecCacheFile {
  entries: Record<string, SpecCacheEntry>;
}

type SpecFetchResult =
  | { status: 'ok'; specs: MonitorSpecDetails }
  | { status: 'missing' }
  | { status: 'failed' };

let cacheState: SpecCacheFile = { entries: {} };
let cacheLoaded = false;
let syncPromise: Promise<void> | null = null;
let lastFailedSyncAt = 0;

function loadSpecCache(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (!fs.existsSync(SPEC_CACHE_PATH)) return;
    const parsed = JSON.parse(fs.readFileSync(SPEC_CACHE_PATH, 'utf-8')) as Partial<SpecCacheFile>;
    if (parsed.entries && typeof parsed.entries === 'object') {
      cacheState = { entries: parsed.entries };
    }
  } catch (err) {
    console.warn('[specs] Could not parse spec cache file, starting clean:', err);
    cacheState = { entries: {} };
  }
}

function persistSpecCache(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmpPath = `${SPEC_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(cacheState, null, 2), 'utf-8');
    fs.renameSync(tmpPath, SPEC_CACHE_PATH);
  } catch (err) {
    console.error('[specs] Failed to persist spec cache:', err);
  }
}

function cleanField(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, MAX_FIELD_LENGTH) : null;
}

export function classifyBacklight(
  panelDetails: string | null,
  dimmingZonesLabel: string | null
): { backlight: BacklightType | null; dimmingZones: number | null } {
  const details = panelDetails ?? '';
  const zonesLabel = dimmingZonesLabel ?? '';
  const zonesMatch = zonesLabel.match(/(\d[\d.,]*)\s*(?:edge[\s-]*lit\s*)?zones?/i);
  const zones = zonesMatch ? Number(zonesMatch[1].replace(/[.,]/g, '')) : null;
  const dimmingZones = zones !== null && Number.isFinite(zones) ? zones : null;

  if (/self[\s-]*lit|oled/i.test(zonesLabel) || /oled/i.test(details)) {
    return { backlight: 'self_emissive', dimmingZones: null };
  }
  if (MINI_LED_PATTERN.test(details) || MINI_LED_PATTERN.test(zonesLabel)) {
    return { backlight: 'mini_led', dimmingZones };
  }
  if (/no\s+local\s+dimming/i.test(zonesLabel)) {
    return { backlight: 'none', dimmingZones: 0 };
  }
  if (/edge/i.test(zonesLabel)) {
    return { backlight: 'edge_lit', dimmingZones };
  }
  if (dimmingZones !== null) {
    return {
      backlight: dimmingZones >= MINI_LED_MIN_ZONES ? 'mini_led' : 'full_array',
      dimmingZones,
    };
  }
  return { backlight: null, dimmingZones: null };
}

function parseSpecPayload(payload: unknown, sku: string): MonitorSpecDetails | null {
  const rows = Array.isArray(payload) ? payload : payload ? [payload] : [];
  const objects = rows.filter(
    (row): row is Record<string, unknown> => Boolean(row) && typeof row === 'object'
  );
  const row =
    objects.find((item) => typeof item.sku === 'string' && item.sku.toLowerCase() === sku.toLowerCase()) ??
    objects[0];
  if (!row) return null;

  const panelDetails = cleanField(row.panel_details);
  const dimmingZonesLabel = cleanField(row.dimming_zones);
  const { backlight, dimmingZones } = classifyBacklight(panelDetails, dimmingZonesLabel);

  return {
    panelDetails,
    subpixel: cleanField(row.subpixel),
    dimmingZonesLabel,
    dimmingZones,
    backlight,
    hdrRating: cleanField(row.hdr_rating),
    coating: cleanField(row.coating),
    curve: cleanField(row.curve),
  };
}

async function fetchMonitorSpecs(sku: string): Promise<SpecFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SPEC_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`${MONITOR_DEALS_SKU_ENDPOINT}?sku=${encodeURIComponent(sku)}`, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://monitor.deals/',
      },
      signal: controller.signal,
    });
    if (!res.ok) return { status: 'failed' };
    const specs = parseSpecPayload(await res.json(), sku);
    return specs ? { status: 'ok', specs } : { status: 'missing' };
  } catch {
    return { status: 'failed' };
  } finally {
    clearTimeout(timer);
  }
}

function isEntryFresh(entry: SpecCacheEntry | undefined, now: number): boolean {
  if (!entry) return false;
  const age = now - Date.parse(entry.fetchedAt);
  return Number.isFinite(age) && age < (entry.specs ? SPEC_TTL_MS : SPEC_MISSING_TTL_MS);
}

/** Returns cached specs even when stale: old specs beat no specs for classification. */
export function getCachedSpecs(sku: string): MonitorSpecDetails | null {
  loadSpecCache();
  return cacheState.entries[sku]?.specs ?? null;
}

export function getSpecCoverage(monitors: CatalogMonitor[]): SpecCoverage {
  loadSpecCache();
  let loaded = 0;
  let unknown = 0;
  for (const monitor of monitors) {
    const entry = cacheState.entries[monitor.sku];
    if (entry?.specs) loaded += 1;
    if (!entry) unknown += 1;
  }
  // Only report pending while a sync can still fill in never-seen SKUs; stale refreshes are silent.
  return { loaded, total: monitors.length, pending: syncPromise !== null && unknown > 0 };
}

/**
 * Fetches detail specs for every SKU that is missing or stale. Concurrent callers share one
 * sync; a run that cannot reach monitor.deals backs off instead of retrying on every request.
 */
export function ensureMonitorSpecs(monitors: CatalogMonitor[]): Promise<void> {
  loadSpecCache();
  if (syncPromise) return syncPromise;

  const now = Date.now();
  if (now - lastFailedSyncAt < FAILURE_BACKOFF_MS) return Promise.resolve();

  // Never-seen SKUs first so a fresh install classifies the catalog as fast as possible.
  const queue = monitors
    .filter((monitor) => !isEntryFresh(cacheState.entries[monitor.sku], now))
    .sort((a, b) => {
      const missingA = cacheState.entries[a.sku] ? 1 : 0;
      const missingB = cacheState.entries[b.sku] ? 1 : 0;
      return missingA - missingB || a.sortRank - b.sortRank;
    })
    .map((monitor) => monitor.sku);
  if (queue.length === 0) return Promise.resolve();

  syncPromise = (async () => {
    let cursor = 0;
    let consecutiveFailures = 0;
    let succeeded = 0;
    let unsaved = 0;
    let aborted = false;

    const worker = async () => {
      while (!aborted && cursor < queue.length) {
        const sku = queue[cursor++];
        const result = await fetchMonitorSpecs(sku);
        if (result.status === 'failed') {
          consecutiveFailures += 1;
          if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) aborted = true;
          continue;
        }
        consecutiveFailures = 0;
        succeeded += 1;
        cacheState.entries[sku] = {
          fetchedAt: new Date().toISOString(),
          specs: result.status === 'ok' ? result.specs : null,
        };
        unsaved += 1;
        if (unsaved >= PERSIST_EVERY) {
          unsaved = 0;
          persistSpecCache();
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(SPEC_CONCURRENCY, queue.length) }, () => worker())
    );

    if (unsaved > 0) persistSpecCache();
    if (aborted || succeeded === 0) {
      lastFailedSyncAt = Date.now();
      console.warn(
        `[specs] monitor.deals detail sync stopped early (${succeeded}/${queue.length} fetched); retrying in ${FAILURE_BACKOFF_MS / 60000} min.`
      );
    }
  })()
    .catch((err) => {
      lastFailedSyncAt = Date.now();
      console.error('[specs] Detail sync crashed:', err);
    })
    .finally(() => {
      syncPromise = null;
    });

  return syncPromise;
}
