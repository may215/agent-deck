# Writing an Adapter

An adapter reads one agent tool read-only and emits normalized snapshot fields. The UI never knows which tool produced the data.

## Interface
- `detect()` — is the tool installed, which version, where is its data.
- `snapshot()` — sessions, subagents, tool calls, tokens/cost, context %, errors, mapped to the contract.
- Optional `events()` — live stream if the tool exposes hooks/events.

## Rules
- Read-only: query-only databases, no writes to tool state, no process control in v1.
- Fictional fixtures + tests for every mapping; unknown fields render as —, never invented.
- Version handling: detect tool version, map vocabulary differences (busy/idle/error etc.), note them in your PR.
- Secret redaction applies to all text you surface.

## Reference adapters
OpenCode first (SQLite + serve status + queue files), generic queue.json second, then Claude Code (hooks + transcripts) and Codex (session files). See the universal vision doc for the matrix.
