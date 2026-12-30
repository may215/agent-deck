# Agent Deck — Universal Adapter Vision
Meir, 30.12.2026: "בגדול, זה יכול להתאים לכל כלי כמו קלוד, opencode, וכאלה, נכון?"
Yes. The deck is tool-agnostic by design: one normalized snapshot contract, one collector, pluggable adapters per agent tool. OpenCode is adapter #1, not the ceiling. Working name can shorten to **Agent Deck** for open source.

## Why it generalizes
Every coding-agent tool emits the same concepts: sessions, subagents, tool calls, tokens/cost, context %, errors, reports. What differs is only where the data lives. The queue/card/verification layer is ours and tool-independent: any tool can run a card, the deck watches queue + evidence the same way.

## Adapter matrix (data source per tool, to verify at build time)
| Tool | Likely source | Notes |
|---|---|---|
| OpenCode | opencode.db (SQLite, query-only), serve API/status probe, bridge queue files | Adapter #1, richest |
| Claude Code | Local transcript/session files, hooks (tool/subagent events), usage data | Hooks give live events; verify paths/formats per version |
| Codex CLI | Local session/rollout files, logs | Verify format; tokens/context availability varies |
| Gemini CLI | Local session files/logs | Later; Meir's Gemini access blocked, adapter still generic |
| Cursor / Windsurf / VS Code agents | Extension API or local storage | Harder, closed surfaces; later |
| Aider / Continue / generic CLI | Log files, git diff, process watch | Generic adapter: process + git + log tail |
| Any custom queue | queue.json contract + reports folder | Our bridge is the reference implementation |
| MCP-based agents | MCP server exposing session/tool events | Future-proof route |

## Architecture rule
Adapter = small Node module that reads one tool read-only and emits normalized events/snapshot fields (data-contract.md). UI never knows which tool produced the data; tool name/model/agent are fields, not code paths. Multi-tool view: OpenCode + Claude Code + Codex side by side in one deck, one queue, one token/cost ledger, one verification center. That is the open-source differentiator vs single-tool dashboards (session-observer/abtop already prove multi-tool demand; none has the queue/verification layer).

## Staging
1. OpenCode adapter live on Meir's Mac (collector wiring).
2. Generic queue.json adapter documented for any tool.
3. Claude Code adapter (hooks + transcripts), then Codex.
4. Multi-tool overview + per-tool filters.
Publish decision and naming (Agent Deck) only on Meir's explicit approval.
