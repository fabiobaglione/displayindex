import { Button, Sheet, Spinner } from '@codeui/solid';
import { createMemo, For, Show } from 'solid-js';
import type { MonitorWithPrices, StoreOffer } from '../types/monitor';
import {
  formatAvailability,
  formatDimming,
  formatEur,
  formatRecommendation,
  formatRelativeTime,
  formatRemainingTtl,
  formatTechnologySource,
  formatUsd,
  safeExternalUrl,
} from '../utils/format';
import { ExternalLinkIcon, RefreshIcon } from './icons';
import { MonitorThumbnail } from './MonitorThumbnail';
import { Sep } from './Sep';
import { StoreLink } from './StoreLink';

interface DetailDrawerProps {
  monitor: MonitorWithPrices | null;
  isFetching: boolean;
  onClose: () => void;
  onRefreshPrice: (sku: string) => void;
}

function StoreDetailBlock(props: { title: string; offer: StoreOffer | null; isBest: boolean }) {
  const avail = () => (props.offer ? formatAvailability(props.offer.availability) : null);
  const hasPrice = () => props.offer?.priceEur !== null && props.offer?.priceEur !== undefined;

  return (
    <div class="offer-block">
      <div class="offer-top">
        <div>
          <div class="offer-title">
            <strong>{props.title}</strong>
            <Show when={props.isBest && hasPrice()}>
              <Sep />
              <span class="tone-success">Best Italian price</span>
            </Show>
          </div>
          <Show when={props.offer?.productTitle}>
            <p class="offer-product">{props.offer?.productTitle}</p>
          </Show>
        </div>
        <div class="offer-price">
          <div
            class={`price-value ${!hasPrice() ? 'is-missing' : props.isBest ? 'is-winner' : ''}`}
          >
            {props.offer
              ? props.offer.priceEur !== null
                ? formatEur(props.offer.priceEur)
                : 'Not listed'
              : '—'}
          </div>
          <Show when={avail()}>
            {(a) => <div class={`${a().toneClass} price-sub`}>{a().label}</div>}
          </Show>
        </div>
      </div>

      <div class="offer-foot">
        <span>
          {props.offer?.sellerNote
            ? props.offer.sellerNote
            : props.offer?.method === 'direct'
              ? 'Direct store fetch'
              : 'No active EUR offer detected'}
        </span>
        <StoreLink
          url={props.offer?.productUrl}
          label={
            props.offer?.isDirectProductUrl ? `Open on ${props.title}` : `Search on ${props.title}`
          }
        />
      </div>
    </div>
  );
}

export function DetailDrawer(props: DetailDrawerProps) {
  // Keep the last inspected monitor mounted while the sheet plays its exit motion.
  const shown = createMemo<MonitorWithPrices | null>(
    (prev) => props.monitor ?? prev ?? null
  );

  return (
    <Sheet
      side="right"
      open={props.monitor !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
      title={shown()?.fullName}
      closeLabel="Close monitor details"
      class="detail-sheet"
    >
      <Show when={shown()}>{(monitor) => (
          <DetailBody
            monitor={monitor()}
            isFetching={props.isFetching}
            onRefreshPrice={props.onRefreshPrice}
          />
        )}</Show>
    </Sheet>
  );
}

function DetailBody(props: {
  monitor: MonitorWithPrices;
  isFetching: boolean;
  onRefreshPrice: (sku: string) => void;
}) {
  const rec = () => formatRecommendation(props.monitor.recommended);
  const pricing = () => props.monitor.pricing;
  const youtubeUrl = () =>
    props.monitor.reviewYoutubeCode
      ? `https://www.youtube.com/watch?v=${props.monitor.reviewYoutubeCode}`
      : null;

  const specs = () => {
    const monitor = props.monitor;
    const detail = monitor.specs;
    const technologySource = formatTechnologySource(monitor.displayTechnologySource);
    return [
      { label: 'Brand', value: monitor.brand },
      { label: 'SKU', value: monitor.sku, mono: true },
      { label: 'Panel technology', value: monitor.panelType },
      {
        label: 'Display technology',
        value: technologySource
          ? `${monitor.displayTechnology} (via ${technologySource})`
          : monitor.displayTechnology,
      },
      { label: 'Panel details', value: detail?.panelDetails ?? '—' },
      { label: 'Local dimming', value: formatDimming(detail) ?? '—' },
      { label: 'HDR rating', value: detail?.hdrRating ?? '—' },
      { label: 'Subpixel layout', value: detail?.subpixel ?? '—' },
      { label: 'Coating', value: detail?.coating ?? '—' },
      {
        label: 'Native resolution',
        value: `${monitor.resolution} (${monitor.resolutionLabel})`,
        mono: true,
      },
      { label: 'Screen diagonal', value: `${monitor.sizeInches}"`, mono: true },
      { label: 'Max refresh rate', value: `${monitor.refreshHz} Hz`, mono: true },
      {
        label: 'Response time',
        value: monitor.responseMs !== null ? `${monitor.responseMs} ms` : '—',
        mono: true,
      },
      { label: 'US reference low', value: formatUsd(monitor.usLowPriceUsd), mono: true },
      { label: 'US MSRP', value: formatUsd(monitor.msrpUsd), mono: true },
      { label: 'Amazon ASIN', value: monitor.asin ?? '—', mono: true },
    ];
  };

  return (
    <>
      <div class="meta-line">
        <span>{props.monitor.brand}</span>
        <Show when={rec()}>
          {(r) => (
            <>
              <Sep />
              <span class={r().toneClass}>{r().label}</span>
            </>
          )}
        </Show>
        <Sep />
        <span class="mono">Rank #{props.monitor.sortRank}</span>
      </div>

      <div class="detail-block detail-lede">
        <MonitorThumbnail
          imagePath={props.monitor.imagePath}
          fullName={props.monitor.fullName}
          sizeInches={props.monitor.sizeInches}
          sizeClass="thumb-size-drawer"
        />
        <div class="detail-links">
          <Show when={safeExternalUrl(props.monitor.monitorDealsUrl)}>
            {(href) => (
              <a class="inline-link link-with-icon" href={href()} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon size="14px" />
                View listing on monitor.deals
              </a>
            )}
          </Show>
          <Show when={safeExternalUrl(youtubeUrl())}>
            {(href) => (
              <a class="inline-link link-with-icon" href={href()} target="_blank" rel="noopener noreferrer">
                <ExternalLinkIcon size="14px" />
                Watch Monitors Unboxed review
              </a>
            )}
          </Show>
          <Button
            size="sm"
            variant="primary"
            disabled={props.isFetching}
            onClick={() => props.onRefreshPrice(props.monitor.sku)}
            leftIcon={
              props.isFetching ? <Spinner size="sm" /> : <RefreshIcon />
            }
          >
            {props.isFetching
              ? 'Checking Italian stores…'
              : pricing()
                ? 'Force Refresh IT Prices'
                : 'Fetch IT Prices Now'}
          </Button>
        </div>
      </div>

      <Show when={props.monitor.note}>
        <div class="detail-block">
          <h3 class="quiet">Editorial note</h3>
          <p class="tone-muted">{props.monitor.note}</p>
        </div>
      </Show>

      <section class="detail-block">
        <div class="detail-head">
          <h3>Italian Retail Offers (EUR)</h3>
          <Show when={pricing()}>
            {(p) => (
              <span class="mono tone-hint">
                Checked {formatRelativeTime(p().fetchedAt)} · {formatRemainingTtl(p().expiresAt)}
              </span>
            )}
          </Show>
        </div>

        <Show when={pricing()?.errorMessage}>
          <p class="tone-danger" role="alert">
            {pricing()?.errorMessage}
          </p>
        </Show>

        <div class="offer-island">
          <StoreDetailBlock
            title="Amazon.it"
            offer={pricing()?.amazon ?? null}
            isBest={pricing()?.bestStore === 'amazon.it'}
          />
          <StoreDetailBlock
            title="MediaWorld.it"
            offer={pricing()?.mediaworld ?? null}
            isBest={pricing()?.bestStore === 'mediaworld.it'}
          />
          <StoreDetailBlock
            title="Unieuro.it"
            offer={pricing()?.unieuro ?? null}
            isBest={pricing()?.bestStore === 'unieuro.it'}
          />
          <StoreDetailBlock
            title="Euronics.it"
            offer={pricing()?.euronics ?? null}
            isBest={pricing()?.bestStore === 'euronics.it'}
          />
        </div>
      </section>

      <Show when={(pricing()?.groundingSources.length ?? 0) > 0}>
        <section class="detail-block">
          <h3 class="quiet">Verified lookup sources</h3>
          <ul class="sources">
            <For each={pricing()?.groundingSources ?? []}>
              {(src) => (
                <Show when={safeExternalUrl(src.uri)}>
                  {(safeUri) => (
                    <li class="truncate">
                      <a
                        class="inline-link link-with-icon"
                        href={safeUri()}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <span class="truncate">{src.title}</span>
                      </a>
                    </li>
                  )}
                </Show>
              )}
            </For>
          </ul>
        </section>
      </Show>

      <section class="detail-block">
        <h3>Hardware Specifications</h3>
        <dl class="spec-list">
          <For each={specs()}>
            {(row) => (
              <div>
                <dt>{row.label}</dt>
                <dd class={row.mono ? 'mono' : undefined}>{row.value}</dd>
              </div>
            )}
          </For>
        </dl>
      </section>
    </>
  );
}
