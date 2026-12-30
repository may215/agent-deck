# Agent Deck Collector
Local read-only Node collector. Zero dependencies, Node 20+.

```bash
AGENT_DECK_QUEUE_DIR=/path/to/queue npm start
# http://127.0.0.1:4311/health
# http://127.0.0.1:4311/api/snapshot
# http://127.0.0.1:4311/api/stream  (SSE, emits only on change)
npm test
```
Queue directory contract: `queue.json` ({cards:[{id,title,status,tokens,costUsd,verified,lastActivityAt,updatedAt}]}), optional `reports/`, optional `STOP` file. Optional `AGENT_DECK_STATUS_FILE` JSON with sessions. Binds 127.0.0.1; non-localhost requires `AGENT_DECK_TOKEN`. Secrets redacted. Never writes to the queue.

## Lanes (1..N configured lanes, default main/side)

Lanes are configured with an optional `lanes` array, either inline in
`AGENT_DECK_LANES` (JSON array or `{ "lanes": [...] }`) or as a path in
`AGENT_DECK_LANES_FILE` (JSON file). Each entry is a lane name string or an
object `{ name, queueFiles?, inboxFiles?, outbox?, mirrorOutbox?, queueOutbox?,
mirrorQueueOutbox?, state?, legacyState?, stop? }` using the same semantics as
`bridge/queue-runner.mjs`. `AGENT_DECK_LANES` wins over `AGENT_DECK_LANES_FILE`.
Invalid JSON, unsafe names or zero valid lanes fall back safely to `main`/`side`
(the raw config value is never logged; only validated lane names are printed at
startup).

```bash
AGENT_DECK_LANES='["main","side","qa"]' npm start
AGENT_DECK_LANES_FILE=/path/to/lanes.json npm start
# lanes.json: ["main", "side", { "name": "qa", "outbox": "outbox-qa.json", "stop": "STOP-qa" }]
```

Rules (same as the bridge):

- Lane names match `/^[a-z0-9][a-z0-9_-]{0,30}$/`; invalid entries are ignored
  and duplicates are dropped (first wins).
- File overrides must be safe basenames (no `/`, `\`, `..`, NUL, absolute
  paths or drive prefixes); unsafe values are ignored. File lists keep their
  safe entries; if none remain, the derived defaults are used.
- Zero valid lanes falls back to the default `main`/`side` pair.
- Derived defaults for a custom lane `<n>`: `queueFiles` `["queue-<n>.json"]`,
  `inboxFiles` `["inbox-<n>.json"]`, `outbox` `outbox-<n>.json`,
  `mirrorOutbox` `[]`, `queueOutbox` `queue-outbox-<n>.json`,
  `mirrorQueueOutbox` `[]`, `state` `state-<n>.json`, `legacyState` `null`,
  `stop` `STOP-<n>`.
- `normalizeLanes` and `DEFAULT_LANES` are exported from `src/collector.js`.

Default lanes keep the legacy files:

| Lane | Queue files | Current outbox | Queue outbox | State | STOP |
|---|---|---|---|---|---|
| `main` | `queue-main.json`, `queue.json` | `outbox-main.json`, `outbox.json` | `queue-outbox-main.json`, `queue-outbox.json` | `state-main.json` (falls back to `bridge-state.json`) | `STOP-main`, `STOP.main` |
| `side` | `queue-side.json` | `outbox-side.json` | `queue-outbox-side.json` | `state-side.json` | `STOP-side`, `STOP.side` |

`collectSnapshot({ queueDir, statusFile, silentMinutes, now, lanes })` reads
every configured lane's queue files (cards merged and deduped by id),
outbox/current outbox (primary file then mirror fallbacks), state (with
`legacyState` fallback), STOP and `reports/<lane>-*` files. `snapshot.lanes`
(and `snapshot.host.lanes`) contains an entry for every configured lane with
`counts`, `reports`, `stop`, `queueId`, `outbox`, `currentOutbox` and `state`;
counts reconcile across all lanes. The global `STOP` pauses all lanes; a lane
STOP (default `STOP-<lane>` or the configured `stop` file) pauses only that
lane and produces its own `stop-present-<lane>` alert. Report prefixes are
matched against configured lane names (longest match first); unknown prefixes
are counted as `unlabeled`. Card and failure `lane` values are accepted only
when they name a configured lane, otherwise they become `null` (never coerced
to `main`). Legacy `outbox.json`/`queue-outbox.json` are read only as mirrors
of the default `main` lane.
