// Offline + local-HTTP tests for the live factory coordinator and worker.
// Run: cd ~/agent-deck && node --test factory/coordinator.test.mjs
// Uses only loopback servers, temporary state, synthetic dummy tokens and
// child worker processes; no remote hosts, no real secrets, no paid calls.

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import {
  createCoordinator,
  createRequestHandler,
  startCoordinatorServer,
  isAllowedBindHost,
  normalizeTokens,
  DEFAULT_FLEET_MACHINES,
  COORDINATOR_VERSION,
} from './coordinator.mjs';
import { createFactory, FactoryError } from './core.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKER = join(HERE, 'worker.mjs');
const T0 = 1_800_000_000_000;
const TOKENS = {
  'hetzner-worker': 'test-hetzner-token-0123456789',
  'dell-worker': 'test-dell-token-0123456789ab',
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, { timeoutMs = 15000, everyMs = 100 } = {}) {
  const started = Date.now();
  let last;
  while (Date.now() - started < timeoutMs) {
    last = await fn();
    if (last) return last;
    await sleep(everyMs);
  }
  throw new Error(`waitFor timed out (last=${JSON.stringify(last)})`);
}

function spawnWorker(url, id, token, extraEnv = {}) {
  const child = spawn(process.execPath, [WORKER], {
    env: {
      ...process.env,
      AGENT_DECK_COORDINATOR_URL: url,
      AGENT_DECK_WORKER_ID: id,
      AGENT_DECK_WORKER_TOKEN: token,
      AGENT_DECK_WORKER_POLL_MS: '150',
      AGENT_DECK_WORKER_HEARTBEAT_MS: '500',
      AGENT_DECK_WORKER_MAX_RUN_MS: '8000',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (c) => { output += c.toString(); });
  child.stderr.on('data', (c) => { output += c.toString(); });
  return { child, output: () => output };
}

async function stopChild(handle) {
  if (!handle?.child || handle.child.exitCode !== null) return;
  handle.child.kill('SIGTERM');
  await Promise.race([
    new Promise((r) => handle.child.once('exit', r)),
    sleep(2000).then(() => { try { handle.child.kill('SIGKILL'); } catch {} }),
  ]);
}

async function post(url, path, body, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(`${url}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() };
}

test('bind policy: loopback and Tailscale only; public/LAN/0.0.0.0 rejected', () => {
  for (const h of ['127.0.0.1', 'localhost', '::1', '100.64.109.116', '100.110.82.82', 'fd7a:115c:a1e0::1']) {
    assert.equal(isAllowedBindHost(h), true, h);
  }
  for (const h of ['0.0.0.0', '::', '192.168.1.5', '10.0.0.5', '116.203.158.115', 'example.com', '100.63.1.1', '100.128.1.1']) {
    assert.equal(isAllowedBindHost(h), false, h);
  }
  assert.equal(normalizeTokens({ ...TOKENS }).size, 2);
  assert.equal(normalizeTokens({ 'bad id': 'x'.repeat(30), ok: 'short' }).size, 0);
});

test('coordinator failure and timeout: requeue while attempts remain, park after max attempts', () => {
  let now = T0;
  const dir = mkdtempSync(join(tmpdir(), 'factory-coord-'));
  const stateFile = join(dir, 'state.json');
  const snapshotFile = join(dir, 'snapshot.json');
  const coord = createCoordinator({ stateFile, snapshotFile, now: () => now, leaseMs: 10000, offlineMs: 500 });
  const baseJob = (id, extra = {}) => ({
    id, project: 'demo-factory', lane: 'factory', role: 'builder', route: 'hetzner-worker',
    tokenBudget: 10000, timeBudgetMs: 3000, maxAttempts: 2,
    payload: { kind: 'synthetic-sha-chain', iterations: 100, seed: 'test' },
    ...extra,
  });

  // Failure: attempt 1 -> queued, attempt 2 -> parked.
  coord.enqueueJob(baseJob('fail-requeue'));
  const c1 = coord.claimFor('hetzner-worker');
  assert.equal(c1.ok, true);
  assert.equal(c1.job.attempts, 1);
  const f1 = coord.failFor('hetzner-worker', { jobId: 'fail-requeue', leaseToken: c1.leaseToken, reason: 'verification_failed:exit_1' });
  assert.equal(f1.ok, true);
  assert.equal(f1.status, 'queued');
  assert.equal(coord.snapshot().machines.find((m) => m.id === 'hetzner-worker').status, 'online');
  now += 100;
  const c2 = coord.claimFor('hetzner-worker');
  assert.equal(c2.ok, true);
  assert.equal(c2.job.attempts, 2);
  const f2 = coord.failFor('hetzner-worker', { jobId: 'fail-requeue', leaseToken: c2.leaseToken, reason: 'verification_failed:exit_1' });
  assert.equal(f2.status, 'parked');
  assert.equal(coord.factory.getJob('fail-requeue').status, 'parked');
  assert.deepEqual(coord.claimFor('hetzner-worker'), { ok: false, code: 'no_eligible_job' });

  // Hard timeout wins even while heartbeating (lease still fresh); requeues then parks.
  now += 1000;
  coord.enqueueJob(baseJob('timeout-requeue', { timeBudgetMs: 3000 }));
  const t1 = coord.claimFor('hetzner-worker');
  assert.equal(t1.ok, true);
  now += 2500;
  assert.equal(coord.heartbeatFor('hetzner-worker', { jobId: 'timeout-requeue', leaseToken: t1.leaseToken }).ok, true);
  now += 600; // 3100ms from claim > 3000ms budget; lease heartbeat still valid
  const swept = coord.sweep();
  assert.deepEqual(swept, [{ jobId: 'timeout-requeue', action: 'requeued', attempt: 1, reason: 'timeout' }]);
  assert.equal(coord.factory.getJob('timeout-requeue').status, 'queued');
  assert.equal(coord.factory.getJob('timeout-requeue').lastFailureReason, 'timeout');
  // Heartbeat after timeout is rejected and cannot revive the old lease.
  assert.deepEqual(coord.heartbeatFor('hetzner-worker', { jobId: 'timeout-requeue', leaseToken: t1.leaseToken }), { ok: false, code: 'no_active_lease' });
  const t2 = coord.claimFor('hetzner-worker');
  assert.equal(t2.ok, true);
  assert.equal(t2.job.attempts, 2);
  now += 3100;
  const swept2 = coord.sweep();
  assert.deepEqual(swept2, [{ jobId: 'timeout-requeue', action: 'parked', attempt: 2, reason: 'timeout' }]);
  assert.equal(coord.factory.getJob('timeout-requeue').parkedReason, 'timeout_max_attempts');
  assert.deepEqual(coord.claimFor('hetzner-worker'), { ok: false, code: 'no_eligible_job' });

  // Persisted snapshot: no raw tokens/hashes, has machine/route/card/status.
  const snap = JSON.parse(readFileSync(snapshotFile, 'utf8'));
  assert.equal(snap.counts.done, 0);
  assert.equal(snap.counts.parked, 2);
  assert.equal(snap.jobs.length, 2);
  for (const j of snap.jobs) {
    assert.ok(j.machineId === 'hetzner-worker');
    assert.ok(j.route === 'hetzner-worker');
    assert.ok(['parked'].includes(j.status));
    assert.equal(typeof j.attempts, 'number');
  }
  const raw = readFileSync(stateFile, 'utf8');
  assert.equal(raw.includes(t1.leaseToken), false);
  assert.equal(raw.includes(t2.leaseToken), false);
  assert.equal(JSON.stringify(snap).includes(t1.leaseToken), false);

  // Restart loads persisted jobs (no lost history).
  const reloaded = createCoordinator({ stateFile, snapshotFile, now: () => now, leaseMs: 10000 });
  assert.equal(reloaded.factory.getJob('fail-requeue').status, 'parked');
  assert.equal(reloaded.snapshot().jobs.length, 2);
});

test('claim routing: targeted route only goes to that machine; auto can go to either', () => {
  let now = T0;
  const coord = createCoordinator({ now: () => now, leaseMs: 5000, offlineMs: 1000 });
  coord.enqueueJob({ id: 'for-dell', project: 'p1', role: 'builder', route: 'dell-worker', tokenBudget: 1000, timeBudgetMs: 5000, maxAttempts: 1, payload: {} });
  coord.enqueueJob({ id: 'any', project: 'p2', role: 'builder', route: 'auto', tokenBudget: 1000, timeBudgetMs: 5000, maxAttempts: 1, payload: {} });
  const h = coord.claimFor('hetzner-worker');
  assert.equal(h.ok, true);
  assert.equal(h.job.id, 'any');
  assert.equal(coord.claimFor('hetzner-worker').code, 'no_eligible_job');
  const d = coord.claimFor('dell-worker');
  assert.equal(d.ok, true);
  assert.equal(d.job.id, 'for-dell');
  assert.throws(() => coord.enqueueJob({ id: 'bad-route', project: 'p3', route: 'Bad Route!', tokenBudget: 1, timeBudgetMs: 1 }), (e) => e instanceof FactoryError && e.code === 'invalid_job');
});

test('HTTP API: auth per worker, health/version, fleet read, no secret leak', async () => {
  let now = T0;
  const dir = mkdtempSync(join(tmpdir(), 'factory-http-'));
  const coord = createCoordinator({ stateFile: join(dir, 'state.json'), snapshotFile: join(dir, 'snap.json'), now: () => now, leaseMs: 5000 });
  await assert.rejects(() => startCoordinatorServer({ coordinator: coord, tokens: TOKENS, hosts: ['0.0.0.0'], port: 0 }), (e) => e.code === 'invalid_host');
  const server = await startCoordinatorServer({ coordinator: coord, tokens: TOKENS, hosts: ['127.0.0.1'], port: 0, now: () => now });
  const url = `http://127.0.0.1:${server.addresses[0].port}`;
  try {
    const health = await fetch(`${url}/health`).then((r) => r.json());
    assert.equal(health.status, 'ok');
    assert.equal(health.version, COORDINATOR_VERSION);
    const version = await fetch(`${url}/version`).then((r) => r.json());
    assert.equal(version.coordinatorVersion, COORDINATOR_VERSION);

    // No token / wrong token / cross-worker token denied.
    assert.equal((await post(url, '/api/worker/claim', { machineId: 'hetzner-worker' }, null)).status, 401);
    assert.equal((await post(url, '/api/worker/claim', { machineId: 'hetzner-worker' }, 'wrong-token-0123456789')).status, 401);
    assert.equal((await post(url, '/api/worker/claim', { machineId: 'hetzner-worker' }, TOKENS['dell-worker'])).status, 401);
    assert.equal((await fetch(`${url}/api/fleet`)).status, 401);
    const fleetBefore = await fetch(`${url}/api/fleet`, { headers: { authorization: `Bearer ${TOKENS['hetzner-worker']}` } }).then((r) => r.json());
    assert.equal(fleetBefore.machines.length, 2);
    assert.equal(fleetBefore.machines.every((m) => m.eligible && m.isolationVerified && m.isolation !== 'none'), true);

    // Unverified machine cannot claim even with its own token.
    coord.enqueueJob({ id: 'j1', project: 'demo', role: 'builder', route: 'auto', tokenBudget: 1000, timeBudgetMs: 5000, maxAttempts: 1, payload: { kind: 'synthetic-sha-chain', iterations: 100, seed: 'x' } });
    const denied = await post(url, '/api/worker/complete', { machineId: 'hetzner-worker', jobId: 'j1', leaseToken: 'nope', proof: {} }, TOKENS['hetzner-worker']);
    assert.equal(denied.status, 200);
    assert.equal(denied.json.ok, false);

    const claimed = await post(url, '/api/worker/claim', { machineId: 'hetzner-worker' }, TOKENS['hetzner-worker']);
    assert.equal(claimed.json.ok, true);
    assert.match(claimed.json.leaseToken, /^[a-f0-9]{48}$/);
    const beat = await post(url, '/api/worker/heartbeat', { machineId: 'hetzner-worker', jobId: 'j1', leaseToken: claimed.json.leaseToken, progress: 'running' }, TOKENS['hetzner-worker']);
    assert.equal(beat.json.ok, true);
    const wrongBeat = await post(url, '/api/worker/heartbeat', { machineId: 'dell-worker', jobId: 'j1', leaseToken: claimed.json.leaseToken }, TOKENS['dell-worker']);
    assert.equal(wrongBeat.json.ok, false);
    const fail = await post(url, '/api/worker/fail', { machineId: 'hetzner-worker', jobId: 'j1', leaseToken: claimed.json.leaseToken, reason: 'verification_failed:exit_1' }, TOKENS['hetzner-worker']);
    assert.equal(fail.json.ok, true);
    assert.equal(fail.json.status, 'parked');

    const fleet = await fetch(`${url}/api/fleet`, { headers: { authorization: `Bearer ${TOKENS['dell-worker']}` } }).then((r) => r.json());
    const text = JSON.stringify(fleet);
    assert.equal(text.includes(TOKENS['hetzner-worker']), false);
    assert.equal(text.includes(TOKENS['dell-worker']), false);
    assert.equal(text.includes(claimed.json.leaseToken), false);
    assert.equal(fleet.jobs.find((j) => j.id === 'j1').status, 'parked');
    assert.equal(fleet.jobs.find((j) => j.id === 'j1').route, 'hetzner-worker');
    // Unknown fields rejected; status codes are safe.
    assert.equal((await post(url, '/api/worker/claim', { machineId: 'Bad Id!' }, TOKENS['hetzner-worker'])).status, 400);
    assert.equal((await fetch(`${url}/api/worker/claim`)).status, 405);
    assert.equal((await fetch(`${url}/nope`)).status, 404);
  } finally {
    await server.close();
  }
});

test('live local E2E: two real worker processes claim, heartbeat, prove done; snapshot has machine/route/card/status', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'factory-e2e-'));
  const stateFile = join(dir, 'state.json');
  const snapshotFile = join(dir, 'snapshot.json');
  const coord = createCoordinator({ stateFile, snapshotFile, leaseMs: 4000, offlineMs: 2500 });
  const server = await startCoordinatorServer({ coordinator: coord, tokens: TOKENS, hosts: ['127.0.0.1'], port: 0 });
  const url = `http://127.0.0.1:${server.addresses[0].port}`;
  const h = spawnWorker(url, 'hetzner-worker', TOKENS['hetzner-worker']);
  const d = spawnWorker(url, 'dell-worker', TOKENS['dell-worker']);
  try {
    await waitFor(async () => {
      const fleet = await fetch(`${url}/api/fleet`, { headers: { authorization: `Bearer ${TOKENS['hetzner-worker']}` } }).then((r) => r.json());
      return fleet.machines.every((m) => m.online) ? fleet : null;
    }, { timeoutMs: 8000 });
    const base = { project: 'demo-factory', lane: 'factory', role: 'builder', tokenBudget: 10000, timeBudgetMs: 7000, maxAttempts: 2 };
    coord.enqueueJob({ ...base, id: 'e2e-hetzner', route: 'hetzner-worker', payload: { title: 'Hetzner synthetic hash', iterations: 400, seed: 'h1' } });
    coord.enqueueJob({ ...base, id: 'e2e-dell', route: 'dell-worker', payload: { title: 'Dell synthetic hash', iterations: 400, seed: 'd1' } });
    coord.enqueueJob({ ...base, id: 'e2e-retry', route: 'auto', payload: { title: 'Failure -> requeue -> done', iterations: 200, seed: 'r1', failFirstAttempt: true } });
    coord.enqueueJob({ ...base, id: 'e2e-timeout', route: 'auto', timeBudgetMs: 1800, payload: { title: 'Timeout -> requeue -> done', iterations: 200, seed: 't1', slowFirstAttemptMs: 2500 } });

    const fleet = await waitFor(async () => {
      const snap = JSON.parse(readFileSync(snapshotFile, 'utf8'));
      const byId = Object.fromEntries(snap.jobs.map((j) => [j.id, j]));
      const ids = ['e2e-hetzner', 'e2e-dell', 'e2e-retry', 'e2e-timeout'];
      return ids.every((id) => byId[id]?.status === 'done') ? snap : null;
    }, { timeoutMs: 20000, everyMs: 150 });

    const byId = Object.fromEntries(fleet.jobs.map((j) => [j.id, j]));
    assert.equal(byId['e2e-hetzner'].machineId, 'hetzner-worker');
    assert.equal(byId['e2e-dell'].machineId, 'dell-worker');
    assert.equal(byId['e2e-retry'].attempts, 2);
    assert.equal(byId['e2e-timeout'].attempts, 2);
    for (const id of ['e2e-hetzner', 'e2e-dell', 'e2e-retry', 'e2e-timeout']) {
      assert.equal(byId[id].proofVerified, true, id);
      assert.equal(byId[id].proof.evidenceCount, 1, id);
      assert.match(byId[id].proof.command, /node --test/);
      assert.ok(byId[id].route === 'hetzner-worker' || byId[id].route === 'dell-worker');
      assert.ok(byId[id].lane === 'factory');
    }
    assert.ok(fleet.machines.find((m) => m.id === 'hetzner-worker').doneJobs >= 1);
    assert.ok(fleet.machines.find((m) => m.id === 'dell-worker').doneJobs >= 1);
    assert.equal(fleet.counts.done, 4);
    assert.equal(fleet.counts.parked, 0);
    const rawSnap = readFileSync(snapshotFile, 'utf8');
    assert.equal(rawSnap.includes(TOKENS['hetzner-worker']), false);
    assert.equal(rawSnap.includes(TOKENS['dell-worker']), false);
    // persisted state reloads done history
    const reloaded = createFactory({ machines: DEFAULT_FLEET_MACHINES, stateFile });
    assert.equal(reloaded.getJob('e2e-dell').status, 'done');
    assert.equal(reloaded.getJob('e2e-timeout').attempts, 2);
  } catch (error) {
    throw new Error(`${error.message}\nworker-hetzner:\n${h.output()}\nworker-dell:\n${d.output()}`);
  } finally {
    await stopChild(h);
    await stopChild(d);
    await server.close();
  }
});
