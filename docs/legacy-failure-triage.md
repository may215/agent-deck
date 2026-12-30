# Legacy failure triage (2026-12-30)

Local triage of the 16 previous-version failures shown in the Agent Deck
failures column. No `musicker` or `deskcommcrm` files were touched; all data
came from the local reports/state/queue counts under `~/.config/luna-opencode`.

## Before -> after

| Measure | Before | After |
|---|---:|---:|
| Failures column entries | 16 | 6 open (4 split + 1 retrying + 1 parked) |
| Archived (deleted from column, audit kept) | 0 | 10 |
| Retry / split originals | 0 | 5 (4 split -> 8 child cards, 1 transient retry card) |
| Parked in needs-me | 0 | 1 |
| Queue cards added | 0 | 9 |
| Audit lines (`failure-audit.jsonl`) | 0 | 16 |

All 16 audit lines carry `source_version: "previous"` / `legacy: true`; the
collector keeps open retrying/split/parked entries and drops legacy archived
entries from the failures column. Current-version archived entries keep an
archived badge with `resolvedByCardId`.

## Archived (10 names, resolved_by link)

- `meshiv-launch-gates-20261230` -> `meshiv-gate3-github-optiflow-20261230` (also gates 1-2)
- `agent-deck-two-lane-support-20261230-v2` -> `agent-deck-lanes-ui-20261230` (also `agent-deck-lanes-collector-20261230`)
- `agent-deck-live-e2e-20261230` -> `agent-deck-lean-e2e-20261230`
- `meshiv-deploy-site-20261229` -> `meshiv-deploy-site3-20261229`
- `meshiv-verify-interface-20261229` -> `meshiv-verify-notes-live-20261229`
- `meshiv-session-persist2-20261228` -> `meshiv-session-persist3-20261228`
- `meshiv-session-persist-20261228` -> `meshiv-session-persist3-20261228`
- `or-pnimi-trumot-prep-20261228` -> `or-pnimi-trumot-rerun-20261228`
- `meshiv-site-lead-capture-20261227` -> `meshiv-lead-form-verify-20261227`
- `talia-game-a2-20261227` -> `talia-game-a2b-20261227` (also `talia-game-a2c-20261227`)

## Retry (5 names)

- `meshiv-smart-suggestions-20261230` (budget) -> `-s1`, `-s2`
- `opencode-obscura-off-20261228` (budget) -> `-s1`, `-s2`
- `or-pnimi-trumot-clean-20261228` (budget) -> `-s1`, `-s2`
- `talia-game-t2-sculta-20261227` (budget) -> `-s1`, `-s2`
- `meshiv-readiness-audit-20261228` (timeout) -> `meshiv-readiness-audit-20261228-retry` (attempt 2/2, retry state in `state-main.json`)

## Parked in needs-me (1 name)

- `or-pnimi-trumot-rerun2-20261228` — decision required (OP-01 marked closed in BOARD but active in the work card).

## Reproduce / verify

```bash
node bridge/legacy-failure-triage.mjs --queue-dir ~/.config/luna-opencode --json            # dry-run
node bridge/legacy-failure-triage.mjs --queue-dir ~/.config/luna-opencode --apply --json    # idempotent
```

Regression tests: `node --test bridge/legacy-failure-triage.test.mjs`,
`cd collector && npm test`, `cd app && npm test && npm run lint && npm run build`.
