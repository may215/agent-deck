![Agent Deck cover](docs/cover.svg)

# Agent Deck

[![License: MIT](https://img.shields.io/badge/License-MIT-4f46e5.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-3.2.0-6366f1.svg)](CHANGELOG.md)
[![Agent Software Factory](https://img.shields.io/badge/Agent%20Software%20Factory-distributed%20%C2%B7%20verified-4f46e5.svg)](docs/SOFTWARE-FACTORY.md)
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

**Agent Deck is an Agent Software Factory — the live control deck for AI coding agents and the operating layer of a distributed company that ships software continuously.** Queue, lanes and hosts, observability, error handling, verification, a decision inbox and a company brain — all real, tested code, not slogans.

Agent Deck shows what your coding agents are actually doing, in real time: which card is running, what is waiting, what is stuck, how many tokens burned, and whether a "done" report was verified against live evidence. Beyond observability, the software factory layer distributes work across hosts and lanes, enforces verification receipts before `done`, handles failures with retry/park, collects human decisions in one inbox and remembers lessons in a searchable company brain. Local-first, read-only by default, no telemetry, no cloud, no account.

## Screenshots

All screenshots and the queue-flow animation are captured from Agent Deck's built-in Demo mode with fictional data only (English UI, light Liquid Glass theme). Every project, card, session, token count and cost is demo data (`demo-crm`, `demo-billing`); no real queue, session, token, or personal data is shown.

### Overview
Host health, the running card, queue totals, active alerts and the agent communication map with information-transfer animation.

![Overview screen in English, light theme, fictional demo data](docs/screenshots/overview-light.png)

### Queue board
Waiting, running, parked (needs decision), done and failed columns with lane colors, claim monitor, budgets, stop conditions, search and filters.

![Queue board in English, light theme, fictional demo data](docs/screenshots/queue-light.png)

### Queue flow animation
Animated queue flow recorded from the built-in deterministic demo cycle: a running card finishes verified and moves to Done while the next waiting card starts running, then another card moves to Parked and the cycle repeats. Cards visibly glide between columns as counts and totals update.

![Queue flow animation in English, demo cards moving from Waiting to Running to Done and Parked](docs/screenshots/queue-flow.gif)

Video and captions (same clip, demo-only): [`docs/screenshots/queue-flow.mp4`](docs/screenshots/queue-flow.mp4) · [`docs/screenshots/queue-flow.srt`](docs/screenshots/queue-flow.srt).

### Queue card details
Read-only card drawer with project, agent and model, claim and history panel, last activity, stop condition, time/token budgets and token breakdown.

![Queue card detail drawer in English, light theme, fictional demo data](docs/screenshots/queue-detail-light.png)

### Sessions & subagents
Session tree, agent communication map, execution waterfall and per-agent model, token and cost breakdown.

![Sessions and agents in English, light theme, fictional demo data](docs/screenshots/sessions-light.png)

### Session context composition
Session detail drawer with context warning above 80%, context composition by history/files/tools/system, top context files and compaction forecast.

![Session context composition drawer in English, light theme, fictional demo data](docs/screenshots/sessions-detail-light.png)

### Needs-me inbox
Open permission prompts, questions, errors, stuck cards and quota burn-down warnings collected in one inbox, oldest first.

![Needs-me inbox in English, light theme, fictional demo data](docs/screenshots/needs-me-light.png)

### Replay & Ops
Overnight report, snapshot store, stored snapshot timeline scrubber, session comparison and interactive trace replay timeline.

![Replay and Ops screen in English, light theme, fictional demo data](docs/screenshots/history-light.png)

### Tokens & cost
Token totals by card, agent, model and project, cache hit rate, budgets, burn rate, 7-day trend and CSV/JSON export.

![Tokens and cost in English, light theme, fictional demo data](docs/screenshots/tokens-light.png)

### Reports & verification
Claimed vs verified completion, mismatch queue oldest-first, verification rate and the evidence audit ledger.

![Reports and verification in English, light theme, fictional demo data](docs/screenshots/reports-light.png)

### Metrics & graphs
Throughput, cycle time, success rate, token trends, period comparison and activity heatmap with table/export fallbacks.

![Metrics and graphs in English, light theme, fictional demo data](docs/screenshots/metrics-light.png)

### Control & MCP
v2 control gate, queue cards with permission/stop actions and the read-only MCP server panel with deterministic queries.

![Control and MCP screen in English, light theme, fictional demo data](docs/screenshots/control-light.png)

### Control confirmation modal
Every armed v2 control action requires an explicit audit reason in a confirmation modal before it is applied to demo state and appended to the audit log.

![Control confirmation modal in English, light theme, fictional demo data](docs/screenshots/control-confirm-light.png)

### Settings
Language, light/dark palettes, fonts, alerts, quotas, messaging routes and collector health.

![Settings in English, light theme, fictional demo data](docs/screenshots/settings-light.png)

## Why

Coding agents work blind spots into your day: a queue sits empty for hours, a stop file deadlocks the next card, a done report does not match the live app. Existing dashboards show sessions and tokens for one tool. Agent Deck adds the missing layer — a managed card queue with stuck detection and claimed-vs-verified auditing — across tools, through pluggable adapters.

## Features

### See the work
- **Live overview** — host health, now-running card, queue counts, alerts, stale-data honesty banner, agent communication map with information-transfer animation.
- **Immediate progress events (no sampling lag)** — the bridge appends an event the moment a card starts, finishes, fails, gets stuck, the queue empties, STOP is set or the bridge disconnects, plus a fresh heartbeat. The collector pushes new events over SSE (`event: progress` with ids, followed by a refreshed snapshot) and a stream heartbeat; the deck updates live, shows the localized Progress Events log with heartbeat alive/age, and falls back to polling only if the stream drops. Reconnect uses `Last-Event-ID`/`since` so missed events replay without duplicates, and `/api/events?since=<seq>` serves the event log for replay.
- **Queue board** — waiting / running / parked (needs decision) / done, cards glide between columns, filters and search, card detail drawer with budgets, stop condition, report and verification evidence. Two-lane queues (main + side) with per-lane and global STOP state.
- **Exclusive card claim & history (Delta 23)** — one agent holds a card at a time via an atomic lease in the bridge (`card-claims.json`), with holder (agent/lane/pid/session), lease renewal and an expiry watcher; a second claimant is denied and shown as a listener. Every claim, denial, release, expiry and card lifecycle event is appended with timestamps to `card-history.jsonl`. The collector reads both artifacts safely (fixed basenames, 2 MiB cap, symlink-safe, redacted, token hashes never exposed) and the deck shows a Claim Monitor strip, holder/lease/listener badges on queue cards, and a full timestamped Card Claim & History panel in the card drawer (HE/EN, accessible).
- **Worker isolation & verification receipts (v2.9.0)** — opt-in git worktree per running card with safe creation/cleanup (dirty worktrees are never overwritten) and read-only merge-conflict checks before manual merge; automatic test/lint/build verification receipts parsed from real tool output and exit codes so verified-done never trusts agent prose; advisory file-overlap warnings between parallel lanes/worktrees on the same repo; warn-only watchdog thresholds (stall, repeated identical failures, high turns) configurable and never aborting; and a compact per-card summary (git commits/uncommitted files, verification receipts, overlap warnings, watchdog warnings) in the card drawer (HE/EN). Inspired by the MIT-licensed `sdairs/agy-opencode-workers` project; implemented from scratch in Node.js.
- **Sessions & subagents** — tree, execution waterfall, context %, last tool call, per-agent provider + model and tokens. Working across many models? See the full distribution: sessions, tokens and cost per model, model switches in history.
- **Needs-me inbox** — permission prompts, questions, errors, stuck cards and quota warnings in one place, oldest first, with snooze, mark-seen and copy.
- **Stuck & loop detection** — empty queue, STOP deadlock, no-progress cards, repeated tool loops, context near full.

### Trust the numbers
- **Tokens & cost** — per card/agent/model/project, cache hit rate, budgets, burn rate, 7-day chart, CSV/JSON export. Totals reconcile across screens.
- **Quotas** — provider quota burn-down, reset times, kill-switch thresholds before a runaway session eats the month.
- **Context composition** — what fills the context window: system, tools, files, history.
- **Reports audit** — claimed vs verified, mismatch queue oldest-first, evidence checklist (tests, live version, diff, health). A "done" claim is never shown as verified without evidence.
- **Changes & PR view** — files changed per card, diff size, linked PRs and commits.
- **Metrics & graphs** — throughput, cycle time, success rate, token trends, period comparison, activity heatmap; every chart has a table and export.
- **History, replay & compare** — scrub past runs, replay a session timeline, compare two runs side by side.
- **Config health** — agents, skills, MCP servers and permissions inventory with drift warnings.

### Reach you where you are
- **Messaging alerts** — Slack, Discord, Telegram, email and generic webhook routing per event type, with dedupe, quiet hours and Shabbat/holiday pause.
- **Command palette** — keyboard-first navigation and actions (Ctrl/Cmd+K).
- **Control plane (v2)** — approve, park, resume, steer and kill with confirmation and a full audit log; MCP endpoint so your assistant can ask the deck what is running.

### Fit any setup
- **Universal adapters** — one normalized snapshot contract; OpenCode first, generic queue contract documented, Claude Code and Codex next, adapter SDK to write your own.
- **Remote hosts** — a collector per machine or server, Tailscale-friendly, per-host token, multi-host overview.
- **Languages & design** — Hebrew RTL + full English, light/dark Liquid Glass themes, color palette management with live contrast check, font management, reduced-motion and reduced-transparency support, WCAG AA.
- **Production basics** — health route, versioned error logs with copyable toasts, settings export/import (no secrets), PWA install, Docker, noindex.
- **Demo mode** — fictional data + clearly labeled "simulate live" toggle, so you can see everything before connecting anything. Demo activity is never presented as real.

## Agent Software Factory

Agent Deck is the control deck of an **Agent Software Factory**: a distributed company that produces software continuously. The factory capabilities live in real zero-dependency Node.js modules in [`factory/`](factory/README.md), run completely offline, reject secrets, and are covered by deterministic tests (`node --test factory/*.test.mjs` — 38 tests). See [`docs/SOFTWARE-FACTORY.md`](docs/SOFTWARE-FACTORY.md) for the architecture and machine plan.

| Capability | What exists in code | Where |
|---|---|---|
| **Distribution** | Atomic multi-host claim with lease, fencing token, one active card per project, per-host completion accounting; two hosts work in parallel on different projects/lanes while an unverified host is denied | `factory/core.mjs`, `factory/operations.mjs`, `factory/*.test.mjs` |
| **Observability** | `observe()` snapshot: queue depth and counts, per-lane breakdown, host health (active/online/offline/never seen), verified vs unverified done, proof rejections, error counters, success rate, token/time usage by project/provider, inbox and brain summaries | `factory/operations.mjs` (`observe`) |
| **Error handling** | `FactoryError` codes, `errorEnvelope`/`safeRun` redacted error envelopes, lease-expiry sweep (requeue or park after max attempts), proof rejection without mutating status, budget-exceeded parking, secret rejection and redaction | `factory/core.mjs`, `factory/operations.mjs` |
| **Queues** | Priority + FIFO queue, exclusive claim, lease heartbeat/renewal, crash recovery, retry attempts, manual stop/park states | `factory/core.mjs` |
| **Verification** | Proof gate: `done` only from a real verification receipt (command allowlist, matching lease/job/host, exit 0, timestamps, evidence paths + SHA-256, pass/fail counts, no secrets); self-reported done is rejected | `factory/core.mjs` (`verifyProof`) |
| **Lanes / hosts** | Machine registry with isolation levels and gate (no work before verified isolation), lane-aware jobs, host liveness from heartbeats/activity, distribution and active-lane summary | `factory/core.mjs`, `factory/operations.mjs` |
| **Experiment lane allocation** | Every idea/experiment enters a lane immediately (even tiny); **100 lanes** by default — 2 protected priority lanes for Meshiv and optiflow with reserved slots + up to 98 experiment lanes auto-created; protected lanes cannot be downgraded and experiments can never take their slots; per-lane queue (protected first, priority, FIFO), exclusive claim lease with token hash, hard timeout (heartbeats cannot extend; sweep requeues or parks), proof-gated `done`, read-only per-lane + protected-lane measurement (wait/cycle/p95/throughput/tokens/time) | `factory/lane-allocator.mjs`, `factory/lane-allocator.test.mjs` |
| **Self-healing watchdog** | Automatic recovery for stuck cards, idle runner with pending work, runner/collector/app down, stale locks, empty queue (atomic refill or work request) and failures (retry cap, repeated/budget escalation to needs-me); Shabbat/chag aware; redacted audit log + automatic-actions report (JSON + Hebrew Markdown), restart cooldowns + hourly cap, single-instance lock, LaunchAgent template | `watchdog/watchdog.mjs`, `watchdog/watchdog.test.mjs`, `watchdog/README.md` |
| **Decision inbox** | Persistent human-decision queue (`request`, `resolve`, `list`, `snapshot`) with project/lane/job link, kinds, options, dedupe of open requests, resolved timestamp/note, bounded history, secret rejection | `factory/operations.mjs` (`createDecisionInbox`) |
| **Company brain** | Persistent, bounded, searchable knowledge store for decisions/lessons/playbooks/architecture/facts with projects, tags, sources, scored recall, dedupe, redaction and corrupt-file tolerance | `factory/operations.mjs` (`createCompanyBrain`) |

Quick check:

```bash
cd ~/agent-deck && node --test factory/*.test.mjs
```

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

### Live stream & event log

The collector (v1.3.0+) exposes `GET /api/stream` for SSE (snapshot changes + immediate `event: progress` frames with `id`, `: heartbeat <at>` comments) and `GET /api/events?since=<seq>` for replay (`{events, latestSeq}`), both read-only with the same auth as `/api/*`. Pass `Last-Event-ID` or `?since=<seq>` to replay missed events without duplicates; the bridge's event log (`progress-events.jsonl`) and heartbeat (`progress-heartbeat.json`) live in the bridge directory. Details: [collector/README.md](collector/README.md) and [bridge/README.md](bridge/README.md).

### Card claims & history

The bridge claims each card exclusively before running it (`bridge/card-claims.mjs`): `card-claims.json` holds the current holder, lease timestamps, renewal count and listeners; `card-history.jsonl` is append-only timestamped history (`claim_acquired`, `claim_denied`, `claim_released`, `claim_expired`, `started`, `done`, `failed`, `parked`, `retrying`, `requeued`, `rejected`, `waiting`, `stopped`). Tokens are stored only as SHA-256 hashes. The collector exposes `claim`/`history` per card plus top-level `cardClaims`/`cardHistory`; the deck renders holder, lease and listener badges on the queue board, a Claim Monitor strip, and the Card claim & history panel in the card drawer. See [bridge/README.md](bridge/README.md), [collector/README.md](collector/README.md) and [docs/data-contract.md](docs/data-contract.md).

### Worker isolation, receipts & watchdogs

- **Worktrees:** `bridge/git-worktree.mjs` (opt-in `worktreeIsolation` or per-card `worktree: true`) creates isolated worktrees on `agent-deck/<card>` branches, never overwrites dirty worktrees, cleans only clean ones safely, and checks merge conflicts read-only before manual merge: `node bridge/git-worktree.mjs check-conflicts --repo <repo> [--branches a,b]`.
- **Verification receipts:** test/lint/build tool output and exit codes are parsed into structured receipts (`summary.verification`); `verified_done` is true only from passing receipts, never agent prose.
- **Overlap warnings:** `active-work.json` + per-report `overlap_warnings` warn when parallel cards/lanes in the same repo edit the same files, without blocking.
- **Warn-only watchdog:** configurable `stallWarnMs`, `loopWarnCount`, `turnWarn` warnings (`watchdog_warnings`) never abort a session (the separate timeout budget remains explicit).
- **Compact summary:** every card report carries `summary` (git truth, verification, overlaps, watchdog, worktree, compact line); the collector maps it and the deck renders the summarized evidence in the card drawer.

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

### Inspiration

The v2.9.0 worker patterns (worktree isolation, verification receipts, file-overlap warnings, warn-only watchdogs and compact per-card summaries) are inspired by [sdairs/agy-opencode-workers](https://github.com/sdairs/agy-opencode-workers) (MIT). Only the patterns were studied; the Agent Deck implementation is original Node.js code written from scratch for this repository's queue/report architecture, with no code copied.

---

## עברית

**Agent Deck — Agent Software Factory: מפעל תוכנה מבוזר ודק חי לסוכני קוד — תור, מסלולים ומארחים, תצפית, טיפול בשגיאות, אימות, תיבת החלטות ומוח חברה.**

רואים בזמן אמת מה הסוכנים עושים: איזה כרטיס רץ, מה מחכה, מה תקוע, כמה טוקנים נשרפו, והאם דוח "הושלם" אומת מול ראיות חיות. מקומי, קריאה בלבד כברירת מחדל, בלי טלמטריה ובלי ענן. ממשק עברית RTL מלא ואנגלית מלאה, עיצוב Liquid Glass בהיר וכהה, ניהול צבעים ופונטים, התראות תקיעה, אירועי התקדמות מיידיים בזרם חי (SSE) עם heartbeat, התחברות מחדש בלי כפילויות ויומן אירועים, ומצב דמו עם נתונים בדויים. התקנה: `npx agent-deck`. רישיון MIT.

## FAQ

**What is Agent Deck?** Agent Deck is an Agent Software Factory and a local-first control deck for AI coding agents. It monitors agent sessions, subagents, card/task queues, token usage and cost, context-window fill, stuck or looping agents, permission prompts, and claimed-vs-verified task completion — and its tested factory layer adds multi-host distribution, lanes, observability, error handling, verification receipts, a decision inbox and a company brain.

**What is an Agent Software Factory?** A distributed company that produces software continuously: work is distributed across hosts and lanes, observed in real time, failures are handled explicitly, completion is verified by evidence, human decisions go to one inbox, and lessons accumulate in a company brain. In Agent Deck these are real modules in `factory/` (`core.mjs`, `operations.mjs`) with offline tests, not just positioning.

**Which AI coding tools does it support?** OpenCode first, with a documented generic queue contract. Claude Code and Codex CLI adapters are on the roadmap, then multi-tool and multi-host (local machine + remote servers over Tailscale) views.

**How is it different from token-usage trackers?** Token and cost tracking is one layer. Agent Deck also shows the work queue, what needs the human now, quota burn-down, metrics and graphs, Slack/Discord/Telegram alerts, and an audit trail that separates "done" claims from verified evidence.

**Does it send my code or prompts anywhere?** No. Local-first, read-only collector, no telemetry, no cloud account. Secrets are redacted and never displayed or exported.

**Keywords:** Agent Deck, Agent Software Factory, software factory, AI coding agents, agent dashboard, agent observability, LLM observability, OpenCode dashboard, Claude Code monitoring, Codex monitoring, subagent tracking, token usage, token cost tracking, context window, quota tracking, task queue, distribution, lanes, hosts, error handling, verification, verified done, decision inbox, company brain, MCP, local-first, Hebrew RTL, Liquid Glass.

## Built by

Agent Deck is built by [OptiFlow](https://optiflow.co.il/) — AI automation for service businesses. Our flagship product is [Meshiv](https://meshiv.app/): every customer inquiry answered and followed up on WhatsApp, without learning a new system. Agent Deck is the control deck we built to run our own coding agents without working blind, opened up for everyone.

## Changelog highlights

Every fix and addition is committed, documented here and in [CHANGELOG.md](CHANGELOG.md), and pushed as a new version while we work — the deck improves in the open.

- **Two-lane queues** with lane badges, per-lane + global STOP, and a **Failed column** with reason chips and retry status; failures auto-classify, split and requeue, or park to needs-me.
- **Model distribution** across providers, **N lanes** by config, **multi-host** collectors, optional **dispatcher** across Mac/VPS/Oracle, and **project isolation** between lanes.
- **Card version tagging** so stale or superseded cards can be archived safely.
- **Self-healing watchdog (v3.2.0)** — Meir does not need to supervise: automatic recovery for stuck cards, no work, runner/collector/app down, stale locks, empty queue and failures with retry caps, redacted audit log, automatic-actions report and Hebrew Markdown summary (`watchdog/watchdog.mjs`, 18 offline tests, LaunchAgent template).
- **Experiment lane allocation (v3.1.0)** — protected priority lanes for Meshiv and optiflow (`reservedSlots`), 100-lane capacity with auto-created experiment lanes, immediate entry for tiny ideas, queue, exclusive claim, hard timeout sweep, proof-gated done and per-lane/protected measurement (`factory/lane-allocator.mjs`, 9 new offline tests; 38 factory tests total).
- **Agent Software Factory (v3.0.0)** — real tested factory modules for distribution, observability, error handling, queues, verification, lanes/hosts, decision inbox and company brain (`factory/core.mjs`, `factory/operations.mjs`, 29 offline tests).
- Full capabilities list above; English demo-only screenshots of every screen plus detail views and the queue-flow animation (GIF/MP4/SRT) in `docs/screenshots/`; sanitized queue-runner (bridge) included in the repo with env-based config.

---

<table align="center" border="0" cellpadding="6" cellspacing="0">
  <tr>
    <td align="center">
      <a href="https://meshiv.app/" title="משיב — מענה ומעקב לפניות לקוחות בוואטסאפ">
        <img src="https://raw.githubusercontent.com/may215/agent-deck/feat/agent-deck-lean-e2e/docs/banners/meshiv.svg" alt="משיב — מענה ומעקב לפניות לקוחות בוואטסאפ · meshiv.app" width="420" height="110" />
      </a>
    </td>
    <td align="center">
      <a href="https://optiflow.co.il/" title="OptiFlow — אוטומציות AI לעסקים בישראל">
        <img src="https://raw.githubusercontent.com/may215/agent-deck/feat/agent-deck-lean-e2e/docs/banners/optiflow.svg" alt="OptiFlow — אוטומציות AI לעסקים בישראל · optiflow.co.il" width="420" height="110" />
      </a>
    </td>
  </tr>
</table>
