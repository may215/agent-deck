# Agent Deck — 45s Vertical Demo Video (Preview)

**Status: PREVIEW ONLY — awaiting Meir approval before publish. Not published.**
Sanitized 45-second vertical (1080×1920) demo of Agent Deck using only the built-in fictional Demo mode.

## Deliverables
- `out/agent-deck-demo-45s-vertical-1080x1920.mp4` — 45.000s, 1080×1920, 30fps, H.264 + AAC 48k stereo, ≈17 MB
- `out/agent-deck-demo-45s-vertical.srt` — English sidecar captions (also burned in)
- `out/poster.jpg` — poster frame (0.55s)
- `out/preview.html` — local preview page (open in a browser)
- `out/music-credits.txt` — original music credits
- `SCRIPT.md` — scene-by-scene script, captions, sanitization notes

## What is in the video
English UI, light Liquid Glass, persistent **DEMO · SIMULATED DATA** badge, burned-in English captions, original royalty-free synthesized music. Scenes: Overview + Agent Communication Map → Needs-Me Inbox + quota burn-down → Queue Board + read-only Card Details (diff/commits/CI/PR) → Sessions tester Context Composition (>80% warning + compaction forecast) → Replay & Ops overnight snapshots → `⌘K` palette → Control & MCP v2 (arm, confirmation modal with audit reason, immutable audit + 15s undo) → end card.

## Preview
Open `out/preview.html` in a browser, or play `out/agent-deck-demo-45s-vertical-1080x1920.mp4` directly. Nothing has been uploaded, posted or shared.

## Reproduce
Requirements: macOS with Google Chrome, system `ffmpeg`, and Playwright 1.66.1 (`npm install` in this folder; copied locally during production), plus Agent Deck running at `http://127.0.0.1:4321` in English/light (v2.5.0 built).
```bash
npm install
node scripts/assets.mjs     # header/canvas, mask, end card
node scripts/music.mjs      # original 45s score -> assets/music.wav
node scripts/captions.mjs   # SRT + ASS captions
node scripts/record.mjs     # Playwright capture of Demo mode -> clips/take-frames + take-log.json
node scripts/build.mjs      # ffmpeg composite, captions, audio, poster, metadata strip
```
`scripts/record.mjs` uses Chrome headless with GPU and captures native 1080×1920 frames from a 432×768 viewport at deviceScaleFactor 2.5, timestamped from the take log; the Demo mode toggle is enabled after live data settles, guarded, and pre-warms lazy screens before recording.

## README screenshots & queue-flow animation (English, demo-only)

The README screenshots and the queue-flow GIF/MP4 are captured from Agent Deck's built-in Demo mode only (English UI, light Liquid Glass theme, fictional `demo-crm` / `demo-billing` data). The scripts guard that demo data is active and fail if real project names appear.

```bash
# Agent Deck must be running (default base URL http://127.0.0.1:4322; pass another URL as argv[2])
node scripts/capture-screenshots.mjs [baseUrl]  # 10 screens + 3 detail views -> docs/screenshots/*-light.png
node scripts/capture-queue-flow.mjs [baseUrl]   # deterministic 4-phase queue cycle -> docs/screenshots/queue-flow.{gif,mp4,srt}
```

`capture-screenshots.mjs` writes English full-page screenshots of every screen (Overview, Queue Board, Sessions, Needs-Me Inbox, Replay & Ops, Tokens & Cost, Reports, Metrics & Graphs, Control & MCP, Settings) plus detail shots (queue card drawer, session context composition, control confirmation modal). `capture-queue-flow.mjs` records 4 demo phases (2.6s each, 8fps) from the Queue Board and encodes a looping GIF, an H.264 MP4 and English SRT captions with `ffmpeg`.

## Notes
- The originally referenced `workspace/your_files/opencode-agents-dashboard/short-video-script.md` was not present; the script was adapted from `app/docs/LAUNCH_PACK.md`'s 45-second storyboard and the explicit request.
- Version bump and changelog: `v2.5.0` in root `CHANGELOG.md`, `app/CHANGELOG.md`, `app/src/config/version.ts`, `app/package.json`.
- No `musicker` files were modified; the only files written are under `~/agent-deck/demo-video/` plus the Agent Deck version/changelog/test updates and rebuilt `app/dist`.
