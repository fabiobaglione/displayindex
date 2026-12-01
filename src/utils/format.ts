import type {
  DisplayTechnologySource,
  MonitorSpecDetails,
  OfferAvailability,
  RecommendationTier,
} from '../types/monitor';

const eurFormatter = new Intl.NumberFormat('it-IT', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const usdFormatter = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatEur(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return eurFormatter.format(value);
}

export function formatUsd(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return usdFormatter.format(value);
}

export function formatRelativeTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d ago`;
}

export function formatRemainingTtl(expiresIso: string): string {
  const diffMs = Date.parse(expiresIso) - Date.now();
  if (!Number.isFinite(diffMs) || diffMs <= 0) return 'Expired';
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${mins}m left`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hours}h ${remMins}m left` : `${hours}h left`;
}

export function formatAvailability(status: OfferAvailability): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'in_stock':
      return { label: 'In stock', toneClass: 'tone-success' };
    case 'limited':
      return { label: 'Limited stock', toneClass: 'tone-caution' };
    case 'out_of_stock':
      return { label: 'Out of stock', toneClass: 'tone-danger' };
    case 'error':
      return { label: 'Lookup failed', toneClass: 'tone-danger' };
    case 'not_found':
    default:
      return { label: 'Not listed', toneClass: 'tone-hint' };
  }
}

export function formatRecommendation(tier: RecommendationTier): {
  label: string;
  toneClass: string;
} | null {
  switch (tier) {
    case 'BestInClass':
      return { label: 'Best in class', toneClass: 'tone-caution' };
    case 'Yes':
      return { label: 'Recommended', toneClass: 'tone-success' };
    case 'Similar':
      return { label: 'Similar panel', toneClass: 'tone-muted' };
    default:
      return null;
  }
}

/** Short local-dimming label, e.g. "1152 zones", "Edge-lit · 8 zones", "No local dimming". */
export function formatDimming(specs: MonitorSpecDetails | null | undefined): string | null {
  if (!specs?.backlight) return null;
  switch (specs.backlight) {
    case 'self_emissive':
      return 'Per-pixel (self-lit)';
    case 'none':
      return 'No local dimming';
    case 'edge_lit':
      return specs.dimmingZones ? `Edge-lit · ${specs.dimmingZones} zones` : 'Edge-lit dimming';
    case 'mini_led':
    case 'full_array':
    default:
      return specs.dimmingZones ? `${specs.dimmingZones} zones` : specs.dimmingZonesLabel;
  }
}

export function formatTechnologySource(source: DisplayTechnologySource | undefined): string | null {
  switch (source) {
    case 'specs':
      return 'monitor.deals panel specs';
    case 'catalog':
      return 'model name or editorial note';
    case 'retailer':
      return 'Italian retailer listing title';
    case 'panel':
      return 'monitor.deals panel type';
    default:
      return null;
  }
}

export function safeExternalUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}
