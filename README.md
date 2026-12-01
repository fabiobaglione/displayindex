# DisplayIndex

Find computer monitors from the [monitor.deals](https://monitor.deals/) catalog and compare
live, cached EUR prices from **Amazon.it**, **MediaWorld.it**, **Unieuro.it** and **Euronics.it**.
It also detects Mini LED panels from per-SKU detail specs.

Stack: Solid 2 + TypeScript + `@codeui/solid` on the front end, one Express 4 server
(`server.ts`) that also mounts Vite in dev and serves `dist/` in production.

## Quick start

Requires Node 22.18+ (or Bun) and outbound network access.

```bash
bun install            # or: npm install
bun run dev            # http://127.0.0.1:3000
```

Production:

```bash
bun run build
NODE_ENV=production bun server.ts   # or: npm start
```

Checks: `bun run lint` (typecheck), `bun run build`, and `bun run smoke` against a running server.

## Configuration

No API keys are needed. Copy `.env.example` to `.env` to change defaults:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | Listen port. |
| `HOST` | `127.0.0.1` | Bind address. |

**Security note:** the HTTP API has no authentication. Price lookups are rate limited to 30 requests
per minute per client IP, but anyone who can reach the API can still clear the price cache and
trigger outbound scraping. Keep the default loopback binding, or put the
app behind a trusted network or an authenticating reverse proxy before setting `HOST=0.0.0.0`.

Runtime caches are written to `./data` (gitignored).

## Disclaimer

This is a personal, educational demonstration project. Do not run it as a public service.

DisplayIndex scrapes public web pages from third-party sites. It is not affiliated with, or endorsed
by, monitor.deals, Amazon, MediaWorld, Unieuro or Euronics. Their terms of service may restrict
automated access. You are responsible for how you use this software: keep request volume low, respect
each site's terms and `robots.txt`, and do not use it commercially without permission. Prices shown
may be stale or wrong; always check the retailer's page before buying.

## Contributing

See [AGENTS.md](AGENTS.md) for architecture, invariants and conventions.

## License

[MIT](LICENSE)
