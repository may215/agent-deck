# Software Factory — safe slices

Offline, zero-dependency coordination core + free-compute scan for the
multi-machine software factory described in `../docs/SOFTWARE-FACTORY.md`.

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
cd ~/agent-deck && node factory/free-compute.mjs --dry-run 2000
```

Full scan and ranking: `../docs/FREE-COMPUTE-SCAN.md`.

Still not included: daemon/API, machine probes, running OpenCode or any agent,
contacts with Dell/Hetzner/Cloudflare, signups/accounts. The factory modules are
tracked and tested in Git.
