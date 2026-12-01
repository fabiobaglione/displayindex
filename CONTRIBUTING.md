# Contributing

Thanks for helping out. Read [AGENTS.md](AGENTS.md) first: it covers architecture, invariants
(price integrity, store URL allowlist, image proxy SSRF rules) and conventions.

## Workflow

1. Fork, then branch from `main`.
2. `bun install` and `bun run dev`.
3. Before opening a PR run `bun run lint` and `bun run build`. For API changes also run
   `bun run dev` in one terminal and `bun run smoke` in another.
4. Keep PRs small and describe what you checked. UI changes: include a screenshot.

## Scrapers

Retailer pages change without notice. If you fix a scraper, keep request volume low, never accept
non-EUR or implausible prices, and do not add code that evades captchas or bot protection.

## License

By contributing you agree your work is released under the [MIT License](LICENSE).
