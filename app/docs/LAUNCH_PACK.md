# Agent Deck — Open-Source Launch & Growth Pack (`v2.1.0`)

A ready-to-use launch checklist, demo video storyboard, and community announcement templates for **Agent Deck for OpenCode**.

---

## 1. Demo GIF / 45-Second Video Storyboard

Capture at `1440×900` (Light Liquid Glass first, switching to Dark Liquid Glass + Hebrew RTL at 0:32):

| Timestamp | Scene | Key Highlight |
| --- | --- | --- |
| `0:00 – 0:08` | **Overview + Agent Comm Map** | Live `7/12` queue counter, breathing `Now Running` card, directional light packets flowing from Collector → Queue → Main Session → Subagents. |
| `0:08 – 0:16` | **Needs-Me Inbox + Quotas** | 5h & weekly provider quota gauges (`70/85/95%`), burn-down forecast, and cost anomaly alert. |
| `0:16 – 0:24` | **Queue Board (`Simulate live`) + Card Changes** | Spring FLIP card transition from `Waiting` → `Running` → `Done`, opening `CardDetailDrawer` to inspect read-only git diff stats, commits, CI checks, and PR link. |
| `0:24 – 0:32` | **Sessions Context Composition + History Replay** | Stacked context breakdown (`history / files / tools / system`) with compaction forecast + Overnight Report & 3-session compare. |
| `0:32 – 0:39` | **`⌘K` Command Palette + Hebrew RTL + Dark Glass** | Press `Cmd+K` to jump to **Control & MCP (v2)**, switch instantly to Hebrew RTL & Dark mode. |
| `0:39 – 0:45` | **Guarded `v2` Control Plane + Audit Undo** | Arm `v2`, confirm a permission action with mandatory reason, show immutable audit entry + 15s Undo window. |

---

## 2. Launch Badges (README)

```md
![Version](https://img.shields.io/badge/version-2.1.0-4f46e5)
![License: MIT](https://img.shields.io/badge/license-MIT-10b981)
![Read-Only Default](https://img.shields.io/badge/default-read--only%20v1-0ea5e9)
![Bilingual](https://img.shields.io/badge/i18n-EN%20LTR%20%2B%20HE%20RTL-6366f1)
![PWA Ready](https://img.shields.io/badge/PWA-installable-8b5cf6)
```

---

## 3. Product Hunt Pack

- **Tagline (<=60 chars)**: *Liquid Glass mission control for multi-agent coding queues*
- **Topics**: Developer Tools, Artificial Intelligence, Open Source, Productivity
- **First Comment Outline**:
  1. The real pain: running OpenCode, Claude Code, and Codex agents overnight without knowing which card is stuck, burning quota, or claiming "done" without verified evidence.
  2. Safety-first design: strictly **read-only (`v1`)** by default; every `v2` control action (approve/deny/stop/kill switch) requires arming + confirmation modal + audit reason + 15s undo window.
  3. Zero lock-in: single `AgentDeckSnapshot` 1.x JSON contract, local SQLite/JSONL history, Tailscale/localhost-only transport posture, instant English LTR + Hebrew RTL UI, MIT licensed.

---

## 4. Community Launch Posts (HN / X / Reddit / LinkedIn)

### Show HN
- **Title**: `Show HN: Agent Deck – Open-source read-only mission control for AI coding agents`
- **Body**: Focus on deterministic reconciliation (token buckets = card sums = 7-day chart), claimed-vs-verified evidence audits, read-only git diff inspection with secret path redaction, per-session context composition, and localhost/Tailscale-first security.

### X / LinkedIn Thread (5 bullets)
1. Running coding agents overnight shouldn't feel like flying blind. Meet **Agent Deck v2.1.0** (MIT).
2. One Liquid Glass deck across **OpenCode, Claude Code, Codex & generic `queue.json`** on localhost or Tailscale hosts.
3. Catch silent loops, `80%+` context bloat, `70/85/95%` provider quota crossings, and unverified "done" claims before morning.
4. Starts strictly **Read-Only**; opt-in `v2` control plane adds confirmation modals, audit logs, 15s undo, and a read-only MCP inspector (`aiAnalyze` OFF by default).
5. Full English LTR + Hebrew RTL, PWA installable, `⌘K` command palette, zero telemetry.

---

## 5. Measurement Cadence

| Window | Metrics to Track |
| --- | --- |
| **48 hours** | GitHub stars, clones, first external issues/PRs, demo clicks |
| **7 days** | Active adapter discussions (`Claude Code` / `Codex` / custom `queue.json`), repeat visitors |
| **30 days** | Community PRs merged, Product Hunt readiness threshold, next OSS flywheel tool |
