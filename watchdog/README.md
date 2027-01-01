# Agent Deck watchdog — self-healing queue & services (v1.0.0)

"מאיר לא צריך להשגיח": a local, zero-dependency Node 20+ service that detects
failures in the Agent Deck / Luna queue stack and repairs them automatically,
then writes a redacted audit trail and an automatic-actions report.

## What it handles automatically

| Incident | Detection | Automatic action |
|---|---|---|
| **Runner down** (`runner_down`) | no process matching `luna-opencode-bridge.mjs` | restart runner (SIGTERM→SIGKILL stale pid, spawn detached, log to `~/Library/Logs/luna-opencode-bridge.log`) — cooldown 180s, max 3/hour |
| **Stuck card / hung runner** (`stuck_card`) | running outbox heartbeat (`updated_at`) older than 120s | restart runner (same cooldown/cap) |
| **Idle with pending work** (`idle_with_pending` — "אין עבודה") | runner alive, pending queue cards, no running card, no lane lock, no live holder in `waiting-*.json`, sustained ≥ 120s | kick/restart runner |
| **Collector down** (`collector_down`) | `GET http://127.0.0.1:4311/health` fails | `launchctl kickstart -k gui/<uid>/com.meir.agent-deck-collector` (cooldown) |
| **App down** (`app_down`) | `GET http://127.0.0.1:4321/health` fails | `launchctl kickstart -k gui/<uid>/com.meir.agent-deck-app` (cooldown) |
| **Stale locks** (`stale_lock`) | `lane-*.lock` / `locks/dir-*.lock` with dead pid or unrelated pid | remove the stale lock file |
| **Empty queue** (`empty_queue` — "תור ריק") | no pending/running cards in any lane and no STOP | refill lanes atomically from work source (`watchdog/work-source.json`, default batch 2 per lane) and drain the source; if nothing to refill, write a throttled `work-request.json` for a human/backlog |
| **Failures** (`failures`) | recent report (≤ 6h) with state `failed` / `timeout` for a queue card that is marked processed | remove from `state-*.json` `processed` so the runner retries it (max 2 retries, 2 identical failures stop early) |
| **Repeated / budget failures** | repeated identical error or retry cap reached, or `token-budget-exceeded` / `rejected` | park once into `needs-me.json` with evidence, mark for human |
| **STOP file** (`stop_present`) | `STOP`, `STOP-main`, `STOP-side` present | reported as needs-human; never auto-deleted unless `AGENT_DECK_WATCHDOG_CLEAR_STOP_MS` is set and the file is older than that |

- **Shabbat/chag:** uses `services/guard.mjs` (`isAllowed`). While resting: exit 0, no actions, no logs, no state, no audit writes.
- **Loop prevention:** per-action cooldown (180s) and hourly cap (3 restarts/hour) for runner/collector/app; work-request throttle 30 min; per-card failure retry cap saved in watchdog state.
- **Secrets:** all action details/audit/report/needs-me evidence pass through redaction (passwords, tokens, Authorization/Bearer, long hex). No prompts, no passwords, no queue card prompts are copied.
- **Self-healing watchdog:** single-instance lock with dead-pid reclaim, atomic state/report writes, corrupt-file tolerance, errors caught and logged (never crashes the loop), bounded rotating audit + log.

## Files (defaults on this Mac)

Queue dir defaults to `~/.config/luna-opencode` (override with `AGENT_DECK_WATCHDOG_QUEUE_DIR`).
Watchdog artifacts live in `<queueDir>/watchdog/`:

- `watchdog-state.json` — cooldowns, restart history, first-seen conditions, failure retry counters.
- `watchdog-audit.jsonl` — append-only audit of automatic actions (bounded 2000 events / 1 MiB + `.1` rotation).
- `watchdog-report.json` + `watchdog-report.md` — automatic-actions report (Hebrew Markdown, JSON for tooling).
- `work-request.json` — written when the queue is empty and there is no work source (throttled).
- `work-source.json` — optional refill source (see format below).
- `watchdog.lock` — single-instance lock.
- `watchdog.log` — fatal/loop errors only (bounded + `.1`).

Work source format (any of):

```json
{ "main": [ { "id": "card-1", "title": "...", "prompt": "...", "directory": "/path/to/repo" } ], "side": [] }
```

or `{ "cards": [ { "lane": "side", "id": "...", "title": "...", "prompt": "...", "directory": "..." } ] }`,
or the same object with `lanes: { main: [...], side: [...] }`. Cards need a safe `id`,
`title`, `prompt` and `directory`; duplicates already queued/processed are skipped.

## Usage

```bash
cd ~/agent-deck
node watchdog/watchdog.mjs              # one tick — silent when healthy, one line per action
node watchdog/watchdog.mjs --dry-run    # read-only tick, one JSON line, no actions/writes
node watchdog/watchdog.mjs --status     # last run summary (<= 10 lines)
node watchdog/watchdog.mjs --report     # automatic-actions report summary (<= 20 lines)
node watchdog/watchdog.mjs --loop 60000 # continuous loop
node watchdog/watchdog.mjs --version    # 1.0.0
node watchdog/watchdog.mjs --help
cd watchdog && npm test                 # 18 offline deterministic tests (node:test)
```

## Environment overrides

| Env | Default | Meaning |
|---|---|---|
| `AGENT_DECK_WATCHDOG_QUEUE_DIR` | `~/.config/luna-opencode` | queue artifacts dir |
| `AGENT_DECK_WATCHDOG_STATE_DIR` | `<queueDir>/watchdog` | state/audit/report dir |
| `AGENT_DECK_WATCHDOG_RUNNER_MATCH` | `luna-opencode-bridge.mjs` | process match for runner liveness |
| `AGENT_DECK_WATCHDOG_RUNNER_SCRIPT` | `~/Desktop/luna-opencode-bridge.mjs` | script spawned on runner restart |
| `AGENT_DECK_WATCHDOG_COLLECTOR_URL` / `..._APP_URL` | localhost 4311 / 4321 `/health` | health probes |
| `AGENT_DECK_WATCHDOG_COLLECTOR_LABEL` / `..._APP_LABEL` | `com.meir.agent-deck-collector` / `-app` | launchd labels |
| `AGENT_DECK_WATCHDOG_RESTART_RUNNER_CMD` / `..._COLLECTOR_CMD` / `..._APP_CMD` | — | override restart with a shell command |
| `AGENT_DECK_WATCHDOG_WORK_SOURCE` | `<stateDir>/work-source.json` | refill source file |
| `AGENT_DECK_WATCHDOG_STUCK_MS` | `120000` | stuck heartbeat threshold |
| `AGENT_DECK_WATCHDOG_IDLE_MS` | `120000` | idle-with-pending threshold |
| `AGENT_DECK_WATCHDOG_COOLDOWN_MS` / `..._SERVICE_COOLDOWN_MS` | `180000` | restart cooldowns |
| `AGENT_DECK_WATCHDOG_MAX_RESTARTS` | `3` | max restarts per hour per target |
| `AGENT_DECK_WATCHDOG_FAILURE_LOOKBACK_MS` | `21600000` (6h) | only recent failures are auto-retried |
| `AGENT_DECK_WATCHDOG_MAX_FAILURE_RETRIES` | `2` | retries per failed card |
| `AGENT_DECK_WATCHDOG_FAILURE_REPEAT` | `2` | identical failure signature threshold → escalate |
| `AGENT_DECK_WATCHDOG_REFILL_BATCH` | `2` | cards per lane per refill |
| `AGENT_DECK_WATCHDOG_WORK_REQUEST_COOLDOWN_MS` | `1800000` (30m) | work-request throttle |
| `AGENT_DECK_WATCHDOG_CLEAR_STOP_MS` | `0` (off) | clear STOP files older than this |
| `AGENT_DECK_WATCHDOG_DISABLED=1` | off | disable all actions/detection |
| `AGENT_DECK_WATCHDOG_NO_REST=1` | off | ignore Shabbat/chag pause (tests only) |

## Install as LaunchAgent (every 60s, local only)

```bash
bash watchdog/scripts/install.sh
```

The script runs the watchdog tests first, renders
`watchdog/launch/com.meir.agent-deck-watchdog.plist` into
`~/Library/LaunchAgents/`, loads it with `launchctl bootstrap` and starts it
(`StartInterval` 60s, `RunAtLoad`). Undo:

```bash
launchctl bootout "gui/$(id -u)/com.meir.agent-deck-watchdog"
```

## Report example

```bash
node watchdog/watchdog.mjs --report
דוח פעולות אוטומטיות — 2027-01-01T11:20:00.000Z
תקלות=1 פעולות=1 ok=1 failed=0 skipped=0
מצטבר: restart_runner:ok=1
- 2027-01-01T11:20:00.000Z runner_down → restart_runner (ok) runner restarted runner pid=43001
דורש אדם (1):
- empty_queue work-request · queue empty and no work source available
```

## Tests

`cd ~/agent-deck/watchdog && npm test` — 18 deterministic offline tests using
temporary directories and injected process probes/restart functions: healthy
silence, runner down with cooldown + hourly cap + audit, stuck card restart,
collector/app down restart + cooldown, stale lock cleanup (dead vs live),
idle-with-pending threshold kick, empty-queue refill + source drain, throttled
work request, failure requeue → repeated failure escalation → no duplicate
actions, immediate budget escalation, repeated-failure early stop, STOP report
and configured stale-STOP clear, Shabbat pause vs Monday work, dry-run no
writes, secret redaction across audit/report/needs-me, single-instance lock and
stale reclaim, env config/process parsing, version match and CLI flags.
