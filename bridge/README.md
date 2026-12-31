# Agent Deck Queue Runner

Generic multi-lane OpenCode queue runner (1..N configured lanes, default
`main` + `side`). Zero dependencies, Node.js 20+.
It reads card queues, runs each card in an OpenCode session, and writes
outbox/state/report files that the Agent Deck collector reads (read-only).

## Files

| File | Purpose |
|---|---|
| `queue-runner.mjs` | Runner: lanes, locks, STOP, budgets, reports, filters |
| `queue-runner.config.example.json` | Example configuration (copy and edit) |
| `dispatcher.mjs` | Optional task dispatcher (off by default): routes source queue cards into lanes |
| `failure-triage.mjs` | Automatic failure triage: classify, split budget cards, retry transient, park with evidence |
| `progress-events.mjs` | Immediate progress events (`progress-events.jsonl`), atomic heartbeat, replay reader |
| `card-claims.mjs` | Exclusive card claims (`card-claims.json`), lease watcher, listeners and timestamped `card-history.jsonl` |
| `git-worktree.mjs` | Opt-in per-card git worktree isolation, safe cleanup, git truth and read-only `merge-tree` conflict checks |
| `verification-receipts.mjs` | Auto-extracted test/lint/build receipts and structured verification summary (never trusts agent prose) |
| `card-work-overlap.mjs` | Active-work registry (`active-work.json`) and advisory file-overlap warnings across parallel lanes/worktrees |
| `warn-watchdog.mjs` | Warn-only watchdog thresholds (stall, repeated identical failures, high turns); never aborts |
| `card-summary.mjs` | Compact per-card summary (git truth, verification receipts, overlaps, watchdog warnings) |
| `agy-patterns.test.mjs` | Regression tests for worktrees, receipts, overlaps, warn watchdog and compact summary |
| `queue-runner.test.mjs` | Regression tests against a local stub API |
| `dispatcher.test.mjs` | Dispatcher routing, safety and idempotency tests |
| `failure-triage.test.mjs` | Failure classification, split, retry, parking, audit lineage and redaction tests |
| `progress-events.test.mjs` | Progress event log, dedupe, replay, redaction, heartbeat and disabled no-op tests |
| `card-claims.test.mjs` | Exclusive single-holder claims, denials/listeners, renew/release, expiry watcher, history timestamps, redaction and disabled no-op tests |

## Install

```bash
cp bridge/queue-runner.config.example.json bridge/config.json
# edit bridge/config.json: allowedDirectories, bridgeDir, base URL, limits
mkdir -p ~/.config/agent-deck-bridge
# put the OpenCode password in <bridgeDir>/password (never commit it)
node bridge/queue-runner.mjs --config bridge/config.json
```

Or use environment variables only:

```bash
export AGENT_DECK_BRIDGE_DIR="$HOME/.config/agent-deck-bridge"
export AGENT_DECK_BRIDGE_BASE="http://127.0.0.1:4096"
export AGENT_DECK_BRIDGE_ALLOWED_DIRS="/path/to/project-a,/path/to/project-b"
node bridge/queue-runner.mjs
```

Environment variables override config values:

| Variable | Default | Meaning |
|---|---|---|
| `AGENT_DECK_BRIDGE_CONFIG` | none | Path to JSON config file |
| `AGENT_DECK_BRIDGE_DIR` | `~/.config/agent-deck-bridge` | Queue, state, lock, report, STOP directory |
| `AGENT_DECK_BRIDGE_BASE` | `http://127.0.0.1:4096` | OpenCode HTTP API base URL |
| `AGENT_DECK_BRIDGE_PASSWORD_FILE` | `<DIR>/password` | File containing the OpenCode password |
| `AGENT_DECK_BRIDGE_ALLOWED_DIRS` | none (config list) | Comma-separated allowed project directories |
| `AGENT_DECK_BRIDGE_POLL_MS` | `5000` | Idle loop poll interval |
| `AGENT_DECK_BRIDGE_CARD_POLL_MS` | `10000` | Running card poll interval |
| `AGENT_DECK_BRIDGE_IDLE_GRACE_MS` | `20000` | Grace period before treating a session as finished |
| `AGENT_DECK_BRIDGE_SESSION_CONTEXT_CEILING` | `100000` | Per-session context ceiling (clamped to max 100K) |
| `AGENT_DECK_BRIDGE_DEFAULT_CARD_TOKEN_BUDGET` | `250000` | Cumulative input budget when a card omits `token_budget` |
| `AGENT_DECK_BRIDGE_MAX_CARD_PROMPT_CHARS` | `20000` | Reject prompts longer than this |
| `AGENT_DECK_BRIDGE_MAX_LOG_CHARS` | `300` | Console line cap |
| `AGENT_DECK_BRIDGE_MAX_ERROR_CHARS` | `500` | Report error cap |
| `AGENT_DECK_BRIDGE_DISPATCHER_ENABLED` | unset (config) | `1`/`true` or `0`/`false` override for `dispatcher.enabled` |
| `AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED` | unset (config) | `1`/`true` or `0`/`false` override for `failureTriage.enabled` |
| `AGENT_DECK_BRIDGE_WAITING_ALERT_MS` | `600000` (10 min) | Waiting-without-run alert threshold in ms; at/after it a waiting card is alerted with its reason (`waiting-<lane>.json` + queue-outbox `alerts`) and overdue retries / orphaned processed cards recover automatically |
| `AGENT_DECK_BRIDGE_PROGRESS_EVENTS` | unset (config) | `1`/`true` or `0`/`false` override for `progressEvents.enabled`; disabled writes zero progress event/heartbeat files |
| `AGENT_DECK_BRIDGE_HEARTBEAT_MS` | `15000` | Heartbeat write interval in ms for `progress-heartbeat.json` |
| `AGENT_DECK_BRIDGE_CARD_CLAIMS` | unset (config) | `1`/`true` or `0`/`false` override for `cardClaims.enabled`; disabled writes no claim/history files and keeps legacy behavior |
| `AGENT_DECK_BRIDGE_CLAIM_LEASE_MS` | `120000` | Claim lease duration in ms (clamped 5000..3600000), renewed on every card poll while running |
| `AGENT_DECK_BRIDGE_CLAIM_HISTORY_MAX` | `2000` | Max events kept in `card-history.jsonl` (oldest compacted atomically) |
| `AGENT_DECK_BRIDGE_WORKTREES` | unset (config) | `1`/`true` or `0`/`false` override for `worktreeIsolation.enabled` |
| `AGENT_DECK_BRIDGE_WORKTREE_CLEANUP` | unset (config) | `1`/`true` or `0`/`false` override for `worktreeIsolation.cleanupOnFinish` |
| `AGENT_DECK_BRIDGE_WARN_WATCHDOG` | unset (config) | `1`/`true` or `0`/`false` override for the warn-only `warnWatchdog.enabled` |
| `AGENT_DECK_BRIDGE_STALL_WARN_MS` | `90000` | Warn-only stall threshold in ms (never aborts; abort threshold stays `timeoutWatchdog.stallTimeoutMs`) |
| `AGENT_DECK_BRIDGE_LOOP_WARN_COUNT` | `4` | Warn after this many consecutive identical failed tool calls |
| `AGENT_DECK_BRIDGE_TURN_WARN` | `40` | Warn once a running card reaches this turn count |

Secrets are read only from the password file and are never written to logs,
reports, outbox files, state or config examples.

## Lanes and files

Lanes are configured with the JSON config `lanes` array (1..N lanes). When
`lanes` is absent or invalid the default pair `main` and `side` runs with the
exact legacy filenames, mirrors and state migration. Each lane has its own
queue, inbox, outbox, queue outbox, state, lock, waiting report, STOP file and
reports.

`lanes` entries are either a lane name string or an object:

```json
{
  "lanes": [
    "main",
    "side",
    { "name": "qa", "outbox": "outbox-qa.json", "stop": "STOP-qa" }
  ]
}
```

Object fields: `name` (required) plus optional `queueFiles`, `inboxFiles`,
`outbox`, `mirrorOutbox`, `queueOutbox`, `mirrorQueueOutbox`, `state`,
`legacyState`, `stop`.

- Lane names must match `/^[a-z0-9][a-z0-9_-]{0,30}$/`; invalid entries are
  ignored and duplicate names are dropped (first wins).
- File overrides must be safe basenames (no `/`, `\`, `..`, absolute paths or
  drive prefixes); unsafe values are ignored. Lists keep their safe entries;
  if none remain, the derived defaults are used.
- Zero valid lanes falls back to the default `main`/`side` pair.
- Derived defaults for a custom lane `<n>`: `queueFiles` `["queue-<n>.json"]`,
  `inboxFiles` `["inbox-<n>.json"]`, `outbox` `outbox-<n>.json`,
  `mirrorOutbox` `[]`, `queueOutbox` `queue-outbox-<n>.json`,
  `mirrorQueueOutbox` `[]`, `state` `state-<n>.json`, `legacyState` `null`,
  `stop` `STOP-<n>`.

Default lanes keep the legacy files:

| Lane | Queue files | Outbox | Queue outbox | State | STOP |
|---|---|---|---|---|---|
| `main` | `queue-main.json`, `queue.json` | `outbox-main.json`, `outbox.json` | `queue-outbox-main.json`, `queue-outbox.json` | `state-main.json` (migrates `bridge-state.json`) | `STOP-main` |
| `side` | `queue-side.json` | `outbox-side.json` | `queue-outbox-side.json` | `state-side.json` | `STOP-side` |

Global `STOP` stops all configured lanes. A lane STOP (for example `STOP-qa`
or custom `stop`) stops only that lane. STOP files are never deleted by the
runner. Lanes never run cards for the same directory at once: a waiting card
stays pending, is reported in `waiting-<lane>.json` and in the queue outbox
`waiting` list (with the holding lane/card), and runs after the first
finishes. Cards for unauthorized directories (or invalid cards) are rejected
and written to `reports/<lane>-<id>.json`; they are never silently dropped.

## Optional task dispatcher (off by default)

`dispatcher.mjs` can move pending cards from a single source queue file into
configured lane queues. It is **disabled by default**; when
`dispatcher.enabled` is `false` or absent the dispatcher is never invoked and
no dispatch queue file is read or written.

```json
{
  "dispatcher": {
    "enabled": false,
    "sourceFile": "dispatch-queue.json",
    "projectLanes": { "project-a": "main", "project-b": "side" }
  }
}
```

- `enabled` defaults to `false`; set `true` (or
  `AGENT_DECK_BRIDGE_DISPATCHER_ENABLED=1`) to opt in.
- `sourceFile` is a safe basename inside the bridge directory (default
  `dispatch-queue.json`); unsafe names (`/`, `\`, `..`, absolute, drive
  prefix) fall back to the default. Shape: `{ "cards": [ ... ] }`.
- Routing: explicit `card.lane` when it names a configured lane, otherwise
  `dispatcher.projectLanes[<basename of resolved card.directory>]`. Raw
  `card.project` is never trusted. Unmapped or unknown target lanes are never
  guessed: cards stay in the source file.
- Only cards that pass `validateCard` (valid id, directory in
  `allowedDirectories`, prompt within `maxCardPromptChars`) are dispatched; the
  card object is appended unchanged (directory/prompt kept) to the target
  lane's first queue file using an atomic temp-file + rename write, then
  removed from the source queue atomically.
- Idempotent: a card id already present in any configured lane queue (or
  already dispatched in the same run) is skipped with `duplicate_id` and left
  in the source file.
- STOP: a global `STOP` skips all cards; a target lane `STOP` skips cards
  routed to that lane while other lanes still dispatch. STOP files are never
  deleted and stopped cards stay in the source file.
- When enabled, the runner calls the dispatcher once per poll cycle before
  reading lane queues. The returned summary carries only ids and reasons
  (`dispatched: [ids]`, `skipped: [{ id, reason }]`, `counts`), never prompt
  text. Reasons: `invalid_card`, `directory_not_allowed`, `no_lane_mapping`,
  `unknown_lane`, `duplicate_id`, `stopped`, `target_is_source`.

## Failure triage (on by default)

`failure-triage.mjs` classifies every failed card result (not `done`/`stopped`)
into exactly one class and applies a deterministic policy:

| Class | Trigger examples | Policy |
|---|---|---|
| `decision` | `needs-decision`, `decision-required`, `failure_class: "decision"` | Park in `needs-me.json`; never retried, never split |
| `budget` | `token-budget-exceeded`, `limit_reason: "card-token-budget"`, quota-budget state | Split into 2 smaller child cards; park with evidence when a floor is hit |
| `transient` | timeout, network errors, 5xx, 429, overloaded, session-create race | Retry after `retryDelayMs` up to `maxAttempts`; then park with evidence |
| `error` | everything else, including `context-ceiling-exceeded` and unknown text | Park immediately with evidence (safe default) |

```json
{
  "failureTriage": {
    "enabled": true,
    "maxAttempts": 2,
    "retryDelayMs": 60000,
    "minChildBudget": 50000,
    "maxSplitDepth": 2,
    "splitCount": 2
  }
}
```

- `enabled` defaults to `true`; set `false` or
  `AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED=0` for exact legacy behavior (no
  retries, no splits, no `needs-me.json`, no `failure-audit.jsonl`).
- **Budget split**: the parent is never re-run. Children get ids
  `<base>-s1`, `<base>-s2` (base truncated so ids stay <= 60 chars), budget
  `floor(parentBudget / 2)`, the parent directory, a `(part i/2)` title, the
  parent prompt plus a short split note (still within `maxCardPromptChars`),
  and `split_of` / `parent_id` / `split_depth + 1`. They are appended
  atomically to the lane's first queue file (existing cards kept, duplicate
  child ids never appended twice). When `floor(parentBudget / 2)` is below
  `minChildBudget` or `split_depth >= maxSplitDepth`, the card is parked with
  evidence instead of split. With `observedInputFloor: true` (default) the
  split is also refused when the observed input tokens from the failed run are
  greater than or equal to the child budget (`child_budget_below_observed_input`)
  so children are never cut off without work; the parent parks with
  `observed_input_tokens` / `child_budget` evidence.
- **Transient retry**: the first transient failure stores
  `{attempt: 2, not_before, source_card_id, classification: "transient"}` in
  the lane state `retries` map; the same card stays pending and is not run
  before `not_before`. On success it finishes `done`; a second transient
  failure at `maxAttempts` parks the card with evidence (no re-run loop).
- **Parking**: decision/error/max-attempts/budget-floor failures are written to
  `needs-me.json` (`{ "items": [...] }`, deduped by card id, atomic, redacted
  and truncated) with `evidence` (`classification`, `attempts`,
  `max_attempts`, `errors`, `last_error`, `last_state`, `source_card_id`,
  `audit_ref`). Prompts and secrets are never written there.
- **States**: outbox/queue-outbox `state` becomes `retrying`,
  `requeued-split` or `parked` with a `triage` block. Card reports keep the
  legacy terminal `state` (`failed`, `timeout`, `token-budget-exceeded`, ...)
  for backward compatibility and add `triage` + `triage_state`.
- **Audit**: append-only `failure-audit.jsonl` in the bridge directory, one
  JSON object per line
  (`{at, event, lane, card_id, source_card_id, classification, attempt, status, reason, evidence?, ref}`),
  line size capped and secrets redacted. Events: `retried`, `split`,
  `split-child`, `parked`. `readFailureAudit({bridgeDir, cardId})` returns
  entries for a card id or its source lineage (source + children/retries).
- **STOP**: a global or lane STOP prevents retry/split/park writes; the card
  keeps its legacy result. Malformed or oversized retry state is ignored.
- Test the real flow with
  `node --test bridge/queue-runner.test.mjs bridge/dispatcher.test.mjs bridge/isolation.test.mjs bridge/failure-triage.test.mjs`.

## Immediate progress events and heartbeat (on by default)

`progress-events.mjs` emits one immediate event per transition to the fixed
safe append-only `progress-events.jsonl` in the bridge directory and keeps an
atomic `progress-heartbeat.json` fresh, so the deck can report progress
without sampling.

Event types: `card_started` (card begins running, queue or inbox),
`card_done`, `card_failed` (failed/timeout/limit/rejected/triaged
parked/retrying/requeued-split with `classification` + `resolution`),
`card_stuck` (waiting alert crosses `waitingAlertMs`, with
`reason`/`waitedMs`/`blockedBy`), `queue_empty` (lane has no pending work,
once per transition), `stop` (global or lane STOP detected once per
transition, even when the queue is empty) and `disconnect` (manual shutdown
on SIGINT/SIGTERM or the exported `recordBridgeDisconnect` helper, `reason`
recorded).

Event shape (camelCase, redacted/short, unused fields `null`; prompts,
tokens and passwords are never stored):

```json
{
  "id": "evt_4", "seq": 4, "type": "card_failed", "at": "2026-12-30T10:00:00.000Z",
  "lane": "main", "cardId": "card-1", "state": "token-budget-exceeded",
  "reason": "card-token-budget", "classification": "budget", "resolution": "parked",
  "waitedMs": null, "blockedBy": null, "scope": null, "project": "repo-a"
}
```

- `seq` is strictly monotonic and recovered by scanning the existing log on
  every append; `id` is `evt_<seq>`. An optional `dedupeKey` prevents a
  duplicate append of the same transition.
- The log is bounded to the newest `maxEvents` entries (default `500`) via an
  atomic temp + rename compaction; symlinks and non-regular files are never
  followed or written.
- `readProgressEvents({ dir, sinceSeq, limit })` returns
  `{ events, latestSeq }` ordered by `seq`, skipping malformed lines and
  deduping by id; `sinceSeq` replays only events with `seq > sinceSeq`, so a
  consumer reconnects without duplicates.
- Heartbeat `progress-heartbeat.json` is `{ at, pid, intervalMs, lanes }`,
  written atomically on start and every `progressEvents.heartbeatMs`
  (default `15000`, env `AGENT_DECK_BRIDGE_HEARTBEAT_MS`; the interval is
  unref'd and cleared on shutdown). `readProgressHeartbeat(dir)` returns null
  for missing/malformed/oversized/symlink files.
- Config defaults: `{ "enabled": true, "heartbeatMs": 15000, "maxEvents": 500 }`.
  With `enabled: false` (or `AGENT_DECK_BRIDGE_PROGRESS_EVENTS=0`) zero
  progress event or heartbeat files are written and legacy behavior is
  unchanged.
- Deck/collector consumption (read-only): the collector (`1.2.0`+) reads
  `progress-events.jsonl` + `progress-heartbeat.json`, pushes new events
  immediately over SSE (`event: progress` with ids + refreshed snapshot),
  keeps the stream alive with heartbeat comments, replays missed events on
  reconnect via `Last-Event-ID`/`?since=<seq>` without duplicates, and
  serves `/api/events?since=<seq>`; the deck updates live and keeps a
  localized event log with heartbeat status. See `collector/README.md`.
- Test the real flow with
  `node --test bridge/progress-events.test.mjs bridge/queue-runner.test.mjs`.

## Budgets and token-saving filters

- **Session context ceiling** (`sessionContextCeiling`, max `100000`): stops a
  card with `state: "context-ceiling-exceeded"` when the API reports session
  context above the ceiling (`context_tokens`, `contextTokens`, `tokens.context`
  or `context.used`).
- **Card token budget** (`token_budget`, default `250000`): cumulative input
  tokens across the whole card. There is no 100K hard cap on this field; a card
  may request a larger cumulative budget. Exceeding it interrupts the session
  with `state: "token-budget-exceeded"`.
- Queue outbox `state` becomes `stopped` when a lane STOP/global STOP is active.
- Filters redact secret patterns, cap titles/errors/git output, and keep only
  the last few text parts of the final response in reports (`last_texts`).
  Prompts are never logged, never stored in outbox files and never stored in
  reports. Console output is line-capped to counts/names only.

## Tests

```bash
node --test bridge/queue-runner.test.mjs
```

Tests spawn the real runner against a temporary directory and a local stub HTTP
API; they never touch real repositories, real queue files or secrets.

## Waiting watchdog

A pending card that cannot start is tracked from its first waiting tick in the
lane state (`waiting` map). Once it has waited `waitingAlertMs` (default 10
minutes) without a run, `waiting-<lane>.json` and the queue-outbox `waiting`
entry carry `alert: true`, `alert_reason`, `since`, `waited_ms` and
`blocked_by`, the queue outbox gains an `alerts` list with the same reason, and
the runner logs `ALERT card <id> waiting <time> without a run (<reason>)`.
Recovery is automatic: a retry wait past the threshold is released and runs,
an orphaned `processed` card with no report (crash between `markProcessed` and
report write) is un-marked with reason `processed_without_result` and runs, and
a card blocked by a live lock runs as soon as the holder releases it. STOP
still pauses lanes without overriding the pause.

## Exclusive card claims & history (Delta 23, on by default)

`card-claims.mjs` implements an original single-holder lease mechanism
(inspired by common claim/holder/watcher patterns, written from scratch for
Agent Deck). Artifacts are fixed safe basenames in the bridge directory:

- `card-claims.json` — `{version, updatedAt, claims: {[cardId]: {cardId, holder,
  tokenHash, claimedAt, heartbeatAt, expiresAt, renewals, listeners}}}`.
  The raw claim token is returned only to the holder; only its SHA-256 hash is
  stored and it is never exposed to the collector or the deck.
- `card-history.jsonl` — append-only timestamped card history, one JSON object
  per line: `{at, cardId, lane, type, actor, holder, from, to, detail}`.
  Types: `claim_acquired`, `claim_denied`, `claim_released`, `claim_expired`,
  `started`, `done`, `failed`, `parked`, `retrying`, `requeued`, `rejected`,
  `waiting`, `stopped`.
- `locks/card-claims.lock` — short-lived O_EXCL lock guarding read-modify-write
  (stale after 5 s), so two processes or lanes cannot both acquire a card.

```json
{
  "cardClaims": {
    "enabled": true,
    "leaseMs": 120000,
    "maxHistory": 2000
  }
}
```

Behavior:

- **One agent only:** the runner acquires the claim after the lane/directory
  locks and before starting the card. If another holder already owns the card,
  the runner releases its locks, leaves the card pending and reports it as
  waiting with reason `card_claimed` (with the holder lane) until the claim is
  released or expires.
- **Holder and listeners:** the claim records `holder: {agent, lane, pid,
  sessionId}`; the session id is attached after session creation. A denied
  claimant is registered in `listeners[]` (deduped by agent/lane/pid with
  `firstSeenAt`, `lastSeenAt`, `attempts`; `claim_denied` history is debounced
  to once per 30 s per listener). The board shows the holder and listeners.
- **Watcher / lease:** while a card runs, every poll renews the lease
  (`heartbeatAt`, `expiresAt`, `renewals++`). If renewal fails the runner
  interrupts the session and fails the card with `claim_lost:<reason>`. At the
  start of every lane tick the watcher sweeps expired leases, removes them and
  records `claim_expired` (`actor: watcher`), freeing the card for one new
  holder. Release happens in `finally` on every outcome and records
  `claim_released`.
- **History with timestamps:** the runner also appends `started`, the terminal
  state (`done`/`failed`/`parked`/`retrying`/`requeued`/`stopped`), `rejected`
  and deduped `waiting` events with redacted/truncated detail. Secrets in
  detail/actor/holder are redacted; history is capped to `maxHistory` newest
  events (and 2 MiB) via atomic rewrite.
- **Off switch:** `cardClaims.enabled: false` (or
  `AGENT_DECK_BRIDGE_CARD_CLAIMS=0`) writes zero claim/history files and keeps
  legacy runner behavior unchanged.
- **Collector/deck:** the collector reads `card-claims.json` and
  `card-history.jsonl` with the same safe fixed-basename rules (2 MiB cap,
  symlinks ignored, malformed skipped, redacted) and computes active/expired
  state from timestamps. Each card gets `claim` + `history`; the snapshot adds
  top-level `cardClaims` and `cardHistory`.

## Card timeout watchdog

Every card has a total time budget (`timeout_minutes`, clamped to
`minTimeoutMinutes`..`maxTimeoutMinutes`) and a heartbeat written on every
card poll: `started_at`, `heartbeat_at`, `last_progress_at`,
`last_progress_kind` (`start` | `tokens` | `event` | `file`), `elapsed_ms`,
`timeout_minutes`, `timeout_ms`, `stall_timeout_ms`, `attempt` and
`max_attempts`. Progress is detected from token/context growth, session event
updates and a lightweight workspace fingerprint. Config `timeoutWatchdog`
`{enabled: true, stallTimeoutMs: 600000}` (env `AGENT_DECK_BRIDGE_TIMEOUT_WATCHDOG=0/1`,
`AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS`).

- No progress past `stallTimeoutMs` (`timeout_reason: 'stall'`) or elapsed
  time past the total budget even while heartbeating
  (`timeout_reason: 'total-budget'`) is an explicit `state: 'timeout'`.
- On timeout the runner safely interrupts the session
  (`POST /api/session/:id/interrupt`), records the `timeout` block (reason,
  elapsed_ms, limit_ms, last progress, attempt, previous_attempt,
  since_previous) and returns the card to the queue with attempt+1 (via
  failure triage transient retry). Lane/directory/claim locks are released in
  `finally` so the queue continues to the next card immediately.
- After `failureTriage.maxAttempts` the card is parked in `needs-me.json` with
  timeout evidence (attempts, timestamps, reason, elapsed/limit, previous
  attempt, changed_since_previous, audit ref). Env overrides
  `AGENT_DECK_BRIDGE_MAX_ATTEMPTS`, `AGENT_DECK_BRIDGE_RETRY_DELAY_MS`.

## Worker patterns (inspired by sdairs/agy-opencode-workers, MIT)

Five original patterns were implemented for Agent Deck (Node.js only, no code
copied) after studying the MIT-licensed `sdairs/agy-opencode-workers` project.
Attribution is inspirational only; the implementation here is written from
scratch for Agent Deck's queue/report architecture.

### 1. Git worktree isolation per running card

`worktreeIsolation` is opt-in (`enabled: false` by default) or per card
(`{ "worktree": true }` / `{ "isolate": true }`). When active, `git-worktree.mjs`
creates an isolated worktree under `<bridgeDir>/worktrees/<repo-hash>/<card-slug>`
on branch `agent-deck/<card-slug>` and the card session runs there; the shared
repository directory is untouched and the directory lock is skipped so different
lanes can run in parallel on the same repo (each in its own worktree).

- **Safe creation:** an existing path is reused only when it is a registered
  worktree for that repo and completely clean; a dirty/untracked worktree is
  never overwritten and fails with `worktree:worktree_dirty` (dirty lines kept
  in the report). A non-git directory fails with `worktree:not_git_repo`.
- **Safe cleanup:** `cleanupOnFinish: true` (or `AGENT_DECK_BRIDGE_WORKTREE_CLEANUP=1`)
  removes only clean worktrees via `git worktree remove` (no `--force`);
  dirty worktrees stay intact with `worktree_cleanup.reason = "dirty_worktree"`.
  Branches are kept by default; opt-in branch deletion uses safe
  `git branch -d` (merged only) and records `branch_deleted: false` otherwise.
- **Merge conflict check (before manual merge):** read-only `git merge-tree
  --write-tree --name-only`, never a merge. Use the helper or CLI:

```bash
node bridge/git-worktree.mjs check-conflicts --repo /path/to/repo [--base HEAD] [--branches agent-deck/a,agent-deck/b]
node bridge/git-worktree.mjs list --repo /path/to/repo
node bridge/git-worktree.mjs clean --repo /path/to/repo --worktree /path/to/wt [--delete-branch]
```

With no `--branches` it auto-discovers `agent-deck/*` branches and checks
base-vs-branch plus branch pairs. JSON result: `{clean, branches, checks:[{pair,
ok, conflicts, error?}]}`; CLI exits non-zero on conflicts. The bridge never
merges or pushes; Meir reviews and merges manually after a clean check.

### 2. Automatic verification receipts

`verification-receipts.mjs` parses actual tool-call parts from session
messages for verification commands (`node --test`, `npm test`, `npm run
lint|typecheck|build|check`, `pnpm`/`yarn`/`bun`, `tsc`, `eslint`, `vitest`,
`jest`, `make test|check|lint`). Each receipt records `{kind, command, ok,
exit_code, passed, failed, total, output_tail}` with counts parsed from Node
test/TAP, Jest, Vitest, Mocha or ratio output. `summary.verification.status` is
`verified` only when at least one receipt exists, every exit code is 0 and no
failed/contradicting count exists; failed receipts yield `failed`; no receipts
yield `unverified` even if the agent prose says all tests passed. A done card
gets `summary.verified_done: true` only from passing receipts. Secrets in
commands/output tails are redacted and tails are bounded.

### 3. File-overlap warnings across parallel lanes/worktrees

`card-work-overlap.mjs` keeps a fixed safe `active-work.json` in the bridge
directory (`locks/active-work.lock`, atomic temp+rename, pid-alive filtering,
no prompts/secrets). While a card runs, the runner registers/updates its repo
root, worktree path, branch, base, declared `card.files` and observed changed
files. Before/while overwriting, files shared with another live card/lane on
the same repo root produce advisory `overlap_warnings` in the running outbox and
final report (`{path, with_card, with_lane, with_workdir, with_branch}`) plus a
one-time `WARN card ... file overlap` console line. Warnings never block or
overwrite work. The collector/deck surface them as `overlapWarnings`.

### 4. Warn-only watchdog thresholds

`warnWatchdog` (separate from the aborting `timeoutWatchdog`) warns without
ever aborting or interrupting a session:

```json
{ "enabled": true, "stallWarnMs": 90000, "loopWarnCount": 4, "turnWarn": 40 }
```

- `stall`: no progress event past `stallWarnMs`.
- `repeated_failure`: `loopWarnCount` consecutive identical failed tool calls.
- `high_turns`: turn count reached `turnWarn` (from session info or assistant
  message count).

Warnings are `{code, message, at, observed?, threshold?, observed_ms?,
threshold_ms?, signature?}` in the running outbox and report
(`watchdog_warnings`), logged once per code, and cleared when the condition
recovers on the next poll. Env overrides: `AGENT_DECK_BRIDGE_WARN_WATCHDOG`,
`AGENT_DECK_BRIDGE_STALL_WARN_MS`, `AGENT_DECK_BRIDGE_LOOP_WARN_COUNT`,
`AGENT_DECK_BRIDGE_TURN_WARN`.

### 5. Compact per-card summary

Every finished report includes a structured `summary` built by
`card-summary.mjs`: git truth (`commits[]`, `uncommitted[]`,
`uncommitted_count`, `changed_files[]`, branch/base/head), verification
summary + receipts, overlap warnings, watchdog warnings, isolated worktree
info, `verified_done` and a bounded redacted `compact` line, e.g.
`card X · done · git 1 commit/0 uncommitted · verification verified (12/12 passed) · overlaps 0 · watchdog 0`.
Running outboxes carry the live `overlap_warnings`/`watchdog_warnings`. The
collector (`1.5.0+`) maps them per card and the deck shows the compact summary
panel (HE/EN) in the card drawer.
