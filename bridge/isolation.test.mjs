// Project isolation regression tests for the bridge: directory realpath
// enforcement (traversal + symlink escape), project identity derived from the
// resolved directory basename (raw card.project ignored), cross-lane file
// collision fallback, cross-project/per-lane isolation with shared-directory
// lock, and dispatcher refusal to route cards into disallowed directories or
// unknown lanes. Temp dirs only; never touches real repositories or secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  loadConfig,
  normalizeLanes,
  projectFromDirectory,
  validateCard,
} from './queue-runner.mjs';
import { dispatchPending } from './dispatcher.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(HERE, 'queue-runner.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); }
function tempDir(prefix = 'agent-deck-iso-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

async function waitFor(fn, timeoutMs = 9000, intervalMs = 50) {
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

function startStub() {
  const sessions = new Map();
  const active = new Map();
  const dirActive = new Map();
  const dirMax = new Map();
  const created = [];
  let counter = 0;
  function finish(id) {
    const s = sessions.get(id);
    if (!s || !active.has(id)) return;
    active.delete(id);
    const n = (dirActive.get(s.dir) || 1) - 1;
    if (n <= 0) dirActive.delete(s.dir); else dirActive.set(s.dir, n);
    s.outcome = 'succeeded';
  }
  function startSession(id, text) {
    const s = sessions.get(id);
    if (!s) return;
    const delayMatch = /DELAY:(\d+)/.exec(text || '');
    const delay = delayMatch ? Number(delayMatch[1]) : 200;
    s.tokens = { input: 100, output: 10, reasoning: 1, cache: { read: 0, write: 0 } };
    active.set(id, s);
    dirActive.set(s.dir, (dirActive.get(s.dir) || 0) + 1);
    dirMax.set(s.dir, Math.max(dirMax.get(s.dir) || 0, dirActive.get(s.dir)));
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
      const id = `ses_iso_${++counter}`;
      const dir = json.location?.directory || '';
      sessions.set(id, { id, dir, title: json.title || '' });
      created.push({ id, dir });
      return send(200, { data: { id } });
    }
    let m = /^\/api\/session\/([^/]+)\/prompt$/.exec(p);
    if (req.method === 'POST' && m) { startSession(m[1], json.text || ''); return send(200, { data: { ok: true } }); }
    m = /^\/api\/session\/([^/]+)\/interrupt$/.exec(p);
    if (req.method === 'POST' && m) {
      const s = sessions.get(m[1]);
      if (s?.timer) clearTimeout(s.timer);
      if (active.has(m[1])) { active.delete(m[1]); const n = (dirActive.get(s.dir) || 1) - 1; if (n <= 0) dirActive.delete(s.dir); else dirActive.set(s.dir, n); }
      return send(200, { data: { ok: true } });
    }
    if (req.method === 'GET' && p === '/api/session/active') {
      const data = {};
      for (const id of active.keys()) data[id] = { type: 'running' };
      return send(200, { data });
    }
    m = /^\/api\/session\/([^/]+)\/message$/.exec(p);
    if (req.method === 'GET' && m) return send(200, { data: [{ parts: [{ type: 'text', text: `isolation result ${m[1]}` }] }] });
    m = /^\/api\/session\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      return send(200, { data: { id: m[1], outcome: s?.outcome ?? (active.has(m[1]) ? null : 'succeeded'), tokens: s?.tokens ?? null } });
    }
    if (req.method === 'GET' && p === '/__stats') {
      return send(200, { active: active.size, maxByDir: Object.fromEntries(dirMax), created });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        async stats() { return (await fetch(`http://127.0.0.1:${port}/__stats`)).json(); },
        async close() {
          for (const id of [...active.keys()]) { const s = sessions.get(id); if (s?.timer) clearTimeout(s.timer); }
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
function card(id, directory, delay = 150, extra = {}) {
  return { id, title: `iso ${id}`, directory, prompt: `Isolation card DELAY:${delay}`, timeout_minutes: 1, ...extra };
}
async function waitReport(dir, lane, id, states = null) {
  return waitFor(() => {
    const r = readJson(path.join(dir, 'reports', `${lane}-${id}.json`));
    if (!r) return null;
    if (states && !states.includes(r.state)) return null;
    return r;
  });
}

test('isolation: validateCard rejects traversal and symlink escapes; allowed dirs are realpath-normalized', () => {
  const allowedDir = tempDir('agent-deck-iso-allowed-');
  const outsideDir = tempDir('agent-deck-iso-outside-');
  try {
    const baseConfig = {
      allowedDirectories: [allowedDir],
      maxCardPromptChars: 20000,
    };
    const make = (id, directory) => ({ id, directory, prompt: 'do work' });

    // Plain allowed directory passes (both raw tmp path and realpath).
    assert.equal(validateCard(make('iso-ok-1', allowedDir), baseConfig).ok, true);
    assert.equal(validateCard(make('iso-ok-2', fs.realpathSync(allowedDir)), baseConfig).ok, true);

    // Traversal out of the allowed directory is rejected.
    const traversal = path.join(allowedDir, '..', path.basename(outsideDir));
    const travResult = validateCard(make('iso-trav-1', traversal), baseConfig);
    assert.equal(travResult.ok, false);
    assert.equal(travResult.reason, 'directory_not_allowed');

    // Relative segments that resolve outside are rejected too.
    const dotdot = path.join(allowedDir, 'sub', '..', '..', path.basename(outsideDir));
    const dotResult = validateCard(make('iso-dot-1', dotdot), baseConfig);
    assert.equal(dotResult.ok, false);
    assert.equal(dotResult.reason, 'directory_not_allowed');

    // Symlink inside allowed dir pointing outside is rejected via realpath.
    const linkPath = path.join(allowedDir, 'escape-link');
    fs.symlinkSync(outsideDir, linkPath);
    const linkResult = validateCard(make('iso-link-1', linkPath), baseConfig);
    assert.equal(linkResult.ok, false);
    assert.equal(linkResult.reason, 'directory_not_allowed');

    // loadConfig realpath-normalizes allowed directories (macOS /var -> /private/var).
    const cfg = loadConfig({ AGENT_DECK_BRIDGE_ALLOWED_DIRS: allowedDir }, ['node', 'queue-runner.mjs']);
    assert.deepEqual(cfg.allowedDirectories, [fs.realpathSync(allowedDir)]);
  } finally {
    cleanup(allowedDir);
    cleanup(outsideDir);
  }
});

test('isolation: cross-lane lane file override collisions fall back to derived defaults', () => {
  const lanes = normalizeLanes([
    {
      name: 'alpha',
      queueFiles: ['queue-beta.json'],
      outbox: 'outbox-beta.json',
      queueOutbox: 'queue-outbox-beta.json',
      state: 'state-beta.json',
      stop: 'STOP-beta',
    },
    { name: 'beta' },
  ]);
  assert.deepEqual(lanes.map((l) => l.name), ['alpha', 'beta']);
  const alpha = lanes.find((l) => l.name === 'alpha');
  const beta = lanes.find((l) => l.name === 'beta');
  assert.deepEqual(alpha.queueFiles, ['queue-alpha.json']);
  assert.equal(alpha.outbox, 'outbox-alpha.json');
  assert.equal(alpha.queueOutbox, 'queue-outbox-alpha.json');
  assert.equal(alpha.state, 'state-alpha.json');
  assert.equal(alpha.stop, 'STOP-alpha');
  assert.equal(beta.outbox, 'outbox-beta.json');
  assert.equal(beta.stop, 'STOP-beta');

  // Two lanes overriding to the same file both fall back; file sets are disjoint.
  const shared = normalizeLanes([
    { name: 'alpha', state: 'shared-state.json', mirrorOutbox: ['shared-out.json'] },
    { name: 'beta', state: 'shared-state.json', mirrorOutbox: ['shared-out.json'] },
  ]);
  const fileSet = (lane) => {
    const names = [];
    for (const field of ['queueFiles', 'inboxFiles', 'mirrorOutbox', 'mirrorQueueOutbox']) names.push(...lane[field]);
    for (const field of ['outbox', 'queueOutbox', 'state', 'legacyState', 'stop']) if (lane[field]) names.push(lane[field]);
    return names;
  };
  const [a2, b2] = shared;
  assert.equal(a2.state, 'state-alpha.json');
  assert.equal(b2.state, 'state-beta.json');
  assert.deepEqual(a2.mirrorOutbox, []);
  assert.deepEqual(b2.mirrorOutbox, []);
  const allNames = [...fileSet(a2), ...fileSet(b2)];
  assert.equal(new Set(allNames).size, allNames.length, `shared lane files: ${JSON.stringify(allNames)}`);

  // Default main/side lanes stay untouched.
  const defaults = normalizeLanes(undefined);
  assert.equal(defaults[0].legacyState, 'bridge-state.json');
  assert.equal(defaults[1].outbox, 'outbox-side.json');
});

test('isolation: project identity comes from resolved directory basename; spoofed card.project ignored in report/outbox/state', async () => {
  const dir = setupWorkdir();
  const repoA = tempDir('agent-deck-iso-proj-a-');
  const repoB = tempDir('agent-deck-iso-proj-b-');
  const outside = tempDir('agent-deck-iso-proj-x-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repoA, repoB] });
  try {
    const nameA = path.basename(repoA);
    const nameB = path.basename(repoB);
    assert.equal(projectFromDirectory(repoA), nameA);
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-iso-main',
      cards: [
        card('iso-a-ok', repoA, 150, { project: nameB }),
        card('iso-a-spoof-reject', outside, 150, { project: nameA }),
        card('iso-a-trav-reject', path.join(repoA, '..', path.basename(outside)), 150, { project: nameA }),
      ],
    });
    writeJson(path.join(dir, 'queue-side.json'), {
      queue_id: 'q-iso-side',
      cards: [card('iso-b-ok', repoB, 150, { project: nameA })],
    });

    const [mainReport, sideReport, spoofReject, travReject] = await Promise.all([
      waitReport(dir, 'main', 'iso-a-ok', ['done']),
      waitReport(dir, 'side', 'iso-b-ok', ['done']),
      waitReport(dir, 'main', 'iso-a-spoof-reject', ['rejected']),
      waitReport(dir, 'main', 'iso-a-trav-reject', ['rejected']),
    ]);

    // Directory basename wins; spoofed project never appears.
    assert.equal(mainReport.project, nameA);
    assert.equal(sideReport.project, nameB);
    assert.ok(mainReport.project !== nameB);
    assert.ok(sideReport.project !== nameA);
    for (const r of [mainReport, sideReport]) {
      assert.equal(r.directory === repoA || r.directory === repoB, true);
      assert.equal(JSON.stringify(r).includes('"project":"spoof'), false);
    }

    assert.equal(spoofReject.reason, 'directory_not_allowed');
    assert.equal(spoofReject.project, path.basename(outside));
    assert.equal(travReject.reason, 'directory_not_allowed');
    assert.equal(travReject.project, path.basename(outside));

    // Per-lane outbox/state isolation: project A state only in main, project B only in side.
    const outMain = readJson(path.join(dir, 'outbox-main.json'));
    const outSide = readJson(path.join(dir, 'outbox-side.json'));
    // Outbox project always follows its own directory basename, never the spoofed card.project.
    assert.equal(outMain.lane, 'main');
    assert.ok(outMain.project === nameA || outMain.project === path.basename(outside));
    assert.ok(outMain.project !== nameB);
    assert.equal(outSide.project, nameB);
    assert.equal(outSide.lane, 'side');
    assert.equal(outSide.directory, repoB);
    const stateMain = readJson(path.join(dir, 'state-main.json'));
    const stateSide = readJson(path.join(dir, 'state-side.json'));
    assert.ok(stateMain.processed.includes('iso-a-ok'));
    assert.ok(!stateMain.processed.includes('iso-b-ok'));
    assert.ok(stateSide.processed.includes('iso-b-ok'));
    assert.ok(!stateSide.processed.includes('iso-a-ok'));
    const rejectedEntry = stateMain.rejected.find((r) => r.id === 'iso-a-spoof-reject');
    assert.equal(rejectedEntry.project, path.basename(outside));
    const laneResults = (lane) => readJson(path.join(dir, `queue-outbox-${lane}.json`)).results.map((r) => r.id);
    assert.deepEqual(laneResults('main').sort(), ['iso-a-ok', 'iso-a-spoof-reject', 'iso-a-trav-reject']);
    assert.deepEqual(laneResults('side'), ['iso-b-ok']);

    // Only allowed directories were ever used to create sessions.
    const st = await stub.stats();
    assert.deepEqual(st.created.map((c) => path.basename(c.dir)).sort(), [nameA, nameB].sort());
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repoA); cleanup(repoB); cleanup(outside);
  }
});

test('isolation: two projects in two lanes run isolated with shared-directory lock across lanes', async () => {
  const dir = setupWorkdir();
  const repoA = tempDir('agent-deck-iso-lock-a-');
  const repoB = tempDir('agent-deck-iso-lock-b-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repoA, repoB] });
  try {
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-iso-lock-main',
      cards: [
        card('iso-lock-a', repoA, 900, { project: 'spoof' }),
        card('iso-lock-b', repoB, 120, { project: 'spoof' }),
      ],
    });
    await waitFor(async () => (await stub.stats()).active >= 1);
    // Same directory as the running main card, requested from the side lane.
    writeJson(path.join(dir, 'queue-side.json'), {
      queue_id: 'q-iso-lock-side',
      cards: [card('iso-lock-cross', repoA, 120)],
    });
    const waiting = await waitFor(() => {
      const qo = readJson(path.join(dir, 'queue-outbox-side.json'));
      const wf = readJson(path.join(dir, 'waiting-side.json'));
      return (qo?.waiting || []).find((w) => w.id === 'iso-lock-cross') ||
        (wf?.waiting || []).find((w) => w.id === 'iso-lock-cross') || null;
    });
    assert.equal(waiting.reason, 'directory_locked');
    assert.equal(waiting.blocked_by.lane, 'main');
    assert.equal(waiting.blocked_by.card_id, 'iso-lock-a');
    const sideStateDuring = readJson(path.join(dir, 'state-side.json'));
    assert.ok(!(sideStateDuring?.processed || []).includes('iso-lock-cross'));
    assert.equal(fs.existsSync(path.join(dir, 'reports', 'side-iso-lock-cross.json')), false);

    const [aRep, bRep, crossRep] = await Promise.all([
      waitReport(dir, 'main', 'iso-lock-a', ['done']),
      waitReport(dir, 'main', 'iso-lock-b', ['done']),
      waitReport(dir, 'side', 'iso-lock-cross', ['done']),
    ]);
    assert.equal(aRep.project, path.basename(repoA));
    assert.equal(bRep.project, path.basename(repoB));
    assert.equal(crossRep.project, path.basename(repoA));
    assert.equal(crossRep.lane, 'side');
    const st = await stub.stats();
    assert.equal(st.maxByDir[repoA], 1, `same directory ran concurrently: ${JSON.stringify(st.maxByDir)}`);
    const stateMain = readJson(path.join(dir, 'state-main.json'));
    const stateSide = readJson(path.join(dir, 'state-side.json'));
    assert.deepEqual(stateMain.processed.sort(), ['iso-lock-a', 'iso-lock-b']);
    assert.deepEqual(stateSide.processed, ['iso-lock-cross']);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repoA); cleanup(repoB);
  }
});

test('isolation: dispatcher never routes a card into a disallowed directory or unknown lane', () => {
  const dir = tempDir('agent-deck-iso-dispatch-');
  const repoA = tempDir('agent-deck-iso-dispatch-a-');
  const outside = tempDir('agent-deck-iso-dispatch-x-');
  try {
    const nameA = path.basename(repoA);
    const nameX = path.basename(outside);
    const config = {
      dir,
      allowedDirectories: [repoA],
      maxCardPromptChars: 20000,
      lanes: normalizeLanes([{ name: 'main' }, { name: 'side' }]),
      dispatcher: {
        enabled: true,
        projectLanes: { [nameA]: 'main', [nameX]: 'side' },
      },
    };
    writeJson(path.join(dir, 'dispatch-queue.json'), {
      cards: [
        { id: 'disp-outside', title: 'Outside', directory: outside, prompt: 'nope' },
        { id: 'disp-traverse', title: 'Traverse', directory: path.join(repoA, '..', nameX), prompt: 'nope' },
        { id: 'disp-spoof-lane', title: 'Spoof lane', directory: repoA, prompt: 'ok', lane: 'ghost' },
        { id: 'disp-ok', title: 'Allowed', directory: repoA, prompt: 'ok', project: nameX },
      ],
    });
    const summary = dispatchPending({ config });
    assert.deepEqual(summary.dispatched, ['disp-ok']);
    const skipped = Object.fromEntries(summary.skipped.map((s) => [s.id, s.reason]));
    assert.equal(skipped['disp-outside'], 'directory_not_allowed');
    assert.equal(skipped['disp-traverse'], 'directory_not_allowed');
    assert.equal(skipped['disp-spoof-lane'], 'unknown_lane');
    // Only main queue received the routed card; side queue untouched, source keeps skipped cards.
    const mainQueue = readJson(path.join(dir, 'queue-main.json'));
    assert.deepEqual(mainQueue.cards.map((c) => c.id), ['disp-ok']);
    assert.equal(readJson(path.join(dir, 'queue-side.json')), null);
    const source = readJson(path.join(dir, 'dispatch-queue.json'));
    assert.deepEqual(source.cards.map((c) => c.id).sort(), ['disp-outside', 'disp-spoof-lane', 'disp-traverse']);
  } finally {
    cleanup(dir); cleanup(repoA); cleanup(outside);
  }
});
