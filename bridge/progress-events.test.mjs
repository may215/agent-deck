// Regression tests for immediate bridge progress events, heartbeat and the
// append-only event log. Uses temp directories only; never touches real
// bridge state, repositories or secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_PROGRESS_EVENTS_CONFIG,
  PROGRESS_EVENTS_FILE,
  PROGRESS_EVENT_TYPES,
  PROGRESS_HEARTBEAT_FILE,
  appendProgressEvent,
  normalizeProgressEventsConfig,
  readProgressEvents,
  readProgressHeartbeat,
  startProgressHeartbeat,
  writeProgressHeartbeat,
} from './progress-events.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SECRET = 'sk-' + 'test1234567890abcdef';
const GITHUB = 'ghp' + '_' + 'abcdefghijklmnopqrstuvwxyz123456';

function tempDir(prefix = 'agent-deck-progress-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function cleanup(dir) {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
}
function readLogLines(dir) {
  try {
    return fs.readFileSync(path.join(dir, PROGRESS_EVENTS_FILE), 'utf8')
      .split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

test('normalizeProgressEventsConfig defaults, env overrides and clamping', () => {
  assert.deepEqual(DEFAULT_PROGRESS_EVENTS_CONFIG, { enabled: true, heartbeatMs: 15000, maxEvents: 500 });
  assert.deepEqual(normalizeProgressEventsConfig(undefined, {}), { enabled: true, heartbeatMs: 15000, maxEvents: 500 });
  assert.deepEqual(normalizeProgressEventsConfig({}, {}), { enabled: true, heartbeatMs: 15000, maxEvents: 500 });
  assert.equal(normalizeProgressEventsConfig({ enabled: false }, {}).enabled, false);
  assert.equal(normalizeProgressEventsConfig({}, { AGENT_DECK_BRIDGE_PROGRESS_EVENTS: '0' }).enabled, false);
  assert.equal(normalizeProgressEventsConfig({ enabled: false }, { AGENT_DECK_BRIDGE_PROGRESS_EVENTS: '1' }).enabled, true);
  assert.equal(normalizeProgressEventsConfig({}, { AGENT_DECK_BRIDGE_PROGRESS_EVENTS: 'false' }).enabled, false);
  assert.equal(normalizeProgressEventsConfig({}, { AGENT_DECK_BRIDGE_HEARTBEAT_MS: '250' }).heartbeatMs, 250);
  assert.equal(normalizeProgressEventsConfig({ heartbeatMs: 500 }, { AGENT_DECK_BRIDGE_HEARTBEAT_MS: '250' }).heartbeatMs, 250);
  // invalid values fall back to defaults
  assert.equal(normalizeProgressEventsConfig({ heartbeatMs: -5 }, {}).heartbeatMs, 15000);
  assert.equal(normalizeProgressEventsConfig({}, { AGENT_DECK_BRIDGE_HEARTBEAT_MS: 'abc' }).heartbeatMs, 15000);
  assert.equal(normalizeProgressEventsConfig({ maxEvents: 0 }, {}).maxEvents, 500);
  assert.equal(normalizeProgressEventsConfig({ maxEvents: 25 }, {}).maxEvents, 25);
});

test('appendProgressEvent writes immediate events with sequential ids and full normalized shape', () => {
  const dir = tempDir();
  try {
    const e1 = appendProgressEvent(dir, {
      type: 'card_started', lane: 'main', cardId: 'card-a', state: 'running', scope: 'queue', project: 'repo-a',
    });
    assert.equal(e1.id, 'evt_1');
    assert.equal(e1.seq, 1);
    assert.equal(e1.type, 'card_started');
    assert.ok(Number.isFinite(Date.parse(e1.at)));
    assert.equal(e1.lane, 'main');
    assert.equal(e1.cardId, 'card-a');
    assert.equal(e1.state, 'running');
    assert.equal(e1.scope, 'queue');
    assert.equal(e1.project, 'repo-a');
    for (const k of ['reason', 'classification', 'resolution', 'waitedMs', 'blockedBy']) {
      assert.equal(e1[k], null, `${k} must be null when unused`);
    }
    assert.deepEqual(Object.keys(e1).slice(0, 14), [
      'id', 'seq', 'type', 'at', 'lane', 'cardId', 'state', 'reason',
      'classification', 'resolution', 'waitedMs', 'blockedBy', 'scope', 'project',
    ]);

    const e2 = appendProgressEvent(dir, {
      type: 'card_done', lane: 'main', cardId: 'card-a', state: 'done', resolution: 'done', project: 'repo-a',
    });
    assert.equal(e2.id, 'evt_2');
    assert.equal(e2.seq, 2);
    const lines = readLogLines(dir);
    assert.equal(lines.length, 2);
    assert.deepEqual(lines.map((e) => e.id), ['evt_1', 'evt_2']);
    // Event file is created immediately after each append.
    const { events, latestSeq } = readProgressEvents({ dir });
    assert.equal(latestSeq, 2);
    assert.deepEqual(events.map((e) => e.type), ['card_started', 'card_done']);
  } finally {
    cleanup(dir);
  }
});

test('unknown event types, null input and empty dir are rejected without writing', () => {
  const dir = tempDir();
  try {
    assert.equal(appendProgressEvent(dir, { type: 'bogus_event', lane: 'main' }), null);
    assert.equal(appendProgressEvent(dir, null), null);
    assert.equal(appendProgressEvent('', { type: 'card_done' }), null);
    for (const type of PROGRESS_EVENT_TYPES) {
      const evt = appendProgressEvent(dir, { type });
      assert.ok(evt && evt.type === type);
    }
    assert.equal(readLogLines(dir).length, PROGRESS_EVENT_TYPES.length);
  } finally {
    cleanup(dir);
  }
});

test('dedupeKey prevents duplicate append of the same transition', () => {
  const dir = tempDir();
  try {
    const first = appendProgressEvent(dir, {
      type: 'queue_empty', lane: 'main', dedupeKey: 'queue_empty:main:1',
    });
    const again = appendProgressEvent(dir, {
      type: 'queue_empty', lane: 'main', dedupeKey: 'queue_empty:main:1',
    });
    assert.equal(first.seq, 1);
    assert.equal(again.seq, 1);
    assert.equal(again.id, 'evt_1');
    assert.equal(readLogLines(dir).length, 1);
    const other = appendProgressEvent(dir, {
      type: 'queue_empty', lane: 'side', dedupeKey: 'queue_empty:side:1',
    });
    assert.equal(other.seq, 2);
    assert.equal(readLogLines(dir).length, 2);
  } finally {
    cleanup(dir);
  }
});

test('monotonic seq recovers from existing log, skipping malformed and duplicate lines', () => {
  const dir = tempDir();
  try {
    const file = path.join(dir, PROGRESS_EVENTS_FILE);
    fs.writeFileSync(file, [
      JSON.stringify({ id: 'evt_7', seq: 7, type: 'card_done', at: new Date().toISOString() }),
      '{not json',
      JSON.stringify({ id: 'evt_3', seq: 3, type: 'card_started' }),
      JSON.stringify({ id: 'evt_7', seq: 7, type: 'card_done' }),
      JSON.stringify({ seq: 0, type: 'card_done' }),
      JSON.stringify({ id: 'evt_9', seq: 9, type: 'nope' }),
    ].join('\n') + '\n');
    const evt = appendProgressEvent(dir, { type: 'card_done', lane: 'main', cardId: 'c1' });
    assert.equal(evt.seq, 8);
    assert.equal(evt.id, 'evt_8');
    const { events, latestSeq } = readProgressEvents({ dir });
    assert.equal(latestSeq, 8);
    assert.deepEqual(events.map((e) => e.seq), [3, 7, 8]);
    assert.deepEqual(events.map((e) => e.id), ['evt_3', 'evt_7', 'evt_8']);
  } finally {
    cleanup(dir);
  }
});

test('bounded log compacts atomically to the newest maxEvents entries', () => {
  const dir = tempDir();
  try {
    const config = { enabled: true, heartbeatMs: 15000, maxEvents: 3 };
    for (let i = 1; i <= 5; i += 1) {
      const evt = appendProgressEvent(dir, { type: 'card_done', lane: 'main', cardId: `card-${i}` }, config);
      assert.equal(evt.seq, i);
    }
    const lines = readLogLines(dir);
    assert.equal(lines.length, 3);
    assert.deepEqual(lines.map((e) => e.seq), [3, 4, 5]);
    assert.deepEqual(lines.map((e) => e.cardId), ['card-3', 'card-4', 'card-5']);
    assert.equal(fs.existsSync(path.join(dir, `${PROGRESS_EVENTS_FILE}.tmp`)), false);
    const next = appendProgressEvent(dir, { type: 'card_done', lane: 'main', cardId: 'card-6' }, config);
    assert.equal(next.seq, 6);
    assert.deepEqual(readLogLines(dir).map((e) => e.seq), [4, 5, 6]);
  } finally {
    cleanup(dir);
  }
});

test('events redact secrets and prompts and sanitize lane/card ids and text', () => {
  const dir = tempDir();
  try {
    const evt = appendProgressEvent(dir, {
      type: 'card_failed',
      lane: 'main\n',
      cardId: `../bad id/${SECRET}`,
      state: 'failed',
      reason: `token ${SECRET} password=hunter2 ${GITHUB} line\nbreak`,
      classification: 'error',
      resolution: 'parked',
      waitedMs: 1234.9,
      blockedBy: { lane: 'main', card_id: `block\n${GITHUB}` },
      scope: 'queue',
      project: 'repo-a',
      prompt: 'SECRET PROMPT TEXT must never be stored',
      token: 'should-not-appear',
    });
    const raw = fs.readFileSync(path.join(dir, PROGRESS_EVENTS_FILE), 'utf8');
    const stored = JSON.parse(raw.trim());
    assert.equal(raw.includes('SECRET PROMPT TEXT'), false);
    assert.equal(raw.includes('should-not-appear'), false);
    assert.equal(raw.includes(SECRET), false);
    assert.equal(raw.includes(GITHUB), false);
    assert.equal(raw.includes('hunter2'), false);
    assert.equal(stored.id, evt.id);
    assert.equal(stored.lane, 'main');
    assert.equal(stored.blockedBy.lane, 'main');
    assert.equal(stored.blockedBy.cardId.includes('\n'), false);
    assert.equal(stored.cardId.includes('..'), false);
    assert.equal(stored.reason.includes('\n'), false);
    assert.match(stored.reason, /\[redacted\]/);
    assert.equal(stored.waitedMs, 1234);
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'prompt'), false);
    assert.equal(Object.prototype.hasOwnProperty.call(stored, 'token'), false);
    assert.equal(stored.project, 'repo-a');
    assert.equal(stored.classification, 'error');
    assert.equal(stored.resolution, 'parked');
  } finally {
    cleanup(dir);
  }
});

test('readProgressEvents replays with sinceSeq/limit, ordered and deduped', () => {
  const dir = tempDir();
  try {
    for (let i = 1; i <= 5; i += 1) {
      appendProgressEvent(dir, { type: i % 2 ? 'card_started' : 'card_done', lane: 'main', cardId: `c-${i}` });
    }
    const all = readProgressEvents({ dir });
    assert.equal(all.latestSeq, 5);
    assert.deepEqual(all.events.map((e) => e.seq), [1, 2, 3, 4, 5]);
    const replay = readProgressEvents({ dir, sinceSeq: 2 });
    assert.equal(replay.latestSeq, 5);
    assert.deepEqual(replay.events.map((e) => e.seq), [3, 4, 5]);
    const again = readProgressEvents({ dir, sinceSeq: 5 });
    assert.deepEqual(again.events, []);
    assert.equal(again.latestSeq, 5);
    const limited = readProgressEvents({ dir, sinceSeq: 1, limit: 2 });
    assert.deepEqual(limited.events.map((e) => e.seq), [4, 5]);
    const newest = readProgressEvents({ dir, limit: 3 });
    assert.deepEqual(newest.events.map((e) => e.seq), [3, 4, 5]);
    // Out-of-order + duplicate ids in the log are ordered and deduped safely.
    const p = path.join(dir, PROGRESS_EVENTS_FILE);
    fs.appendFileSync(p, JSON.stringify({ id: 'evt_2', seq: 2, type: 'card_done' }) + '\n');
    fs.appendFileSync(p, 'garbage line\n');
    const healed = readProgressEvents({ dir });
    assert.deepEqual(healed.events.map((e) => e.seq), [1, 2, 3, 4, 5]);
  } finally {
    cleanup(dir);
  }
});

test('missing, malformed, oversized and symlink event/heartbeat files are ignored safely', () => {
  const missing = tempDir();
  try {
    assert.deepEqual(readProgressEvents({ dir: missing }), { events: [], latestSeq: 0 });
    assert.deepEqual(readProgressEvents({}), { events: [], latestSeq: 0 });
    assert.equal(readProgressHeartbeat(missing), null);
    assert.equal(readProgressHeartbeat(null), null);
  } finally {
    cleanup(missing);
  }

  const dir = tempDir();
  const target = tempDir('agent-deck-progress-target-');
  try {
    // Symlink log is not followed and never appended to.
    const outsideLog = path.join(target, 'real.jsonl');
    fs.writeFileSync(outsideLog, JSON.stringify({ id: 'evt_1', seq: 1, type: 'card_done' }) + '\n');
    fs.symlinkSync(outsideLog, path.join(dir, PROGRESS_EVENTS_FILE));
    assert.deepEqual(readProgressEvents({ dir }), { events: [], latestSeq: 0 });
    assert.equal(appendProgressEvent(dir, { type: 'card_done', lane: 'main' }), null);
    assert.equal(fs.readFileSync(outsideLog, 'utf8').trim().split('\n').length, 1);

    // Symlink heartbeat is never followed.
    const outsideBeat = path.join(target, 'real-beat.json');
    fs.writeFileSync(outsideBeat, JSON.stringify({ at: new Date().toISOString(), pid: 1, intervalMs: 100, lanes: ['main'] }));
    fs.symlinkSync(outsideBeat, path.join(dir, PROGRESS_HEARTBEAT_FILE));
    assert.equal(readProgressHeartbeat(dir), null);
    assert.equal(writeProgressHeartbeat(dir, { pid: 2, intervalMs: 100, lanes: ['main'] }), null);
    assert.equal(JSON.parse(fs.readFileSync(outsideBeat, 'utf8')).pid, 1);

    // Oversized log (> 2 MiB) is ignored and not appended to.
    const big = tempDir('agent-deck-progress-big-');
    try {
      const line = JSON.stringify({ id: 'evt_1', seq: 1, type: 'card_done', reason: 'x'.repeat(500) });
      fs.writeFileSync(path.join(big, PROGRESS_EVENTS_FILE), (line + '\n').repeat(5000));
      assert.ok(fs.statSync(path.join(big, PROGRESS_EVENTS_FILE)).size > 2 * 1024 * 1024);
      assert.deepEqual(readProgressEvents({ dir: big }), { events: [], latestSeq: 0 });
      assert.equal(appendProgressEvent(big, { type: 'card_done', lane: 'main' }), null);
    } finally {
      cleanup(big);
    }

    // Malformed / oversized heartbeat falls back to null.
    const bad = tempDir('agent-deck-progress-bad-');
    try {
      fs.writeFileSync(path.join(bad, PROGRESS_HEARTBEAT_FILE), '{broken');
      assert.equal(readProgressHeartbeat(bad), null);
      fs.writeFileSync(path.join(bad, PROGRESS_HEARTBEAT_FILE), JSON.stringify({ at: 'nope', pid: 1, intervalMs: 5, lanes: [] }));
      assert.equal(readProgressHeartbeat(bad), null);
      fs.writeFileSync(path.join(bad, PROGRESS_HEARTBEAT_FILE), 'x'.repeat(70 * 1024));
      assert.equal(readProgressHeartbeat(bad), null);
    } finally {
      cleanup(bad);
    }
  } finally {
    cleanup(dir);
    cleanup(target);
  }
});

test('disabled config writes zero event or heartbeat files (legacy no-op)', () => {
  const dir = tempDir();
  try {
    assert.equal(appendProgressEvent(dir, { type: 'card_done', lane: 'main' }, { enabled: false }), null);
    assert.equal(appendProgressEvent(dir, { type: 'card_started', lane: 'main' }, { enabled: false }), null);
    assert.equal(writeProgressHeartbeat(dir, { lanes: ['main'] }, { enabled: false }), null);
    assert.equal(startProgressHeartbeat({ dir, config: { enabled: false }, lanes: ['main'] }), null);
    assert.deepEqual(fs.readdirSync(dir), []);
  } finally {
    cleanup(dir);
  }
});

test('heartbeat is atomic with at/pid/intervalMs/lanes and readable back', () => {
  const dir = tempDir();
  try {
    const beat = writeProgressHeartbeat(dir, { pid: 4321, intervalMs: 250, lanes: ['main', 'side', 'main', '../bad'] });
    assert.equal(beat.pid, 4321);
    assert.equal(beat.intervalMs, 250);
    assert.deepEqual(beat.lanes, ['main', 'side', '__bad']);
    assert.ok(Number.isFinite(Date.parse(beat.at)));
    const raw = JSON.parse(fs.readFileSync(path.join(dir, PROGRESS_HEARTBEAT_FILE), 'utf8'));
    assert.deepEqual(Object.keys(raw), ['at', 'pid', 'intervalMs', 'lanes']);
    assert.equal(fs.existsSync(path.join(dir, `${PROGRESS_HEARTBEAT_FILE}.tmp`)), false);
    const read = readProgressHeartbeat(dir);
    assert.deepEqual(read, raw);
  } finally {
    cleanup(dir);
  }
});

test('startProgressHeartbeat writes on start and every interval, unrefs and stops cleanly', async () => {
  const dir = tempDir();
  try {
    const hb = startProgressHeartbeat({ dir, config: { enabled: true, heartbeatMs: 60 }, lanes: ['main', 'side'], pid: 777 });
    assert.ok(hb);
    assert.equal(hb.intervalMs, 60);
    const first = readProgressHeartbeat(dir);
    assert.ok(first, 'heartbeat written on start');
    assert.equal(first.pid, 777);
    assert.equal(first.intervalMs, 60);
    assert.deepEqual(first.lanes, ['main', 'side']);
    const mtime1 = fs.statSync(path.join(dir, PROGRESS_HEARTBEAT_FILE)).mtimeMs;
    await sleep(220);
    const second = readProgressHeartbeat(dir);
    assert.notEqual(fs.statSync(path.join(dir, PROGRESS_HEARTBEAT_FILE)).mtimeMs, mtime1, 'heartbeat rewritten on interval');
    assert.ok(Number.isFinite(Date.parse(second.at)));
    hb.stop();
    await sleep(30);
    const mtimeAfterStop = fs.statSync(path.join(dir, PROGRESS_HEARTBEAT_FILE)).mtimeMs;
    await sleep(150);
    assert.equal(fs.statSync(path.join(dir, PROGRESS_HEARTBEAT_FILE)).mtimeMs, mtimeAfterStop, 'interval cleared on stop');
    // Unreferenced timer must not keep the process alive.
    const hb2 = startProgressHeartbeat({ dir, config: { enabled: true, heartbeatMs: 60000 }, lanes: ['main'] });
    assert.ok(hb2);
    hb2.stop();
  } finally {
    cleanup(dir);
  }
});
