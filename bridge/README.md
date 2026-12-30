# Agent Deck Queue Runner

Generic two-lane OpenCode queue runner. Zero dependencies, Node.js 20+.
It reads card queues, runs each card in an OpenCode session, and writes
outbox/state/report files that the Agent Deck collector reads (read-only).

## Files

| File | Purpose |
|---|---|
| `queue-runner.mjs` | Runner: lanes, locks, STOP, budgets, reports, filters |
| `queue-runner.config.example.json` | Example configuration (copy and edit) |
| `queue-runner.test.mjs` | Regression tests against a local stub API |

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

Secrets are read only from the password file and are never written to logs,
reports, outbox files, state or config examples.

## Lanes and files

Two lanes run in parallel: `main` and `side`. Each has its own queue, inbox,
outbox, queue outbox, state, lock, waiting report and STOP file.

| Lane | Queue files | Outbox | Queue outbox | State | STOP |
|---|---|---|---|---|---|
| `main` | `queue-main.json`, `queue.json` | `outbox-main.json`, `outbox.json` | `queue-outbox-main.json`, `queue-outbox.json` | `state-main.json` (migrates `bridge-state.json`) | `STOP-main` |
| `side` | `queue-side.json` | `outbox-side.json` | `queue-outbox-side.json` | `state-side.json` | `STOP-side` |

Global `STOP` stops both lanes. Lane STOP stops only that lane. STOP files are
never deleted by the runner. Two lanes never run cards for the same directory
at once: the second card stays pending, is reported in `waiting-<lane>.json`
and in the queue outbox `waiting` list, and runs after the first finishes.
Cards for unauthorized directories (or invalid cards) are rejected and written
to `reports/<lane>-<id>.json`; they are never silently dropped.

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
