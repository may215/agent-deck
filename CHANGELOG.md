# Changelog

All notable changes to Agent Deck. Format: Keep a Changelog; versions: Semantic Versioning.

## [2.8.0] - 2026-12-31
### Lane-colored card frames — see the lane at a glance
- **Lane identity (`app/src/lib/laneVisuals.ts`, `app/src/components/LaneFrame.tsx`, new):** fixed palette per lane — main = blue (`#1d4ed8` light / `#60a5fa` dark), side = purple (`#7e22ce` light / `#c084fc` dark), unknown = neutral slate (`#475569` light / `#94a3b8` dark). Missing or non-main/side lanes stay explicitly neutral — never guessed.
- **Frame + text tag everywhere:** `LaneBadge` renders a visible text tag (ראשי / צד / לא ידוע — Main / Side / Unknown) next to a 3px lane frame on every card across Queue Board columns (waiting, running, parked, done, failures), `CardDetailDrawer`, `ReportDetailDrawer`, Overview running card, `CommandPalette` search results, `TokensCostScreen` card list and Needs-Me inbox items (`data-card-lane-kind`, `data-lane-frame`, `data-lane-tag`). `LaneLegend` shows the color swatches + labels on the board (`data-lane-legend`).
- **Accessibility:** lane tag text and frame colors pass WCAG AA contrast in light and dark themes; lane is never color-only; focus outline (`outline-offset: 2px`), running animation, parked surface and palette selection stay visible (parked desaturation filter disabled for framed cards).
- **Tests:** `app/tests/laneFrame.test.ts` (lane mapping incl. unknown/custom neutral, palette CSS sync + WCAG contrast light/dark, board SSR all columns + failures HE/EN, legend, drawer/search/list/needs-me, source wiring). App 2.8.0.
- Version bumped to `2.8.0`.

## [2.7.0] - 2026-12-31
### Card timeout watchdog — no silent stuck queue
- **Bridge (`bridge/card-timeout.mjs`, new):** per-card timeout budget (`timeout_minutes`, clamped) and heartbeat fields (`started_at`, `heartbeat_at`, `last_progress_at`, `last_progress_kind`, `elapsed_ms`, `timeout_ms`, `stall_timeout_ms`, `attempt`, `max_attempts`). Progress is detected from token/context growth, session events and workspace file fingerprint; total budget wins over progress so a heartbeating session still times out at its limit. New config `timeoutWatchdog` `{enabled: true, stallTimeoutMs: 600000}` with env overrides `AGENT_DECK_BRIDGE_TIMEOUT_WATCHDOG` and `AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS`.
- **Explicit timeout (`bridge/queue-runner.mjs`):** no progress past the stall limit or total budget exceeded -> `state: 'timeout'`, `timeout_reason: 'stall'|'total-budget'`, `timeout` block with elapsed/limit/last progress/attempt/previous attempt/since-previous change; session is safely interrupted (`POST /api/session/:id/interrupt`, `interrupted` flag), locks/claims release in `finally`, and the queue continues to the next card.
- **Retry and needs-me (`bridge/failure-triage.mjs`):** timeout returns to the queue with attempt+1, `not_before`, and timeout evidence (elapsed, limit, reason, previous attempt, changed-since-previous); after `failureTriage.maxAttempts` it parks in `needs-me.json` with full evidence. Env overrides `AGENT_DECK_BRIDGE_MAX_ATTEMPTS`, `AGENT_DECK_BRIDGE_RETRY_DELAY_MS`. Retry state sanitizer preserves bounded timeout metadata.
- **Collector 1.4.0:** attaches runtime metadata to cards (running elapsed/limit/heartbeat/last progress/attempt/timeout reason from the current outbox; waiting retry attempt/not-before/timeout/changed; parked needs-me reason/evidence) and exposes additive timeout evidence fields on failures. Legacy cards/failures unchanged.
- **Deck 2.7.0:** `CardRuntimeMeta` strip on running/waiting/failed/parked cards and in the card drawer shows elapsed, time limit, last heartbeat (and last progress), attempt x/y, timeout reason and needs-me reason (`data-card-runtime`, `data-card-attempt`, `data-card-timeout-reason`, `data-card-needs-me-reason`), HE/EN parity; failure badge and needs-me inbox surface timeout reason + changed-since-previous.
- **Tests:** `bridge/card-timeout.test.mjs` (config/helpers + waiting→running→done, healthy heartbeat not interrupted, timeout→queue attempt+1 + lock release + next card, repeated timeout→needs-me, total budget with heartbeat), `collector/test/cardTimeout.test.js`, `app/tests/cardTimeout.test.ts`.
- Version bumped to `2.7.0`; collector bumped to `1.4.0`.

## [2.6.0] - 2026-12-31
### Delta 23 — Exclusive card claim, holder/listeners and timestamped card history
- **Bridge exclusive claim (`bridge/card-claims.mjs`, new):** `card-claims.json` holds one claim per card with holder `{agent, lane, pid, sessionId}`, SHA-256 `tokenHash` (raw token never stored), `claimedAt`, `heartbeatAt`, `expiresAt`, `renewals` and `listeners[]`; short O_EXCL `locks/card-claims.lock` serialises read-modify-write across lanes and processes. A second claimant is denied (`already_claimed`) and registered as a listener with timestamps and attempt count; lease renewal happens on every card poll, and a watcher sweeps expired leases at every lane tick, recording `claim_expired` and freeing the card for exactly one new holder.
- **Runner integration (`bridge/queue-runner.mjs`):** claims are acquired after lane/directory locks and before run; denied cards stay pending and report waiting with reason `card_claimed`; claims are released in `finally` on every outcome; renewal failure interrupts the session with `claim_lost:<reason>`. Append-only redacted `card-history.jsonl` records `claim_acquired`, `claim_denied`, `claim_released`, `claim_expired`, `started`, `done`, `failed`, `parked`, `retrying`, `requeued`, `rejected`, `waiting`, `stopped` with timestamps, capped atomically to `maxHistory` (default 2000). Config `cardClaims` `{enabled: true, leaseMs: 120000, maxHistory: 2000}` plus env overrides `AGENT_DECK_BRIDGE_CARD_CLAIMS`, `AGENT_DECK_BRIDGE_CLAIM_LEASE_MS`, `AGENT_DECK_BRIDGE_CLAIM_HISTORY_MAX`; disabled writes no claim/history files and preserves legacy behavior.
- **Collector 1.3.0:** reads fixed safe `card-claims.json` and `card-history.jsonl` (2 MiB cap, symlink-safe, malformed skipped, redacted, token hashes never exposed); each card gains `claim` (active/expired computed from `expiresAt`) and chronological `history`; snapshot adds top-level `cardClaims` and `cardHistory`.
- **Deck:** `CardClaimBadge` on queue cards shows holder, active/expired lease and listener count; Queue Board adds a localized Claim Monitor strip (active, expired, listeners, holders); `CardDetailDrawer` adds the full Card claim & history panel with holder, lease remaining, heartbeat/expiry timestamps, listener list and timestamped history rows with `<time>` elements and localized event labels. Adapter maps claims/history null-safely and clears demo claims on live snapshots; HE/EN parity exact; mock demo includes one active claim with a listener and one expired claim.
- **Tests:** `bridge/card-claims.test.mjs` (7), `collector/test/cardClaims.test.js` (3), `app/tests/cardClaim.test.ts` (3) plus full bridge/collector/app regressions; version bump app `2.6.0`, collector `1.3.0`; READMEs + data-contract updated.
- Version bumped to `2.6.0`; collector bumped to `1.3.0`.

## [2.5.0] - 2026-12-31
### Launch demo video package (sanitized, preview before publish)
- **45s vertical demo video (1080x1920, H.264/AAC):** generated from the built-in fictional Demo mode only (`Simulate live (Demo)`), English UI, light Liquid Glass theme, persistent `DEMO · SIMULATED DATA` badge, burned-in English captions + `demo-video/out/agent-deck-demo-45s-vertical.srt`, original royalty-free synthesized music, poster and end card.
- **Scenes:** Overview live queue + Now Running → Agent Communication Map → Needs-Me Inbox alerts + quota burn-down → Queue Board live card movement + read-only Card Details (diff, commits, CI, PR) → Sessions tester Context Composition (>80% warning, compaction forecast) → Replay & Ops overnight snapshots → ⌘K Command Palette → guarded v2 Control Gate (arm, confirmation modal with audit reason, immutable audit + 15s undo).
- **Pipeline (`demo-video/`):** reproducible Playwright capture (`scripts/record.mjs`), music synth (`scripts/music.mjs`), end card, header/caption overlays, ffmpeg assembly, preview poster; no external/private data used. Not published — preview for Meir approval.
- **Preview:** `demo-video/out/agent-deck-demo-45s-vertical-1080x1920.mp4`, poster `demo-video/out/poster.png`, script `demo-video/SCRIPT.md`.
- Version bumped to `2.5.0`.

## [2.4.0] - 2026-12-30
### Immediate progress events instead of sampling (heartbeat, reconnect, event log, live deck)
- **Bridge immediate events:** `bridge/progress-events.mjs` appends an immediate event to the bounded append-only `progress-events.jsonl` in the bridge directory for `card_started` (queue or inbox), `card_done`, `card_failed` (failed/timeout/limit/rejected/triaged parked/retrying/requeued-split with classification + resolution), `card_stuck` (waiting alert crossing threshold with reason/waitedMs/blockedBy), `queue_empty` (once per transition), `stop` (global or lane, once per transition, even on an empty queue) and `disconnect` (manual shutdown with reason). Events are camelCase, redacted, never contain prompts/tokens/passwords, have monotonic `seq`, `id = evt_<seq>` and optional `dedupeKey` so the same transition is never stored twice; the log is compacted atomically to the newest `maxEvents` (default 500).
- **Bridge heartbeat:** atomic `progress-heartbeat.json` `{at, pid, intervalMs, lanes}` written on start and every `progressEvents.heartbeatMs` (default 15000, env `AGENT_DECK_BRIDGE_HEARTBEAT_MS`, unref'd and cleared on shutdown). `progressEvents.enabled` defaults to `true` (`AGENT_DECK_BRIDGE_PROGRESS_EVENTS=0` writes zero event/heartbeat files and keeps legacy behavior).
- **Replay without duplicates:** `readProgressEvents({dir, sinceSeq, limit})` returns `{events, latestSeq}` ordered by `seq`, skips malformed lines, dedupes by id and replays only `seq > sinceSeq`.
- **Collector 1.2.0:** snapshot adds `progressEvents[]` and `bridgeHeartbeat` (`{at, ageSec, alive, intervalMs, lanes}` or `null`, `alive` false past `max(2*intervalMs, 30s)`), reading fixed safe artifacts (2 MiB cap, symlink/unsafe ignored, malformed skipped, redacted, deduped, newest 500). The SSE server watches the event log every `AGENT_DECK_EVENT_WATCH_MS` (default 250ms, clamped 50..60000) while clients are connected and broadcasts each new event immediately as `event: progress` with `id: <event id>` followed by a fresh `event: snapshot`; sends `: heartbeat <at>` comments every `AGENT_DECK_SSE_HEARTBEAT_MS` (default 15000); accepts `Last-Event-ID` header (wins) and `?since=<seq>` on `/api/stream` to replay missed events without resending to the same client; adds read-only `GET /api/events?since=<seq>` returning `{events, latestSeq}` with the same auth as `/api/*`.
- **Deck live updates:** `app/server.ts` proxies `/api/stream` (query + `Last-Event-ID`, bytes unchanged) and `/api/events` read-only; the live deck subscribes via `EventSource` when live collector data is active (not demo/simulated), applies `snapshot` events immediately and appends `progress` events to the visible Progress Events / אירועי התקדמות log deduped by event id, with native reconnect + on-open resync; 5s polling remains only as a fallback when the stream is unavailable. Overview shows the localized event log (started, done, failed, stuck, queue empty, STOP, disconnect; card/lane/time) and heartbeat alive/age; HE/EN parity exact.
- **Regression tests:** `bridge/progress-events.test.mjs` and `bridge/queue-runner.test.mjs` (done, failed and stuck events end-to-end, started, queue_empty once, stop, disconnect, heartbeat, dedupe/no duplicates, sinceSeq replay, redaction, disabled no-op), `collector/test/progressEvents.test.js` (done/failed/stuck immediate SSE, heartbeat, reconnect dedupe, `/api/events` since, malformed/oversized/symlink ignored, redaction), `app/tests/liveProgress.test.ts` (live-stream parser/merge/dedupe/reconnect, adapter null-safety, SSR event log render + HE/EN parity, proxy forwarding).
- Version bumped to `2.4.0`; collector bumped to `1.2.0`.

## [2.3.0] - 2026-12-30
### Waiting-card alert and automatic recovery
- **Waiting without a run > 10 minutes** — Root cause: a pending card could sit waiting behind a lock, an overdue retry wait, or an orphaned `processed` marker (crash between `markProcessed` and report write) with no alert and no recovery. Fix: bridge tracks waiting-since per card, alerts with the exact reason and holder after `waitingAlertMs` (default 600000 ms / 10 minutes, env `AGENT_DECK_BRIDGE_WAITING_ALERT_MS`), releases overdue retry waits, un-marks orphaned processed cards without a report so they run, and keeps alerting while a live lock is held until the card runs automatically when the lock frees. Waiting entries and queue-outbox `alerts` carry `reason`, `since`, `waited_ms`, `blocked_by`.
- **Collector:** reads `waiting-<lane>.json` (and queue-outbox `waiting` fallback), attaches `waitingReason`/`waitingSince`/`waitingBlockedBy`/`waitingAlert` to waiting cards, and emits a `waiting-stuck` alert with reason, age and holder after 10 minutes (never guessed when age is unknown).
- **Deck:** alerts of kind `waiting-stuck` are preserved by the adapter and shown with the localized title "Card Waiting Without a Run" / "כרטיס ממתין ללא ריצה" and the reason detail.
- **Regression tests:** `bridge/queue-runner.test.mjs` (config default/env, blocked-wait alert + automatic run, orphan processed recovery, overdue retry release), `collector/test/waitingAlert.test.js` (threshold, alert flag, missing age, waiting-file read, queue-outbox fallback + redaction).
- Version bumped to `2.3.0`.

## [2.2.0] - 2026-12-30
### Lessons, fixes & automatic prevention (today's five failures)
- **Token budget** — Root cause: budget failures stayed as open failures without automatic handling. Fix: failure triage classifies `budget` and deterministically splits into smaller child cards (or parks with evidence at floor/depth limits). Regression: `bridge/failure-triage.test.mjs`. Prevention rule: budget triage is enabled by default (`failureTriage.enabled=true`).
- **Collector 502** — Root cause: app proxy returned 502 during collector restart and dropped the last good snapshot; duplicate guards crashed with `EADDRINUSE`. Fix: proxy retries with timeout and serves the last good snapshot explicitly marked stale (`X-Collector-Stale`); the app keeps old data labeled stale; the guard holds a single lock, probes `/health` and restarts unhealthy children. Regression: `app/tests/collectorRecovery.test.ts`, `app/tests/snapshotFreshness.test.ts`, `services/guardRecovery.test.mjs`. Prevention rule: stale-cache fallback + single guard lock + health probe.
- **Needs-me classification** — Root cause: default done cards were treated as unverified, old failures counted as current, and healthy waiting/running cards appeared in needs-me. Fix: collector flags unverified only from explicit source (`verified=false` or `verification.status=unverified`); adapter maps verification only from explicit source; `isCardNeedsMe` requires permission, parked decision, current-day failure, or explicit unverified. Regression: `app/tests/needsMeClassification.test.ts`, `collector/test/collector.test.js`, `collector-lite/test/collector-lite.test.js`. Prevention rule: strict explicit/current-day classifier.
- **Language reset on refresh** — Root cause: locale and active screen lived only in React state and refresh/reload fell back to Hebrew. Fix: persisted UI state (`agent_deck_ui_state_v1`) with locale mirror, synchronous boot resolution, refresh isolated from screen/locale. Regression: `app/tests/uiStatePersistence.test.ts`. Prevention rule: auto-persisted locale/screen on every change.
- **Cards cut off without work** — Root cause: budget split halved the budget below the input already consumed, so child cards were interrupted on their first turn with almost no output. Fix: observed-input floor in `splitBudgetCard`/`triageFailure` refuses a split when `child_budget <= observed_input_tokens` and parks with evidence (`observed_input_tokens`, `child_budget`) instead of queuing doomed children. Regression: `bridge/failure-triage.test.mjs`. Prevention rule: `observedInputFloor` enabled by default.
- **Deck:** new Lessons panel in Overview showing per-failure root cause, fix, regression test, prevention rule and prevention status (HE/EN).
- Version bumped to `2.2.0`; full analysis in `docs/lessons-2026-12-30.md`.

## [Unreleased]
- Two-lane queues, lane badges, per-lane + global STOP; Failed column with reason chips, retry status, failure auto-classify/split/requeue/park.
- Model distribution, N lanes by config, multi-host collectors, optional dispatcher, project isolation, card version tagging.
- Sanitized queue-runner (bridge) in repo, env-based config; section screenshots.
- Claude Code adapter (hooks + transcripts).

## [2.1.0] - 2026-12-30
- Delta plan UI: quotas/context, universal adapters, remote hosts, messaging engine, control/MCP screen, command palette, adapter SDK docs.
- Collector wiring preserved (localhost proxy), Dockerfile added, 34/34 app tests, build clean.
- Launch wave: Show HN, X thread, LinkedIn, optiflow channels. README full capabilities + Built by optiflow/Meshiv.

## [1.0.0] - 2026-12-30 (planned at publish)
- Stage 6: Settings — full English + Hebrew RTL, color palette management with contrast check, font management, alert thresholds, quiet hours, Shabbat/holiday pause, collector readiness panel.
- Fixes: cost per completed card; reports summary counts no longer double-count (regression-tested).

## [0.6.0] - 2026-12-30
- Stage 5: Reports audit center, claimed vs verified, mismatch queue, evidence checklist.
- Token totals reconciled exactly across hero, buckets, breakdown and overview (regression-tested).

## [0.5.0] - 2026-12-30
- Stage 4: Tokens & Cost screen, 7-day chart, breakdowns, export.
- Fixed queue column header counts lagging visible cards during simulation (regression-tested).

## [0.4.0] - 2026-12-30
- Animation layer: agent communication map, information-transfer light packets, moving cards, simulate-live demo toggle, thinking shimmer, reactive aurora.

## [0.3.0] - 2026-12-30
- Stage 3: Sessions tree, subagents, execution waterfall, session drawer.

## [0.2.0] - 2026-12-30
- Stage 2: Queue board, card detail drawer, filters and search.

## [0.1.0] - 2026-12-30
- Stage 1: Liquid Glass shell, Hebrew RTL + English, light/dark, Overview on mock data.
