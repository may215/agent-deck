# Software Factory — safe slices

Offline, zero-dependency coordination core + free-compute scan for the
multi-machine software factory described in `../docs/SOFTWARE-FACTORY.md`.

- `lane-allocator.mjs` — experiment lane allocation first slice: every idea/experiment enters a lane immediately (even tiny, id + project only); **100 lanes** by default (2 protected priority lanes for Meshiv and optiflow with reserved slots + 98 experiment lanes auto-created as needed); protected lanes cannot be removed/downgraded and always outrank experiments; experiments can never consume the reserved slots; per-lane queue (protected priority, lane/job priority, FIFO), exclusive claim with lease token stored only as SHA-256, hard timeout that heartbeats cannot extend (sweep requeues or parks after max attempts), proof-gated `done` reusing `core.verifyProof` (self-report, wrong lease, bad evidence, failed tests and runs longer than the experiment timeout are rejected), per-lane and protected-lane measurement (wait/cycle/execution timing, p95, throughput, tokens/ms, timeout/rejection counters), secret rejection and optional atomic state file. Protects Meshiv and optiflow lanes (`meshiv`, `optiflow`) from experiment load.
- `lane-allocator.test.mjs` — 9 deterministic offline tests (protected lanes + tiny ideas, 100-lane capacity + allocation across all 100, reserved slots/priority, exclusive claim/lock/isolation/token hash, hard timeout sweep, verification gate, measurement, validation/secrets, persistence/reload).
- `operations.mjs` — software factory operating layer: persistent decision inbox (`createDecisionInbox`), persistent searchable company brain (`createCompanyBrain`), read-only observability (`observe`) and structured error envelopes (`errorEnvelope`, `safeRun`).
- `operations.test.mjs` — 7 offline tests covering distribution, queues/verification, error handling, decision inbox, company brain and observability.
- `core.mjs` — machine registry + isolation gate, queue/claim leases with
  fencing tokens and heartbeat, lease-expiry sweep (machine crash), proof gate
  (done only with a verification receipt), token/time/daily budgets, model
  routing by role/quality/cost, secret rejection, audit trail.
- `core.test.mjs` — 12 deterministic offline tests (no network, no servers,
  no real secrets, no commit/push).
- `free-compute.mjs` — free/temporary compute registry (Colab, Kaggle,
  Cloudflare, Oracle, GCP, Azure, AWS, GitHub, Modal, Lightning, HF, etc.)
  with ToS/automation policy, weighted ranking for Agent Deck, and the
  `safe-bench-v1` experiment plan + local dry-run. No signup, no network,
  no secrets.
- `free-compute.test.mjs` — 9 offline tests including Node↔Python digest
  cross-check for the safe experiment.
- `experiments/safe-bench/` — synthetic offline task (`task.py`), safe Kaggle
  metadata template (`REPLACE_WITH_KAGGLE_USERNAME/...`, no internet, private)
  and Hebrew run notes. Cloud run only after Meir's explicit approval.

Checks:

```bash
cd ~/agent-deck && node --test factory/*.test.mjs
cd ~/agent-deck && node --test factory/lane-allocator.test.mjs
cd ~/agent-deck && node factory/free-compute.mjs --dry-run 2000
```

Experiment lane allocator in one line:

```js
const alloc = createLaneAllocator({ machines: [mac], stateFile });
alloc.submit({ id: 'idea-1', project: 'meshiv' }); // enters protected lane immediately
const claim = alloc.claim('mac-control');          // exclusive lease + hard deadline
alloc.complete('mac-control', claim.job.id, claim.leaseToken, receipt, { tokens, ms }); // done only with proof
alloc.sweep();                                     // timeout -> requeue or park
alloc.measure();                                   // per-lane + protected metrics for Agent Deck
```

Full scan and ranking: `../docs/FREE-COMPUTE-SCAN.md`.

Still not included in the lane-allocator first slice: daemon/API, machine probes,
running OpenCode or any agent, Agent Deck UI wiring for the measurement snapshot
(it is a plain read-only object ready for the collector), contacts with
Dell/Hetzner/Cloudflare, signups/accounts, commit/push.
