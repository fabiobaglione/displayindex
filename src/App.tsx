import {
  Alert,
  Button,
  Link,
  Progress,
  Select,
  Skeleton,
  Stack,
  Text,
} from '@codeui/solid';
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from 'solid-js';
import { CacheVaultView } from './components/CacheVaultView';
import { CompareView } from './components/CompareView';
import { DetailDrawer } from './components/DetailDrawer';
import { FilterRail } from './components/FilterRail';
import { ArrowDownUpIcon, PlayIcon, RefreshIcon, SquareIcon } from './components/icons';
import { MethodologyView } from './components/MethodologyView';
import { MonitorRow } from './components/MonitorRow';
import { Sep } from './components/Sep';
import { TopBar, type ActiveTab } from './components/TopBar';
import type {
  CacheListResponse,
  CacheSummary,
  CatalogResponse,
  FetchPricesResponse,
  MonitorWithPrices,
  SearchFilters,
  SearchResponse,
  SortOption,
} from './types/monitor';
import { formatRelativeTime } from './utils/format';

const DEFAULT_FILTERS: SearchFilters = {
  query: '',
  panels: [],
  technologies: [],
  resolutions: [],
  sizes: [],
  brands: [],
  minRefresh: null,
  maxPriceEur: null,
  recommended: [],
  sortBy: 'deals_rank',
};

const QUICK_PRESETS: Array<{ label: string; patch: Partial<SearchFilters> }> = [
  {
    label: '1440p OLED',
    patch: {
      resolutions: ['2560x1440'],
      panels: ['QD-OLED', 'WOLED'],
      sortBy: 'best_it_price',
    },
  },
  {
    label: 'Mini LED',
    patch: {
      technologies: ['Mini LED'],
      sortBy: 'best_it_price',
    },
  },
  {
    label: '4K 240Hz+',
    patch: {
      resolutions: ['3840x2160'],
      minRefresh: 240,
      sortBy: 'best_it_price',
    },
  },
  {
    label: '27" IPS Under €450',
    patch: {
      sizes: [27],
      panels: ['IPS LCD'],
      maxPriceEur: 450,
      sortBy: 'best_it_price',
    },
  },
  {
    label: 'Ultrawide 34"+',
    patch: {
      resolutions: ['3440x1440', '5120x1440', '5120x2160'],
      sortBy: 'best_it_price',
    },
  },
  {
    label: 'Best in Class',
    patch: {
      recommended: ['BestInClass'],
      sortBy: 'best_it_price',
    },
  },
];

const SORT_OPTIONS: Array<{ value: SortOption; label: string }> = [
  { value: 'deals_rank', label: 'Sort: monitor.deals Rank' },
  { value: 'best_it_price', label: 'Sort: Lowest IT Price (€)' },
  { value: 'amazon_price', label: 'Sort: Amazon.it Price (€)' },
  { value: 'mediaworld_price', label: 'Sort: MediaWorld.it Price (€)' },
  { value: 'unieuro_price', label: 'Sort: Unieuro.it Price (€)' },
  { value: 'euronics_price', label: 'Sort: Euronics.it Price (€)' },
  { value: 'refresh_desc', label: 'Sort: Highest Refresh Rate' },
  { value: 'size_desc', label: 'Sort: Largest Screen Size' },
];

const AUTO_FETCH_LIMIT = 9;
const SPEC_POLL_DELAY_MS = 1500;
const BATCH_SIZE = 3;
const PAGE_STEP = 18;

export default function App() {
  const [activeTab, setActiveTab] = createSignal<ActiveTab>('finder');
  const [catalogMeta, setCatalogMeta] = createSignal<CatalogResponse | null>(null);
  const [cacheSummary, setCacheSummary] = createSignal<CacheSummary | null>(null);
  const [cacheVault, setCacheVault] = createSignal<CacheListResponse | null>(null);

  const [draftFilters, setDraftFilters] = createSignal<SearchFilters>(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = createSignal<SearchFilters>(DEFAULT_FILTERS);
  const [monitors, setMonitors] = createSignal<MonitorWithPrices[]>([]);
  const [visibleCount, setVisibleCount] = createSignal<number>(PAGE_STEP);

  const [isSyncingCatalog, setIsSyncingCatalog] = createSignal(false);
  const [isSearching, setIsSearching] = createSignal(false);
  const [isLoadingCache, setIsLoadingCache] = createSignal(false);
  const [errorBanner, setErrorBanner] = createSignal<string | null>(null);

  const [fetchingSkus, setFetchingSkus] = createSignal<Set<string>>(new Set());
  const [batchProgress, setBatchProgress] = createSignal<{
    completed: number;
    total: number;
    running: boolean;
  } | null>(null);

  const [compareSkus, setCompareSkus] = createSignal<string[]>([]);
  const [inspectedSku, setInspectedSku] = createSignal<string | null>(null);

  // Imperative run state, read only from async code and event handlers.
  let cancelBatch = false;
  let searchRunId = 0;

  const activeFilterCount = createMemo(() => {
    const f = draftFilters();
    let count = 0;
    if (f.query.trim()) count += 1;
    count += f.panels.length;
    count += f.technologies.length;
    count += f.resolutions.length;
    count += f.sizes.length;
    count += f.brands.length;
    count += f.recommended.length;
    if (f.minRefresh !== null) count += 1;
    if (f.maxPriceEur !== null) count += 1;
    return count;
  });

  const inspectedMonitor = createMemo(
    () => monitors().find((m) => m.sku === inspectedSku()) ?? null
  );

  const comparedMonitors = createMemo(() => {
    const bySku = new Map(monitors().map((m) => [m.sku, m]));
    return compareSkus()
      .map((sku) => bySku.get(sku))
      .filter((m): m is MonitorWithPrices => Boolean(m));
  });

  const loadCacheVault = async () => {
    setIsLoadingCache(true);
    try {
      const res = await fetch('/api/cache');
      if (!res.ok) throw new Error('Could not load cached Italian prices.');
      const data = (await res.json()) as CacheListResponse;
      setCacheVault(data);
      setCacheSummary(data.summary);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Cache lookup failed.');
    } finally {
      setIsLoadingCache(false);
    }
  };

  const applyFetchedPrices = (payload: FetchPricesResponse) => {
    setCacheSummary(payload.cacheSummary);
    const bySku = new Map(payload.results.map((item) => [item.sku, item]));
    setMonitors((prev) =>
      prev.map((m) => {
        const hit = bySku.get(m.sku);
        if (!hit) return m;
        return {
          ...m,
          pricing: hit.record,
          fromCache: hit.fromCache,
        };
      })
    );
  };

  const fetchPriceBatch = async (skus: string[], forceRefresh: boolean): Promise<boolean> => {
    if (skus.length === 0) return false;

    setFetchingSkus((prev) => {
      const next = new Set(prev);
      for (const s of skus) next.add(s);
      return next;
    });

    try {
      const res = await fetch('/api/prices/fetch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ skus, forceRefresh }),
      });

      const data = (await res.json()) as FetchPricesResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to fetch Italian retail prices.');
      }
      applyFetchedPrices(data);
      const firstError = data.results.find((r) => r.record.errorMessage)?.record.errorMessage;
      if (firstError) {
        setErrorBanner(firstError);
        return true;
      }
      return false;
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to fetch Italian retail prices.'
      );
      return true;
    } finally {
      setFetchingSkus((prev) => {
        const next = new Set(prev);
        for (const s of skus) next.delete(s);
        return next;
      });
    }
  };

  const runWavesForSkus = async (skusToFetch: string[], forceRefresh: boolean) => {
    if (skusToFetch.length === 0) return;

    const runId = ++searchRunId;
    cancelBatch = false;
    setBatchProgress({ completed: 0, total: skusToFetch.length, running: true });

    let completed = 0;
    for (let i = 0; i < skusToFetch.length; i += BATCH_SIZE) {
      if (cancelBatch || searchRunId !== runId) {
        break;
      }
      const chunk = skusToFetch.slice(i, i + BATCH_SIZE);
      const hadUpstreamError = await fetchPriceBatch(chunk, forceRefresh);
      completed += chunk.length;
      if (hadUpstreamError) {
        cancelBatch = true;
        break;
      }
      if (searchRunId === runId) {
        setBatchProgress({
          completed: Math.min(completed, skusToFetch.length),
          total: skusToFetch.length,
          running: !cancelBatch && completed < skusToFetch.length,
        });
      }
    }

    if (searchRunId === runId) {
      setBatchProgress(null);
    }
  };

  const executeSearch = async (nextFilters: SearchFilters, autoFetchItalianPrices: boolean) => {
    cancelBatch = true;
    setIsSearching(true);
    setErrorBanner(null);
    setAppliedFilters(nextFilters);
    setVisibleCount(PAGE_STEP);

    try {
      const res = await fetch('/api/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextFilters),
      });
      const data = (await res.json()) as SearchResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to search monitor.deals catalog.');
      }

      setMonitors(data.monitors);
      setCacheSummary(data.cacheSummary);

      if (autoFetchItalianPrices) {
        const uncachedSkus = data.monitors
          .filter((m) => !m.pricing)
          .slice(0, AUTO_FETCH_LIMIT)
          .map((m) => m.sku);

        if (uncachedSkus.length > 0) {
          void runWavesForSkus(uncachedSkus, false);
        }
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Unable to reach monitor.deals catalog.'
      );
    } finally {
      setIsSearching(false);
    }
  };

  const syncCatalog = async (forceRefresh = false) => {
    setIsSyncingCatalog(true);
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/catalog${forceRefresh ? '?refresh=1' : ''}`);
      const data = (await res.json()) as CatalogResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync monitor.deals catalog.');
      }
      setCatalogMeta(data);
      setCacheSummary(data.cacheSummary);
      await executeSearch(forceRefresh ? appliedFilters() : DEFAULT_FILTERS, false);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : 'Could not sync monitor.deals catalog.'
      );
    } finally {
      setIsSyncingCatalog(false);
    }
  };

  onSettled(() => {
    void syncCatalog(false);
  });

  const selectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    if (tab === 'cache') void loadCacheVault();
  };

  // Detail specs (Mini LED backlight, dimming zones) load in the background on the server.
  // Poll until they land, then refresh facets and re-apply the current filters in place without
  // cancelling price waves or discarding prices that arrived in the meantime.
  createEffect(
    () => catalogMeta()?.specCoverage?.pending ?? false,
    (specsPending) => {
      if (!specsPending) return;
      let cancelled = false;
      const timer = setTimeout(async () => {
        try {
          const catalogRes = await fetch('/api/catalog');
          if (!catalogRes.ok || cancelled) return;
          const nextMeta = (await catalogRes.json()) as CatalogResponse;
          if (cancelled) return;

          if (!nextMeta.specCoverage?.pending) {
            const searchRes = await fetch('/api/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(appliedFilters()),
            });
            if (searchRes.ok && !cancelled) {
              const data = (await searchRes.json()) as SearchResponse;
              setMonitors((prev) => {
                const prevBySku = new Map(prev.map((m) => [m.sku, m]));
                return data.monitors.map((m) => {
                  const old = prevBySku.get(m.sku);
                  return old?.pricing && !m.pricing
                    ? { ...m, pricing: old.pricing, fromCache: old.fromCache }
                    : m;
                });
              });
            }
          }
          if (!cancelled) setCatalogMeta(nextMeta);
        } catch {
          // Spec enrichment is best-effort; the catalog already works from panel_type alone.
          if (!cancelled) {
            setCatalogMeta((prev) =>
              prev ? { ...prev, specCoverage: { ...prev.specCoverage, pending: false } } : prev
            );
          }
        }
      }, SPEC_POLL_DELAY_MS);
      return () => {
        cancelled = true;
        clearTimeout(timer);
      };
    }
  );

  const handleSortChange = (nextSort: SortOption) => {
    setDraftFilters((prev) => ({ ...prev, sortBy: nextSort }));
    setAppliedFilters((prev) => ({ ...prev, sortBy: nextSort }));
    setMonitors((prev) => {
      const sorted = [...prev];
      sorted.sort((a, b) => {
        switch (nextSort) {
          case 'best_it_price': {
            const pa = a.pricing?.bestPriceEur ?? Number.MAX_SAFE_INTEGER;
            const pb = b.pricing?.bestPriceEur ?? Number.MAX_SAFE_INTEGER;
            return pa !== pb ? pa - pb : a.sortRank - b.sortRank;
          }
          case 'amazon_price': {
            const pa = a.pricing?.amazon.priceEur ?? Number.MAX_SAFE_INTEGER;
            const pb = b.pricing?.amazon.priceEur ?? Number.MAX_SAFE_INTEGER;
            return pa !== pb ? pa - pb : a.sortRank - b.sortRank;
          }
          case 'mediaworld_price': {
            const pa = a.pricing?.mediaworld.priceEur ?? Number.MAX_SAFE_INTEGER;
            const pb = b.pricing?.mediaworld.priceEur ?? Number.MAX_SAFE_INTEGER;
            return pa !== pb ? pa - pb : a.sortRank - b.sortRank;
          }
          case 'unieuro_price': {
            const pa = a.pricing?.unieuro?.priceEur ?? Number.MAX_SAFE_INTEGER;
            const pb = b.pricing?.unieuro?.priceEur ?? Number.MAX_SAFE_INTEGER;
            return pa !== pb ? pa - pb : a.sortRank - b.sortRank;
          }
          case 'euronics_price': {
            const pa = a.pricing?.euronics?.priceEur ?? Number.MAX_SAFE_INTEGER;
            const pb = b.pricing?.euronics?.priceEur ?? Number.MAX_SAFE_INTEGER;
            return pa !== pb ? pa - pb : a.sortRank - b.sortRank;
          }
          case 'refresh_desc':
            return b.refreshHz !== a.refreshHz ? b.refreshHz - a.refreshHz : a.sortRank - b.sortRank;
          case 'size_desc':
            return b.sizeInches !== a.sizeInches
              ? b.sizeInches - a.sizeInches
              : a.sortRank - b.sortRank;
          case 'deals_rank':
          default:
            return a.sortRank - b.sortRank;
        }
      });
      return sorted;
    });
  };

  const handleResetFilters = () => {
    setDraftFilters(DEFAULT_FILTERS);
    void executeSearch(DEFAULT_FILTERS, false);
  };

  const handlePresetClick = (patch: Partial<SearchFilters>) => {
    const next: SearchFilters = { ...DEFAULT_FILTERS, ...patch };
    setDraftFilters(next);
    void executeSearch(next, true);
  };

  const handleToggleCompare = (sku: string) => {
    setCompareSkus((prev) => {
      if (prev.includes(sku)) return prev.filter((s) => s !== sku);
      if (prev.length >= 4) return prev;
      return [...prev, sku];
    });
  };

  const handleSingleFetch = async (sku: string, forceRefresh: boolean) => {
    await fetchPriceBatch([sku], forceRefresh);
    if (activeTab() === 'cache') {
      await loadCacheVault();
    }
  };

  const handleDeleteCachedSku = async (sku: string) => {
    try {
      const res = await fetch(`/api/cache/${encodeURIComponent(sku)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to remove cached entry.');
      setMonitors((prev) =>
        prev.map((m) => (m.sku === sku ? { ...m, pricing: null, fromCache: false } : m))
      );
      await loadCacheVault();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Cache delete failed.');
    }
  };

  const handleClearAllCache = async () => {
    try {
      const res = await fetch('/api/cache', { method: 'DELETE' });
      if (!res.ok) throw new Error('Failed to clear cache.');
      const data = (await res.json()) as { summary: CacheSummary };
      setCacheSummary(data.summary);
      setMonitors((prev) => prev.map((m) => ({ ...m, pricing: null, fromCache: false })));
      await loadCacheVault();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not clear cache.');
    }
  };

  const handleUpdateTtl = async (ttlHours: number) => {
    try {
      const res = await fetch('/api/cache/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttlHours }),
      });
      if (!res.ok) throw new Error('Failed to update TTL.');
      const data = (await res.json()) as { summary: CacheSummary };
      setCacheSummary(data.summary);
      await loadCacheVault();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Could not update cache TTL.');
    }
  };

  const visibleMonitors = () => monitors().slice(0, visibleCount());
  const uncachedVisibleSkus = () =>
    visibleMonitors()
      .filter((m) => !m.pricing)
      .slice(0, AUTO_FETCH_LIMIT)
      .map((m) => m.sku);
  const pricedInResults = () =>
    monitors().filter(
      (m) => m.pricing?.bestPriceEur !== null && m.pricing?.bestPriceEur !== undefined
    ).length;

  const selectedSort = () => SORT_OPTIONS.find((o) => o.value === appliedFilters().sortBy);

  return (
    <div>
      <TopBar
        activeTab={activeTab()}
        onSelectTab={selectTab}
        onSyncCatalog={() => void syncCatalog(true)}
        isSyncingCatalog={isSyncingCatalog()}
        cachedCount={cacheSummary()?.validCached ?? 0}
        compareCount={compareSkus().length}
      />

      <Show when={errorBanner()}>
        {(message) => (
          <div class="page notice">
            <Alert
              tone="danger"
              showIcon
              fluid
              role="alert"
              description={message()}
              action={
                <Button size="xs" variant="secondary" onClick={() => setErrorBanner(null)}>
                  Dismiss
                </Button>
              }
            />
          </div>
        )}
      </Show>

      <Show when={activeTab() === 'finder'}>
        <main class="page view">
          <div class="view-head">
            <div>
              <Text as="h1" class="view-title">
                Italian Monitor Price Finder
              </Text>
              <p class="view-lede">
                Filter tested displays from{' '}
                <Link
                  as="a"
                  href="https://monitor.deals/"
                  target="_blank"
                  rel="noopener noreferrer"
                  variant="underline"
                >
                  monitor.deals
                </Link>{' '}
                and submit to fetch &amp; cache live EUR prices from Amazon.it, MediaWorld.it,
                Unieuro.it, and Euronics.it.
              </p>
            </div>

            <div class="finder-meta">
              <span class="mono strong">{catalogMeta()?.total ?? 0} catalog models</span>
              <Sep />
              <span class="mono tone-success">
                {cacheSummary()?.validCached ?? 0} cached IT prices
              </span>
              <Show when={catalogMeta()?.syncedAt}>
                {(syncedAt) => (
                  <>
                    <Sep />
                    <span>Synced {formatRelativeTime(syncedAt())}</span>
                  </>
                )}
              </Show>
              <Show when={(catalogMeta()?.specCoverage?.total ?? 0) > 0}>
                <Sep />
                <span
                  class={`mono ${catalogMeta()?.specCoverage.pending ? 'tone-caution' : ''}`}
                  title="Panel details and dimming zones from monitor.deals, used to detect Mini LED"
                >
                  {catalogMeta()?.specCoverage.pending
                    ? `Loading panel specs ${catalogMeta()?.specCoverage.loaded}/${catalogMeta()?.specCoverage.total}…`
                    : `${catalogMeta()?.specCoverage.loaded}/${catalogMeta()?.specCoverage.total} with panel specs`}
                </span>
              </Show>
            </div>
          </div>

          <div class="presets">
            <Text size="xs" tone="muted" weight="medium">
              Quick searches
            </Text>
            <For each={QUICK_PRESETS}>
              {(preset) => (
                <Button
                  size="xs"
                  pill
                  variant="secondary"
                  onClick={() => handlePresetClick(preset.patch)}
                >
                  {preset.label}
                </Button>
              )}
            </For>
          </div>

          <div class="finder-layout">
            <FilterRail
              filters={draftFilters()}
              facets={catalogMeta()?.facets ?? null}
              onChange={setDraftFilters}
              onSubmit={() => void executeSearch(draftFilters(), true)}
              onReset={handleResetFilters}
              isSearching={isSearching()}
              isFetchingPrices={Boolean(batchProgress()?.running)}
              activeFilterCount={activeFilterCount()}
            />

            <div class="results">
              <div class="results-toolbar">
                <div class="finder-meta">
                  <span class="mono strong">
                    {monitors().length} matching monitor{monitors().length === 1 ? '' : 's'}
                  </span>
                  <Sep />
                  <span class="mono">{pricedInResults()} with EUR quotes</span>
                  <Show when={batchProgress()}>
                    {(progress) => (
                      <>
                        <Sep />
                        <span class="mono tone-caution" role="status">
                          Fetching IT prices ({progress().completed}/{progress().total})
                        </span>
                      </>
                    )}
                  </Show>
                </div>

                <div class="toolbar-actions">
                  <Show
                    when={batchProgress()?.running}
                    fallback={
                      <>
                        <Show when={uncachedVisibleSkus().length > 0}>
                          <Button
                            size="xs"
                            variant="tertiary"
                            leftIcon={<PlayIcon size="12px" />}
                            onClick={() => void runWavesForSkus(uncachedVisibleSkus(), false)}
                          >
                            Fetch {uncachedVisibleSkus().length} Uncached
                          </Button>
                        </Show>
                        <Show when={visibleMonitors().length > 0}>
                          <Button
                            size="xs"
                            variant="secondary"
                            leftIcon={<RefreshIcon size="12px" />}
                            onClick={() =>
                              void runWavesForSkus(
                                visibleMonitors()
                                  .slice(0, 6)
                                  .map((m) => m.sku),
                                true
                              )
                            }
                          >
                            Refresh Top 6
                          </Button>
                        </Show>
                      </>
                    }
                  >
                    <Button
                      size="xs"
                      variant="negative"
                      leftIcon={<SquareIcon size="12px" />}
                      onClick={() => {
                        cancelBatch = true;
                        setBatchProgress(null);
                      }}
                    >
                      Stop Batch
                    </Button>
                  </Show>

                  <Select
                    size="xs"
                    aria-label="Sort monitors"
                    classes={{ root: 'sort-select' }}
                    options={SORT_OPTIONS}
                    optionValue="value"
                    optionTextValue="label"
                    itemLabel={(option) => option.label}
                    valueComponent={(state) => (
                      <span class="link-with-icon">
                        <ArrowDownUpIcon size="14px" /> {state().label}
                      </span>
                    )}
                    value={selectedSort()}
                    onChange={(option) => {
                      if (option) handleSortChange((option as { value: SortOption }).value);
                    }}
                  />
                </div>
              </div>

              <Show when={batchProgress()}>
                {(progress) => (
                  <div class="batch-progress">
                    <Progress
                      size="sm"
                      aria-label="Fetching Italian prices"
                      value={progress().completed}
                      maxValue={Math.max(1, progress().total)}
                    />
                  </div>
                )}
              </Show>

              <div class="island island-flush">
                <div class="rows-head">
                  <div>Display &amp; Hardware Specs</div>
                  <div class="rows-head-price">Amazon.it (EUR)</div>
                  <div class="rows-head-price">MediaWorld.it (EUR)</div>
                  <div class="rows-head-price">Unieuro.it (EUR)</div>
                  <div class="rows-head-price">Euronics.it (EUR)</div>
                  <div class="rows-head-actions" style={{ 'text-align': 'right' }}>
                    Actions
                  </div>
                </div>

                <Show
                  when={!(isSearching() || (isSyncingCatalog() && monitors().length === 0))}
                  fallback={
                    <div aria-busy="true" aria-label="Loading monitors">
                      <For each={[0, 1, 2, 3, 4, 5]}>
                        {() => (
                          <div class="monitor-row">
                            <Stack direction="row" gap="4" align="center">
                              <Skeleton width="104px" height="72px" radius="var(--cui-radius-md)" />
                              <Stack gap="2" style={{ flex: '1' }}>
                                <Skeleton width="14rem" height="1rem" />
                                <Skeleton width="18rem" height="0.75rem" />
                              </Stack>
                            </Stack>
                          </div>
                        )}
                      </For>
                    </div>
                  }
                >
                  <Show
                    when={visibleMonitors().length > 0}
                    fallback={
                      <div class="empty">
                        <Text as="h2" size="md" weight="semibold">
                          No monitors match these filters
                        </Text>
                        <p>
                          Try broadening your resolution, panel or display technology, refresh
                          rate, or EUR budget constraints.
                        </p>
                        <div class="btn-row">
                          <Button variant="primary" onClick={handleResetFilters}>
                            Reset All Filters
                          </Button>
                        </div>
                      </div>
                    }
                  >
                    <div>
                      <For each={visibleMonitors()}>
                        {(monitor) => (
                          <MonitorRow
                            monitor={monitor}
                            isFetchingPrice={fetchingSkus().has(monitor.sku)}
                            isCompared={compareSkus().includes(monitor.sku)}
                            canAddCompare={compareSkus().length < 4}
                            onFetchPrice={(sku, force) => void handleSingleFetch(sku, force)}
                            onToggleCompare={handleToggleCompare}
                            onInspect={(m) => setInspectedSku(m.sku)}
                          />
                        )}
                      </For>
                    </div>
                  </Show>
                </Show>

                <Show when={monitors().length > visibleCount()}>
                  <div class="load-more">
                    <Button
                      variant="secondary"
                      onClick={() => setVisibleCount((prev) => prev + PAGE_STEP)}
                    >
                      Show More ({monitors().length - visibleCount()} remaining)
                    </Button>
                  </div>
                </Show>
              </div>
            </div>
          </div>
        </main>
      </Show>

      <Show when={activeTab() === 'cache'}>
        <CacheVaultView
          cacheData={cacheVault()}
          isLoading={isLoadingCache()}
          fetchingSkus={fetchingSkus()}
          onRefreshSku={(sku) => void handleSingleFetch(sku, true)}
          onDeleteSku={(sku) => void handleDeleteCachedSku(sku)}
          onClearAll={() => void handleClearAllCache()}
          onUpdateTtl={(hrs) => void handleUpdateTtl(hrs)}
          onReturnToFinder={() => selectTab('finder')}
        />
      </Show>

      <Show when={activeTab() === 'compare'}>
        <CompareView
          monitors={comparedMonitors()}
          fetchingSkus={fetchingSkus()}
          onRemove={handleToggleCompare}
          onClearAll={() => setCompareSkus([])}
          onFetchPrice={(sku, force) => void handleSingleFetch(sku, force)}
          onReturnToFinder={() => selectTab('finder')}
        />
      </Show>

      <Show when={activeTab() === 'methodology'}>
        <MethodologyView
          catalogTotal={catalogMeta()?.total ?? 0}
          ttlHours={cacheSummary()?.ttlHours ?? 6}
          onReturnToFinder={() => selectTab('finder')}
        />
      </Show>

      <DetailDrawer
        monitor={inspectedMonitor()}
        isFetching={inspectedMonitor() ? fetchingSkus().has(inspectedMonitor()!.sku) : false}
        onClose={() => setInspectedSku(null)}
        onRefreshPrice={(sku) => void handleSingleFetch(sku, true)}
      />

      <footer class="footer">
        <div class="page footer-row">
          <span>
            DisplayIndex · Hardware catalog sourced from monitor.deals · Italian retail offers from
            Amazon.it, MediaWorld.it, Unieuro.it, and Euronics.it
          </span>
          <Button size="xs" ghost variant="secondary" onClick={() => selectTab('methodology')}>
            Pricing &amp; Cache Methodology
          </Button>
        </div>
      </footer>
    </div>
  );
}
