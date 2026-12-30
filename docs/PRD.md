# PRD — Agent Deck for OpenCode (working name)
Date: 30.12.2026. Owner: Meir Shamay. Route: UI built in Google AI Studio, connections/collector built locally (Node.js only). Candidate open-source project (MIT), private until Meir decides to publish.

## Problem
Working blind is untenable: a queue sat empty for hours, a STOP-file deadlock blocked cards, and done-reports did not match the live tenant. Existing open-source dashboards show OpenCode sessions/agents/tokens, but none shows a managed card queue: which card runs, what waits, what is stuck, and whether "done" was verified live.

## Product in one line
A live, read-only-first control deck for OpenCode agent work: queue, cards, sessions, subagents, tokens, stuck detection, and verified-done evidence — in Hebrew RTL and English, light/dark, professional enough to open-source.

## Users
1. Solo builder running OpenCode with a card queue (Meir, day one).
2. Any OpenCode user who wants live visibility without installing a heavy orchestrator.
3. Later: teams running several agents/projects (read-only sharing).

## Core screens (v1)
1. **Overview / Live deck**
   - Health strip: collector connected, OpenCode server version, Mac/host reachable, STOP state, last sample time. Stale data is labeled stale, never shown as live.
   - Now running card: title, project, agent, model, started, elapsed, last activity, tokens so far vs budget, current tool/step.
   - Queue board: waiting / running / parked (needs decision) / done today, counts done/total always visible.
   - Alerts: queue empty, STOP present, card silent > X min, budget exceeded, report without verification, host offline.
2. **Card detail drawer**
   - Full card text, stop condition, budget (time/tokens), session link/id, tool-call timeline, files changed, tests claimed vs verified, report text, copy buttons everywhere.
3. **Sessions & subagents** (ideas from existing tools, see below)
   - Main session + child/subagent tree, live status, model per agent, elapsed, tokens/context %, last tool call.
   - Execution waterfall: time × agent lanes, click a bar for detail.
4. **Tokens & cost**
   - Per card / session / agent / model / project: input, output, reasoning, cache read/write, estimated cost, budget bars, daily totals, 7-day chart.
   - Token-saving view: fixed-context size per session, burn rate, cards over budget.
5. **Reports & verification**
   - Report list per card, claimed status vs verified status (live version marker, diff, test counts), mismatch highlighted red.
6. **Settings**
   - Language he/en, theme light/dark, alert thresholds, projects allowlist, refresh interval, palette/font management, version + health.

## Ideas taken from existing projects (inspiration only, no code copied without license check)
- fabiomatricardi/opencode-agents-dashboard: live state messages, tool calls, subagents, tokens, errors; read-only observer principle.
- disaeye/phrouros: main + background agents, execution waterfall, token/cost from opencode.db read-only, project sources.
- radekwojpl2/session-observer: prompts/tool calls/subagents/context/failures as they happen, remote machine view.
- graykode/abtop: at-a-glance sessions, context %, rate limits, child processes, ports.
- Joaquinvesapa/sub-agent-statusline: running/completed/failed subagents with elapsed + token/context, model+variant per subagent.
- vbgate/opencode-supertask: durable queue, retries, SSE log streaming, inspector drawer, 7-day metrics — steal the observability ideas, NOT the orchestrator replacement.
- Amanuel-Tesfaye-R/opencode-usage-tracking: per-agent/model/project analytics pages, query-only DB access.
Our differentiator: the managed queue layer — cards, STOP, parked decisions, stuck alerts, verified-done evidence. That is the open-source angle.

## Architecture
- **Collector (local, Node.js only, built here, not in AI Studio):** reads, read-only:
  - bridge queue file (queue.json / queue-outbox), per-card reports, STOP file
  - status.json from the local OpenCode serve probe (info/sessions/active)
  - opencode.db via SQLite query-only (sessions, tokens, cost) when available
  - Emits one normalized JSON snapshot + SSE stream. Binds 127.0.0.1 / Tailscale only. Never 0.0.0.0 unprotected. No secrets leave the host; server password stays local.
- **UI (AI Studio):** consumes the snapshot/SSE contract in data-contract.md. Ships with mock data so the UI is fully demoable without a collector (open-source screenshots/demo mode).
- **Control actions (v2, not v1):** park/resume card, set/clear STOP, insert approved card — each behind explicit confirmation, audit-logged. v1 is read-only.

## Data contract
See data-contract.md + mock-data.json in this folder. UI must render every state in the mock: running, waiting, parked, done-verified, done-unverified, stuck, STOP, offline/stale, empty queue.

## Design standard (Meir, mandatory)
- iOS 26 liquid glass, indigo, light + dark themes from tokens; glass on surfaces/navigation only, dashboard stays fast and plain.
- Design-system spec: one 4px spacing scale (4/8/12/16/20/24/32/40/48/64/80/96), 12-col grid desktop / 4 mobile, gutter 24/16, dashboard max width 1440, sidebar 240/64, top bar 56, touch targets ≥44px.
- Type: Heebo/Assistant Hebrew UI, Inter Latin fallback; scale 12/16, 14/20, 16/24, 18/28, 20/28, 24/32, 32/40; weights 400/500/700; tabular numbers in tables.
- Radius 8 inputs/small cards, 12 cards, 16 modals, pill only pills/avatars. Buttons 40 default / 48 primary / 32 compact. One primary per screen.
- Every interactive element: default/hover/focus-visible/active/disabled/loading. Contrast ≥4.5:1 body, ≥3:1 large/icons, checked.
- RTL-first Hebrew with logical properties, English toggle mirrors correctly; directional icons flip in RTL, clock/check/search do not.
- Motion 150/250/400ms ease-out, prefers-reduced-motion respected. No decorative animation.
- Toasts error/success with copy button; error stays until dismissed.
- Screen is not done until checked against this spec and inconsistencies reported.

## Project standard (Meir, mandatory)
Production-ready all layers; version bump on each change; error logs by version; /health route; fonts + color-palette management; app icon + favicon; noindex; Docker files; product docs; install + API usage docs; automatic flow with minimum configuration; follow this PRD exactly.
Open-source files: LICENSE (MIT), README (EN + HE section, screenshots, demo mode, install, architecture, privacy: local-only, read-only), CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, CHANGELOG, .github issue/PR templates.

## Security & privacy
Local-first, no telemetry, no cloud, no accounts in v1. Read-only DB (query_only). Collector binds localhost/Tailscale only with auth token. Card/report text may contain private project data — demo/mock data must be fictional; screenshots use mock mode. Never display API keys, passwords, or env values; redact known secret patterns in timelines.

## Success criteria v1
Meir opens one page and answers in 5 seconds: What runs now? What waits? What is stuck? What finished and was it verified? How many tokens did today burn?
E2E like a real user: mock mode + live collector mode, Hebrew RTL + English, mobile + desktop, light + dark, stale/offline states, every alert state. Every fix covered by a test that would catch it returning.

## Cards sequence (one feature, one session/card, feature branch, never main; merge/deploy Meir's)
1. Shell + design tokens + he/en + light/dark + mock data rendering Overview.
2. Queue board + card drawer + alerts (all mock states).
3. Sessions/subagents tree + waterfall.
4. Tokens/cost analytics + budgets.
5. Reports/verification view + settings + health/version.
6. Collector contract wiring (local, here) + live E2E.
7. Open-source pack: README, license, Docker, docs, screenshots from mock mode. Publish only on Meir's explicit approval.

## Stop conditions (§18 style, every card)
Stop and report if: contract field missing (do not invent data), a state cannot be rendered from mock, design spec conflict, token/time budget exceeded, or a control action would be needed in v1. Report counts done/total, never claim done from a report alone.

## Completeness rule (Meir, 30.12.2026)
Comprehensive real production product, everything included. The full inventory is production-completeness-checklist.md in this folder (product surface, collector/integrations, engineering layers, open-source/docs, quality gates). Building is staged in 5 stages; scope is never silently dropped, and every status reports checklist counts done/total. "Ready" requires the E-gates, including Meir seeing it live himself.

## Design direction
Stunning Liquid Glass like water — full direction in design-direction-liquid-glass.md (aurora field, floating glass chrome, rim refraction, spring motion, performance tiers, light default). Acceptance includes Meir seeing Overview light+dark RTL and approving the water feel.

## Language, colors, fonts (Meir, 30.12.2026)
Full English support (complete i18n, LTR mirror, every string incl. alerts/toasts/empty states, date/number localization) alongside Hebrew RTL default. Color management in Settings: palette presets (indigo default + alternatives), custom accent/aurora colors with live Liquid Glass preview, contrast check with warning below 4.5:1, light/dark palettes separately, reset to default, export/import palette JSON. Font management in Settings: UI font choices for Hebrew (Heebo/Assistant/Rubik) and Latin (Inter + alternatives), heading font, font size scale, number font tabular toggle, live preview, reset. Settings persist locally, apply instantly without reload, included in stage 6.
