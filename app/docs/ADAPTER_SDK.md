# Agent Deck Adapter SDK (`contract 1.x`)

Agent Deck ingests agent activity from any coding-agent runtime through a single, read-only **`AgentDeckSnapshot` (`1.x`)** contract. Whether you monitor OpenCode, Claude Code, Codex, or a custom `queue.json` orchestrator, every adapter outputs the same normalized snapshot shape so counts, token totals, context bars, and git diffs reconcile 1:1 across the entire UI.

---

## 1. Core Contract (`AgentDeckSnapshot`)

Every adapter MUST emit a valid `AgentDeckSnapshot` object passing `reconcileSnapshotTotals(...)`:

```ts
interface AgentDeckSnapshot {
  generatedAt: string; // ISO-8601 UTC timestamp
  source: 'mock' | 'collector';
  host: {
    id: string;
    name: string;
    os: string;
    opencodeVersion: string;
    hostReachable: boolean;
    stopFlagActive: boolean;
  };
  cards: DeckCard[];
  sessions: AgentSession[];
  queueCounts: {
    waiting: number;
    running: number;
    parked: number;
    doneToday: number;
    totalToday: number;
  };
  totals: {
    today: TokenTotals;
    last7Days: DailyTotalPoint[];
  };
  providerQuotas?: ProviderQuotaEntry[];
  health: {
    hostReachable: boolean;
    staleAfterSec: number;
    checks?: ConfigHealthCheck[];
  };
  snapshotHistory?: StoredSnapshotEntry[];
}
```

### Mandatory Invariants
1. **Queue count reconciliation**: `queueCounts` MUST strictly equal the counts derived from `cards` (`waiting`, `running`, `parked`, `doneToday`).
2. **Token & cost reconciliation**: `totals.today.tokens` MUST equal the sum of the 5 token buckets (`input + output + reasoning + cacheRead + cacheWrite`) and match the sum of all `cards[].tokens.total`.
3. **Context composition**: When `sessions[].context` is populated, `sum(parts[].tokens) === context.used`.
4. **Read-only git & secret redaction**: `cards[].changes` MUST come from read-only git inspection (`git status`, `git diff --numstat`, `git log`) with `readOnlyVerified: true` and all secret paths (`.env*`, `*.pem`, `*.key`, `id_rsa`, `secrets/*`) passed through `redactSecretPaths()`.
5. **Transport security**: Collector endpoints default to `localhost` / `127.0.0.1` / `*.ts.net` (Tailscale) or `100.64.0.0/10` CGNAT. Public HTTP endpoints are rejected unless explicitly approved, and push collectors MUST present a per-host token validated via `verifyHostPushToken()`.

---

## 2. Built-in Adapter Normalizers (`src/lib/adapterFixtures.ts`)

| Adapter | Source Tool | Primary Inputs | Normalizer |
| --- | --- | --- | --- |
| **OpenCode** | `opencode` | `opencode.db` (SQLite query-only) + `opencode serve` health | Collector native |
| **Claude Code** | `claude-code` | Hooks JSONL + session transcripts (`~/.claude/projects/*`) | `normalizeClaudeCodeFixture()` |
| **Codex** | `codex` | Session files + run metadata | `normalizeCodexFixture()` |
| **Generic Queue** | `generic-queue` | `queue.json` (schema v1.x) | `normalizeGenericQueueFixture()` |

### Generic `queue.json` Schema
```json
{
  "schemaVersion": "1.0",
  "hostId": "ci-runner-push",
  "hostName": "CI Runner (Push)",
  "generatedAt": "2026-12-30T08:00:00Z",
  "cards": [
    {
      "id": "card-gen-01",
      "title": "Build static docs bundle",
      "project": "docs-site",
      "agent": "release-bot",
      "model": "gpt-5-mini",
      "status": "done",
      "tokens": 124500,
      "costUsd": 0.14,
      "verified": true
    }
  ]
}
```

Validate incoming payloads with `validateGenericQueuePayload(payload)` before passing to `normalizeGenericQueueFixture(payload)`.

---

## 3. Writing a Custom Adapter

```ts
import { reconcileSnapshotTotals } from '../src/lib/tokensAnalytics';
import { computeQueueCounts } from '../src/lib/queueCounts';
import { sanitizeCardChanges } from '../src/lib/quotasAndContext';
import type { AgentDeckSnapshot } from '../src/types/snapshot';

export function buildCustomSnapshot(raw: MyRuntimeDump): AgentDeckSnapshot {
  const cards = raw.tasks.map((task) => ({
    ...mapTaskToDeckCard(task),
    sourceTool: 'generic-queue' as const,
    changes: task.gitChanges ? sanitizeCardChanges(task.gitChanges) : undefined,
  }));

  const draft: AgentDeckSnapshot = {
    generatedAt: new Date().toISOString(),
    source: 'collector',
    host: mapHost(raw.host),
    cards,
    sessions: raw.sessions.map(mapSession),
    queueCounts: computeQueueCounts(cards),
    totals: buildInitialTotals(cards),
    health: { hostReachable: true, staleAfterSec: 120, checks: [] },
  };

  return reconcileSnapshotTotals(draft);
}
```

---

## 4. Multi-Host Merging (`src/lib/multiAdapterHosts.ts`)

When aggregating remote collectors onto a single Agent Deck instance:
1. Validate the endpoint posture with `isLocalOrTailscaleEndpoint(url)`.
2. Verify the per-host bearer/push token with `verifyHostPushToken(hostId, presentedToken, tokenRegistry)`.
3. Merge snapshots via `mergeRemoteHostSnapshots(primarySnapshot, remoteSnapshot, options)` — invalid tokens (`invalid-token`) and unsafe public endpoints (`unsafe-endpoint`) are rejected without mutating the primary snapshot, while valid remote cards/sessions are merged and re-reconciled automatically.

---

## 5. Testing Checklist for New Adapters

Run `npm test` to verify your adapter against the contract suite (`tests/deltaPlan.test.ts` & `tests/forwardPlanStages.test.ts`):
- Fixture normalizes to a valid `AgentDeckSnapshot` (`contract 1.x`).
- `queueCounts` matches `cards.length` and per-status breakdown.
- `totals.today.tokens` reconciles with the 5 token buckets and per-card sum.
- Any secret filenames in `changes.files` are redacted before leaving the adapter.
