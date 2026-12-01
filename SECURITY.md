# Security policy

## Reporting a vulnerability

Please do not open a public issue for security problems. Use GitHub's
[private vulnerability reporting](https://github.com/fabiobaglione/displayindex/security/advisories/new)
for this repository. Expect an initial reply within a few days.

## Scope notes

- The HTTP API has no authentication; only price lookups are rate limited. It binds to `127.0.0.1` by default. Exposing
  it with `HOST=0.0.0.0` is the operator's responsibility.
- `/api/monitor-image` is an allowlisted proxy for `monitor.deals` images. Reports about bypassing
  its path or host checks are in scope.
