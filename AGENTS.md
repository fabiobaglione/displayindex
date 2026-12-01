# AGENTS.md — DisplayIndex

Guidance for coding agents working in this repository. Read this before changing code.

## 1. What this project is

**DisplayIndex** is a single-page web app that finds computer monitors from the
[monitor.deals](https://monitor.deals/) catalog and shows live/cached EUR prices from
**Amazon.it**, **MediaWorld.it**, **Unieuro.it**, and **Euronics.it**.

- Frontend: Solid 2 + TypeScript + `@codeui/solid` (Inkstone dark theme), plain CSS in `src/index.css`, bundled by Vite.
- Backend: one Express 4 server (`server.ts`) that also mounts Vite in dev and serves `dist/` in prod.
- Specs: per-SKU detail specs (panel details, dimming zones, HDR rating) from monitor.deals
  `GetSku.php`, cached to `data/spec-cache.json` (7-day TTL) and used to detect Mini LED.
- Pricing: a direct-store pipeline — Amazon.it ASIN page scrape, MediaWorld.it
  search/product page scrape, Unieuro.it SSR search-state parsing, and Euronics.it category-grid
  matching + product-page JSON-LD — cached to disk in `data/price-cache.json`.
- Everything is served from **one process** (default `127.0.0.1:3000`, override with `HOST`/`PORT`). There is no separate API server.

## 2. Quick start

```bash
# install (bun.lock is committed; npm also works)
bun install            # or: npm install

# dev: Express + Vite middleware on http://localhost:3000
bun run dev            # or: npm run dev

# typecheck (this repo's only "lint")
bun run lint           # tsc --noEmit

# production build + serve
bun run build          # vite build -> dist/
NODE_ENV=production bun server.ts   # or: npm start (Node 22.18+ can run .ts directly)

# API smoke test (server must be running)
bun run smoke          # or: npm run smoke
bun run smoke -- http://localhost:3000
```

**Environment:** no API keys are required. Prices are scraped directly from Amazon.it,
MediaWorld.it, Unieuro.it, and Euronics.it, so live lookups need outbound network access. Without it, price fetches return
`availability: "error"` with a friendly message. `data/` is gitignored, so a fresh clone has no
offline catalog and the first `/api/catalog` needs network access. If a stale
`data/catalog-cache.json` exists, the server falls back to it when the upstream sync fails.

## 3. Repository map

| Path | Responsibility |
| --- | --- |
| `server.ts` | Express app, all HTTP routes, request sanitization, Vite/static mounting, `HOST`/`PORT` (default `127.0.0.1:3000`). |
| `server/catalog.ts` | Fetch/normalize/cache monitor.deals catalog (30 min TTL), build facets, filter + sort. |
| `server/monitorSpecs.ts` | Background per-SKU detail spec sync (GetSku.php), backlight classification, disk cache. |
| `server/priceService.ts` | Price fetch pipeline, EUR parsing, store URL validation, disk cache, TTL, in-flight dedupe. |
| `src/types/monitor.ts` | **Single source of truth for shared types** (imported by server *and* client). |
| `src/App.tsx` | App shell, tab state, filters, API calls, batch fetch orchestration, compare selection. |
| `src/components/TopBar.tsx` | Wordmark, tab nav, "Sync Catalog" primary action. |
| `src/components/FilterRail.tsx` | Left filter sidebar (query, panel, resolution, size, brand, refresh, price, verdict). |
| `src/components/MonitorRow.tsx` | Finder result row + per-store price cells. |
| `src/components/CacheVaultView.tsx` | Cached prices table, TTL control, per-SKU / clear-all actions. |
| `src/components/CompareView.tsx` | Up-to-4-monitor side-by-side spec/price table. |
| `src/components/DetailDrawer.tsx` | Slide-over detail panel (specs, pricing, links, Escape to close). |
| `src/components/MethodologyView.tsx` | Static "how it works" editorial page. |
| `src/components/MonitorThumbnail.tsx` | Proxied thumbnail with graceful fallback. |
| `src/utils/format.ts` | EUR/USD/relative-time/TTL/availability/recommendation formatters, URL safety. |
| `src/index.css` | `@layer reset, cui;` + reset, `--app-*` tokens (built on `--cui-*`), all layout/component classes. |
| `src/components/icons.tsx` | Inline SVG icon set (CodeUI `SvgIcon`). |
| `src/components/Sep.tsx`, `StoreLink.tsx` | Tiny shared pieces: dot separator, safe external store link. |
| `src/utils/stores.ts` | `STORES` list + `offerFor(record, store)` used by cache/compare views. |
| `vite.config.ts` | `@solidjs/vite-plugin` and the `@` alias. |
| `index.html` | App shell and meta tags. |
| `scripts/smoke.mjs` | Read-only end-to-end API smoke test (no live store calls, no cache mutation). |

Generated / do not edit: `dist/`, `node_modules/`, `data/`, `bun.lock`.

## 4. Architecture & data flow

```
Browser
  App.tsx ──GET /api/catalog──────────────► catalog.ts (memory + disk cache, 30 min)
        ──POST /api/search───────────────► catalog.ts filter/sort + attach cached prices
        ──POST /api/prices/fetch (3 SKUs) ► priceService.ts
                                              1. direct Amazon.it /dp/<ASIN> scrape (4.5 s cap)
                                              2. direct MediaWorld.it search + product page scrape
                                              3. Unieuro.it SSR search-state parse (Algolia hits)
                                              4. Euronics.it monitor-grid index + product page JSON-LD
                                              5. validate URLs, parse EUR, compute best offer
                                              6. persist to data/price-cache.json
        ──GET/PATCH/DELETE /api/cache*────► priceService.ts cache controls
        ──GET /api/monitor-image──────────► allowlisted monitor.deals image proxy
```

Client behavior worth knowing:

- On mount, `syncCatalog(false)` loads `/api/catalog`, then immediately searches with defaults.
- `displayTechnology` is derived server-side (`classifyDisplayTechnology` in `catalog.ts`).
  OLED comes from `panel_type`. For LCDs, the strongest available signal wins:
  1. `specs` from `GetSku.php` (`panel_details` naming "Mini-LED Backlight", or a full-array
     backlight with >= 500 zones => Mini LED; "No Local Dimming"/edge-lit => plain IPS/VA LCD),
  2. model name / editorial note, 3. cached retailer product titles.
  `displayTechnologySource` records which one was used; `specs` is attached to every monitor
  (or `null`). It is counted in `facets.technologies` and filterable via
  `SearchFilters.technologies`. The raw `panelType` is preserved unchanged.
- Specs sync in the background (6 parallel requests, deduped, 5-min backoff after failures).
  `/api/catalog` waits up to 2.5 s only while never-seen SKUs exist and reports
  `specCoverage`; the client polls `/api/catalog` while `specCoverage.pending` and then
  re-runs the current search in place (prices already loaded are kept).
- `/api/search` **never** performs live price lookups; it only attaches non-expired cached prices.
- The client then auto-fetches up to `AUTO_FETCH_LIMIT = 9` uncached results in waves of
  `BATCH_SIZE = 3`, and stops the whole batch on the first upstream error.
- `searchRunId` + `cancelBatch` implement cancellation: a new search invalidates old waves.
- Tabs are plain state (`ActiveTab` union) — **there is no router**.
- Compare is capped at 4 SKUs, held in `App` state (not persisted).

## 5. HTTP API contract

| Method & path | Body / query | Success | Failure |
| --- | --- | --- | --- |
| `GET /api/catalog` | `?refresh=1` forces upstream sync | `CatalogResponse` (incl. `specCoverage`) | 502 |
| `POST /api/search` | `SearchFilters` JSON | `SearchResponse` | 500 |
| `POST /api/prices/fetch` | `{ skus: string[] (max 6), forceRefresh?: boolean }` | `FetchPricesResponse` | 400 empty/invalid, 404 no known SKUs, 429 over 30 req/min per IP, 500 |
| `GET /api/cache` | — | `CacheListResponse` | 500 |
| `PATCH /api/cache/config` | `{ ttlHours: 1..168 }` | `{ summary }` | 400 |
| `DELETE /api/cache` | — | `{ summary }` | — |
| `DELETE /api/cache/:sku` | — | `{ summary }` | 400 invalid SKU |
| `GET /api/monitor-image` | `?path=/unopim/public/storage/product/...` | image bytes (max 5 MB) | 400 invalid path, 404, 415, 502 (incl. too large) |

Types for every response live in `src/types/monitor.ts`. Keep that file in sync when changing shapes.

## 6. Invariants — do not break these

1. **Never invent or convert prices.** `parsePriceEur` accepts only plausible EUR values
   (`40..15000`) and `priceService` must never convert `usLowPriceUsd` into an Italian quote.
   Missing prices stay `null` with a real availability status.
2. **Store URLs are allowlisted.** Only `amazon.it` / `www.amazon.it`,
   `mediaworld.it` / `www.mediaworld.it`, `unieuro.it` / `www.unieuro.it`, and
   `euronics.it` / `www.euronics.it` are accepted;
   product links are normalized to the store origin. Direct-product detection differs per store
   (`/dp/<ASIN>`, `/it/product/`, `/pid<CODE>`).
3. **Image proxy is SSRF-sensitive.** Path must start with `/unopim/public/storage/product/`,
   contain no `..`, match `[a-zA-Z0-9/_\-.]`, and resolve to host `monitor.deals`.
4. **All request input is sanitized in `server.ts`.** Arrays are length-capped and trimmed;
   unknown `sortBy` falls back to `deals_rank`; TTL is clamped to `1..168`.
5. **SKU is the identity key** across catalog, cache, compare, and fetch. It is sanitized to
   `[a-zA-Z0-9\-_]` and derived from brand/model/id when the upstream value is missing.
6. **`data/` is runtime state, not source.** Never commit it; don't rename it (cache paths are
   hard-coded to `<cwd>/data`). Writes are atomic (`.tmp` + rename).
7. **Shared types are imported with a `.ts` extension** in server code (e.g.
   `from '../src/types/monitor.ts'`). This is required by `allowImportingTsExtensions` and the
   `tsx` runtime — don't drop the extension in new server-side imports.
8. **Cache only meaningful results.** A record is persisted when the lookup succeeded or a price
   was found; pure errors are returned but not written.
9. **In-flight dedupe is per SKU** (`inFlightRequests`). Reuse `getOrFetchMonitorPrice` instead of
   adding a second fetch path.

## 7. Conventions

- TypeScript with `type: "module"`, ESM imports, no semicolon-less style — match existing files.
- Components: `export function Name(props: NameProps)` with a local `interface NameProps`; `App`
  is the only default export. **Never destructure props** (Solid reactivity). Use `Show`/`For`/`Switch`,
  not ternaries/`.map`, for reactive branches and lists.
- Solid 2 semantics: `createEffect(compute, apply)` is split; `onSettled` replaces `onMount`; setters
  are batched; `For` yields raw items (use `keyed={false}` for accessors); `Show` function children
  receive accessors; `Element` type comes from `solid-js`.
- Styling: CodeUI components + plain CSS classes in `src/index.css`. Use `--cui-*` / `--app-*` tokens,
  never hard-coded colours. There is no Tailwind. Kit styles live in `@layer cui`; app CSS is unlayered
  so it wins, and resets go in the `reset` layer declared before `cui`. Dark theme is
  `data-cui-theme="dark"` on `<html>`. Lay out with `Stack`, set type with `Text`, give every control
  an accessible name, use the controlled pattern; no `asChild`, no direct `theme.css` import.
- Tone classes (`tone-success|danger|caution|muted|hint`) come from `src/utils/format.ts` helpers.
- Fonts: no web fonts are loaded; the `--cui-font-family-*` tokens resolve to system fonts. `.mono` sets `tabular-nums`.
- Use `src/utils/format.ts` for all currency/time/availability/recommendation rendering and
  `safeExternalUrl` before rendering any external `href`.
- Accessibility: decorative icons get `aria-hidden="true"`, icon-only buttons need an
  `aria-label`, interactive elements are real `<button>`/`<a>` with `cursor-pointer` and
  `focus-visible` rings.
- Error UX: failures surface through the single `errorBanner` in `App`; empty states are explicit
  (see `CompareView`, no-results block in `App`).
- Comments only for non-obvious upstream quirks (captcha checks, Italian number formats), not for restating code.

## 8. Common change recipes

**Add a filter**
1. Add field to `SearchFilters` in `src/types/monitor.ts`.
2. Sanitize it in `parseSearchFilters` (`server.ts`).
3. Apply it in `filterAndSortMonitors` (`server/catalog.ts`).
4. Add UI + facet source in `FilterRail.tsx`; count it in `activeFilterCount` (`App.tsx`).
5. Extend `DEFAULT_FILTERS` and any presets in `App.tsx`.

**Add a sort option**
1. Extend `SortOption` in `src/types/monitor.ts`.
2. Add it to `ALLOWED_SORTS` in `server.ts` (otherwise it is silently rejected).
3. Add a case in the server sort switch (`server/catalog.ts`) **and** the client sort switch in
   `App.handleSortChange` — this logic is intentionally duplicated; update both.
4. Add an entry to `SORT_OPTIONS` (CodeUI `Select`) in `App.tsx`.

**Add an endpoint**
1. Add the route in `server.ts` inside `startServer()`, with input validation + try/catch.
2. Add request/response types in `src/types/monitor.ts`.
3. Call it from `App.tsx` or a component with `fetch`, handling `!res.ok` + `{ error }`.
4. Add a check to `scripts/smoke.mjs` if it is safe and read-only.

**Add a view/tab**
1. Create `src/components/XView.tsx` with an explicit empty state.
2. Extend `ActiveTab` in `TopBar.tsx` and add a nav item.
3. Render it in `App.tsx`; pass only the props it needs.
4. Reuse the `.page` shell class from `src/index.css`.

**Change price providers**
Edit only `server/priceService.ts`. Keep the `StoreOffer` shape and the
`direct` → `unavailable` method semantics. JSON-LD `Product.offers` is the primary price source;
HTML selectors are fallbacks. Never accept a non-EUR `priceCurrency`. A candidate store URL must
contain the brand and every digit-bearing model token; brand-only matches are rejected so a wrong
variant never gets a price. A 404 ASIN falls back to an Amazon name search. Captcha blocks or
network failures on a product page are `failed` (`availability: "error"`); a blocked best-effort
search page degrades to `not_found`.

Euronics.it is special: `/search` is behind a Cloudflare challenge, so the monitor category grid
(`Search-UpdateGrid?cgid=monitor`, 48 tiles per page) is indexed in memory for 30 minutes and
matched by brand/model. The product page's `Product` JSON-LD is authoritative; when only the
product page is blocked, the grid tile's own EUR price and online-availability flag are used with
the direct product URL. An unreachable grid marks the store `error`, and a stale index is reused
rather than dropping offers.

## 9. Verification checklist

Run before declaring work done:

```bash
bun run lint                 # must pass with zero TS errors
bun run build                # must produce dist/
bun run dev &                # or run in another terminal
bun run smoke                # API contract smoke test
```

- UI change: exercise the affected tab at desktop and narrow widths; check loading, empty,
  error, and populated states. Prices must render `—`/`Not listed` rather than `€0.00`.
- Server change: `curl` the touched endpoint(s) with valid, empty, oversized, and malformed input.
- Price pipeline change: test with outbound network access; confirm one live Amazon ASIN, one
  MediaWorld search, one Unieuro search, and one Euronics product page resolve. Without network,
  all stores must degrade to `availability: "error"` and the UI must not render `€0.00`.
- Never leave `data/`, `dist/`, `.env*`, or `.idea/` changes staged.

## 10. Known rough edges

- No test framework or fixtures; `scripts/smoke.mjs` is the only automated check.
- Sort/filter semantics are duplicated between `server/catalog.ts` and `src/App.tsx`.
- `App.tsx` is large (~880 lines) and owns most state; prefer extracting components over growing it.
- Catalog/price caches are process-local plus a JSON file — multiple server instances would not
  share writes safely.
- The upstream monitor.deals endpoint and Amazon HTML are unofficial and can change without
  notice; scraper regexes are inherently brittle.
- `npm start` runs `node server.ts` directly (fine on Node ≥22.18); older Node needs `tsx`.
