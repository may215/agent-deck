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
| `queue-runner.test.mjs` | Regression tests against a local stub API |
| `dispatcher.test.mjs` | Dispatcher routing, safety and idempotency tests |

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
