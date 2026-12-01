import { Button, Text } from '@codeui/solid';
import { ArrowUpRightIcon } from './icons';

interface MethodologyViewProps {
  catalogTotal: number;
  ttlHours: number;
  onReturnToFinder: () => void;
}

export function MethodologyView(props: MethodologyViewProps) {
  return (
    <section class="page page-narrow view">
      <div class="view-head">
        <div>
          <Text as="h1" class="view-title">
            How DisplayIndex Works
          </Text>
          <p class="view-lede">
            DisplayIndex bridges the enthusiast hardware catalog curated on monitor.deals with live
            Italian retail pricing from Amazon.it, MediaWorld.it, Unieuro.it, and Euronics.it,
            keeping responses fast through disk-backed server caching.
          </p>
        </div>
      </div>

      <div class="island method-list">
        <div class="method-step">
          <Text as="h2" size="sm" weight="semibold">
            01. Catalog Source
          </Text>
          <div class="method-body">
            <p>
              Hardware specifications, panel types (QD-OLED, WOLED, IPS LCD, VA LCD), display
              technologies (including Mini LED), refresh rates, editorial verdicts, and review
              notes are synced directly from{' '}
              <a
                class="inline-link link-with-icon"
                href="https://monitor.deals/"
                target="_blank"
                rel="noopener noreferrer"
              >
                monitor.deals
                <ArrowUpRightIcon size="14px" />
              </a>{' '}
              ({props.catalogTotal > 0 ? `${props.catalogTotal} active monitors` : 'live catalog'}
              ).
            </p>
            <p>
              The catalog snapshot refreshes automatically every 30 minutes or on demand using the
              Sync Catalog button in the top bar.
            </p>
            <p>
              The deals feed only labels the panel type, so DisplayIndex also loads each
              monitor&apos;s detailed panel specs from monitor.deals (panel details, local dimming
              zones, HDR rating) and caches them for a week. A monitor is classified as Mini LED
              when its specs name a Mini-LED backlight or list a full-array backlight with 500+
              zones; specs reporting no local dimming or edge-lit zones override weaker signals.
              Until specs load, the model name, editorial notes, and cached Italian retailer
              product titles are used as fallbacks.
            </p>
          </div>
        </div>

        <div class="method-step">
          <Text as="h2" size="sm" weight="semibold">
            02. Italian Retail Lookup
          </Text>
          <div class="method-body">
            <p>
              When you submit a filtered search, DisplayIndex queries current EUR offers on{' '}
              <strong>Amazon.it</strong>, <strong>MediaWorld.it</strong>,{' '}
              <strong>Unieuro.it</strong>, and <strong>Euronics.it</strong> for the matching
              monitors.
            </p>
            <p>
              The server reads Amazon.it product pages by ASIN, follows MediaWorld.it search
              results to product pages, parses Unieuro.it search state, and matches monitors
              against the Euronics.it monitor category before reading the product page&apos;s
              structured data. Candidates must contain the monitor brand and every distinctive
              model token, so a nearby variant never inherits another model&apos;s price. Only
              explicitly observed EUR prices are displayed—USD reference prices are never
              converted into fake Italian quotes.
            </p>
          </div>
        </div>

        <div class="method-step">
          <Text as="h2" size="sm" weight="semibold">
            03. Server-Side Caching
          </Text>
          <div class="method-body">
            <p>
              Every fetched price set is persisted atomically on the server and reused for{' '}
              <strong class="mono">{props.ttlHours} hours</strong> (configurable in Cached
              Prices). Duplicate concurrent requests for the same monitor SKU are coalesced
              automatically.
            </p>
            <p>
              You can force-refresh any individual monitor row, refresh all visible results, or
              purge stale records at any time.
            </p>
          </div>
        </div>
      </div>

      <div class="btn-row" style={{ 'margin-top': 'var(--cui-space-4)' }}>
        <Button variant="primary" onClick={props.onReturnToFinder}>
          Back to Monitor Finder
        </Button>
      </div>
    </section>
  );
}
