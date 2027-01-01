# Changelog

All notable changes to **Agent Deck for OpenCode** are documented in this file.

## [3.2.0] - 2027-01-01 (Self-Healing Watchdog — automatic recovery, audit and auto-actions report)
### Added
- **Self-healing watchdog** (`watchdog/watchdog.mjs`, new): zero-dependency service that reacts automatically to stuck cards, no work / idle runner with pending cards, runner down, collector/app down (health probe → launchctl kickstart), stale locks, empty queue (atomic refill from `work-source.json` or throttled `work-request.json`) and failures (requeue recent failed/timeout cards with retry cap; escalate repeated/budget failures to `needs-me.json`).
- **Audit & automatic-actions report:** `watchdog-audit.jsonl` (bounded, redacted), `watchdog-report.json` + Hebrew `watchdog-report.md`, state/cooldowns in `watchdog-state.json`; CLI `--dry-run`, `--status`, `--report`, `--loop`, `--version`.
- **Safety:** restart cooldowns + hourly cap, per-card failure retry cap, repeated-identical-failure stop, single-instance lock, Shabbat/chag pause, secret redaction, bounded logs.
- **Docs & install:** `watchdog/README.md`, LaunchAgent template (`watchdog/launch/com.meir.agent-deck-watchdog.plist`, 60s) and `watchdog/scripts/install.sh`.
- **Tests:** `watchdog/watchdog.test.mjs` — 18 offline tests.
- Version bumped to `3.2.0` (`package.json`, `APP_VERSION`, HE/EN `VERSION_HISTORY`). No publish/push without approval.

## [3.1.0] - 2027-01-01 (Experiment Lane Allocation — protected Meshiv/optiflow lanes, 100 lanes)
### Added
- **Factory experiment lane allocator** (`factory/lane-allocator.mjs`, new): every idea/experiment enters a lane immediately (id + project only); 100 lanes by default (2 protected priority lanes for Meshiv and optiflow with reserved slots + up to 98 experiment lanes auto-created); protected lanes cannot be removed/downgraded and experiment lanes can never consume their reserved slots; per-lane queue (protected first, lane/job priority, FIFO), exclusive claim lease with SHA-256-only token, hard timeout sweep (requeue or park after max attempts), proof-gated done via `core.verifyProof`, read-only per-lane/protected measurement (wait/cycle/p95/throughput/tokens/time), secret rejection and atomic optional state file.
- **Tests:** `factory/lane-allocator.test.mjs` — 9 offline tests; `factory/*.test.mjs` 38/38 pass.
- **Docs:** `factory/README.md`, `docs/SOFTWARE-FACTORY.md` section 12, root README capability row and highlights.
- Version bumped to `3.1.0` (`package.json`, `APP_VERSION`, HE/EN `VERSION_HISTORY`). No publish/push without approval.

## [3.0.0] - 2026-01-01 (Agent Software Factory)
### Added
- **Agent Software Factory positioning** — README tagline, keywords, FAQ and HE section present Agent Deck as an Agent Software Factory (distributed company shipping software continuously) with real capabilities documented in `factory/core.mjs` and `factory/operations.mjs`.
- **Factory operations layer** — decision inbox, company brain, observability snapshot and error envelopes; 7 new offline tests.
- **Real brand banners** — light Meshiv and OptiFlow banners with live links at the bottom of the README.
- Version bumped to `3.0.0` (`package.json`, `APP_VERSION`, HE/EN `VERSION_HISTORY`).

## [2.9.0] - 2026-12-31 (Worker Patterns: Worktrees, Receipts, Overlaps, Watchdog, Compact Summary)
### Added
- **Compact card summary panel** (`src/components/CardSummary.tsx`, new) in `CardDetailDrawer`: shows the compact summary line, git truth (branch/head, commits, uncommitted files), verification receipts (kind, command, ok/fail, exit code, passed/total), file-overlap warnings (path + sibling lane/card) and warn-only watchdog warnings (stall, repeated identical failures, high turns), plus isolated worktree info — HE/EN with exact parity, accessible labels and `data-card-summary`/`data-summary-*` hooks. Legacy cards without a summary render unchanged.
- **Types & adapter:** `CardSummary`, `VerificationReceipt`, `SummaryGitTruth`, `SummaryOverlapWarning`, `WatchdogWarning`, `SummaryWorktree` and additive `DeckCard` fields; `mapCardSummary` and normalized receipt/overlap/watchdog mappers drop malformed entries, never invent values and clear demo data on live snapshots.
- **Regression tests:** `tests/cardSummary.test.ts` (adapter null-safety, HE/EN SSR panel + drawer, legacy unchanged, version 2.9.0). Collector 1.5.0 maps structured summary/receipts and uses receipts (not agent prose) for verified-done.
- Version bumped to `2.9.0`.

## [2.8.0] - 2026-12-31 (Lane-Colored Card Frames)
### Added
- **Lane frame + tag:** every card gets a consistent lane-colored frame and visible text tag — main = blue "ראשי"/"Main", side = purple "צד"/"Side", missing/unknown lane = neutral slate "לא ידוע"/"Unknown" (never guessed). Rendered across board columns (waiting, running, parked, done, failures), card/report drawers, Overview running card, Command Palette search, Tokens list and Needs-Me inbox (`LaneFrame.tsx`, `laneVisuals.ts`; `data-card-lane-kind`, `data-lane-frame`, `data-lane-tag`).
- **Visible legend:** Queue Board shows `LaneLegend` with color swatches and labels for main/side/unknown (`data-lane-legend`).
- **Accessibility:** WCAG AA contrast for tag text (>=4.5:1) and frame boundaries (>=3:1) in light and dark themes; lane never color-only; focus ring offset, running/parked state styles and selection remain visible.
- **Regression tests:** `tests/laneFrame.test.ts`.
- Version bumped to `2.8.0`.

## [2.7.0] - 2026-12-31 (Card Timeout Watchdog)
### Added
- **Per-card runtime strip (`CardRuntimeMeta`)** on every running/waiting/failed/parked card and in the card drawer: elapsed, time limit, last heartbeat, last progress, attempt x/y, timeout reason (stalled / time budget exceeded) and needs-me reason (max attempts / needs attention), with accessible aria-labels and stable data attributes.
- **Data mapping:** additive `DeckCard` runtime fields (`heartbeatAt`, `lastProgressAt`, `lastProgressKind`, `attempt`, `maxAttempts`, `retryNotBefore`, `timeoutReason`, `timeoutElapsedMs`, `timeoutLimitMs`, `waitingElapsedMinutes`, `needsMeReason`, `changedSincePrevious`) and timeout evidence fields on failures; adapter maps them null-safely, legacy cards unchanged.
- **Failure badge + needs-me inbox** surface timeout reason and what changed since the previous attempt (HE/EN).
- **Collector 1.4.0** attaches heartbeat/elapsed/limit/attempt/timeout metadata to cards and timeout evidence to failures.
- **Regression tests:** `tests/cardTimeout.test.ts` (adapter null-safety, translation keys, SSR board HE/EN render for running/waiting/failed cards, badge + inbox evidence).
- Version bumped to `2.7.0`.

## [2.6.0] - 2026-12-31 (Delta 23 — Card Claim & History)
### Added
- **Exclusive card claim UI:** `CardClaimBadge` on Queue Board cards shows the single holder (agent · lane), active/expired lease state, remaining lease time and listener count (`data-claim-state`, `data-claim-holder`, `data-claim-listeners`) with accessible aria-labels; a Claim Monitor strip (`data-claim-monitor`) shows active/expired claims, listeners and holders.
- **Timestamped card history panel:** `CardClaimHistory` in `CardDetailDrawer` shows claim holder, lease remaining, heartbeat/expiry timestamps, listener list and chronological card history rows with `<time dateTime>` timestamps and localized event labels; honest empty/unclaimed states and localized Unknown for missing event timestamps.
- **Data mapping:** snapshot types `CardClaim`, `CardClaimHolder`, `CardClaimListener`, `CardHistoryEvent`, `DeckCard.claim/history`, `AgentDeckSnapshot.cardClaims/cardHistory`; adapter maps claims/history null-safely (drops malformed entries, ignores unknown history types, clears demo claims on live snapshots); mock demo has one active claim with listener and one expired claim; 30 new HE/EN keys with exact parity.
- **Collector 1.3.0 support:** reads `card-claims.json` and `card-history.jsonl` fixed safe artifacts and exposes per-card claim/history plus top-level `cardClaims`/`cardHistory`.
- **Regression tests:** `tests/cardClaim.test.ts` (adapter mapping, helpers/overview/ordering, SSR board/drawer HE+EN render).
- Version bumped to `2.6.0`.

## [2.5.0] - 2026-12-31 (Launch Demo Video)
### Added
- **Sanitized 45-second vertical demo video (1080x1920, 45s, H.264/AAC)** in `demo-video/`: captured only from the fictional Demo simulation (`Simulate live (Demo)`) in English Light Liquid Glass, with a persistent `DEMO · SIMULATED DATA` badge, burned-in English captions + SRT, original royalty-free synthesized music, poster and branded end card.
- **Storyboard covered:** Overview live `7/12` + Now Running, Agent Communication Map, Needs-Me Inbox quota/stuck/mismatch alerts, Queue Board live movement + read-only Card Details changes/commits/CI/PR, Sessions tester Context Composition >80% warning + compaction forecast, Replay & Ops overnight snapshots, `⌘K` Command Palette, guarded v2 Control Gate confirmation modal + audit reason + 15s undo.
- **Reproducible pipeline:** `demo-video/scripts/record.mjs`, `music.mjs`, `endcard.mjs`, `overlays.mjs`, `build.sh`; preview only, not published pending Meir approval.
- Version bumped to `2.5.0`.

## [2.4.0] - 2026-12-30 (Immediate Progress Events)
### Added
- **Live deck updates over SSE** (`server.ts`, `src/App.tsx`, `src/data/liveStream.ts`): when live collector data is active (not demo/simulated) the app subscribes to `/api/stream` via `EventSource`; `snapshot` events are applied immediately through `applyCollectorSnapshot` + `reconcileSnapshotTotals` (no 5s sampling delay) and `progress` events append to the visible event log deduped by event id. The proxy forwards the query string (`since`) and `Last-Event-ID` header unchanged to the collector and proxies read-only `/api/events` with the same auth semantics; 5s polling stays only as a fallback when the stream is unavailable; stale/error handling and locale/screen persistence stay intact.
- **Progress events log + heartbeat** (`src/screens/OverviewScreen.tsx`, `src/types/snapshot.ts`, `src/lib/collectorAdapter.ts`, `src/i18n/translations.ts`): Overview shows a localized "Progress events / אירועי התקדמות" panel (`data-progress-events`, `data-event-type`) with started, done, failed, stuck, queue empty, STOP and disconnect labels, card/lane/time, and heartbeat alive/age. Adapter maps `progressEvents` and `bridgeHeartbeat` null-safely, dedupes by id, preserves order and clears demo values on live snapshots; unknown event types, duplicate ids, malformed SSE data and heartbeats never create fake events; empty log shows a localized empty state.
- **Collector 1.2.0 features surfaced by the deck:** immediate `progress` SSE frames (`id: <event id>`), stream heartbeat comments, `Last-Event-ID`/`since` replay without duplicates, `/api/events?since=<seq>`.
- **Regression tests:** `tests/liveProgress.test.ts` (live-stream parser/merge/dedupe/reconnect helpers, adapter null-safety + dedupe, SSR event log render with done/failed/stuck events and HE/EN parity, App wiring source check, proxy forwarding of headers/query/events).
- Version bumped to `2.4.0`.

## [2.3.0] - 2026-12-30 (Waiting-Card Watchdog)
### Added
- **Waiting-stuck alerts:** the deck maps collector `waiting-stuck` alerts to a dedicated alert kind and localized title ("Card Waiting Without a Run" / "כרטיס ממתין ללא ריצה") with the collector's reason/holder detail.
- **Bridge + collector recovery:** cards waiting without a run past 10 minutes alert with a reason and recover automatically (overdue retry released, orphan processed marker cleared, locked card runs when lock frees) — regression tests in `bridge/queue-runner.test.mjs` and `collector/test/waitingAlert.test.js`.
- Version bumped to `2.3.0`.

## [2.2.0] - 2026-12-30 (Lessons & Prevention)
### Added
- **Lessons panel** on Overview (`src/data/lessons.ts`, `src/screens/OverviewScreen.tsx`, `tests/lessons.test.ts`): one lesson per today failure (token budget, collector 502, needs-me classification, locale reset, cards cut off without work) with root cause, fix, regression test, prevention rule and prevention status badge (HE/EN).
### Fixed & Prevented
- **Collector 502:** proxy timeout/retry + last-good stale cache (`X-Collector-Stale`); app keeps stale snapshot visible; guard lock + health-probe restart (`tests/collectorRecovery.test.ts`, `tests/snapshotFreshness.test.ts`).
- **Needs-me classification:** explicit verification only, current-day failures only, healthy cards never flagged (`tests/needsMeClassification.test.ts`).
- **Language reset on refresh:** persisted locale + active screen via `uiStateStore.ts` (`tests/uiStatePersistence.test.ts`).
- **Token budget & truncated cards:** observed-input budget floor parks unworkable cards with evidence instead of splitting into doomed children (`bridge/failure-triage.test.mjs`).
- Version bumped to `2.2.0`.

## [2.1.0] - 2026-12-30 (Delta Plan Complete: Deltas 1–10)
### Added
- **Delta 1 — Per-Provider/Model Quotas & Kill Switch** (`src/lib/quotasAndContext.ts`, `MetricsGraphsScreen.tsx`, `SettingsScreen.tsx`): 5-hour & weekly `providerQuotas[]` gauges with burn-down & hours-to-empty forecast, once-per-crossing `70/85/95%` alert detection (`detectQuotaThresholdCrossings`), manual quota limit overrides in Settings, and an honest disabled Read-Only `v1` STOP kill-switch button until `v2` Control Mode is armed.
- **Delta 2 — Per-Session Context Composition** (`SessionDetailDrawer.tsx`, `src/lib/quotasAndContext.ts`): Stacked `history / files / tools / system` context breakdown summing strictly to `context.used`, `>=80%` amber warnings, compaction prediction badges, and Top Context Files inspection.
- **Delta 3 — Per-Card Read-Only Git Changes & PR** (`CardDetailDrawer.tsx`, `src/lib/quotasAndContext.ts`): Branch, PR link, file/addition/deletion diff stats, recent commits, and CI check status with guaranteed `readOnlyVerified: true` and automatic secret path redaction (`redactSecretPaths`).
- **Delta 4 — History Timeline Scrubber, Overnight Report, Compare Deltas & Retention** (`HistoryOpsScreen.tsx`, `src/lib/historyCompare.ts`): Stored `snapshotHistory[]` scrubber, deterministic `buildOvernightReport()`, baseline delta annotations in the 3-session compare table (`computeSessionCompareDeltas`), `historyRetentionDays` setting with `applyHistoryRetention()` purge, and History JSON export.
- **Delta 5 — Safe Config Health Probes** (`src/lib/historyCompare.ts`, `HistoryOpsScreen.tsx`): Mirrored `health.checks[]`, `lastCheckedAt` timestamps, crash-safe `runSafeConfigProbe()` returning `'fail'` with fix hint on errors, and `getConfigCheckStaleAgeSec()`.
- **Delta 6 — Universal Adapter Fixtures & Normalizers** (`src/lib/adapterFixtures.ts`): Fictional fixtures & normalizers for Claude Code (`normalizeClaudeCodeFixture`), Codex (`normalizeCodexFixture`), and generic `queue.json` (`normalizeGenericQueueFixture`) producing valid, reconciled `AgentDeckSnapshot` (`contract 1.x`).
- **Delta 7 — Remote Host Token Verification & Two-Host Merge** (`src/lib/multiAdapterHosts.ts`): `verifyHostPushToken()` and `mergeRemoteHostSnapshots()` enforcing localhost/Tailscale endpoint posture, rejecting bad tokens/unsafe endpoints, merging multi-host counts cleanly, and surfacing stale hosts.
- **Delta 8 — Messaging Routing Engine & Matrix** (`src/lib/messagingEngine.ts`, `SettingsScreen.tsx`): `evaluateMessagingDispatch()` + overnight-wrapping `isWithinQuietHours()`, routing matrix UI, dedupe/cooldown enforcement, Shabbat pause parity, and strict zero-secret payload sanitization.
- **Delta 9 — Control Plane 15-Second Undo Window** (`src/lib/controlPlane.ts`, `ControlMcpScreen.tsx`, `App.tsx`): Reversible `v2` actions expose a live `15s` Undo action button restoring the previous snapshot and recording an immutable `'undo-control'` audit entry.
- **Delta 10 — Command Palette, Cost Forecast/Anomalies & Launch Docs** (`src/components/CommandPalette.tsx`, `src/lib/metricsAnalytics.ts`, `docs/ADAPTER_SDK.md`, `docs/LAUNCH_PACK.md`): Full keyboard `Cmd/Ctrl+K` Command Palette, 30-day cost forecast & anomaly alerts card, Adapter SDK documentation, Product Hunt & launch pack, and full `tests/deltaPlan.test.ts` regression coverage across all 10 Deltas.

## [2.0.0] - 2026-12-30 (Forward Plan Stages B–F: Collector Depth, Multi-Tool, Remote Hosts, Guarded v2 Control & MCP)
### Added
- **Collector Depth & Transport Security (`Stage B & D`)**:
  - Added `CollectorDiagnostics` (`opencodeDbReadable`, `opencodeServeUp`, `historyStoreType`, `adaptersActive`, `securityPosture`, `mcpServerEnabled`, `aiAnalyzeEnabled`) in Overview & Settings.
  - Extended `getSnapshot()` (`src/data/getSnapshot.ts`) to support HTTP/HTTPS `'collector'` fetch against `<collectorUrl>/api/snapshot` while keeping reconciled Demo snapshot as default.
  - Added `isLocalOrTailscaleEndpoint()` and `redactSensitiveText()` (`src/lib/multiAdapterHosts.ts`) with live endpoint posture validation in Settings → Collector Readiness.
- **Universal Multi-Tool Adapters (`Stage C`)**:
  - Added `AgentSourceTool` (`opencode`, `claude-code`, `codex`, `generic-queue`) support across cards, sessions, `summarizeByTool()` Overview widget, tool badges, and `toolFilter` selectors in Queue Board & Sessions.
  - Added `validateGenericQueuePayload()` schema validator and documented adapter integration in `docs/ADAPTERS.md`.
- **Multi-Host & Tailscale Visibility (`Stage D`)**:
  - Added `HostNodeSummary[]` (`mac-studio-local` via Localhost, `eu-vps-tailscale` via Tailscale, `ci-runner-push` via Signed Push) with heartbeat age, transport capsules, `getStaleHosts()` amber alerts, and `hostFilter` selectors in Queue Board & Sessions.
- **Guarded v2 Control Plane, Audit Log & MCP Inspector (`Stage E`)**:
  - Preserved **Read-only v1** as the strict default lock (`v2Armed = false` in `App.tsx`, locked footer actions in `CardDetailDrawer.tsx`, `Read-only v1` badge in `AppShell.tsx`).
  - Added `ControlMcpScreen` (`src/screens/ControlMcpScreen.tsx`), `ControlConfirmModal` (`src/components/ControlConfirmModal.tsx`), and `applyConfirmedControlAction()` (`src/lib/controlPlane.ts`) gating all 7 mutations (`approve-permission`, `deny-permission`, `stop-card`, `steer-card`, `toggle-kill-switch`, `pause-queue`, `resume-queue`) behind explicit arming, modal confirmation, and non-empty audit reason, logging immutable entries with redacted text.
  - Added read-only MCP **"Ask the Deck"** inspector (`evaluateMcpDeckQuery()`) routing deterministic agent, token/quota, host, and audit queries with optional AI analyze strictly `OFF` by default (`aiUsed: false`).
- **Roadmap & Adapter Documentation (`Stage F`)**:
  - Added `docs/ROADMAP.md` and `docs/ADAPTERS.md`, updated `docs/API.md` and `README.md`, bumped to `v2.0.0`, and added `tests/forwardPlanStages.test.ts`.

## [1.1.0] - 2026-12-30 (Stage 7 Operational Expansion + UI & Locale Fixes)
### Fixed
- **Top-bar Simulate-live label parity**: Eliminated the duplicate `"Simulate live"` label in English (`AppShell.tsx` + `src/lib/topBarControls.ts`) so the status capsule shows `"Live · Mock snapshot"` / `"Paused · Stale data"` while only one toggle button renders `"Simulate live (Demo)"` / `"Stop live demo"`.
- **Post-reset toast localization**: Resetting all settings from English back to Hebrew default (`App.tsx`) now emits `getPostResetToastMessage()`, displaying the restored Hebrew confirmation toast immediately.
- **Remaining untranslated UI strings & stage markers**: Localized `'DARK'`/`'LIGHT'`, `'s'`, `'7d · ...d'`, stale `v0.6.0` version markers, and hardcoded `/6` stage badge denominator (`SettingsScreen.tsx`, `OverviewScreen.tsx`, `translations.ts`).

### Added
- **Needs-Me Inbox** (`src/screens/NeedsMeInboxScreen.tsx`, `src/lib/needsMeInbox.ts`): Read-only inbox aggregating `permission`, `question`, `error`, `stuck`, `queue-empty`, `stop-file`, `mismatch`, and `quota` (`70/85/95%`) items with severity, age, card/session deep links, browser-local Snooze & Mark Seen (`localStorage`), nav badge counter, demo preview toggles (`STOP` / `queue-empty`), and an honest Desktop Notification permission tester.
- **Metrics & Graphs + Quotas, Loop & Context Composition** (`src/screens/MetricsGraphsScreen.tsx`, `src/lib/metricsAnalytics.ts`): Throughput, verified/day, avg & median cycle/wait time, success/mismatch/stuck rates, cost per verified card (`$0.44`), quota burn-down forecast, context peak & compactions, 5-hour/weekly quota gauges (`70/85/95%`), tool/retry loop detection card, context composition bar, 7d vs previous 7d period compare, SVG Liquid Area, Stacked Bars, Activity Heatmap, Sankey (`Agent → Tool → Outcome`), sparklines, RTL chart mirroring, expandable accessible `<table>` views under every chart, and CSV/JSON/PNG export reconciled 1:1 with Tokens & Reports.
- **History Replay, Session Compare, Changes & Config Health** (`src/screens/HistoryOpsScreen.tsx`, `src/lib/historyCompare.ts`): Step-by-step replay scrubber + play/pause, side-by-side comparison for up to 3 sessions, read-only Changes summary (branch, PR, diffs, commits, CI checks), and Config Health audit (`Hooks`, `Settings`, `Skills`, `MCP`, `Model Server`).
- **Messaging Integrations in Settings** (`src/screens/SettingsScreen.tsx`, `src/config/settingsStore.ts`): Dedicated cards for Slack, Discord, Telegram, Email, and Generic Webhook with enable toggle, sanitized target label, masked session-only credential input (never persisted or exported), event routing checkboxes, instant/digest delivery mode, dedupe & cooldown inputs, Quiet Hours + Shabbat/Holiday pause notice, and an honest Demo test message action.

## [1.0.0] - 2026-12-30 (Stage 6 Final Release + Two Number Fixes)
### Fixed
- **Cost per completed card**: Computed strictly via `computeCostPerCompletedCard(todayCostUsd, completedCardsCount)` (`$2.18 / 7 = $0.31`) rather than dividing by `11` or only done-card cost subset, backed by regression test `cost_per_completed_card_divides_today_cost_by_completed_cards_not_eleven`.
- **Reports summary strip non-double-counting**: Split `buildReportsAudit()` into strictly disjoint categories (`verified + unverified + mismatch + needsDecision = reportsToday` (`5 + 0 + 2 + 1 = 8`), plus `inProgress = 4` totaling all `12` records) so every summary pill matches the report list 1:1.

### Added
- Full **Settings & Collector Readiness** screen (`src/screens/SettingsScreen.tsx`, `src/config/settingsStore.ts`):
  - Instant persisted Hebrew RTL / English LTR switch with localized `he-IL` / `en-US` number & date preview.
  - **Color Management**: 4 Liquid Glass palette presets (`Indigo`, `Ocean`, `Emerald`, `Amethyst`) + custom pickers for Light & Dark separately, live Liquid Glass preview card, WCAG AA `4.5:1` glass contrast checker warning, reset, and Palette JSON import/export.
  - **Font Management**: Hebrew UI font (`Heebo`, `Assistant`, `Rubik`), Latin UI font (`Inter`, `Plus Jakarta Sans`, `IBM Plex Sans`), Heading font, size scale (`90%–115%`), tabular numerals toggle, live bilingual preview, and reset.
  - **Alerts & Thresholds**: silent-card minutes, budget %, context %, queue-empty toggle, quiet hours (`start`/`end`), Shabbat/holiday pause, and notification channels (`v2` webhook placeholder labeled).
  - **Collector Readiness**: clear Mock/Demo status badge, URL field, masked session-only token field (never echoed back, stored, or exported), honest demo test-connection result, data contract version, sample age, stale threshold, project allowlist editor, read-only `v1` notice, and copyable setup summary.
  - **App Section**: `v1.0.0` (`6/6`), live `/health` checker, version-filtered error log viewer with seeded demo entries, full settings JSON export/import/reset, and open-source placeholder links.
- **PWA Support (`vite-plugin-pwa`)**: Web App Manifest (`display: standalone`), `180x180`, `192x192`, `512x512`, and safe-zone padded maskable PNG icons in `/public`, Workbox precache & font caching, `PWAInstallButton` + iOS Safari installation guide, and `OfflineBanner`.

## [0.6.0] - 2026-12-30 (Stage 5 + Token Reconciliation Fix)
### Fixed
- Single-source-of-truth token reconciliation via `reconcileSnapshotTotals()` in `src/lib/tokensAnalytics.ts`, applied across `MOCK_SNAPSHOT`, `getSnapshot()`, and `buildSimulatedSnapshot()` so Today hero total (`2,209,116`), sum of 5 token buckets (`449,734 + 30,820 + 17,851 + 1,649,811 + 60,900`), per-card breakdown sum, Overview today total, and 7-day today entry always match exactly (`$2.18`).
- Added automated regression tests (`tests/tokenReconciliation.test.ts`) verifying base snapshot, `getSnapshot()`, and all `Simulate live` steps `0..12`.

### Added
- Full **Reports — Claimed vs Verified Audit Center** screen (`src/screens/ReportsScreen.tsx`) and `src/lib/reportsAudit.ts`:
  - Summary strip with reports today, verified, unverified, mismatch, needs-decision, and verification rate SVG liquid ring.
  - Top **Mismatch Queue** listing every claimed-done card with missing or contradicting evidence ordered oldest-first with deterministic age.
  - Filterable glass audit ledger (`status`, `project`, `agent`, text search) with green verified evidence, amber unverified warnings, red/amber mismatch highlights, frosted parked cards, and `.report-verify-pulse` animation when a card becomes verified during `Simulate live`.
- Focus-trapped thick-glass **ReportDetailDrawer** (`src/components/ReportDetailDrawer.tsx`) with full report text, side-by-side Claimed vs Verified comparison, 4-part Evidence Checklist, Card Event Timeline, Copy actions (`report`, `card ID`, `evidence`), Card/Session drawer navigation links, and disabled `v2` Approve/Reject placeholders.

## [0.5.0] - 2026-12-30 (Stage 4 + Queue Count Bug Fix)
### Fixed
- Derived Queue Board, Overview, and Top Bar queue counts (`waiting`, `running`, `parked`, `doneToday`, `totalToday`) directly from `snapshot.cards` via `src/lib/queueCounts.ts`, and reconciled `buildSimulatedSnapshot()` in every simulation step so column header counts always match visible cards.
- Added automated regression tests (`tests/queueCounts.test.ts`) verifying all simulation steps, stale metadata resilience, and filter count reconciliation.

### Added
- Full **Tokens & Cost** screen (`src/screens/TokensCostScreen.tsx`):
  - Today totals hero card with input/output/reasoning/cacheRead/cacheWrite breakdown, proportional liquid composition bar, cache hit rate, cost per completed card, active burn rate, and over-budget counter.
  - Interactive **7-day liquid SVG chart** (indigo-to-cyan gradient bars + area + cost curve + completed cards) with hover/tap/focus tooltips in Hebrew & English.
  - Sortable breakdown table (`Per Card`, `Per Agent`, `Per Model`, `Per Project`) with liquid budget bars, over-budget warnings, and tabular numerals.
  - **Token-Saving View** highlighting fixed-context window size per session, context %, burn rate, and over-budget/high-burn cards.
  - Project/agent/model/search filters, empty states, and **Export CSV** / **Export JSON** client downloads.

## [0.4.0] - 2026-12-30 (Animation Layer)
### Added
- **Agent Communication Map (`AgentCommMap`)** on Overview and Sessions: glowing glass nodes for Collector, Queue, Main Session, Model, Subagents, and Verified output connected by curved SVG liquid threads with directional light packets whose speed and brightness reflect live snapshot activity.
- **Data-Transfer Pulses & Thinking Presence**: animated token stream particles on running cards and busy sessions, soft neural shimmer backdrop on active agent cards, concentric ripples on active tool-calling nodes, and ticking sheen (`AnimatedNumber`) on changing token/cost metrics.
- **Queue Card Spring FLIP & Status Rim Flashes**: queue cards smoothly glide between columns via `useLayoutEffect` FLIP springs (`waiting -> running` ignites an indigo glow, `running -> done` settles with an emerald rim flash, `-> parked` applies frosted desaturation) plus a clearly labeled **"Simulate live (Demo)"** top-bar toggle powered by `buildSimulatedSnapshot()`.
- **Reactive Ambient Aurora & Guardrails**: aurora intensity/drift responds to `idle` / `busy` / `high` / `stale` activity, all animations pause automatically when the tab is hidden or stale, `prefers-reduced-motion` renders static directional arrows and labels, and `reduced` glass quality disables particles, shimmer, and ripples first.

## [0.3.0] - 2026-12-30 (Stage 3)
### Added
- Full **Sessions** screen featuring a hierarchical session tree (main session + subagents nested by `parentId` with liquid connecting threads).
- Session rows displaying title, project, agent, model + variant, `busy`/`idle`/`error` glass status capsules, started/elapsed/last activity, context % liquid bars with `>80%` warning color, full token breakdown + cost, and last tool call (name, summary, time, status).
- **Execution Waterfall** (`time × agent` lanes) with glass timeline bars positioned by start/end offsets and breathing glow on active bars extending to `now`.
- Focus-trapped **SessionDetailDrawer** with full token breakdown, context %, recent tool call history, clickable parent/child navigation links, copy session ID button, and disabled `v2` stop/steer placeholder.
- Live project, agent, status filters, search, and empty states.

## [0.2.0] - 2026-12-30 (Stage 2)
### Added
- Full **Queue Board** screen with 4 frosted-glass tray columns (`Waiting`, `Running`, `Parked (needs decision)`, `Done today`) reconciling with snapshot counts (`3 / 1 / 1 / 7`, `7/12` always visible).
- Read-only Queue cards displaying title, project, agent, model, glass status capsule, start/elapsed time, tokens vs. budget liquid bar, last activity, and verified/unverified evidence states.
- Live Queue filters by project, agent, status, and text search, with per-column empty states.
- Upgraded **CardDetailDrawer** with focus trapping, depth-blurred scrim, full token/budget/evidence breakdown, and copy buttons.

## [0.1.0] - 2026-12-29 (Stage 1)
### Added
- Floating detached iOS 26 Liquid Glass shell, Overview screen bound to `getSnapshot()`, Hebrew RTL + English LTR, Light/Dark themes, stale banner, `/health` endpoint, versioned error log viewer, and open-source docs.
