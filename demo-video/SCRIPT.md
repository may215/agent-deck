# Agent Deck — 45s Vertical Demo Video Script

Status: **PREVIEW ONLY — awaiting Meir approval before publish. Not published anywhere.**
Source brief: `workspace/your_files/opencode-agents-dashboard/short-video-script.md` was not present in this workspace, so this script adapts the existing 45-second storyboard in `app/docs/LAUNCH_PACK.md` plus the explicit requirements: 45s, vertical 1080×1920, English UI, light Liquid Glass, clearly labeled Demo, burned-in English subtitles, original free music, sanitized output.

Format: 9:16 vertical, 1080×1920, 30fps, H.264 + AAC, exactly 45.000s. Captured only from the built-in fictional **Simulate live (Demo)** mode (`demo-crm`, `demo-billing`, `demo/model-*`). No real collector data is recorded.

Persistent overlay: **Agent Deck** brand header + **DEMO · SIMULATED DATA** pill (all 45s). Bottom captions are burned in; matching sidecar is `out/agent-deck-demo-45s-vertical.srt`.

| Time | Scene (English UI, light Liquid Glass) | On-screen content | Caption |
| --- | --- | --- | --- |
| 0.0–7.6 | **Overview + Agent Communication Map** | Live `Done / Total today` (7/12–8/12), breathing `Now Running` card, active tokens vs budget, `builder · Thinking`, Collector → Queue → Main Session → Subagents light packets, Progress events | “Your AI agents are working. See exactly what they're doing.” / “Watch work flow live — from collector to queue to every subagent.” |
| 7.6–13.5 | **Needs-Me Inbox** | Permission, mismatch, stuck/loop, error, and quota alert cards; weekly quota reached 88% (`Resets in 2d 04h · Burn rate ~194k tok/hr`) and owner decision | “Stuck cards, mismatches and permissions land in one Needs-Me inbox.” / “Quota warnings show burn rate before you hit the limit.” |
| 13.5–20.9 | **Queue Board + Card Details (read-only)** | Live Done column cards; verified `Fix RTL tooltip arrow offset` card; read-only drawer: Verification `rtl-spec: 38/38 passed`, Branch `fix/rtl-tooltip-anchor`, PR `#415`, `+22 / -14`, Files changed (2), Commits (1), CI Checks (both pass), `git read-only verified` | “Cards move live: waiting, running, parked and verified done.” / “Inspect read-only diffs, commits, CI checks and the PR before you trust "done".” |
| 20.9–26.8 | **Sessions + Context Composition** | Tester subagent card, drawer with `Context warning > 80% 84%`, stacked `Session Context Composition` (`History / Files / Tools / System = 107,520 / 128,000`), `Compaction Forecast ~6 min`, Top Context Files | “Every session shows where context is going.” / “Context over 80%? Get a warning and a compaction forecast.” |
| 26.8–31.0 | **Replay & Ops** | `Overnight Report & Snapshot Store` (4 stored snapshots, Done 7, Total tokens 2,209,116, Total cost $2.18), `Stored Snapshot Timeline Scrubber`, 3-session compare selection | “Replay overnight work with stored snapshots and side-by-side reports.” |
| 31.0–41.0 | **⌘K Command Palette → Control & MCP (v2)** | `⌘K` palette filtered to `Control & MCP (v2)`, Enter navigates; Read-only v1 default → `Arm v2 Control (Demo)` → `Toggle STOP Kill Switch (OFF)` opens `Confirm v2 Control Action`; typed audit reason `Reviewed stuck card; pausing new runs`; `Confirm & Execute` → `v2 Control Armed (Confirmed + Audited)`, `Lock back to Read-only v1`, `Undo Action (Activate STOP kill-switch)`, toast `v2 action confirmed and recorded in audit trail` | “Jump anywhere with ⌘K — straight to the guarded v2 control plane.” / “Arming v2 is explicit. Every action needs a recorded reason.” / “Audited, reversible for 15 seconds, and read-only by default.” |
| 41.0–45.0 | **End card** | Light Liquid Glass end card: Agent Deck icon, tagline “Live control deck for AI coding agents”, chips (`Read-only by default`, `Verified done`, `English + Hebrew`), `DEMO · SIMULATED DATA` pill, `Open source · MIT license`, `github.com/may215/agent-deck` | “Open source · Read-only by default / Demo — simulated data only.” |

## Music
Original procedural score synthesized from scratch by `scripts/music.mjs` (no samples, no third-party recordings): 112 BPM, A-minor / C-major progression `Am7 | Fmaj7 | Cmaj7 | G6`, 21 bars = 45.0s, warm pad, plucked arpeggio with ping-pong echo, sub bass, soft kick, snaps/hats, sparkle bells, gentle risers, fade-in/out. Free to reuse with the project under MIT; credits in `out/music-credits.txt`.

## Sanitization
- Recorded only after `Simulate live (Demo)` is active; capture aborts if demo data is missing or any live-project marker appears.
- Demo data is fictional (`demo-crm`, `demo-billing`, `demo/model-pro`, `Mac Studio (Local)`, `PR #415/#418`).
- No credentials, tokens, emails, local paths, real project names or real collector snapshots in video, captions, poster, audio or docs.
- Container metadata stripped (`-map_metadata -1`).
- Output is a local preview only — nothing uploaded or posted.
