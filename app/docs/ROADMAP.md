# Agent Deck — Full Forward Plan Roadmap (Stages A → F)

Approved forward plan (2026-12-30) splitting **AI Studio UI / Data Contracts / Guarded Control & Tests** from **Local Mac Runtime & Bridge Execution**.

## Core Architectural & Safety Rules
1. **Queue Priority Invariant**: Bridge project cards run in strict order; Agent Deck tasks never jump active project queues.
2. **Read-Only Default (`v1`)**: Agent Deck starts locked in Read-Only `v1` until `v2 Control Mode` is explicitly armed.
3. **Confirmed + Audited `v2` Control**: Every state-mutating action (`approve-permission`, `deny-permission`, `stop-card`, `steer-card`, `toggle-kill-switch`, `pause-queue`, `resume-queue`) requires modal confirmation + a non-empty audit reason and appends an immutable `ControlAuditEntry` with zero raw secrets.
4. **Localhost / Tailscale Security Posture**: Collector and multi-host transport endpoints accept localhost (`127.0.0.1`), `*.ts.net` MagicDNS, or Tailscale CGNAT (`100.64.0.0/10`) by default with automatic redaction (`redactSensitiveText()`).
5. **AI Offline Guarantee**: Optional MCP AI synthesis defaults to `OFF`; read-only MCP queries operate deterministically from snapshot telemetry.

---

## Stage Breakdown

| Stage | Scope | Status in UI / Contracts (`v2.0.0`) | Local Runtime Ownership |
|---|---|---|---|
| **Stage A — Live on Mac** | Repo install, local collector on real bridge queue, `launchd` Sun–Thu Shabbat pause, PNG PWA icons | Complete (`/public/*.png`, PWA manifest, collector contract) | Run locally on Mac (`install-on-mac-card.md`) |
| **Stage B — v1.2 Real Data Depth** | `opencode.db` query-only telemetry, `opencode serve` health, SQLite history store, real Needs-Me events, messaging & collector depth | UI diagnostics strip (`CollectorDiagnostics`), HTTP/HTTPS `getSnapshot()` collector fetch, reconciled metrics & alerts | Local SQLite/JSONL collector daemon & keychain webhook storage |
| **Stage C — v1.3 Universal Adapters** | OpenCode, Claude Code, Codex, and generic `queue.json` adapters in one unified multi-tool deck | `AgentSourceTool` badges, `summarizeByTool()`, per-tool filters in Queue & Sessions, `validateGenericQueuePayload()` | Host-side parser hooks (`docs/ADAPTERS.md`) |
| **Stage D — v1.4 Remote Hosts / Servers** | Multi-host overview (Mac Studio, EU VPS over Tailscale, CI runner push), per-host filtering, stale-host alerting & secret redaction | `HostNodeSummary[]` cards, `getStaleHosts()` alerts, per-host filters, `isLocalOrTailscaleEndpoint()`, `redactSensitiveText()` | Local Tailscale / signed push daemons |
| **Stage E — v2.0 Control Plane & MCP** | Armable `v2` control gate, permission approve/deny, stop/steer, STOP kill switch, pause/resume queue, immutable audit log, MCP read-only server | `ControlMcpScreen`, `ControlConfirmModal`, `CardDetailDrawer` v2 actions, `applyConfirmedControlAction()`, `evaluateMcpDeckQuery()` | Signed local control POST handler (`/api/v2/control`) |
| **Stage F — Open Source & Polish** | Complete docs (`README.md`, `ROADMAP.md`, `ADAPTERS.md`, `API.md`, `CHANGELOG.md`, `SECURITY.md`, `CONTRIBUTING.md`, `LICENSE`), English LTR default, regression tests | All docs published & verified by `tests/forwardPlanStages.test.ts` & `tests/productionReadiness.test.ts` | GitHub public release sync |
