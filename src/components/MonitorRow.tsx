import { Button, Skeleton, Tooltip } from '@codeui/solid';
import { Show } from 'solid-js';
import type { MonitorWithPrices, StoreOffer } from '../types/monitor';
import {
  formatAvailability,
  formatDimming,
  formatEur,
  formatRecommendation,
  formatRelativeTime,
  formatUsd,
} from '../utils/format';
import { CheckIcon, RefreshIcon, ScaleIcon } from './icons';
import { MonitorThumbnail } from './MonitorThumbnail';
import { Sep } from './Sep';
import { StoreLink } from './StoreLink';

interface MonitorRowProps {
  monitor: MonitorWithPrices;
  isFetchingPrice: boolean;
  isCompared: boolean;
  canAddCompare: boolean;
  onFetchPrice: (sku: string, forceRefresh: boolean) => void;
  onToggleCompare: (sku: string) => void;
  onInspect: (monitor: MonitorWithPrices) => void;
}

interface StorePriceCellProps {
  label: string;
  offer: StoreOffer | null;
  isWinner: boolean;
  deltaEur: number | null;
  isFetching: boolean;
}

function StorePriceCell(props: StorePriceCellProps) {
  return (
    <div class="price-cell">
      <Show
        when={!props.isFetching}
        fallback={
          <>
            <span class="price-cell-label">{props.label}</span>
            <Skeleton width="6rem" height="1.25rem" />
            <Skeleton width="4rem" height="0.75rem" />
          </>
        }
      >
        <Show
          when={props.offer}
          fallback={
            <>
              <span class="price-cell-label">{props.label}</span>
              <span class="price-value is-missing">Not fetched</span>
              <span class="price-sub tone-hint">Queued or manual</span>
            </>
          }
        >
          {(offer) => {
            const avail = () => formatAvailability(offer().availability);
            const hasPrice = () => offer().priceEur !== null;
            return (
              <>
                <div class="price-cell-label">
                  <span>{props.label}</span>
                  <Show when={props.isWinner && hasPrice()}>
                    <Sep />
                    <span class="tone-success">
                      {props.deltaEur !== null && props.deltaEur > 0
                        ? `Save ${formatEur(props.deltaEur)}`
                        : 'Lowest'}
                    </span>
                  </Show>
                </div>
                <span
                  class={`price-value ${
                    !hasPrice() ? 'is-missing' : props.isWinner ? 'is-winner' : ''
                  }`}
                >
                  {hasPrice() ? formatEur(offer().priceEur) : 'Unavailable'}
                </span>
                <div class="price-sub">
                  <span class={avail().toneClass}>{avail().label}</span>
                  <Show when={offer().productUrl}>
                    <Sep />
                    <StoreLink
                      url={offer().productUrl}
                      label={offer().isDirectProductUrl ? 'Open offer' : 'Search store'}
                    />
                  </Show>
                </div>
              </>
            );
          }}
        </Show>
      </Show>
    </div>
  );
}

export function MonitorRow(props: MonitorRowProps) {
  const rec = () => formatRecommendation(props.monitor.recommended);
  const pricing = () => props.monitor.pricing;
  const technologyLabel = () =>
    props.monitor.displayTechnology === props.monitor.panelType ||
    props.monitor.displayTechnology === 'Unknown'
      ? props.monitor.panelType
      : `${props.monitor.displayTechnology} (${props.monitor.panelType})`;
  const dimmingLabel = () =>
    props.monitor.specs?.backlight === 'mini_led' ||
    props.monitor.specs?.backlight === 'full_array'
      ? formatDimming(props.monitor.specs)
      : null;
  const compareTitle = () =>
    props.isCompared
      ? 'Remove from comparison'
      : props.canAddCompare
        ? 'Add to side-by-side comparison'
        : 'Comparison limit reached (4 monitors)';

  return (
    <article class="monitor-row">
      <div class="row-grid">
        {/* Monitor identity & hardware specs */}
        <div class="row-identity">
          <button
            type="button"
            class="thumb-button"
            onClick={() => props.onInspect(props.monitor)}
            aria-label={`Inspect details for ${props.monitor.fullName}`}
          >
            <MonitorThumbnail
              imagePath={props.monitor.imagePath}
              fullName={props.monitor.fullName}
              sizeInches={props.monitor.sizeInches}
              sizeClass="thumb-size-row"
            />
          </button>

          <div class="row-identity-body">
            <div class="row-title">
              <button
                type="button"
                class="row-title-button"
                onClick={() => props.onInspect(props.monitor)}
              >
                {props.monitor.fullName}
              </button>
              <Show when={rec()}>
                {(r) => <span class={`${r().toneClass} spec-badge`}>{r().label}</span>}
              </Show>
            </div>

            <div class="spec-line">
              <span>{props.monitor.sizeInches}&Prime;</span>
              <Sep />
              <span>{props.monitor.resolution}</span>
              <Sep />
              <span class="sans">{technologyLabel()}</span>
              <Show when={dimmingLabel()}>
                {(label) => (
                  <>
                    <Sep />
                    <span>{label()}</span>
                  </>
                )}
              </Show>
              <Sep />
              <span>{props.monitor.refreshHz} Hz</span>
              <Show when={props.monitor.responseMs !== null}>
                <Sep />
                <span>{props.monitor.responseMs} ms</span>
              </Show>
            </div>

            <div class="meta-line">
              <Show when={props.monitor.usLowPriceUsd !== null}>
                <span class="mono">US ref {formatUsd(props.monitor.usLowPriceUsd)}</span>
              </Show>
              <Show when={pricing()}>
                {(p) => (
                  <>
                    <Show when={props.monitor.usLowPriceUsd !== null}>
                      <Sep />
                    </Show>
                    <span>
                      {props.monitor.fromCache ? 'Cached' : 'Live'}{' '}
                      {formatRelativeTime(p().fetchedAt)}
                    </span>
                  </>
                )}
              </Show>
              <Show when={props.monitor.note}>
                <Sep />
                <span class="note truncate">{props.monitor.note}</span>
              </Show>
            </div>
          </div>
        </div>

        <StorePriceCell
          label="Amazon.it"
          offer={pricing()?.amazon ?? null}
          isWinner={pricing()?.bestStore === 'amazon.it'}
          deltaEur={pricing()?.priceDeltaEur ?? null}
          isFetching={props.isFetchingPrice}
        />
        <StorePriceCell
          label="MediaWorld.it"
          offer={pricing()?.mediaworld ?? null}
          isWinner={pricing()?.bestStore === 'mediaworld.it'}
          deltaEur={pricing()?.priceDeltaEur ?? null}
          isFetching={props.isFetchingPrice}
        />
        <StorePriceCell
          label="Unieuro.it"
          offer={pricing()?.unieuro ?? null}
          isWinner={pricing()?.bestStore === 'unieuro.it'}
          deltaEur={pricing()?.priceDeltaEur ?? null}
          isFetching={props.isFetchingPrice}
        />
        <StorePriceCell
          label="Euronics.it"
          offer={pricing()?.euronics ?? null}
          isWinner={pricing()?.bestStore === 'euronics.it'}
          deltaEur={pricing()?.priceDeltaEur ?? null}
          isFetching={props.isFetchingPrice}
        />

        <div class="row-actions">
          <Button
            size="xs"
            variant="secondary"
            disabled={props.isFetchingPrice}
            onClick={() => props.onFetchPrice(props.monitor.sku, Boolean(pricing()))}
            leftIcon={<RefreshIcon size="12px" class={props.isFetchingPrice ? 'spin' : undefined} />}
          >
            {props.isFetchingPrice ? 'Fetching…' : pricing() ? 'Refresh' : 'Fetch Price'}
          </Button>

          <Tooltip content={compareTitle()}>
            <Button
              size="xs"
              variant={props.isCompared ? 'tertiary' : 'secondary'}
              ghost={!props.isCompared}
              aria-pressed={props.isCompared ? 'true' : 'false'}
              disabled={!props.isCompared && !props.canAddCompare}
              onClick={() => props.onToggleCompare(props.monitor.sku)}
              leftIcon={props.isCompared ? <CheckIcon size="12px" /> : <ScaleIcon size="12px" />}
            >
              {props.isCompared ? 'Added' : 'Compare'}
            </Button>
          </Tooltip>
        </div>
      </div>
    </article>
  );
}
