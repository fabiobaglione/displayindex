import {
  Button,
  NumberField,
  SegmentedControl,
  SegmentedControlItem,
  Stack,
  TextField,
} from '@codeui/solid';
import { For, Show, type Element } from 'solid-js';
import type { CatalogFacets, SearchFilters } from '../types/monitor';
import { FiltersIcon, ResetIcon, SearchIcon } from './icons';

interface FilterRailProps {
  filters: SearchFilters;
  facets: CatalogFacets | null;
  onChange: (next: SearchFilters) => void;
  onSubmit: () => void;
  onReset: () => void;
  isSearching: boolean;
  isFetchingPrices: boolean;
  activeFilterCount: number;
}

const REFRESH_TIERS = [
  { label: 'Any', value: null },
  { label: '144+', value: 144 },
  { label: '240+', value: 240 },
  { label: '360+', value: 360 },
  { label: '480+', value: 480 },
];

const VERDICT_OPTIONS = [
  { value: 'BestInClass', label: 'Best in class' },
  { value: 'Yes', label: 'Recommended' },
  { value: 'Similar', label: 'Similar panel' },
];

type StringFilterField = 'panels' | 'technologies' | 'resolutions' | 'brands' | 'recommended';

export function FilterRail(props: FilterRailProps) {
  const toggleString = (field: StringFilterField, value: string) => {
    const current = props.filters[field];
    const next = current.includes(value)
      ? current.filter((v) => v !== value)
      : [...current, value];
    props.onChange({ ...props.filters, [field]: next });
  };

  const toggleSize = (size: number) => {
    const next = props.filters.sizes.includes(size)
      ? props.filters.sizes.filter((s) => s !== size)
      : [...props.filters.sizes, size];
    props.onChange({ ...props.filters, sizes: next });
  };

  const refreshValue = () =>
    props.filters.minRefresh === null ? 'any' : String(props.filters.minRefresh);

  return (
    <aside class="rail">
      <form
        class="island rail-form"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmit();
        }}
      >
        <Stack gap="5">
          <div class="rail-head">
            <div class="rail-title">
              <FiltersIcon />
              <span>Monitor Filters</span>
            </div>
            <Show when={props.activeFilterCount > 0}>
              <Button
                size="xs"
                ghost
                variant="secondary"
                onClick={props.onReset}
                leftIcon={<ResetIcon size="12px" />}
              >
                Reset ({props.activeFilterCount})
              </Button>
            </Show>
          </div>

          <TextField
            label="Model, brand, or SKU"
            type="search"
            placeholder="e.g. OLED, MPG 271QRX, LG…"
            value={props.filters.query}
            onChange={(query) => props.onChange({ ...props.filters, query })}
          />

          <ChipSection title="Panel technology">
            <div class="chip-grid cols-2">
              <For each={props.facets?.panels ?? []}>
                {(item) => (
                  <Chip
                    active={props.filters.panels.includes(item.value)}
                    onClick={() => toggleString('panels', item.value)}
                    count={item.count}
                  >
                    {item.value}
                  </Chip>
                )}
              </For>
            </div>
          </ChipSection>

          <ChipSection title="Display technology">
            <div class="chip-grid cols-2">
              <For each={props.facets?.technologies ?? []}>
                {(item) => (
                  <Chip
                    active={props.filters.technologies.includes(item.value)}
                    onClick={() => toggleString('technologies', item.value)}
                    count={item.count}
                  >
                    {item.value}
                  </Chip>
                )}
              </For>
            </div>
          </ChipSection>

          <ChipSection title="Resolution">
            <div class="chip-stack">
              <For each={props.facets?.resolutions ?? []}>
                {(item) => (
                  <Chip
                    active={props.filters.resolutions.includes(item.value)}
                    onClick={() => toggleString('resolutions', item.value)}
                    count={item.count}
                  >
                    <span class="mono">{item.value}</span>{' '}
                    <span class="tone-hint">{item.label}</span>
                  </Chip>
                )}
              </For>
            </div>
          </ChipSection>

          <ChipSection title="Screen size">
            <div class="chip-grid cols-4">
              <For each={props.facets?.sizes ?? []}>
                {(item) => (
                  <Chip
                    active={props.filters.sizes.includes(item.value)}
                    onClick={() => toggleSize(item.value)}
                  >
                    <span class="mono">{item.value}&Prime;</span>
                  </Chip>
                )}
              </For>
            </div>
          </ChipSection>

          <div class="rail-section">
            <span class="rail-label" id="refresh-label">
              Minimum refresh rate (Hz)
            </span>
            <SegmentedControl
              aria-labelledby="refresh-label"
              size="xs"
              fluid
              value={refreshValue()}
              onChange={(value) =>
                props.onChange({
                  ...props.filters,
                  minRefresh: value === 'any' ? null : Number(value),
                })
              }
            >
              <For each={REFRESH_TIERS}>
                {(tier) => (
                  <SegmentedControlItem value={tier.value === null ? 'any' : String(tier.value)}>
                    {tier.label}
                  </SegmentedControlItem>
                )}
              </For>
            </SegmentedControl>
          </div>

          <NumberField
            label="Max Italian budget (EUR)"
            prefix="€ "
            min={100}
            max={5000}
            step={50}
            placeholder="Any price"
            value={props.filters.maxPriceEur}
            onChange={(value) =>
              props.onChange({ ...props.filters, maxPriceEur: value ?? null })
            }
          />

          <ChipSection title="Monitors Unboxed verdict">
            <div class="chip-stack">
              <For each={VERDICT_OPTIONS}>
                {(opt) => (
                  <Chip
                    active={props.filters.recommended.includes(opt.value)}
                    onClick={() => toggleString('recommended', opt.value)}
                  >
                    {opt.label}
                  </Chip>
                )}
              </For>
            </div>
          </ChipSection>

          <ChipSection title="Brand">
            <div class="chip-wrap">
              <For each={props.facets?.brands ?? []}>
                {(brand) => (
                  <Chip
                    inline
                    active={props.filters.brands.includes(brand.value)}
                    onClick={() => toggleString('brands', brand.value)}
                  >
                    {brand.value}
                  </Chip>
                )}
              </For>
            </div>
          </ChipSection>

          <Stack gap="2">
            <Button
              type="submit"
              variant="primary"
              block
              disabled={props.isSearching}
              leftIcon={<SearchIcon />}
            >
              {props.isSearching
                ? 'Searching catalog…'
                : props.isFetchingPrices
                  ? 'Search & Fetch IT Prices'
                  : 'Search Monitors'}
            </Button>
            <p class="rail-hint">
              Pulls matching hardware from monitor.deals, then checks &amp; caches Amazon.it,
              MediaWorld.it, Unieuro.it, and Euronics.it prices.
            </p>
          </Stack>
        </Stack>
      </form>
    </aside>
  );
}

function ChipSection(props: { title: string; children: Element }) {
  return (
    <div class="rail-section">
      <span class="rail-label">{props.title}</span>
      {props.children}
    </div>
  );
}

function Chip(props: {
  active: boolean;
  onClick: () => void;
  count?: number;
  inline?: boolean;
  children: Element;
}) {
  return (
    <Button
      size="xs"
      block={!props.inline}
      variant={props.active ? 'tertiary' : 'secondary'}
      class="chip"
      aria-pressed={props.active ? 'true' : 'false'}
      onClick={props.onClick}
    >
      <span class="truncate">{props.children}</span>
      <Show when={props.count !== undefined}>
        <span class="chip-count">{props.count}</span>
      </Show>
    </Button>
  );
}
