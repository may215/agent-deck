// Regression tests for deck operator card controls: manual start/priority
// snapshot mapping, audit read, redaction, claim-before-write and HTTP API.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, mkdir, symlink } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  collectSnapshot,
  readCardControls,
  readCardClaims,
  CARD_CONTROLS_FILE,
  CARD_CONTROL_AUDIT_FILE,
  COLLECTOR_VERSION,
} from '../src/collector.js';

const NOW = new Date('2027-01-01T10:00:00.000Z');

async function tempQueue() {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-controls-collector-'));
  await mkdir(join(dir, 'reports'), { recursive: true });
  await writeFile(join(dir, 'queue-main.json'), JSON.stringify({
    queue_id: 'q-ctl',
    cards: [
      { id: 'c-wait', title: 'Waiting card', lane: 'main' },
      { id: 'c-run', title: 'Running card', lane: 'main' },
      { id: 'c-other', title: 'Side card', lane: 'side' },
    ],
  }));
  await writeFile(join(dir, 'queue-outbox-main.json'), JSON.stringify({
    lane: 'main', queue_id: 'q-ctl', state: 'running', results: [],
    waiting: [],
  }));
  await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
    id: 'c-run', title: 'Running card', lane: 'main', state: 'running', updated_at: '2027-01-01T09:59:00.000Z',
  }));
  return dir;
}

test('collector reads controls + audit safely, attaches matching card control and redacts secrets', async () => {
  const dir = await tempQueue();
  try {
    assert.equal(COLLECTOR_VERSION, '1.7.0');
    await writeFile(join(dir, CARD_CONTROLS_FILE), JSON.stringify({
      version: 1,
      controls: {
        'c-wait': {
          cardId: 'c-wait', lane: 'main', action: 'start', priority: null, state: 'pending',
          requestedAt: '2027-01-01T09:59:30.000Z', actor: 'meir', reason: 'run now token=sk-secret1234567890',
          startedAt: null, tokenHash: 'never-expose',
        },
        'c-other': {
          cardId: 'c-other', lane: 'side', action: 'priority', priority: 30, state: 'pending',
          requestedAt: '2027-01-01T09:59:40.000Z', actor: 'meir', reason: null,
        },
        bad: { cardId: 'bad', lane: '../main', action: 'start' },
      },
    }));
    await writeFile(join(dir, CARD_CONTROL_AUDIT_FILE), [
      { at: '2027-01-01T09:59:30.000Z', cardId: 'c-wait', lane: 'main', action: 'start', result: 'requested', actor: 'meir', reason: 'Bearer abcdefghijklmnop', detail: 'manual_start' },
      'not-json',
      { at: '2027-01-01T09:59:31.000Z', cardId: 'c-wait', lane: 'main', action: 'start', result: 'bogus' },
    ].map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join('\n') + '\n');

    const read = readCardControls(dir);
    assert.equal(read.controls.length, 2);
    assert.equal(read.byCard.get('c-wait').action, 'start');
    assert.equal(read.audit.length, 1);
    assert.equal(JSON.stringify(read).includes('never-expose'), false);
    assert.equal(JSON.stringify(read).includes('sk-secret1234567890'), false);
    assert.equal(JSON.stringify(read).includes('abcdefghijklmnop'), false);
    assert.match(read.controls[0].reason, /\[redacted\]/);

    const snap = await collectSnapshot({ queueDir: dir, now: NOW });
    const waiting = snap.queue.cards.find((c) => c.id === 'c-wait');
    const running = snap.queue.cards.find((c) => c.id === 'c-run');
    const side = snap.queue.cards.find((c) => c.id === 'c-other');
    assert.equal(waiting.control.action, 'start');
    assert.equal(waiting.control.lane, 'main');
    assert.equal(running.control, undefined);
    assert.equal(side.control.action, 'priority');
    assert.equal(side.control.priority, 30);
    assert.equal(snap.cardControls.length, 2);
    assert.equal(snap.cardControlHistory.length, 1);
    assert.equal(snap.cardControlHistory[0].reason.includes('abcdefghijklmnop'), false);
    assert.match(snap.cardControlHistory[0].reason, /\[redacted\]/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('collector rejects symlinked/oversized/malformed control artifacts without guessing', async () => {
  const dir = await tempQueue();
  try {
    const real = join(dir, 'real-controls.json');
    await writeFile(real, JSON.stringify({ controls: { 'c-wait': { cardId: 'c-wait', lane: 'main', action: 'start', requestedAt: '2027-01-01T09:59:30.000Z' } } }));
    await symlink(real, join(dir, CARD_CONTROLS_FILE));
    assert.deepEqual(readCardControls(dir).controls, []);
    await rm(join(dir, CARD_CONTROLS_FILE));
    await writeFile(join(dir, CARD_CONTROLS_FILE), '{broken');
    assert.deepEqual(readCardControls(dir).controls, []);
    const snap = await collectSnapshot({ queueDir: dir, now: NOW });
    assert.deepEqual(snap.cardControls, []);
    assert.deepEqual(snap.cardControlHistory, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function spawnCollector(dir, envExtra = {}) {
  const port = 45000 + Math.floor(Math.random() * 2000);
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: { ...process.env, AGENT_DECK_PORT: String(port), AGENT_DECK_QUEUE_DIR: dir, AGENT_DECK_POLL_MS: '60', ...envExtra },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d.toString(); });
  child.stderr.on('data', (d) => { output += d.toString(); });
  const base = `http://127.0.0.1:${port}`;
  const ready = (async () => {
    for (let i = 0; i < 100; i += 1) {
      try { const r = await fetch(`${base}/health`); if (r.ok) return; } catch {}
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`collector did not start: ${output.slice(-400)}`);
  })();
  return {
    base,
    ready,
    output: () => output,
    async close() {
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((r) => child.once('exit', r)),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    },
  };
}

const postControl = (base, id, body, headers = {}) => fetch(`${base}/api/cards/${encodeURIComponent(id)}/control`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: typeof body === 'string' ? body : JSON.stringify(body),
});

test('HTTP control API: manual start claims + audits, priority updates, validation and conflicts', async () => {
  const dir = await tempQueue();
  const srv = spawnCollector(dir);
  try {
    await srv.ready;
    const start = await postControl(srv.base, 'c-wait', { action: 'start', lane: 'main', actor: 'meir', reason: 'drag to running' });
    assert.equal(start.status, 200);
    const startBody = await start.json();
    assert.equal(startBody.ok, true);
    assert.equal(startBody.control.action, 'start');
    assert.equal(startBody.control.lane, 'main');
    assert.equal(startBody.audit.result, 'requested');
    // Claim is stored as deck-operator (token hash only, never raw token).
    const claims = readCardClaims(dir, { now: Date.now() });
    assert.equal(claims.claims.length, 1);
    assert.equal(claims.claims[0].holder.agent, 'deck-operator');
    assert.equal(/"token"\s*:/.test(readFileSync(join(dir, 'card-claims.json'), 'utf8')), false);

    const dup = await postControl(srv.base, 'c-wait', { action: 'start', lane: 'main' });
    assert.equal(dup.status, 200);
    assert.equal((await dup.json()).duplicate, true);

    const snap = await (await fetch(`${srv.base}/api/snapshot`)).json();
    const card = snap.queue.cards.find((c) => c.id === 'c-wait');
    assert.equal(card.control.action, 'start');
    assert.equal(snap.cardControlHistory.length, 1);

    // Priority on a waiting card (side) works without a claim.
    const prio = await postControl(srv.base, 'c-other', { action: 'priority', lane: 'side', priority: 40 });
    assert.equal(prio.status, 200);
    const prioBody = await prio.json();
    assert.equal(prioBody.control.priority, 40);
    assert.equal(readCardClaims(dir, { now: Date.now() }).claims.length, 1);

    // Validation and conflicts.
    assert.equal((await postControl(srv.base, 'c-wait', { action: 'explode' })).status, 400);
    assert.equal((await postControl(srv.base, 'c-wait', { action: 'priority', priority: 999 })).status, 400);
    assert.equal((await postControl(srv.base, 'c-wait', '{bad')).status, 400);
    assert.equal((await postControl(srv.base, 'missing', { action: 'start' })).status, 404);
    const notWaiting = await postControl(srv.base, 'c-run', { action: 'start', lane: 'main' });
    assert.equal(notWaiting.status, 409);
    assert.equal((await notWaiting.json()).error, 'card_not_waiting');
    assert.equal((await fetch(`${srv.base}/api/cards/c-wait/control`)).status, 405);
    assert.equal((await postControl(srv.base, 'c-wait', { action: 'start', lane: 'side' })).status, 404);

    const auditLines = readFileSync(join(dir, CARD_CONTROL_AUDIT_FILE), 'utf8').trim().split('\n');
    assert.ok(auditLines.length >= 2);
    assert.equal(srv.output().includes('read-only'), false);
  } finally {
    await srv.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('HTTP control API: already-claimed card denied with audit; token auth and disabled control enforced', async () => {
  const dir = await tempQueue();
  const srv = spawnCollector(dir, { AGENT_DECK_TOKEN: 'test-secret-token' });
  try {
    await srv.ready;
    // Unauthorized POST is rejected before any mutation.
    const unauth = await postControl(srv.base, 'c-wait', { action: 'start', lane: 'main' });
    assert.equal(unauth.status, 401);
    assert.equal(existsSync(join(dir, CARD_CONTROLS_FILE)), false);

    // Another holder owns the card -> 409 and denied audit, no control written.
    await writeFile(join(dir, 'card-claims.json'), JSON.stringify({
      version: 1,
      claims: {
        'c-wait': {
          cardId: 'c-wait',
          holder: { agent: 'builder', lane: 'main', pid: 99, sessionId: null },
          tokenHash: 'a'.repeat(64),
          claimedAt: new Date(Date.now() - 1000).toISOString(),
          heartbeatAt: new Date(Date.now() - 1000).toISOString(),
          expiresAt: new Date(Date.now() + 120000).toISOString(),
          renewals: 0, listeners: [],
        },
      },
    }));
    const denied = await postControl(srv.base, 'c-wait', { action: 'start', lane: 'main' }, { Authorization: 'Bearer test-secret-token' });
    assert.equal(denied.status, 409);
    const deniedBody = await denied.json();
    assert.equal(deniedBody.ok, false);
    assert.equal(deniedBody.error, 'already_claimed');
    const history = readFileSync(join(dir, CARD_CONTROL_AUDIT_FILE), 'utf8');
    assert.match(history, /"result":"denied"/);
    assert.equal(JSON.stringify(deniedBody).includes('tokenHash'), false);
  } finally {
    await srv.close();
    await rm(dir, { recursive: true, force: true });
  }

  const dir2 = await tempQueue();
  const srv2 = spawnCollector(dir2, { AGENT_DECK_CONTROL: '0' });
  try {
    await srv2.ready;
    const off = await postControl(srv2.base, 'c-wait', { action: 'start', lane: 'main' });
    assert.equal(off.status, 403);
    assert.equal((await off.json()).error, 'control_disabled');
    assert.equal(existsSync(join(dir2, CARD_CONTROLS_FILE)), false);
  } finally {
    await srv2.close();
    await rm(dir2, { recursive: true, force: true });
  }
});
