# Agent Deck for OpenCode

![Version](https://img.shields.io/badge/version-2.1.0-4f46e5)
![License: MIT](https://img.shields.io/badge/license-MIT-10b981)
![Read-Only Default](https://img.shields.io/badge/default-read--only%20v1-0ea5e9)
![Bilingual](https://img.shields.io/badge/i18n-EN%20LTR%20%2B%20HE%20RTL-6366f1)
![PWA Ready](https://img.shields.io/badge/PWA-installable-8b5cf6)

A live, read-only iOS 26 Liquid Glass control deck for monitoring OpenCode AI-agent queues, subagent trees, token budgets, costs, stuck alerts, and verified-done evidence.

---

## English Overview

### Current Release: Delta Plan Complete (`v2.1.0`, Deltas 1–10)
- **Delta 1 — Quotas & Kill Switch**: Per-provider/model 5-hour & weekly quota gauges (`providerQuotas[]`), burn-down & time-to-empty forecast, once-per-crossing `70/85/95%` alerts, manual quota limit overrides in Settings, and an honest disabled Read-Only `v1` STOP kill switch until `v2` is armed.
- **Delta 2 — Per-Session Context Composition**: Stacked `history / files / tools / system` context bar inside `SessionDetailDrawer` (parts strictly sum to `used`), `>=80%` amber alerts, compaction countdown prediction, and Top Context Files.
- **Delta 3 — Per-Card Read-Only Changes & PR**: Branch, PR link, file/addition/deletion stats, commits, and CI checks inside `CardDetailDrawer` with `readOnlyVerified: true` and automatic secret path redaction (`.env*`, `*.key`, `id_rsa`).
- **Delta 4 — History Timeline, Overnight Report & Retention**: Stored snapshot timeline scrubber (`snapshotHistory[]`), Overnight Report summary, 3-session compare baseline deltas, configurable `historyRetentionDays` purge, and History JSON export.
- **Delta 5 — Safe Config Health Probes**: Crash-safe `health.checks[]` (`Hooks`, `Settings`, `Skills`, `MCP`, `Model Server`) with `lastCheckedAt`, stale check age detection, and actionable fix hints.
- **Delta 6 & 7 — Universal Adapters & Remote Hosts**: Fictional contract-validated fixtures/normalizers for **Claude Code**, **Codex**, and generic **`queue.json`** (`src/lib/adapterFixtures.ts`), plus token-verified two-host merging (`Localhost`, `Tailscale`, `Signed Push`) and stale-host alerts.
- **Delta 8 — Messaging Routing Engine & Matrix**: Live Event Routing Matrix in Settings for Slack, Discord, Telegram, Email, and Webhook with dedupe/cooldown, overnight quiet-hours wrap, Shabbat pause parity, and zero secret leakage in payloads or logs.
- **Delta 9 — Guarded `v2` Control Plane + 15s Undo + MCP**: Strictly **Read-Only `v1`** by default; arming `v2` requires modal confirmation + non-empty audit reason, logs immutable audit entries, supports a **15-second Undo Window** on reversible actions, and includes the read-only **MCP "Ask the Deck"** inspector (`aiAnalyze` strictly `OFF` by default).
- **Delta 10 — Polish & Open-Source Growth**: Global keyboard **`⌘K` / `Ctrl+K` Command Palette**, 30-day **Cost Forecast & Anomaly Alerts**, Adapter SDK docs ([docs/ADAPTER_SDK.md](docs/ADAPTER_SDK.md)), and Launch Pack ([docs/LAUNCH_PACK.md](docs/LAUNCH_PACK.md)).
- **Bilingual Liquid Glass & PWA**: English LTR default with instant Hebrew RTL toggle, Light & Dark Liquid Glass palettes with WCAG `4.5:1` contrast checker, installable standalone PWA icons (`vite-plugin-pwa`), `Simulate live (Demo)` toggle, and single-source-of-truth token/queue reconciliation (`2,209,116` tokens / `$2.18`, `7/12` queue).

### Quick Start (Node.js 22+)
```bash
npm install
npm run dev
```
Open `http://localhost:3000`. Health check endpoint: `GET /health`.

See [docs/ADAPTER_SDK.md](docs/ADAPTER_SDK.md), [docs/LAUNCH_PACK.md](docs/LAUNCH_PACK.md), [docs/ROADMAP.md](docs/ROADMAP.md), [docs/ADAPTERS.md](docs/ADAPTERS.md), [docs/INSTALL.md](docs/INSTALL.md), and [docs/API.md](docs/API.md) for architecture, adapter SDK, launch pack, production & Docker setup.

---

## סקירה בעברית (RTL)

**Agent Deck ל-OpenCode** הוא לוח בקרה חי בסגנון iOS 26 Liquid Glass לניטור תור המשימות של סוכנים מרובים (`OpenCode`, `Claude Code`, `Codex`, `queue.json`) ומארחים מרוחקים (`Localhost`, `Tailscale`, `Signed Push`), עצי סשנים ותת־סוכנים, תקציבי טוקנים ועלויות, התראות תקיעה וראיות אימות ביצוע — עם מצב **קריאה בלבד v1 כברירת מחדל** ומישור בקרה **v2 מאושר ומבוקר**.

### מה כלול בגרסת `v2.1.0` (השלמת דלתאות 1–10)
- **מכסות, הרכב הקשר ושינויי Git (דלתאות 1–3)**: מדי מכסה ל־5 שעות ולשבוע לכל ספק/מודל עם התרעות `70/85/95%` ועקיפה ידנית בהגדרות; פירוט הרכב הקשר בסשן (`היסטוריה/קבצים/כלים/מערכת`) וחיזוי דחיסה; סיכום שינויי Git/CI/PR בקריאה בלבד עם הסתרת נתיבי סודות.
- **היסטוריה, דוח לילה ובריאות תצורה (דלתאות 4–5)**: דוח לילה מסכם, ציר זמן של תמונות מצב שמורות, הגדרת ימי שמירה וייצוא JSON, פערי השוואה בין עד 3 סשנים, ובדיקות בריאות תצורה חסינות קריסה עם זמן בדיקה אחרון.
- **מתאמים אוניברסליים, מארחים מרוחקים וניתוב הודעות (דלתאות 6–8)**: מתאמי `Claude Code`, `Codex` ו־`queue.json`, מיזוג שני מארחים מאומת אסימון ו־Tailscale, ומטריצת ניתוב הודעות חיה עם מניעת כפילויות, שעות שקט חוצות חצות וללא דליפת סודות.
- **בקרה מאושרת `v2` + חלון ביטול + לוח פקודות `⌘K` (דלתאות 9–10)**: קריאה בלבד כברירת מחדל, חלון ביטול של 15 שניות לפעולות הפיכות ביומן הביקורת, מפקח MCP (`AI` כבוי כברירת מחדל), לוח פקודות מקלדת `⌘K`, תחזית עלות ואנומליות, ומסמכי SDK והשקה.

## License
[MIT](LICENSE)
