# Data Layer & API Contract (`v2.0.0`)

## `getSnapshot(options)`
Located at `src/data/getSnapshot.ts`. Returns `Promise<AgentDeckSnapshot>`.

- **Demo mode (default)**: Returns a structured clone of `MOCK_SNAPSHOT` from `src/data/mockSnapshot.ts` reconciled through `reconcileSnapshotTotals()` (matching totals `2,209,116` tokens / `$2.18` and card counts `7/12`).
- **Collector mode (`sourceMode: 'collector'`)**: Validates HTTP/HTTPS `collectorUrl` (`http://127.0.0.1:4190` or Tailscale `*.ts.net`), fetches `<collectorUrl>/api/snapshot` with `cache: 'no-store'`, and reconciles token & queue counts through `reconcileSnapshotTotals()`.

## Guarded Control & MCP Interfaces (`src/lib/controlPlane.ts`)
- **`applyConfirmedControlAction(snapshot, request)`**:
  - Enforces `armed === true`, `confirmed === true`, and a non-empty `reason` (secrets redacted via `redactSensitiveText()`).
  - Supports `approve-permission`, `deny-permission`, `stop-card`, `steer-card`, `toggle-kill-switch`, `pause-queue`, and `resume-queue`.
  - Returns an updated reconciled `AgentDeckSnapshot` and an immutable `ControlAuditEntry` (`verifiedByConfirmation: true`).
  - Future backend endpoint contract: `POST /api/v2/control` with bearer header + explicit operator confirmation payload.
- **`evaluateMcpDeckQuery(snapshot, auditLog, question, options)`**:
  - Deterministic read-only MCP query router (`deck.get_agents_and_queue`, `deck.get_usage_and_quotas`, `deck.get_hosts`, `deck.get_control_audit`) with `aiUsed: false` and AI synthesis `OFF` by default.

## HTTP Endpoints (`server.ts`)
### `GET /health`
Returns `200 OK` JSON:
```json
{
  "status": "ok",
  "service": "Agent Deck for OpenCode",
  "version": "2.0.0",
  "stage": 7,
  "mode": "demo-readonly",
  "opencodeVersion": "2.6.7",
  "uptimeSeconds": 12,
  "timestamp": "2026-12-30T00:12:00.000Z"
}
```
