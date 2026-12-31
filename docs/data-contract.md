# Data contract — collector → UI (v1)

The UI consumes ONE snapshot object (poll or SSE `snapshot` event). The collector (local Node.js) produces it. UI ships with mock-data.json in exactly this shape; every field below must render, and missing optional fields render as "—", never invented.

```jsonc
{
  "version": "0.1.0",                 // app/collector version
  "sampledAt": "2026-12-30T09:47:00+02:00",
  "stale": false,                     // true when host unreachable; UI shows stale banner + age
  "host": { "name": "MacBook Pro", "reachable": true, "opencodeVersion": "2.6.7", "serverVersion": "2.4.4" },
  "queue": {
    "stopPresent": false,
    "counts": { "waiting": 3, "running": 1, "parked": 1, "doneToday": 7, "totalToday": 12 },
    "cards": [{
      "id": "meshiv-widget-position-20261230",
      "title": "Widget position choice",
      "project": "deskcommcrm",
      "status": "running",            // waiting|running|parked|done|failed
      "agent": "builder", "model": "provider/model",
      "startedAt": "...", "lastActivityAt": "...", "elapsedSec": 754,
      "budget": { "maxMinutes": 45, "maxTokens": 250000 },
      "tokens": { "input": 81234, "output": 5210, "reasoning": 3011, "cacheRead": 402211, "cacheWrite": 12000, "costUsd": 0.42 },
      "currentStep": "Running e2e tests",
      "stopCondition": "Stop if tenant version does not change",
      "sessionId": "ses_...",
      "report": { "claimed": "done", "verified": true, "evidence": "tenant 0.6.5 live, tests 447/447", "text": "..." }
    }]
  },
  "sessions": [{
    "id": "ses_...", "title": "...", "project": "deskcommcrm", "agent": "builder",
    "model": "provider/model", "status": "busy",   // busy|idle|error
    "parentId": null,                              // subagents point to parent
    "startedAt": "...", "lastActivityAt": "...",
    "contextPercent": 63,
    "tokens": { "input": 0, "output": 0, "reasoning": 0, "cacheRead": 0, "cacheWrite": 0, "costUsd": 0 },
    "lastTool": { "name": "bash", "summary": "npm test", "at": "...", "status": "ok" }
  }],
  "alerts": [{
    "id": "stuck-1", "severity": "warning",        // info|warning|critical
    "kind": "card-silent",                          // queue-empty|stop-present|card-silent|budget|unverified-done|host-offline|needs-decision
    "messageHe": "הכרטיס שקט 14 דקות", "messageEn": "Card silent for 14 minutes",
    "cardId": "...", "since": "..."
  }],
  "totals": {
    "today": { "cardsDone": 7, "tokensInput": 0, "tokensOutput": 0, "costUsd": 0 },
    "last7Days": [{ "date": "2026-12-30", "cardsDone": 7, "tokens": 0, "costUsd": 0 }]
  }
}
```

Model data rules:
- `model` is the only source of a card/session model. When missing/blank the UI shows the localized `Unknown` / `לא ידוע` tag and the model breakdown groups it under a single `__unknown__` row; the model is never guessed from agent/project/id.
- `modelSwitches` is optional on cards, sessions and historical sessions: an array of `{ at: string | null, from: string | null, to: string | null }` (ISO timestamp + model ids, or `null` for unknown fields; null fields render as localized `Unknown`, never invented).
- `modelSwitches: null` or omitted = no source -> UI shows the localized "Unknown — no model history source" state. `modelSwitches: []` = source present with no switches -> UI shows the localized "No model switches recorded" state. Never infer switches from `model`.
- Malformed entries (non-objects) are ignored, non-string/empty fields become `null`, and source order is preserved.

Card claims & history (Delta 23, additive):
- `cardClaimState`: `active | expired` computed from `expiresAt` vs collector time; never guessed.
- Card `claim`: `{cardId, lane, holder: {agent, lane, pid, sessionId}, state, claimedAt, heartbeatAt, expiresAt, ageMs, leaseRemainingMs, renewals, listeners: [{agent, lane, pid, sessionId, firstSeenAt, lastSeenAt, attempts}]}` or `null` when there is no claim source. Raw claim tokens/hashes never appear in the snapshot.
- Card `history`: chronological array of timestamped events `{at: ISO|null, cardId, lane, type, actor, holder, from, to, detail}` where `type` is one of `claim_acquired | claim_denied | claim_released | claim_expired | started | done | failed | parked | retrying | requeued | rejected | waiting | stopped`. Missing `at` renders as localized Unknown, never invented; malformed events are dropped.
- Top-level `cardClaims[]` and `cardHistory[]` mirror the bridge artifacts (`card-claims.json`, `card-history.jsonl`) read-only with the same fixed-basename, 2 MiB cap, symlink-safe and redaction rules as other bridge artifacts.

Compact card summary & verification receipts (v2.9.0, additive):
- `summary`: `{version, cardId, state, compact, git:{available, repoRoot, branch, head, base, commits:[{sha, subject}], uncommitted:[], uncommittedCount, changedFiles:[{path, status, additions, deletions}], additions, deletions}, verification:{status:'verified'|'failed'|'unverified', ok, verified, receiptsCount, passedReceipts, failedReceipts, passed, failed, total, evidence, receipts:[{kind:'test'|'lint'|'typecheck'|'build'|'check', command, ok, exitCode, passed, failed, total}]}, overlaps:[{path, withCard, withLane, withWorkdir, withBranch}], watchdog:{warnings:[{code:'stall'|'repeated_failure'|'high_turns'|string, message, at, observed?, threshold?, observedMs?, thresholdMs?, signature?}]}, worktree:{path, branch, baseSha, created, cleanup}|null, verifiedDone}` or absent/null on legacy cards.
- `summaryCompact`, `verificationReceipts[]`, `overlapWarnings[]`, `watchdogWarnings[]`, `workdir`, `worktree` mirror the summary fields for convenience. Malformed entries are dropped, strings are redacted and bounded.
- Verified-done from structured receipts: all receipts ok/exit 0 and no failed count ⇒ verified; any failed receipt or contradiction ⇒ unverified (claimed done, mismatch); structured summary with no receipts ⇒ unverified; agent prose never verifies a card when structured data exists. Watchdog warnings are warn-only and never imply an abort.

Rules:
- Read-only v1: no endpoint mutates queue, STOP, sessions, or files.
- Secrets never appear: no API keys, passwords, env values; collector redacts secret patterns in report/tool text.
- `stale: true` or old `sampledAt` ⇒ UI banner "נתונים לא עדכניים / Stale data" with age; live pulsing indicators turn off.
- Verified-done requires evidence text; claimed-done without evidence renders amber "לא אומת / Unverified", never green.
- All timestamps ISO with timezone; UI formats he-IL / en-US per language toggle.
