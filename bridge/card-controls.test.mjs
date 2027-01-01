// Regression tests for operator card controls (manual start + priority),
// confirmation-side claims/audit and runner handling.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  CARD_CONTROLS_FILE,
  CARD_CONTROL_AUDIT_FILE,
  OPERATOR_AGENT,
  consumeCardControl,
  normalizeCardControlsConfig,
  readCardControls,
  requestCardControl,
} from './card-controls.mjs';
import {
  acquireCardClaim,
  adoptCardClaim,
  getCardClaim,
  readCardHistory,
  readCardClaims,
} from './card-claims.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(HERE, 'queue-runner.mjs');
const T0 = Date.parse('2027-01-01T10:00:00.000Z');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tempDir = (prefix = 'agent-deck-controls-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const cleanup = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
const readJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const writeJson = (p, obj) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); };

test('controls config defaults, env override and invalid input rejection', () => {
  assert.equal(normalizeCardControlsConfig(undefined, {}).enabled, true);
  assert.equal(normalizeCardControlsConfig({ enabled: false }, {}).enabled, false);
  assert.equal(normalizeCardControlsConfig({}, { AGENT_DECK_CARD_CONTROLS: '0' }).enabled, false);
  const dir = tempDir();
  try {
    assert.equal(requestCardControl(dir, { cardId: '', lane: 'main', action: 'start', now: T0 }).reason, 'invalid_card');
    assert.equal(requestCardControl(dir, { cardId: 'c1', lane: '../bad', action: 'start', now: T0 }).reason, 'invalid_card');
    assert.equal(requestCardControl(dir, { cardId: 'c1', lane: 'main', action: 'drop', now: T0 }).reason, 'invalid_action');
    assert.equal(requestCardControl(dir, { cardId: 'c1', lane: 'main', action: 'start', now: T0, config: { enabled: false } }).reason, 'controls_disabled');
    assert.equal(fs.existsSync(path.join(dir, CARD_CONTROLS_FILE)), false);
  } finally {
    cleanup(dir);
  }
});

test('manual start claims the card as operator, writes redacted control + audit, and is idempotent', () => {
  const dir = tempDir();
  try {
    const res = requestCardControl(dir, {
      cardId: 'card-1', lane: 'main', action: 'start',
      actor: 'meir', reason: 'run now token=sk-secret1234567890', now: T0,
    });
    assert.equal(res.ok, true);
    assert.equal(res.control.action, 'start');
    assert.equal(res.control.state, 'pending');
    assert.equal(res.control.requestedAt, new Date(T0).toISOString());
    assert.equal(res.audit.result, 'requested');
    assert.equal(res.audit.reason.includes('sk-secret1234567890'), false);
    assert.match(res.audit.reason, /\[redacted\]/);

    const claim = getCardClaim(dir, 'card-1', { now: T0 + 1000 });
    assert.equal(claim.holder.agent, OPERATOR_AGENT);
    assert.equal(claim.holder.lane, 'main');
    assert.equal(readCardClaims(dir, { now: T0 + 1000 }).length, 1);
    const rawClaims = fs.readFileSync(path.join(dir, 'card-claims.json'), 'utf8');
    assert.equal(rawClaims.includes('sk-secret1234567890'), false);
    const rawControls = fs.readFileSync(path.join(dir, CARD_CONTROLS_FILE), 'utf8');
    assert.equal(rawControls.includes('sk-secret1234567890'), false);

    const dup = requestCardControl(dir, { cardId: 'card-1', lane: 'main', action: 'start', now: T0 + 2000 });
    assert.equal(dup.ok, true);
    assert.equal(dup.duplicate, true);
    const auditLines = fs.readFileSync(path.join(dir, CARD_CONTROL_AUDIT_FILE), 'utf8').trim().split('\n');
    assert.equal(auditLines.length, 1);
    const read = readCardControls(dir, { now: T0 + 2000 });
    assert.equal(read.controls.length, 1);
    assert.equal(read.byCard.get('card-1').action, 'start');
    assert.equal(read.audit.length, 1);

    const consumed = consumeCardControl(dir, { cardId: 'card-1', lane: 'main', actor: 'main', now: T0 + 3000 });
    assert.equal(consumed.removed, true);
    assert.equal(consumed.audit.result, 'started');
    assert.equal(consumed.audit.detail, 'manual_start_consumed');
    assert.equal(readCardControls(dir, { now: T0 + 3000 }).controls.length, 0);
    // Audit artifact stays bounded/readable with both events.
    const events = readCardControls(dir, { now: T0 + 3000 }).audit.map((e) => e.result);
    assert.deepEqual(events, ['requested', 'started']);
  } finally {
    cleanup(dir);
  }
});

test('start request is denied while another holder owns the card claim and records audit', () => {
  const dir = tempDir();
  try {
    const other = acquireCardClaim(dir, { cardId: 'busy', lane: 'main', agent: 'builder', pid: 42, now: T0 });
    assert.equal(other.ok, true);
    const denied = requestCardControl(dir, {
      cardId: 'busy', lane: 'main', action: 'start', actor: 'meir', reason: 'try', now: T0 + 1000,
    });
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, 'already_claimed');
    assert.equal(denied.holder.agent, 'builder');
    assert.equal(denied.audit.result, 'denied');
    assert.equal(readCardControls(dir, { now: T0 + 1000 }).controls.length, 0);
    assert.equal(getCardClaim(dir, 'busy', { now: T0 + 1000 }).holder.agent, 'builder');
  } finally {
    cleanup(dir);
  }
});

test('priority controls raise/lower queue order without claiming; control ranks start > priority > normal', () => {
  const dir = tempDir();
  try {
    const p1 = requestCardControl(dir, { cardId: 'c-low', lane: 'main', action: 'priority', priority: 20, now: T0 });
    assert.equal(p1.ok, true);
    assert.equal(p1.control.priority, 20);
    const again = requestCardControl(dir, { cardId: 'c-low', lane: 'main', action: 'priority', now: T0 + 1000 });
    assert.equal(again.control.priority, 25);
    assert.equal(readCardClaims(dir, { now: T0 + 1000 }).length, 0);
    assert.equal(readCardControls(dir, { now: T0 + 1000 }).controls.length, 1);

    const start = requestCardControl(dir, { cardId: 'c-start', lane: 'side', action: 'start', now: T0 + 2000 });
    assert.equal(start.ok, true);
    const ignored = requestCardControl(dir, { cardId: 'c-start', lane: 'side', action: 'priority', now: T0 + 3000 });
    assert.equal(ignored.unchanged, true);
    assert.equal(ignored.control.action, 'start');
  } finally {
    cleanup(dir);
  }
});

test('adoptCardClaim transfers only an operator-held claim and rejects other holders', () => {
  const dir = tempDir();
  try {
    const deniedNone = adoptCardClaim(dir, { cardId: 'missing', now: T0 });
    assert.equal(deniedNone.ok, false);
    assert.equal(deniedNone.reason, 'no_claim');

    requestCardControl(dir, { cardId: 'c-op', lane: 'main', action: 'start', now: T0 });
    const adopted = adoptCardClaim(dir, {
      cardId: 'c-op', fromAgent: OPERATOR_AGENT, agent: 'build', lane: 'main', pid: 777, now: T0 + 1000,
    });
    assert.equal(adopted.ok, true);
    assert.ok(adopted.token);
    assert.equal(adopted.claim.holder.agent, 'build');
    assert.equal(getCardClaim(dir, 'c-op', { now: T0 + 1000 }).holder.pid, 777);
    const history = readCardHistory(dir).filter((e) => e.cardId === 'c-op');
    assert.ok(history.some((e) => e.type === 'claim_acquired' && e.detail === 'manual_start_handoff'));

    // A second transfer from the same operator is refused for non-operator claims.
    const denied = adoptCardClaim(dir, { cardId: 'c-op', fromAgent: OPERATOR_AGENT, agent: 'other', lane: 'main', now: T0 + 2000 });
    assert.equal(denied.ok, false);
    assert.equal(denied.reason, 'not_holder');

    acquireCardClaim(dir, { cardId: 'c-runner', lane: 'main', agent: 'build', pid: 1, now: T0 + 3000 });
    const deniedRunner = adoptCardClaim(dir, { cardId: 'c-runner', fromAgent: OPERATOR_AGENT, agent: 'x', lane: 'main', now: T0 + 3000 });
    assert.equal(deniedRunner.ok, false);
    assert.notEqual(deniedRunner.reason, 'no_claim');
  } finally {
    cleanup(dir);
  }
});

// --- Runner integration -----------------------------------------------------
async function startStub() {
  const sessions = new Map();
  const active = new Map();
  const created = [];
  let counter = 0;
  function finish(id) {
    const s = sessions.get(id);
    if (!s || !active.has(id)) return;
    active.delete(id);
    s.outcome = 'succeeded';
  }
  function startSession(id, text) {
    const s = sessions.get(id);
    const delay = Number(/DELAY:(\d+)/.exec(text || '')?.[1] || 150);
    active.set(id, true);
    s.timer = setTimeout(() => finish(id), delay);
  }
  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const url = new URL(req.url, 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    let json = {};
    try { json = body ? JSON.parse(body) : {}; } catch {}
    const p = url.pathname;
    if (req.method === 'POST' && p === '/api/session') {
      const id = `ses_stub_${++counter}`;
      sessions.set(id, { id, dir: json.location?.directory || '', title: json.title || '' });
      created.push({ id, dir: json.location?.directory || '' });
      return send(200, { data: { id } });
    }
    let m = /^\/api\/session\/([^/]+)\/prompt$/.exec(p);
    if (req.method === 'POST' && m) { startSession(m[1], json.text || ''); return send(200, { data: { ok: true } }); }
    m = /^\/api\/session\/([^/]+)\/interrupt$/.exec(p);
    if (req.method === 'POST' && m) { const s = sessions.get(m[1]); if (s?.timer) clearTimeout(s.timer); active.delete(m[1]); if (s) s.outcome = 'aborted'; return send(200, { data: { ok: true } }); }
    if (req.method === 'GET' && p === '/api/session/active') {
      const data = {};
      for (const id of active.keys()) data[id] = { type: 'running' };
      return send(200, { data });
    }
    m = /^\/api\/session\/([^/]+)\/message$/.exec(p);
    if (req.method === 'GET' && m) return send(200, { data: [{ parts: [{ type: 'text', text: `stub result ${m[1]}` }] }] });
    m = /^\/api\/session\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      return send(200, { data: { id: m[1], outcome: s?.outcome ?? (active.has(m[1]) ? null : 'succeeded'), tokens: { input: 10, output: 5 } } });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        created: () => created.map((c) => path.basename(c.dir)),
        async close() {
          for (const s of sessions.values()) if (s.timer) clearTimeout(s.timer);
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}

function startBridge({ dir, base, allowedDirs }) {
  const child = spawn(process.execPath, [RUNNER], {
    env: {
      ...process.env,
      AGENT_DECK_BRIDGE_DIR: dir,
      AGENT_DECK_BRIDGE_BASE: base,
      AGENT_DECK_BRIDGE_ALLOWED_DIRS: allowedDirs.join(','),
      AGENT_DECK_BRIDGE_POLL_MS: '40',
      AGENT_DECK_BRIDGE_CARD_POLL_MS: '30',
      AGENT_DECK_BRIDGE_IDLE_GRACE_MS: '0',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d.toString(); });
  child.stderr.on('data', (d) => { output += d.toString(); });
  return {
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

async function waitFor(fn, timeoutMs = 9000, intervalMs = 50) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(intervalMs);
  }
  throw new Error('waitFor timeout');
}

test('runner honors manual start and priority ordering, adopts the operator claim and audits it', async () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'password'), 'test-only-password\n');
  const repos = ['a', 'b', 'c', 'd'].map((n) => tempDir(`agent-deck-ctrl-repo-${n}-`));
  const stub = await startStub();
  const names = repos.map((r) => path.basename(r));
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: repos });
  const card = (id, idx, delay) => ({ id, title: `card ${id}`, directory: repos[idx], prompt: `card DELAY:${delay}`, agent: 'build', timeout_minutes: 1 });
  try {
    // Manual start: second card in the queue is requested by the operator
    // before the runner starts; it must run before the first queue card.
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-manual',
      cards: [card('first', 0, 700), card('manual', 1, 100)],
    });
    const req = requestCardControl(dir, { cardId: 'manual', lane: 'main', action: 'start', actor: 'meir', reason: 'run first', now: Date.now() });
    assert.equal(req.ok, true);
    await waitFor(() => {
      const r1 = readJson(path.join(dir, 'reports', 'main-first.json'));
      const r2 = readJson(path.join(dir, 'reports', 'main-manual.json'));
      return r1?.state === 'done' && r2?.state === 'done';
    });
    assert.deepEqual(stub.created(), [names[1], names[0]]);
    const consumed = readCardControls(dir).audit.filter((e) => e.action === 'start' && e.result === 'started');
    assert.equal(consumed.length, 1);
    assert.equal(consumed[0].cardId, 'manual');
    assert.equal(readCardControls(dir).controls.length, 0);
    assert.equal(getCardClaim(dir, 'manual'), null);
    assert.match(bridge.output(), /\[main\] card manual manual start honored/);

    // Priority: hold the lane with a long card, queue 3 pending cards, set
    // priority on the last one; when the lane frees it starts before the rest.
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-prio',
      cards: [card('hold', 2, 900), card('prio1', 0, 100), card('prio2', 1, 100), card('prio3', 3, 100)],
    });
    await waitFor(() => stub.created().includes(names[2]));
    const prio = requestCardControl(dir, { cardId: 'prio3', lane: 'main', action: 'priority', actor: 'meir', now: Date.now() });
    assert.equal(prio.ok, true);
    await waitFor(() => ['hold', 'prio1', 'prio2', 'prio3'].every((id) => readJson(path.join(dir, 'reports', `main-${id}.json`))?.state === 'done'));
    assert.deepEqual(stub.created().slice(2), [names[2], names[3], names[0], names[1]], JSON.stringify(readCardControls(dir).audit.slice(-8)));
    assert.ok(readCardControls(dir).audit.some((e) => e.cardId === 'prio3' && e.action === 'priority' && e.result === 'started'));
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir);
    for (const r of repos) cleanup(r);
  }
});
