import fs from 'node:fs';
import path from 'node:path';
import type {
  CatalogFacets,
  CatalogMonitor,
  DisplayTechnology,
  DisplayTechnologySource,
  MonitorPriceRecord,
  MonitorSpecDetails,
  MonitorWithPrices,
  RecommendationTier,
  SearchFilters,
} from '../src/types/monitor.ts';
import { ensureMonitorSpecs, getCachedSpecs } from './monitorSpecs.ts';

const MONITOR_DEALS_ENDPOINT = 'https://monitor.deals/data/GetDeals.php';
const CATALOG_TTL_MS = 30 * 60 * 1000; // 30 minutes
const DATA_DIR = path.resolve(process.cwd(), 'data');
const CATALOG_CACHE_PATH = path.resolve(DATA_DIR, 'catalog-cache.json');

interface RawMonitorDeal {
  id: number | string;
  brand?: string | null;
  model?: string | null;
  msrp_usd?: string | number | null;
  deal_price?: string | number | null;
  new_low_price?: string | number | null;
  URL?: string | null;
  note?: string | null;
  fetched_datetime?: string | null;
  image_URL?: string | null;
  resolution?: string | null;
  diagonal_screen_size?: string | number | null;
  max_refresh_rate?: string | number | null;
  panel_type?: string | null;
  response_time?: string | number | null;
  recommended?: string | null;
  percent_off?: string | number | null;
  review_youtube_code?: string | null;
  sku?: string | null;
  featured?: number | boolean | null;
  sort_rank?: number | string | null;
}

interface CatalogCacheFile {
  syncedAt: string;
  monitors: CatalogMonitor[];
}

type CachedPriceLookup = (
  sku: string
) => { record: MonitorPriceRecord; isExpired: boolean } | null;

const MINI_LED_PATTERN = /mini[\s-]*led/i;

let memoryCatalog: CatalogCacheFile | null = null;
let syncPromise: Promise<CatalogCacheFile> | null = null;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function parseNullableNumber(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function formatResolutionLabel(res: string): string {
  switch (res) {
    case '1920x1080':
      return '1080p Full HD';
    case '2560x1440':
      return '1440p QHD';
    case '3440x1440':
      return 'UWQHD 21:9';
    case '3840x2160':
      return '4K UHD';
    case '5120x1440':
      return 'DQHD 32:9';
    case '5120x2160':
      return '5K2K Ultrawide';
    case '5120x2880':
      return '5K Retina';
    case '6144x3456':
      return '6K Studio';
    default:
      return res;
  }
}

function extractAsin(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  const match = rawUrl.match(/\/(?:dp|gp\/product)\/([A-Z0-9]{10})(?:[/?#]|$)/i);
  return match ? match[1].toUpperCase() : null;
}

function normalizeRecommendation(value: string | null | undefined): RecommendationTier {
  if (value === 'BestInClass' || value === 'Yes' || value === 'Similar' || value === 'No') {
    return value;
  }
  return null;
}

interface TechnologyClassification {
  technology: DisplayTechnology;
  source: DisplayTechnologySource;
}

function classifyOled(panelType: string, specs: MonitorSpecDetails | null): DisplayTechnology {
  const panel = panelType.toLowerCase();
  if (panel.includes('woled')) return 'WOLED';
  if (panel.includes('qd')) return 'QD-OLED';
  // A generic "OLED" panel_type can still be resolved from the detail subpixel layout.
  const detail = `${specs?.subpixel ?? ''} ${specs?.panelDetails ?? ''}`.toLowerCase();
  if (detail.includes('qd-oled') || detail.includes('qd oled')) return 'QD-OLED';
  if (detail.includes('woled')) return 'WOLED';
  return panelType || 'OLED';
}

function classifyLcd(panelType: string): DisplayTechnology {
  const panel = panelType.toLowerCase();
  if (panel.includes('ips')) return 'IPS LCD';
  if (/(^|\s)va(\s|$)/.test(panel)) return 'VA LCD';
  return panelType || 'Unknown';
}

// GetDeals.php only exposes panel_type, so Mini LED is resolved from (strongest first):
// GetSku.php panel_details/dimming_zones, then model/editorial notes, then cached retailer titles.
// Detail specs are authoritative both ways: "No Local Dimming" or edge-lit overrides a
// retailer title that merely mentions Mini LED.
function classifyDisplayTechnology(
  panelType: string,
  specs: MonitorSpecDetails | null,
  catalogSignals: string[],
  retailerTitles: string[]
): TechnologyClassification {
  const panel = panelType.toLowerCase();
  if (panel.includes('oled') || specs?.backlight === 'self_emissive') {
    return { technology: classifyOled(panelType, specs), source: 'panel' };
  }

  const lcd = classifyLcd(panelType);
  if (specs?.backlight) {
    return {
      technology: specs.backlight === 'mini_led' ? 'Mini LED' : lcd,
      source: 'specs',
    };
  }
  if (catalogSignals.some((signal) => MINI_LED_PATTERN.test(signal))) {
    return { technology: 'Mini LED', source: 'catalog' };
  }
  if (retailerTitles.some((title) => MINI_LED_PATTERN.test(title))) {
    return { technology: 'Mini LED', source: 'retailer' };
  }
  return { technology: lcd, source: 'panel' };
}

/** Attaches cached detail specs and (re)derives displayTechnology from every known signal. */
export function withDisplayTechnology(
  monitor: CatalogMonitor,
  cachedPrice?: MonitorPriceRecord | null
): CatalogMonitor {
  const specs = getCachedSpecs(monitor.sku);
  const retailerTitles = cachedPrice
    ? [
        cachedPrice.amazon.productTitle ?? '',
        cachedPrice.mediaworld.productTitle ?? '',
        cachedPrice.unieuro?.productTitle ?? '',
        cachedPrice.euronics?.productTitle ?? '',
      ]
    : [];
  const { technology, source } = classifyDisplayTechnology(
    monitor.panelType,
    specs,
    [monitor.model, monitor.note ?? ''],
    retailerTitles
  );

  return {
    ...monitor,
    displayTechnology: technology,
    displayTechnologySource: source,
    specs,
  };
}

function sanitizeImagePath(imageUrl: string | null | undefined): string | null {
  if (!imageUrl || typeof imageUrl !== 'string') return null;
  const trimmed = imageUrl.trim();
  if (
    trimmed.startsWith('/unopim/public/storage/product/') &&
    !trimmed.includes('..') &&
    /^[a-zA-Z0-9/_\-.]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

function normalizeMonitor(raw: RawMonitorDeal): CatalogMonitor {
  const id = Number(raw.id) || 0;
  const brand = String(raw.brand ?? 'Unknown').trim();
  const model = String(raw.model ?? '').trim();
  const sku = String(raw.sku ?? `${brand}-${model}-${id}`)
    .trim()
    .replace(/[^a-zA-Z0-9\-_]/g, '');
  const resolution = String(raw.resolution ?? 'Unknown').trim();
  const panelType = String(raw.panel_type ?? 'Unknown').trim();
  const sizeInches = parseNullableNumber(raw.diagonal_screen_size) ?? 27;
  const refreshHz = parseNullableNumber(raw.max_refresh_rate) ?? 60;
  const responseMs = parseNullableNumber(raw.response_time);
  const ytCode =
    raw.review_youtube_code && /^[a-zA-Z0-9_-]{6,20}$/.test(raw.review_youtube_code.trim())
      ? raw.review_youtube_code.trim()
      : null;

  return {
    id,
    sku,
    brand,
    model,
    fullName: `${brand} ${model}`.trim(),
    panelType,
    displayTechnology: classifyDisplayTechnology(
      panelType,
      null,
      [model, String(raw.note ?? '')],
      []
    ).technology,
    resolution,
    resolutionLabel: formatResolutionLabel(resolution),
    sizeInches,
    refreshHz,
    responseMs,
    recommended: normalizeRecommendation(raw.recommended),
    note: raw.note ? String(raw.note).trim() : null,
    reviewYoutubeCode: ytCode,
    imagePath: sanitizeImagePath(raw.image_URL),
    monitorDealsUrl: `https://monitor.deals/monitor/?sku=${encodeURIComponent(sku)}`,
    usLowPriceUsd: parseNullableNumber(raw.new_low_price),
    msrpUsd: parseNullableNumber(raw.msrp_usd),
    percentOffUs: parseNullableNumber(raw.percent_off),
    asin: extractAsin(raw.URL),
    featured: Boolean(raw.featured),
    sortRank: parseNullableNumber(raw.sort_rank) ?? 9999,
    fetchedDatetime: raw.fetched_datetime ? String(raw.fetched_datetime) : null,
  };
}

function loadDiskCatalog(): CatalogCacheFile | null {
  try {
    if (!fs.existsSync(CATALOG_CACHE_PATH)) return null;
    const raw = fs.readFileSync(CATALOG_CACHE_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as CatalogCacheFile;
    if (Array.isArray(parsed.monitors) && parsed.monitors.length > 0 && parsed.syncedAt) {
      return {
        ...parsed,
        // Re-derive with the current rules; specs are attached per request, not persisted here.
        monitors: parsed.monitors.map(({ specs: _specs, displayTechnologySource: _source, ...monitor }) => ({
          ...monitor,
          displayTechnology: classifyDisplayTechnology(
            monitor.panelType,
            null,
            [monitor.model, monitor.note ?? ''],
            []
          ).technology,
        })),
      };
    }
  } catch {
    // Ignore corrupted cache file; we will refetch live
  }
  return null;
}

function saveDiskCatalog(data: CatalogCacheFile): void {
  try {
    ensureDataDir();
    const tmpPath = `${CATALOG_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
    fs.renameSync(tmpPath, CATALOG_CACHE_PATH);
  } catch (err) {
    console.error('[catalog] Failed to write catalog cache:', err);
  }
}

async function fetchLiveCatalogFromMonitorDeals(): Promise<CatalogCacheFile> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(MONITOR_DEALS_ENDPOINT, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'application/json, text/plain, */*',
        Referer: 'https://monitor.deals/',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`monitor.deals responded with HTTP ${response.status}`);
    }

    const rawData = (await response.json()) as RawMonitorDeal[];
    if (!Array.isArray(rawData) || rawData.length === 0) {
      throw new Error('monitor.deals returned an empty catalog payload');
    }

    // Deduplicate by SKU while keeping the best sort rank
    const bySku = new Map<string, CatalogMonitor>();
    for (const row of rawData) {
      const normalized = normalizeMonitor(row);
      const existing = bySku.get(normalized.sku);
      if (!existing || normalized.sortRank < existing.sortRank) {
        bySku.set(normalized.sku, normalized);
      }
    }

    const monitors = [...bySku.values()].sort((a, b) => a.sortRank - b.sortRank);
    const catalogFile: CatalogCacheFile = {
      syncedAt: new Date().toISOString(),
      monitors,
    };

    memoryCatalog = catalogFile;
    saveDiskCatalog(catalogFile);
    return catalogFile;
  } finally {
    clearTimeout(timeout);
  }
}

export async function getCatalog(forceRefresh = false): Promise<CatalogCacheFile> {
  if (!memoryCatalog) {
    memoryCatalog = loadDiskCatalog();
  }

  const isFresh =
    memoryCatalog &&
    Date.now() - Date.parse(memoryCatalog.syncedAt) < CATALOG_TTL_MS &&
    memoryCatalog.monitors.length > 0;

  if (!forceRefresh && isFresh && memoryCatalog) {
    void ensureMonitorSpecs(memoryCatalog.monitors);
    return memoryCatalog;
  }

  if (syncPromise) {
    return syncPromise;
  }

  syncPromise = fetchLiveCatalogFromMonitorDeals()
    .catch((err) => {
      if (memoryCatalog && memoryCatalog.monitors.length > 0) {
        console.warn('[catalog] Live sync failed, serving stale disk catalog:', err.message);
        return memoryCatalog;
      }
      throw err;
    })
    .then((catalog) => {
      // Detail specs load in the background; callers may await ensureMonitorSpecs themselves.
      void ensureMonitorSpecs(catalog.monitors);
      return catalog;
    })
    .finally(() => {
      syncPromise = null;
    });

  return syncPromise;
}

export function buildFacets(
  monitors: CatalogMonitor[],
  getCachedPrice?: CachedPriceLookup
): CatalogFacets {
  const brandCounts = new Map<string, number>();
  const panelCounts = new Map<string, number>();
  const technologyCounts = new Map<string, number>();
  const resolutionCounts = new Map<string, { label: string; count: number }>();
  const sizeCounts = new Map<number, number>();
  const refreshSet = new Set<number>();

  for (const raw of monitors) {
    const m = withDisplayTechnology(raw, getCachedPrice?.(raw.sku)?.record ?? null);
    brandCounts.set(m.brand, (brandCounts.get(m.brand) ?? 0) + 1);
    panelCounts.set(m.panelType, (panelCounts.get(m.panelType) ?? 0) + 1);
    technologyCounts.set(m.displayTechnology, (technologyCounts.get(m.displayTechnology) ?? 0) + 1);

    const existingRes = resolutionCounts.get(m.resolution);
    if (existingRes) {
      existingRes.count += 1;
    } else {
      resolutionCounts.set(m.resolution, { label: m.resolutionLabel, count: 1 });
    }

    sizeCounts.set(m.sizeInches, (sizeCounts.get(m.sizeInches) ?? 0) + 1);
    refreshSet.add(m.refreshHz);
  }

  const resolutionOrder = [
    '1920x1080',
    '2560x1440',
    '3440x1440',
    '3840x2160',
    '5120x1440',
    '5120x2160',
    '5120x2880',
    '6144x3456',
  ];

  const panelOrder = ['QD-OLED', 'WOLED', 'IPS LCD', 'VA LCD'];
  const technologyOrder = ['QD-OLED', 'WOLED', 'Mini LED', 'IPS LCD', 'VA LCD'];

  return {
    brands: [...brandCounts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => a.value.localeCompare(b.value)),
    panels: [...panelCounts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => {
        const ia = panelOrder.indexOf(a.value);
        const ib = panelOrder.indexOf(b.value);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.value.localeCompare(b.value);
      }),
    technologies: [...technologyCounts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => {
        const ia = technologyOrder.indexOf(a.value);
        const ib = technologyOrder.indexOf(b.value);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.value.localeCompare(b.value);
      }),
    resolutions: [...resolutionCounts.entries()]
      .map(([value, meta]) => ({ value, label: meta.label, count: meta.count }))
      .sort((a, b) => {
        const ia = resolutionOrder.indexOf(a.value);
        const ib = resolutionOrder.indexOf(b.value);
        if (ia !== -1 && ib !== -1) return ia - ib;
        if (ia !== -1) return -1;
        if (ib !== -1) return 1;
        return a.value.localeCompare(b.value);
      }),
    sizes: [...sizeCounts.entries()]
      .map(([value, count]) => ({ value, count }))
      .sort((a, b) => a.value - b.value),
    refreshRates: [...refreshSet].sort((a, b) => a - b),
  };
}

export function filterAndSortMonitors(
  monitors: CatalogMonitor[],
  filters: SearchFilters,
  getCachedPrice: CachedPriceLookup
): MonitorWithPrices[] {
  const query = filters.query.trim().toLowerCase();
  const queryTokens = query ? query.split(/\s+/).filter(Boolean) : [];

  const filtered = monitors
    .map<MonitorWithPrices>((m) => {
      const cached = getCachedPrice(m.sku);
      return {
        ...withDisplayTechnology(m, cached?.record ?? null),
        pricing: cached && !cached.isExpired ? cached.record : null,
        fromCache: cached && !cached.isExpired ? true : false,
      };
    })
    .filter((m) => {
      if (queryTokens.length > 0) {
        const haystack = `${m.brand} ${m.model} ${m.sku} ${m.panelType} ${m.displayTechnology} ${m.specs?.panelDetails ?? ''} ${m.specs?.hdrRating ?? ''} ${m.specs?.dimmingZonesLabel ?? ''} ${m.resolution} ${m.resolutionLabel} ${m.note ?? ''}`.toLowerCase();
        for (const token of queryTokens) {
          if (!haystack.includes(token)) return false;
        }
      }

      if (filters.panels.length > 0 && !filters.panels.includes(m.panelType)) {
        return false;
      }

      if (
        filters.technologies.length > 0 &&
        !filters.technologies.includes(m.displayTechnology)
      ) {
        return false;
      }

      if (filters.resolutions.length > 0 && !filters.resolutions.includes(m.resolution)) {
        return false;
      }

      if (filters.sizes.length > 0 && !filters.sizes.includes(m.sizeInches)) {
        return false;
      }

      if (filters.brands.length > 0 && !filters.brands.includes(m.brand)) {
        return false;
      }

      if (filters.minRefresh !== null && m.refreshHz < filters.minRefresh) {
        return false;
      }

      if (filters.recommended.length > 0) {
        if (!m.recommended || !filters.recommended.includes(m.recommended)) {
          return false;
        }
      }

      if (filters.maxPriceEur !== null && filters.maxPriceEur > 0) {
        // Filter by cached Italian price if known, otherwise use US reference as rough upper bound if far over budget
        if (m.pricing?.bestPriceEur !== null && m.pricing?.bestPriceEur !== undefined) {
          if (m.pricing.bestPriceEur > filters.maxPriceEur) return false;
        } else if (m.usLowPriceUsd !== null) {
          // Keep candidates whose US price is within 1.25x of EUR budget so live IT price can still be checked
          if (m.usLowPriceUsd > filters.maxPriceEur * 1.25) return false;
        }
      }

      return true;
    });

  filtered.sort((a, b) => {
    switch (filters.sortBy) {
      case 'best_it_price': {
        const pa = a.pricing?.bestPriceEur ?? Number.MAX_SAFE_INTEGER;
        const pb = b.pricing?.bestPriceEur ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.sortRank - b.sortRank;
      }
      case 'amazon_price': {
        const pa = a.pricing?.amazon.priceEur ?? Number.MAX_SAFE_INTEGER;
        const pb = b.pricing?.amazon.priceEur ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.sortRank - b.sortRank;
      }
      case 'mediaworld_price': {
        const pa = a.pricing?.mediaworld.priceEur ?? Number.MAX_SAFE_INTEGER;
        const pb = b.pricing?.mediaworld.priceEur ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.sortRank - b.sortRank;
      }
      case 'unieuro_price': {
        const pa = a.pricing?.unieuro?.priceEur ?? Number.MAX_SAFE_INTEGER;
        const pb = b.pricing?.unieuro?.priceEur ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.sortRank - b.sortRank;
      }
      case 'euronics_price': {
        const pa = a.pricing?.euronics?.priceEur ?? Number.MAX_SAFE_INTEGER;
        const pb = b.pricing?.euronics?.priceEur ?? Number.MAX_SAFE_INTEGER;
        if (pa !== pb) return pa - pb;
        return a.sortRank - b.sortRank;
      }
      case 'refresh_desc': {
        if (b.refreshHz !== a.refreshHz) return b.refreshHz - a.refreshHz;
        return a.sortRank - b.sortRank;
      }
      case 'size_desc': {
        if (b.sizeInches !== a.sizeInches) return b.sizeInches - a.sizeInches;
        return a.sortRank - b.sortRank;
      }
      case 'deals_rank':
      default:
        return a.sortRank - b.sortRank;
    }
  });

  return filtered;
}
