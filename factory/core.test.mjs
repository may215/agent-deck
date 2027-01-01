// Offline tests for the Software Factory first safe slice.
// Run: cd ~/agent-deck && node --test factory/core.test.mjs
// No network, no servers, no secrets, no commit/push.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createFactory,
  validateMachine,
  verifyProof,
  routeModel,
  findSecret,
  REFERENCE_PROVIDERS,
  FactoryError,
} from './core.mjs';

const T0 = 1_800_000_000_000; // fixed deterministic clock
const HOUR = 3600_000;

const MAC = { id: 'mac-control', kind: 'mac', roles: ['control', 'worker', 'builder', 'scout', 'grepper'], isolation: 'worktree', isolationVerified: true };
const DELL = { id: 'dell-2', kind: 'linux', roles: ['worker', 'builder', 'scout', 'grepper'], isolation: 'container', isolationVerified: true, gpuVramGb: 2 };
const UNSAFE = { id: 'hetzner-prod', kind: 'vps', roles: ['worker', 'builder'], isolation: 'none', isolationVerified: false };

function makeFactory(extra = {}) {
  let now = T0;
  const factory = createFactory({
    machines: [MAC, DELL, UNSAFE],
    now: () => now,
    ...extra,
  });
  return { factory, setNow: (v) => { now = v; }, advance: (ms) => { now += ms; } };
}

const job = (id, project = 'proj-a', extra = {}) => ({
  id,
  project,
  role: 'builder',
  tokenBudget: 100000,
  timeBudgetMs: 30 * 60_000,
  maxAttempts: 2,
  ...extra,
});

const sha = (c) => c.repeat(64);
function proofFor(claim, extra = {}) {
  return {
    jobId: claim.job.id,
    machineId: claim.lease.holder,
    leaseToken: claim.leaseToken,
    command: 'node --test factory/core.test.mjs',
    exitCode: 0,
    startedAt: T0 + 1000,
    finishedAt: T0 + 2000,
    evidence: [{ path: 'reports/test-output.txt', sha256: sha('a') }],
    testCounts: { pass: 12, fail: 0 },
    ...extra,
  };
}

test('registry: validates machines and rejects secret fields', () => {
  const m = validateMachine({ ...DELL, notes: 'gpu 2GB' });
  assert.equal(m.isolationVerified, true);
  const hasCode = (code) => (e) => e instanceof FactoryError && e.code === code;
  assert.throws(() => validateMachine({ ...DELL, id: 'Bad Id!' }), hasCode('invalid_machine'));
  assert.throws(() => validateMachine({ ...DELL, kind: 'toaster' }), hasCode('invalid_machine'));
  assert.throws(() => validateMachine({ ...DELL, apiKey: 'nope' }), hasCode('secret_not_allowed'));
  assert.throws(() => validateMachine({ ...DELL, notes: 'Bearer abcdefghijklmnop' }), hasCode('secret_not_allowed'));
  assert.equal(findSecret({ tokenBudget: 10, tokens: 5, estTokens: 3, maxContext: 9000 }), null);
});

test('isolation gate: unverified/isolated-none machine can never claim', () => {
  const { factory } = makeFactory();
  factory.enqueue(job('j1'));
  const denied = factory.claim('hetzner-prod');
  assert.deepEqual(denied, { ok: false, code: 'machine_not_eligible' });
  assert.equal(factory.getJob('j1').status, 'queued');
  // A machine with the worker role but isolationVerified=false is also denied.
  const f2 = createFactory({ machines: [{ ...MAC, id: 'm2', isolationVerified: false }], now: () => T0 });
  f2.enqueue(job('j2'));
  assert.equal(f2.claim('m2').code, 'machine_not_eligible');
});

test('enqueue rejects secret-like job payloads and duplicate ids', () => {
  const { factory } = makeFactory();
  const hasCode = (code) => (e) => e instanceof FactoryError && e.code === code;
  assert.throws(() => factory.enqueue(job('s1', 'proj-a', { payload: { token: 'x' } })), hasCode('secret_not_allowed'));
  assert.throws(() => factory.enqueue(job('s2', 'proj-a', { payload: { note: 'ghp_abcdefghijklmnopqrstuvwxyz' } })), hasCode('secret_not_allowed'));
  factory.enqueue(job('d1'));
  assert.throws(() => factory.enqueue(job('d1')), hasCode('duplicate_job'));
});

test('claim: exclusive lease, one active job per project, priority + FIFO', () => {
  const { factory } = makeFactory();
  factory.enqueue(job('p-low', 'proj-a', { priority: 0 }));
  factory.enqueue(job('p-high', 'proj-a', { priority: 5 }));
  factory.enqueue(job('other-proj', 'proj-b'));
  const a = factory.claim('mac-control');
  assert.equal(a.ok, true);
  assert.equal(a.job.id, 'p-high');
  // proj-a is locked, so the next claim from another machine gets proj-b only.
  const b = factory.claim('dell-2');
  assert.equal(b.ok, true);
  assert.equal(b.job.id, 'other-proj');
  // Both projects are active now: nothing left to claim, even on the Mac.
  assert.deepEqual(factory.claim('mac-control'), { ok: false, code: 'no_eligible_job' });
  // A second machine cannot steal a running project's job.
  assert.equal(factory.getJob('p-high').status, 'running');
  assert.equal(factory.getJob('p-low').status, 'queued');
});

test('lease token: raw token returned once, stored only as hash, persisted state has no raw token', () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-'));
  const stateFile = join(dir, 'factory-state.json');
  const { factory } = makeFactory({ stateFile });
  factory.enqueue(job('t1'));
  const c = factory.claim('dell-2');
  assert.equal(c.ok, true);
  assert.match(c.leaseToken, /^[a-f0-9]{48}$/);
  const snap = factory.snapshot();
  assert.equal(JSON.stringify(snap).includes(c.leaseToken), false);
  assert.equal(factory.getJob('t1').leaseTokenHash, '[hashed]');
  assert.equal(existsSync(stateFile), true);
  const saved = readFileSync(stateFile, 'utf8');
  assert.equal(saved.includes(c.leaseToken), false);
  assert.equal(JSON.parse(saved).leases.t1.tokenHash.length, 64);
});

test('heartbeat: extends lease only for the holder with the right token', () => {
  let now = T0;
  const f = createFactory({ machines: [MAC, DELL], now: () => now });
  f.enqueue(job('h1'));
  const c = f.claim('dell-2');
  now += 20_000;
  assert.deepEqual(f.heartbeat('mac-control', 'h1', c.leaseToken), { ok: false, code: 'not_lease_holder' });
  assert.deepEqual(f.heartbeat('dell-2', 'h1', 'deadbeef'), { ok: false, code: 'bad_lease_token' });
  const beat = f.heartbeat('dell-2', 'h1', c.leaseToken);
  assert.equal(beat.ok, true);
  assert.equal(beat.lease.expiresAt, now + 30_000);
  now += 25_000;
  assert.deepEqual(f.sweep(now), []); // still alive thanks to heartbeat
  now += 6_000;
  assert.equal(f.sweep(now).length, 1); // silent past lease -> requeued
  assert.equal(f.getJob('h1').status, 'queued');
  assert.equal(f.getJob('h1').attempts, 1);
});

test('machine failure: silent worker loses lease, second machine reclaims and proves done', () => {
  const { factory, advance } = makeFactory();
  factory.enqueue(job('failover', 'proj-a'));
  const a = factory.claim('mac-control');
  assert.equal(a.ok, true);
  advance(10_000);
  assert.equal(factory.heartbeat('mac-control', 'failover', a.leaseToken).ok, true);
  // Mac dies: no more heartbeats. Its old token is now useless.
  advance(31_000);
  const swept = factory.sweep();
  assert.deepEqual(swept, [{ jobId: 'failover', action: 'requeued', attempt: 1 }]);
  assert.equal(factory.getJob('failover').status, 'queued');
  const b = factory.claim('dell-2');
  assert.equal(b.ok, true);
  assert.equal(b.job.id, 'failover');
  assert.notEqual(b.leaseToken, a.leaseToken);
  // Old holder can neither heartbeat nor complete with the old token.
  assert.equal(factory.heartbeat('mac-control', 'failover', a.leaseToken).ok, false);
  const stale = factory.complete('mac-control', 'failover', a.leaseToken, proofFor(a, { leaseToken: a.leaseToken }));
  assert.equal(stale.ok, false);
  // New holder completes with a real verification receipt.
  const done = factory.complete('dell-2', 'failover', b.leaseToken, proofFor(b), { tokens: 5000, ms: 60000, providerId: 'alibaba' });
  assert.equal(done.ok, true);
  assert.equal(done.status, 'done');
  assert.equal(factory.getJob('failover').attempts, 2);
  assert.equal(factory.getJob('failover').proof.verified, true);
});

test('max attempts: repeated lease failures park the card instead of looping forever', () => {
  const { factory, advance } = makeFactory();
  factory.enqueue(job('flaky', 'proj-a', { maxAttempts: 2 }));
  factory.claim('dell-2');
  advance(31_000);
  assert.equal(factory.sweep()[0].action, 'requeued');
  factory.claim('dell-2');
  advance(31_000);
  const swept = factory.sweep();
  assert.deepEqual(swept, [{ jobId: 'flaky', action: 'parked', attempt: 2 }]);
  const j = factory.getJob('flaky');
  assert.equal(j.status, 'parked');
  assert.equal(j.parkedReason, 'lease_expired_max_attempts');
  assert.equal(factory.claim('mac-control').ok, false);
});

test('proof gate: done requires a valid receipt, never a self-report', () => {
  const { factory, advance } = makeFactory();
  factory.enqueue(job('pr1'));
  const c = factory.claim('dell-2');
  advance(1000);
  const base = proofFor(c);
  const cases = [
    [undefined, 'proof_missing'],
    [{ ...base, selfReported: true }, 'proof_self_reported'],
    [{ ...base, jobId: 'other' }, 'proof_job_mismatch'],
    [{ ...base, machineId: 'mac-control' }, 'proof_machine_mismatch'],
    [{ ...base, leaseToken: 'wrong' }, 'proof_lease_mismatch'],
    [{ ...base, command: 'echo done' }, 'proof_not_verification'],
    [{ ...base, exitCode: 1 }, 'proof_nonzero_exit'],
    [{ ...base, finishedAt: base.startedAt - 1 }, 'proof_bad_times'],
    [{ ...base, evidence: [] }, 'proof_no_evidence'],
    [{ ...base, evidence: [{ path: '../secret.txt', sha256: sha('b') }] }, 'proof_bad_evidence'],
    [{ ...base, evidence: [{ path: '/etc/passwd', sha256: sha('b') }] }, 'proof_bad_evidence'],
    [{ ...base, testCounts: { pass: 3, fail: 1 } }, 'proof_tests_failed'],
    [{ ...base, testCounts: { pass: 0, fail: 0 } }, 'proof_tests_failed'],
  ];
  for (const [bad, code] of cases) {
    const r = factory.complete('dell-2', 'pr1', c.leaseToken, bad, { tokens: 1000, ms: 1000 });
    assert.equal(r.ok, false, `expected reject for ${code}`);
    assert.equal(r.proofCode, code, `wrong code for ${code}: ${r.proofCode}`);
  }
  assert.equal(factory.getJob('pr1').status, 'running'); // untouched by rejected receipts
  const ok = factory.complete('dell-2', 'pr1', c.leaseToken, base, { tokens: 1000, ms: 1000 });
  assert.equal(ok.status, 'done');
  assert.equal(verifyProof(base, { jobId: 'pr1', machineId: 'dell-2', leaseTokenHash: 'x', now: T0 }).ok, false);
});

test('budgets: over-budget job parks with proof kept; daily budget stops claiming', () => {
  const { factory, advance } = makeFactory({ dailyBudgets: { tokensByProject: { 'proj-a': 20000 } } });
  factory.enqueue(job('big', 'proj-a', { tokenBudget: 1000 }));
  let c = factory.claim('dell-2');
  advance(1000);
  let r = factory.complete('dell-2', 'big', c.leaseToken, proofFor(c), { tokens: 5000, ms: 60000 });
  assert.equal(r.status, 'parked');
  assert.equal(r.parkedReason, 'budget_exceeded');
  assert.equal(factory.getJob('big').proof.verified, true);

  // Daily project budget (20000) already has 5000; a job that pushes over gets parked too.
  factory.enqueue(job('next', 'proj-a', { tokenBudget: 50000, maxAttempts: 1 }));
  c = factory.claim('dell-2');
  advance(1000);
  r = factory.complete('dell-2', 'next', c.leaseToken, proofFor(c, { startedAt: T0 + 2000, finishedAt: T0 + 2500 }), { tokens: 20000, ms: 1000 });
  assert.equal(r.status, 'parked');
  assert.equal(r.parkedReason, 'daily_budget_exceeded');
  // Budget exhausted -> queued work for that project is not claimed.
  factory.enqueue(job('blocked', 'proj-a'));
  assert.deepEqual(factory.claim('dell-2'), { ok: false, code: 'no_eligible_job' });
  // Another project still runs.
  factory.enqueue(job('other', 'proj-b'));
  assert.equal(factory.claim('dell-2').ok, true);
});

test('model routing: trusted roles need paid quality, scouts prefer free, quota falls back', () => {
  const builder = routeModel(REFERENCE_PROVIDERS, { role: 'builder', estTokens: 20000 }, { now: T0 });
  assert.equal(builder.ok, true);
  assert.equal(builder.providerId, 'alibaba');
  assert.equal(builder.tier, 'premium');
  assert.equal(builder.model, 'deepseek-v4.1-flash-1214');

  const scout = routeModel(REFERENCE_PROVIDERS, { role: 'scout', estTokens: 2000 });
  assert.equal(scout.ok, true);
  assert.equal(scout.tier, 'free');
  assert.equal(scout.reason, 'free_first_for_exploration');
  assert.ok(scout.fallbacks.length >= 1);

  // Free quota exhausted for first free provider -> picks next free provider.
  const second = routeModel(REFERENCE_PROVIDERS, { role: 'scout', estTokens: 2000, usedByProvider: { 'opencode-free': 499000 } });
  assert.equal(second.ok, true);
  assert.notEqual(second.providerId, 'opencode-free');

  // No paid route under tiny budget -> no_route (never silently uses a free model for builder).
  const poor = routeModel(REFERENCE_PROVIDERS, { role: 'builder', estTokens: 20000, budgetRemainingTokens: 0 });
  assert.equal(poor.ok, false);
  assert.equal(poor.code, 'no_route');

  // Free provider explicitly limited to scout/grepper cannot serve builder.
  const noBuilder = routeModel([REFERENCE_PROVIDERS[1]], { role: 'builder', estTokens: 2000 });
  assert.equal(noBuilder.ok, false);
});

test('audit trail records the lifecycle without leaking lease tokens', () => {
  const { factory, advance } = makeFactory();
  factory.enqueue(job('aud1'));
  const c = factory.claim('dell-2');
  advance(1000);
  factory.heartbeat('dell-2', 'aud1', c.leaseToken);
  factory.complete('dell-2', 'aud1', c.leaseToken, proofFor(c, { startedAt: T0 + 1000, finishedAt: T0 + 1500 }), { tokens: 10, ms: 10 });
  const snap = factory.snapshot();
  const types = snap.audit.map((a) => a.type);
  for (const t of ['job_enqueued', 'job_claimed', 'heartbeat', 'job_done']) assert.ok(types.includes(t), t);
  assert.equal(JSON.stringify(snap).includes(c.leaseToken), false);
  assert.deepEqual(snap.counts, { queued: 0, running: 0, done: 1, parked: 0, cancelled: 0, rejected: 0 });
});
