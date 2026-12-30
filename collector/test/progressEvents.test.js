import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { appendFileSync, writeFileSync, symlinkSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectSnapshot,
  readProgressEvents,
  readBridgeHeartbeat,
  PROGRESS_EVENTS_MAX_BYTES,
} from '../src/collector.js';

const now = new Date('2026-12-30T10:00:00.000Z');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeEvent(seq, type, extra = {}) {
  return {
    id: `evt_${seq}`,
    seq,
    type,
    at: '2026-12-30T09:59:55.000Z',
    lane: 'main',
    cardId: `card-${seq}`,
    state: null,
    reason: null,
    classification: null,
    resolution: null,
    waitedMs: null,
    blockedBy: null,
    scope: null,
    project: null,
    ...extra,
  };
}

function appendEventLine(dir, event) {
  appendFileSync(join(dir, 'progress-events.jsonl'), JSON.stringify(event) + '\n');
}

function writeEventsFile(dir, events) {
  writeFileSync(join(dir, 'progress-events.jsonl'), events.map((e) => JSON.stringify(e)).join('\n') + '\n');
}

function writeHeartbeatFile(dir, beat) {
  writeFileSync(join(dir, 'progress-heartbeat.json'), JSON.stringify(beat));
}

async function makeQueueDir() {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-progress-'));
  await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [{ id: 'c1', title: 'One', status: 'waiting' }] }));
  return dir;
}

// ---- Snapshot fields (unit) -----------------------------------------------

test('snapshot: missing progress files -> progressEvents [] and bridgeHeartbeat null', async () => {
  const dir = await makeQueueDir();
  try {
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.deepEqual(snap.progressEvents, []);
    assert.equal(snap.bridgeHeartbeat, null);
    assert.equal(snap.queue.cards.length, 1); // existing fields untouched
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('snapshot: reads events ordered by seq, deduped, redacted, malformed skipped', async () => {
  const dir = await makeQueueDir();
  try {
    const lines = [
      JSON.stringify(makeEvent(3, 'card_stuck', { reason: 'waiting on approval', waitedMs: 900000, blockedBy: { lane: 'main', cardId: 'c1' } })),
      '{not valid json',
      JSON.stringify(makeEvent(1, 'card_started', { cardId: 'c1' })),
      JSON.stringify({ id: 'evt_bad', seq: 'nope', type: 'card_done' }),
      JSON.stringify({ id: 'evt_x', seq: 99, type: 'unknown_type' }),
      JSON.stringify(makeEvent(1, 'card_started', { cardId: 'c1' })), // duplicate id
      JSON.stringify(makeEvent(2, 'card_failed', { reason: 'api failed password=hunter2 token=abc123secret', classification: 'transient', resolution: 'retrying' })),
      '[1,2,3]',
      '',
    ];
    writeFileSync(join(dir, 'progress-events.jsonl'), lines.join('\n') + '\n');
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.progressEvents.length, 3);
    assert.deepEqual(snap.progressEvents.map((e) => e.seq), [1, 2, 3]);
    assert.deepEqual(snap.progressEvents.map((e) => e.id), ['evt_1', 'evt_2', 'evt_3']);
    assert.deepEqual(snap.progressEvents.map((e) => e.type), ['card_started', 'card_failed', 'card_stuck']);
    const failed = snap.progressEvents[1];
    assert.equal(failed.classification, 'transient');
    assert.equal(failed.resolution, 'retrying');
    assert.ok(!failed.reason.includes('hunter2'));
    assert.ok(!failed.reason.includes('abc123secret'));
    assert.match(failed.reason, /\[redacted\]/);
    const stuck = snap.progressEvents[2];
    assert.equal(stuck.waitedMs, 900000);
    assert.deepEqual(stuck.blockedBy, { lane: 'main', cardId: 'c1' });
    // Event shape fields present with null defaults.
    assert.equal(snap.progressEvents[0].blockedBy, null);
    assert.equal(snap.progressEvents[0].waitedMs, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('snapshot: progressEvents capped to newest 500 and sinceSeq/limit replay works', async () => {
  const dir = await makeQueueDir();
  try {
    const all = [];
    for (let i = 1; i <= 505; i += 1) {
      all.push(makeEvent(i, i % 2 ? 'card_started' : 'card_done'));
    }
    writeEventsFile(dir, all);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.progressEvents.length, 500);
    assert.equal(snap.progressEvents[0].seq, 6);
    assert.equal(snap.progressEvents[499].seq, 505);

    const read = readProgressEvents(dir);
    assert.equal(read.events.length, 500);
    assert.equal(read.latestSeq, 505);

    const since = readProgressEvents(dir, { sinceSeq: 503 });
    assert.deepEqual(since.events.map((e) => e.seq), [504, 505]);
    assert.equal(since.latestSeq, 505);

    const limited = readProgressEvents(dir, { limit: 2 });
    assert.deepEqual(limited.events.map((e) => e.seq), [504, 505]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('snapshot: oversized events file, symlinked events/heartbeat and malformed heartbeat are ignored', async () => {
  const dir = await makeQueueDir();
  const other = await mkdtemp(join(tmpdir(), 'agent-deck-progress-target-'));
  try {
    // Oversized events (> 2 MiB) -> [].
    writeFileSync(join(dir, 'progress-events.jsonl'), Buffer.alloc(PROGRESS_EVENTS_MAX_BYTES + 10, 'a'));
    let snap = await collectSnapshot({ queueDir: dir, now });
    assert.deepEqual(snap.progressEvents, []);

    // Symlinked events file -> not followed even though target is valid.
    const target = join(other, 'real-events.jsonl');
    writeFileSync(target, JSON.stringify(makeEvent(1, 'card_done')) + '\n');
    await rm(join(dir, 'progress-events.jsonl'));
    symlinkSync(target, join(dir, 'progress-events.jsonl'));
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.deepEqual(snap.progressEvents, []);

    // Symlinked heartbeat -> null.
    const hbTarget = join(other, 'real-heartbeat.json');
    writeFileSync(hbTarget, JSON.stringify({ at: '2026-12-30T09:59:55.000Z', pid: 1, intervalMs: 5000, lanes: ['main'] }));
    symlinkSync(hbTarget, join(dir, 'progress-heartbeat.json'));
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.bridgeHeartbeat, null);

    // Malformed / invalid heartbeats -> null.
    await rm(join(dir, 'progress-heartbeat.json'));
    writeFileSync(join(dir, 'progress-heartbeat.json'), '{broken');
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.bridgeHeartbeat, null);
    writeFileSync(join(dir, 'progress-heartbeat.json'), JSON.stringify({ at: 'not-a-date', intervalMs: 5000, lanes: [] }));
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.bridgeHeartbeat, null);
    writeFileSync(join(dir, 'progress-heartbeat.json'), JSON.stringify({ at: '2026-12-30T09:59:55.000Z', intervalMs: 0, lanes: [] }));
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.bridgeHeartbeat, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(other, { recursive: true, force: true });
  }
});

test('snapshot: bridgeHeartbeat alive/ageSec/intervalMs/lanes with stale threshold max(2*intervalMs, 30s)', async () => {
  const dir = await makeQueueDir();
  try {
    writeHeartbeatFile(dir, { at: '2026-12-30T09:59:50.000Z', pid: 123, intervalMs: 5000, lanes: ['main', 'side', 'main'] });
    let snap = await collectSnapshot({ queueDir: dir, now });
    assert.deepEqual(snap.bridgeHeartbeat, {
      at: '2026-12-30T09:59:50.000Z',
      ageSec: 10,
      alive: true,
      intervalMs: 5000,
      lanes: ['main', 'side'],
    });

    // age 40s > max(2*5000, 30000) = 30000ms -> dead.
    writeHeartbeatFile(dir, { at: '2026-12-30T09:59:20.000Z', pid: 123, intervalMs: 5000, lanes: ['main'] });
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.bridgeHeartbeat.ageSec, 40);
    assert.equal(snap.bridgeHeartbeat.alive, false);

    // Larger interval: threshold 2*20000 = 40s; age 35s alive, age 45s dead.
    writeHeartbeatFile(dir, { at: '2026-12-30T09:59:25.000Z', pid: 123, intervalMs: 20000, lanes: ['main'] });
    assert.equal((await collectSnapshot({ queueDir: dir, now })).bridgeHeartbeat.alive, true);
    writeHeartbeatFile(dir, { at: '2026-12-30T09:59:15.000Z', pid: 123, intervalMs: 20000, lanes: ['main'] });
    assert.equal((await collectSnapshot({ queueDir: dir, now })).bridgeHeartbeat.alive, false);

    // Direct reader parity.
    assert.equal(readBridgeHeartbeat(dir, { now }).alive, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// ---- Server helpers -------------------------------------------------------

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

async function spawnCollector(dir, envExtra = {}) {
  const port = await freePort();
  const env = {
    ...process.env,
    AGENT_DECK_PORT: String(port),
    AGENT_DECK_QUEUE_DIR: dir,
    AGENT_DECK_POLL_MS: '5000',
    AGENT_DECK_LANES: '',
    AGENT_DECK_LANES_FILE: '',
    ...envExtra,
  };
  if (!('AGENT_DECK_TOKEN' in envExtra)) delete env.AGENT_DECK_TOKEN;
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`collector did not start: ${output}`)), 4000);
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
      if (output.includes('Agent Deck collector')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`collector exited early code=${code}: ${output}`));
    });
  });
  return {
    port,
    stop: async () => {
      child.kill('SIGTERM');
      await exited;
    },
  };
}

async function openStream(port, { since, headers = {} } = {}) {
  const controller = new AbortController();
  const query = since !== undefined ? `?since=${encodeURIComponent(since)}` : '';
  const res = await fetch(`http://127.0.0.1:${port}/api/stream${query}`, { signal: controller.signal, headers });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const frames = [];
  const waiters = [];
  let buffer = '';
  const notify = () => {
    for (let i = waiters.length - 1; i >= 0; i -= 1) {
      const waiter = waiters[i];
      const hit = frames.find((f) => f.index >= waiter.fromIndex && waiter.predicate(f));
      if (hit) {
        waiters.splice(i, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(hit);
      }
    }
  };
  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let split;
        while ((split = buffer.indexOf('\n\n')) >= 0) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const frame = { index: frames.length, event: null, id: null, data: null, json: null, comment: null };
          for (const line of block.split('\n')) {
            if (line.startsWith(':')) frame.comment = line.slice(1).trim();
            else if (line.startsWith('event: ')) frame.event = line.slice(7).trim();
            else if (line.startsWith('id: ')) frame.id = line.slice(4).trim();
            else if (line.startsWith('data: ')) frame.data = line.slice(6);
          }
          if (frame.data !== null) {
            try {
              frame.json = JSON.parse(frame.data);
            } catch {
              frame.json = null;
            }
          }
          frames.push(frame);
        }
        notify();
      }
    } catch (err) {
      if (!controller.signal.aborted) throw err;
    }
  })();
  const waitFor = (predicate, { fromIndex = 0, timeout = 2500, label = 'frame' } = {}) => {
    const hit = frames.find((f) => f.index >= fromIndex && predicate(f));
    if (hit) return Promise.resolve(hit);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const seen = frames.map((f) => f.event ?? f.comment ?? 'raw').join(',');
        reject(new Error(`timeout waiting for ${label}; seen: ${seen}`));
      }, timeout);
      waiters.push({ predicate, fromIndex, resolve, timer });
    });
  };
  return {
    frames,
    waitFor,
    close: async () => {
      controller.abort();
      try {
        await pump;
      } catch {}
    },
  };
}

// ---- Immediate SSE push: done / failed / stuck ------------------------------

test('SSE: done, failed and stuck progress events arrive immediately followed by a fresh snapshot', async () => {
  const dir = await makeQueueDir();
  const srv = await spawnCollector(dir, {
    AGENT_DECK_EVENT_WATCH_MS: '50',
    AGENT_DECK_SSE_HEARTBEAT_MS: '60000',
  });
  let stream;
  try {
    stream = await openStream(srv.port);
    await stream.waitFor((f) => f.event === 'snapshot', { label: 'initial snapshot' });

    const cases = [
      {
        type: 'card_done',
        extra: { lane: 'main', cardId: 'card-done', state: 'done' },
      },
      {
        type: 'card_failed',
        extra: {
          lane: 'side',
          cardId: 'card-failed',
          state: 'failed',
          reason: 'timeout token=supersecret123',
          classification: 'transient',
          resolution: 'retrying',
        },
      },
      {
        type: 'card_stuck',
        extra: {
          lane: 'main',
          cardId: 'card-stuck',
          state: 'waiting',
          reason: 'waiting on approval',
          waitedMs: 900000,
          blockedBy: { lane: 'main', cardId: 'card-blocker' },
        },
      },
    ];

    for (let i = 0; i < cases.length; i += 1) {
      const seq = i + 1;
      const spec = cases[i];
      const event = makeEvent(seq, spec.type, spec.extra);
      const startedAt = Date.now();
      appendEventLine(dir, event);
      const progress = await stream.waitFor(
        (f) => f.event === 'progress' && f.id === `evt_${seq}`,
        { label: `progress evt_${seq} (${spec.type})` },
      );
      const elapsed = Date.now() - startedAt;
      assert.ok(elapsed < 1500, `${spec.type} push took ${elapsed}ms (must be watch-bound, not poll-bound)`);
      assert.equal(progress.data, JSON.stringify({ event: progress.json.event }));
      assert.equal(progress.json.event.type, spec.type);
      assert.equal(progress.json.event.id, event.id);
      assert.equal(progress.json.event.lane, event.lane);
      assert.equal(progress.json.event.cardId, event.cardId);
      assert.equal(progress.json.event.id, `evt_${seq}`);
      assert.equal(progress.json.event.seq, seq);
      if (spec.extra.classification) assert.equal(progress.json.event.classification, 'transient');
      if (spec.extra.waitedMs) assert.equal(progress.json.event.waitedMs, 900000);
      if (spec.extra.blockedBy) assert.deepEqual(progress.json.event.blockedBy, spec.extra.blockedBy);
      if (spec.type === 'card_failed') {
        assert.ok(!progress.data.includes('supersecret123'), 'secrets must never reach SSE');
        assert.match(progress.json.event.reason, /\[redacted\]/);
      }

      const snap = await stream.waitFor(
        (f) => f.index > progress.index && f.event === 'snapshot',
        { label: `snapshot after evt_${seq}` },
      );
      assert.ok(snap.json.progressEvents.some((e) => e.id === `evt_${seq}`), 'snapshot must include the new event');
      assert.equal(snap.json.progressEvents[snap.json.progressEvents.length - 1].type, spec.type);
    }

    // Let any stray watcher/poll ticks settle: no duplicate snapshots/progress.
    await sleep(250);
    const progressFrames = stream.frames.filter((f) => f.event === 'progress');
    const snapshotFrames = stream.frames.filter((f) => f.event === 'snapshot');
    assert.deepEqual(progressFrames.map((f) => f.id), ['evt_1', 'evt_2', 'evt_3']);
    assert.equal(snapshotFrames.length, 4, `expected initial + 3 event snapshots, got ${snapshotFrames.length}`);
    assert.ok(!stream.frames.some((f) => (f.data ?? '').includes('supersecret123')));
  } finally {
    if (stream) await stream.close();
    await srv.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

// ---- SSE heartbeat ----------------------------------------------------------

test('SSE: sends heartbeat comments every AGENT_DECK_SSE_HEARTBEAT_MS without duplicate snapshots', async () => {
  const dir = await makeQueueDir();
  const srv = await spawnCollector(dir, {
    AGENT_DECK_SSE_HEARTBEAT_MS: '60',
    AGENT_DECK_EVENT_WATCH_MS: '60',
  });
  let stream;
  try {
    stream = await openStream(srv.port);
    await stream.waitFor((f) => f.event === 'snapshot', { label: 'initial snapshot' });
    const first = await stream.waitFor((f) => (f.comment ?? '').startsWith('heartbeat '), { label: 'heartbeat 1' });
    assert.match(first.comment, /^heartbeat \d{4}-\d{2}-\d{2}T/);
    await stream.waitFor(
      (f) => f.index > first.index && (f.comment ?? '').startsWith('heartbeat '),
      { label: 'heartbeat 2' },
    );
    await sleep(150);
    const snapshots = stream.frames.filter((f) => f.event === 'snapshot');
    assert.equal(snapshots.length, 1, 'heartbeats must not trigger snapshots');
    assert.ok(stream.frames.filter((f) => (f.comment ?? '').startsWith('heartbeat ')).length >= 2);
  } finally {
    if (stream) await stream.close();
    await srv.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

// ---- Reconnect without duplicates ------------------------------------------

test('SSE reconnect: ?since replays only newer events with ids; Last-Event-ID reconnect resends nothing', async () => {
  const dir = await makeQueueDir();
  writeEventsFile(dir, [
    makeEvent(1, 'card_started', { cardId: 'c1' }),
    makeEvent(2, 'card_done', { cardId: 'c1', state: 'done' }),
    makeEvent(3, 'card_failed', { cardId: 'c2', classification: 'error' }),
  ]);
  const srv = await spawnCollector(dir, {
    AGENT_DECK_EVENT_WATCH_MS: '50',
    AGENT_DECK_SSE_HEARTBEAT_MS: '60000',
  });
  let stream1;
  let stream2;
  let stream3;
  try {
    // First connect with ?since=1: snapshot then replay evt_2, evt_3 only.
    stream1 = await openStream(srv.port, { since: 1 });
    await stream1.waitFor((f) => f.event === 'snapshot', { label: 'initial snapshot' });
    const replay2 = await stream1.waitFor((f) => f.event === 'progress' && f.id === 'evt_2', { label: 'replay evt_2' });
    const replay3 = await stream1.waitFor((f) => f.event === 'progress' && f.id === 'evt_3', { label: 'replay evt_3' });
    assert.ok(replay3.index > replay2.index);
    assert.equal(replay2.json.event.type, 'card_done');
    assert.equal(replay3.json.event.type, 'card_failed');
    await sleep(150);
    const firstIds = stream1.frames.filter((f) => f.event === 'progress').map((f) => f.id);
    assert.deepEqual(firstIds, ['evt_2', 'evt_3']);
    await stream1.close();

    // Reconnect with Last-Event-ID header: nothing replayed.
    stream2 = await openStream(srv.port, { headers: { 'Last-Event-ID': 'evt_3' } });
    await stream2.waitFor((f) => f.event === 'snapshot', { label: 'snapshot after Last-Event-ID' });
    await sleep(200);
    assert.deepEqual(stream2.frames.filter((f) => f.event === 'progress').map((f) => f.id), []);
    await stream2.close();

    // Reconnect with ?since=3: nothing replayed, then a new event arrives live once.
    stream3 = await openStream(srv.port, { since: 3 });
    await stream3.waitFor((f) => f.event === 'snapshot', { label: 'snapshot after since=3' });
    await sleep(150);
    assert.deepEqual(stream3.frames.filter((f) => f.event === 'progress').map((f) => f.id), []);
    appendEventLine(dir, makeEvent(4, 'card_stuck', { cardId: 'c3', waitedMs: 600000 }));
    const live = await stream3.waitFor((f) => f.event === 'progress' && f.id === 'evt_4', { label: 'live evt_4' });
    const snap = await stream3.waitFor((f) => f.index > live.index && f.event === 'snapshot', { label: 'snapshot after evt_4' });
    assert.ok(snap.json.progressEvents.some((e) => e.id === 'evt_4'));
    await sleep(200);
    const liveIds = stream3.frames.filter((f) => f.event === 'progress').map((f) => f.id);
    assert.deepEqual(liveIds, ['evt_4']);
    assert.equal(new Set(liveIds).size, liveIds.length, 'no duplicate event ids');
  } finally {
    if (stream1) await stream1.close();
    if (stream2) await stream2.close();
    if (stream3) await stream3.close();
    await srv.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

// ---- /api/events + auth -----------------------------------------------------

test('GET /api/events: same auth as /api/*, since filter, latestSeq, newest without since, redaction', async () => {
  const dir = await makeQueueDir();
  writeFileSync(
    join(dir, 'progress-events.jsonl'),
    [
      JSON.stringify(makeEvent(1, 'card_started', { cardId: 'c1' })),
      '{malformed line',
      JSON.stringify(makeEvent(2, 'card_failed', { reason: 'password=hunter2 sk-abcdefghijklmnopqrstuvwxyz', classification: 'error' })),
      JSON.stringify(makeEvent(3, 'card_done', { state: 'done' })),
    ].join('\n') + '\n',
  );
  const srv = await spawnCollector(dir, { AGENT_DECK_TOKEN: 'test-secret-token' });
  try {
    const base = `http://127.0.0.1:${srv.port}`;
    assert.equal((await fetch(`${base}/health`)).status, 200);
    assert.equal((await fetch(`${base}/api/events`)).status, 401);
    assert.equal((await fetch(`${base}/api/stream`)).status, 401);
    assert.equal((await fetch(`${base}/api/snapshot`)).status, 401);

    const auth = { authorization: 'Bearer test-secret-token' };
    const allRes = await fetch(`${base}/api/events`, { headers: auth });
    assert.equal(allRes.status, 200);
    const all = await allRes.json();
    assert.deepEqual(all.events.map((e) => e.seq), [1, 2, 3]);
    assert.equal(all.latestSeq, 3);
    assert.ok(!JSON.stringify(all).includes('hunter2'));
    assert.ok(!JSON.stringify(all).includes('sk-abcdefghijklmnopqrstuvwxyz'));
    assert.match(all.events[1].reason, /\[redacted\]/);

    const sinceRes = await fetch(`${base}/api/events?since=1`, { headers: auth });
    const since = await sinceRes.json();
    assert.deepEqual(since.events.map((e) => e.seq), [2, 3]);
    assert.equal(since.latestSeq, 3);

    const noneRes = await fetch(`${base}/api/events?since=99`, { headers: auth });
    const none = await noneRes.json();
    assert.deepEqual(none.events, []);
    assert.equal(none.latestSeq, 3);

    const snap = await (await fetch(`${base}/api/snapshot`, { headers: auth })).json();
    assert.equal(snap.progressEvents.length, 3);
    assert.equal(snap.bridgeHeartbeat, null);
    assert.ok(!JSON.stringify(snap).includes('test-secret-token'));
    assert.ok(!JSON.stringify(snap).includes('hunter2'));
  } finally {
    await srv.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
