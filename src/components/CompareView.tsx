import { Button, IconButton, Table, TableScrollArea, Text, Tooltip } from '@codeui/solid';
import { For, Show, type Element } from 'solid-js';
import type { MonitorWithPrices } from '../types/monitor';
import {
  formatAvailability,
  formatDimming,
  formatEur,
  formatRecommendation,
  formatUsd,
} from '../utils/format';
import { offerFor, STORES } from '../utils/stores';
import { RefreshIcon, ScaleIcon, TrashIcon } from './icons';
import { MonitorThumbnail } from './MonitorThumbnail';
import { StoreLink } from './StoreLink';

interface CompareViewProps {
  monitors: MonitorWithPrices[];
  fetchingSkus: Set<string>;
  onRemove: (sku: string) => void;
  onClearAll: () => void;
  onFetchPrice: (sku: string, forceRefresh: boolean) => void;
  onReturnToFinder: () => void;
}

interface SpecRow {
  label: string;
  render: (m: MonitorWithPrices) => Element;
  mono?: boolean;
}

const SPEC_ROWS: SpecRow[] = [
  { label: 'Panel technology', render: (m) => m.panelType },
  { label: 'Display technology', render: (m) => m.displayTechnology },
  { label: 'Local dimming', render: (m) => formatDimming(m.specs) ?? '—', mono: true },
  { label: 'HDR rating', render: (m) => m.specs?.hdrRating ?? '—' },
  {
    label: 'Resolution',
    render: (m) => (
      <>
        {m.resolution} · <span class="tone-muted">{m.resolutionLabel}</span>
      </>
    ),
    mono: true,
  },
  { label: 'Diagonal size', render: (m) => <>{m.sizeInches}&Prime;</>, mono: true },
  { label: 'Refresh rate', render: (m) => `${m.refreshHz} Hz`, mono: true },
  {
    label: 'Response time',
    render: (m) => (m.responseMs !== null ? `${m.responseMs} ms` : '—'),
    mono: true,
  },
  {
    label: 'Monitors Unboxed verdict',
    render: (m) => {
      const rec = formatRecommendation(m.recommended);
      return rec ? <span class={rec.toneClass}>{rec.label}</span> : <span class="tone-hint">Unrated</span>;
    },
  },
  { label: 'US reference low', render: (m) => formatUsd(m.usLowPriceUsd), mono: true },
];

export function CompareView(props: CompareViewProps) {
  const lowestBestPrice = () =>
    props.monitors.reduce<number | null>((min, m) => {
      const p = m.pricing?.bestPriceEur ?? null;
      if (p === null) return min;
      return min === null || p < min ? p : min;
    }, null);

  return (
    <Show
      when={props.monitors.length > 0}
      fallback={
        <section class="page page-narrow view">
          <div class="island empty">
            <ScaleIcon size="32px" class="empty-icon" />
            <Text as="h1" size="lg" weight="semibold">
              No monitors selected for comparison
            </Text>
            <p>
              Select up to 4 monitors from the Finder to compare panel specs, refresh rates, and
              live Amazon.it, MediaWorld.it, Unieuro.it, and Euronics.it pricing side by side.
            </p>
            <div class="btn-row">
              <Button variant="primary" onClick={props.onReturnToFinder}>
                Browse Monitor Finder
              </Button>
            </div>
          </div>
        </section>
      }
    >
      <section class="page view">
        <div class="view-head">
          <div>
            <Text as="h1" class="view-title">
              Side-by-Side Comparison
            </Text>
            <p class="view-lede">
              Comparing {props.monitors.length} monitor{props.monitors.length === 1 ? '' : 's'}{' '}
              from monitor.deals with Italian retail pricing.
            </p>
          </div>

          <Button size="sm" variant="secondary" onClick={props.onClearAll} leftIcon={<TrashIcon />}>
            Clear Selection
          </Button>
        </div>

        <div class="island island-flush">
          <TableScrollArea aria-label="Monitor comparison">
            <Table class="data-table compare-table">
              <thead>
                <tr>
                  <th class="compare-label">Specification</th>
                  <For each={props.monitors}>
                    {(m) => {
                      const isFetching = () => props.fetchingSkus.has(m.sku);
                      return (
                        <th class="compare-col">
                          <div class="compare-head">
                            <MonitorThumbnail
                              imagePath={m.imagePath}
                              fullName={m.fullName}
                              sizeInches={m.sizeInches}
                              sizeClass="thumb-size-compare"
                            />
                            <Tooltip content="Remove from comparison">
                              <IconButton
                                size="xs"
                                variant="secondary"
                                ghost
                                aria-label={`Remove ${m.fullName} from comparison`}
                                onClick={() => props.onRemove(m.sku)}
                              >
                                <TrashIcon size="14px" />
                              </IconButton>
                            </Tooltip>
                          </div>
                          <div class="compare-name">{m.fullName}</div>
                          <Button
                            size="xs"
                            variant="tertiary"
                            disabled={isFetching()}
                            onClick={() => props.onFetchPrice(m.sku, Boolean(m.pricing))}
                            leftIcon={
                              <RefreshIcon size="12px" class={isFetching() ? 'spin' : undefined} />
                            }
                          >
                            {isFetching()
                              ? 'Fetching…'
                              : m.pricing
                                ? 'Refresh IT prices'
                                : 'Fetch IT prices'}
                          </Button>
                        </th>
                      );
                    }}
                  </For>
                </tr>
              </thead>

              <tbody>
                <tr class="compare-best">
                  <td class="compare-label">Best Italian Price</td>
                  <For each={props.monitors}>
                    {(m) => {
                      const best = () => m.pricing?.bestPriceEur ?? null;
                      const isCheapest = () => best() !== null && best() === lowestBestPrice();
                      return (
                        <td>
                          <div class={`cell-money ${isCheapest() ? 'is-winner' : ''}`}>
                            {best() !== null ? formatEur(best()) : '—'}
                          </div>
                          <div class="cell-sub">
                            {m.pricing?.bestStore
                              ? `${m.pricing.bestStore}${
                                  isCheapest() && props.monitors.length > 1 ? ' · Lowest' : ''
                                }`
                              : 'Not fetched'}
                          </div>
                        </td>
                      );
                    }}
                  </For>
                </tr>

                <For each={STORES}>
                  {(store) => (
                    <tr>
                      <td class="compare-label">{store.label}</td>
                      <For each={props.monitors}>
                        {(m) => {
                          const offer = () => offerFor(m.pricing, store);
                          const avail = () => {
                            const o = offer();
                            return o ? formatAvailability(o.availability) : null;
                          };
                          return (
                            <td>
                              <div class="cell-money">
                                {offer()
                                  ? offer()?.priceEur !== null
                                    ? formatEur(offer()?.priceEur)
                                    : 'Unavailable'
                                  : '—'}
                              </div>
                              <Show when={avail()}>
                                {(a) => <div class={`compare-cell-text ${a().toneClass}`}>{a().label}</div>}
                              </Show>
                              <StoreLink
                                url={offer()?.productUrl}
                                label={offer()?.isDirectProductUrl ? 'Open offer' : 'Search'}
                              />
                            </td>
                          );
                        }}
                      </For>
                    </tr>
                  )}
                </For>

                <For each={SPEC_ROWS}>
                  {(row) => (
                    <tr>
                      <td class="compare-label">{row.label}</td>
                      <For each={props.monitors}>
                        {(m) => (
                          <td class={`compare-cell-text ${row.mono ? 'mono' : ''}`}>
                            {row.render(m)}
                          </td>
                        )}
                      </For>
                    </tr>
                  )}
                </For>
              </tbody>
            </Table>
          </TableScrollArea>
        </div>
      </section>
    </Show>
  );
}
