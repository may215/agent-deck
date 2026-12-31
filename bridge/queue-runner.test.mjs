// Regression tests for the generic multi-lane Agent Deck queue runner
// (1..N configured lanes, default main/side).
// Uses a temp bridge directory, temp allowed directories and a local stub HTTP API.
// Never touches real repositories, real queue files, or secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  DEFAULT_FILTERS,
  DEFAULT_LANES,
  LANES,
  MAX_SESSION_CONTEXT_TOKENS,
  evaluateLimits,
  extractTexts,
  filterTexts,
  loadConfig,
  normalizeLanes,
  recordBridgeDisconnect,
  redactSecrets,
  sanitizeReport,
  short,
  validateCard,
} from './queue-runner.mjs';
import {
  PROGRESS_EVENTS_FILE,
  PROGRESS_HEARTBEAT_FILE,
  readProgressEvents,
  readProgressHeartbeat,
} from './progress-events.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(HERE, 'queue-runner.mjs');
const FAKE_OPENAI_KEY = 'sk-' + 'test1234567890abcdef';
const FAKE_GITHUB_TOKEN = 'ghp' + '_' + 'abcdefghijklmnopqrstuvwxyz123456';
const FAKE_PASSWORD_VALUE = 'hunter' + '2';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 9000, intervalMs = 60) {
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
function tempDir(prefix = 'agent-deck-runner-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

function startStub() {
  const sessions = new Map();
  const active = new Map();
  const dirActive = new Map();
  const dirMax = new Map();
  const created = [];
  const interrupts = [];
  const stats = { maxOverall: 0, maxByDir: {}, interruptions: 0 };
  let counter = 0;

  function incDir(dir) {
    const n = (dirActive.get(dir) || 0) + 1;
    dirActive.set(dir, n);
    dirMax.set(dir, Math.max(dirMax.get(dir) || 0, n));
    stats.maxByDir[dir] = dirMax.get(dir);
    stats.maxOverall = Math.max(stats.maxOverall, active.size);
  }
  function decDir(dir) {
    const n = (dirActive.get(dir) || 1) - 1;
    if (n <= 0) dirActive.delete(dir); else dirActive.set(dir, n);
  }
  function finish(id) {
    const s = sessions.get(id);
    if (!s || !active.has(id)) return;
    active.delete(id);
    decDir(s.dir);
    s.outcome = 'succeeded';
    s.completedAt = Date.now();
  }
  function startSession(id, text) {
    const s = sessions.get(id);
    if (!s) return;
    const delayMatch = /DELAY:(\d+)/.exec(text || '');
    const delay = delayMatch ? Number(delayMatch[1]) : 300;
    const tokenMatch = /TOKENS:(\d+)/.exec(text || '');
    const contextMatch = /CONTEXT:(\d+)/.exec(text || '');
    const input = tokenMatch ? Number(tokenMatch[1]) : /HUGE_TOKENS/.test(text || '') ? 120000 : 120;
    s.tokens = { input, output: 10, reasoning: 1, cache: { read: 0, write: 0 } };
    if (contextMatch) s.context_tokens = Number(contextMatch[1]);
    active.set(id, s);
    incDir(s.dir);
    s.timer = setTimeout(() => finish(id), delay);
  }
  function interrupt(id) {
    const s = sessions.get(id);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    if (active.has(id)) {
      active.delete(id);
      decDir(s.dir);
    }
    s.interrupted = true;
    interrupts.push(id);
    stats.interruptions += 1;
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
      const id = `ses_stub_${++counter}`;
      const dir = json.location?.directory || '';
      sessions.set(id, { id, dir, title: json.title || '', tokens: { input: 100, output: 10 } });
      created.push({ id, dir, title: json.title || '' });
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
    if (req.method === 'GET' && m) {
      return send(200, { data: [{
        parts: [
          { type: 'text', text: `stub result ${m[1]} ${FAKE_OPENAI_KEY}` },
          { type: 'reasoning', text: 'hidden reasoning must be filtered' },
        ],
      }] });
    }
    m = /^\/api\/session\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      const data = { id: m[1], outcome: s?.outcome ?? (active.has(m[1]) ? null : 'succeeded'), tokens: s?.tokens ?? null };
      if (s?.context_tokens !== undefined) data.context_tokens = s.context_tokens;
      return send(200, { data });
    }
    if (req.method === 'GET' && p === '/__stats') {
      return send(200, {
        activeOverall: active.size,
        maxOverall: stats.maxOverall,
        maxByDir: stats.maxByDir,
        created,
        interrupts,
        sessions: [...sessions.values()].map((s) => ({ id: s.id, dir: s.dir, title: s.title, interrupted: !!s.interrupted })),
      });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        async stats() {
          const r = await fetch(`http://127.0.0.1:${port}/__stats`);
          return r.json();
        },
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
      AGENT_DECK_BRIDGE_POLL_MS: '40',
      AGENT_DECK_BRIDGE_CARD_POLL_MS: '30',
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
function card(id, directory, delay = 200, extra = {}) {
  return {
    id,
    title: `test ${id}`,
    directory,
    prompt: `Regression test card DELAY:${delay}`,
    agent: 'build',
    timeout_minutes: 1,
    ...extra,
  };
}
async function waitReport(dir, lane, id, states = null) {
  const p = path.join(dir, 'reports', `${lane}-${id}.json`);
  return waitFor(() => {
    const r = readJson(p);
    if (!r) return null;
    if (states && !states.includes(r.state)) return null;
    return r;
  });
}

test('two lanes run in parallel with separate reports, outbox files and filtered output', async () => {
  const dir = setupWorkdir();
  const repoA = tempDir('agent-deck-repo-a-');
  const repoB = tempDir('agent-deck-repo-b-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repoA, repoB] });
  try {
    const mainCard = card('main-par-card', repoA, 700);
    mainCard.prompt = `Regression test card DELAY:700 TOKEN: ${FAKE_OPENAI_KEY}`;
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-par', cards: [mainCard] });
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side-par', cards: [card('side-par-card', repoB, 700)] });
    const [mainReport, sideReport] = await Promise.all([
      waitReport(dir, 'main', 'main-par-card', ['done']),
      waitReport(dir, 'side', 'side-par-card', ['done']),
    ]);
    assert.equal(mainReport.lane, 'main');
    assert.equal(sideReport.lane, 'side');
    assert.equal(mainReport.session_id.includes('ses_stub_'), true);
    assert.notEqual(mainReport.session_id, sideReport.session_id);
    const st = await stub.stats();
    assert.ok(st.maxOverall >= 2, `expected 2 concurrent sessions, got ${st.maxOverall}`);
    assert.ok(fs.existsSync(path.join(dir, 'outbox-main.json')));
    assert.ok(fs.existsSync(path.join(dir, 'outbox-side.json')));
    assert.ok(fs.existsSync(path.join(dir, 'state-main.json')));
    assert.ok(fs.existsSync(path.join(dir, 'state-side.json')));
    assert.deepEqual(readJson(path.join(dir, 'queue-outbox-main.json')).results.map((r) => r.id), ['main-par-card']);
    assert.deepEqual(readJson(path.join(dir, 'queue-outbox-side.json')).results.map((r) => r.id), ['side-par-card']);
    // Token-saving filters: secret redacted, reasoning skipped, prompt never stored/logged.
    assert.equal(JSON.stringify(mainReport).includes(FAKE_OPENAI_KEY), false);
    assert.match(mainReport.last_texts[0], /\[redacted\]/);
    assert.equal(JSON.stringify(mainReport).includes('hidden reasoning'), false);
    assert.equal(JSON.stringify(mainReport).includes('Regression test card'), false);
    assert.equal(bridge.output().includes(FAKE_OPENAI_KEY), false);
    assert.equal(bridge.output().includes('Regression test card'), false);
    assert.match(bridge.output(), /\[main\] card main-par-card done/);
    assert.match(bridge.output(), /\[side\] card side-par-card done/);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repoA); cleanup(repoB);
  }
});

test('two lanes never run the same directory together; waiting card stays pending and is reported', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-shared-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-same', cards: [card('main-same-dir', repo, 900)] });
    await waitFor(async () => (await stub.stats()).activeOverall === 1);
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side-same', cards: [card('side-same-dir', repo, 200)] });
    const waitingSeen = await waitFor(() => {
      const qo = readJson(path.join(dir, 'queue-outbox-side.json'));
      const wf = readJson(path.join(dir, 'waiting-side.json'));
      return (qo?.waiting || []).find((w) => w.id === 'side-same-dir') ||
        (wf?.waiting || []).find((w) => w.id === 'side-same-dir') || null;
    });
    assert.equal(waitingSeen.reason, 'directory_locked');
    assert.equal(waitingSeen.blocked_by.lane, 'main');
    const sideStateDuring = readJson(path.join(dir, 'state-side.json'));
    assert.ok(!(sideStateDuring?.processed || []).includes('side-same-dir'));
    assert.equal(fs.existsSync(path.join(dir, 'reports', 'side-side-same-dir.json')), false);
    const [mainReport, sideReport] = await Promise.all([
      waitReport(dir, 'main', 'main-same-dir', ['done']),
      waitReport(dir, 'side', 'side-same-dir', ['done']),
    ]);
    assert.equal(mainReport.state, 'done');
    assert.equal(sideReport.state, 'done');
    const st = await stub.stats();
    assert.equal(st.maxByDir[repo], 1, `same directory ran concurrently: ${JSON.stringify(st.maxByDir)}`);
    assert.ok(readJson(path.join(dir, 'state-side.json')).processed.includes('side-same-dir'));
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('lane STOP stops only its lane; global STOP stops both; STOP files are never deleted', async () => {
  const dir = setupWorkdir();
  const repoA = tempDir('agent-deck-repo-stop-a-');
  const repoB = tempDir('agent-deck-repo-stop-b-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repoA, repoB] });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-stop', cards: [card('main-stop-card', repoA, 1800)] });
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side-stop', cards: [card('side-stop-card', repoB, 1800)] });
    await waitFor(async () => (await stub.stats()).activeOverall === 2);
    writeJson(path.join(dir, 'STOP-side'), { reason: 'test lane stop' });
    const sideReport = await waitReport(dir, 'side', 'side-stop-card', ['stopped']);
    const mainReport = await waitReport(dir, 'main', 'main-stop-card', ['done']);
    assert.equal(sideReport.stop_reason, 'lane-stop');
    assert.equal(mainReport.state, 'done');
    assert.equal(fs.existsSync(path.join(dir, 'STOP-side')), true);
    assert.equal(fs.existsSync(path.join(dir, 'STOP')), false);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repoA); cleanup(repoB);
  }

  const dir2 = setupWorkdir();
  const repoC = tempDir('agent-deck-repo-gstop-c-');
  const repoD = tempDir('agent-deck-repo-gstop-d-');
  const stub2 = await startStub();
  const bridge2 = startBridge({ dir: dir2, base: stub2.base, allowedDirs: [repoC, repoD] });
  try {
    writeJson(path.join(dir2, 'queue-main.json'), { queue_id: 'q-main-gstop', cards: [card('main-gstop-card', repoC, 1800)] });
    writeJson(path.join(dir2, 'queue-side.json'), { queue_id: 'q-side-gstop', cards: [card('side-gstop-card', repoD, 1800)] });
    await waitFor(async () => (await stub2.stats()).activeOverall === 2);
    writeJson(path.join(dir2, 'STOP'), { reason: 'test global stop' });
    const [m, s] = await Promise.all([
      waitReport(dir2, 'main', 'main-gstop-card', ['stopped']),
      waitReport(dir2, 'side', 'side-gstop-card', ['stopped']),
    ]);
    assert.equal(m.stop_reason, 'global-stop');
    assert.equal(s.stop_reason, 'global-stop');
    assert.equal(fs.existsSync(path.join(dir2, 'STOP')), true);
    assert.equal(readJson(path.join(dir2, 'queue-outbox-main.json')).state, 'stopped');
    assert.equal(readJson(path.join(dir2, 'queue-outbox-side.json')).state, 'stopped');
  } finally {
    await bridge2.stop();
    await stub2.close();
    cleanup(dir2); cleanup(repoC); cleanup(repoD);
  }
});

test('unauthorized directory is rejected and reported; legacy queue.json runs as main with state migration', async () => {
  const dir = setupWorkdir();
  const repoGood = tempDir('agent-deck-repo-good-');
  const repoBad = tempDir('agent-deck-repo-bad-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repoGood] });
  try {
    writeJson(path.join(dir, 'queue-side.json'), {
      queue_id: 'q-side-reject',
      cards: [card('side-bad-dir', repoBad, 200), card('side-good-dir', repoGood, 200)],
    });
    const rejected = await waitReport(dir, 'side', 'side-bad-dir', ['rejected']);
    assert.equal(rejected.reason, 'directory_not_allowed');
    assert.match(rejected.error, /directory not allowed/);
    const good = await waitReport(dir, 'side', 'side-good-dir', ['done']);
    assert.equal(good.state, 'done');
    const summary = readJson(path.join(dir, 'queue-outbox-side.json'));
    assert.equal(summary.state, 'done');
    assert.equal(summary.results.find((r) => r.id === 'side-bad-dir').state, 'rejected');
    const stSide = readJson(path.join(dir, 'state-side.json'));
    assert.ok(stSide.processed.includes('side-bad-dir'));
    assert.ok(stSide.rejected.some((r) => r.id === 'side-bad-dir' && r.reason === 'directory_not_allowed'));
    const ss = await stub.stats();
    assert.equal(ss.created.length, 1);
    assert.equal(ss.created[0].dir, repoGood);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repoGood); cleanup(repoBad);
  }

  const legacyDir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-legacy-');
  const stub2 = await startStub();
  const bridge2 = startBridge({ dir: legacyDir, base: stub2.base, allowedDirs: [repo] });
  try {
    writeJson(path.join(legacyDir, 'bridge-state.json'), { processed: ['legacy-old-card'] });
    writeJson(path.join(legacyDir, 'queue.json'), {
      queue_id: 'legacy-queue-1',
      cards: [card('legacy-old-card', repo, 200), card('legacy-card-1', repo, 200)],
    });
    const report = await waitReport(legacyDir, 'main', 'legacy-card-1', ['done']);
    assert.equal(report.lane, 'main');
    assert.equal(fs.existsSync(path.join(legacyDir, 'reports', 'legacy-card-1.json')), true);
    const legacyOutbox = readJson(path.join(legacyDir, 'queue-outbox.json'));
    assert.equal(legacyOutbox.queue_id, 'legacy-queue-1');
    assert.equal(legacyOutbox.state, 'done');
    assert.deepEqual(legacyOutbox.results.map((r) => r.id), ['legacy-card-1']);
    assert.equal(readJson(path.join(legacyDir, 'outbox.json')).lane, 'main');
    const state = readJson(path.join(legacyDir, 'state-main.json'));
    assert.ok(state.processed.includes('legacy-old-card'));
    assert.ok(state.processed.includes('legacy-card-1'));
  } finally {
    await bridge2.stop();
    await stub2.close();
    cleanup(legacyDir); cleanup(repo);
  }
});

test('session context ceiling is separate from cumulative card token budget', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-tokens-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    const big = card('main-token-card-500k', repo, 500, { token_budget: 500000 });
    big.prompt = 'TOKENS:120000 CONTEXT:60000 DELAY:300';
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-token-500k', cards: [big] });
    const bigReport = await waitReport(dir, 'main', 'main-token-card-500k', ['done', 'token-budget-exceeded', 'context-ceiling-exceeded']);
    assert.equal(bigReport.state, 'done');
    assert.equal(bigReport.token_budget, 500000);
    assert.equal(bigReport.session_context_ceiling, MAX_SESSION_CONTEXT_TOKENS);

    const small = card('main-token-card-50k', repo, 2000, { token_budget: 50000 });
    small.prompt = 'TOKENS:120000 CONTEXT:60000 DELAY:1500';
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-token-50k', cards: [small] });
    const smallReport = await waitReport(dir, 'main', 'main-token-card-50k', ['token-budget-exceeded']);
    assert.equal(smallReport.limit_reason, 'card-token-budget');
    assert.equal(smallReport.limit_value, 50000);

    const context = card('main-context-card', repo, 2000, { token_budget: 500000 });
    context.prompt = 'TOKENS:120000 CONTEXT:100001 DELAY:1500';
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-context', cards: [context] });
    const contextReport = await waitReport(dir, 'main', 'main-context-card', ['context-ceiling-exceeded']);
    assert.equal(contextReport.limit_reason, 'session-context-ceiling');
    assert.equal(contextReport.limit_value, 100000);
    assert.equal((await stub.stats()).interrupts.length, 2);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('token-saving filters redact secrets and cap report text, git state and logs', () => {
  assert.equal(redactSecrets('token: abc123'), '[redacted]');
  assert.equal(redactSecrets(`${FAKE_OPENAI_KEY} ${FAKE_GITHUB_TOKEN}`).includes('sk-test'), false);
  assert.equal(redactSecrets(FAKE_GITHUB_TOKEN).includes('ghp_'), false);
  assert.equal(short('a\n  b   c', 100), 'a b c');
  assert.equal(short('x'.repeat(50), 10).length, 10);
  assert.deepEqual(filterTexts([' one ', 'two', 'three'], { ...DEFAULT_FILTERS, maxReportTexts: 2 }), ['one', 'two']);
  assert.equal(filterTexts(['x'.repeat(100)], { ...DEFAULT_FILTERS, maxReportTextChars: 20, maxReportTotalChars: 20 })[0].length, 20);
  const extracted = extractTexts({ data: [{ parts: [
    { type: 'reasoning', text: 'skip me' },
    { type: 'text', text: `visible ${FAKE_OPENAI_KEY}` },
  ] }] });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].includes('skip me'), false);
  assert.equal(extracted[0].includes('sk-test'), false);
  const report = sanitizeReport({
    title: 'token: secretvalue',
    error: `password=${FAKE_PASSWORD_VALUE} ` + 'e'.repeat(1000),
    tokens: { input: 5, output: 2, secret: 'drop' },
    last_texts: [`ok ${FAKE_OPENAI_KEY}`],
    git: { branch: 'main', changed_files: ['a'.repeat(500)], diff_stat: 'd'.repeat(5000) },
  });
  assert.equal(JSON.stringify(report).includes('secretvalue'), false);
  assert.equal(JSON.stringify(report).includes(FAKE_PASSWORD_VALUE), false);
  assert.equal(JSON.stringify(report).includes('sk-test'), false);
  assert.equal(report.error.length <= DEFAULT_FILTERS.maxErrorChars, true);
  assert.equal(report.git.diff_stat.length <= DEFAULT_FILTERS.maxDiffStatChars, true);
});

test('limits are independent, config clamps context ceiling to 100K and validates allowed directories', () => {
  const c = loadConfig({
    AGENT_DECK_BRIDGE_SESSION_CONTEXT_CEILING: '500000',
    AGENT_DECK_BRIDGE_DEFAULT_CARD_TOKEN_BUDGET: '750000',
    AGENT_DECK_BRIDGE_ALLOWED_DIRS: '/tmp/allowed-a,/tmp/allowed-b',
  }, ['node', 'queue-runner.mjs']);
  assert.equal(c.sessionContextCeiling, 100000);
  assert.equal(c.defaultCardTokenBudget, 750000);
  assert.equal(validateCard({ id: 'card-abc', directory: '/tmp/allowed-a', prompt: 'ok' }, c).ok, true);
  assert.equal(validateCard({ id: 'card-abc', directory: '/tmp/not-allowed', prompt: 'ok' }, c).reason, 'directory_not_allowed');
  assert.equal(validateCard({ id: 'x', directory: '/tmp/allowed-a', prompt: 'ok' }, c).reason, 'invalid_id');
  assert.equal(evaluateLimits({ cumulativeInputTokens: 120000, contextTokens: 60000, cardTokenBudget: 500000, sessionContextCeiling: 100000 }).exceeded, null);
  assert.equal(evaluateLimits({ cumulativeInputTokens: 120000, contextTokens: null, cardTokenBudget: 500000, sessionContextCeiling: 100000 }).exceeded, null);
  assert.equal(evaluateLimits({ cumulativeInputTokens: 120000, contextTokens: 60000, cardTokenBudget: 50000, sessionContextCeiling: 100000 }).state, 'token-budget-exceeded');
  assert.equal(evaluateLimits({ cumulativeInputTokens: 50000, contextTokens: 100001, cardTokenBudget: 500000, sessionContextCeiling: 100000 }).state, 'context-ceiling-exceeded');
  const example = readJson(path.join(HERE, 'queue-runner.config.example.json'));
  assert.ok(example && Array.isArray(example.allowedDirectories));
  assert.equal(example.sessionContextCeiling, MAX_SESSION_CONTEXT_TOKENS);
  assert.equal('password' in example, false);
  assert.equal('token' in example, false);
});

test('default lanes stay backward compatible and the example config documents lanes', () => {
  const defaults = normalizeLanes(undefined);
  assert.deepEqual(defaults.map((l) => l.name), ['main', 'side']);
  assert.deepEqual(defaults, DEFAULT_LANES);
  assert.deepEqual(defaults[0], LANES.main);
  assert.deepEqual(defaults[1], LANES.side);
  assert.deepEqual(defaults[0].queueFiles, ['queue-main.json', 'queue.json']);
  assert.deepEqual(defaults[0].inboxFiles, ['inbox-main.json', 'inbox.json']);
  assert.equal(defaults[0].outbox, 'outbox-main.json');
  assert.deepEqual(defaults[0].mirrorOutbox, ['outbox.json']);
  assert.equal(defaults[0].queueOutbox, 'queue-outbox-main.json');
  assert.deepEqual(defaults[0].mirrorQueueOutbox, ['queue-outbox.json']);
  assert.equal(defaults[0].state, 'state-main.json');
  assert.equal(defaults[0].legacyState, 'bridge-state.json');
  assert.equal(defaults[0].stop, 'STOP-main');
  assert.equal(defaults[1].outbox, 'outbox-side.json');
  assert.equal(defaults[1].legacyState, null);
  for (const bad of [null, 'nope', 42, {}, [], [null, {}, { name: 'Bad' }], ['../x']]) {
    assert.deepEqual(normalizeLanes(bad).map((l) => l.name), ['main', 'side']);
  }
  const c = loadConfig({ AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-no-write' }, ['node', 'queue-runner.mjs']);
  assert.deepEqual(c.lanes.map((l) => l.name), ['main', 'side']);
  const example = readJson(path.join(HERE, 'queue-runner.config.example.json'));
  assert.ok(Array.isArray(example.lanes));
  assert.ok(example.lanes.includes('main'));
  assert.ok(example.lanes.includes('side'));
  const fromExample = normalizeLanes(example.lanes);
  assert.deepEqual(fromExample.map((l) => l.name), ['main', 'side', 'qa']);
  assert.equal(fromExample[2].stop, 'STOP-qa');
  assert.equal(fromExample[2].outbox, 'outbox-qa.json');
});

test('invalid and duplicate lane names are dropped; custom lanes get derived defaults', () => {
  const lanes = normalizeLanes([
    'Main', 'a/b', '../escape', '', 'x'.repeat(32), 'alpha', 'alpha', { name: 'beta' },
    { name: 'alpha', outbox: 'second-alpha.json' },
    { name: 'gamma-1', outbox: 'gamma.json' },
    null, 7, [], { name: 'Bad_Name' },
  ]);
  assert.deepEqual(lanes.map((l) => l.name), ['alpha', 'beta', 'gamma-1']);
  const beta = lanes.find((l) => l.name === 'beta');
  assert.deepEqual(beta, {
    name: 'beta',
    queueFiles: ['queue-beta.json'],
    inboxFiles: ['inbox-beta.json'],
    outbox: 'outbox-beta.json',
    mirrorOutbox: [],
    queueOutbox: 'queue-outbox-beta.json',
    mirrorQueueOutbox: [],
    state: 'state-beta.json',
    legacyState: null,
    stop: 'STOP-beta',
  });
  assert.equal(lanes.find((l) => l.name === 'alpha').outbox, 'outbox-alpha.json');
  assert.equal(lanes.find((l) => l.name === 'gamma-1').outbox, 'gamma.json');
  assert.deepEqual(normalizeLanes(['a'.repeat(31)]).map((l) => l.name), ['a'.repeat(31)]);
  assert.deepEqual(normalizeLanes(['a'.repeat(32)]).map((l) => l.name), ['main', 'side']);
  assert.deepEqual(normalizeLanes({ lanes: ['alpha'] }).map((l) => l.name), ['alpha']);
});

test('unsafe lane file overrides fall back to derived defaults; safe ones are kept', () => {
  const [qa] = normalizeLanes([{
    name: 'qa',
    queueFiles: ['../queue-evil.json', '/abs/queue.json', '..\\win.json', 'queue-qa.json', 'extra-qa.json'],
    inboxFiles: ['/etc/passwd', '..'],
    outbox: '../outbox.json',
    mirrorOutbox: ['..\\evil.json', 'outbox-qa.json'],
    queueOutbox: '/tmp/queue-outbox.json',
    mirrorQueueOutbox: 'not-an-array',
    state: 'state/sub.json',
    legacyState: '../../bridge-state.json',
    stop: 'STOP/qa',
  }]);
  assert.deepEqual(qa.queueFiles, ['queue-qa.json', 'extra-qa.json']);
  assert.deepEqual(qa.inboxFiles, ['inbox-qa.json']);
  assert.equal(qa.outbox, 'outbox-qa.json');
  assert.deepEqual(qa.mirrorOutbox, ['outbox-qa.json']);
  assert.equal(qa.queueOutbox, 'queue-outbox-qa.json');
  assert.deepEqual(qa.mirrorQueueOutbox, []);
  assert.equal(qa.state, 'state-qa.json');
  assert.equal(qa.legacyState, null);
  assert.equal(qa.stop, 'STOP-qa');

  const allUnsafe = normalizeLanes([{
    name: 'qa',
    queueFiles: ['/a.json', '../b.json', 'c\\d.json'],
    inboxFiles: 'queue-qa.json',
    outbox: 'C:\\outbox.json',
    queueOutbox: 'a/../b.json',
    state: '...',
    stop: '/STOP',
  }])[0];
  assert.deepEqual(allUnsafe.queueFiles, ['queue-qa.json']);
  assert.deepEqual(allUnsafe.inboxFiles, ['inbox-qa.json']);
  assert.equal(allUnsafe.outbox, 'outbox-qa.json');
  assert.equal(allUnsafe.queueOutbox, 'queue-outbox-qa.json');
  assert.equal(allUnsafe.state, 'state-qa.json');
  assert.equal(allUnsafe.stop, 'STOP-qa');

  const [mainLane, sideLane] = normalizeLanes([
    { name: 'main', outbox: 'outbox-main-custom.json', queueFiles: ['queue-main.json'] },
    { name: 'side', outbox: '../bad.json', stop: 'STOP-side-custom' },
  ]);
  assert.equal(mainLane.outbox, 'outbox-main-custom.json');
  assert.deepEqual(mainLane.queueFiles, ['queue-main.json']);
  assert.equal(mainLane.legacyState, 'bridge-state.json');
  assert.equal(sideLane.outbox, 'outbox-side.json');
  assert.equal(sideLane.stop, 'STOP-side-custom');
  assert.deepEqual(sideLane.mirrorOutbox, []);
});

test('three configured lanes run in parallel with separate state, outbox, queue outbox and reports', async () => {
  const dir = setupWorkdir();
  const repos = [
    tempDir('agent-deck-repo-3a-'),
    tempDir('agent-deck-repo-3b-'),
    tempDir('agent-deck-repo-3c-'),
  ];
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, { lanes: ['main', 'side', 'qa'] });
  const bridge = startBridge({
    dir,
    base: stub.base,
    allowedDirs: repos,
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-3-main', cards: [card('main-3lane', repos[0], 700)] });
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-3-side', cards: [card('side-3lane', repos[1], 700)] });
    writeJson(path.join(dir, 'queue-qa.json'), { queue_id: 'q-3-qa', cards: [card('qa-3lane', repos[2], 700)] });
    const [m, s, q] = await Promise.all([
      waitReport(dir, 'main', 'main-3lane', ['done']),
      waitReport(dir, 'side', 'side-3lane', ['done']),
      waitReport(dir, 'qa', 'qa-3lane', ['done']),
    ]);
    assert.equal(m.lane, 'main');
    assert.equal(s.lane, 'side');
    assert.equal(q.lane, 'qa');
    assert.equal(new Set([m.session_id, s.session_id, q.session_id]).size, 3);
    const st = await stub.stats();
    assert.ok(st.maxOverall >= 3, `expected 3 concurrent sessions, got ${st.maxOverall}`);
    for (const lane of ['main', 'side', 'qa']) {
      assert.ok(fs.existsSync(path.join(dir, `outbox-${lane}.json`)));
      assert.ok(fs.existsSync(path.join(dir, `state-${lane}.json`)));
      assert.ok(fs.existsSync(path.join(dir, 'reports', `${lane}-${lane}-3lane.json`)));
      const queueOutbox = readJson(path.join(dir, `queue-outbox-${lane}.json`));
      assert.deepEqual(queueOutbox.results.map((r) => r.id), [`${lane}-3lane`]);
      assert.ok(readJson(path.join(dir, `state-${lane}.json`)).processed.includes(`${lane}-3lane`));
    }
    assert.equal(readJson(path.join(dir, 'outbox-qa.json')).lane, 'qa');
    assert.match(bridge.output(), /lanes: main, side, qa/);
    assert.match(bridge.output(), /\[qa\] card qa-3lane done/);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir);
    for (const repo of repos) cleanup(repo);
  }
});

test('custom lanes use derived files with separate outbox/reports and shared directory lock', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-custom-lock-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, { lanes: ['alpha', 'beta'] });
  const bridge = startBridge({
    dir,
    base: stub.base,
    allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    writeJson(path.join(dir, 'queue-alpha.json'), { queue_id: 'q-alpha-same', cards: [card('alpha-same-dir', repo, 900)] });
    await waitFor(async () => (await stub.stats()).activeOverall === 1);
    writeJson(path.join(dir, 'queue-beta.json'), { queue_id: 'q-beta-same', cards: [card('beta-same-dir', repo, 200)] });
    const waitingSeen = await waitFor(() => {
      const qo = readJson(path.join(dir, 'queue-outbox-beta.json'));
      const wf = readJson(path.join(dir, 'waiting-beta.json'));
      return (qo?.waiting || []).find((w) => w.id === 'beta-same-dir') ||
        (wf?.waiting || []).find((w) => w.id === 'beta-same-dir') || null;
    });
    assert.equal(waitingSeen.reason, 'directory_locked');
    assert.equal(waitingSeen.blocked_by.lane, 'alpha');
    const betaStateDuring = readJson(path.join(dir, 'state-beta.json'));
    assert.ok(!(betaStateDuring?.processed || []).includes('beta-same-dir'));
    assert.equal(fs.existsSync(path.join(dir, 'reports', 'beta-beta-same-dir.json')), false);
    const [alphaReport, betaReport] = await Promise.all([
      waitReport(dir, 'alpha', 'alpha-same-dir', ['done']),
      waitReport(dir, 'beta', 'beta-same-dir', ['done']),
    ]);
    assert.equal(alphaReport.lane, 'alpha');
    assert.equal(betaReport.lane, 'beta');
    const st = await stub.stats();
    assert.equal(st.maxByDir[repo], 1, `same directory ran concurrently: ${JSON.stringify(st.maxByDir)}`);
    assert.equal(readJson(path.join(dir, 'outbox-alpha.json')).lane, 'alpha');
    assert.equal(readJson(path.join(dir, 'outbox-beta.json')).lane, 'beta');
    assert.deepEqual(readJson(path.join(dir, 'queue-outbox-beta.json')).results.map((r) => r.id), ['beta-same-dir']);
    assert.ok(readJson(path.join(dir, 'state-alpha.json')).processed.includes('alpha-same-dir'));
    assert.ok(readJson(path.join(dir, 'state-beta.json')).processed.includes('beta-same-dir'));
    assert.equal(fs.existsSync(path.join(dir, 'reports', 'alpha-alpha-same-dir.json')), true);
    assert.equal(fs.existsSync(path.join(dir, 'reports', 'beta-beta-same-dir.json')), true);
    assert.equal(fs.existsSync(path.join(dir, 'reports', 'alpha-same-dir.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'outbox-main.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-outbox.json')), false);
    assert.match(bridge.output(), /\[beta\] card beta-same-dir done/);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir);
    cleanup(repo);
  }
});

test('custom lane STOP stops only that lane; global STOP stops all configured lanes', async () => {
  const dir = setupWorkdir();
  const repoA = tempDir('agent-deck-repo-custom-stop-a-');
  const repoB = tempDir('agent-deck-repo-custom-stop-b-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, { lanes: ['alpha', 'beta'] });
  const bridge = startBridge({
    dir,
    base: stub.base,
    allowedDirs: [repoA, repoB],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    writeJson(path.join(dir, 'queue-alpha.json'), { queue_id: 'q-alpha-stop', cards: [card('alpha-stop-card', repoA, 1500)] });
    writeJson(path.join(dir, 'queue-beta.json'), { queue_id: 'q-beta-stop', cards: [card('beta-stop-card', repoB, 1500)] });
    await waitFor(async () => (await stub.stats()).activeOverall === 2);
    writeJson(path.join(dir, 'STOP-beta'), { reason: 'test custom lane stop' });
    const betaReport = await waitReport(dir, 'beta', 'beta-stop-card', ['stopped']);
    const alphaReport = await waitReport(dir, 'alpha', 'alpha-stop-card', ['done']);
    assert.equal(betaReport.stop_reason, 'lane-stop');
    assert.equal(alphaReport.state, 'done');
    assert.equal(fs.existsSync(path.join(dir, 'STOP-beta')), true);
    assert.equal(fs.existsSync(path.join(dir, 'STOP')), false);
    await waitFor(() => {
      const alphaSummary = readJson(path.join(dir, 'queue-outbox-alpha.json'));
      const betaSummary = readJson(path.join(dir, 'queue-outbox-beta.json'));
      return alphaSummary?.state === 'done' && betaSummary?.state === 'stopped';
    });
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir);
    cleanup(repoA);
    cleanup(repoB);
  }

  const dir2 = setupWorkdir();
  const repoC = tempDir('agent-deck-repo-custom-gstop-c-');
  const repoD = tempDir('agent-deck-repo-custom-gstop-d-');
  const stub2 = await startStub();
  const configPath2 = path.join(dir2, 'config.json');
  writeJson(configPath2, { lanes: ['alpha', 'beta'] });
  const bridge2 = startBridge({
    dir: dir2,
    base: stub2.base,
    allowedDirs: [repoC, repoD],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath2 },
  });
  try {
    writeJson(path.join(dir2, 'queue-alpha.json'), { queue_id: 'q-alpha-gstop', cards: [card('alpha-gstop-card', repoC, 1500)] });
    writeJson(path.join(dir2, 'queue-beta.json'), { queue_id: 'q-beta-gstop', cards: [card('beta-gstop-card', repoD, 1500)] });
    await waitFor(async () => (await stub2.stats()).activeOverall === 2);
    writeJson(path.join(dir2, 'STOP'), { reason: 'test custom global stop' });
    const [a, b] = await Promise.all([
      waitReport(dir2, 'alpha', 'alpha-gstop-card', ['stopped']),
      waitReport(dir2, 'beta', 'beta-gstop-card', ['stopped']),
    ]);
    assert.equal(a.stop_reason, 'global-stop');
    assert.equal(b.stop_reason, 'global-stop');
    assert.equal(fs.existsSync(path.join(dir2, 'STOP')), true);
    await waitFor(() =>
      readJson(path.join(dir2, 'queue-outbox-alpha.json'))?.state === 'stopped' &&
      readJson(path.join(dir2, 'queue-outbox-beta.json'))?.state === 'stopped'
    );
  } finally {
    await bridge2.stop();
    await stub2.close();
    cleanup(dir2);
    cleanup(repoC);
    cleanup(repoD);
  }
});

test('dispatcher config defaults to disabled in DEFAULT_CONFIG, loadConfig and the example config', () => {
  assert.equal(DEFAULT_CONFIG.dispatcher.enabled, false);
  const defaults = loadConfig({ AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-dispatcher-default' }, ['node', 'queue-runner.mjs']);
  assert.deepEqual(defaults.dispatcher, { enabled: false, sourceFile: 'dispatch-queue.json', projectLanes: {} });
  const envOn = loadConfig({
    AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-dispatcher-default',
    AGENT_DECK_BRIDGE_DISPATCHER_ENABLED: '1',
  }, ['node', 'queue-runner.mjs']);
  assert.equal(envOn.dispatcher.enabled, true);
  const configPath = path.join(tempDir('agent-deck-dispatcher-cfg-'), 'config.json');
  try {
    writeJson(configPath, {
      dispatcher: { enabled: true, sourceFile: 'dispatch-custom.json', projectLanes: { 'proj-a': 'side', '../bad': 'main' } },
    });
    const fromFile = loadConfig({ AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-dispatcher-default', AGENT_DECK_BRIDGE_CONFIG: configPath }, ['node', 'queue-runner.mjs']);
    assert.equal(fromFile.dispatcher.enabled, true);
    assert.equal(fromFile.dispatcher.sourceFile, 'dispatch-custom.json');
    assert.deepEqual(fromFile.dispatcher.projectLanes, { 'proj-a': 'side' });
    const envOff = loadConfig({
      AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-dispatcher-default',
      AGENT_DECK_BRIDGE_CONFIG: configPath,
      AGENT_DECK_BRIDGE_DISPATCHER_ENABLED: '0',
    }, ['node', 'queue-runner.mjs']);
    assert.equal(envOff.dispatcher.enabled, false);
  } finally {
    cleanup(path.dirname(configPath));
  }
  const example = readJson(path.join(HERE, 'queue-runner.config.example.json'));
  assert.ok(example.dispatcher && typeof example.dispatcher === 'object');
  assert.equal(example.dispatcher.enabled, false);
  assert.equal(example.dispatcher.sourceFile, 'dispatch-queue.json');
  assert.deepEqual(example.dispatcher.projectLanes, {});
});

test('disabled dispatcher is never invoked: dispatch queue file is untouched and nothing is dispatched', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-dispatch-off-');
  const stub = await startStub();
  const sourcePath = path.join(dir, 'dispatch-queue.json');
  const sourceCard = card('dispatch-off-card', repo, 200, { lane: 'main' });
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    writeJson(sourcePath, { queue_id: 'q-dispatch-off', cards: [sourceCard] });
    const beforeText = fs.readFileSync(sourcePath, 'utf8');
    const beforeStat = fs.statSync(sourcePath);
    await sleep(350);
    assert.equal(fs.readFileSync(sourcePath, 'utf8'), beforeText);
    assert.equal(fs.statSync(sourcePath).mtimeMs, beforeStat.mtimeMs);
    assert.equal(fs.existsSync(path.join(dir, 'queue-main.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'reports')), false);
    assert.equal((await stub.stats()).created.length, 0);
    assert.equal(bridge.output().includes('dispatcher'), false);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('enabled dispatcher routes source cards into lanes once per poll before lane queues are read', async () => {
  const dir = setupWorkdir();
  const repoMain = tempDir('agent-deck-repo-dispatch-main-');
  const repoQa = tempDir('agent-deck-repo-dispatch-qa-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, {
    lanes: ['main', 'side', 'qa'],
    dispatcher: {
      enabled: true,
      sourceFile: 'dispatch-queue.json',
      projectLanes: { [path.basename(repoMain)]: 'main', [path.basename(repoQa)]: 'qa' },
    },
  });
  const bridge = startBridge({
    dir,
    base: stub.base,
    allowedDirs: [repoMain, repoQa],
    extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    const mainCard = card('dispatch-main-card', repoMain, 200);
    const qaCard = card('dispatch-qa-card', repoQa, 200, { lane: 'qa' });
    const unmappedCard = card('dispatch-unmapped-card', repoMain, 200, { lane: 'ghost' });
    writeJson(path.join(dir, 'dispatch-queue.json'), {
      queue_id: 'q-dispatch-integration',
      cards: [mainCard, qaCard, unmappedCard],
    });
    const [mainReport, qaReport] = await Promise.all([
      waitReport(dir, 'main', 'dispatch-main-card', ['done']),
      waitReport(dir, 'qa', 'dispatch-qa-card', ['done']),
    ]);
    assert.equal(mainReport.lane, 'main');
    assert.equal(qaReport.lane, 'qa');
    const sourceAfter = readJson(path.join(dir, 'dispatch-queue.json'));
    assert.deepEqual(sourceAfter.cards.map((c) => c.id), ['dispatch-unmapped-card']);
    assert.deepEqual(readJson(path.join(dir, 'queue-qa.json')).cards.map((c) => c.id), ['dispatch-qa-card']);
    assert.deepEqual(readJson(path.join(dir, 'queue-main.json')).cards.map((c) => c.id), ['dispatch-main-card']);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    assert.match(bridge.output(), /dispatcher dispatched=2 skipped=1/);
    assert.equal(bridge.output().includes('Regression test card'), false);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repoMain); cleanup(repoQa);
  }
});

test('waitingAlertMs config defaults to 10 minutes and accepts env override', () => {
  const def = loadConfig({}, []);
  assert.equal(def.waitingAlertMs, 600000);
  assert.equal(DEFAULT_CONFIG.waitingAlertMs, 600000);
  const env = loadConfig({ AGENT_DECK_BRIDGE_WAITING_ALERT_MS: '2500' }, []);
  assert.equal(env.waitingAlertMs, 2500);
  const bad = loadConfig({ AGENT_DECK_BRIDGE_WAITING_ALERT_MS: '-5' }, []);
  assert.equal(bad.waitingAlertMs, 600000);
});

test('card waiting over threshold alerts with reason and runs automatically after the lock frees', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-wait-alert-');
  const stub = await startStub();
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_WAITING_ALERT_MS: '120' },
  });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-wait-alert', cards: [card('main-wait-hold', repo, 800)] });
    await waitFor(async () => (await stub.stats()).activeOverall === 1);
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side-wait-alert', cards: [card('side-wait-alert', repo, 150)] });
    const alerted = await waitFor(() => {
      const wf = readJson(path.join(dir, 'waiting-side.json'));
      const w = (wf?.waiting || []).find((x) => x.id === 'side-wait-alert');
      return w?.alert === true ? { w, wf } : null;
    });
    assert.equal(alerted.w.reason, 'directory_locked');
    assert.equal(alerted.w.alert_reason, 'directory_locked');
    assert.equal(alerted.w.blocked_by.lane, 'main');
    assert.equal(alerted.w.blocked_by.card_id, 'main-wait-hold');
    assert.ok(Number.isFinite(Date.parse(alerted.w.since)), 'waiting since must be a timestamp');
    assert.ok(alerted.w.waited_ms >= 120);
    assert.ok(Array.isArray(alerted.wf.alerts) && alerted.wf.alerts.some((a) => a.card_id === 'side-wait-alert' && a.reason === 'directory_locked'));
    const qo = readJson(path.join(dir, 'queue-outbox-side.json'));
    assert.ok((qo?.alerts || []).some((a) => a.card_id === 'side-wait-alert' && a.reason === 'directory_locked'));
    assert.match(bridge.output(), /ALERT card side-wait-alert waiting .* without a run \(directory_locked\) held_by=main\/main-wait-hold/);
    const [mainReport, sideReport] = await Promise.all([
      waitReport(dir, 'main', 'main-wait-hold', ['done']),
      waitReport(dir, 'side', 'side-wait-alert', ['done']),
    ]);
    assert.equal(mainReport.state, 'done');
    assert.equal(sideReport.state, 'done');
    const wfAfter = await waitFor(() => {
      const f = readJson(path.join(dir, 'waiting-side.json'));
      return f && (f.waiting || []).length === 0 ? f : null;
    });
    assert.deepEqual(wfAfter.waiting, []);
    assert.ok(readJson(path.join(dir, 'state-side.json')).processed.includes('side-wait-alert'));
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('orphan card left in processed without a report alerts with reason and auto-recovers', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-orphan-');
  const stub = await startStub();
  writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side-orphan', cards: [card('orphan-side-card', repo, 100)] });
  writeJson(path.join(dir, 'state-side.json'), {
    lane: 'side', processed: ['orphan-side-card'], rejected: [], retries: {}, waiting: {},
  });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_WAITING_ALERT_MS: '120' },
  });
  try {
    const report = await waitReport(dir, 'side', 'orphan-side-card', ['done']);
    assert.equal(report.state, 'done');
    assert.match(bridge.output(), /ALERT card orphan-side-card waiting .* without a run \(processed_without_result\)/);
    assert.match(bridge.output(), /card orphan-side-card recovered \(processed_without_result\)/);
    const st = readJson(path.join(dir, 'state-side.json'));
    assert.ok(st.processed.includes('orphan-side-card'));
    assert.equal(st.waiting?.['orphan-side-card'], undefined);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('overdue retry wait past threshold alerts and is released to run', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-retry-wait-');
  const stub = await startStub();
  writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-retry-wait', cards: [card('retry-wait-card', repo, 100)] });
  writeJson(path.join(dir, 'state-main.json'), {
    lane: 'main', processed: [], rejected: [],
    retries: {
      'retry-wait-card': {
        attempt: 2,
        not_before: new Date(Date.now() + 3600000).toISOString(),
        source_card_id: 'retry-wait-card',
        classification: 'transient',
      },
    },
    waiting: {},
  });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo, dir],
    extraEnv: { AGENT_DECK_BRIDGE_WAITING_ALERT_MS: '120', AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '0' },
  });
  try {
    const report = await waitReport(dir, 'main', 'retry-wait-card', ['done']);
    assert.equal(report.state, 'done');
    assert.match(bridge.output(), /ALERT card retry-wait-card waiting .* without a run \(retry_not_before\)/);
    assert.match(bridge.output(), /card retry-wait-card recovered \(retry_not_before\)/);
    const st = readJson(path.join(dir, 'state-main.json'));
    assert.equal(st.retries?.['retry-wait-card'], undefined);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('progressEvents config defaults, env overrides and the example config documents it', () => {
  const def = { enabled: true, heartbeatMs: 15000, maxEvents: 500 };
  assert.deepEqual(DEFAULT_CONFIG.progressEvents, def);
  assert.deepEqual(loadConfig({}, []).progressEvents, def);
  assert.equal(loadConfig({ AGENT_DECK_BRIDGE_PROGRESS_EVENTS: '0' }, []).progressEvents.enabled, false);
  assert.equal(loadConfig({ AGENT_DECK_BRIDGE_PROGRESS_EVENTS: '1' }, []).progressEvents.enabled, true);
  assert.equal(loadConfig({ AGENT_DECK_BRIDGE_HEARTBEAT_MS: '2500' }, []).progressEvents.heartbeatMs, 2500);
  assert.equal(loadConfig({ AGENT_DECK_BRIDGE_HEARTBEAT_MS: '-1' }, []).progressEvents.heartbeatMs, 15000);
  const example = readJson(path.join(HERE, 'queue-runner.config.example.json'));
  assert.deepEqual(example.progressEvents, def);
});

test('immediate progress events: card_started, card_done, queue_empty once, heartbeat and disconnect on SIGTERM', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-progress-done-');
  const stub = await startStub();
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_HEARTBEAT_MS: '100' },
  });
  try {
    const c = card('progress-done-card', repo, 120);
    c.prompt = `Regression test DELAY:120 token ${FAKE_OPENAI_KEY} ${FAKE_GITHUB_TOKEN}`;
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-progress-done', cards: [c] });
    const report = await waitReport(dir, 'main', 'progress-done-card', ['done']);
    assert.equal(report.state, 'done');
    const events = await waitFor(() => {
      const { events: evts } = readProgressEvents({ dir });
      return evts.some((e) => e.type === 'card_done' && e.cardId === 'progress-done-card') ? evts : null;
    });
    const started = events.find((e) => e.type === 'card_started' && e.cardId === 'progress-done-card');
    const done = events.find((e) => e.type === 'card_done' && e.cardId === 'progress-done-card');
    assert.ok(started && done);
    assert.ok(started.seq < done.seq);
    assert.equal(started.lane, 'main');
    assert.equal(started.state, 'running');
    assert.equal(started.scope, 'queue');
    assert.equal(started.project, path.basename(repo));
    assert.equal(started.id, `evt_${started.seq}`);
    assert.equal(done.state, 'done');
    assert.equal(done.resolution, 'done');
    assert.equal(done.lane, 'main');
    assert.equal(done.project, path.basename(repo));
    for (const k of ['reason', 'classification', 'waitedMs', 'blockedBy']) assert.equal(done[k], null);
    for (let i = 1; i < events.length; i += 1) {
      assert.ok(events[i].seq > events[i - 1].seq, 'seq must be strictly increasing');
      assert.equal(events[i].id, `evt_${events[i].seq}`);
    }
    // queue_empty is emitted once per lane transition, not every poll.
    await waitFor(() => {
      const { events: evts } = readProgressEvents({ dir });
      return evts.some((e) => e.type === 'queue_empty' && e.lane === 'main')
        && evts.some((e) => e.type === 'queue_empty' && e.lane === 'side');
    });
    await sleep(220);
    const mid = readProgressEvents({ dir }).events;
    assert.equal(mid.filter((e) => e.type === 'queue_empty' && e.lane === 'main').length, 1);
    assert.equal(mid.filter((e) => e.type === 'queue_empty' && e.lane === 'side').length, 1);
    const hb1 = readProgressHeartbeat(dir);
    assert.ok(hb1, 'heartbeat written on start');
    assert.equal(hb1.pid, bridge.child.pid);
    assert.equal(hb1.intervalMs, 100);
    assert.deepEqual(hb1.lanes, ['main', 'side']);
    await waitFor(() => {
      const hb = readProgressHeartbeat(dir);
      return hb && hb.at !== hb1.at ? hb : null;
    });
    const raw = fs.readFileSync(path.join(dir, PROGRESS_EVENTS_FILE), 'utf8');
    assert.equal(raw.includes(FAKE_OPENAI_KEY), false);
    assert.equal(raw.includes(FAKE_GITHUB_TOKEN), false);
    assert.equal(raw.includes('Regression test'), false);
    assert.equal(raw.includes('test-only-password'), false);
    await bridge.stop();
    const after = readProgressEvents({ dir });
    const disconnect = after.events[after.events.length - 1];
    assert.equal(disconnect.type, 'disconnect');
    assert.equal(disconnect.reason, 'signal:SIGTERM');
    assert.equal(disconnect.scope, 'bridge');
    assert.equal(disconnect.id, `evt_${disconnect.seq}`);
    assert.equal(after.latestSeq, disconnect.seq);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('card_failed event carries triage classification and resolution for a parked budget failure', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-progress-fail-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    const c = card('budget-park-card', repo, 100, { token_budget: 50000 });
    c.prompt = 'Regression test HUGE_TOKENS';
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-progress-fail', cards: [c] });
    const report = await waitReport(dir, 'main', 'budget-park-card', ['token-budget-exceeded']);
    assert.equal(report.state, 'token-budget-exceeded');
    const evt = await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.find((e) => e.type === 'card_failed' && e.cardId === 'budget-park-card') || null;
    });
    assert.equal(evt.lane, 'main');
    assert.equal(evt.state, 'token-budget-exceeded');
    assert.equal(evt.classification, 'budget');
    assert.equal(evt.resolution, 'parked');
    assert.ok(evt.reason);
    assert.equal(evt.project, path.basename(repo));
    const all = readProgressEvents({ dir }).events;
    const started = all.find((e) => e.type === 'card_started' && e.cardId === 'budget-park-card');
    assert.ok(started);
    assert.ok(started.seq < evt.seq);
    assert.equal(all.filter((e) => e.type === 'card_done' && e.cardId === 'budget-park-card').length, 0);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('card_failed events for rejected cards and legacy failures (triage disabled)', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-progress-legacy-');
  const badRepo = tempDir('agent-deck-repo-progress-bad-');
  const stub = await startStub();
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '0' },
  });
  try {
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-progress-reject', cards: [card('rejected-card', badRepo, 100)] });
    const rejected = await waitReport(dir, 'side', 'rejected-card', ['rejected']);
    assert.equal(rejected.reason, 'directory_not_allowed');
    const rejEvt = await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.find((e) => e.type === 'card_failed' && e.cardId === 'rejected-card' && e.resolution === 'rejected') || null;
    });
    assert.equal(rejEvt.lane, 'side');
    assert.equal(rejEvt.state, 'rejected');
    assert.equal(rejEvt.reason, 'directory_not_allowed');
    assert.equal(rejEvt.classification, null);
    assert.equal(rejEvt.project, path.basename(badRepo));
    const c = card('legacy-fail-card', repo, 100, { token_budget: 50000 });
    c.prompt = 'Regression test HUGE_TOKENS';
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-progress-legacy-fail', cards: [c] });
    const report = await waitReport(dir, 'main', 'legacy-fail-card', ['token-budget-exceeded']);
    assert.equal(report.state, 'token-budget-exceeded');
    const failEvt = await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.find((e) => e.type === 'card_failed' && e.cardId === 'legacy-fail-card') || null;
    });
    assert.equal(failEvt.state, 'token-budget-exceeded');
    assert.equal(failEvt.resolution, 'failed');
    assert.equal(failEvt.classification, null);
    assert.equal(failEvt.reason, 'card-token-budget');
    assert.equal(failEvt.project, path.basename(repo));
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo); cleanup(badRepo);
  }
});

test('card_stuck event is emitted once when a waiting card crosses the alert threshold, then started and done', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-progress-stuck-');
  const stub = await startStub();
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_WAITING_ALERT_MS: '120' },
  });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-progress-stuck', cards: [card('main-stuck-hold', repo, 800)] });
    await waitFor(async () => (await stub.stats()).activeOverall === 1);
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-progress-stuck-side', cards: [card('side-stuck-card', repo, 120)] });
    const stuck = await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.find((e) => e.type === 'card_stuck' && e.cardId === 'side-stuck-card') || null;
    });
    assert.equal(stuck.lane, 'side');
    assert.equal(stuck.state, 'waiting');
    assert.equal(stuck.reason, 'directory_locked');
    assert.ok(stuck.waitedMs >= 120);
    assert.deepEqual(stuck.blockedBy, { lane: 'main', cardId: 'main-stuck-hold' });
    assert.equal(stuck.project, path.basename(repo));
    assert.equal(stuck.resolution, null);
    const [mainReport, sideReport] = await Promise.all([
      waitReport(dir, 'main', 'main-stuck-hold', ['done']),
      waitReport(dir, 'side', 'side-stuck-card', ['done']),
    ]);
    assert.equal(mainReport.state, 'done');
    assert.equal(sideReport.state, 'done');
    const done = await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.find((e) => e.type === 'card_done' && e.cardId === 'side-stuck-card') || null;
    });
    const started = readProgressEvents({ dir }).events.find((e) => e.type === 'card_started' && e.cardId === 'side-stuck-card');
    assert.ok(started);
    assert.ok(stuck.seq < started.seq && started.seq < done.seq);
    await sleep(160);
    const all = readProgressEvents({ dir }).events;
    assert.equal(all.filter((e) => e.type === 'card_stuck' && e.cardId === 'side-stuck-card').length, 1);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('stop events are emitted once per transition even when queues are empty and STOP files are never deleted', async () => {
  const dir = setupWorkdir();
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [dir] });
  try {
    await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.some((e) => e.type === 'queue_empty' && e.lane === 'main')
        && events.some((e) => e.type === 'queue_empty' && e.lane === 'side');
    });
    fs.writeFileSync(path.join(dir, 'STOP-main'), 'STOP\n');
    const laneStop = await waitFor(() => {
      const { events } = readProgressEvents({ dir });
      return events.find((e) => e.type === 'stop' && e.scope === 'lane' && e.lane === 'main') || null;
    });
    assert.equal(laneStop.reason, 'lane_stop');
    assert.equal(laneStop.state, 'stopped');
    await sleep(200);
    let events = readProgressEvents({ dir }).events;
    assert.equal(events.filter((e) => e.type === 'stop').length, 1);
    assert.ok(fs.existsSync(path.join(dir, 'STOP-main')));
    fs.writeFileSync(path.join(dir, 'STOP'), 'STOP\n');
    const globalStop = await waitFor(() => {
      const { events: evts } = readProgressEvents({ dir });
      return evts.find((e) => e.type === 'stop' && e.scope === 'global') || null;
    });
    assert.equal(globalStop.reason, 'global_stop');
    assert.equal(globalStop.lane, null);
    await sleep(200);
    events = readProgressEvents({ dir }).events;
    assert.equal(events.filter((e) => e.type === 'stop' && e.scope === 'global').length, 1);
    assert.ok(fs.existsSync(path.join(dir, 'STOP')));
    assert.ok(fs.existsSync(path.join(dir, 'STOP-main')));
    fs.unlinkSync(path.join(dir, 'STOP-main'));
    await sleep(140);
    fs.writeFileSync(path.join(dir, 'STOP-main'), 'STOP again\n');
    await waitFor(() => readProgressEvents({ dir }).events
      .filter((e) => e.type === 'stop' && e.scope === 'lane' && e.lane === 'main').length === 2);
    const emptyCount = readProgressEvents({ dir }).events
      .filter((e) => e.type === 'queue_empty' && e.lane === 'main').length;
    assert.equal(emptyCount, 1);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir);
  }
});

test('disabled progress events write zero event files and legacy bridge behavior is unchanged', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-progress-off-');
  const stub = await startStub();
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_PROGRESS_EVENTS: '0' },
  });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-progress-off', cards: [card('legacy-only-card', repo, 120)] });
    const report = await waitReport(dir, 'main', 'legacy-only-card', ['done']);
    assert.equal(report.state, 'done');
    await sleep(150);
    await bridge.stop();
    assert.equal(fs.existsSync(path.join(dir, PROGRESS_EVENTS_FILE)), false);
    assert.equal(fs.existsSync(path.join(dir, PROGRESS_HEARTBEAT_FILE)), false);
    assert.equal(fs.readdirSync(dir).some((f) => f.startsWith('progress-')), false);
    assert.ok(fs.existsSync(path.join(dir, 'outbox-main.json')));
    assert.ok(fs.existsSync(path.join(dir, 'reports', 'main-legacy-only-card.json')));
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('inbox card emits card_started with inbox scope and card_done', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-progress-inbox-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    writeJson(path.join(dir, 'inbox-main.json'), card('inbox-progress-card', repo, 100));
    await waitReport(dir, 'main', 'inbox-progress-card', ['done']);
    const events = await waitFor(() => {
      const { events: evts } = readProgressEvents({ dir });
      return evts.some((e) => e.type === 'card_done' && e.cardId === 'inbox-progress-card') ? evts : null;
    });
    const started = events.find((e) => e.type === 'card_started' && e.cardId === 'inbox-progress-card');
    assert.ok(started);
    assert.equal(started.scope, 'inbox');
    const done = events.find((e) => e.type === 'card_done' && e.cardId === 'inbox-progress-card');
    assert.equal(done.scope, null);
    assert.ok(started.seq < done.seq);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('recordBridgeDisconnect helper records a disconnect event with reason and respects disabled config', () => {
  const dir = tempDir();
  const offDir = tempDir();
  try {
    const evt = recordBridgeDisconnect('manual_disconnect', {
      config: { dir, progressEvents: { enabled: true } },
      lane: 'side',
      scope: 'manual',
    });
    assert.equal(evt.type, 'disconnect');
    assert.equal(evt.reason, 'manual_disconnect');
    assert.equal(evt.lane, 'side');
    assert.equal(evt.scope, 'manual');
    assert.equal(evt.id, 'evt_1');
    const { events, latestSeq } = readProgressEvents({ dir });
    assert.equal(latestSeq, 1);
    assert.deepEqual(events, [evt]);
    const off = recordBridgeDisconnect('manual_disconnect', {
      config: { dir: offDir, progressEvents: { enabled: false } },
    });
    assert.equal(off, null);
    assert.equal(fs.existsSync(path.join(offDir, PROGRESS_EVENTS_FILE)), false);
    assert.equal(fs.existsSync(path.join(offDir, PROGRESS_HEARTBEAT_FILE)), false);
    const def = recordBridgeDisconnect(undefined, {
      config: { dir, progressEvents: { enabled: true } },
    });
    assert.equal(def.reason, 'shutdown');
    assert.equal(def.seq, 2);
  } finally {
    cleanup(dir); cleanup(offDir);
  }
});

test('exclusive card claim: single holder, listener on board, timestamped history and release', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-repo-claim-');
  const stub = await startStub();
  const nowMs = Date.now();
  const targetId = 'claimed-by-other';
  writeJson(path.join(dir, 'card-claims.json'), {
    version: 1,
    updatedAt: new Date(nowMs).toISOString(),
    claims: {
      [targetId]: {
        cardId: targetId,
        holder: { agent: 'other-agent', lane: 'main', pid: process.pid, sessionId: null },
        tokenHash: 'a'.repeat(64),
        claimedAt: new Date(nowMs).toISOString(),
        heartbeatAt: new Date(nowMs).toISOString(),
        expiresAt: new Date(nowMs + 600000).toISOString(),
        renewals: 0,
        listeners: [],
      },
    },
  });
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-claim-own',
      cards: [card('claim-free', repo, 250, { agent: 'builder' })],
    });
    const report = await waitReport(dir, 'main', 'claim-free', ['done']);
    assert.equal(report.state, 'done');
    const readHistory = () => fs.readFileSync(path.join(dir, 'card-history.jsonl'), 'utf8')
      .split('\n').filter(Boolean).map((l) => JSON.parse(l));
    const own = readHistory().filter((e) => e.cardId === 'claim-free');
    assert.deepEqual(own.map((e) => e.type), ['claim_acquired', 'started', 'done', 'claim_released']);
    assert.ok(own.every((e) => Number.isFinite(Date.parse(e.at))));
    assert.equal(own[0].holder.agent, 'builder');
    assert.ok(own[2].holder.sessionId && own[2].holder.sessionId.includes('ses_stub_'));
    const storeAfter = readJson(path.join(dir, 'card-claims.json'));
    assert.equal(storeAfter.claims['claim-free'], undefined);
    assert.equal(storeAfter.claims[targetId].holder.agent, 'other-agent');

    writeJson(path.join(dir, 'queue-side.json'), {
      queue_id: 'q-claim-blocked',
      cards: [card(targetId, repo, 100, { agent: 'reviewer' })],
    });
    const waiting = await waitFor(() => {
      const w = readJson(path.join(dir, 'waiting-side.json'));
      return (w?.waiting || []).find((x) => x.id === targetId && x.reason === 'card_claimed') || null;
    });
    assert.equal(waiting.reason, 'card_claimed');
    assert.equal(waiting.blocked_by.lane, 'main');
    const store = readJson(path.join(dir, 'card-claims.json'));
    assert.equal(store.claims[targetId].holder.agent, 'other-agent');
    assert.equal(store.claims[targetId].listeners.some((l) => l.agent === 'reviewer' && l.lane === 'side'), true);
    assert.equal(fs.existsSync(path.join(dir, 'reports', `side-${targetId}.json`)), false);
    const denied = readHistory().filter((e) => e.cardId === targetId && e.type === 'claim_denied');
    assert.equal(denied.length, 1);
    assert.equal(denied[0].holder.agent, 'other-agent');
    // Raw claim token never appears in history or mirrored claim file.
    assert.equal(fs.readFileSync(path.join(dir, 'card-history.jsonl'), 'utf8').includes('"token"'), false);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});
