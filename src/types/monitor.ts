export type PanelType = 'IPS LCD' | 'QD-OLED' | 'VA LCD' | 'WOLED' | string;

export type DisplayTechnology =
  | 'QD-OLED'
  | 'WOLED'
  | 'Mini LED'
  | 'IPS LCD'
  | 'VA LCD'
  | string;

/** Where the derived display technology came from, strongest evidence first. */
export type DisplayTechnologySource = 'specs' | 'catalog' | 'retailer' | 'panel';

export type BacklightType = 'self_emissive' | 'mini_led' | 'full_array' | 'edge_lit' | 'none';

/** Detailed panel specs from monitor.deals' per-SKU endpoint (GetSku.php). */
export interface MonitorSpecDetails {
  panelDetails: string | null;
  subpixel: string | null;
  dimmingZonesLabel: string | null;
  dimmingZones: number | null;
  backlight: BacklightType | null;
  hdrRating: string | null;
  coating: string | null;
  curve: string | null;
}

export interface SpecCoverage {
  loaded: number;
  total: number;
  pending: boolean;
}

export type RecommendationTier = 'BestInClass' | 'Yes' | 'Similar' | 'No' | null;

export interface CatalogMonitor {
  id: number;
  sku: string;
  brand: string;
  model: string;
  fullName: string;
  panelType: PanelType;
  displayTechnology: DisplayTechnology;
  displayTechnologySource?: DisplayTechnologySource;
  specs?: MonitorSpecDetails | null;
  resolution: string;
  resolutionLabel: string;
  sizeInches: number;
  refreshHz: number;
  responseMs: number | null;
  recommended: RecommendationTier;
  note: string | null;
  reviewYoutubeCode: string | null;
  imagePath: string | null;
  monitorDealsUrl: string;
  usLowPriceUsd: number | null;
  msrpUsd: number | null;
  percentOffUs: number | null;
  asin: string | null;
  featured: boolean;
  sortRank: number;
  fetchedDatetime: string | null;
}

export type StoreId = 'amazon.it' | 'mediaworld.it' | 'unieuro.it' | 'euronics.it';

export type OfferAvailability =
  | 'in_stock'
  | 'limited'
  | 'out_of_stock'
  | 'not_found'
  | 'error';

export type FetchMethod = 'direct' | 'unavailable';

export interface StoreOffer {
  store: StoreId;
  priceEur: number | null;
  availability: OfferAvailability;
  productTitle: string | null;
  productUrl: string;
  isDirectProductUrl: boolean;
  sellerNote: string | null;
  method: FetchMethod;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface MonitorPriceRecord {
  sku: string;
  brand: string;
  model: string;
  amazon: StoreOffer;
  mediaworld: StoreOffer;
  unieuro?: StoreOffer;
  euronics?: StoreOffer;
  bestStore: StoreId | null;
  bestPriceEur: number | null;
  priceDeltaEur: number | null;
  fetchedAt: string;
  expiresAt: string;
  groundingSources: GroundingSource[];
  errorMessage?: string | null;
}

export interface MonitorWithPrices extends CatalogMonitor {
  pricing: MonitorPriceRecord | null;
  fromCache?: boolean;
}

export interface CatalogFacets {
  brands: Array<{ value: string; count: number }>;
  panels: Array<{ value: string; count: number }>;
  technologies: Array<{ value: string; count: number }>;
  resolutions: Array<{ value: string; label: string; count: number }>;
  sizes: Array<{ value: number; count: number }>;
  refreshRates: number[];
}

export type SortOption =
  | 'best_it_price'
  | 'amazon_price'
  | 'mediaworld_price'
  | 'unieuro_price'
  | 'euronics_price'
  | 'refresh_desc'
  | 'size_desc'
  | 'deals_rank';

export interface SearchFilters {
  query: string;
  panels: string[];
  technologies: string[];
  resolutions: string[];
  sizes: number[];
  brands: string[];
  minRefresh: number | null;
  maxPriceEur: number | null;
  recommended: string[];
  sortBy: SortOption;
}

export interface CatalogResponse {
  total: number;
  syncedAt: string;
  sourceUrl: string;
  facets: CatalogFacets;
  cacheSummary: CacheSummary;
  specCoverage: SpecCoverage;
}

export interface SearchResponse {
  totalMatches: number;
  syncedAt: string;
  monitors: MonitorWithPrices[];
  cacheSummary: CacheSummary;
  specCoverage: SpecCoverage;
}

export interface CacheSummary {
  totalCached: number;
  validCached: number;
  expiredCached: number;
  ttlHours: number;
  amazonFoundCount: number;
  mediaworldFoundCount: number;
  unieuroFoundCount: number;
  euronicsFoundCount: number;
}

export interface CacheListResponse {
  summary: CacheSummary;
  entries: Array<MonitorPriceRecord & { isExpired: boolean; monitor?: CatalogMonitor | null }>;
}

export interface FetchPricesResponse {
  results: Array<{
    sku: string;
    record: MonitorPriceRecord;
    fromCache: boolean;
  }>;
  cacheSummary: CacheSummary;
}
