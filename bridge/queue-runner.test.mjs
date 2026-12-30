// Regression tests for the generic two-lane Agent Deck queue runner.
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
  DEFAULT_FILTERS,
  MAX_SESSION_CONTEXT_TOKENS,
  evaluateLimits,
  extractTexts,
  filterTexts,
  loadConfig,
  redactSecrets,
  sanitizeReport,
  short,
  validateCard,
} from './queue-runner.mjs';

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
