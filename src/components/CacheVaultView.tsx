import {
  Button,
  IconButton,
  SegmentedControl,
  SegmentedControlItem,
  Table,
  TableScrollArea,
  Text,
  Tooltip,
} from '@codeui/solid';
import { createSignal, For, Show } from 'solid-js';
import type { CacheListResponse, StoreOffer } from '../types/monitor';
import { formatEur, formatRelativeTime, formatRemainingTtl } from '../utils/format';
import { offerFor, STORES } from '../utils/stores';
import { DatabaseIcon, RefreshIcon, TrashIcon } from './icons';
import { StoreLink } from './StoreLink';

interface CacheVaultViewProps {
  cacheData: CacheListResponse | null;
  isLoading: boolean;
  fetchingSkus: Set<string>;
  onRefreshSku: (sku: string) => void;
  onDeleteSku: (sku: string) => void;
  onClearAll: () => void;
  onUpdateTtl: (hours: number) => void;
  onReturnToFinder: () => void;
}

const TTL_OPTIONS = [1, 6, 12, 24];

type StoreFilter = 'all' | 'priced' | 'amazon.it' | 'mediaworld.it' | 'unieuro.it' | 'euronics.it';

const FILTER_TABS: Array<{ id: StoreFilter; label: string }> = [
  { id: 'all', label: 'All Cached' },
  { id: 'priced', label: 'With EUR Price' },
  { id: 'amazon.it', label: 'Amazon.it Winner' },
  { id: 'mediaworld.it', label: 'MediaWorld.it Winner' },
  { id: 'unieuro.it', label: 'Unieuro.it Winner' },
  { id: 'euronics.it', label: 'Euronics.it Winner' },
];

function PriceCell(props: { offer: StoreOffer | null; isWinner: boolean }) {
  const hasPrice = () => props.offer?.priceEur !== null && props.offer?.priceEur !== undefined;
  return (
    <td class="num">
      <div
        class={`cell-money ${!hasPrice() ? 'is-missing' : props.isWinner ? 'is-winner' : ''}`}
      >
        {hasPrice() ? formatEur(props.offer?.priceEur) : 'Unavailable'}
      </div>
      <StoreLink
        url={props.offer?.productUrl}
        label={props.offer?.isDirectProductUrl ? 'Offer' : 'Search'}
      />
    </td>
  );
}

export function CacheVaultView(props: CacheVaultViewProps) {
  const [storeFilter, setStoreFilter] = createSignal<StoreFilter>('all');

  const summary = () => props.cacheData?.summary;
  const entries = () =>
    (props.cacheData?.entries ?? []).filter((entry) => {
      const filter = storeFilter();
      if (filter === 'all') return true;
      if (filter === 'priced') return entry.bestPriceEur !== null;
      return entry.bestStore === filter;
    });

  const metrics = () => [
    { label: 'Cached monitors', value: summary()?.totalCached ?? 0 },
    { label: 'Fresh entries', value: summary()?.validCached ?? 0, tone: 'tone-success' },
    { label: 'Amazon.it prices found', value: summary()?.amazonFoundCount ?? 0 },
    { label: 'MediaWorld.it prices found', value: summary()?.mediaworldFoundCount ?? 0 },
    { label: 'Unieuro.it prices found', value: summary()?.unieuroFoundCount ?? 0 },
    { label: 'Euronics.it prices found', value: summary()?.euronicsFoundCount ?? 0 },
  ];

  return (
    <section class="page view">
      <div class="view-head">
        <div>
          <Text as="h1" class="view-title">
            Cached Italian Prices
          </Text>
          <p class="view-lede">
            Server-side disk cache for Amazon.it, MediaWorld.it, Unieuro.it, and Euronics.it
            offers. Cached entries serve instantly on repeat searches until their TTL expires.
          </p>
        </div>

        <div class="toolbar-actions">
          <Text size="xs" tone="muted" id="ttl-label">
            Cache TTL
          </Text>
          <SegmentedControl
            aria-labelledby="ttl-label"
            size="xs"
            value={String(summary()?.ttlHours ?? '')}
            onChange={(hours) => props.onUpdateTtl(Number(hours))}
          >
            <For each={TTL_OPTIONS}>
              {(hrs) => <SegmentedControlItem value={String(hrs)}>{hrs}h</SegmentedControlItem>}
            </For>
          </SegmentedControl>

          <Show when={(summary()?.totalCached ?? 0) > 0}>
            <Button
              size="sm"
              variant="secondary"
              onClick={props.onClearAll}
              leftIcon={<TrashIcon />}
            >
              Purge Cache
            </Button>
          </Show>
        </div>
      </div>

      <div class="island metrics">
        <For each={metrics()} keyed={false}>
          {(metric) => (
            <div>
              <div class="metric-label">{metric().label}</div>
              <div class={`metric-value ${metric().tone ?? ''}`}>{metric().value}</div>
            </div>
          )}
        </For>
      </div>

      <div class="filter-bar">
        <SegmentedControl
          aria-label="Filter cached entries"
          size="xs"
          value={storeFilter()}
          onChange={(value) => setStoreFilter(value as StoreFilter)}
        >
          <For each={FILTER_TABS}>
            {(tab) => <SegmentedControlItem value={tab.id}>{tab.label}</SegmentedControlItem>}
          </For>
        </SegmentedControl>
      </div>

      <Show
        when={!(props.isLoading && !props.cacheData)}
        fallback={
          <div class="island empty" role="status">
            <p>Loading cached Italian prices…</p>
          </div>
        }
      >
        <Show
          when={entries().length > 0}
          fallback={
            <div class="island empty">
              <DatabaseIcon size="32px" class="empty-icon" />
              <Text as="h2" size="md" weight="semibold">
                No cached Italian prices yet
              </Text>
              <p>
                Submit a filtered search in the Monitor Finder or fetch individual monitor prices
                to populate the server-side cache.
              </p>
              <div class="btn-row">
                <Button variant="primary" onClick={props.onReturnToFinder}>
                  Go to Finder
                </Button>
              </div>
            </div>
          }
        >
          <div class="island island-flush">
            <TableScrollArea aria-label="Cached Italian prices">
              <Table class="data-table cache-table">
                <thead>
                  <tr>
                    <th>Monitor</th>
                    <For each={STORES}>{(store) => <th class="num">{store.label}</th>}</For>
                    <th class="num">Best Delta</th>
                    <th>Cache Age</th>
                    <th class="num">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  <For each={entries()}>
                    {(entry) => {
                      const isFetching = () => props.fetchingSkus.has(entry.sku);
                      return (
                        <tr>
                          <td>
                            <Text weight="medium">
                              {entry.brand} {entry.model}
                            </Text>
                            <div class="cell-sub">
                              {entry.sku}
                              {entry.monitor
                                ? ` · ${entry.monitor.sizeInches}" · ${entry.monitor.resolution} · ${entry.monitor.displayTechnology}`
                                : ''}
                            </div>
                          </td>

                          <For each={STORES}>
                            {(store) => (
                              <PriceCell
                                offer={offerFor(entry, store)}
                                isWinner={
                                  entry.bestStore === store.id &&
                                  offerFor(entry, store)?.priceEur !== null &&
                                  offerFor(entry, store)?.priceEur !== undefined
                                }
                              />
                            )}
                          </For>

                          <td class="num mono">
                            <Show
                              when={entry.priceDeltaEur !== null && entry.priceDeltaEur > 0}
                              fallback={<span class="tone-hint">—</span>}
                            >
                              <span class="tone-success">
                                −{formatEur(entry.priceDeltaEur)} ({entry.bestStore})
                              </span>
                            </Show>
                          </td>

                          <td class="mono">
                            <div>{formatRelativeTime(entry.fetchedAt)}</div>
                            <div class={entry.isExpired ? 'tone-caution' : 'tone-hint'}>
                              {formatRemainingTtl(entry.expiresAt)}
                            </div>
                          </td>

                          <td class="num">
                            <div class="cell-actions">
                              <Button
                                size="xs"
                                variant="secondary"
                                disabled={isFetching()}
                                onClick={() => props.onRefreshSku(entry.sku)}
                                leftIcon={
                                  <RefreshIcon size="12px" class={isFetching() ? 'spin' : undefined} />
                                }
                              >
                                Refresh
                              </Button>
                              <Tooltip content="Delete cached price">
                                <IconButton
                                  size="xs"
                                  variant="secondary"
                                  aria-label={`Delete cached price for ${entry.brand} ${entry.model}`}
                                  onClick={() => props.onDeleteSku(entry.sku)}
                                >
                                  <TrashIcon size="14px" />
                                </IconButton>
                              </Tooltip>
                            </div>
                          </td>
                        </tr>
                      );
                    }}
                  </For>
                </tbody>
              </Table>
            </TableScrollArea>
          </div>
        </Show>
      </Show>
    </section>
  );
}
