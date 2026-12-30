# Agent Deck Collector Lite

Standalone, zero-dependency, env-only read-only collector for Agent Deck.
Node.js >= 20, ESM, no npm dependencies, loopback or Tailscale bind only.

## Quick start (one env var)

```bash
cd collector-lite
AGENT_DECK_DATA_DIR=/path/to/agent-deck-data npm start
```

Default bind is `127.0.0.1:4312` (the existing full collector owns `4311`).
Data root may be empty or missing — the snapshot is then zero-safe with a
`queue-empty` alert.

## Environment variables

| Variable | Default | Notes |
|---|---|---|
| `AGENT_DECK_DATA_DIR` | (required) | Root directory; each direct safe-name child directory is a project. |
| `AGENT_DECK_HOST` | `127.0.0.1` | Loopback (`127.0.0.1`, `localhost`, `::1`) or Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) only. Non-loopback Tailscale requires a token. |
| `AGENT_DECK_PORT` | `4312` | Integer 0-65535 (0 = ephemeral, for tests). |
| `AGENT_DECK_POLL_MS` | `5000` | SSE poll interval in ms (10-3600000). |
| `AGENT_DECK_TOKEN` | (unset) | When set, `/api/*` (including SSE) requires `Authorization: Bearer <token>` (timing-safe). Never logged or included in snapshots. |
| `AGENT_DECK_PROJECTS` | (all) | Optional comma-separated safe project-name allowlist (invalid entries ignored). |
| `AGENT_DECK_SHABBAT_GUARD` | `on` | `off` disables the Shabbat/Yom Tov guard; invalid values are a config error. |
| `AGENT_DECK_HOLIDAYS` | built-in 2026-2028 | Comma-separated `YYYY-MM-DD` Yom Tov override; invalid entries dropped, none valid falls back to built-in. |
| `AGENT_DECK_SILENT_MINUTES` | `20` | Threshold for `silent-card` alerts. |

Invalid port/host/poll/guard flag exits with a safe config error (no paths or tokens).

## Data layout

```
<data root>/
  <project>/                 # direct safe-name dir: ^[a-z0-9][a-z0-9_-]{0,30}$
    queue-main.json, queue.json, queue-side.json
    outbox-main.json, outbox.json, outbox-side.json
    queue-outbox-main.json, queue-outbox.json, queue-outbox-side.json
    state-main.json, bridge-state.json, state-side.json
    status.json              # sessions: array, {sessions:{data}}, active map busy/idle
    reports/<main|side>-*.json|md (other names = unlabeled)
    STOP, STOP-main, STOP.main, STOP-side, STOP.side
```

Only fixed safe basenames and direct regular report files are read. Symlinks,
non-files, missing/malformed JSON and JSON over 2 MiB are skipped. Realpath
containment prevents `..`/symlink escapes. Project identity is always forced
from the directory basename (raw `project`/`directory` values are ignored).
Cross-project card, session and failure ids are namespaced `<project>:<rawId>`
with the raw id kept as `sourceId`.

Snapshot is contract `1.0.0` compatible: `queue`, `failures`, `sessions`,
`alerts`, `totals`, `lanes` (aggregated `main`/`side`), `host` (`queueDir` is
always `null`; `host.status` only `{opencodeVersion}`), plus additive
`projects` (per-project detail lanes/counts/totals), `heartbeat` and `guard`.
Top-level lanes aggregate projects (`queueId`/`outbox`/`currentOutbox` null,
state/report sums, STOP any); project lanes keep full detail.

## API

| Route | Auth | Response |
|---|---|---|
| `GET /health` | none | `{status: 'ok'|'paused', heartbeatAt, lastCollectionAt, uptimeSec, guard, version}` (HTTP 200 even while paused; heartbeat keeps updating). |
| `GET /version` | none | `{name, version}`. |
| `GET /api/snapshot` | Bearer if `AGENT_DECK_TOKEN` set | Snapshot JSON; HTTP 503 `{error:'paused', reason, guard}` while guarded. |
| `GET /api/stream` | Bearer if `AGENT_DECK_TOKEN` set | SSE: initial `event: snapshot`, emits only when snapshot changes (ignoring `sampledAt`/`heartbeat`), keepalive comments on poll ticks. While guarded returns 503; an active stream receives `event: paused` and ends (clients reconnect). |

While paused no collection or polling happens; `/health` still reports and
updates `heartbeatAt`.

## Shabbat / Yom Tov guard

Sunset math is copied from `services/guard.mjs` (Asia/Jerusalem, Tel Aviv
coordinates): Shabbat from Friday candle-lighting (sunset - 18 min) through
Saturday nightfall (sunset + 45 min). Yom Tov runs from sunset the evening
before each date through sunset + 45 min on the date.

Built-in Yom Tov dates:

- 2026: 2026-04-02, 2026-04-08, 2026-05-22, 2026-09-12, 2026-09-13, 2026-09-21, 2026-09-26, 2026-10-03
- 2027: 2027-04-22, 2027-04-28, 2027-06-11, 2027-10-02, 2027-10-03, 2027-10-11, 2027-10-16, 2027-10-23
- 2028: 2028-04-11, 2028-04-17, 2028-05-31, 2028-09-21, 2028-09-22, 2028-09-30, 2028-10-05, 2028-10-12

Override with `AGENT_DECK_HOLIDAYS=2026-04-02,2026-04-08`. Disable with
`AGENT_DECK_SHABBAT_GUARD=off`.

Difference from `services/guard.mjs`: the services guard stops/kills the child
service for Shabbat/chag. Collector-lite never kills the process — it keeps
running, `/health` reports `paused` (HTTP 200), `/api/snapshot` and new
`/api/stream` requests return HTTP 503, and active SSE streams get
`event: paused` then close so clients reconnect after the pause.

## Security posture

- Bind allowlist is pure and exported: loopback or Tailscale only. `0.0.0.0`,
  `::`, LAN/public IPs and arbitrary hostnames are refused. Tailscale bind
  requires `AGENT_DECK_TOKEN`.
- Secret patterns (`sk-`, `github_pat_`, `gh*_`, AWS `AKIA...`, Google
  `AIza...`, GitLab `glpat-...`, `xox*`, `tskey-`, JWT, Bearer, prefixed
  key=value, URL credentials, full or truncated private key blocks) and the
  literal `AGENT_DECK_TOKEN` value are redacted from every string. Secret-named
  keys are dropped entirely.
- Allowlisted card/session/failure fields only; raw cards/status/reports are
  never spread. `host.queueDir` is `null`; no absolute server path is emitted.
- Errors and logs never include tokens or filesystem paths.

## Install (macOS launchd, loopback)

Copy `deploy/launchd/com.agentdeck.collector-lite.plist.example` to
`~/Library/LaunchAgents/com.agentdeck.collector-lite.plist` and replace the
`/ABSOLUTE/PATH/TO/...` placeholders (node binary, collector-lite directory,
data root). The template binds `127.0.0.1`.

```bash
launchctl load -w ~/Library/LaunchAgents/com.agentdeck.collector-lite.plist
```

## Install (Linux systemd)

Copy `deploy/systemd/agent-deck-collector-lite.service.example` to
`/etc/systemd/system/agent-deck-collector-lite.service` and replace the
`/ABSOLUTE/PATH/TO/...` placeholders (node binary, collector-lite directory,
data root). Collector-lite is read-only, so the unit uses
`ReadOnlyPaths=/ABSOLUTE/PATH/TO/agent-deck-data` and `ProtectHome=true`; the
data root must be readable and live outside home directories (for example under
`/var/lib/agent-deck` or `/srv/agent-deck`). Create the env file as
root:root mode `0600` (loaded through `EnvironmentFile=`); the unit also sets
`After=network-online.target tailscaled.service`, `CapabilityBoundingSet=`,
`MemoryDenyWriteExecute=true` and other systemd hardening.

```bash
sudo install -d -o root -g root -m 0750 /etc/agent-deck
sudo install -o root -g root -m 0600 /dev/null /etc/agent-deck/collector-lite.env
# edit /etc/agent-deck/collector-lite.env (AGENT_DECK_DATA_DIR, optional token)
sudo systemctl daemon-reload
sudo systemctl enable --now agent-deck-collector-lite
```

## Tailscale-only remote access

1. On the tailnet host run `tailscale ip -4` and use that `100.x.y.z` address as
   `AGENT_DECK_HOST`.
2. Add `AGENT_DECK_TOKEN` with a long random value (32+ hex chars) to the
   mode `0600` `EnvironmentFile` (or launchd environment); never in the unit
   file or shell history.
3. Never bind `0.0.0.0`, never enable Tailscale Funnel, and never expose a
   public port. The token is required for non-loopback Tailscale binds.

Clients call `http://<tailscale-ip>:4312/api/snapshot` with
`Authorization: Bearer <token>`.

## Coexistence with the existing collector

The full collector listens on `4311`; collector-lite defaults to `4312` and
reads its own `AGENT_DECK_DATA_DIR`, so both can run side by side.

## Tests

```bash
cd collector-lite && npm test
```

Uses Node's built-in `node:test` with temporary directories only.
