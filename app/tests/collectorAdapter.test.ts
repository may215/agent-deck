import test from 'node:test';
import assert from 'node:assert/strict';
import {applyCollectorSnapshot, isCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';

const collector = {
  contractVersion: '1.0.0',
  sampledAt: '2026-12-30T09:30:00.000Z',
  stale: false,
  host: {stopPresent: true, status: null},
  queue: {
    counts: {waiting: 1, running: 0, parked: 0, doneToday: 1, totalToday: 2},
    cards: [
      {id: 'a', title: 'Waiting', status: 'waiting', tokens: 0, costUsd: 0},
      {id: 'b', title: 'Done live', status: 'done', verified: true, tokens: 1000, costUsd: 0.5},
    ],
  },
  alerts: [{id: 'stop-present', severity: 'warning', kind: 'stop', message: 'STOP present'}],
  totals: {tokensToday: 1000, costTodayUsd: 0.5, completedToday: 1},
};

test('collector snapshot is detected and mapped live over base', () => {
  assert.equal(isCollectorSnapshot(collector), true);
  assert.equal(isCollectorSnapshot({nope: true}), false);
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collector);
  assert.equal(snap.queueCounts.totalToday, 2);
  assert.equal(snap.cards[1].verification?.status, 'verified');
  assert.equal(snap.totals.today.tokens, 1000);
  assert.equal(snap.health.stopPresent, true);
  assert.equal(snap.alerts[0].detail, 'STOP present');
});
