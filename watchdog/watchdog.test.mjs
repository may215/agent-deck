import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  WATCHDOG_VERSION,
  DEFAULT_CONFIG,
  loadConfig,
  runWatchdogOnce,
  acquireWatchdogLock,
  releaseWatchdogLock,
  parsePsOutput,
  findRunnerPids,
  redactSecrets,
} from './watchdog.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const NOW = Date.parse('2027-01-04T10:00:00.000+02:00'); // Monday, allowed
const ISO = (ms = NOW) => new Date(ms).toISOString();

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function writeReport(ctx, name, obj, mtimeMs = NOW) {
  const file = path.join(ctx.queueDir, 'reports', name);
  writeJson(file, obj);
  fs.utimesSync(file, mtimeMs / 1000, mtimeMs / 1000);
  return file;
}

function setup(t, { config = {}, mutate = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-deck-watchdog-'));
  const queueDir = path.join(root, 'queue');
  const stateDir = path.join(queueDir, 'watchdog');
  fs.mkdirSync(path.join(queueDir, 'reports'), { recursive: true });
  const ctx = {
    root,
    queueDir,
    stateDir,
    calls: { runnerRestarts: [], serviceRestarts: [], probes: [] },
  };
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  writeJson(path.join(queueDir, 'queue.json'), {
    queueId: 'q-main',
    cards: [{ id: 'c1', title: 'Card 1', prompt: 'Do work', directory: '/tmp/proj' }],
  });
  writeJson(path.join(queueDir, 'state-main.json'), { processed: [] });
  writeJson(path.join(queueDir, 'outbox-main.json'), { id: 'c1', lane: 'main', state: 'running', updated_at: ISO(NOW) });
  writeJson(path.join(queueDir, 'lane-main.lock'), { kind: 'lane', lane: 'main', card_id: 'c1', pid: 111, acquired_at: ISO(NOW) });
  writeJson(path.join(queueDir, 'queue-side.json'), { queueId: 'q-side', cards: [] });
  writeJson(path.join(queueDir, 'state-side.json'), { processed: [] });
  writeJson(path.join(queueDir, 'outbox-side.json'), { id: null, lane: 'side', state: 'idle', updated_at: ISO(NOW) });
  writeJson(path.join(queueDir, 'waiting-main.json'), { lane: 'main', waiting: [] });
  writeJson(path.join(queueDir, 'waiting-side.json'), { lane: 'side', waiting: [] });
  if (mutate) mutate(ctx);
  ctx.config = {
    queueDir,
    stateDir,
    workSourceFile: path.join(stateDir, 'work-source.json'),
    ...config,
  };
  ctx.tick = (over = {}) => runWatchdogOnce({
    env: {},
    now: () => NOW,
    allowed: () => true,
    listProcesses: () => [{ pid: 111, command: 'node /Users/x/Desktop/luna-opencode-bridge.mjs' }],
    probe: async (url) => {
      ctx.calls.probes.push(url);
      return true;
    },
    restartRunner: async () => {
      ctx.calls.runnerRestarts.push({ at: over.now ? over.now() : NOW });
      return { ok: true, detail: 'restarted runner pid=222' };
    },
    restartService: async (service) => {
      ctx.calls.serviceRestarts.push(service);
      return { ok: true, detail: `kickstarted ${service}` };
    },
    config: ctx.config,
    ...over,
  });
  return ctx;
}

function auditLines(stateDir) {
  const file = path.join(stateDir, 'watchdog-audit.jsonl');
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test('healthy system: no actions, report and state written, no audit noise', async (t) => {
  const ctx = setup(t);
  const res = await ctx.tick();
  assert.equal(res.skipped, null);
  assert.equal(res.incidents.length, 0);
  assert.equal(res.actions.length, 0);
  assert.equal(res.health.runner, true);
  assert.equal(res.health.collector, true);
  assert.equal(res.health.app, true);
  assert.equal(res.queues.main.running, true);
  assert.equal(auditLines(ctx.stateDir).length, 0);
  assert.ok(fs.existsSync(path.join(ctx.stateDir, 'watchdog-report.json')));
  assert.ok(fs.existsSync(path.join(ctx.stateDir, 'watchdog-report.md')));
  const report = readJson(path.join(ctx.stateDir, 'watchdog-report.json'));
  assert.equal(report.version, WATCHDOG_VERSION);
  assert.equal(report.counts.actions, 0);
  const state = readJson(path.join(ctx.stateDir, 'watchdog-state.json'));
  assert.equal(state.lastRunAt, ISO(NOW));
});

test('runner down: restarts once, respects cooldown and hourly cap, audits each action', async (t) => {
  const ctx = setup(t, { config: { runnerRestartCooldownMs: 100000, maxRestartsPerHour: 2 } });
  const deps = { listProcesses: () => [] };
  const r1 = await ctx.tick({ ...deps, now: () => NOW });
  assert.ok(r1.incidents.some((i) => i.kind === 'runner_down'));
  assert.equal(r1.actions.filter((a) => a.action === 'restart_runner' && a.result === 'ok').length, 1);
  assert.equal(ctx.calls.runnerRestarts.length, 1);

  const r2 = await ctx.tick({ ...deps, now: () => NOW + 1000 });
  assert.equal(ctx.calls.runnerRestarts.length, 1);
  assert.ok(r2.actions.some((a) => a.action === 'restart_runner' && a.result === 'skipped' && a.detail === 'cooldown'));

  const r3 = await ctx.tick({ ...deps, now: () => NOW + 150000 });
  assert.equal(ctx.calls.runnerRestarts.length, 2);
  assert.ok(r3.actions.some((a) => a.result === 'ok'));

  const r4 = await ctx.tick({ ...deps, now: () => NOW + 300000 });
  assert.equal(ctx.calls.runnerRestarts.length, 2);
  assert.ok(r4.actions.some((a) => a.action === 'restart_runner' && a.result === 'skipped' && a.detail === 'max_restarts_per_hour'));

  // skipped attempts are not audited, only the two actual restarts
  const runnerAudits = auditLines(ctx.stateDir).filter((a) => a.kind === 'runner_down');
  assert.equal(runnerAudits.length, 2);
  assert.ok(runnerAudits.every((a) => a.action === 'restart_runner' && a.result === 'ok'));
});

test('stuck running card: stale heartbeat restarts the hung runner', async (t) => {
  const ctx = setup(t, {
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'outbox-main.json'), {
        id: 'c1', lane: 'main', state: 'running', updated_at: ISO(NOW - 600000),
      });
    },
  });
  const res = await ctx.tick();
  assert.ok(res.incidents.some((i) => i.kind === 'stuck_card' && i.target === 'c1'));
  assert.equal(ctx.calls.runnerRestarts.length, 1);
  const ok = res.actions.find((a) => a.action === 'restart_runner' && a.result === 'ok');
  assert.ok(ok);
  assert.equal(ok.kind, 'stuck_card');
  assert.equal(auditLines(ctx.stateDir).length, 1);
});

test('collector and app down: restarted automatically, then cooldown prevents hammering', async (t) => {
  const ctx = setup(t);
  const downProbe = async () => false;
  const r1 = await ctx.tick({ probe: downProbe });
  assert.deepEqual(ctx.calls.serviceRestarts, ['collector', 'app']);
  assert.ok(r1.incidents.some((i) => i.kind === 'collector_down'));
  assert.ok(r1.incidents.some((i) => i.kind === 'app_down'));
  assert.equal(r1.health.collector, false);
  assert.equal(r1.health.app, false);
  assert.ok(r1.actions.some((a) => a.action === 'restart_collector' && a.result === 'ok'));
  assert.ok(r1.actions.some((a) => a.action === 'restart_app' && a.result === 'ok'));

  const r2 = await ctx.tick({ probe: downProbe, now: () => NOW + 5000 });
  assert.deepEqual(ctx.calls.serviceRestarts, ['collector', 'app']);
  assert.ok(r2.actions.every((a) => a.result === 'skipped' || a.action !== 'restart_collector'));
  assert.equal(auditLines(ctx.stateDir).length, 2);
});

test('stale locks: dead lane/directory locks removed, live runner lock kept', async (t) => {
  const dead = 99999999;
  const ctx = setup(t, {
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'lane-side.lock'), { kind: 'lane', lane: 'side', pid: dead, acquired_at: ISO(NOW) });
      writeJson(path.join(c.queueDir, 'locks', 'dir-abc.lock'), { kind: 'directory', lane: 'side', pid: dead, directory: '/tmp/x' });
      writeJson(path.join(c.queueDir, 'locks', 'dir-live.lock'), { kind: 'directory', lane: 'main', pid: process.pid, directory: '/tmp/y' });
    },
  });
  const res = await ctx.tick();
  assert.equal(fs.existsSync(path.join(ctx.queueDir, 'lane-side.lock')), false);
  assert.equal(fs.existsSync(path.join(ctx.queueDir, 'locks', 'dir-abc.lock')), false);
  assert.equal(fs.existsSync(path.join(ctx.queueDir, 'locks', 'dir-live.lock')), true);
  assert.equal(fs.existsSync(path.join(ctx.queueDir, 'lane-main.lock')), true);
  const removed = res.actions.filter((a) => a.action === 'remove_stale_lock');
  assert.equal(removed.length, 2);
  assert.equal(auditLines(ctx.stateDir).length, 2);
});

test('idle runner with pending cards: waits threshold, then kicks runner once', async (t) => {
  const ctx = setup(t, {
    config: { idleWithPendingMs: 60000, stuckThresholdMs: 600000 },
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 'c1', lane: 'main', state: 'done', updated_at: ISO(NOW) });
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
    },
  });
  const r1 = await ctx.tick({ now: () => NOW });
  assert.equal(r1.actions.length, 0);
  assert.equal(ctx.calls.runnerRestarts.length, 0);
  const r2 = await ctx.tick({ now: () => NOW + 30000 });
  assert.equal(r2.actions.length, 0);
  const r3 = await ctx.tick({ now: () => NOW + 61000 });
  assert.ok(r3.incidents.some((i) => i.kind === 'idle_with_pending'));
  assert.equal(ctx.calls.runnerRestarts.length, 1);
  assert.ok(r3.actions.some((a) => a.action === 'kick_idle_runner' && a.result === 'ok'));
  assert.equal(auditLines(ctx.stateDir).length, 1);
});

test('empty queue: refills atomically from work source and drains source', async (t) => {
  const ctx = setup(t, {
    config: { refillBatch: 2 },
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'queue.json'), {
        queueId: 'q-main',
        cards: [{ id: 'old', title: 'Old', prompt: 'x', directory: '/tmp/p' }],
      });
      writeJson(path.join(c.queueDir, 'state-main.json'), { processed: ['old'] });
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 'old', lane: 'main', state: 'done', updated_at: ISO(NOW) });
    },
  });
  writeJson(path.join(ctx.stateDir, 'work-source.json'), {
    main: [{ id: 'w-main-1', title: 'Main work', prompt: 'Do main', directory: '/tmp/a' }],
    side: [
      { id: 'w-side-1', title: 'Side 1', prompt: 'Do side 1', directory: '/tmp/b' },
      { id: 'w-side-2', title: 'Side 2', prompt: 'Do side 2', directory: '/tmp/b' },
      { id: 'w-side-3', title: 'Side 3', prompt: 'Do side 3', directory: '/tmp/b' },
    ],
  });
  fs.unlinkSync(path.join(ctx.queueDir, 'lane-main.lock'));
  const res = await ctx.tick();
  assert.ok(res.incidents.some((i) => i.kind === 'empty_queue'));
  const refill = res.actions.find((a) => a.action === 'refill_queue' && a.result === 'ok');
  assert.ok(refill);
  assert.match(refill.detail, /refilled 3/);
  const mainQueue = readJson(path.join(ctx.queueDir, 'queue.json'));
  assert.equal(mainQueue.queueId, 'q-main');
  assert.deepEqual(mainQueue.cards.map((c) => c.id), ['old', 'w-main-1']);
  const sideQueue = readJson(path.join(ctx.queueDir, 'queue-side.json'));
  assert.equal(sideQueue.queueId, 'q-side');
  assert.deepEqual(sideQueue.cards.map((c) => c.id), ['w-side-1', 'w-side-2']);
  const source = readJson(path.join(ctx.stateDir, 'work-source.json'));
  assert.equal(source.main.length, 0);
  assert.deepEqual(source.side.map((c) => c.id), ['w-side-3']);
  assert.equal(auditLines(ctx.stateDir).length, 1);
});

test('empty queue with no work source: writes throttled work request', async (t) => {
  const ctx = setup(t, {
    config: { workRequestCooldownMs: 60000 },
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'state-main.json'), { processed: ['c1'] });
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 'c1', lane: 'main', state: 'done', updated_at: ISO(NOW) });
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
    },
  });
  const r1 = await ctx.tick({ now: () => NOW });
  assert.ok(r1.actions.some((a) => a.action === 'request_work' && a.result === 'ok'));
  assert.ok(fs.existsSync(path.join(ctx.stateDir, 'work-request.json')));
  const req = readJson(path.join(ctx.stateDir, 'work-request.json'));
  assert.equal(req.reason, 'empty_queue');
  assert.equal(req.pending, 0);

  const r2 = await ctx.tick({ now: () => NOW + 1000 });
  assert.ok(r2.actions.some((a) => a.action === 'request_work' && a.result === 'skipped' && a.detail === 'cooldown'));
  assert.equal(auditLines(ctx.stateDir).length, 1);

  const r3 = await ctx.tick({ now: () => NOW + 61000 });
  assert.ok(r3.actions.some((a) => a.action === 'request_work' && a.result === 'ok'));
  assert.equal(auditLines(ctx.stateDir).length, 2);
});

test('failures: failed card requeued, second identical failure escalated to needs-me and not repeated', async (t) => {
  const ctx = setup(t, {
    config: { maxFailureRetries: 2, repeatedFailureThreshold: 2, failureLookbackMs: 6 * 3600 * 1000 },
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'queue.json'), {
        queueId: 'q-main',
        cards: [
          { id: 'f1', title: 'Fail card', prompt: 'x', directory: '/tmp/p' },
          { id: 'keep', title: 'Keep pending', prompt: 'y', directory: '/tmp/p' },
          { id: 'old', title: 'Old fail', prompt: 'z', directory: '/tmp/p' },
        ],
      });
      writeJson(path.join(c.queueDir, 'state-main.json'), { processed: ['f1', 'old'] });
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 'f1', lane: 'main', state: 'failed', updated_at: ISO(NOW), error: 'boom' });
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
      writeReport(c, 'main-f1.json', { id: 'f1', lane: 'main', state: 'failed', error: 'boom', finished_at: ISO(NOW) }, NOW);
      writeReport(c, 'main-old.json', { id: 'old', lane: 'main', state: 'failed', error: 'ancient', finished_at: ISO(NOW - 10 * 3600 * 1000) }, NOW - 10 * 3600 * 1000);
    },
  });
  const r1 = await ctx.tick({ now: () => NOW });
  // ancient failure ignored
  assert.equal(r1.incidents.filter((i) => i.target === 'old').length, 0);
  const requeue = r1.actions.find((a) => a.action === 'requeue_failure' && a.target === 'f1' && a.result === 'ok');
  assert.ok(requeue);
  assert.match(requeue.detail, /retry 1\/2/);
  const st1 = readJson(path.join(ctx.queueDir, 'state-main.json'));
  assert.equal(st1.processed.includes('f1'), false);
  assert.equal(fs.existsSync(path.join(ctx.queueDir, 'needs-me.json')), false);

  // Runner picks the card again, fails with the same error a second time.
  writeJson(path.join(ctx.queueDir, 'state-main.json'), { processed: ['f1', 'old'] });
  writeReport(ctx, 'main-f1.json', { id: 'f1', lane: 'main', state: 'failed', error: 'boom', finished_at: ISO(NOW + 2000) }, NOW + 2000);
  const r2 = await ctx.tick({ now: () => NOW + 2000 });
  const esc = r2.actions.find((a) => a.action === 'escalate_failure' && a.target === 'f1' && a.result === 'ok');
  assert.ok(esc);
  const needs = readJson(path.join(ctx.queueDir, 'needs-me.json'));
  assert.equal(needs.items.length, 1);
  assert.equal(needs.items[0].id, 'f1');
  assert.equal(needs.items[0].reason, 'watchdog_failure_retries_exhausted');
  assert.equal(needs.items[0].status, 'parked');
  assert.equal(needs.items[0].evidence.last_state, 'failed');
  assert.ok(r2.needsHuman.some((n) => n.id === 'f1'));

  // Third tick on the same report signature does nothing new.
  const r3 = await ctx.tick({ now: () => NOW + 4000 });
  assert.equal(r3.actions.filter((a) => a.target === 'f1').length, 0);
  const audits = auditLines(ctx.stateDir);
  assert.equal(audits.filter((a) => a.target === 'f1').length, 2);
});

test('failures: budget-exceeded escalates immediately without requeue', async (t) => {
  const ctx = setup(t, {
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'queue.json'), {
        queueId: 'q-main',
        cards: [
          { id: 'b1', title: 'Budget card', prompt: 'x', directory: '/tmp/p' },
          { id: 'keep', title: 'Keep pending', prompt: 'y', directory: '/tmp/p' },
        ],
      });
      writeJson(path.join(c.queueDir, 'state-main.json'), { processed: ['b1'] });
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 'b1', lane: 'main', state: 'token-budget-exceeded', updated_at: ISO(NOW), error: 'budget hit' });
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
      writeReport(c, 'main-b1.json', { id: 'b1', lane: 'main', state: 'token-budget-exceeded', error: 'budget hit', finished_at: ISO(NOW) }, NOW);
    },
  });
  const res = await ctx.tick();
  assert.ok(res.actions.some((a) => a.action === 'escalate_failure' && a.target === 'b1' && a.result === 'ok'));
  const st = readJson(path.join(ctx.queueDir, 'state-main.json'));
  assert.equal(st.processed.includes('b1'), true);
  const needs = readJson(path.join(ctx.queueDir, 'needs-me.json'));
  assert.equal(needs.items.length, 1);
  assert.equal(needs.items[0].classification, 'budget');
  assert.equal(needs.items[0].reason, 'watchdog_budget_exceeded');
});

test('failures: repeated identical failure stops retrying before max retries', async (t) => {
  const ctx = setup(t, {
    config: { maxFailureRetries: 3, repeatedFailureThreshold: 2 },
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'queue.json'), {
        queueId: 'q-main',
        cards: [
          { id: 'r1', title: 'Repeat fail', prompt: 'x', directory: '/tmp/p' },
          { id: 'keep', title: 'Keep pending', prompt: 'y', directory: '/tmp/p' },
        ],
      });
      writeJson(path.join(c.queueDir, 'state-main.json'), { processed: ['r1'] });
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 'r1', lane: 'main', state: 'timeout', updated_at: ISO(NOW), error: 'same' });
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
      writeReport(c, 'main-r1.json', { id: 'r1', lane: 'main', state: 'timeout', error: 'same', finished_at: ISO(NOW) }, NOW);
    },
  });
  const r1 = await ctx.tick({ now: () => NOW });
  assert.ok(r1.actions.some((a) => a.action === 'requeue_failure' && a.result === 'ok'));
  writeJson(path.join(ctx.queueDir, 'state-main.json'), { processed: ['r1'] });
  writeReport(ctx, 'main-r1.json', { id: 'r1', lane: 'main', state: 'timeout', error: 'same', finished_at: ISO(NOW + 1000) }, NOW + 1000);
  const r2 = await ctx.tick({ now: () => NOW + 1000 });
  assert.ok(r2.actions.some((a) => a.action === 'escalate_failure' && a.target === 'r1' && a.result === 'ok'));
});

test('STOP: reported for human, runner not restarted; stale STOP cleared only when configured', async (t) => {
  const ctx = setup(t, {
    mutate: (c) => {
      fs.writeFileSync(path.join(c.queueDir, 'STOP'), 'hold\n');
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
    },
  });
  const r1 = await ctx.tick({ listProcesses: () => [] });
  assert.ok(r1.incidents.some((i) => i.kind === 'stop_present' && i.target === 'STOP'));
  assert.ok(r1.needsHuman.some((n) => n.kind === 'stop_present'));
  assert.equal(ctx.calls.runnerRestarts.length, 0);
  assert.equal(auditLines(ctx.stateDir).length, 0);

  // Configured stale-STOP clearing: old STOP is removed and audited.
  const ctx2 = setup(t, {
    config: { clearStaleStopMs: 1000 },
    mutate: (c) => {
      const f = path.join(c.queueDir, 'STOP');
      fs.writeFileSync(f, 'hold\n');
      fs.utimesSync(f, (NOW - 5000) / 1000, (NOW - 5000) / 1000);
    },
  });
  const r2 = await ctx2.tick();
  assert.equal(fs.existsSync(path.join(ctx2.queueDir, 'STOP')), false);
  assert.ok(r2.actions.some((a) => a.action === 'clear_stale_stop' && a.result === 'ok'));
  assert.equal(auditLines(ctx2.stateDir).length, 1);
});

test('Shabbat guard: pauses with zero actions/writes on Saturday, works on Monday', async (t) => {
  const ctx = setup(t, { mutate: (c) => fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock')) });
  const sat = Date.parse('2027-01-02T10:00:00.000+02:00'); // Saturday
  const rSat = await runWatchdogOnce({
    env: {},
    now: () => sat,
    config: ctx.config,
    listProcesses: () => [],
    restartRunner: async () => { ctx.calls.runnerRestarts.push({}); return { ok: true }; },
  });
  assert.equal(rSat.skipped, 'rest');
  assert.equal(ctx.calls.runnerRestarts.length, 0);
  assert.equal(fs.existsSync(path.join(ctx.stateDir, 'watchdog-report.json')), false);
  assert.equal(fs.existsSync(path.join(ctx.stateDir, 'watchdog-audit.jsonl')), false);
  assert.equal(fs.existsSync(path.join(ctx.stateDir, 'watchdog-state.json')), false);

  const mon = Date.parse('2027-01-04T10:00:00.000+02:00'); // Monday
  const rMon = await runWatchdogOnce({
    env: {},
    now: () => mon,
    config: ctx.config,
    listProcesses: () => [],
    probe: async () => true,
    restartRunner: async () => { ctx.calls.runnerRestarts.push({}); return { ok: true, detail: 'restarted' }; },
  });
  assert.equal(rMon.skipped, null);
  assert.equal(ctx.calls.runnerRestarts.length, 1);
});

test('dry run: plans actions, performs no restarts and writes no files', async (t) => {
  const ctx = setup(t, { mutate: (c) => fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock')) });
  const res = await ctx.tick({ dryRun: true, listProcesses: () => [], probe: async () => false });
  assert.equal(res.dryRun, true);
  assert.equal(ctx.calls.runnerRestarts.length, 0);
  assert.equal(ctx.calls.serviceRestarts.length, 0);
  assert.ok(res.actions.some((a) => a.action === 'restart_runner' && a.result === 'planned'));
  assert.ok(res.actions.some((a) => a.action === 'restart_collector' && a.result === 'planned'));
  for (const f of ['watchdog-report.json', 'watchdog-report.md', 'watchdog-state.json', 'watchdog-audit.jsonl']) {
    assert.equal(fs.existsSync(path.join(ctx.stateDir, f)), false);
  }
});

test('secrets are redacted in audit, report and needs-me', async (t) => {
  const secret = 'supersecret';
  const token = 'abcdef1234567890';
  const ctx = setup(t, {
    mutate: (c) => {
      writeJson(path.join(c.queueDir, 'queue.json'), {
        queueId: 'q-main',
        cards: [
          { id: 's1', title: 'Secret fail', prompt: 'x', directory: '/tmp/p' },
          { id: 'keep', title: 'Keep pending', prompt: 'y', directory: '/tmp/p' },
        ],
      });
      writeJson(path.join(c.queueDir, 'state-main.json'), { processed: ['s1'] });
      writeJson(path.join(c.queueDir, 'outbox-main.json'), { id: 's1', lane: 'main', state: 'token-budget-exceeded', updated_at: ISO(NOW) });
      fs.unlinkSync(path.join(c.queueDir, 'lane-main.lock'));
      writeReport(c, 'main-s1.json', {
        id: 's1', lane: 'main', state: 'token-budget-exceeded',
        error: `budget failed password=${secret} token: ${token}`,
        finished_at: ISO(NOW),
      }, NOW);
    },
  });
  const res = await ctx.tick();
  assert.ok(res.actions.some((a) => a.action === 'escalate_failure' && a.result === 'ok'));
  const reportJson = fs.readFileSync(path.join(ctx.stateDir, 'watchdog-report.json'), 'utf8');
  const reportMd = fs.readFileSync(path.join(ctx.stateDir, 'watchdog-report.md'), 'utf8');
  const audit = fs.readFileSync(path.join(ctx.stateDir, 'watchdog-audit.jsonl'), 'utf8');
  const needs = fs.readFileSync(path.join(ctx.queueDir, 'needs-me.json'), 'utf8');
  for (const content of [reportJson, reportMd, audit, needs]) {
    assert.equal(content.includes(secret), false);
    assert.equal(content.includes(token), false);
    assert.ok(content.includes('[REDACTED]'));
  }
  assert.match(reportMd, /דוח פעולות אוטומטיות/);
  assert.match(reportMd, /דורש אדם/);
  // helper itself
  assert.equal(redactSecrets(`Authorization: Bearer xyz.abc`).includes('xyz.abc'), false);
});

test('single-instance lock: second acquires are refused, stale locks reclaimed, release is owner-only', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-deck-watchdog-lock-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const first = acquireWatchdogLock(dir, { pid: 222, nowMs: NOW, alive: () => true });
  assert.equal(first.acquired, true);
  const second = acquireWatchdogLock(dir, { pid: 333, nowMs: NOW, alive: () => true });
  assert.equal(second.acquired, false);
  assert.equal(second.existingPid, 222);
  releaseWatchdogLock(first.lockPath, 999);
  assert.equal(fs.existsSync(first.lockPath), true);
  releaseWatchdogLock(first.lockPath, 222);
  assert.equal(fs.existsSync(first.lockPath), false);

  fs.writeFileSync(first.lockPath, JSON.stringify({ pid: 99999999 }));
  const reclaimed = acquireWatchdogLock(dir, { pid: 444, nowMs: NOW, alive: () => false });
  assert.equal(reclaimed.acquired, true);
  assert.equal(reclaimed.existingPid, 99999999);
  releaseWatchdogLock(reclaimed.lockPath, 444);
});

test('config env overrides and process parsing helpers', () => {
  const cfg = loadConfig({
    HOME: '/home/tester',
    AGENT_DECK_WATCHDOG_QUEUE_DIR: '/q',
    AGENT_DECK_WATCHDOG_STATE_DIR: '/s',
    AGENT_DECK_WATCHDOG_RUNNER_MATCH: 'my-runner.mjs',
    AGENT_DECK_WATCHDOG_STUCK_MS: '5000',
    AGENT_DECK_WATCHDOG_MAX_FAILURE_RETRIES: '4',
    AGENT_DECK_WATCHDOG_NO_REST: '1',
    AGENT_DECK_WATCHDOG_RESTART_RUNNER_CMD: 'echo restart',
  }, {});
  assert.equal(cfg.queueDir, '/q');
  assert.equal(cfg.stateDir, '/s');
  assert.equal(cfg.runnerMatch, 'my-runner.mjs');
  assert.equal(cfg.stuckThresholdMs, 5000);
  assert.equal(cfg.maxFailureRetries, 4);
  assert.equal(cfg.restGuard, false);
  assert.equal(cfg.restartRunnerCmd, 'echo restart');
  assert.equal(cfg.workSourceFile, '/s/work-source.json');
  assert.ok(DEFAULT_CONFIG.stuckThresholdMs > 0);

  const procs = parsePsOutput('  111 node luna-opencode-bridge.mjs\n  222 /usr/bin/other\n');
  assert.deepEqual(findRunnerPids(procs, 'luna-opencode-bridge.mjs', 999), [111]);
});

test('version matches package.json and CLI prints version/help/status', async (t) => {
  const pkg = readJson(path.join(__dirname, 'package.json'));
  assert.equal(pkg.version, WATCHDOG_VERSION);
  const cli = path.join(__dirname, 'watchdog.mjs');
  const v = spawnSync(process.execPath, [cli, '--version'], { encoding: 'utf8' });
  assert.equal(v.status, 0);
  assert.equal(v.stdout.trim(), WATCHDOG_VERSION);
  const h = spawnSync(process.execPath, [cli, '--help'], { encoding: 'utf8' });
  assert.equal(h.status, 0);
  assert.match(h.stdout, /--dry-run/);
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-deck-watchdog-cli-'));
  t.after(() => fs.rmSync(emptyDir, { recursive: true, force: true }));
  const s = spawnSync(process.execPath, [cli, '--status'], {
    encoding: 'utf8',
    env: { ...process.env, AGENT_DECK_WATCHDOG_STATE_DIR: emptyDir, AGENT_DECK_WATCHDOG_QUEUE_DIR: emptyDir },
  });
  assert.equal(s.status, 0);
  assert.match(s.stdout, /אין עדיין דוח watchdog/);
});
