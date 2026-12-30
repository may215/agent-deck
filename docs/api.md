# API & Data Contract

## Snapshot
`GET /api/snapshot` returns one normalized snapshot (version, sampledAt, stale, host, queue counts+cards, sessions, alerts, totals). `GET /api/stream` is the SSE live stream emitting `snapshot` events. `GET /health` returns status + version + stage. `GET /version` returns app/collector/contract versions.

Full field-by-field contract, rules (read-only v1, stale labeling, verified-done requires evidence, secret redaction, ISO timestamps) and mock example: see the project data-contract document shipped in docs.

## Auth
Localhost needs no token. Any non-localhost bind requires a token; the token is never displayed back in the UI. Tailscale exposure guide in docs/install.md.

## Versioning
Contract is versioned; breaking changes bump the major version and ship a migration note in CHANGELOG.
