import fs from 'node:fs';
import path from 'node:path';
import type {
  CacheSummary,
  CatalogMonitor,
  MonitorPriceRecord,
  OfferAvailability,
  StoreId,
  StoreOffer,
} from '../src/types/monitor.ts';

export const STORE_IDS: StoreId[] = [
  'amazon.it',
  'mediaworld.it',
  'unieuro.it',
  'euronics.it',
];

const DATA_DIR = path.resolve(process.cwd(), 'data');
const PRICE_CACHE_PATH = path.resolve(DATA_DIR, 'price-cache.json');
const DEFAULT_TTL_HOURS = 6;
const STORE_FETCH_TIMEOUT_MS = 4500;
const MAX_MEDIAWORLD_CANDIDATES = 3;
const MAX_EURONICS_CANDIDATES = 2;
const EURONICS_INDEX_TTL_MS = 30 * 60 * 1000;
const EURONICS_GRID_PAGE_SIZE = 48;
// Euronics blocks its /search endpoint with a Cloudflare challenge, but the monitor category's
// grid endpoint is open, so the whole (currently ~177 SKU) category is indexed in tiles.
const EURONICS_GRID_URL =
  'https://www.euronics.it/on/demandware.store/Sites-euronics-Site/it_IT/Search-UpdateGrid?cgid=monitor';
const EURONICS_GRID_MAX_PAGES = 8;
const STORE_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

interface PriceCacheFile {
  ttlHours: number;
  entries: Record<string, MonitorPriceRecord>;
}

interface StorePage {
  html: string;
  finalUrl: string;
}

interface DirectFetchResult {
  offer: StoreOffer | null;
  /** The store could not be reached or served an anti-bot page. */
  failed: boolean;
  /** The requested ASIN no longer has a listing (HTTP 404). */
  missingListing?: boolean;
}

interface PageFetchResult {
  page: StorePage | null;
  status: number | null;
}

type JsonObject = Record<string, unknown>;

let cacheState: PriceCacheFile = {
  ttlHours: DEFAULT_TTL_HOURS,
  entries: {},
};

let cacheLoaded = false;
const inFlightRequests = new Map<string, Promise<MonitorPriceRecord>>();

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function loadPriceCache(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (fs.existsSync(PRICE_CACHE_PATH)) {
      const raw = fs.readFileSync(PRICE_CACHE_PATH, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<PriceCacheFile>;
      cacheState = {
        ttlHours:
          typeof parsed.ttlHours === 'number' && parsed.ttlHours >= 1 && parsed.ttlHours <= 168
            ? parsed.ttlHours
            : DEFAULT_TTL_HOURS,
        entries:
          parsed.entries && typeof parsed.entries === 'object' ? parsed.entries : {},
      };
    }
  } catch (err) {
    console.warn('[priceService] Could not parse price cache file, starting clean:', err);
    cacheState = { ttlHours: DEFAULT_TTL_HOURS, entries: {} };
  }
}

function persistPriceCache(): void {
  try {
    ensureDataDir();
    const tmpPath = `${PRICE_CACHE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(cacheState, null, 2), 'utf-8');
    fs.renameSync(tmpPath, PRICE_CACHE_PATH);
  } catch (err) {
    console.error('[priceService] Failed to persist price cache:', err);
  }
}

export function buildAmazonSearchUrl(brand: string, model: string): string {
  const q = encodeURIComponent(`${brand} ${model} monitor`.trim());
  return `https://www.amazon.it/s?k=${q}`;
}

export function buildMediaWorldSearchUrl(brand: string, model: string): string {
  const q = encodeURIComponent(`${brand} ${model}`.trim());
  return `https://www.mediaworld.it/it/search.html?query=${q}`;
}

export function buildUnieuroSearchUrl(brand: string, model: string): string {
  const q = encodeURIComponent(`${brand} ${model}`.trim());
  return `https://www.unieuro.it/products?q=${q}`;
}

export function buildEuronicsSearchUrl(brand: string, model: string): string {
  const q = encodeURIComponent(`${brand} ${model}`.trim());
  return `https://www.euronics.it/search?q=${q}`;
}

function validateStoreUrl(rawUrl: unknown, store: StoreId): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (store === 'amazon.it' && (host === 'amazon.it' || host === 'www.amazon.it')) {
      return `https://www.amazon.it${parsed.pathname}${parsed.search}`;
    }
    if (
      store === 'mediaworld.it' &&
      (host === 'mediaworld.it' || host === 'www.mediaworld.it')
    ) {
      return `https://www.mediaworld.it${parsed.pathname}${parsed.search}`;
    }
    if (store === 'unieuro.it' && (host === 'unieuro.it' || host === 'www.unieuro.it')) {
      return `https://www.unieuro.it${parsed.pathname}${parsed.search}`;
    }
    if (store === 'euronics.it' && (host === 'euronics.it' || host === 'www.euronics.it')) {
      return `https://www.euronics.it${parsed.pathname}${parsed.search}`;
    }
    return null;
  } catch {
    return null;
  }
}

function isDirectProductPath(url: string, store: StoreId): boolean {
  if (store === 'amazon.it') {
    return /\/dp\/[A-Z0-9]{10}/i.test(url) || /\/gp\/product\/[A-Z0-9]{10}/i.test(url);
  }
  if (store === 'unieuro.it') {
    return /\/pid[A-Z0-9]+/i.test(url);
  }
  if (store === 'euronics.it') {
    return /\/\d{6,}\.html$/i.test(url);
  }
  return /\/it\/product\//i.test(url);
}

function parsePriceEur(value: unknown): number | null {
  if (typeof value === 'number') {
    if (Number.isFinite(value) && value >= 40 && value <= 15000) {
      return Math.round(value * 100) / 100;
    }
    return null;
  }
  if (typeof value === 'string') {
    const cleaned = value.replace(/[€EUR\s]/gi, '').trim();
    if (!cleaned) return null;
    // Handle Italian number format "1.299,99" vs US "1299.99"
    let normalized = cleaned;
    if (normalized.includes(',') && normalized.includes('.')) {
      normalized =
        normalized.lastIndexOf(',') > normalized.lastIndexOf('.')
          ? normalized.replace(/\./g, '').replace(',', '.')
          : normalized.replace(/,/g, '');
    } else if (normalized.includes(',')) {
      normalized = normalized.replace(',', '.');
    }
    const num = Number(normalized);
    if (Number.isFinite(num) && num >= 40 && num <= 15000) {
      return Math.round(num * 100) / 100;
    }
  }
  return null;
}

function normalizeAvailability(value: unknown, hasPrice: boolean): OfferAvailability {
  if (typeof value === 'string') {
    const compact = value.toLowerCase().replace(/[^a-z0-9]/g, '');
    // Check out-of-stock first: "non disponibile" also contains "disponibile".
    if (
      compact.includes('outofstock') ||
      compact.includes('esaurito') ||
      compact.includes('nondisponibile') ||
      compact.includes('soldout')
    ) {
      return 'out_of_stock';
    }
    if (compact.includes('limited') || compact.includes('pochi') || compact.includes('lowstock')) {
      return 'limited';
    }
    if (
      compact.includes('instock') ||
      compact.includes('disponibile') ||
      compact.includes('preorder') ||
      compact.includes('backorder')
    ) {
      return 'in_stock';
    }
    if (compact.includes('notfound')) return 'not_found';
  }
  return hasPrice ? 'in_stock' : 'not_found';
}

async function fetchStorePage(url: string): Promise<PageFetchResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), STORE_FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': STORE_USER_AGENT,
        'Accept-Language': 'it-IT,it;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) return { page: null, status: res.status };
    const html = await res.text();
    if (html.length < 1000) return { page: null, status: res.status };
    return { page: { html, finalUrl: res.url || url }, status: res.status };
  } catch {
    return { page: null, status: null };
  } finally {
    clearTimeout(timer);
  }
}

function extractJsonLdNodes(html: string): JsonObject[] {
  const nodes: JsonObject[] = [];
  const scriptRe = /<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      collectJsonLd(JSON.parse(raw), nodes);
    } catch {
      // Malformed JSON-LD block; keep scanning the rest of the page.
    }
  }
  return nodes;
}

function collectJsonLd(value: unknown, out: JsonObject[]): void {
  if (Array.isArray(value)) {
    for (const item of value) collectJsonLd(item, out);
    return;
  }
  if (!value || typeof value !== 'object') return;
  const node = value as JsonObject;
  out.push(node);
  // MediaWorld nests the Product under BuyAction.object; other containers vary by template.
  const containerKeys = ['@graph', 'mainEntity', 'object', 'itemListElement', 'item', 'hasVariant'];
  for (const key of containerKeys) {
    if (key in node) collectJsonLd(node[key], out);
  }
}

function hasJsonLdType(node: JsonObject, type: string): boolean {
  const rawType = node['@type'];
  if (typeof rawType === 'string') return rawType === type;
  if (Array.isArray(rawType)) return rawType.includes(type);
  return false;
}

function findProductNode(nodes: JsonObject[]): JsonObject | null {
  let fallback: JsonObject | null = null;
  for (const node of nodes) {
    if (!hasJsonLdType(node, 'Product')) continue;
    if (!fallback) fallback = node;
    if (node.offers) return node;
  }
  return fallback;
}

interface ParsedProduct {
  priceEur: number | null;
  availability: unknown;
  title: string | null;
}

function readJsonLdProduct(product: JsonObject | null): ParsedProduct {
  if (!product) return { priceEur: null, availability: null, title: null };

  const rawOffers = product.offers;
  const offers = Array.isArray(rawOffers) ? rawOffers : rawOffers ? [rawOffers] : [];
  let chosen: JsonObject | null = null;
  let chosenPrice: number | null = null;

  for (const raw of offers) {
    if (!raw || typeof raw !== 'object') continue;
    const offer = raw as JsonObject;
    const currency = typeof offer.priceCurrency === 'string' ? offer.priceCurrency.toUpperCase() : null;
    // Never accept a price in another currency as an Italian EUR quote.
    const price = currency && currency !== 'EUR' ? null : parsePriceEur(offer.price ?? offer.lowPrice);
    if (chosen === null) {
      chosen = offer;
      chosenPrice = price;
    }
    if (price !== null) {
      chosen = offer;
      chosenPrice = price;
      break;
    }
  }

  const title =
    typeof product.name === 'string' && product.name.trim() ? product.name.trim() : null;

  return {
    priceEur: chosenPrice,
    availability: chosen?.availability ?? null,
    title,
  };
}

function normalizeSlug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenizeName(value: string): string[] {
  return normalizeSlug(value)
    .split(' ')
    .filter((token) => token.length >= 2 && !/^\d{1,2}$/.test(token));
}

function compactIdentifier(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function matchesBrand(value: string, monitor: CatalogMonitor): boolean {
  const compact = compactIdentifier(value);
  return tokenizeName(monitor.brand).some((token) => compact.includes(compactIdentifier(token)));
}

function matchesModelIdentifiers(value: string, monitor: CatalogMonitor): boolean {
  const compact = compactIdentifier(value);
  const modelTokens = tokenizeName(monitor.model);
  const identifierTokens = modelTokens.filter((token) => /\d/.test(token));
  const required = identifierTokens.length > 0 ? identifierTokens : modelTokens;
  if (required.length === 0) return true;
  // Every distinctive model token must appear; "MAG 321UPX" must not match "MAG 274QF".
  return required.every((token) => compact.includes(compactIdentifier(token)));
}

function scoreStoreCandidate(url: string, monitor: CatalogMonitor): number {
  let pathname = '';
  try {
    pathname = decodeURIComponent(new URL(url).pathname);
  } catch {
    return 0;
  }
  if (!matchesBrand(pathname, monitor)) return 0;
  if (!matchesModelIdentifiers(pathname, monitor)) return 0;
  return 10;
}

function collectMediaWorldProductUrls(html: string, baseUrl: string): string[] {
  const urls = new Set<string>();
  const addCandidate = (raw: string) => {
    try {
      const parsed = new URL(raw.replace(/&amp;/g, '&'), baseUrl);
      parsed.hash = '';
      urls.add(parsed.toString());
    } catch {
      // Ignore malformed links.
    }
  };

  const hrefRe = /href="([^"]*\/it\/product\/[^"]+)"/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(html)) !== null) {
    addCandidate(match[1]);
  }

  // Some tiles only expose the product URL inside embedded JSON.
  const jsonUrlRe = /"(?:url|item)"\s*:\s*"([^"]*\/it\/product\/[^"]+)"/gi;
  while ((match = jsonUrlRe.exec(html)) !== null) {
    addCandidate(match[1]);
  }

  return [...urls];
}

function parseMediaWorldMetaPrice(html: string): number | null {
  const patterns = [
    /<meta[^>]+itemprop=["']price["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+itemprop=["']price["']/i,
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) {
      const price = parsePriceEur(match[1]);
      if (price !== null) return price;
    }
  }
  return null;
}

function buildMediaWorldOffer(page: StorePage, monitor: CatalogMonitor): StoreOffer | null {
  const productUrl = validateStoreUrl(page.finalUrl, 'mediaworld.it');
  if (!productUrl || !isDirectProductPath(productUrl, 'mediaworld.it')) return null;

  const parsed = readJsonLdProduct(findProductNode(extractJsonLdNodes(page.html)));
  const priceEur = parsed.priceEur ?? parseMediaWorldMetaPrice(page.html);
  const availability = normalizeAvailability(parsed.availability, priceEur !== null);

  return {
    store: 'mediaworld.it',
    priceEur,
    availability,
    productTitle: parsed.title ? parsed.title.slice(0, 180) : monitor.fullName,
    productUrl,
    isDirectProductUrl: true,
    sellerNote:
      priceEur !== null
        ? 'MediaWorld.it direct listing'
        : 'MediaWorld.it listing (no EUR price found)',
    method: priceEur !== null ? 'direct' : 'unavailable',
  };
}

// Layer 3: Unieuro.it search page embeds Algolia hits in the SSR state, including EUR prices.
interface UnieuroHit {
  name?: unknown;
  code?: unknown;
  currencyIso?: unknown;
  formattedDiscountedPrice?: unknown;
  discountedPrice?: unknown;
  originalPrice?: unknown;
  facetPrice?: unknown;
  stockLevelStatus?: unknown;
}

function extractUnieuroHits(html: string): UnieuroHit[] {
  const scriptRe = /<script[^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRe.exec(html)) !== null) {
    const raw = match[1].trim();
    if (!raw.includes('algolia_')) continue;
    try {
      const state = JSON.parse(raw) as Record<string, unknown>;
      for (const [key, value] of Object.entries(state)) {
        if (!key.startsWith('algolia_') || !value || typeof value !== 'object') continue;
        const results = (value as JsonObject).results;
        if (!Array.isArray(results)) continue;
        const first = results[0] as JsonObject | undefined;
        if (first && Array.isArray(first.hits)) {
          return first.hits.filter(
            (hit): hit is UnieuroHit => Boolean(hit) && typeof hit === 'object'
          );
        }
      }
    } catch {
      // Try the next script block; the SSR state shape can change between routes.
    }
  }
  return [];
}

function buildUnieuroOffer(hit: UnieuroHit, monitor: CatalogMonitor): StoreOffer | null {
  const name = typeof hit.name === 'string' ? hit.name : '';
  const code = typeof hit.code === 'string' ? hit.code.trim().toUpperCase() : '';
  if (!code || !/^[A-Z0-9]+$/.test(code)) return null;
  if (!matchesBrand(name, monitor) || !matchesModelIdentifiers(name, monitor)) return null;

  const currency = typeof hit.currencyIso === 'string' ? hit.currencyIso.toUpperCase() : 'EUR';
  const priceEur =
    currency === 'EUR'
      ? parsePriceEur(
          hit.formattedDiscountedPrice ??
            hit.discountedPrice ??
            hit.originalPrice ??
            hit.facetPrice
        )
      : null;
  const productUrl = `https://www.unieuro.it/online/Monitor/${encodeURIComponent(code)}-pid${encodeURIComponent(code)}`;

  return {
    store: 'unieuro.it',
    priceEur,
    availability: normalizeAvailability(hit.stockLevelStatus, priceEur !== null),
    productTitle: name.trim().slice(0, 180) || monitor.fullName,
    productUrl,
    isDirectProductUrl: true,
    sellerNote:
      priceEur !== null
        ? 'Unieuro.it direct listing'
        : 'Unieuro.it listing (no EUR price found)',
    method: priceEur !== null ? 'direct' : 'unavailable',
  };
}

async function tryDirectUnieuroFetch(monitor: CatalogMonitor): Promise<DirectFetchResult> {
  const fetched = await fetchStorePage(buildUnieuroSearchUrl(monitor.brand, monitor.model));
  if (!fetched.page) return { offer: null, failed: true };

  const hits = extractUnieuroHits(fetched.page.html);
  for (const hit of hits) {
    const offer = buildUnieuroOffer(hit, monitor);
    if (offer && offer.priceEur !== null) return { offer, failed: false };
  }
  return { offer: buildUnieuroFallback(monitor, 'not_found'), failed: false };
}

// Layer 4: Euronics.it. Its on-site search sits behind a Cloudflare challenge, but the monitor
// category's grid fragment is open, so the category is indexed in tiles and matched by
// brand/model, then the matched product page supplies the authoritative JSON-LD offer.
interface EuronicsIndexEntry {
  title: string;
  productUrl: string;
  priceEur: number | null;
  availability: OfferAvailability;
}

let euronicsIndex: { entries: EuronicsIndexEntry[]; fetchedAt: number } | null = null;
let euronicsIndexFlight: Promise<EuronicsIndexEntry[] | null> | null = null;

function buildEuronicsGridUrl(page: number): string {
  return `${EURONICS_GRID_URL}&p=${page}&sz=${EURONICS_GRID_PAGE_SIZE}`;
}

function parseEuronicsGridPage(html: string): EuronicsIndexEntry[] {
  const tiles: Array<{ start: number; payload: string }> = [];
  const objRe = /data-obj='([^']+)'/g;
  let match: RegExpExecArray | null;
  while ((match = objRe.exec(html)) !== null) {
    tiles.push({ start: match.index, payload: match[1] });
  }

  const entries: EuronicsIndexEntry[] = [];
  for (let i = 0; i < tiles.length; i += 1) {
    // Bound each tile so availability/link lookups cannot leak into the next product.
    const tileHtml = html.slice(tiles[i].start, tiles[i + 1]?.start ?? html.length);
    let title = '';
    let id = '';
    let priceEur: number | null = null;
    try {
      const obj = JSON.parse(tiles[i].payload) as JsonObject;
      title = typeof obj.name === 'string' ? obj.name.trim() : '';
      id = typeof obj.id === 'string' ? obj.id.trim() : String(obj.id ?? '');
      priceEur = parsePriceEur(obj.price);
    } catch {
      continue;
    }
    if (!title || !id) continue;

    const href = tileHtml.match(/class="link-pdp" href="([^"]+)"/i)?.[1];
    if (!href) continue;
    let productUrl: string | null = null;
    try {
      productUrl = validateStoreUrl(new URL(href, 'https://www.euronics.it').toString(), 'euronics.it');
    } catch {
      productUrl = null;
    }
    if (!productUrl || !isDirectProductPath(productUrl, 'euronics.it')) continue;

    const onlineAvailability = tileHtml.match(
      /class="description availability-text (availability-[a-z-]+)"/i
    )?.[1];
    const availability: OfferAvailability =
      onlineAvailability === 'availability-not-available'
        ? 'out_of_stock'
        : priceEur !== null
          ? 'in_stock'
          : 'not_found';

    entries.push({ title, productUrl, priceEur, availability });
  }
  return entries;
}

async function fetchEuronicsIndex(): Promise<EuronicsIndexEntry[] | null> {
  const firstWave = await Promise.all(
    [1, 2, 3, 4].map((page) => fetchStorePage(buildEuronicsGridUrl(page)))
  );
  const pages = [...firstWave];
  // Keep paging while the previous wave was full, in case the category outgrows the first pages.
  while (
    pages.length < EURONICS_GRID_MAX_PAGES &&
    pages[pages.length - 1]?.page &&
    parseEuronicsGridPage(pages[pages.length - 1]!.page!.html).length >= EURONICS_GRID_PAGE_SIZE
  ) {
    const nextPage = pages.length + 1;
    const next = await fetchStorePage(buildEuronicsGridUrl(nextPage));
    pages.push(next);
    if (!next.page) break;
  }

  // A blocked first page means the whole index is unavailable this round.
  if (!pages[0]?.page) return null;

  const byUrl = new Map<string, EuronicsIndexEntry>();
  for (const result of pages) {
    if (!result.page) continue;
    for (const entry of parseEuronicsGridPage(result.page.html)) {
      if (!byUrl.has(entry.productUrl)) byUrl.set(entry.productUrl, entry);
    }
  }
  return byUrl.size > 0 ? [...byUrl.values()] : null;
}

async function getEuronicsIndex(): Promise<EuronicsIndexEntry[] | null> {
  if (euronicsIndex && Date.now() - euronicsIndex.fetchedAt < EURONICS_INDEX_TTL_MS) {
    return euronicsIndex.entries;
  }
  if (euronicsIndexFlight) return euronicsIndexFlight;

  const flight = fetchEuronicsIndex()
    .then((entries) => {
      if (entries) {
        euronicsIndex = { entries, fetchedAt: Date.now() };
        return entries;
      }
      // Serve the stale index rather than losing every Euronics offer on a transient failure.
      return euronicsIndex?.entries ?? null;
    })
    .finally(() => {
      euronicsIndexFlight = null;
    });

  euronicsIndexFlight = flight;
  return flight;
}

function findEuronicsCandidates(
  entries: EuronicsIndexEntry[],
  monitor: CatalogMonitor
): EuronicsIndexEntry[] {
  return entries
    .filter(
      (entry) =>
        matchesBrand(entry.title, monitor) && matchesModelIdentifiers(entry.title, monitor)
    )
    .slice(0, MAX_EURONICS_CANDIDATES);
}

function buildEuronicsOffer(
  page: StorePage,
  candidate: EuronicsIndexEntry,
  monitor: CatalogMonitor
): StoreOffer {
  const parsed = readJsonLdProduct(findProductNode(extractJsonLdNodes(page.html)));
  const priceEur = parsed.priceEur ?? candidate.priceEur;
  const availability = parsed.priceEur !== null
    ? normalizeAvailability(parsed.availability, true)
    : candidate.availability;

  return {
    store: 'euronics.it',
    priceEur,
    availability,
    productTitle: parsed.title ? parsed.title.slice(0, 180) : candidate.title,
    productUrl: candidate.productUrl,
    isDirectProductUrl: true,
    sellerNote:
      priceEur !== null
        ? 'Euronics.it direct listing'
        : 'Euronics.it listing (no EUR price found)',
    method: priceEur !== null ? 'direct' : 'unavailable',
  };
}

function buildEuronicsTileOffer(
  candidate: EuronicsIndexEntry,
  monitor: CatalogMonitor
): StoreOffer {
  return {
    store: 'euronics.it',
    priceEur: candidate.priceEur,
    availability: candidate.availability,
    productTitle: candidate.title.slice(0, 180) || monitor.fullName,
    productUrl: candidate.productUrl,
    isDirectProductUrl: true,
    sellerNote:
      candidate.priceEur !== null
        ? 'Euronics.it listing price (product page unavailable)'
        : 'Euronics.it listing (no EUR price found)',
    method: candidate.priceEur !== null ? 'direct' : 'unavailable',
  };
}

async function tryDirectEuronicsFetch(monitor: CatalogMonitor): Promise<DirectFetchResult> {
  const entries = await getEuronicsIndex();
  if (!entries) return { offer: null, failed: true };

  const candidates = findEuronicsCandidates(entries, monitor);
  if (candidates.length === 0) {
    return { offer: buildEuronicsFallback(monitor, 'not_found'), failed: false };
  }

  let fetched = 0;
  let firstDefinite: StoreOffer | null = null;

  for (const candidate of candidates) {
    const pageResult = await fetchStorePage(candidate.productUrl);
    if (!pageResult.page) {
      // The grid already carries the store's own EUR price, so a blocked product page is not fatal.
      if (candidate.priceEur !== null) {
        return { offer: buildEuronicsTileOffer(candidate, monitor), failed: false };
      }
      continue;
    }
    fetched += 1;
    const offer = buildEuronicsOffer(pageResult.page, candidate, monitor);
    if (offer.priceEur !== null) return { offer, failed: false };
    if (!firstDefinite) firstDefinite = offer;
  }

  if (firstDefinite) return { offer: firstDefinite, failed: false };
  if (fetched > 0) return { offer: buildEuronicsFallback(monitor, 'not_found'), failed: false };
  return { offer: null, failed: true };
}

// Layer 1: direct Amazon.it product page fetch by ASIN, with a name-search fallback.
async function tryDirectAmazonItFetch(monitor: CatalogMonitor): Promise<DirectFetchResult> {
  if (monitor.asin && /^[A-Z0-9]{10}$/.test(monitor.asin)) {
    const direct = await fetchAmazonProductPage(monitor.asin, monitor);
    // A 404 means the ASIN listing is gone; fall through to a name search.
    if (!direct.missingListing) return direct;
  }
  return tryAmazonNameSearch(monitor);
}

function isAmazonBlockedPage(html: string): boolean {
  return (
    html.includes('validateCaptcha') ||
    html.includes('Robot Check') ||
    html.includes('Type the characters you see in this image') ||
    html.includes('api-services-support@amazon.com')
  );
}

async function fetchAmazonProductPage(
  asin: string,
  monitor: CatalogMonitor
): Promise<DirectFetchResult> {
  const targetUrl = `https://www.amazon.it/dp/${asin}`;
  const fetched = await fetchStorePage(targetUrl);
  if (!fetched.page) {
    // A 404 is definitive: the ASIN has no listing. Other statuses are transient.
    if (fetched.status === 404) return { offer: null, failed: false, missingListing: true };
    return { offer: null, failed: true };
  }
  if (isAmazonBlockedPage(fetched.page.html)) {
    return { offer: null, failed: true };
  }

  const priceEur = parseAmazonPrice(fetched.page.html);
  const availability = parseAmazonAvailability(fetched.page.html, priceEur !== null);
  const titleMatch = fetched.page.html.match(/id="productTitle"[^>]*>([^<]+)</i);
  const productTitle = titleMatch ? titleMatch[1].trim().slice(0, 180) : monitor.fullName;

  return {
    offer: {
      store: 'amazon.it',
      priceEur,
      availability,
      productTitle,
      productUrl: targetUrl,
      isDirectProductUrl: true,
      sellerNote:
        priceEur !== null
          ? 'Amazon.it direct listing'
          : 'Amazon.it listing (no EUR price found)',
      method: priceEur !== null ? 'direct' : 'unavailable',
    },
    failed: false,
  };
}

interface AmazonCandidate {
  asin: string;
  url: string;
  score: number;
}

function collectAmazonCandidates(
  html: string,
  baseUrl: string,
  monitor: CatalogMonitor
): AmazonCandidate[] {
  const byAsin = new Map<string, string>();
  const hrefRe = /href="([^"]*\/dp\/([A-Z0-9]{10})[^"]*)"/gi;
  let match: RegExpExecArray | null;
  while ((match = hrefRe.exec(html)) !== null) {
    const asin = match[2].toUpperCase();
    if (byAsin.has(asin)) continue;
    try {
      byAsin.set(asin, new URL(match[1].replace(/&amp;/g, '&'), baseUrl).toString());
    } catch {
      // Ignore malformed links.
    }
  }
  return [...byAsin.entries()].map(([asin, url]) => ({
    asin,
    url,
    score: scoreStoreCandidate(url, monitor),
  }));
}

function buildAmazonSearchOffer(monitor: CatalogMonitor): StoreOffer {
  return {
    store: 'amazon.it',
    priceEur: null,
    availability: 'not_found',
    productTitle: null,
    productUrl: buildAmazonSearchUrl(monitor.brand, monitor.model),
    isDirectProductUrl: false,
    sellerNote: null,
    method: 'unavailable',
  };
}

async function tryAmazonNameSearch(monitor: CatalogMonitor): Promise<DirectFetchResult> {
  const searchUrl = buildAmazonSearchUrl(monitor.brand, monitor.model);
  const fetched = await fetchStorePage(searchUrl);
  // Name search is a best-effort fallback: Amazon blocks the search endpoint more aggressively
  // than product pages, so a blocked search degrades to not_found instead of a server error.
  if (!fetched.page || isAmazonBlockedPage(fetched.page.html)) {
    return { offer: buildAmazonSearchOffer(monitor), failed: false };
  }

  const candidates = collectAmazonCandidates(
    fetched.page.html,
    fetched.page.finalUrl,
    monitor
  )
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2);

  if (candidates.length === 0) {
    return { offer: buildAmazonSearchOffer(monitor), failed: false };
  }

  let fetchedCount = 0;
  let firstDefinite: StoreOffer | null = null;

  for (const candidate of candidates) {
    const result = await fetchAmazonProductPage(candidate.asin, monitor);
    if (result.offer?.priceEur !== null && result.offer?.priceEur !== undefined) return result;
    if (result.offer && !firstDefinite) firstDefinite = result.offer;
    if (result.failed) continue;
    fetchedCount += 1;
  }

  if (firstDefinite) return { offer: firstDefinite, failed: false };
  if (fetchedCount > 0) return { offer: buildAmazonSearchOffer(monitor), failed: false };
  return { offer: null, failed: true };
}

function parseAmazonPrice(html: string): number | null {
  const scopedSelectors = [
    /id="corePrice_feature_div"[\s\S]{0,5000}?class="a-offscreen"[^>]*>([^<]+)</i,
    /id="corePriceDisplay_desktop_feature_div"[\s\S]{0,5000}?class="a-offscreen"[^>]*>([^<]+)</i,
    /id="apex_desktop"[\s\S]{0,5000}?class="a-offscreen"[^>]*>([^<]+)</i,
    /id="priceblock_ourprice"[^>]*>([^<]+)</i,
    /id="priceblock_dealprice"[^>]*>([^<]+)</i,
  ];
  for (const pattern of scopedSelectors) {
    const match = html.match(pattern);
    if (match) {
      const price = parsePriceEur(match[1]);
      if (price !== null) return price;
    }
  }

  const wholeMatch = html.match(/class="a-price-whole"[^>]*>([\d.,]+)</i);
  if (wholeMatch) {
    const fracMatch = html.match(/class="a-price-fraction"[^>]*>(\d{2})</i);
    const wholeClean = wholeMatch[1].replace(/[^\d]/g, '');
    const fracClean = fracMatch ? fracMatch[1] : '00';
    const price = parsePriceEur(`${wholeClean}.${fracClean}`);
    if (price !== null) return price;
  }

  return readJsonLdProduct(findProductNode(extractJsonLdNodes(html))).priceEur;
}

function parseAmazonAvailability(html: string, hasPrice: boolean): OfferAvailability {
  const match = html.match(/id="availability"[\s\S]{0,500}?<span[^>]*>([\s\S]*?)<\/span>/i);
  const text = match ? match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
  return normalizeAvailability(text, hasPrice);
}

// Layer 2: direct MediaWorld.it search -> product page fetch (JSON-LD offers).
async function tryDirectMediaWorldFetch(monitor: CatalogMonitor): Promise<DirectFetchResult> {
  const searchUrl = buildMediaWorldSearchUrl(monitor.brand, monitor.model);
  const searchFetch = await fetchStorePage(searchUrl);
  if (!searchFetch.page) return { offer: null, failed: true };
  const searchPage = searchFetch.page;

  // Some searches redirect straight to a single product page.
  if (isDirectProductPath(searchPage.finalUrl, 'mediaworld.it')) {
    const offer = buildMediaWorldOffer(searchPage, monitor);
    return offer
      ? { offer, failed: false }
      : { offer: buildMediaWorldFallback(monitor, 'not_found'), failed: false };
  }

  const candidates = collectMediaWorldProductUrls(searchPage.html, searchPage.finalUrl)
    .map((url) => validateStoreUrl(url, 'mediaworld.it'))
    .filter((url): url is string => Boolean(url) && isDirectProductPath(url as string, 'mediaworld.it'))
    .map((url) => ({ url, score: scoreStoreCandidate(url, monitor) }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_MEDIAWORLD_CANDIDATES);

  if (candidates.length === 0) {
    return {
      offer: buildMediaWorldFallback(monitor, 'not_found'),
      failed: false,
    };
  }

  let tried = 0;
  let fetched = 0;
  let firstDefinite: StoreOffer | null = null;

  for (const candidate of candidates) {
    tried += 1;
    const pageResult = await fetchStorePage(candidate.url);
    if (!pageResult.page) continue;
    fetched += 1;
    const offer = buildMediaWorldOffer(pageResult.page, monitor);
    if (!offer) continue;
    if (offer.priceEur !== null) return { offer, failed: false };
    if (!firstDefinite) firstDefinite = offer;
  }

  if (fetched > 0) {
    return { offer: firstDefinite ?? buildMediaWorldFallback(monitor, 'not_found'), failed: false };
  }
  if (tried > 0) return { offer: null, failed: true };
  return { offer: buildMediaWorldFallback(monitor, 'not_found'), failed: false };
}

function computeBestOffer(
  amazon: StoreOffer,
  mediaworld: StoreOffer,
  unieuro: StoreOffer,
  euronics: StoreOffer
): {
  bestStore: StoreId | null;
  bestPriceEur: number | null;
  priceDeltaEur: number | null;
} {
  const offers = [amazon, mediaworld, unieuro, euronics].filter(
    (offer) => offer.priceEur !== null
  ) as Array<StoreOffer & { priceEur: number }>;

  if (offers.length === 0) {
    return { bestStore: null, bestPriceEur: null, priceDeltaEur: null };
  }

  offers.sort((a, b) => a.priceEur - b.priceEur);
  const best = offers[0];
  const second = offers[1];
  return {
    bestStore: best.store,
    bestPriceEur: best.priceEur,
    priceDeltaEur: second ? Math.round((second.priceEur - best.priceEur) * 100) / 100 : null,
  };
}

function buildEuronicsFallback(
  monitor: CatalogMonitor,
  availability: OfferAvailability
): StoreOffer {
  return {
    store: 'euronics.it',
    priceEur: null,
    availability,
    productTitle: null,
    productUrl: buildEuronicsSearchUrl(monitor.brand, monitor.model),
    isDirectProductUrl: false,
    sellerNote: null,
    method: 'unavailable',
  };
}

function buildUnieuroFallback(
  monitor: CatalogMonitor,
  availability: OfferAvailability
): StoreOffer {
  return {
    store: 'unieuro.it',
    priceEur: null,
    availability,
    productTitle: null,
    productUrl: buildUnieuroSearchUrl(monitor.brand, monitor.model),
    isDirectProductUrl: false,
    sellerNote: null,
    method: 'unavailable',
  };
}

function buildAmazonFallback(
  monitor: CatalogMonitor,
  availability: OfferAvailability
): StoreOffer {
  return {
    store: 'amazon.it',
    priceEur: null,
    availability,
    productTitle: null,
    productUrl: monitor.asin
      ? `https://www.amazon.it/dp/${monitor.asin}`
      : buildAmazonSearchUrl(monitor.brand, monitor.model),
    isDirectProductUrl: Boolean(monitor.asin),
    sellerNote: null,
    method: 'unavailable',
  };
}

function buildMediaWorldFallback(
  monitor: CatalogMonitor,
  availability: OfferAvailability
): StoreOffer {
  return {
    store: 'mediaworld.it',
    priceEur: null,
    availability,
    productTitle: null,
    productUrl: buildMediaWorldSearchUrl(monitor.brand, monitor.model),
    isDirectProductUrl: false,
    sellerNote: null,
    method: 'unavailable',
  };
}

export function getCachedPrice(
  sku: string
): { record: MonitorPriceRecord; isExpired: boolean } | null {
  loadPriceCache();
  const entry = cacheState.entries[sku];
  if (!entry) return null;
  const isExpired = Date.now() >= Date.parse(entry.expiresAt);
  return { record: entry, isExpired };
}

export async function getOrFetchMonitorPrice(
  monitor: CatalogMonitor,
  forceRefresh = false
): Promise<{ record: MonitorPriceRecord; fromCache: boolean }> {
  loadPriceCache();

  if (!forceRefresh) {
    const existing = getCachedPrice(monitor.sku);
    if (existing && !existing.isExpired) {
      return { record: existing.record, fromCache: true };
    }
  }

  const existingFlight = inFlightRequests.get(monitor.sku);
  if (existingFlight) {
    const record = await existingFlight;
    return { record, fromCache: false };
  }

  const fetchTask = (async (): Promise<MonitorPriceRecord> => {
    const [amazonResult, mediaworldResult, unieuroResult, euronicsResult] = await Promise.all([
      tryDirectAmazonItFetch(monitor),
      tryDirectMediaWorldFetch(monitor),
      tryDirectUnieuroFetch(monitor),
      tryDirectEuronicsFetch(monitor),
    ]);

    const amazon =
      amazonResult.offer ?? buildAmazonFallback(monitor, amazonResult.failed ? 'error' : 'not_found');
    const mediaworld =
      mediaworldResult.offer ??
      buildMediaWorldFallback(monitor, mediaworldResult.failed ? 'error' : 'not_found');
    const unieuro =
      unieuroResult.offer ??
      buildUnieuroFallback(monitor, unieuroResult.failed ? 'error' : 'not_found');
    const euronics =
      euronicsResult.offer ??
      buildEuronicsFallback(monitor, euronicsResult.failed ? 'error' : 'not_found');

    const { bestStore, bestPriceEur, priceDeltaEur } = computeBestOffer(
      amazon,
      mediaworld,
      unieuro,
      euronics
    );
    const now = Date.now();
    const ttlMs = cacheState.ttlHours * 60 * 60 * 1000;

    let errorMessage: string | null = null;
    if (bestPriceEur === null) {
      const errorStores = [amazon, mediaworld, unieuro, euronics].filter(
        (offer) => offer.availability === 'error'
      );
      if (errorStores.length > 0 && errorStores.length === STORE_IDS.length) {
        errorMessage =
          'Could not reach Amazon.it, MediaWorld.it, Unieuro.it, or Euronics.it right now. Use the store links to check manually or retry.';
      } else if (errorStores.length > 0) {
        const storeNames = errorStores.map((offer) => offer.store).join(', ');
        errorMessage = `Could not reach ${storeNames} right now, and the other stores returned no EUR price.`;
      }
    }

    const record: MonitorPriceRecord = {
      sku: monitor.sku,
      brand: monitor.brand,
      model: monitor.model,
      amazon,
      mediaworld,
      unieuro,
      euronics,
      bestStore,
      bestPriceEur,
      priceDeltaEur,
      fetchedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      groundingSources: [],
      errorMessage,
    };

    // Persist only when there is a price or at least one store gave a definitive answer.
    const hasDefinitiveAnswer = [amazon, mediaworld, unieuro, euronics].some(
      (offer) => offer.availability !== 'error'
    );
    if (bestPriceEur !== null || hasDefinitiveAnswer) {
      cacheState.entries[monitor.sku] = record;
      persistPriceCache();
    }
    return record;
  })().finally(() => {
    inFlightRequests.delete(monitor.sku);
  });

  inFlightRequests.set(monitor.sku, fetchTask);
  const record = await fetchTask;
  return { record, fromCache: false };
}

export function getCacheSummary(): CacheSummary {
  loadPriceCache();
  const entries = Object.values(cacheState.entries);
  const now = Date.now();
  let validCached = 0;
  let expiredCached = 0;
  let amazonFoundCount = 0;
  let mediaworldFoundCount = 0;
  let unieuroFoundCount = 0;
  let euronicsFoundCount = 0;

  for (const entry of entries) {
    const expired = now >= Date.parse(entry.expiresAt);
    if (expired) {
      expiredCached += 1;
    } else {
      validCached += 1;
    }
    if (entry.amazon.priceEur !== null) amazonFoundCount += 1;
    if (entry.mediaworld.priceEur !== null) mediaworldFoundCount += 1;
    if (entry.unieuro?.priceEur !== null && entry.unieuro?.priceEur !== undefined) {
      unieuroFoundCount += 1;
    }
    if (entry.euronics?.priceEur !== null && entry.euronics?.priceEur !== undefined) {
      euronicsFoundCount += 1;
    }
  }

  return {
    totalCached: entries.length,
    validCached,
    expiredCached,
    ttlHours: cacheState.ttlHours,
    amazonFoundCount,
    mediaworldFoundCount,
    unieuroFoundCount,
    euronicsFoundCount,
  };
}

export function listAllCachedEntries(
  catalogBySku: Map<string, CatalogMonitor>
): Array<MonitorPriceRecord & { isExpired: boolean; monitor: CatalogMonitor | null }> {
  loadPriceCache();
  const now = Date.now();
  return Object.values(cacheState.entries)
    .map((entry) => ({
      ...entry,
      isExpired: now >= Date.parse(entry.expiresAt),
      monitor: catalogBySku.get(entry.sku) ?? null,
    }))
    .sort((a, b) => Date.parse(b.fetchedAt) - Date.parse(a.fetchedAt));
}

export function setCacheTtlHours(hours: number): CacheSummary {
  loadPriceCache();
  const clamped = Math.max(1, Math.min(168, Math.round(hours)));
  cacheState.ttlHours = clamped;
  persistPriceCache();
  return getCacheSummary();
}

export function clearCache(sku?: string): CacheSummary {
  loadPriceCache();
  if (sku) {
    delete cacheState.entries[sku];
  } else {
    cacheState.entries = {};
  }
  persistPriceCache();
  return getCacheSummary();
}
