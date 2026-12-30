# Project isolation guarantees

Agent Deck keeps projects, lanes and hosts isolated across the bridge,
collector and app. This document lists the invariants and the regression
tests that enforce them.

## Bridge (`bridge/queue-runner.mjs`, `bridge/dispatcher.mjs`)

- **Allowed directories**: configured `allowedDirectories` are resolved and
  realpath-normalized at config load. `validateCard` resolves relative/`..`
  segments and realpath (when the path exists) before the membership check, so
  path traversal and symlinks pointing outside the allowed directories are
  rejected with `directory_not_allowed`.
- **Project identity**: the project of every card outcome (state rejected
  entries, reports, lane outbox, queue outbox, waiting payloads) is always the
  basename of the resolved card directory. Raw `card.project` is never trusted
  and never overrides it. The dispatcher also routes only by directory basename
  (`projectLanes`) or an explicit configured lane.
- **Lane files**: lane file overrides must be safe basenames (no separators,
  `..`, drive prefixes) and are collision-checked across lanes. Any file
  claimed by two lanes (queue/inbox/outbox/queue-outbox/state/legacyState/STOP)
  falls back to the lane's derived defaults so two lanes never share files.
- **Locks**: a shared per-resolved-directory lock (`locks/dir-<hash>.lock`)
  prevents a card for project A from running in or locking project B's
  directory (and prevents two lanes from running the same directory at once).
  Waiting cards are reported (`directory_locked`, `blocked_by`) and stay
  pending; no cross-project state/STOP/queue bleed.
- **STOP**: global STOP stops all lanes, lane STOP stops only that lane; STOP
  files are never deleted.

## Collector (`collector/src/collector.js`, `collector/src/remoteHosts.js`)

- **Project identity**: when a card/session/report/outbox entry has a
  `directory` string (session: `location.directory`), `project` is
  `basename(directory)` and raw `project` cannot spoof another project. Raw
  `project ?? null` is used only when no directory is present.
- **Configured lane files only**: only queue/inbox/outbox/state/STOP files of
  configured lanes (default `main`/`side`) are read. Arbitrary
  `queue-<x>.json` files are never discovered. Reports count per configured
  lane prefix; unknown prefixes stay `unlabeled`.
- **Remote hosts**: opt-in only, allowlisted endpoints, tokens only from env.
  Remote cards/sessions carry `hostId`; on id collision local entries always
  win and the remote copy is skipped and counted (`remoteSkipped`,
  `host.skipped`). Remote-supplied `hostId` is overwritten with the configured
  host id. Secrets are redacted in both local and remote sources.

## App (`app/src/lib/collectorAdapter.ts`, `app/src/lib/queueCounts.ts`)

- **Exact mapping**: `lane`, `project` and `hostId` are preserved per card and
  session; missing/unsafe lanes become `null` and are never coerced to
  `main`/`side`, and missing project/hostId is never fabricated.
- **Lane buckets**: `deriveLaneCounts` / `deriveSnapshotLaneCounts` exclude
  `null`/unknown/unsafe lanes from every bucket; per-lane counts reconcile
  exactly with the cards carrying that lane.
- **Lane filter and summaries**: `filterQueueCards` with `laneFilter` shows
  only that lane's cards; each `LaneSummary` (queueId, reports, stop, outbox
  state, counts) comes from its own lane only. Custom lane labels stay raw;
  `main`/`side` stay localized.

## Threat cases covered

| Threat | Covered by |
| --- | --- |
| Path traversal `../` outside allowed dirs | bridge `validateCard` + dispatcher |
| Symlink inside allowed dir pointing outside | bridge `validateCard` realpath |
| Spoofed `card.project` / raw `project` | bridge reports/outbox/state, collector normalize, dispatcher routing |
| Lane file escape (`../`, abs path) or cross-lane collision | bridge + collector `normalizeLanes` |
| Cross-project / cross-lane directory lock | bridge per-resolved-directory lock |
| Unconfigured queue file discovery | collector reads configured lane files only |
| Unknown-prefix report mislabeling | collector reports `unlabeled` |
| Remote host card/session shadowing local | collector merge (local wins, `hostId` kept) |
| Secret leakage local or remote | bridge/collector redaction, collector isolation test |
| Null/unknown lane bucket leakage | app adapter + `deriveLaneCounts` + lane filter |

## Regression tests

- `bridge/isolation.test.mjs` — traversal/symlink, lane collision fallback,
  project identity, two-lane/two-project isolation + shared-dir lock,
  dispatcher refusal.
- `collector/test/isolation.test.js` — directory wins over spoofed project,
  configured lane files only + unlabeled reports, remote same-id local wins +
  `hostId`, secret redaction across local and remote.
- `app/tests/isolation.test.ts` — lane/project/hostId preserved exactly,
  null/unsafe lane bucket exclusion, per-lane count reconciliation and filter
  isolation, custom lane label/summary isolation.
