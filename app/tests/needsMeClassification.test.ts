import assert from 'node:assert/strict';
import test from 'node:test';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {isCardNeedsMe} from '../src/lib/failures.ts';
import {
  collectInboxItems,
  createEmptyInboxLocalState,
} from '../src/lib/needsMeInbox.ts';

const SAMPLED_AT = '2026-12-30T18:00:00.000Z';

function makeCollector(extra: Record<string, unknown> = {}) {
  return {
    contractVersion: '1.0.0',
    sampledAt: SAMPLED_AT,
    stale: false,
    host: {stopPresent: false, opencodeVersion: '2.6.7', lanes: null},
    queue: {
      counts: {waiting: 1, running: 1, parked: 0, doneToday: 1, totalToday: 3},
      cards: [
        {id: 'wait-1', title: 'Normal waiting card', status: 'waiting', lane: 'main'},
        {id: 'run-1', title: 'Normal running card', status: 'running', lane: 'main', elapsedMinutes: 5},
        // Default done card: no verified/verification source at all.
        {id: 'done-1', title: 'Normal done card', status: 'done', lane: 'main'},
      ],
    },
    alerts: [],
    failures: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 1},
    ...extra,
  };
}

function liveSnap(extra: Record<string, unknown> = {}) {
  return applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), makeCollector(extra));
}

test('regression: normal waiting and running cards without a flag do not need me', () => {
  const snap = liveSnap();
  const wait = snap.cards.find((c) => c.id === 'wait-1')!;
  const run = snap.cards.find((c) => c.id === 'run-1')!;
  const done = snap.cards.find((c) => c.id === 'done-1')!;

  assert.equal(isCardNeedsMe(wait, null, snap.health.capturedAt), false);
  assert.equal(isCardNeedsMe(run, null, snap.health.capturedAt), false);
  // Default done card has no verification source: not fabricated as unverified.
  assert.equal(done.verification, null);
  assert.equal(isCardNeedsMe(done, null, snap.health.capturedAt), false);

  const items = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  assert.equal(items.length, 0, 'no demo/default needs-me items for normal cards');
});

test('needs-me flags only real reasons: permission, parked decision, current failure', () => {
  const snap = liveSnap({
    queue: {
      counts: {waiting: 1, running: 1, parked: 1, doneToday: 1, totalToday: 4},
      cards: [
        {id: 'wait-1', title: 'Normal waiting card', status: 'waiting', lane: 'main'},
        {id: 'run-1', title: 'Normal running card', status: 'running', lane: 'main', elapsedMinutes: 5},
        {id: 'done-1', title: 'Normal done card', status: 'done', lane: 'main'},
        {id: 'park-1', title: 'Parked decision', status: 'parked', lane: 'main', decisionPrompt: 'Choose A or B'},
      ],
    },
    failures: [
      {
        id: 'f-current',
        cardId: 'wait-1',
        title: 'Current failure',
        lane: 'main',
        kind: 'failed',
        reason: 'timeout',
        source: 'outbox',
        occurredAt: '2026-12-30T17:00:00.000Z',
      },
      {
        id: 'f-old',
        cardId: 'run-1',
        title: 'Old failure',
        lane: 'main',
        kind: 'failed',
        reason: 'timeout',
        source: 'report',
        occurredAt: '2026-12-29T23:59:00.000Z',
      },
    ],
  });

  const wait = snap.cards.find((c) => c.id === 'wait-1')!;
  const run = snap.cards.find((c) => c.id === 'run-1')!;
  const park = snap.cards.find((c) => c.id === 'park-1')!;
  const currentFailure = snap.failures!.find((f) => f.id === 'f-current')!;
  const oldFailure = snap.failures!.find((f) => f.id === 'f-old')!;

  assert.equal(isCardNeedsMe(wait, currentFailure, snap.health.capturedAt), true);
  assert.equal(isCardNeedsMe(run, oldFailure, snap.health.capturedAt), false);
  assert.equal(isCardNeedsMe(park, null, snap.health.capturedAt), true);
  assert.equal(
    isCardNeedsMe({...wait, permissionPending: {id: 'perm-1', tool: 'bash', summaryEn: 'Allow', summaryHe: 'אשר'}}, null, snap.health.capturedAt),
    true
  );

  const items = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  const failureItems = items.filter((i) => i.category === 'failure');
  assert.deepEqual(failureItems.map((i) => i.id), ['inbox-failure-f-current']);
  assert.equal(items.some((i) => i.category === 'mismatch'), false);
});

test('adapter maps done verification only from explicit source, never default unverified', () => {
  const snap = liveSnap({
    queue: {
      counts: {waiting: 0, running: 0, parked: 0, doneToday: 4, totalToday: 4},
      cards: [
        {id: 'done-default', title: 'No source', status: 'done', lane: 'main'},
        {id: 'done-true', title: 'Explicit true', status: 'done', lane: 'main', verified: true},
        {id: 'done-false', title: 'Explicit false', status: 'done', lane: 'main', verified: false},
        {
          id: 'done-nested',
          title: 'Explicit nested',
          status: 'done',
          lane: 'main',
          verification: {status: 'verified', claimed: 'done', evidence: 'tests 12/12'},
        },
      ],
    },
  });
  const byId = Object.fromEntries(snap.cards.map((c) => [c.id, c]));
  assert.equal(byId['done-default'].verification, null);
  assert.equal(byId['done-true'].verification?.status, 'verified');
  assert.equal(byId['done-false'].verification?.status, 'unverified');
  assert.equal(byId['done-nested'].verification?.status, 'verified');
  assert.equal(byId['done-nested'].verification?.evidence, 'tests 12/12');

  // Explicit nested verified does not create mismatch inbox item; default does not either.
  const items = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  const mismatchIds = items.filter((i) => i.category === 'mismatch').map((i) => i.id);
  assert.deepEqual(mismatchIds, ['inbox-mismatch-done-false']);
});
