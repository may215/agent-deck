# Luna Status (read-only)

Small zero-dependency read-only HTTP service over the two Luna queue lanes
(`~/.config/luna-opencode`) for Meir/Luna. No writes, no runs, no stops.

## Endpoints (GET only, Bearer token required on every route)

- `GET /api/status` (alias `/status`) — both lanes: state (`running` / `waiting` /
  `done` / `failed` / `needs-me` / `stopped`), running card, startedAt, last
  heartbeat, counts, last report, explicit `stuck` state with reason + since.
- `GET /api/reports?limit=10` (alias `/reports`) — last report per lane plus
  recent reports, each with result, finishedAt timestamp, tests passed/total.
- `GET /health` — service health + version.
- `GET /version` — name + version.

Missing or wrong token => `401` (fail-closed). Any non-GET method => `405`;
there is no write route.

## Security

- Token read from a protected file (`0600`), default
  `~/.config/luna-status/token`. Never in code, logs, or reports.
- Refuses to start if the token file is missing, world/group-readable, or short.
- Binds only to the Mac's Tailscale address (`100.64.0.0/10`), detected
  automatically; `0.0.0.0`, public IPs and Funnel are rejected. Loopback is
  allowed only when explicitly set for local tests (`LUNA_STATUS_HOST=127.0.0.1`).
- Reads fixed filenames from the queue dir + `reports/*.json` (max 2 MiB,
  symlinks ignored), redacts secrets, exposes only counts/timestamps/short
  redacted evidence.

## Config (env)

| Variable | Default |
| --- | --- |
| `LUNA_STATUS_QUEUE_DIR` | `~/.config/luna-opencode` |
| `LUNA_STATUS_TOKEN_FILE` | `~/.config/luna-status/token` |
| `LUNA_STATUS_HOST` | auto Tailscale IPv4 (refuses to start if none) |
| `LUNA_STATUS_PORT` | `8766` |
| `LUNA_STATUS_HEARTBEAT_STALL_MS` | `600000` (10 min) |
| `LUNA_STATUS_IDLE_PENDING_MS` | `120000` (2 min) |
| `LUNA_STATUS_REPORT_STALE_MS` | `1800000` (30 min) |

## Stuck detection

`stuck.reasons[]` (per lane and in `overall.stuckReasons`) uses explicit codes:

- `no_heartbeat` — running card with no heartbeat update beyond the stall limit.
- `idle_with_pending` — lane not running, not stopped, pending cards > 0 beyond limit.
- `report_stale` — last report older than the threshold while lane has work.

Each reason carries `reason` text, `since` (ISO timestamp) and `ageSec`.

## Tests / run

```bash
cd luna-status && npm test
node src/server.js
```
