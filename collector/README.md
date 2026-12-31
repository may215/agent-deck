# Agent Deck Collector
Local read-only Node collector. Zero dependencies, Node 20+.
Collector `1.5.0` maps the structured per-card `summary` (git truth: commits/uncommitted files, verification receipts, overlap warnings, warn-only watchdog warnings, worktree info, compact line) and trusts structured verification receipts over agent prose for verified-done; `1.4.0` added per-card timeout/heartbeat runtime metadata (elapsed, time limit, last heartbeat/progress, attempt, timeout and needs-me reasons) plus timeout evidence on failures; `1.3.0` added exclusive card claim and timestamped card history artifacts (Delta 23, see "Card claims + history" below); `1.2.0` added immediate progress events over SSE, stream heartbeat, reconnect without duplicates (`Last-Event-ID`/`since`) and `/api/events` replay.

## Compact card summary & verification receipts (1.5.0)

Reports from the bridge include `summary` (and top-level `verification_receipts`) with `{card_id, state, compact, git:{available, branch, head, base, commits[], uncommitted[], uncommitted_count, changed_files[]}, verification:{status: verified|failed|unverified, passed, failed, total, evidence, receipts:[{kind, command, ok, exit_code, passed, failed, total}]}, overlaps:[{path, with_card, with_lane, with_workdir, with_branch}], watchdog:{warnings:[{code, message, at, ...}]}, worktree, verified_done}`. The collector sanitizes and maps these null-safely to `card.summary`, `card.summaryCompact`, `card.verificationReceipts`, `card.overlapWarnings` and `card.watchdogWarnings` (live running outboxes carry `overlap_warnings`/`watchdog_warnings`). Done-card verification uses structured receipts when present: all receipts passing ⇒ `verified`; any failed receipt or contradiction ⇒ `unverified` (even if prose claims pass); no receipts with a structured summary ⇒ `unverified`. Legacy reports without `summary` keep the conservative text extraction.

```bash
AGENT_DECK_QUEUE_DIR=/path/to/queue npm start
# http://127.0.0.1:4311/health
# http://127.0.0.1:4311/api/snapshot
# http://127.0.0.1:4311/api/stream  (SSE, emits only on change + immediate progress push)
# http://127.0.0.1:4311/api/events?since=<seq>  (progress event replay)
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

## Remote hosts (opt-in, read-only pull)

Off by default: with no `remoteHosts` config the collector makes **zero**
network calls and the snapshot shape is unchanged (no `hosts`, no
`remoteSkipped`). Remote pull is read-only: it only issues
`GET <endpointUrl>/api/snapshot` (trailing slash stripped, redirects refused)
and merges the results into the local snapshot.

Config sources:

- `collectSnapshot({ ..., remoteHosts, remoteTimeoutMs })` — `remoteHosts` is an
  optional array of host entries; `remoteTimeoutMs` defaults to `1500`.
- `AGENT_DECK_REMOTE_HOSTS` — inline JSON array (or path to a JSON file) in the
  server; `AGENT_DECK_REMOTE_TIMEOUT_MS` overrides the timeout (default 1500).
  Invalid config means no remote pull; only validated host ids are logged.

Entry shape: `{ id, name, endpointUrl, tokenEnv?, kind?, transport? }`.

- `id` must match `/^[a-z0-9][a-z0-9_-]{0,30}$/` and be unique (first wins);
  invalid entries (bad id/name, missing endpoint) are dropped.
- `name` is optional (defaults to `id`), trimmed to <=80 chars and redacted.
- `tokenEnv` is the **name of an env var** (e.g. `DECK_VPS_TOKEN`). The token
  value is read from `process.env[tokenEnv]` at fetch time and sent as
  `Authorization: Bearer <value>`. It is never read from config and never
  written to the snapshot, logs or error text. Missing env var => request is
  sent without the header and `tokenConfigured: false`.
- `kind`: `mac` | `vps` | `ci` (default `vps`); `transport` defaults to
  `remote-tailscale`.

Endpoint safety allowlist (checked before any fetch, redirects disabled):

- `http://` or `https://` only; non-http(s) schemes are rejected.
- No embedded credentials (`http://user:pass@host` is rejected).
- Hostnames allowed: `localhost`, `127.0.0.1`, `::1`, `100.64.0.0/10`
  (`100.64.x.x`–`100.127.x.x`, Tailscale CGNAT) and `*.ts.net`.
- Unsafe endpoints are skipped **without fetching** and reported as a host
  entry with `reachable: false`, `stale: true`, `error: "unsafe-endpoint"`.

Snapshot changes when (and only when) at least one valid host is configured:

- `snapshot.hosts`: one `HostNodeSummary`-compatible entry per host — `id`,
  `name`, `kind`, `transport`, `endpointLabel` (redacted URL: scheme+host+path,
  query/credentials dropped), `reachable`, `stale`, `opencodeVersion`,
  `lastHeartbeatAgeSec` (0 or derived from remote `sampledAt`; `null` when
  unreachable), `tokenConfigured`, `queueWaiting`, `queueRunning`,
  `queueParked`, `queueDone` (from remote `queue.cards` statuses, falling back
  to remote `queue.counts`), plus `error`/`errorDetail` on failure and
  `skipped` (collisions skipped for that host).
- Remote `queue.cards` and `sessions` are merged with `hostId: <host id>`,
  preserving remote project/lane fields (string text fields redacted). A
  remote card/session whose `id` already exists locally (or came from an
  earlier host) is skipped — local data always wins. `snapshot.remoteSkipped`
  counts skipped remote items. `queue.counts`, `totals` and `alerts` are
  recomputed over the merged cards.
- Failure isolation: timeout, connection error, non-2xx (`http-<status>`),
  invalid JSON, or a response without `queue.cards` marks only that host
  `reachable: false`, `stale: true` with a short (`<=200` chars) redacted
  error code in `error` and redacted detail in `errorDetail`; the local
  snapshot still resolves with local cards/counts intact.
- Redaction extends the existing `redact()` (API keys/tokens/passwords,
  `Bearer ...`, `sk-...`, `ghp_...`, JWT, URL `user:pass@`); remote errors are
  capped at ~200 characters.

## Progress events + heartbeat (read-only bridge artifacts, immediate SSE)

The collector reads the bridge's fixed safe artifacts from `queueDir` (the
bridge directory) and pushes them immediately instead of sampling:

- `progress-events.jsonl` — append-only JSONL written by the bridge
  (`{id, seq, type, at, lane, cardId, state, reason, classification,
  resolution, waitedMs, blockedBy, scope, project}`, types `card_started`,
  `card_done`, `card_failed`, `card_stuck`, `queue_empty`, `stop`,
  `disconnect`). Missing/empty/malformed/oversized (> **2 MiB**) files and
  symlinks/non-regular files are ignored; lines are deduped by `id`, ordered
  by `seq`, capped to the newest **500** and all text is redacted.
- `progress-heartbeat.json` — `{at, pid, intervalMs, lanes}` written by the
  bridge. Missing/malformed/oversized/symlink -> `null` (never guessed).

Additive snapshot fields (existing fields/counts untouched):

- `progressEvents`: array of normalized events (always an array, `[]` when
  the log is missing).
- `bridgeHeartbeat`: `{at, ageSec, alive, intervalMs, lanes}` or `null`.
  `alive` is `false` once the age exceeds `max(2 * intervalMs, 30s)`.

Server behavior:

- **Immediate push**: while SSE clients are connected the server watches the
  event log every `AGENT_DECK_EVENT_WATCH_MS` (default 250ms, clamped
  50..60000). Each new event is broadcast as `event: progress` with
  `id: <event id>` and `data: {"event": ...}` followed immediately by a fresh
  `event: snapshot` (signature dedupe still applies, so unchanged snapshots
  are never resent). The 5s snapshot poll (`AGENT_DECK_POLL_MS`) stays as the
  fallback for non-event changes.
- **Heartbeat**: the SSE stream sends `: heartbeat <at>` comments every
  `AGENT_DECK_SSE_HEARTBEAT_MS` (default 15000ms) so clients can detect dead
  streams; heartbeats never trigger snapshots and the changing `ageSec` is
  masked in the snapshot signature so idle streams stay quiet.
- **Reconnect without duplicates**: `/api/stream` accepts `Last-Event-ID`
  (header wins, `evt_<seq>` or `<seq>`) and `?since=<seq>`, sends the initial
  snapshot, then replays only events with `seq > since` as `event: progress`
  (with ids); events already sent to the same client are never resent.
- **`GET /api/events?since=<seq>`** (same auth as `/api/*`, read-only) returns
  `{events, latestSeq}`; without `since` it returns the newest events.
- Secrets are redacted in events, SSE frames and snapshots; event ids never
  contain raw payloads.

## Failure triage state (read-only bridge artifacts)

The collector surfaces the bridge's automatic failure triage state on
`snapshot.failures[]`. Sources (all optional, fixed safe basenames in
`queueDir`):

- `failure-audit.jsonl` — append-only JSONL written by the bridge (one JSON
  object per line: `{at, event, lane, card_id, source_card_id, classification,
  attempt, status, reason, ref, evidence?}`). Missing/empty file, malformed
  lines, non-regular files or files larger than **2 MiB** are ignored (zero
  audit data). Symlinks are never followed.
- `needs-me.json` — `{ items: [...] }` parked items; entries with an invalid
  id or non-`parked` status are dropped, duplicates keep the first/newest.
  Parked needs-me items appear as failures even without any report/outbox.
- Existing report (`reports/<lane>-<card>.json`) and outbox JSON may carry a
  `triage` block and/or `triage_state` (`retrying` | `requeued-split` |
  `parked` | `requeued` | `stopped`); these are read as before.

Additive fields attached to a failure entry **only when triage state is
known** (no artifacts or disabled triage leaves entries identical to the
legacy contract):

| Field | Meaning |
|---|---|
| `classification` | `budget` \| `transient` \| `error` \| `decision` \| `null` |
| `resolution` | `retrying` \| `requeued` \| `split` \| `parked` \| `null` |
| `attempt` / `maxAttempts` | attempt counters from triage/evidence |
| `nextAttemptAt` | ISO time of the next retry (only while `retrying`) |
| `sourceCardId` | original failed card id (retry/split lineage) |
| `children` | child card ids for a budget split (`[]` otherwise) |
| `evidence` | short redacted object: `classification`, `attempts`, `maxAttempts`, `errors` (<=3, <=200 chars each), `lastError`, `lastState`, `reason`, `auditRef`, `nextAttemptAt` |
| `auditEvents` | `{ count, lastEvent, lastAt }` from `failure-audit.jsonl` |

Mapping rules:

- `classification` drives the kind: `budget` -> `budget`, `decision` ->
  `decision` (additive FailureKind), `error` -> `error`, `transient` ->
  `failed`; entries without a classification keep the legacy
  `classifyFailure` kind untouched.
- Status/event -> `resolution`: `retrying`/`retried` -> `retrying`,
  `requeued-split`/`split` -> `split`, `requeued`/`split-child` -> `requeued`,
  `parked` -> `parked`.
- Precedence: audit events -> needs-me parked -> current report/outbox
  `triage` block (the live runner state wins for `resolution`). Duplicate
  entries are deduped by card id + resolution.
- `lane` is accepted only when it names a configured lane, else `null`.
- Triage-only entries use `source: "needs-me"` (`reportFile: "needs-me.json"`)
  or `source: "audit"` (`reportFile: "failure-audit.jsonl"`); audit-only cards
  whose report/outbox is `done` are not resurrected as failures.
- All triage-derived text (reason, evidence, errors, audit refs) is passed
  through `redact()` and truncated; secrets and prompts never appear.

## Card claims + history (read-only bridge artifacts)

Collector `1.3.0` reads two optional fixed safe basenames from the queue/bridge
directory: `card-claims.json` and `card-history.jsonl` (2 MiB cap, symlinks /
non-regular files never followed, malformed entries skipped, secrets redacted,
claim token hashes never exposed).

- Each queue card gains additive `claim`: `{cardId, lane, holder: {agent, lane,
  pid, sessionId}, state: 'active' | 'expired', claimedAt, heartbeatAt,
  expiresAt, ageMs, leaseRemainingMs, renewals, listeners: [{agent, lane, pid,
  sessionId, firstSeenAt, lastSeenAt, attempts}]}` or `null` when no source.
  State is computed honestly from `expiresAt` vs the collector clock; an
  expired lease is shown as `expired`, never as active.
- Each queue card gains additive `history`: chronological array of `{at,
  cardId, lane, type, actor, holder, from, to, detail}` (newest capped at 100
  per card; unknown types / malformed lines / missing card ids skipped).
- Top-level snapshot gains `cardClaims` (all current claims, including expired)
  and `cardHistory` (newest 200 events).
- Missing artifacts are zero-safe: every card gets `claim: null` and
  `history: []`, and all existing snapshot fields stay unchanged.
