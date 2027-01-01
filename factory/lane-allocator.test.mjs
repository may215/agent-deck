// Offline tests for Software Factory experiment lane allocation (first slice).
// Run: cd ~/agent-deck && node --test factory/lane-allocator.test.mjs
// No network, no servers, no real secrets, no commit/push.

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FactoryError } from './core.mjs';
import {
  createLaneAllocator,
  LANE_ALLOCATOR_VERSION,
  MAX_LANES,
  PROTECTED_LANE_DEFS,
} from './lane-allocator.mjs';

const T0 = 1_800_000_000_000;
const MAC = { id: 'mac-control', kind: 'mac', roles: ['worker', 'builder'], isolation: 'worktree', isolationVerified: true };
const DELL = { id: 'dell-2', kind: 'linux', roles: ['worker', 'builder'], isolation: 'container', isolationVerified: true, gpuVramGb: 2 };
const UNSAFE = { id: 'unsafe-vps', kind: 'vps', roles: ['worker', 'builder'], isolation: 'none', isolationVerified: false };
const hasCode = (code) => (e) => e instanceof FactoryError && e.code === code;
const sha = (c) => c.repeat(64);

function tempFile(name) {
  return join(mkdtempSync(join(tmpdir(), 'factory-lanes-')), name);
}

function makeAlloc(extra = {}) {
  let now = T0;
  const allocator = createLaneAllocator({
    now: () => now,
    machines: [MAC, DELL, UNSAFE],
    ...extra,
  });
  return {
    allocator,
    clock: () => now,
    advance: (ms) => { now += ms; },
  };
}

function proofFor(claim, extra = {}) {
  const t = claim.lease.claimedAt;
  return {
    jobId: claim.job.id,
    machineId: claim.lease.holder,
    leaseToken: claim.leaseToken,
    command: 'node --test factory/lane-allocator.test.mjs',
    exitCode: 0,
    startedAt: t + 10,
    finishedAt: t + 20,
    evidence: [{ path: 'factory/lane-allocator.test.mjs', sha256: sha('a') }],
    testCounts: { pass: 1, fail: 0 },
    ...extra,
  };
}

test('protected lanes: Meshiv and optiflow exist, outrank experiments, and tiny ideas enter immediately', () => {
  const { allocator } = makeAlloc();
  const lanes = allocator.listLanes();
  assert.deepEqual(lanes.map((l) => l.id), ['meshiv', 'optiflow']);
  assert.equal(lanes.every((l) => l.protected === true), true);
  assert.equal(PROTECTED_LANE_DEFS.length, 2);
  assert.ok(lanes[0].priority > 100 && lanes[1].priority > 100);
  assert.ok(lanes[0].reservedSlots >= 1 && lanes[1].reservedSlots >= 1);
  assert.equal(MAX_LANES, 100);

  // A tiny experiment (id + project only) is accepted and placed in a lane at once.
  const tiny = allocator.submit({ id: 'tiny-1', project: 'idea-x' });
  assert.equal(tiny.status, 'queued');
  assert.equal(tiny.lane, 'exp-idea-x');
  assert.equal(tiny.protected, false);
  assert.equal(tiny.title, 'tiny-1');
  assert.equal(allocator.getLane('exp-idea-x').protected, false);

  // Meshiv and optiflow projects route to their protected lanes automatically.
  const m = allocator.submit({ id: 'm-1', project: 'meshiv', title: 'Checkout experiment' });
  const o = allocator.submit({ id: 'o-1', project: 'optiflow', idea: 'Pricing experiment' });
  assert.equal(m.lane, 'meshiv');
  assert.equal(m.protected, true);
  assert.equal(m.timeoutMs, lanes[0].defaultTimeoutMs);
  assert.equal(o.lane, 'optiflow');
  assert.equal(o.title, 'Pricing experiment');

  // Protected config cannot be downgraded and explicit lanes auto-create.
  const locked = allocator.ensureLane({ id: 'meshiv', protected: false, priority: 0, reservedSlots: 0 });
  assert.equal(locked.protected, true);
  assert.equal(locked.priority, 1000);
  assert.equal(locked.reservedSlots, 1);
  const custom = allocator.ensureLane({ id: 'exp-custom', title: 'Custom', priority: 50, maxConcurrent: 2, defaultTimeoutMs: 1500 });
  assert.equal(custom.protected, false);
  assert.equal(custom.priority, 50);
  const c = allocator.submit({ id: 'c-1', project: 'p1', lane: 'exp-custom' });
  assert.equal(c.lane, 'exp-custom');
  assert.equal(c.timeoutMs, 1500);
  assert.equal(allocator.listLanes().length, 4);
});

test('supports 100 lanes by default and allocates work across all 100', () => {
  const { allocator } = makeAlloc({ maxConcurrent: 100 });
  for (let i = 1; i <= 98; i++) {
    allocator.submit({ id: `e${i}`, project: `p${i}`, timeoutMs: 10_000 });
  }
  allocator.submit({ id: 'm1', project: 'meshiv', timeoutMs: 10_000 });
  allocator.submit({ id: 'o1', project: 'optiflow', timeoutMs: 10_000 });
  assert.equal(allocator.listLanes().length, 100);
  const m = allocator.measure();
  assert.equal(m.lanes.total, 100);
  assert.equal(m.lanes.protected, 2);
  assert.equal(m.lanes.experiments, 98);
  assert.equal(m.lanes.limit, 100);

  // The 100th lane is full: another experiment/lane is refused, protected lanes stay.
  assert.throws(() => allocator.submit({ id: 'e99', project: 'p99' }), hasCode('lane_limit_reached'));
  assert.throws(() => allocator.ensureLane('exp-one-more'), hasCode('lane_limit_reached'));
  assert.equal(allocator.getLane('meshiv').protected, true);
  assert.equal(allocator.getLane('optiflow').protected, true);

  const claimedLanes = [];
  for (let i = 0; i < 100; i++) {
    const c = allocator.claim('mac-control');
    assert.equal(c.ok, true, `claim ${i + 1} should succeed`);
    claimedLanes.push(c.job.lane);
  }
  assert.equal(new Set(claimedLanes).size, 100);
  assert.ok(claimedLanes.includes('meshiv'));
  assert.ok(claimedLanes.includes('optiflow'));
  assert.deepEqual(allocator.claim('mac-control'), { ok: false, code: 'capacity_full' });
  const after = allocator.measure();
  assert.equal(after.slots.active, 100);
  assert.equal(after.slots.free, 0);
  assert.equal(after.queue.running, 100);
});

test('protected priority outranks experiments and reserved slots stay free for Meshiv/optiflow', () => {
  // Priority: protected lanes win even when experiments were submitted earlier with high priority.
  const p = makeAlloc({ maxConcurrent: 4 });
  p.allocator.ensureLane({ id: 'hot', priority: 80, maxConcurrent: 4 });
  p.allocator.submit({ id: 'h1', project: 'ph', lane: 'hot', priority: 100, timeoutMs: 10_000 });
  p.advance(1);
  p.allocator.submit({ id: 'e2', project: 'pe', lane: 'exp-pe', priority: 100, timeoutMs: 10_000 });
  p.advance(1);
  p.allocator.submit({ id: 'm1', project: 'meshiv', timeoutMs: 10_000 });
  p.advance(1);
  p.allocator.submit({ id: 'o1', project: 'optiflow', timeoutMs: 10_000 });
  assert.equal(p.allocator.claim('mac-control').job.id, 'm1');
  assert.equal(p.allocator.claim('mac-control').job.id, 'o1');
  assert.equal(p.allocator.claim('mac-control').job.id, 'h1');
  assert.equal(p.allocator.claim('mac-control').job.id, 'e2');
  assert.deepEqual(p.allocator.claim('mac-control'), { ok: false, code: 'capacity_full' });

  // Reserved slots: experiments are capped at maxConcurrent - reservedTotal.
  const r = makeAlloc({ maxConcurrent: 4 });
  for (let i = 1; i <= 4; i++) {
    r.allocator.submit({ id: `x${i}`, project: `px${i}`, timeoutMs: 10_000 });
    r.advance(1);
  }
  assert.equal(r.allocator.claim('mac-control').job.id, 'x1');
  assert.equal(r.allocator.claim('mac-control').job.id, 'x2');
  // Two experiment slots are used. Two total slots are free, but they are reserved.
  assert.deepEqual(r.allocator.claim('mac-control'), { ok: false, code: 'no_eligible_job' });
  let slots = r.allocator.measure().slots;
  assert.equal(slots.active, 2);
  assert.equal(slots.experimentActive, 2);
  assert.equal(slots.free, 2);
  assert.equal(slots.reservedTotal, 2);
  assert.equal(slots.experimentCap, 2);

  // A protected experiment arrives and claims immediately into a reserved slot.
  r.allocator.submit({ id: 'm-reserved', project: 'meshiv', timeoutMs: 10_000 });
  assert.equal(r.allocator.claim('mac-control').job.id, 'm-reserved');
  r.allocator.submit({ id: 'o-reserved', project: 'optiflow', timeoutMs: 10_000 });
  assert.equal(r.allocator.claim('mac-control').job.id, 'o-reserved');
  slots = r.allocator.measure().slots;
  assert.equal(slots.active, 4);
  assert.equal(slots.protectedActive, 2);
  assert.equal(slots.experimentActive, 2);
  assert.deepEqual(r.allocator.claim('mac-control'), { ok: false, code: 'capacity_full' });
});

test('exclusive claim, project lock, lane cap, isolation gate, token hash, heartbeat and snapshot', () => {
  const stateFile = tempFile('state.json');
  const { allocator, advance } = makeAlloc({ stateFile });
  assert.throws(() => allocator.claim('ghost'), hasCode('unknown_machine'));
  assert.deepEqual(allocator.claim('unsafe-vps'), { ok: false, code: 'machine_not_eligible' });

  allocator.ensureLane({ id: 'shared-lane', maxConcurrent: 1 });
  allocator.submit({ id: 's1', project: 'p1', lane: 'shared-lane', timeoutMs: 5000 });
  advance(1);
  allocator.submit({ id: 's2', project: 'p2', lane: 'shared-lane', timeoutMs: 5000 });
  advance(1);
  allocator.submit({ id: 'p1-extra', project: 'p1', lane: 'exp-p1-extra', timeoutMs: 5000 });
  advance(1);
  assert.equal(allocator.getJob('p1-extra').lane, 'exp-p1-extra');

  const c = allocator.claim('mac-control');
  assert.equal(c.ok, true);
  assert.equal(c.job.id, 's1');
  assert.match(c.leaseToken, /^[a-f0-9]{48}$/);
  assert.equal(c.lease.holder, 'mac-control');
  assert.equal(c.lease.deadlineAt, c.lease.claimedAt + 5000);
  assert.equal(c.lease.remainingMs, 5000);
  assert.equal(c.lease.attempt, 1);

  // Raw token is returned once and never stored; only the hash is in state/snapshot.
  const stateText = readFileSync(stateFile, 'utf8');
  assert.equal(stateText.includes(c.leaseToken), false);
  assert.equal(JSON.parse(stateText).leases.s1.tokenHash, createHash('sha256').update(c.leaseToken).digest('hex'));
  const snap = allocator.snapshot();
  assert.equal(JSON.stringify(snap).includes(c.leaseToken), false);
  assert.equal(snap.leases[0].tokenHash, '[hashed]');
  assert.equal(allocator.getJob('s1').status, 'running');
  assert.equal(allocator.getJob('s1').claimCount, 1);

  // Second claimant cannot steal the running project or bypass the lane cap.
  assert.deepEqual(allocator.claim('dell-2'), { ok: false, code: 'no_eligible_job' });

  // Heartbeat requires holder + token and never extends the deadline.
  assert.deepEqual(allocator.heartbeat('dell-2', 's1', c.leaseToken), { ok: false, code: 'not_lease_holder' });
  assert.deepEqual(allocator.heartbeat('mac-control', 's1', '0'.repeat(48)), { ok: false, code: 'bad_lease_token' });
  const hb = allocator.heartbeat('mac-control', 's1', c.leaseToken);
  assert.equal(hb.ok, true);
  assert.equal(hb.lease.deadlineAt, c.lease.deadlineAt);
  assert.equal(hb.lease.remainingMs, 5000);
  advance(1000);
  const hb2 = allocator.heartbeat('mac-control', 's1', c.leaseToken);
  assert.equal(hb2.lease.deadlineAt, c.lease.deadlineAt);
  assert.equal(hb2.lease.remainingMs, 4000);

  // Complete s1 with a real receipt, then the lane frees up for s2 and the project lock frees p1-extra.
  advance(4);
  const done = allocator.complete('mac-control', 's1', c.leaseToken, proofFor(c));
  assert.equal(done.ok, true);
  assert.equal(done.status, 'done');
  const next = allocator.claim('dell-2');
  assert.equal(next.ok, true);
  assert.equal(next.job.id, 's2');
  advance(1);
  const third = allocator.claim('mac-control');
  assert.equal(third.ok, true);
  assert.equal(third.job.id, 'p1-extra');
});

test('hard timeout: heartbeat cannot extend deadline, sweep requeues then parks, maxAttempts=1 parks', () => {
  const { allocator, advance } = makeAlloc({ maxConcurrent: 4 });
  allocator.submit({ id: 'timeout-1', project: 'pa', timeoutMs: 1000, maxAttempts: 2 });
  const c1 = allocator.claim('mac-control');
  assert.equal(c1.job.id, 'timeout-1');
  assert.equal(c1.lease.deadlineAt, T0 + 1000);
  advance(600);
  const hb = allocator.heartbeat('mac-control', 'timeout-1', c1.leaseToken);
  assert.equal(hb.ok, true);
  assert.equal(hb.lease.remainingMs, 400);
  assert.equal(hb.lease.deadlineAt, T0 + 1000);
  advance(401); // past the deadline while heartbeating
  assert.deepEqual(allocator.heartbeat('mac-control', 'timeout-1', c1.leaseToken), { ok: false, code: 'lease_expired' });
  const swept1 = allocator.sweep();
  assert.deepEqual(swept1, [{ jobId: 'timeout-1', lane: 'exp-pa', action: 'requeued', attempt: 1, reason: 'timeout' }]);
  assert.equal(allocator.getJob('timeout-1').status, 'queued');
  assert.equal(allocator.getJob('timeout-1').timeouts, 1);
  assert.deepEqual(allocator.complete('mac-control', 'timeout-1', c1.leaseToken, proofFor(c1)), { ok: false, code: 'no_active_lease' });

  // Second attempt gets a fresh deadline; missing it parks the experiment.
  const c2 = allocator.claim('mac-control');
  assert.equal(c2.ok, true);
  assert.equal(c2.job.id, 'timeout-1');
  assert.equal(c2.lease.attempt, 2);
  assert.equal(c2.lease.deadlineAt, allocator.snapshot().at + 1000);
  advance(1001);
  // Late completion at the deadline is refused before proof verification.
  assert.deepEqual(allocator.complete('mac-control', 'timeout-1', c2.leaseToken, proofFor(c2)), { ok: false, code: 'lease_expired' });
  assert.equal(allocator.getJob('timeout-1').status, 'running');
  const swept2 = allocator.sweep();
  assert.equal(swept2.length, 1);
  assert.equal(swept2[0].action, 'parked');
  assert.equal(swept2[0].reason, 'timeout_max_attempts');
  assert.equal(allocator.getJob('timeout-1').status, 'parked');
  assert.equal(allocator.getJob('timeout-1').parkedReason, 'timeout_max_attempts');
  assert.notEqual(allocator.getJob('timeout-1').parkedAt, null);

  // maxAttempts=1 parks on the first timeout.
  allocator.submit({ id: 'single', project: 'pb', timeoutMs: 500, maxAttempts: 1 });
  const s = allocator.claim('mac-control');
  assert.equal(s.job.id, 'single');
  advance(501);
  const swept3 = allocator.sweep();
  assert.equal(swept3[0].action, 'parked');
  assert.equal(allocator.getJob('single').parkedReason, 'timeout_max_attempts');

  const m = allocator.measure();
  assert.equal(m.reliability.timeouts, 3);
  assert.equal(m.reliability.requeues, 1);
  assert.equal(m.reliability.parkedByReason.timeout_max_attempts, 2);
  assert.equal(m.queue.parked, 2);
});

test('verification gate: rejected receipts keep running, valid receipt is done, slow proof rejected', () => {
  const { allocator, advance } = makeAlloc({ maxConcurrent: 4 });
  allocator.submit({ id: 'v1', project: 'proj-v', timeoutMs: 5000, maxAttempts: 2 });
  const c = allocator.claim('mac-control');
  const checkReject = (proof, proofCode) => {
    const r = allocator.complete('mac-control', 'v1', c.leaseToken, proof, { tokens: 1, ms: 1 });
    assert.equal(r.ok, false);
    assert.equal(r.code, 'proof_rejected');
    assert.equal(r.proofCode, proofCode);
    assert.equal(allocator.getJob('v1').status, 'running');
  };
  checkReject(proofFor(c, { selfReported: true }), 'proof_self_reported');
  checkReject(proofFor(c, { leaseToken: '0'.repeat(48) }), 'proof_lease_mismatch');
  checkReject(proofFor(c, { evidence: [{ path: '../outside.txt', sha256: sha('a') }] }), 'proof_bad_evidence');
  checkReject(proofFor(c, { testCounts: { pass: 0, fail: 1 } }), 'proof_tests_failed');
  checkReject(proofFor(c, { command: 'echo done' }), 'proof_not_verification');

  // A verified run longer than the experiment timeout is rejected too.
  advance(5000);
  checkReject(
    proofFor(c, { startedAt: c.lease.claimedAt, finishedAt: c.lease.claimedAt + 5001 }),
    'proof_timeout',
  );
  assert.equal(allocator.getJob('v1').proofRejections, 6);
  assert.equal(allocator.measure().verification.proofRejected, 6);

  const done = allocator.complete('mac-control', 'v1', c.leaseToken, proofFor(c), { tokens: 1200, ms: 900 });
  assert.equal(done.ok, true);
  assert.equal(done.status, 'done');
  assert.equal(done.job.proof.verified, true);
  assert.deepEqual(done.job.usage, { tokens: 1200, ms: 900 });
  assert.equal(done.job.completedAt, T0 + 5000);
  assert.deepEqual(allocator.complete('mac-control', 'v1', c.leaseToken, proofFor(c)), { ok: false, code: 'no_active_lease' });

  const m = allocator.measure();
  assert.equal(m.verification.verifiedDone, 1);
  assert.equal(m.verification.unverifiedDone, 0);
  assert.equal(m.verification.proofRejected, 6);
  assert.equal(m.usage.tokens, 1200);
  assert.equal(m.usage.ms, 900);
  assert.equal(m.reliability.successRate, 1);
});

test('measurement: per-lane, protected lanes, wait/cycle/exec timing, throughput and read-only', () => {
  const { allocator, advance, clock } = makeAlloc({ maxConcurrent: 4 });
  allocator.submit({ id: 'm1', project: 'meshiv', timeoutMs: 10_000 });
  advance(500);
  const cm = allocator.claim('mac-control');
  assert.equal(cm.job.id, 'm1');
  advance(1500);
  assert.equal(allocator.complete('mac-control', 'm1', cm.leaseToken, proofFor(cm), { tokens: 1000, ms: 1000 }).status, 'done');

  allocator.submit({ id: 'o1', project: 'optiflow', timeoutMs: 10_000 });
  advance(200);
  const co = allocator.claim('mac-control');
  assert.equal(co.job.id, 'o1');
  advance(300);
  assert.equal(allocator.complete('mac-control', 'o1', co.leaseToken, proofFor(co), { tokens: 500, ms: 300 }).status, 'done');

  allocator.submit({ id: 'e1', project: 'idea', timeoutMs: 10_000 });
  advance(1000);
  const ce = allocator.claim('mac-control');
  assert.equal(ce.job.id, 'e1');
  advance(400);
  assert.equal(allocator.complete('mac-control', 'e1', ce.leaseToken, proofFor(ce), { tokens: 200, ms: 400 }).status, 'done');

  allocator.submit({ id: 'e2', project: 'idea2', timeoutMs: 100, maxAttempts: 1 });
  advance(100);
  const cx = allocator.claim('mac-control');
  assert.equal(cx.job.id, 'e2');
  advance(500);
  assert.equal(allocator.sweep().length, 1);

  const before = JSON.stringify(allocator.snapshot());
  const m = allocator.measure();
  const after = JSON.stringify(allocator.snapshot());
  assert.equal(before, after, 'measure must be read-only');
  assert.equal(m.version, LANE_ALLOCATOR_VERSION);
  assert.equal(m.generatedAt, clock());

  assert.equal(m.lanes.total, 4);
  assert.equal(m.lanes.protected, 2);
  assert.equal(m.lanes.experiments, 2);
  assert.deepEqual(m.queue, { submitted: 4, queued: 0, running: 0, done: 3, parked: 1, depth: 0 });
  assert.deepEqual(m.verification, { verifiedDone: 3, unverifiedDone: 0, proofRejected: 0 });
  assert.equal(m.reliability.successRate, 0.75);
  assert.equal(m.reliability.timeouts, 1);
  assert.equal(m.reliability.requeues, 0);
  assert.deepEqual(m.reliability.parkedByReason, { timeout_max_attempts: 1 });
  assert.equal(m.timing.avgWaitMs, 450);
  assert.equal(m.timing.maxWaitMs, 1000);
  assert.equal(m.timing.avgCycleMs, 1300);
  assert.equal(m.timing.p95CycleMs, 2000);
  assert.equal(m.timing.maxCycleMs, 2000);
  assert.equal(m.timing.avgExecutionMs, 733);
  assert.equal(m.throughput.windowMs, 3_600_000);
  assert.equal(m.throughput.doneInWindow, 3);
  assert.equal(m.throughput.perHour, 3);
  assert.deepEqual(m.usage, { tokens: 1700, ms: 1700 });
  assert.deepEqual(m.slots, {
    total: 4,
    active: 0,
    protectedActive: 0,
    experimentActive: 0,
    reservedTotal: 2,
    experimentCap: 2,
    free: 4,
  });

  assert.equal(m.protectedLanes.meshiv.done, 1);
  assert.equal(m.protectedLanes.meshiv.avgWaitMs, 500);
  assert.equal(m.protectedLanes.meshiv.avgCycleMs, 2000);
  assert.equal(m.protectedLanes.meshiv.tokens, 1000);
  assert.equal(m.protectedLanes.optiflow.done, 1);
  assert.equal(m.protectedLanes.optiflow.avgWaitMs, 200);
  assert.equal(m.protectedLanes.optiflow.avgCycleMs, 500);
  assert.equal(m.protectedLanes.optiflow.tokens, 500);
  assert.equal(m.byLane['exp-idea'].done, 1);
  assert.equal(m.byLane['exp-idea'].avgWaitMs, 1000);
  assert.equal(m.byLane['exp-idea'].avgCycleMs, 1400);
  assert.equal(m.byLane['exp-idea'].tokens, 200);
  assert.equal(m.byLane['exp-idea2'].parked, 1);
  assert.equal(m.byLane['exp-idea2'].timeouts, 1);
  assert.equal(m.byLane['exp-idea2'].avgWaitMs, 100);
  assert.equal(m.byLane['exp-idea2'].avgCycleMs, null);

  // Throughput window is relative to `at`; old completions fall out of the window.
  advance(3_600_001);
  const later = allocator.measure();
  assert.equal(later.throughput.doneInWindow, 0);
  assert.equal(later.throughput.perHour, 0);
});

test('validation: safe ids, option bounds and secret rejection', () => {
  assert.throws(() => makeAlloc({ maxConcurrent: 2 }), hasCode('invalid_config'));
  assert.throws(() => makeAlloc({ maxConcurrent: 201 }), hasCode('invalid_config'));
  assert.throws(() => makeAlloc({ maxLanes: 2 }), hasCode('invalid_config'));
  assert.throws(() => makeAlloc({ machines: [MAC, MAC] }), hasCode('duplicate_machine'));

  const { allocator } = makeAlloc();
  assert.throws(() => allocator.submit({ id: 's1', project: 'pa', title: 'token ghp_abcdefghijklmnopqrstuvwxyz' }), hasCode('secret_not_allowed'));
  assert.throws(() => allocator.submit({ id: 's2', project: 'pa', apiKey: 'nope' }), hasCode('secret_not_allowed'));
  assert.throws(() => allocator.submit({ id: 's3', project: 'pa', title: 'Bearer abcdefghijklmnop' }), hasCode('secret_not_allowed'));
  assert.throws(() => allocator.submit({ id: 'Bad Id', project: 'pa' }), hasCode('invalid_experiment'));
  assert.throws(() => allocator.submit({ id: 'bad2', project: 'Bad Project' }), hasCode('invalid_experiment'));
  assert.throws(() => allocator.submit({ id: 'bad3', project: 'pa', lane: 'Bad Lane!' }), hasCode('invalid_experiment'));
  assert.throws(() => allocator.submit({ id: 'bad4', project: 'pa', timeoutMs: 0 }), hasCode('invalid_experiment'));
  assert.throws(() => allocator.submit({ id: 'bad5', project: 'pa', maxAttempts: 9 }), hasCode('invalid_experiment'));
  assert.throws(() => allocator.submit({ id: 'bad6', project: 'pa', priority: 500 }), hasCode('invalid_experiment'));
  assert.throws(() => allocator.submit({ id: 'bad7', project: 'pa', title: '   ' }), hasCode('invalid_experiment'));

  const ok = allocator.submit({ id: 'ok', project: 'pa' });
  assert.equal(ok.status, 'queued');
  assert.throws(() => allocator.submit({ id: 'ok', project: 'pa' }), hasCode('duplicate_experiment'));

  assert.throws(() => allocator.ensureLane('Bad Lane'), hasCode('invalid_lane'));
  assert.throws(() => allocator.ensureLane({ id: 'lane-p', priority: 101 }), hasCode('invalid_lane'));
  assert.throws(() => allocator.ensureLane({ id: 'lane-c', maxConcurrent: 11 }), hasCode('invalid_lane'));
  assert.throws(() => allocator.ensureLane({ id: 'lane-t', defaultTimeoutMs: 0 }), hasCode('invalid_lane'));
  assert.throws(() => allocator.ensureLane({ id: 'lane-s', token: 'x' }), hasCode('secret_not_allowed'));
  assert.throws(() => allocator.submit({ id: 'x1', project: 'pa', payload: { password: 'x' } }), hasCode('secret_not_allowed'));
});

test('persistence: state file stores hashes only, reload keeps lanes/lease/audit, corrupt or secret state ignored', () => {
  const stateFile = tempFile('lanes-state.json');
  const { allocator, advance, clock } = makeAlloc({ stateFile });
  allocator.submit({ id: 'm1', project: 'meshiv', timeoutMs: 10_000 });
  allocator.submit({ id: 'e1', project: 'idea', timeoutMs: 10_000 });
  const c = allocator.claim('mac-control');
  assert.equal(c.job.id, 'm1');
  const raw = readFileSync(stateFile, 'utf8');
  assert.equal(raw.includes(c.leaseToken), false);
  const parsed = JSON.parse(raw);
  assert.equal(parsed.version, LANE_ALLOCATOR_VERSION);
  assert.equal(parsed.leases.m1.tokenHash, createHash('sha256').update(c.leaseToken).digest('hex'));

  advance(500);
  const reloaded = createLaneAllocator({
    stateFile,
    machines: [MAC, DELL, UNSAFE],
    now: clock,
  });
  assert.equal(reloaded.getLane('meshiv').protected, true);
  assert.equal(reloaded.getLane('optiflow').protected, true);
  assert.equal(reloaded.getLane('exp-idea').id, 'exp-idea');
  assert.equal(reloaded.getJob('m1').status, 'running');
  assert.equal(reloaded.getJob('e1').status, 'queued');
  const hb = reloaded.heartbeat('mac-control', 'm1', c.leaseToken);
  assert.equal(hb.ok, true);
  const done = reloaded.complete('mac-control', 'm1', c.leaseToken, proofFor(c), { tokens: 10, ms: 20 });
  assert.equal(done.ok, true);
  assert.equal(done.status, 'done');
  assert.equal(reloaded.measure().protectedLanes.meshiv.done, 1);
  assert.ok(reloaded.snapshot().audit.some((a) => a.type === 'experiment_done'));
  assert.equal(readFileSync(stateFile, 'utf8').includes(c.leaseToken), false);

  // Corrupt state is ignored safely.
  writeFileSync(stateFile, '{not json');
  const fresh = createLaneAllocator({ stateFile, machines: [MAC], now: () => T0 });
  assert.deepEqual(fresh.listLanes().map((l) => l.id), ['meshiv', 'optiflow']);
  assert.equal(fresh.getJob('m1'), null);

  // A state file containing a secret-looking value is ignored, never loaded.
  writeFileSync(
    stateFile,
    JSON.stringify({
      version: LANE_ALLOCATOR_VERSION,
      fenceSeq: 0,
      lanes: {},
      jobs: { x: { id: 'x', title: 'sk-abcdefghijklmnopqrstuvwxyz' } },
      leases: {},
      metrics: {},
      audit: [],
    }),
  );
  const cleaned = createLaneAllocator({ stateFile, machines: [MAC], now: () => T0 });
  assert.equal(cleaned.getJob('x'), null);
  assert.deepEqual(cleaned.listLanes().map((l) => l.id), ['meshiv', 'optiflow']);
});
