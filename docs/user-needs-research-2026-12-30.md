# User Needs Research — Agent Dashboards
30.12.2026. Sources: session-observer, claudestat, Claude Control, opencode-monitor, opencode dashboard plugins, OpenCode GitHub issues, observability guides. Ideas only; no code copied.

## What people clearly need (ranked by repetition across tools/issues)
1. **What needs me now** — waiting-for-you / permission prompt / question / error, surfaced immediately with age, desktop/Discord notification. Background subagent permission prompts currently never surface in OpenCode (issue 74254) — a real open pain.
2. **Is it working, waiting, stuck, finished, failed** — one glance status per session/subagent, elapsed, last activity, overnight report.
3. **Cost and quota before it runs out** — cost per prompt/session/project/model reconciled to provider totals, 5-hour and weekly quota gauges, burn rate, alerts at 70/85/95%, optional kill switch.
4. **Context window** — fill %, compaction point, what fills it (system, tools, files, history).
5. **Loop/runaway detection** — same call repeated, same error repeated, token/cost spike vs baseline, hard limits.
6. **Subagent visibility** — tree, status, duration, tokens/context, model+variant, click to open session (issue 12463).
7. **Changes** — commits, uncommitted files as diffs, PR status and checks per session.
8. **History & replay** — past sessions, efficiency, state-change timeline, compare up to 3 sessions.
9. **Config health** — broken hooks, invalid settings.json, duplicate skills, leaked keys in config, MCP server health, model server loaded model.
10. **Ask the agent about itself** — MCP server so Claude/OpenCode can answer usage questions in-terminal; optional AI session summary/analyze (off by default, privacy labeled).
11. **Multi-tool one deck** — Claude Code + Codex + OpenCode + pi together, filters per tool, remote machine support.
12. **Local/private** — no telemetry, data on disk, redaction; repeated in every tool's pitch.

## What we already have that others lack
Managed card queue (waiting/running/parked/done), STOP state, queue-empty alert, claimed-vs-verified audit with mismatch queue and evidence checklist, Hebrew RTL + English, color/font management, Liquid Glass living animations, Shabbat/quiet-hours pause.

## Gaps to add (staged, tested)
- v1.1: what-needs-me inbox with permission/question/error + notifications (desktop/webhook/Discord); quota gauges 5h/weekly + burn forecast; loop detection alerts; context composition breakdown; changes view (diff/commits/PR checks).
- v1.2: history/replay + compare sessions; config health checks (hooks/settings/skills/MCP/model server); overnight report.
- v2: MCP ask-your-usage server; optional AI analyze/summary off-by-default; control plane (resume/stop/kill switch) with confirmation+audit; remote hosts.
Each item enters the production checklist with counts; nothing silently dropped.

## Messaging integrations (Meir, 30.12.2026: "או חיבור גם נגיד לסלאק להודעות")
Notification channels as first-class integrations, one event system, many destinations:
- Slack (incoming webhook first, bot app later for buttons/threads), Discord webhook, Telegram bot, email, desktop notification, generic webhook (JSON), WhatsApp via user's own channel/bot where compliant.
- Events: needs-me (permission/question), stuck/silent, queue empty, STOP deadlock, card verified, mismatch detected, quota 70/85/95%, budget exceeded, overnight digest, host offline/recovered.
- Routing: per project/agent/event severity to channel; instant vs digest; quiet hours + Shabbat/holiday pause respected; dedupe + cooldown so no spam; test-message button per channel.
- Message format: one line status + card/session + age + deep link to deck; rich Slack blocks with buttons (Open deck, Snooze, Mark seen); approve/deny actions only in v2 control plane with confirmation + audit, never from a bare webhook.
- Security: tokens/webhook URLs in OS keychain/secure store, masked in UI, never logged/exported; redaction before send; opt-in per channel, off by default.
- Tests: event routing, dedupe/cooldown, quiet-hours suppression, template he/en, redaction, failure retry with backoff, test message.
Staged: v1.1 Slack/Discord/Telegram/webhook notifications; v2 interactive buttons/actions.

## Metrics & graphs (Meir, 30.12.2026)
Analytics screen + Overview widgets, all derived from one snapshot/history source, numbers reconcile and are tested:
- Throughput: cards/day, verified/day, cycle time, queue wait time, running time, parked age; funnel waiting→running→verified.
- Reliability: success rate, mismatch rate, stuck count, loop detections, tool error rate by tool, tasks stopped by limits, median/p95 duration.
- Cost: spend/day-week-month, cost per verified card, per project/agent/model/tool, cache hit trend, quota burn-down forecast, most expensive cards, anomaly spike vs 7-day baseline.
- Context: fill distribution, compactions/day, context per card type, thrash detection.
- Quality: verification rate trend, evidence completeness, PR merge rate + change-before-merge (when GitHub connected), test pass trend.
- Agents: utilization, idle vs busy, subagent spawn depth, parallel factor, model mix and routing savings estimate.
- Graphs: liquid area/line for tokens+cost, stacked bars per model/project, heatmap activity by hour/day (Sun-Thu rhythm visible, Shabbat quiet), sankey agent→tool→outcome, waterfall session, sparkline in every KPI card, compare periods (this week vs last), export CSV/JSON/PNG, date range picker, he/en + RTL chart mirroring, tabular numbers, accessible data table under every chart.
- Alerts on metric thresholds with baseline anomaly detection; daily/weekly digest graph image to Slack/email.
Tests: aggregation correctness vs fixtures, period boundaries/timezone (Asia/Jerusalem default, configurable), chart data = table data = export data, empty/insufficient data states.
