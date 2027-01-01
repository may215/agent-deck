// Tests for the opt-in factory fleet snapshot reader (machine/route/card/status).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot, readFactorySnapshot, FACTORY_SNAPSHOT_MAX_BYTES } from '../src/collector.js';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'collector-factory-'));
}

test('factory snapshot: off by default keeps snapshot shape unchanged', async () => {
  const dir = tmp();
  const snap = await collectSnapshot({ queueDir: dir, now: new Date('2027-01-01T10:00:00Z') });
  assert.equal('factory' in snap, false);
});

test('factory snapshot: allowlisted machine/route/card/status, redacted and bounded', async () => {
  const dir = tmp();
  const file = join(dir, 'factory-snapshot.json');
  const raw = {
    fleetVersion: 1,
    coordinatorVersion: '1.0.0',
    generatedAt: '2027-01-01T10:00:00.000Z',
    secret: 'should-not-leak',
    counts: { jobs: 2, queued: 0, running: 1, done: 1, parked: 0, onlineMachines: 2, activeMachines: 1 },
    machines: [
      { id: 'hetzner-worker', kind: 'vps', route: 'hetzner-worker', isolation: 'user', isolationVerified: true, eligible: true, status: 'active', online: true, currentJobId: 'j1', lastSeenAt: '2027-01-01T10:00:00.000Z', heartbeatAgeSec: 1, doneJobs: 3, token: 'do-not-pass' },
      { id: 'dell-worker', kind: 'linux', route: 'dell-worker', isolation: 'container', isolationVerified: true, eligible: true, status: 'online', online: true, currentJobId: null, heartbeatAgeSec: 2, doneJobs: 4 },
    ],
    jobs: [
      { id: 'j1', title: 'Bearer abcdefghijklmnop leaked-title', project: 'demo', lane: 'factory', role: 'builder', route: 'hetzner-worker', routeRequested: 'hetzner-worker', machineId: 'hetzner-worker', status: 'running', attempts: 1, maxAttempts: 2, timeBudgetMs: 30000, heartbeatAgeSec: 1, proofVerified: false, usage: { tokens: 0, ms: 800 }, leaseTokenHash: 'hidden', evil: 'drop' },
      { id: 'j2', title: 'Done job', project: 'demo', lane: 'factory', role: 'builder', route: 'dell-worker', routeRequested: 'auto', machineId: 'dell-worker', status: 'done', attempts: 2, maxAttempts: 2, proofVerified: true, proof: { command: 'node --test task.test.mjs', verified: true }, usage: { tokens: 0, ms: 1200 } },
    ],
    recentAudit: [{ at: '2027-01-01T10:00:00.000Z', type: 'job_done', jobId: 'j2', machineId: 'dell-worker', attempt: 2 }],
  };
  writeFileSync(file, JSON.stringify(raw));
  const snap = await collectSnapshot({ queueDir: dir, now: new Date('2027-01-01T10:00:00Z'), factorySnapshotFile: file });
  assert.ok(snap.factory);
  assert.equal(snap.factory.machines.length, 2);
  assert.equal(snap.factory.machines[0].status, 'active');
  assert.equal(snap.factory.machines[0].isolation, 'user');
  assert.equal(snap.factory.machines[1].isolation, 'container');
  assert.deepEqual(snap.factory.counts, raw.counts);
  const j1 = snap.factory.jobs.find((j) => j.id === 'j1');
  assert.equal(j1.machineId, 'hetzner-worker');
  assert.equal(j1.route, 'hetzner-worker');
  assert.equal(j1.status, 'running');
  assert.equal('leaseTokenHash' in j1, false);
  assert.equal('evil' in j1, false);
  const serialized = JSON.stringify(snap.factory);
  assert.equal(serialized.includes('do-not-pass'), false);
  assert.equal(serialized.includes('should-not-leak'), false);
  assert.equal(serialized.includes('abcdefghijklmnop'), false);
  assert.ok(serialized.includes('[redacted]'));
  assert.equal(snap.factory.jobs.find((j) => j.id === 'j2').proofVerified, true);
});

test('factory snapshot: missing, malformed, symlink and oversized files yield null safely', async () => {
  const dir = tmp();
  assert.equal(await readFactorySnapshot(join(dir, 'missing.json')), null);
  const bad = join(dir, 'bad.json');
  writeFileSync(bad, '{not json');
  assert.equal(await readFactorySnapshot(bad), null);
  const real = join(dir, 'real.json');
  writeFileSync(real, JSON.stringify({ counts: { jobs: 1 }, machines: [], jobs: [] }));
  const link = join(dir, 'link.json');
  symlinkSync(real, link);
  assert.equal(await readFactorySnapshot(link), null);
  mkdirSync(join(dir, 'dir.json'));
  assert.equal(await readFactorySnapshot(join(dir, 'dir.json')), null);
  const big = join(dir, 'big.json');
  writeFileSync(big, 'x'.repeat(FACTORY_SNAPSHOT_MAX_BYTES + 10));
  assert.equal(await readFactorySnapshot(big), null);
  // default collector without path does not read anything
  const snap = await collectSnapshot({ queueDir: dir, now: new Date('2027-01-01T10:00:00Z') });
  assert.equal('factory' in snap, false);
});
