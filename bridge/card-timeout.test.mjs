// Regression tests for the card timeout watchdog (bridge/card-timeout.mjs +
// runner integration): per-card time budget and heartbeat, stall detection,
// explicit timeout state, safe session interrupt, lock release so the queue
// continues, retry attempt+1 with evidence, max-attempts -> needs-me, healthy
// heartbeat not interrupted, and total budget exceeded even while progressing.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_TIMEOUT_WATCHDOG_CONFIG,
  buildProgressSignature,
  cardTimeoutMinutes,
  describeAttemptChange,
  detectProgress,
  evaluateTimeout,
  normalizeTimeoutWatchdogConfig,
  sanitizeAttemptSnapshot,
} from './card-timeout.mjs';
import { loadConfig } from './queue-runner.mjs';
import { loadNeedsMe } from './failure-triage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(HERE, 'queue-runner.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 9000, intervalMs = 40) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(intervalMs);
  }
  throw new Error(`waitFor timeout${lastErr ? `: ${lastErr.message}` : ''}`);
}
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); }
function tempDir(prefix = 'agent-deck-timeout-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

// Stub OpenCode API: prompt flags control the session lifecycle.
//   HANG                -> active forever until interrupted
//   PROGRESS:<ms>:<dur> -> active, tokens increase every <ms>, finishes after <dur>
//   DONE:<ms>           -> active for <ms> then succeeds
function startStub() {
  const sessions = new Map();
  const active = new Map();
  const interrupts = [];
  const created = [];
  let counter = 0;

  function startSession(id, text) {
    const s = sessions.get(id);
    if (!s) return;
    active.set(id, s);
    const progress = /PROGRESS:(\d+):(\d+)/.exec(text || '');
    const done = /DONE:(\d+)/.exec(text || '');
    const finish = () => {
      if (!active.has(id)) return;
      active.delete(id);
      if (s.ticker) clearInterval(s.ticker);
      s.outcome = 'succeeded';
    };
    if (progress) {
      const every = Number(progress[1]);
      const duration = Number(progress[2]);
      s.tokens = { input: 100, output: 5, reasoning: 1, cache: { read: 0, write: 0 } };
      s.ticker = setInterval(() => {
        if (!active.has(id)) return;
        s.tokens.input += 10;
        s.tokens.output += 2;
      }, every);
      s.timer = setTimeout(finish, duration);
    } else if (done) {
      s.tokens = { input: 100, output: 5, reasoning: 1, cache: { read: 0, write: 0 } };
      s.timer = setTimeout(finish, Number(done[1]));
    } else {
      // HANG: static tokens, stays active forever.
      s.tokens = { input: 100, output: 5, reasoning: 1, cache: { read: 0, write: 0 } };
    }
  }
  function interrupt(id) {
    const s = sessions.get(id);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    if (s.ticker) clearInterval(s.ticker);
    active.delete(id);
    s.interrupted = true;
    interrupts.push(id);
  }
  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const url = new URL(req.url, 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    let json = {};
    try { json = body ? JSON.parse(body) : {}; } catch {}
    const p = url.pathname;
    if (req.method === 'POST' && p === '/api/session') {
      const id = `ses_timeout_${++counter}`;
      const dir = json.location?.directory || '';
      sessions.set(id, { id, dir, title: json.title || '', tokens: { input: 100, output: 5 } });
      created.push({ id, dir });
      return send(200, { data: { id } });
    }
    let m = /^\/api\/session\/([^/]+)\/prompt$/.exec(p);
    if (req.method === 'POST' && m) {
      startSession(m[1], json.text || '');
      return send(200, { data: { ok: true } });
    }
    m = /^\/api\/session\/([^/]+)\/interrupt$/.exec(p);
    if (req.method === 'POST' && m) {
      interrupt(m[1]);
      return send(200, { data: { ok: true } });
    }
    if (req.method === 'GET' && p === '/api/session/active') {
      const data = {};
      for (const id of active.keys()) data[id] = { type: 'running' };
      return send(200, { data });
    }
    m = /^\/api\/session\/([^/]+)\/message$/.exec(p);
    if (req.method === 'GET' && m) return send(200, { data: [] });
    m = /^\/api\/session\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      const data = { id: m[1], outcome: s?.outcome ?? (active.has(m[1]) ? null : 'succeeded'), tokens: s?.tokens ?? null };
      return send(200, { data });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        stats() { return { interrupts: [...interrupts], created: [...created], active: [...active.keys()] }; },
        async close() {
          for (const id of [...active.keys()]) interrupt(id);
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}

function setupWorkdir() {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'password'), 'test-only-password\n');
  return dir;
}
function startBridge({ dir, base, allowedDirs, extraEnv = {} }) {
  const child = spawn(process.execPath, [RUNNER], {
    env: {
      ...process.env,
      AGENT_DECK_BRIDGE_DIR: dir,
      AGENT_DECK_BRIDGE_BASE: base,
      AGENT_DECK_BRIDGE_ALLOWED_DIRS: allowedDirs.join(','),
      AGENT_DECK_BRIDGE_POLL_MS: '25',
      AGENT_DECK_BRIDGE_CARD_POLL_MS: '20',
      AGENT_DECK_BRIDGE_IDLE_GRACE_MS: '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d.toString(); });
  child.stderr.on('data', (d) => { output += d.toString(); });
  return {
    child,
    output: () => output,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((r) => child.once('exit', r)),
        sleep(1500).then(() => { try { child.kill('SIGKILL'); } catch {} }),
      ]);
    },
  };
}
function card(id, directory, timeoutMinutes, extra = {}) {
  return {
    id,
    title: `timeout test ${id}`,
    directory,
    prompt: `timeout regression ${id}`,
    agent: 'builder',
    timeout_minutes: timeoutMinutes,
    ...extra,
  };
}
async function waitReport(dir, lane, id, states = null) {
  return waitFor(() => {
    const r = readJson(path.join(dir, 'reports', `${lane}-${id}.json`));
    if (!r) return null;
    if (states && !states.includes(r.state)) return null;
    return r;
  });
}

test('timeout watchdog config + pure helpers: budget clamp, progress kinds, total vs stall', () => {
  assert.deepEqual(normalizeTimeoutWatchdogConfig(undefined, {}), DEFAULT_TIMEOUT_WATCHDOG_CONFIG);
  assert.equal(normalizeTimeoutWatchdogConfig({}, { AGENT_DECK_BRIDGE_TIMEOUT_WATCHDOG: '0' }).enabled, false);
  assert.equal(normalizeTimeoutWatchdogConfig({ enabled: false }, { AGENT_DECK_BRIDGE_TIMEOUT_WATCHDOG: '1' }).enabled, true);
  assert.equal(normalizeTimeoutWatchdogConfig({}, { AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '250' }).stallTimeoutMs, 250);
  assert.equal(normalizeTimeoutWatchdogConfig({}, { AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '-1' }).stallTimeoutMs, DEFAULT_TIMEOUT_WATCHDOG_CONFIG.stallTimeoutMs);
  assert.equal(loadConfig({ AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '333' }, []).timeoutWatchdog.stallTimeoutMs, 333);

  const cfg = { defaultTimeoutMinutes: 30, minTimeoutMinutes: 1, maxTimeoutMinutes: 120 };
  assert.equal(cardTimeoutMinutes({ timeout_minutes: 45 }, cfg), 45);
  assert.equal(cardTimeoutMinutes({ timeout_minutes: 500 }, cfg), 120);
  assert.equal(cardTimeoutMinutes({ timeout_minutes: 0.1 }, cfg), 1);
  assert.equal(cardTimeoutMinutes({ timeout_minutes: 'bad' }, cfg), 30);
  assert.equal(cardTimeoutMinutes({}, cfg), 30);

  const base = buildProgressSignature({ info: { tokens: { input: 10 }, context_tokens: 50 }, usage: { cumulativeInput: 10 } });
  const same = buildProgressSignature({ info: { tokens: { input: 10 }, context_tokens: 50 }, usage: { cumulativeInput: 10 } });
  const tokens = buildProgressSignature({ info: { tokens: { input: 20 }, context_tokens: 50 }, usage: { cumulativeInput: 20 } });
  const event = buildProgressSignature({ info: { tokens: { input: 10 }, context_tokens: 50, outcome: 'succeeded' }, usage: { cumulativeInput: 10 } });
  const file = buildProgressSignature({ info: { tokens: { input: 10 }, context_tokens: 50 }, usage: { cumulativeInput: 10 }, fileFingerprint: 'a:1:2' });
  assert.equal(detectProgress(null, base).kind, 'start');
  assert.equal(detectProgress(base, same).changed, false);
  assert.equal(detectProgress(base, tokens).kind, 'tokens');
  assert.equal(detectProgress(base, event).kind, 'event');
  assert.equal(detectProgress(base, file).kind, 'file');

  const fresh = evaluateTimeout({ now: 1000, startedAtMs: 0, lastProgressAtMs: 900, timeoutMs: 60000, stallTimeoutMs: 500 });
  assert.equal(fresh.timedOut, false);
  const stalled = evaluateTimeout({ now: 1000, startedAtMs: 0, lastProgressAtMs: 400, timeoutMs: 60000, stallTimeoutMs: 500 });
  assert.equal(stalled.timedOut, true);
  assert.equal(stalled.reason, 'stall');
  assert.equal(stalled.limitMs, 500);
  // Total budget wins even when progress/heartbeat is fresh.
  const total = evaluateTimeout({ now: 1000, startedAtMs: 0, lastProgressAtMs: 990, timeoutMs: 600, stallTimeoutMs: 500 });
  assert.equal(total.timedOut, true);
  assert.equal(total.reason, 'total-budget');
  assert.equal(total.limitMs, 600);
  assert.equal(total.sinceProgressMs, 10);

  const first = describeAttemptChange(null, { attempt: 1, elapsed_ms: 200, limit_ms: 200, reason: 'stall' });
  assert.equal(first.summary, 'first attempt');
  const changed = describeAttemptChange(
    { attempt: 1, elapsed_ms: 200, limit_ms: 200, reason: 'stall', last_progress_kind: 'start' },
    { attempt: 2, elapsed_ms: 350, limit_ms: 200, reason: 'stall', last_progress_kind: 'tokens' }
  );
  assert.equal(changed.changed, true);
  assert.match(changed.summary, /elapsed_ms 200 -> 350/);
  assert.match(changed.summary, /last_progress start -> tokens/);
  const sameChange = describeAttemptChange(
    { attempt: 1, elapsed_ms: 200, limit_ms: 200, reason: 'stall' },
    { attempt: 2, elapsed_ms: 200, limit_ms: 200, reason: 'stall' }
  );
  assert.equal(sameChange.changed, false);
  assert.equal(sameChange.summary, 'no change from previous attempt');
  assert.equal(sanitizeAttemptSnapshot({ attempt: 2, elapsed_ms: 10, reason: 'stall', secret: 'x' }).secret, undefined);
});

test('waiting -> running -> done: outbox carries start, heartbeat, last progress, limit and attempt', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-timeout-repo-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    const c = card('wait-done-card', repo, 1, { prompt: 'timeout regression DONE:140' });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-wait-done', cards: [c] });
    const running = await waitFor(() => {
      const o = readJson(path.join(dir, 'outbox-main.json'));
      return o?.id === 'wait-done-card' && o.state === 'running' && o.started_at ? o : null;
    });
    assert.equal(running.attempt, 1);
    assert.equal(running.max_attempts, 2);
    assert.equal(running.timeout_minutes, 1);
    assert.equal(running.timeout_ms, 60000);
    assert.equal(running.last_progress_kind, 'start');
    assert.ok(Number.isFinite(Date.parse(running.started_at)));
    assert.ok(Number.isFinite(Date.parse(running.heartbeat_at)));
    assert.ok(Number.isFinite(Date.parse(running.last_progress_at)));
    const heartbeat = await waitFor(() => {
      const o = readJson(path.join(dir, 'outbox-main.json'));
      return o?.state === 'running' && Date.parse(o.heartbeat_at) >= Date.parse(running.heartbeat_at) ? o : null;
    });
    assert.ok(Date.parse(heartbeat.heartbeat_at) >= Date.parse(running.heartbeat_at));
    const report = await waitReport(dir, 'main', 'wait-done-card', ['done']);
    assert.equal(report.state, 'done');
    assert.equal(report.timeout, undefined);
    assert.equal(report.attempt, 1);
    assert.equal(report.timeout_minutes, 1);
    assert.ok(Number.isFinite(Date.parse(report.finished_at)));
    const outbox = readJson(path.join(dir, 'outbox-main.json'));
    assert.equal(outbox.state, 'done');
    assert.equal(stub.stats().interrupts.length, 0);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('healthy heartbeat/progress is never interrupted by the stall limit', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-timeout-repo-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, {
    minTimeoutMinutes: 0.001,
    failureTriage: { enabled: true, maxAttempts: 2, retryDelayMs: 100 },
  });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath, AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '160' },
  });
  try {
    // Tokens progress every 30ms (< 160ms stall); total 420ms < 600ms budget.
    const c = card('healthy-card', repo, 0.01, { prompt: 'timeout regression PROGRESS:30:420' });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-healthy', cards: [c] });
    const report = await waitReport(dir, 'main', 'healthy-card', ['done']);
    assert.equal(report.state, 'done');
    assert.equal(report.timeout, undefined);
    assert.ok(report.progress_events >= 3, `expected progress events, got ${report.progress_events}`);
    assert.ok(['tokens', 'event'].includes(report.last_progress_kind));
    assert.equal(stub.stats().interrupts.length, 0);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('running -> timeout (stall) -> back to queue with attempt+1, lock released and next card runs', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-timeout-repo-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, {
    minTimeoutMinutes: 0.001,
    failureTriage: { enabled: true, maxAttempts: 2, retryDelayMs: 5000 },
  });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath, AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '180' },
  });
  try {
    // Both cards share the same directory: next card can start only after the
    // timed-out card releases its lane + directory locks.
    const hang = card('hang-card', repo, 1, { prompt: 'timeout regression HANG' });
    const next = card('next-card', repo, 1, { prompt: 'timeout regression DONE:60' });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-timeout-next', cards: [hang, next] });
    const report = await waitReport(dir, 'main', 'hang-card', ['timeout']);
    assert.equal(report.state, 'timeout');
    assert.equal(report.timeout_reason, 'stall');
    assert.equal(report.error, 'timeout:stall');
    assert.equal(report.interrupted, true);
    assert.equal(report.attempt, 1);
    assert.equal(report.max_attempts, 2);
    assert.equal(report.timeout.reason, 'stall');
    assert.equal(report.timeout.limit_ms, 180);
    assert.ok(report.timeout.elapsed_ms >= 180);
    assert.equal(report.timeout.attempt, 1);
    assert.equal(report.timeout.previous_attempt, null);
    assert.equal(report.timeout.since_previous.summary, 'first attempt');
    assert.ok(Number.isFinite(Date.parse(report.timeout.last_progress_at)));
    assert.equal(report.timeout.last_progress_kind, 'start');
    assert.equal(stub.stats().interrupts.length, 1);

    // Returned to queue with attempt 2, reason/limit/elapsed and changed-since info.
    const state = await waitFor(() => {
      const st = readJson(path.join(dir, 'state-main.json'));
      return st?.retries?.['hang-card']?.attempt === 2 ? st : null;
    });
    const retryEntry = state.retries['hang-card'];
    assert.equal(retryEntry.max_attempts, 2);
    assert.equal(retryEntry.timeout_reason, 'stall');
    assert.equal(retryEntry.limit_ms, 180);
    assert.ok(retryEntry.elapsed_ms >= 180);
    assert.equal(retryEntry.previous_attempt.attempt, 1);
    assert.equal(retryEntry.previous_attempt.reason, 'stall');
    assert.ok(Date.parse(retryEntry.not_before) > Date.now());
    assert.equal(state.processed.includes('hang-card'), false);

    const outbox = await waitFor(() => {
      const o = readJson(path.join(dir, 'outbox-main.json'));
      return o?.id === 'next-card' && o.state === 'done' ? o : null;
    });
    assert.equal(outbox.state, 'done');
    const nextReport = await waitReport(dir, 'main', 'next-card', ['done']);
    assert.equal(nextReport.state, 'done');
    const summary = readJson(path.join(dir, 'queue-outbox-main.json'));
    const hangResult = summary.results.find((r) => r.id === 'hang-card');
    assert.equal(hangResult.state, 'retrying');
    assert.equal(summary.results.find((r) => r.id === 'next-card').state, 'done');

    // Queue-outbox/report for hang-card carry triage + timeout details from the timeout run.
    const hangOutboxRetry = (() => {
      const r = readJson(path.join(dir, 'reports', 'main-hang-card.json'));
      return r;
    })();
    assert.equal(hangOutboxRetry.triage.status, 'retrying');
    assert.equal(hangOutboxRetry.triage.attempt, 2);
    assert.equal(hangOutboxRetry.triage.timeout.reason, 'stall');
    assert.equal(hangOutboxRetry.triage.timeout.limit_ms, 180);

    // Locks were released so the next card could run in the same directory.
    const locksDir = path.join(dir, 'locks');
    const lockFiles = fs.existsSync(locksDir)
      ? fs.readdirSync(locksDir).filter((n) => n.startsWith('lane-') || n.startsWith('dir-'))
      : [];
    assert.deepEqual(lockFiles, []);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('repeated timeout -> needs-me with evidence after max attempts', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-timeout-repo-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, {
    minTimeoutMinutes: 0.001,
    failureTriage: { enabled: true, maxAttempts: 2, retryDelayMs: 90 },
  });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath, AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '150' },
  });
  try {
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-timeout-park',
      cards: [card('hang-park-card', repo, 1, { prompt: 'timeout regression HANG' })],
    });
    const item = await waitFor(() => {
      const nm = loadNeedsMe(dir);
      return nm.items.find((it) => it.id === 'hang-park-card') || null;
    }, 12000);
    assert.equal(item.status, 'parked');
    assert.equal(item.classification, 'transient');
    assert.equal(item.reason, 'max-attempts');
    assert.equal(item.lane, 'main');
    assert.equal(item.evidence.attempts, 2);
    assert.equal(item.evidence.max_attempts, 2);
    assert.equal(item.evidence.timeout_reason, 'stall');
    assert.equal(item.evidence.last_error, 'timeout:stall');
    assert.equal(item.evidence.last_state, 'timeout');
    assert.equal(item.evidence.limit_ms, 150);
    assert.ok(item.evidence.elapsed_ms >= 150);
    assert.ok(Number.isFinite(Date.parse(item.evidence.started_at)));
    assert.ok(Number.isFinite(Date.parse(item.evidence.ended_at)));
    assert.ok(Number.isFinite(Date.parse(item.evidence.last_progress_at)));
    assert.equal(item.evidence.previous_attempt.attempt, 1);
    assert.equal(item.evidence.previous_attempt.reason, 'stall');
    assert.match(item.evidence.changed_since_previous, /elapsed_ms/);
    assert.ok(item.evidence.audit_ref);

    const outbox = readJson(path.join(dir, 'outbox-main.json'));
    assert.equal(outbox.state, 'parked');
    assert.equal(outbox.triage.classification, 'transient');
    assert.equal(outbox.triage.attempt, 2);
    assert.equal(outbox.triage.max_attempts, 2);
    assert.equal(outbox.timeout_reason, 'stall');

    const state = readJson(path.join(dir, 'state-main.json'));
    assert.equal(state.processed.includes('hang-park-card'), true);
    assert.equal('hang-park-card' in (state.retries || {}), false);
    const stats = stub.stats();
    assert.equal(stats.created.length, 2);
    assert.equal(stats.interrupts.length, 2);
    await sleep(250);
    assert.equal(stub.stats().created.length, 2);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('total time budget is exceeded even while heartbeat and progress continue', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-timeout-repo-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, {
    minTimeoutMinutes: 0.002,
    failureTriage: { enabled: true, maxAttempts: 2, retryDelayMs: 5000 },
  });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: {
      AGENT_DECK_BRIDGE_CONFIG: configPath,
      AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS: '60000',
    },
  });
  try {
    // Tokens progress every 30ms (heartbeat healthy) but the 240ms total budget expires first.
    const c = card('total-budget-card', repo, 0.004, { prompt: 'timeout regression PROGRESS:30:5000' });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-total', cards: [c] });
    const report = await waitReport(dir, 'main', 'total-budget-card', ['timeout']);
    assert.equal(report.state, 'timeout');
    assert.equal(report.timeout_reason, 'total-budget');
    assert.equal(report.error, 'timeout:total-budget');
    assert.equal(report.interrupted, true);
    assert.equal(report.timeout.reason, 'total-budget');
    assert.equal(report.timeout.limit_ms, 240);
    assert.equal(report.timeout.total_limit_ms, 240);
    assert.ok(report.timeout.elapsed_ms >= 240);
    assert.ok(report.progress_events >= 2, `expected live progress, got ${report.progress_events}`);
    assert.equal(report.last_progress_kind, 'tokens');
    assert.ok(report.timeout.since_progress_ms < 240);
    assert.equal(report.timeout.attempt, 1);
    assert.equal(stub.stats().interrupts.length, 1);
    assert.match(bridge.output(), /card total-budget-card timeout \(total-budget\)/);
    const state = await waitFor(() => {
      const st = readJson(path.join(dir, 'state-main.json'));
      return st?.retries?.['total-budget-card']?.attempt === 2 ? st : null;
    });
    assert.equal(state.retries['total-budget-card'].timeout_reason, 'total-budget');
    assert.equal(state.retries['total-budget-card'].limit_ms, 240);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});
