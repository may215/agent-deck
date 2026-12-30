# Agent Deck — Production Completeness Checklist (הכול מהכול)
Rule (Meir, 30.12.2026): the system is comprehensive, a real production product, everything included. The full list lives here from day one; building is staged card by card, counts done/total reported, nothing silently dropped. A stage is not "done" while its boxes are unchecked.

## A. Product surface
- [ ] Overview live deck (health, now-running, counts, alerts)
- [ ] Queue board: waiting/running/parked/done/failed, drag order view, filters by project/agent/status, search
- [ ] Card detail: full text, stop condition, budgets, timeline, diff/files, tests, report, verification evidence, copy/export
- [ ] Sessions + subagent tree, waterfall, context %, last tool, errors
- [ ] Agents page: roster, model+variant, role, per-agent tokens/cost/success rate
- [ ] Models/providers page: usage, cost, rate-limit windows, fallback events
- [ ] Tokens & cost analytics: card/session/agent/model/project/day, cache, reasoning, budgets, forecasts, CSV/JSON export
- [ ] Reports & verification center: claimed vs verified, mismatch queue, evidence links
- [ ] History: every card/session searchable, replay timeline, retention settings
- [ ] Alerts center: rules, thresholds, quiet hours, Shabbat/holiday pause, acknowledgements
- [ ] Notifications: in-app, desktop, webhook; email/WhatsApp only as opt-in adapters, never default
- [ ] Multi-project + multi-host (Mac, server, Windows) with host switcher
- [ ] Command palette, keyboard shortcuts, saved views
- [ ] Onboarding wizard: detect OpenCode, detect queue, first snapshot in under 2 minutes, demo mode
- [ ] Empty/loading/error/stale/offline states for every screen
- [ ] Hebrew RTL + English, full i18n files, date/number localization
- [ ] Light/dark/system theme, palette + font management, density setting
- [ ] Accessibility WCAG AA: keyboard path, focus visible, aria labels he/en, contrast checked, reduced motion
- [ ] Responsive: phone, tablet, desktop; PWA installable, offline shell with stale labeling

## B. Collector & integrations (local, Node.js only)
- [ ] Collector daemon: queue files, reports, STOP, status probe, opencode.db query-only
- [ ] Snapshot API + SSE live stream, versioned contract, schema validation
- [ ] Adapters: Luna–OpenCode bridge (first), generic queue.json, OpenCode plugin events, plain opencode.db-only mode
- [ ] Auto-discovery: OpenCode install, DB path, projects allowlist, version detection 1.x/2.x
- [ ] Stuck detection engine: silent card, empty queue, STOP deadlock, budget burn, repeated failure, unverified done
- [ ] Verification engine hooks: git status/diff, test counts, live version/health checks, evidence capture
- [ ] History store (SQLite) with migrations, backup/restore, export, retention/pruning
- [ ] Control plane v2: park/resume, STOP set/clear, insert approved card, interrupt — confirmation + audit log, role-gated
- [ ] Auth: local token, optional password, session expiry; Tailscale/LAN exposure guide; never public by default
- [ ] Secret redaction in all text surfaces; allowlist of projects; read-only default proven by tests

## C. Engineering / production layers
- [ ] TypeScript strict, lint, format, pre-commit hooks
- [ ] Unit + integration + E2E tests; every fix has a regression test; coverage reported
- [ ] CI: test, lint, build, Docker build, dependency audit, license check
- [ ] Version bump every change, CHANGELOG, release notes, semantic versioning
- [ ] /health + /version routes, structured logs, error logs by version, log rotation
- [ ] Error handling: toasts with copy, error boundary, collector-down recovery, retry with backoff
- [ ] Performance budget: first paint, snapshot size, SSE reconnect, large-history pagination/virtualization
- [ ] Security: headers, CSP, noindex, dependency pinning, SECURITY.md, threat model doc
- [ ] Docker: Dockerfile, compose, healthcheck, volumes, non-root user
- [ ] Installers: npx/bunx one-liner, macOS launchd, Linux systemd, Windows service guide
- [ ] Config: env + config file + UI settings, validated, documented, minimum-config defaults
- [ ] Backup/restore + upgrade/migration path tested
- [ ] Observability of itself: collector metrics, sample age, dropped-event counter

## D. Open-source & product docs
- [ ] README EN + HE: what/why, screenshots (mock mode), demo, install, architecture, privacy, FAQ
- [ ] LICENSE MIT, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, issue/PR templates, labels
- [ ] Docs: install, API contract, adapters, writing a queue adapter, deployment, troubleshooting
- [ ] Product docs: PRD, roadmap, decision log, comparison vs existing tools (honest, sourced)
- [ ] Landing page (later, only if published): capabilities from catalog, advantage, SEO, accessibility, analytics choice
- [ ] Demo mode with fictional data; screenshot script; no private data ever in repo
- [ ] Release process: tag, GitHub release, changelog, upgrade notes. Publish only on Meir's explicit approval

## E. Quality gates before any "ready" claim
- [ ] E2E like a real user: mock + live collector, he/en, RTL/LTR, mobile/desktop, light/dark
- [ ] All alert states triggered on purpose and seen in UI
- [ ] Stale/offline/STOP/empty-queue states verified, not assumed
- [ ] Design-system spec check per screen, inconsistencies listed and fixed
- [ ] Counts done/total from this checklist reported with every status
- [ ] Meir sees it live himself before it is called done

## Staging (full list, staged build — speed without dropping scope)
Stage 1: A-overview/queue/card/sessions/tokens/reports/settings on mock + B-contract.
Stage 2: B-collector live on Meir's Mac + stuck/verification engines + history.
Stage 3: C-hardening (CI, Docker, installers, auth, performance) + A-alerts/notifications/multi-host.
Stage 4: D-open-source pack + E-gates + publish decision.
Stage 5: B-control plane v2 + adapters for other queues/agents.
