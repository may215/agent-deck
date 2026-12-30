# Agent Deck for OpenCode

A live, read-only iOS 26 Liquid Glass control deck for monitoring OpenCode AI-agent queues, subagent trees, token budgets, costs, stuck alerts, and verified-done evidence.

---

## English Overview

### Current Stage: Stage 7 — Full Operational Deck (`v1.1.0`)
- **App Shell & Design Tokens**: Floating detached glass sidebar (`240px` / `64px`) and top bar (`56px`), 12-col desktop / 4-col mobile grid, strict `4px` spacing scale, `Heebo` / `Assistant` / `Rubik` + `Inter` / `Plus Jakarta Sans` / `IBM Plex Sans` + `JetBrains Mono` (`tabular-nums`), single distinct `Simulate live (Demo)` control in the top bar.
- **Hebrew RTL Default + English Toggle**: Full logical CSS layout mirroring (`dir="rtl"` / `dir="ltr"`), horizontal RTL SVG chart mirroring, `he-IL` / `en-US` formatting, persisted locally with instant zero-reload switching (including post-reset localized toast in the restored language).
- **Light & Dark Liquid Glass**: Indigo-to-white default canvas with activity-reactive ambient aurora glows (`idle`/`busy`/`high`/`stale`) behind frosted panels; deep indigo glass in dark mode; `prefers-reduced-motion`, `prefers-reduced-transparency`, tab visibility pause, and adaptive hardware quality supported.
- **Overview Screen**: Host health strip (`hostReachable`, OpenCode `2.6.7`, `STOP` flag), persistent `done/total` counter (`7/12`), breathing `Now Running` card (`Widget position choice`) with neural shimmer & token stream pulses, `AgentCommMap`, active alerts, parked/waiting/verified-done/unverified-done cards, main session + 2 subagents, reconciled today & 7-day totals, and stale data banner (`נתונים לא עדכניים / Stale data`).
- **Needs-Me Inbox (`NeedsMeInboxScreen`)**: Read-only triage inbox aggregating `permission`, `question`, `error`, `stuck`, `queue-empty`, `stop-file`, `mismatch`, and `quota` (`70/85/95%`) items with severity, age, card/session jump links, browser-local Snooze & Mark Seen persisted in `localStorage`, live open badge count in navigation, clear empty state, demo preview toggles (`STOP` / `queue-empty`), and an honest Desktop Notification permission tester.
- **Queue Board & Card Detail Drawer**: Four frosted-glass tray columns (`Waiting`, `Running`, `Parked`, `Done today`) with single-source-of-truth reconciled column counts, spring FLIP card transitions between columns during demo simulation, project/agent/status filters + search, per-column empty states, and a focus-trapped thick-glass detail drawer with full token breakdown, budgets, stop condition, claimed vs. verified evidence highlight, and copy buttons.
- **Sessions & Execution Waterfall**: `AgentCommMap`, nested main + subagent tree with connecting liquid threads and neural shimmer on busy nodes, `busy`/`idle`/`error` status capsules, `>80%` context warning bars, `time × agent` waterfall timeline, and focus-trapped `SessionDetailDrawer` with parent/child navigation and recent tool calls.
- **History Replay, Changes & Config Health (`HistoryOpsScreen`)**: Interactive step-by-step session replay scrubber + play/pause, side-by-side comparison table for up to 3 sessions, read-only Changes summary (branch, PR, diffs, commits, CI checks), and Config Health audit (`Hooks`, `Settings`, `Skills`, `MCP`, `Model Server`).
- **Tokens & Cost**: Reconciled today totals (`2,209,116` tokens / `$2.18`) & 5-bucket composition bar, cache hit rate, cost per completed card (`$2.18 / 7 = $0.31`), interactive 7-day indigo-to-cyan liquid chart with hover/tap tooltips, sortable breakdown tables (`Per Card` / `Per Agent` / `Per Model` / `Per Project`), token-saving view (fixed-context size per session, burn rate, over-budget watchlist), filters, and CSV/JSON export.
- **Metrics & Graphs (`MetricsGraphsScreen`)**: Reconciled throughput, verified/day, avg & median cycle/wait time, success/mismatch/stuck rates, cost per verified card (`$0.44`), quota burn-down forecast, context peak & compactions, 5-hour/weekly quota gauges (`70/85/95%`), loop detection alert card, context composition bar, 7d vs. previous 7d period compare, SVG Liquid Area, Stacked Bars, Activity Heatmap, Sankey (`Agent → Tool → Outcome`), sparklines, RTL chart mirroring, expandable accessible `<table>` views under each chart, and CSV/JSON/PNG export.
- **Reports — Claimed vs Verified Audit Center**: Disjoint summary strip with verification rate liquid ring (`5 + 0 + 2 + 1 = 8`, plus `4` in-progress), oldest-first Mismatch Queue (missing & contradicting evidence), filterable audit ledger with live verification pulse, and focus-trapped `ReportDetailDrawer` featuring side-by-side Claimed vs Verified, 4-part Evidence Checklist, timeline, copy buttons, Card/Session drawer links, and disabled `v2` placeholders.
- **Settings, Collector Readiness & Messaging Integrations**: Persisted palette presets + custom light/dark color pickers with live glass preview & WCAG `4.5:1` contrast checker, Hebrew/Latin/Heading font & scale customization, alert/quiet-hours/Shabbat thresholds, dedicated Messaging Integration cards (Slack, Discord, Telegram, Email, Generic Webhook) with masked session-only credentials (never persisted or exported), delivery mode/dedupe/cooldown controls & honest Demo test dispatch, local collector readiness panel, `/health` & versioned error logs, full settings JSON import/export/reset, and PWA install prompt.
- **PWA & Live Demo Simulation**: Installable standalone Web App Manifest + PNG icons (`vite-plugin-pwa`), offline banner, and clearly labeled `Simulate live (Demo)` toggle (`src/data/liveSimulation.ts`) without faking backend calls.
- **Clean Data Layer**: All UI reads strictly from `getSnapshot()`, currently backed by fictional demo data (`src/data/mockSnapshot.ts`) ready for local OpenCode collector HTTP/SSE replacement.

### Quick Start (Node.js 22+)
```bash
npm install
npm run dev
```
Open `http://localhost:3000`. Health check endpoint: `GET /health`.

See [docs/INSTALL.md](docs/INSTALL.md) and [docs/API.md](docs/API.md) for production & Docker setup.

---

## סקירה בעברית (RTL)

**Agent Deck ל-OpenCode** הוא לוח בקרה חי לקריאה בלבד (`Read-only v1`) בסגנון iOS 26 Liquid Glass לניטור תור המשימות של סוכני OpenCode, עצי סשנים ותת־סוכנים, תקציבי טוקנים ועלויות, התראות תקיעה, אינטגרציות הודעות וראיות אימות ביצוע.

### מה כלול בגרסת Stage 7 (`v1.1.0` · שלבים 7/7)
- **מעטפת אפליקציה, אסימוני עיצוב ו־PWA**: סרגל צד וסרגל עליון צפים עם מתג הדגמה יחיד וייחודי בסרגל העליון, תמיכה מלאה ב־RTL עברית (ברירת מחדל) ו־English LTR עם שיקוף גרפים, מצבי בהיר/כהה והתקנת PWA מלאה.
- **תיבת ממתין לי (Needs-Me Inbox)**: ריכוז התראות `permission`, `question`, `error`, `stuck`, `queue-empty`, `STOP`, `mismatch` ומכסות `70/85/95%` עם סינון, נודניק/סימון כנקרא מקומיים ב־`localStorage`, מונה תג חי בניווט, מתגי תצוגת דמו ובדיקת הרשאת התראות דפדפן כנה.
- **לוח תור משימות, סשנים, היסטוריה ושינויים**: ניגון צעד־אחר־צעד של סשנים והשוואה של עד 3 סשנים זה לצד זה, סיכום שינויי Git/CI, ובדיקת תקינות הגדרות (`Hooks`, `Settings`, `Skills`, `MCP`, `Model Server`).
- **טוקנים, מדדים וגרפים (Tokens & Cost + Metrics & Graphs)**: סנכרון 1:1 ממקור יחיד (`2,209,116` טוקנים / `$2.18` / `$0.31` לכרטיס שהושלם / `$0.44` לכרטיס מאומת), מדדי מכסות 5 שעות ושבועית, זיהוי לולאות כלים, פילוח חלון הקשר, גרף שטח נוזלי, מפת חום, דיאגרמת Sankey, טבלאות נגישות וייצוא CSV/JSON/PNG.
- **דוחות וביקורת (Reports)** + **הגדרות ואינטגרציות הודעות**: פלטות צבע עם בודק ניגודיות `4.5:1`, גופנים, אינטגרציות Slack / Discord / Telegram / Email / Webhook עם מזהים ממוסכים שאינם נשמרים או מיוצאים, מוכנות למאסף מקומי, יומן שגיאות וייבוא/ייצוא JSON.

## License
[MIT](LICENSE)
