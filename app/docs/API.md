# Data Layer & API Contract

## `getSnapshot(options)`
Located at `src/data/getSnapshot.ts`. Returns `Promise<AgentDeckSnapshot>`.

In Demo Mode (v1.1.0), `getSnapshot()` returns a structured clone of `MOCK_SNAPSHOT` from `src/data/mockSnapshot.ts` reconciled through `reconcileSnapshotTotals()`. Wiring a real collector only requires replacing `getSnapshot()` with a `fetch('/api/snapshot')` or SSE subscriber against a local OpenCode collector using the URL configured in Settings → Collector Readiness.

## HTTP Endpoints (`server.ts`)
### `GET /health`
Returns `200 OK` JSON:
```json
{
  "status": "ok",
  "service": "Agent Deck for OpenCode",
  "version": "1.1.0",
  "stage": 7,
  "mode": "demo-readonly",
  "opencodeVersion": "2.6.7",
  "uptimeSeconds": 12,
  "timestamp": "2026-12-30T00:12:00.000Z"
}
```
