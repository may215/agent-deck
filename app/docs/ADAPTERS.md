# Agent Deck — Universal Adapters & Multi-Host Collector Spec

This document specifies how Agent Deck (`v2.0.0`) normalizes telemetry from multiple coding-agent runtimes and remote hosts into a single reconciled `AgentDeckSnapshot` contract.

---

## 1. Supported `AgentSourceTool` Adapters

| `sourceTool` | Runtime / Source | Recommended Collection Method (Local Daemon) |
|---|---|---|
| `opencode` | OpenCode CLI / `opencode serve` | Read-only SQLite queries against `opencode.db` + HTTP health probe on `opencode serve` |
| `claude-code` | Anthropic Claude Code | Session JSONL transcripts (`~/.claude/projects/...`) + PreToolUse/PostToolUse hook events |
| `codex` | OpenAI Codex CLI | Session rollout logs and JSON status artifacts under local workspace/cache |
| `generic-queue` | Any external worker writing `queue.json` | Schema-validated JSON polling verified client/collector-side via `validateGenericQueuePayload()` |

---

## 2. Generic `queue.json` Contract

External orchestrators or custom bridges can publish a `queue.json` file matching this schema (validated in `src/lib/multiAdapterHosts.ts`):

```json
{
  "version": "2.0.0",
  "capturedAt": "2026-12-30T14:22:00Z",
  "cards": [
    {
      "id": "card-201",
      "title": "Run nightly schema audit",
      "status": "waiting",
      "project": "ops-core",
      "agent": "codex-worker",
      "model": "gpt-5-codex",
      "sourceTool": "generic-queue",
      "hostId": "mac-studio-local"
    }
  ]
}
```

### Required Fields
- `version`: Non-empty semantic version string.
- `cards`: Array where every element includes non-empty string `id`, non-empty string `title`, and `status` in `'waiting' | 'running' | 'parked' | 'done'`.

---

## 3. Multi-Host Transport & Security Guardrails (`HostNodeSummary`)

Every remote or local worker node identifies its transport mechanism:
- `localhost`: Loopback (`127.0.0.1`, `localhost`, `::1`).
- `tailscale`: Tailscale CGNAT (`100.64.0.0/10`) or MagicDNS (`*.ts.net`).
- `signed-push`: Ephemeral CI/worker runners pushing HMAC-signed snapshots to a loopback/Tailscale collector ingress (never exposing an unauthenticated public port).

### Built-in Safety Helpers (`src/lib/multiAdapterHosts.ts`)
- `isLocalOrTailscaleEndpoint(url)` validates that configured collector URLs resolve strictly to loopback or Tailscale boundaries before trusting remote collector connections.
- `redactSensitiveText(text)` strips `Bearer` tokens, `sk-*`, `ghp_*`, `xox*-*`, basic-auth credentials in URLs, and Slack/Discord webhook paths before rendering logs or writing audit entries.
- `getStaleHosts(snapshot)` surfaces any node where `host.stale === true` or `host.reachable === false` inside the Overview Stale Remote Host banner.
