import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectSnapshot,
  deriveCounts,
  deriveTotals,
  redact,
  applyOutboxStatuses,
  normalizeLanes,
  DEFAULT_LANES,
  laneOrNull,
} from '../src/collector.js';

const queueDir = new URL('./fixtures/queue', import.meta.url).pathname;
const now = new Date('2026-12-30T09:00:00.000Z');

test('counts reconcile with cards', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  assert.deepEqual(snap.queue.counts, { waiting: 1, running: 1, parked: 1, doneToday: 2, totalToday: 5 });
  assert.equal(deriveCounts(snap.queue.cards).totalToday, snap.queue.cards.length);
});

test('alerts: STOP, needs-decision, unverified, silent', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  const kinds = snap.alerts.map((a) => a.kind).sort();
  assert.deepEqual(kinds, ['needs-decision', 'silent-card', 'stop', 'unverified-done']);
});

test('default done card without explicit verification is not flagged unverified-done', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-default-done-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({
      cards: [
        { id: 'default-done', title: 'Done default', status: 'done' },
        { id: 'explicit-done', title: 'Done explicit false', status: 'done', verified: false },
      ],
    }));
    const snap = await collectSnapshot({ queueDir: dir, now, statusFile: null });
    assert.ok(!snap.alerts.some((a) => a.kind === 'unverified-done' && a.cardId === 'default-done'));
    assert.ok(snap.alerts.some((a) => a.kind === 'unverified-done' && a.cardId === 'explicit-done'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('totals reconcile and cost per completed card divides by completed', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  assert.equal(snap.totals.tokensToday, 371000);
  assert.equal(snap.totals.costTodayUsd, 2.19);
  assert.equal(snap.totals.costPerCompletedCardUsd, 1.1);
  assert.equal(deriveTotals(snap.queue.cards).tokensToday, snap.totals.tokensToday);
});

test('secrets are redacted from card text', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  assert.ok(!JSON.stringify(snap).includes('supersecretvalue'));
  assert.equal(redact('token: abc123'), '[redacted]');
});

test('empty queue alerts queue-empty and totals are zero-safe', async () => {
  const snap = await collectSnapshot({ queueDir: '/nonexistent-agent-deck', now });
  assert.equal(snap.queue.counts.totalToday, 0);
  assert.equal(snap.totals.costPerCompletedCardUsd, null);
  assert.ok(snap.alerts.some((a) => a.kind === 'queue-empty'));
});

test('real two-lane queue without card status derives running from queue-outbox.json read-only', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-outbox-'));
  try {
    const queueJson = JSON.stringify({
      queue_id: 'q1',
      cards: [
        { id: 'card-1', title: 'Install Agent Deck', agent: 'build', model: { providerID: 'alibaba-token-plan', id: 'deepseek' }, directory: '/tmp/project-a', token_budget: 500000, timeout_minutes: 90 },
        { id: 'card-2', title: 'Next card', directory: '/tmp/other' },
      ],
    });
    const outboxJson = JSON.stringify({ queue_id: 'q1', state: 'running', results: [], updated_at: '2026-12-30T15:02:08.268Z' });
    await writeFile(join(dir, 'queue.json'), queueJson);
    await writeFile(join(dir, 'queue-outbox.json'), outboxJson);
    const snap = await collectSnapshot({ queueDir: dir, now, statusFile: null });
    assert.deepEqual(snap.queue.counts, { waiting: 1, running: 1, parked: 0, doneToday: 0, totalToday: 2 });
    assert.equal(snap.queue.cards[0].status, 'running');
    assert.equal(snap.queue.cards[0].model, 'alibaba-token-plan/deepseek');
    assert.equal(snap.queue.cards[0].project, 'project-a');
    assert.deepEqual(snap.queue.cards[0].budget, { maxMinutes: 90, maxTokens: 500000 });
    assert.ok(!snap.alerts.some((a) => a.kind === 'queue-empty'));
    // Read-only guarantee: queue and outbox files are byte-identical after collecting.
    assert.equal(await readFile(join(dir, 'queue.json'), 'utf8'), queueJson);
    assert.equal(await readFile(join(dir, 'queue-outbox.json'), 'utf8'), outboxJson);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('outbox results mark done cards and remaining pending cards wait when state is not running', () => {
  const cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const done = applyOutboxStatuses(cards, { state: 'completed', results: [{ id: 'a' }, { card_id: 'b' }] });
  assert.deepEqual(done.map((c) => c.status), ['done', 'done', 'waiting']);
  const positional = applyOutboxStatuses(cards, { state: 'idle', results: ['x'] });
  assert.deepEqual(positional.map((c) => c.status), ['done', 'waiting', 'waiting']);
});

test('status.json sessions object {data,cursor} is unwrapped and normalized with busy flag', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-status-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [] }));
    const statusFile = join(dir, 'status.json');
    await writeFile(statusFile, JSON.stringify({
      info: { version: '2.4.4' },
      active: { data: { ses_live: { type: 'running' } } },
      sessions: {
        data: [
          { id: 'ses_live', title: 'Running card', agent: 'build', model: { providerID: 'p', id: 'm', variant: 'default' }, cost: 0.25, tokens: { input: 10, output: 5, reasoning: 2, cache: { read: 100, write: 0 } }, time: { created: 1798642928327, updated: 1798642990338 }, location: { directory: '/tmp/proj' } },
          { id: 'ses_idle', title: 'Idle card', tokens: {}, time: {} },
        ],
        cursor: null,
      },
    }));
    const snap = await collectSnapshot({ queueDir: dir, statusFile, now });
    assert.equal(snap.sessions.length, 2);
    assert.equal(snap.sessions[0].status, 'busy');
    assert.equal(snap.sessions[1].status, 'idle');
    assert.equal(snap.sessions[0].model, 'p/m');
    assert.equal(snap.sessions[0].tokens.cacheRead, 100);
    assert.equal(snap.sessions[0].tokensTotal, 17);
    assert.equal(snap.sessions[0].costUsd, 0.25);
    assert.equal(snap.sessions[0].project, 'proj');
    assert.equal(snap.sessions[0].startedAt, new Date(1798642928327).toISOString());
    assert.equal(snap.host.opencodeVersion, '2.4.4');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('two lanes: main queue.json + side queue-side.json reconcile counts and side card is visible', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-lanes-'));
  try {
    const mainQueue = JSON.stringify({
      queue_id: 'queue-main',
      cards: [
        { id: 'main-1', title: 'Main card one' },
        { id: 'main-2', title: 'Main card two' },
      ],
    });
    const sideQueue = JSON.stringify({
      queue_id: 'queue-side',
      cards: [{ id: 'side-1', title: 'Side lane card', directory: '/tmp/project-b' }],
    });
    const mainOutbox = JSON.stringify({ lane: 'main', queue_id: 'queue-main', state: 'running', results: [], updated_at: '2026-12-30T16:31:00.000Z' });
    const sideOutbox = JSON.stringify({ lane: 'side', queue_id: 'queue-side', state: 'running', results: [], updated_at: '2026-12-30T16:31:05.000Z' });
    const stateSide = JSON.stringify({ lane: 'side', processed: ['a', 'b', 'c'], rejected: [] });
    await writeFile(join(dir, 'queue.json'), mainQueue);
    await writeFile(join(dir, 'queue-side.json'), sideQueue);
    await writeFile(join(dir, 'queue-outbox-main.json'), mainOutbox);
    await writeFile(join(dir, 'queue-outbox-side.json'), sideOutbox);
    await writeFile(join(dir, 'state-side.json'), stateSide);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.queue.cards.length, 3);
    const sideCard = snap.queue.cards.find((c) => c.id === 'side-1');
    assert.ok(sideCard, 'side card must be present in snapshot');
    assert.equal(sideCard.lane, 'side');
    assert.equal(sideCard.status, 'running');
    assert.equal(sideCard.project, 'project-b');
    assert.deepEqual(snap.queue.counts, { waiting: 1, running: 2, parked: 0, doneToday: 0, totalToday: 3 });
    assert.equal(snap.queue.counts.waiting + snap.queue.counts.running + snap.queue.counts.parked + snap.queue.counts.doneToday, snap.queue.counts.totalToday);
    const laneSum = snap.host.lanes.main.counts.totalToday + snap.host.lanes.side.counts.totalToday;
    assert.equal(laneSum, snap.queue.counts.totalToday);
    assert.equal(snap.host.lanes.side.queueId, 'queue-side');
    assert.equal(snap.host.lanes.side.state.processed, 3);
    assert.equal(snap.host.lanes.side.outbox.state, 'running');
    // Read-only guarantee across both lanes' files.
    assert.equal(await readFile(join(dir, 'queue.json'), 'utf8'), mainQueue);
    assert.equal(await readFile(join(dir, 'queue-side.json'), 'utf8'), sideQueue);
    assert.equal(await readFile(join(dir, 'queue-outbox-side.json'), 'utf8'), sideOutbox);
    assert.equal(await readFile(join(dir, 'state-side.json'), 'utf8'), stateSide);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('lane STOP and global STOP are reported separately in alerts and host state', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-stop-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [{ id: 'm1', title: 'Main', status: 'waiting' }] }));
    await writeFile(join(dir, 'queue-side.json'), JSON.stringify({ cards: [{ id: 's1', title: 'Side', status: 'waiting' }] }));
    await writeFile(join(dir, 'STOP-side'), '');
    let snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.host.stopPresent, true);
    assert.equal(snap.host.stop.global, false);
    assert.equal(snap.host.stop.lanes.side.present, true);
    assert.equal(snap.host.stop.lanes.side.source, 'STOP-side');
    assert.equal(snap.host.stop.lanes.main.present, false);
    let stopAlerts = snap.alerts.filter((a) => a.kind === 'stop');
    assert.equal(stopAlerts.length, 1);
    assert.equal(stopAlerts[0].id, 'stop-present-side');
    assert.equal(stopAlerts[0].lane, 'side');
    await writeFile(join(dir, 'STOP'), '');
    snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.host.stop.global, true);
    stopAlerts = snap.alerts.filter((a) => a.kind === 'stop');
    assert.equal(stopAlerts.length, 2);
    assert.ok(stopAlerts.some((a) => a.id === 'stop-present' && a.lane === null));
    assert.ok(stopAlerts.some((a) => a.id === 'stop-present-side' && a.lane === 'side'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('per-lane and global report counts are reported', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-reports-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [] }));
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeFile(join(dir, 'reports', 'main-a.json'), '{}');
    await writeFile(join(dir, 'reports', 'side-b.json'), '{}');
    await writeFile(join(dir, 'reports', 'side-c.md'), '');
    await writeFile(join(dir, 'reports', 'legacy-d.json'), '{}');
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.host.reportCount, 4);
    assert.deepEqual(snap.host.reports, { total: 4, main: 1, side: 2, unlabeled: 1 });
    assert.equal(snap.host.lanes.main.reports, 1);
    assert.equal(snap.host.lanes.side.reports, 2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('failures from reports and outbox classify failed/budget/error with dedupe, lane and reason', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-failures-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [] }));
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeFile(join(dir, 'reports', 'main-card-1.json'), JSON.stringify({
      id: 'card-1', title: 'Budget card', lane: 'main', state: 'token-budget-exceeded',
      updated_at: '2026-12-30T10:00:00.000Z',
    }));
    await writeFile(join(dir, 'reports', 'card-1.json'), JSON.stringify({
      id: 'card-1', title: 'Budget card duplicate', state: 'token-budget-exceeded',
      updated_at: '2026-12-30T10:00:00.000Z',
    }));
    await writeFile(join(dir, 'reports', 'side-card-2.json'), JSON.stringify({
      id: 'card-2', title: 'Timeout card', lane: 'side', state: 'timeout',
      updated_at: '2026-12-30T11:00:00.000Z',
    }));
    await writeFile(join(dir, 'reports', 'card-3.json'), JSON.stringify({
      id: 'card-3', title: 'Error card', state: 'error', updated_at: '2026-12-30T12:00:00.000Z',
    }));
    await writeFile(join(dir, 'reports', 'card-4.json'), JSON.stringify({
      id: 'card-4', title: 'Failed card', state: 'failed', updated_at: '2026-12-30T09:00:00.000Z',
    }));
    await writeFile(join(dir, 'reports', 'card-ok.json'), JSON.stringify({
      id: 'card-ok', title: 'Done card', state: 'done', outcome: 'succeeded',
      updated_at: '2026-12-30T13:00:00.000Z',
    }));
    await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
      id: 'card-5', title: 'Outbox failed', lane: 'main', state: 'failed', updated_at: '2026-12-30T14:00:00.000Z',
    }));
    await writeFile(join(dir, 'queue-outbox-side.json'), JSON.stringify({
      lane: 'side', state: 'running', results: [{ id: 'card-6', title: 'Outbox error', outcome: 'error' }],
    }));
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 6);
    const byId = Object.fromEntries(snap.failures.map((f) => [f.id, f]));
    assert.equal(byId['card-1'].kind, 'budget');
    assert.equal(byId['card-1'].reason, 'token-budget-exceeded');
    assert.equal(byId['card-1'].lane, 'main');
    assert.equal(byId['card-1'].source, 'report');
    assert.equal(byId['card-2'].kind, 'failed');
    assert.equal(byId['card-2'].reason, 'timeout');
    assert.equal(byId['card-2'].lane, 'side');
    assert.equal(byId['card-3'].kind, 'error');
    assert.equal(byId['card-4'].kind, 'failed');
    assert.equal(byId['card-5'].kind, 'failed');
    assert.equal(byId['card-5'].source, 'outbox');
    assert.equal(byId['card-5'].lane, 'main');
    assert.equal(byId['card-6'].kind, 'error');
    assert.equal(byId['card-6'].lane, 'side');
    assert.equal(byId['card-ok'], undefined);
    assert.equal(snap.failures[0].id, 'card-5');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('current outbox id marks the actually running card, not the first pending card', () => {
  const cards = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  const fromCurrent = applyOutboxStatuses(
    cards,
    { state: 'running', results: [{ id: 'b' }] },
    { id: 'd', state: 'running' }
  );
  assert.deepEqual(
    fromCurrent.map((card) => ({ id: card.id, status: card.status })),
    [
      { id: 'a', status: 'waiting' },
      { id: 'b', status: 'done' },
      { id: 'c', status: 'waiting' },
      { id: 'd', status: 'running' },
    ]
  );
  const fallback = applyOutboxStatuses(
    cards,
    { state: 'running', results: [{ id: 'b' }] },
    { id: 'not-in-queue', state: 'running' }
  );
  assert.deepEqual(fallback.map((card) => card.status), ['running', 'done', 'waiting', 'waiting']);
});

test('real queue files: results are done and outbox-main current id is running with reconciled counts', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-running-id-'));
  try {
    const queueJson = JSON.stringify({
      queue_id: 'q-main',
      cards: [
        { id: 'first-pending', title: 'Should stay waiting' },
        { id: 'done-result', title: 'In results' },
        { id: 'active-current', title: 'Actually running' },
      ],
    });
    const currentOutboxJson = JSON.stringify({
      id: 'active-current', lane: 'main', state: 'running', updated_at: '2026-12-30T17:00:00.000Z',
    });
    const summaryJson = JSON.stringify({
      queue_id: 'q-main', lane: 'main', state: 'running',
      results: [{ id: 'done-result', state: 'done', outcome: 'succeeded' }],
      waiting: [], updated_at: '2026-12-30T17:00:01.000Z',
    });
    await writeFile(join(dir, 'queue.json'), queueJson);
    await writeFile(join(dir, 'outbox-main.json'), currentOutboxJson);
    await writeFile(join(dir, 'queue-outbox-main.json'), summaryJson);
    const snap = await collectSnapshot({ queueDir: dir, now, statusFile: null });
    const statuses = Object.fromEntries(snap.queue.cards.map((card) => [card.id, card.status]));
    assert.deepEqual(statuses, {
      'first-pending': 'waiting',
      'done-result': 'done',
      'active-current': 'running',
    });
    assert.deepEqual(snap.queue.counts, { waiting: 1, running: 1, parked: 0, doneToday: 1, totalToday: 3 });
    assert.equal(snap.host.lanes.main.currentOutbox.id, 'active-current');
    // Read-only guarantee.
    assert.equal(await readFile(join(dir, 'queue.json'), 'utf8'), queueJson);
    assert.equal(await readFile(join(dir, 'outbox-main.json'), 'utf8'), currentOutboxJson);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('SSE stream sends the initial snapshot, stays quiet on unchanged polls, and emits again on change', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-sse-'));
  const port = await new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const freePort = probe.address().port;
      probe.close(() => resolve(freePort));
    });
  });
  const queuePath = join(dir, 'queue.json');
  await writeFile(queuePath, JSON.stringify({ cards: [{ id: 'a', title: 'One', status: 'waiting' }] }));
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: { ...process.env, AGENT_DECK_PORT: String(port), AGENT_DECK_QUEUE_DIR: dir, AGENT_DECK_POLL_MS: '60' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  const ready = new Promise((resolve, reject) => {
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
  const controller = new AbortController();
  try {
    await ready;
    const res = await fetch(`http://127.0.0.1:${port}/api/stream`, { signal: controller.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const events = [];
    let buffer = '';
    const pump = (async () => {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          let split;
          while ((split = buffer.indexOf('\n\n')) >= 0) {
            const raw = buffer.slice(0, split);
            buffer = buffer.slice(split + 2);
            const line = raw.split('\n').find((entry) => entry.startsWith('data: '));
            if (line) events.push(JSON.parse(line.slice(6)));
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) throw err;
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert.equal(events.length, 1, `unchanged queue emitted ${events.length} snapshots instead of 1`);
    await writeFile(queuePath, JSON.stringify({ cards: [{ id: 'a', title: 'One', status: 'waiting' }, { id: 'b', title: 'Two', status: 'waiting' }] }));
    await new Promise((resolve) => setTimeout(resolve, 320));
    assert.equal(events.length, 2, `one queue change emitted ${events.length - 1} updates instead of 1`);
    assert.equal(events[1].queue.cards.length, 2);
    controller.abort();
    await pump;
  } finally {
    controller.abort();
    child.kill('SIGTERM');
    await exited;
    await rm(dir, { recursive: true, force: true });
  }
});

test('modelSwitches: cards and sessions map modelSwitches/modelHistory with redaction, missing -> null, empty -> []', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-modelswitches-'));
  try {
    const secret = 'sk-test1234567890abcdefgh'; // gitleaks:allow
    await writeFile(join(dir, 'queue.json'), JSON.stringify({
      cards: [
        {
          id: 'card-ms',
          title: 'Has switches',
          status: 'running',
          model: 'p/m1',
          modelSwitches: [
            {at: '2026-12-30T10:00:00Z', from: 'p/m0', to: 'p/m1'},
            {time: '2026-12-30T11:00:00Z', from: `token=${secret}`, to: ''},
            null,
            'garbage',
          ],
        },
        {
          id: 'card-history',
          title: 'Legacy history',
          model: 'p/m2',
          modelHistory: [{at: '2026-12-30T09:00:00Z', from: 'p/m1', to: 'p/m2'}],
        },
        {id: 'card-none', title: 'No source', model: 'p/m3'},
        {id: 'card-empty', title: 'Empty source', model: 'p/m4', modelSwitches: []},
      ],
    }));
    const statusFile = join(dir, 'status.json');
    await writeFile(statusFile, JSON.stringify({
      sessions: {
        data: [
          {
            id: 'ses_ms',
            title: 'Session with switches',
            model: {providerID: 'p', id: 'm1'},
            tokens: {},
            time: {},
            modelSwitches: [
              {at: '2026-12-30T10:00:00Z', from: 'p/m0', to: 'p/m1'},
              {from: `password=${secret}`, to: 'p/m2'},
            ],
          },
          {id: 'ses_none', title: 'No source', model: 'p/m1', tokens: {}, time: {}},
          {id: 'ses_empty', title: 'Empty source', model: 'p/m1', tokens: {}, time: {}, modelSwitches: []},
        ],
      },
    }));

    const snap = await collectSnapshot({queueDir: dir, statusFile, now});
    const byId = Object.fromEntries(snap.queue.cards.map((c) => [c.id, c]));

    assert.deepEqual(byId['card-ms'].modelSwitches, [
      {at: '2026-12-30T10:00:00Z', from: 'p/m0', to: 'p/m1'},
      {at: '2026-12-30T11:00:00Z', from: '[redacted]', to: ''},
    ]);
    assert.equal(JSON.stringify(byId['card-ms'].modelSwitches).includes(secret), false);

    assert.deepEqual(byId['card-history'].modelSwitches, [
      {at: '2026-12-30T09:00:00Z', from: 'p/m1', to: 'p/m2'},
    ]);
    assert.equal(byId['card-none'].modelSwitches, null);
    assert.deepEqual(byId['card-empty'].modelSwitches, []);

    const sessions = Object.fromEntries(snap.sessions.map((s) => [s.id, s]));
    assert.deepEqual(sessions.ses_ms.modelSwitches, [
      {at: '2026-12-30T10:00:00Z', from: 'p/m0', to: 'p/m1'},
      {at: null, from: '[redacted]', to: 'p/m2'},
    ]);
    assert.equal(JSON.stringify(sessions.ses_ms.modelSwitches).includes(secret), false);
    assert.equal(sessions.ses_none.modelSwitches, null);
    assert.deepEqual(sessions.ses_empty.modelSwitches, []);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('lane config: defaults match legacy main/side, invalid config falls back, duplicates dropped', async () => {
  assert.deepEqual(normalizeLanes(undefined), DEFAULT_LANES);
  assert.deepEqual(normalizeLanes(null).map((l) => l.name), ['main', 'side']);
  assert.deepEqual(normalizeLanes('garbage').map((l) => l.name), ['main', 'side']);
  assert.deepEqual(normalizeLanes({ lanes: 'nope' }).map((l) => l.name), ['main', 'side']);
  assert.deepEqual(normalizeLanes(['BAD NAME', '../evil', '', 42]).map((l) => l.name), ['main', 'side']);
  assert.deepEqual(normalizeLanes(['a'.repeat(32)]).map((l) => l.name), ['main', 'side']);
  assert.deepEqual(normalizeLanes(['a'.repeat(31)]).map((l) => l.name), ['a'.repeat(31)]);
  assert.deepEqual(normalizeLanes({ lanes: ['alpha'] }).map((l) => l.name), ['alpha']);

  const [mainLane, sideLane] = normalizeLanes(undefined);
  assert.deepEqual(mainLane.queueFiles, ['queue-main.json', 'queue.json']);
  assert.equal(mainLane.outbox, 'outbox-main.json');
  assert.deepEqual(mainLane.mirrorOutbox, ['outbox.json']);
  assert.equal(mainLane.queueOutbox, 'queue-outbox-main.json');
  assert.deepEqual(mainLane.mirrorQueueOutbox, ['queue-outbox.json']);
  assert.equal(mainLane.state, 'state-main.json');
  assert.equal(mainLane.legacyState, 'bridge-state.json');
  assert.equal(mainLane.stop, 'STOP-main');
  assert.deepEqual(sideLane.queueFiles, ['queue-side.json']);
  assert.equal(sideLane.stop, 'STOP-side');

  const dupes = normalizeLanes(['alpha', 'alpha', { name: 'beta', outbox: 'out-exp.json' }, { name: 'beta' }]);
  assert.deepEqual(dupes.map((l) => l.name), ['alpha', 'beta']);
  assert.equal(dupes.find((l) => l.name === 'beta').outbox, 'out-exp.json');

  const [gamma] = normalizeLanes(['gamma-1']);
  assert.deepEqual(gamma.queueFiles, ['queue-gamma-1.json']);
  assert.deepEqual(gamma.inboxFiles, ['inbox-gamma-1.json']);
  assert.equal(gamma.outbox, 'outbox-gamma-1.json');
  assert.deepEqual(gamma.mirrorOutbox, []);
  assert.equal(gamma.queueOutbox, 'queue-outbox-gamma-1.json');
  assert.deepEqual(gamma.mirrorQueueOutbox, []);
  assert.equal(gamma.state, 'state-gamma-1.json');
  assert.equal(gamma.legacyState, null);
  assert.equal(gamma.stop, 'STOP-gamma-1');

  // Invalid config passed to collectSnapshot behaves exactly like absent lanes.
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-laneconfig-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [{ id: 'm1', title: 'Main', status: 'waiting' }] }));
    await writeFile(join(dir, 'queue-side.json'), JSON.stringify({ cards: [{ id: 's1', title: 'Side', status: 'waiting' }] }));
    const snap = await collectSnapshot({ queueDir: dir, now, lanes: ['../evil', 'BAD NAME'] });
    assert.deepEqual(Object.keys(snap.host.lanes).sort(), ['main', 'side']);
    assert.deepEqual(Object.keys(snap.lanes).sort(), ['main', 'side']);
    assert.deepEqual(snap.queue.counts, { waiting: 2, running: 0, parked: 0, doneToday: 0, totalToday: 2 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unsafe lane file overrides are ignored and fall back to derived defaults', async () => {
  const [qa] = normalizeLanes([{
    name: 'qa',
    queueFiles: ['../escape.json', '/etc/passwd', 'a\\b.json', 'ok-queue.json', 'C:\\win.json', '..', 'ok-queue.json'],
    outbox: '../outbox-qa.json',
    mirrorOutbox: ['../bad.json', 'mirror-ok.json'],
    queueOutbox: '/tmp/queue-outbox-qa.json',
    mirrorQueueOutbox: ['..\\bad.json'],
    state: 'C:\\state-qa.json',
    legacyState: '../legacy.json',
    stop: '../STOP-qa',
  }]);
  assert.deepEqual(qa.queueFiles, ['ok-queue.json']);
  assert.equal(qa.outbox, 'outbox-qa.json');
  assert.deepEqual(qa.mirrorOutbox, ['mirror-ok.json']);
  assert.equal(qa.queueOutbox, 'queue-outbox-qa.json');
  assert.deepEqual(qa.mirrorQueueOutbox, []);
  assert.equal(qa.state, 'state-qa.json');
  assert.equal(qa.legacyState, null);
  assert.equal(qa.stop, 'STOP-qa');

  const [allUnsafe] = normalizeLanes([{
    name: 'ops',
    queueFiles: ['../x.json', '..'],
    outbox: '/abs/outbox.json',
    queueOutbox: '..\\q.json',
    state: '../state.json',
    stop: '/STOP',
  }]);
  assert.deepEqual(allUnsafe.queueFiles, ['queue-ops.json']);
  assert.equal(allUnsafe.outbox, 'outbox-ops.json');
  assert.equal(allUnsafe.queueOutbox, 'queue-outbox-ops.json');
  assert.equal(allUnsafe.state, 'state-ops.json');
  assert.equal(allUnsafe.stop, 'STOP-ops');

  // Safe override is actually read; the unsafe outbox/state overrides fall back.
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-safeoverride-'));
  try {
    await writeFile(join(dir, 'ok-queue.json'), JSON.stringify({ queue_id: 'q-ops', cards: [{ id: 'o1', title: 'Ops card' }] }));
    await writeFile(join(dir, 'outbox-ops.json'), JSON.stringify({ id: 'o1', lane: 'ops', state: 'running' }));
    await writeFile(join(dir, 'queue-outbox-ops.json'), JSON.stringify({ lane: 'ops', state: 'running', results: [] }));
    await writeFile(join(dir, 'state-ops.json'), JSON.stringify({ lane: 'ops', processed: ['a'], rejected: [] }));
    const snap = await collectSnapshot({
      queueDir: dir,
      now,
      lanes: [{ name: 'ops', queueFiles: ['../escape.json', 'ok-queue.json'], outbox: '../evil.json', state: '/abs/state.json' }],
    });
    assert.deepEqual(Object.keys(snap.host.lanes), ['ops']);
    assert.equal(snap.host.lanes.ops.queueId, 'q-ops');
    assert.equal(snap.host.lanes.ops.currentOutbox.id, 'o1');
    assert.equal(snap.host.lanes.ops.state.processed, 1);
    assert.equal(snap.queue.cards.length, 1);
    assert.equal(snap.queue.cards[0].lane, 'ops');
    assert.equal(snap.queue.cards[0].status, 'running');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('three configured lanes: all lanes read and counts reconcile across main, side and custom qa', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-threelanes-'));
  try {
    const mainQueue = JSON.stringify({ queue_id: 'q-main', cards: [{ id: 'm1', title: 'Main one' }, { id: 'm2', title: 'Main two' }] });
    const sideQueue = JSON.stringify({ queue_id: 'q-side', cards: [{ id: 's1', title: 'Side one', status: 'waiting' }] });
    const qaQueue = JSON.stringify({
      queue_id: 'q-qa',
      cards: [
        { id: 'qa1', title: 'QA one' },
        { id: 'qa2', title: 'QA two' },
        { id: 'qa3', title: 'QA three' },
      ],
    });
    const qaQueueOutbox = JSON.stringify({ lane: 'qa', queue_id: 'q-qa', state: 'running', results: [{ id: 'qa1', state: 'done' }], updated_at: '2026-12-30T18:00:00.000Z' });
    const qaCurrentOutbox = JSON.stringify({ id: 'qa3', lane: 'qa', state: 'running', updated_at: '2026-12-30T18:00:02.000Z' });
    const qaState = JSON.stringify({ lane: 'qa', processed: ['p1', 'p2', 'p3', 'p4'], rejected: [] });
    await writeFile(join(dir, 'queue.json'), mainQueue);
    await writeFile(join(dir, 'queue-outbox-main.json'), JSON.stringify({ lane: 'main', queue_id: 'q-main', state: 'running', results: [{ id: 'm1' }] }));
    await writeFile(join(dir, 'queue-side.json'), sideQueue);
    await writeFile(join(dir, 'queue-outbox-side.json'), JSON.stringify({ lane: 'side', queue_id: 'q-side', state: 'completed', results: [] }));
    await writeFile(join(dir, 'queue-qa.json'), qaQueue);
    await writeFile(join(dir, 'queue-outbox-qa.json'), qaQueueOutbox);
    await writeFile(join(dir, 'outbox-qa.json'), qaCurrentOutbox);
    await writeFile(join(dir, 'state-qa.json'), qaState);
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeFile(join(dir, 'reports', 'main-a.json'), '{}');
    await writeFile(join(dir, 'reports', 'side-b.json'), '{}');
    await writeFile(join(dir, 'reports', 'qa-c.json'), '{}');
    await writeFile(join(dir, 'reports', 'qa-d.md'), '');
    await writeFile(join(dir, 'reports', 'other-e.json'), '{}');

    const snap = await collectSnapshot({ queueDir: dir, now, lanes: ['main', 'side', 'qa'] });
    assert.deepEqual(Object.keys(snap.host.lanes), ['main', 'side', 'qa']);
    assert.deepEqual(Object.keys(snap.lanes), ['main', 'side', 'qa']);
    assert.deepEqual(snap.queue.counts, { waiting: 2, running: 2, parked: 0, doneToday: 2, totalToday: 6 });
    const statuses = Object.fromEntries(snap.queue.cards.map((c) => [c.id, `${c.lane}:${c.status}`]));
    assert.deepEqual(statuses, {
      m1: 'main:done',
      m2: 'main:running',
      s1: 'side:waiting',
      qa1: 'qa:done',
      qa2: 'qa:waiting',
      qa3: 'qa:running',
    });
    const laneTotals = Object.values(snap.host.lanes).reduce((sum, lane) => sum + lane.counts.totalToday, 0);
    assert.equal(laneTotals, snap.queue.counts.totalToday);
    assert.equal(snap.queue.cards.length, snap.queue.counts.totalToday);
    assert.equal(snap.host.lanes.qa.queueId, 'q-qa');
    assert.equal(snap.host.lanes.qa.outbox.state, 'running');
    assert.equal(snap.host.lanes.qa.currentOutbox.id, 'qa3');
    assert.equal(snap.host.lanes.qa.state.processed, 4);
    assert.equal(snap.host.lanes.qa.reports, 2);
    assert.equal(snap.host.lanes.main.reports, 1);
    assert.equal(snap.host.lanes.side.reports, 1);
    assert.deepEqual(snap.host.reports, { total: 5, unlabeled: 1, main: 1, side: 1, qa: 2 });
    // Read-only guarantee for the custom lane files.
    assert.equal(await readFile(join(dir, 'queue-qa.json'), 'utf8'), qaQueue);
    assert.equal(await readFile(join(dir, 'queue-outbox-qa.json'), 'utf8'), qaQueueOutbox);
    assert.equal(await readFile(join(dir, 'outbox-qa.json'), 'utf8'), qaCurrentOutbox);
    assert.equal(await readFile(join(dir, 'state-qa.json'), 'utf8'), qaState);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('per-lane STOP for a custom lane and global STOP are generalized over configured lanes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-customstop-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [{ id: 'm1', title: 'Main', status: 'waiting' }] }));
    await writeFile(join(dir, 'queue-side.json'), JSON.stringify({ cards: [{ id: 's1', title: 'Side', status: 'waiting' }] }));
    await writeFile(join(dir, 'queue-qa.json'), JSON.stringify({ cards: [{ id: 'q1', title: 'QA', status: 'waiting' }] }));
    await writeFile(join(dir, 'STOP-qa'), '');
    let snap = await collectSnapshot({ queueDir: dir, now, lanes: ['main', 'side', 'qa'] });
    assert.equal(snap.host.stopPresent, true);
    assert.equal(snap.host.stop.global, false);
    assert.deepEqual(Object.keys(snap.host.stop.lanes), ['main', 'side', 'qa']);
    assert.deepEqual(snap.host.stop.lanes.qa, { present: true, source: 'STOP-qa' });
    assert.equal(snap.host.stop.lanes.main.present, false);
    assert.equal(snap.host.stop.lanes.side.present, false);
    let stopAlerts = snap.alerts.filter((a) => a.kind === 'stop');
    assert.equal(stopAlerts.length, 1);
    assert.equal(stopAlerts[0].id, 'stop-present-qa');
    assert.equal(stopAlerts[0].lane, 'qa');

    await writeFile(join(dir, 'STOP'), '');
    snap = await collectSnapshot({ queueDir: dir, now, lanes: ['main', 'side', 'qa'] });
    assert.equal(snap.host.stop.global, true);
    stopAlerts = snap.alerts.filter((a) => a.kind === 'stop');
    assert.equal(stopAlerts.length, 2);
    assert.ok(stopAlerts.some((a) => a.id === 'stop-present' && a.lane === null));
    assert.ok(stopAlerts.some((a) => a.id === 'stop-present-qa' && a.lane === 'qa'));

    // Custom stop filename override is honored.
    await writeFile(join(dir, 'STOP-alpha-custom'), '');
    snap = await collectSnapshot({
      queueDir: dir,
      now,
      lanes: [{ name: 'alpha', stop: 'STOP-alpha-custom' }],
    });
    assert.deepEqual(Object.keys(snap.host.lanes), ['alpha']);
    assert.equal(snap.host.stop.lanes.alpha.present, true);
    assert.equal(snap.host.stop.lanes.alpha.source, 'STOP-alpha-custom');
    assert.ok(snap.alerts.some((a) => a.id === 'stop-present-alpha' && a.lane === 'alpha'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('unknown lane values become null and are never coerced to main', async () => {
  assert.equal(laneOrNull('side', ['main', 'side', 'qa']), 'side');
  assert.equal(laneOrNull('ghost', ['main', 'side']), null);
  assert.equal(laneOrNull('main', ['alpha']), null);
  assert.equal(laneOrNull('main'), 'main');

  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-unknownlane-'));
  try {
    await writeFile(join(dir, 'queue-alpha.json'), JSON.stringify({
      cards: [
        { id: 'a1', title: 'Configured lane', lane: 'alpha' },
        { id: 'a2', title: 'Main not configured', lane: 'main' },
        { id: 'a3', title: 'No lane field' },
        { id: 'a4', title: 'Ghost lane', lane: 'ghost' },
      ],
    }));
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeFile(join(dir, 'reports', 'main-z.json'), JSON.stringify({ id: 'z1', state: 'failed', updated_at: '2026-12-30T10:00:00.000Z' }));
    const snap = await collectSnapshot({ queueDir: dir, now, lanes: ['alpha'] });
    const byId = Object.fromEntries(snap.queue.cards.map((c) => [c.id, c.lane]));
    assert.deepEqual(byId, { a1: 'alpha', a2: null, a3: 'alpha', a4: null });
    assert.equal(snap.host.reportCount, 1);
    assert.equal(snap.host.reports.unlabeled, 1);
    assert.equal(snap.host.reports.alpha, 0);
    assert.equal(snap.host.reports.main, undefined);
    assert.equal(snap.failures.length, 1);
    assert.equal(snap.failures[0].id, 'z1');
    assert.equal(snap.failures[0].lane, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('default main migrates legacy bridge-state.json; custom lanes do not read it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-legacystate-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [] }));
    await writeFile(join(dir, 'bridge-state.json'), JSON.stringify({ processed: ['a', 'b'], rejected: ['c'] }));
    let snap = await collectSnapshot({ queueDir: dir, now });
    assert.deepEqual(snap.host.lanes.main.state, { processed: 2, rejected: 1 });
    assert.deepEqual(snap.host.lanes.side.state, { processed: 0, rejected: 0 });
    snap = await collectSnapshot({ queueDir: dir, now, lanes: ['alpha'] });
    assert.deepEqual(Object.keys(snap.host.lanes), ['alpha']);
    assert.deepEqual(snap.host.lanes.alpha.state, { processed: 0, rejected: 0 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

async function spawnCollector(dir, envExtra = {}) {
  const port = await new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const freePort = probe.address().port;
      probe.close(() => resolve(freePort));
    });
  });
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: {
      ...process.env,
      AGENT_DECK_PORT: String(port),
      AGENT_DECK_QUEUE_DIR: dir,
      AGENT_DECK_POLL_MS: '5000',
      AGENT_DECK_LANES: '',
      AGENT_DECK_LANES_FILE: '',
      ...envExtra,
    },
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

test('server reads AGENT_DECK_LANES_FILE lanes and falls back to main/side on invalid AGENT_DECK_LANES', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-serverlanes-'));
  try {
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [{ id: 'm1', title: 'Main', status: 'waiting' }] }));
    await writeFile(join(dir, 'queue-qa.json'), JSON.stringify({ cards: [{ id: 'q1', title: 'QA lane card', status: 'waiting' }] }));
    const lanesFile = join(dir, 'lanes.json');
    await writeFile(lanesFile, JSON.stringify(['main', 'qa']));

    const fromFile = await spawnCollector(dir, { AGENT_DECK_LANES_FILE: lanesFile });
    try {
      const res = await fetch(`http://127.0.0.1:${fromFile.port}/api/snapshot`);
      assert.equal(res.status, 200);
      const snap = await res.json();
      assert.deepEqual(Object.keys(snap.host.lanes).sort(), ['main', 'qa']);
      assert.deepEqual(Object.keys(snap.lanes).sort(), ['main', 'qa']);
      assert.equal(snap.queue.cards.length, 2);
      assert.equal(snap.queue.cards.find((c) => c.id === 'q1').lane, 'qa');
    } finally {
      await fromFile.stop();
    }

    const invalid = await spawnCollector(dir, { AGENT_DECK_LANES: '{not-json' });
    try {
      const res = await fetch(`http://127.0.0.1:${invalid.port}/api/snapshot`);
      assert.equal(res.status, 200);
      const snap = await res.json();
      assert.deepEqual(Object.keys(snap.host.lanes).sort(), ['main', 'side']);
      assert.deepEqual(Object.keys(snap.lanes).sort(), ['main', 'side']);
    } finally {
      await invalid.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
