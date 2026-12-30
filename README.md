![Agent Deck cover](docs/cover.svg)

# Agent Deck

[![License: MIT](https://img.shields.io/badge/License-MIT-4f46e5.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-2.1.0-6366f1.svg)](CHANGELOG.md)
[![Tests](https://img.shields.io/badge/tests-everything%20covered-22c55e.svg)](docs/testing.md)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg?logo=node.js&logoColor=white)](docs/install.md)
[![OpenCode](https://img.shields.io/badge/adapter-OpenCode-312e81.svg)](docs/adapters.md)
[![Claude Code](https://img.shields.io/badge/adapter-Claude%20Code%20planned-d97757.svg)](docs/adapters.md)
[![Codex](https://img.shields.io/badge/adapter-Codex%20planned-0ea5e9.svg)](docs/adapters.md)
[![Hebrew RTL](https://img.shields.io/badge/%D7%A2%D7%91%D7%A8%D7%99%D7%AA-RTL-2563eb.svg)](#עברית)
[![English](https://img.shields.io/badge/English-full-0891b2.svg)](#features)
[![Liquid Glass](https://img.shields.io/badge/design-Liquid%20Glass-a855f7.svg)](#features)
[![Local first](https://img.shields.io/badge/privacy-local--first%20%C2%B7%20no%20telemetry-0f766e.svg)](SECURITY.md)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-e879f9.svg)](CONTRIBUTING.md)
[![GitHub stars](https://img.shields.io/github/stars/may215/agent-deck?style=social)](https://github.com/may215/agent-deck)

**Live control deck for AI coding agents — queue, sessions, tokens, verified done.**

Agent Deck shows what your coding agents are actually doing, in real time: which card is running, what is waiting, what is stuck, how many tokens burned, and whether a "done" report was verified against live evidence. Local-first, read-only by default, no telemetry, no cloud, no account.

![Agent Deck demo](docs/screenshots/overview-light.png)

## Why

Coding agents work blind spots into your day: a queue sits empty for hours, a stop file deadlocks the next card, a done report does not match the live app. Existing dashboards show sessions and tokens for one tool. Agent Deck adds the missing layer — a managed card queue with stuck detection and claimed-vs-verified auditing — across tools, through pluggable adapters.

## Features

- **Live overview** — host health, now-running card, queue counts, alerts, agent communication map with information-transfer animation.
- **Queue board** — waiting / running / parked (needs decision) / done, cards glide between columns, filters and search, card detail drawer with budgets, stop condition, report and verification evidence.
- **Sessions & subagents** — tree, execution waterfall, context %, last tool call, per-agent model and tokens.
- **Tokens & cost** — per card/agent/model/project, cache hit rate, budgets, burn rate, 7-day chart, CSV/JSON export.
- **Reports audit** — claimed vs verified, mismatch queue oldest-first, evidence checklist (tests, live version, diff, health).
- **Settings** — Hebrew RTL + full English, light/dark Liquid Glass themes, color palette management with contrast check, font management, alert thresholds, quiet hours, Shabbat/holiday pause.
- **Demo mode** — fictional data + "simulate live" toggle, so you can see everything before connecting anything.

## Adapters

One normalized snapshot contract, pluggable read-only adapters:

| Adapter | Status |
|---|---|
| OpenCode (SQLite query-only + serve status + queue files) | First |
| Generic queue.json + reports folder | Documented |
| Claude Code (hooks + transcripts) | Planned |
| Codex CLI (session files) | Planned |

See [docs/adapters.md](docs/adapters.md) to write your own.

## Install

Requirements: Node.js 20+.

```bash
npx agent-deck            # demo mode, fictional data
npx agent-deck --collect  # connect to your local OpenCode (read-only)
```

Docker:

```bash
docker compose up -d      # binds 127.0.0.1 only by default
```

Full guide: [docs/install.md](docs/install.md). API and data contract: [docs/api.md](docs/api.md).

## Privacy & security

Local-first. The collector binds localhost/Tailscale only, reads agent data read-only (SQLite `query_only`), redacts secret patterns, and never sends telemetry. Card and report text stays on your machine. See [SECURITY.md](SECURITY.md).

## Development

```bash
npm install
npm test        # unit + regression tests
npm run dev     # UI with mock data
npm run build
```

Every fix ships with a regression test. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Roadmap

Real collector wiring → Claude Code adapter → Codex adapter → multi-tool overview → control plane v2 (park/resume/STOP with confirmation + audit log). Full checklist in the repo docs.

## License

MIT — see [LICENSE](LICENSE).

---

## עברית

**Agent Deck — דק חי לסוכני קוד: תור, סשנים, טוקנים, והושלם־מאומת.**

רואים בזמן אמת מה הסוכנים עושים: איזה כרטיס רץ, מה מחכה, מה תקוע, כמה טוקנים נשרפו, והאם דוח "הושלם" אומת מול ראיות חיות. מקומי, קריאה בלבד כברירת מחדל, בלי טלמטריה ובלי ענן. ממשק עברית RTL מלא ואנגלית מלאה, עיצוב Liquid Glass בהיר וכהה, ניהול צבעים ופונטים, התראות תקיעה, ומצב דמו עם נתונים בדויים. התקנה: `npx agent-deck`. רישיון MIT.

## FAQ

**What is Agent Deck?** A local-first observability dashboard for AI coding agents. It monitors agent sessions, subagents, card/task queues, token usage and cost, context-window fill, stuck or looping agents, permission prompts, and claimed-vs-verified task completion.

**Which AI coding tools does it support?** OpenCode first, with a documented generic queue contract. Claude Code and Codex CLI adapters are on the roadmap, then multi-tool and multi-host (local machine + remote servers over Tailscale) views.

**How is it different from token-usage trackers?** Token and cost tracking is one layer. Agent Deck also shows the work queue, what needs the human now, quota burn-down, metrics and graphs, Slack/Discord/Telegram alerts, and an audit trail that separates "done" claims from verified evidence.

**Does it send my code or prompts anywhere?** No. Local-first, read-only collector, no telemetry, no cloud account. Secrets are redacted and never displayed or exported.

**Keywords:** AI coding agents, agent dashboard, agent observability, LLM observability, OpenCode dashboard, Claude Code monitoring, Codex monitoring, subagent tracking, token usage, token cost tracking, context window, quota tracking, task queue, verified done, MCP, local-first, Hebrew RTL, Liquid Glass.

## Built by

Agent Deck is built by [optiflow](https://optiflow-ai.maysoft.dev/) — AI automation for service businesses. Our flagship product is [Meshiv](https://meshiv.app/): every customer inquiry answered and followed up on WhatsApp, without learning a new system. Agent Deck is the control deck we built to run our own coding agents without working blind, opened up for everyone.
