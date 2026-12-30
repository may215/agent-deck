import test from 'node:test';
import assert from 'node:assert/strict';
import {getSnapshot} from '../src/data/getSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';

const realCollectorSnapshot = {
  contractVersion: '1.0.0',
  collectorVersion: '1.1.0',
  sampledAt: '2026-12-30T15:10:00.000Z',
  stale: false,
  host: {queueDir: '/q', stopPresent: false, opencodeVersion: '2.4.4', status: null, reportCount: 129},
  queue: {
    counts: {waiting: 0, running: 1, parked: 0, doneToday: 0, totalToday: 1},
    cards: [
      {
        id: 'card-1',
        title: 'Install Agent Deck',
        status: 'running',
        project: 'project-a',
        model: 'alibaba-token-plan/deepseek-v4.1-flash-1214',
        budget: {maxMinutes: 90, maxTokens: 500000},
      },
    ],
  },
  sessions: [
    {
      id: 'ses_live',
      title: 'Running card',
      project: 'project-a',
      agent: 'build',
      model: 'alibaba-token-plan/deepseek-v4.1-flash-1214',
      status: 'busy',
      startedAt: '2026-12-30T15:00:00.000Z',
      tokens: {input: 10, output: 5, reasoning: 2, cacheRead: 100, cacheWrite: 0},
      tokensTotal: 17,
      costUsd: 0.25,
    },
  ],
  alerts: [],
  totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0, costPerCompletedCardUsd: null},
};

test('collector live snapshot maps real queue, sessions, budget and opencode version onto UI snapshot', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), realCollectorSnapshot);
  assert.equal(snap.queueCounts.running, 1);
  assert.equal(snap.cards.length, 1);
  assert.equal(snap.cards[0].status, 'running');
  assert.equal(snap.cards[0].model, 'alibaba-token-plan/deepseek-v4.1-flash-1214');
  assert.deepEqual(snap.cards[0].budget, {maxMinutes: 90, maxTokens: 500000});
  assert.equal(snap.sessions.length, 1);
  assert.equal(snap.sessions[0].status, 'busy');
  assert.equal(snap.sessions[0].tokens?.cacheRead, 100);
  assert.equal(snap.health.opencodeVersion, '2.4.4');
  assert.equal(snap.health.stopPresent, false);
  // Live snapshots never inherit fictional mock inbox items, hosts or quotas.
  assert.deepEqual(snap.needsMeInbox, []);
  assert.equal(snap.hosts?.length ?? 0, 0);
  assert.equal(snap.quotas, undefined);
  assert.equal(JSON.stringify(snap).includes('CI Runner 02'), false);
});

test('getSnapshot collector mode maps real collector contract via same-origin API', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify(realCollectorSnapshot), {
    status: 200,
    headers: {'content-type': 'application/json'},
  })) as typeof fetch;
  try {
    const snap = await getSnapshot({sourceMode: 'collector', collectorUrl: 'http://127.0.0.1:4321'});
    assert.equal(snap.queueCounts.totalToday, 1);
    assert.equal(snap.queueCounts.running, 1);
    assert.equal(snap.cards[0].id, 'card-1');
    assert.equal(snap.sessions[0].id, 'ses_live');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('getSnapshot collector mode fails honestly instead of falling back to a mock snapshot', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => { throw new Error('ECONNREFUSED'); }) as typeof fetch;
  try {
    await assert.rejects(
      () => getSnapshot({sourceMode: 'collector', collectorUrl: 'http://127.0.0.1:4321'}),
      /ECONNREFUSED/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
