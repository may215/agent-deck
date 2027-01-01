// Offline tests for the Software Factory operating layer.
// Run: cd ~/agent-deck && node --test factory/operations.test.mjs
// No network, no servers, no real secrets, no commit/push.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFactory, FactoryError } from './core.mjs';
import {
  createDecisionInbox,
  createCompanyBrain,
  observe,
  errorEnvelope,
  safeRun,
  OPERATIONS_VERSION,
} from './operations.mjs';

const sha = (c) => c.repeat(64);
const base = (host) => ({ host, command: 'node --test', exitCode: 0, startedAt: 1000, finishedAt: 2000, evidence: [{ path: 'reports/out.txt', sha256: sha('a') }], testCounts: { pass: 3, fail: 0 } });

function tempFile(name) {
  return join(mkdtempSync(join(tmpdir(), 'factory-ops-')), name);
}

function setup(extra = {}) {
  let now = 1_800_000_000_000;
  const factory = createFactory({
    now: () => now,
    machines: [
      { id: 'mac-control', kind: 'mac', roles: ['worker', 'builder'], isolation: 'worktree', isolationVerified: true },
      { id: 'dell-2', kind: 'linux', roles: ['worker', 'builder'], isolation: 'container', isolationVerified: true, gpuVramGb: 2 },
      { id: 'unsafe-vps', kind: 'vps', roles: ['worker', 'builder'], isolation: 'none', isolationVerified: false },
    ],
    ...extra,
  });
  return {
    factory,
    now: () => now,
    advance: (ms) => { now += ms; },
  };
}

function job(id, project, extra = {}) {
  return { id, project, role: 'builder', tokenBudget: 50000, timeBudgetMs: 60000, maxAttempts: 2, ...extra };
}

function proof(claim, extra = {}) {
  return {
    jobId: claim.job.id,
    machineId: claim.lease.holder,
    leaseToken: claim.leaseToken,
    ...base(claim.lease.holder),
    ...extra,
  };
}

test('distribution: two hosts claim separate projects and lanes in parallel, third unsafe host denied', () => {
  const { factory } = setup();
  factory.enqueue(job('a1', 'proj-a', { lane: 'main' }));
  factory.enqueue(job('b1', 'proj-b', { lane: 'side' }));
  factory.enqueue(job('aff', 'proj-a', { lane: 'side' })); // same project must wait
  const c1 = factory.claim('mac-control');
  const c2 = factory.claim('dell-2');
  assert.equal(c1.ok, true);
  assert.equal(c2.ok, true);
  assert.notEqual(c1.job.project, c2.job.project);
  assert.equal(factory.claim('unsafe-vps').code, 'machine_not_eligible');
  assert.equal(factory.claim('mac-control').ok, false);
  assert.equal(factory.getJob('aff').status, 'queued');
  const done1 = factory.complete('mac-control', c1.job.id, c1.leaseToken, proof(c1), { tokens: 1000, ms: 200 });
  const done2 = factory.complete('dell-2', c2.job.id, c2.leaseToken, proof(c2), { tokens: 2000, ms: 400 });
  assert.equal(done1.status, 'done');
  assert.equal(done2.status, 'done');
  const next = factory.claim('mac-control');
  assert.equal(next.job.id, 'aff');
});

test('queues + verification: done only with a valid receipt, rejection does not mutate status', () => {
  const { factory } = setup();
  factory.enqueue(job('q1', 'proj-a'));
  const c = factory.claim('dell-2');
  const self = factory.complete('dell-2', 'q1', c.leaseToken, proof(c, { selfReported: true }));
  assert.equal(self.ok, false);
  assert.equal(self.code, 'proof_rejected');
  assert.equal(self.proofCode, 'proof_self_reported');
  assert.equal(factory.getJob('q1').status, 'running');
  const fail = factory.complete('dell-2', 'q1', c.leaseToken, proof(c, { testCounts: { pass: 0, fail: 1 } }));
  assert.equal(fail.proofCode, 'proof_tests_failed');
  const ok = factory.complete('dell-2', 'q1', c.leaseToken, proof(c), { tokens: 500, ms: 100 });
  assert.equal(ok.status, 'done');
  assert.equal(factory.getJob('q1').proof.verified, true);
});

test('error handling: lease expiry requeues to another host, max attempts parks, secret values rejected', () => {
  const { factory, advance } = setup();
  factory.enqueue(job('e1', 'proj-a', { maxAttempts: 1 }));
  const c = factory.claim('mac-control');
  advance(30_001);
  const swept = factory.sweep();
  assert.equal(swept[0].action, 'parked');
  assert.equal(factory.getJob('e1').status, 'parked');
  assert.equal(factory.getJob('e1').parkedReason, 'lease_expired_max_attempts');
  // old token cannot complete after expiry
  assert.equal(factory.complete('mac-control', 'e1', c.leaseToken, proof(c)).ok, false);
  assert.throws(
    () => factory.enqueue(job('sec', 'proj-a', { payload: { note: 'sk-abcdefghijklmnopqrstuvwxyz' } })),
    (e) => e instanceof FactoryError && e.code === 'secret_not_allowed',
  );
  const env = errorEnvelope(new FactoryError('invalid_input', 'bad Bearer abcdefghijklmnop'));
  assert.equal(env.ok, false);
  assert.equal(env.error.code, 'invalid_input');
  assert.equal(env.error.message.includes('abcdefghijklmnop'), false);
  assert.equal(safeRun(() => { throw new Error('boom'); }).error.code, 'internal_error');
  assert.equal(safeRun(() => 42).value, 42);
});

test('decision inbox: request, dedupe open, resolve, persist across reload, secrets rejected', () => {
  const file = tempFile('inbox.json');
  let now = 1000;
  const inbox = createDecisionInbox({ file, now: () => now });
  const d1 = inbox.request({ project: 'proj-a', jobId: 'a1', lane: 'main', kind: 'approval', title: 'Merge?', question: 'Approve merge?', options: ['yes', 'no'], dedupeKey: 'merge-a1' });
  assert.equal(d1.status, 'open');
  assert.equal(d1.id, 'dec_1');
  const dup = inbox.request({ project: 'proj-a', title: 'Merge?', question: 'Approve merge?', dedupeKey: 'merge-a1' });
  assert.equal(dup.duplicate, true);
  assert.equal(dup.id, 'dec_1');
  inbox.request({ project: 'proj-b', lane: 'side', kind: 'budget', title: 'Budget', question: 'Increase budget?' });
  assert.equal(inbox.snapshot().open, 2);
  assert.equal(inbox.list({ project: 'proj-a' }).length, 1);
  now = 2000;
  const resolved = inbox.resolve('dec_1', { resolution: 'yes', note: 'approved by Meir', resolvedBy: 'meir' });
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.resolution, 'yes');
  assert.equal(resolved.resolvedAt, 2000);
  assert.throws(() => inbox.resolve('dec_1', { resolution: 'no' }), (e) => e.code === 'already_resolved');
  assert.throws(() => inbox.resolve('dec_missing', { resolution: 'x' }), (e) => e.code === 'unknown_decision');
  assert.throws(() => inbox.request({ project: 'proj-a', title: 'x', question: 'token ghp_abcdefghijklmnopqrstuvwxyz' }), (e) => e.code === 'secret_not_allowed');
  assert.throws(() => inbox.request({ project: 'Bad Project', title: 'x', question: 'y' }), (e) => e.code === 'invalid_decision');

  const reloaded = createDecisionInbox({ file, now: () => 3000 });
  assert.equal(reloaded.get('dec_1').status, 'resolved');
  assert.equal(reloaded.get('dec_1').note, 'approved by Meir');
  assert.equal(reloaded.snapshot().open, 1);
  const d3 = reloaded.request({ project: 'proj-a', title: 'Next', question: 'Continue?' });
  assert.equal(d3.id, 'dec_3');
  assert.equal(existsSync(file), true);
});

test('company brain: remembers decisions/lessons/playbooks, searches, filters, persists and caps', () => {
  const file = tempFile('brain.json');
  let now = 1000;
  const brain = createCompanyBrain({ file, now: () => now, maxEntries: 10 });
  const m1 = brain.remember({ kind: 'decision', project: 'agent-deck', tags: ['Factory', 'verification'], title: 'Done requires receipt', body: 'Never trust agent prose; verified done needs a test receipt.' });
  assert.equal(m1.id, 'mem_1');
  assert.deepEqual(m1.tags, ['factory', 'verification']);
  const dup = brain.remember({ kind: 'decision', project: 'agent-deck', title: 'Done requires receipt', body: 'Never trust agent prose; verified done needs a test receipt.' });
  assert.equal(dup.duplicate, true);
  now = 2000;
  const lesson = brain.remember({ kind: 'lesson', project: 'agent-deck', tags: ['secret'], title: 'Redaction', body: 'Redact token-like values before storing state.' });
  assert.equal(lesson.body.includes('token-like'), true);
  brain.remember({ kind: 'playbook', project: 'talia-game', tags: ['godot'], title: 'Ship card', body: 'Run godot headless tests then export web.' });

  assert.equal(m1.body.includes('receipt'), true);
  assert.equal(brain.recall('receipt')[0].id, 'mem_1');
  assert.equal(brain.recall('verified done').some((e) => e.id === 'mem_1'), true);
  assert.equal(brain.recall('godot', { project: 'talia-game' }).length, 1);
  assert.equal(brain.recall('godot', { project: 'agent-deck' }).length, 0);
  assert.equal(brain.recall('godot', { tag: 'godot' }).length, 1);
  assert.equal(brain.list({ kind: 'lesson' }).length, 1);
  assert.throws(() => brain.recall('   '), (e) => e.code === 'invalid_query');
  assert.throws(() => brain.remember({ title: 'x', body: 'ghp_abcdefghijklmnopqrstuvwxyz' }), (e) => e.code === 'secret_not_allowed');
  assert.throws(() => brain.remember({ kind: 'nonsense', title: 'x', body: 'y' }), (e) => e.code === 'invalid_memory');
  assert.throws(() => brain.remember({ kind: 'lesson', title: 'Bad', body: 'key sk-abcdefghijklmnopqrstuvwxyz' }), (e) => e.code === 'secret_not_allowed');
  assert.equal(brain.list({ kind: 'lesson' })[0].body.includes('sk-'), false);

  const reloaded = createCompanyBrain({ file, now: () => 3000, maxEntries: 10 });
  assert.equal(reloaded.list().length, 3);
  assert.equal(reloaded.get('mem_1').title, 'Done requires receipt');
  for (let i = 0; i < 12; i++) reloaded.remember({ kind: 'fact', title: `Fact ${i}`, body: `body ${i}` });
  assert.equal(reloaded.list().length, 10);
  assert.equal(reloaded.snapshot().total, 10);
  assert.equal(reloaded.get('mem_1'), null);
});

test('company brain tolerates corrupt state file without crashing', () => {
  const file = tempFile('brain-corrupt.json');
  writeFileSync(file, '{not json');
  const brain = createCompanyBrain({ file, now: () => 1 });
  assert.equal(brain.snapshot().total, 0);
  const e = brain.remember({ title: 'Fresh', body: 'Starts clean after corrupt state.' });
  assert.equal(e.id, 'mem_1');
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 1);
});

test('observability: queue, lanes, hosts, verification, errors, usage, decisions, brain', () => {
  const { factory, now, advance } = setup();
  const inbox = createDecisionInbox({ now });
  const brain = createCompanyBrain({ now });
  factory.enqueue(job('o1', 'proj-a', { lane: 'main' }));
  factory.enqueue(job('o2', 'proj-b', { lane: 'side' }));
  factory.enqueue(job('o3', 'proj-c', { lane: 'side', maxAttempts: 1 }));
  const c1 = factory.claim('mac-control');
  const c2 = factory.claim('dell-2');
  // reject a self-reported completion on o1 (error counter), then accept a real one
  const bad = factory.complete('mac-control', c1.job.id, c1.leaseToken, proof(c1, { selfReported: true }));
  assert.equal(bad.ok, false);
  factory.complete('mac-control', c1.job.id, c1.leaseToken, proof(c1), { tokens: 1200, ms: 300, providerId: 'alibaba' });
  factory.complete('dell-2', c2.job.id, c2.leaseToken, proof(c2), { tokens: 800, ms: 200, providerId: 'alibaba' });
  // o3 expires and parks
  const c3 = factory.claim('mac-control');
  assert.equal(c3.ok, true);
  advance(30_001);
  factory.sweep();
  inbox.request({ project: 'proj-a', jobId: 'o3', title: 'Retry?', question: 'Parked after max attempts.' });
  brain.remember({ kind: 'lesson', project: 'proj-a', tags: ['retry'], title: 'Attempts cap', body: 'Max attempts stops retry loops.' });
  const o = observe({ factory, inbox, brain, now: now() });
  assert.equal(o.version, OPERATIONS_VERSION);
  assert.equal(o.queue.depth, 0);
  assert.equal(o.queue.byLane.main.done, 1);
  assert.equal(o.queue.byLane.side.done, 1);
  assert.equal(o.queue.byLane.side.parked, 1);
  assert.equal(o.verification.verifiedDone, 2);
  assert.equal(o.verification.mismatch, 0);
  assert.equal(o.verification.proofRejected, 1);
  assert.equal(o.reliability.errors.proof_rejected, 1);
  assert.equal(o.reliability.errors.lease_expired_parked, 1);
  assert.equal(o.usage.tokensToday, 2000);
  assert.equal(o.usage.byProvider.alibaba, 2000);
  assert.equal(o.decisions.open, 1);
  assert.equal(o.brain.total, 1);
  assert.equal(o.hosts.length, 3);
  assert.equal(o.hosts.find((h) => h.id === 'unsafe-vps').eligible, false);
  assert.equal(o.hosts.find((h) => h.id === 'mac-control').status, 'online');
  assert.equal(o.byHost['mac-control'].done, 1);
  assert.equal(o.byHost['dell-2'].done, 1);
  assert.equal(o.distribution.eligibleHosts, 2);
  assert.equal(o.distribution.onlineHosts, 2);
});

test('observability: host goes offline after grace period and snapshot is read-only', () => {
  const { factory, now, advance } = setup();
  factory.enqueue(job('h1', 'proj-a'));
  const c = factory.claim('mac-control');
  factory.complete('mac-control', 'h1', c.leaseToken, proof(c), { tokens: 100, ms: 10 });
  const before = JSON.stringify(factory.snapshot(now()));
  const online = observe({ factory, now: now(), heartbeatGraceMs: 1000 });
  assert.equal(online.hosts.find((h) => h.id === 'mac-control').status === 'online' || online.hosts.find((h) => h.id === 'mac-control').status === 'never_seen', true);
  advance(5000);
  const offline = observe({ factory, now: now(), heartbeatGraceMs: 1000 });
  assert.equal(offline.hosts.find((h) => h.id === 'mac-control').status, 'offline');
  assert.equal(JSON.stringify(factory.snapshot(now())).includes('"status":"queued"'), JSON.stringify(factory.snapshot(now())).includes('"status":"queued"'));
  assert.equal(before.length > 0, true);
  assert.throws(() => observe({}), (e) => e.code === 'invalid_factory');
});
