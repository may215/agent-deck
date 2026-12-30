import assert from 'node:assert/strict';
import test from 'node:test';
import type {DeckCard} from '../src/types/snapshot.ts';
import type {CollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {
  deriveLaneCounts,
  deriveLaneIds,
  deriveSnapshotLaneCounts,
  filterQueueCards,
  getLaneDisplayLabel,
  getLaneFilterOptions,
} from '../src/lib/queueCounts.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';

// Isolation fixture: cards/sessions from different projects, lanes and hosts,
// including spoofed/unsafe lanes and missing project/host values.
const isolationCollector: CollectorSnapshot = {
  contractVersion: '1.0.0',
  sampledAt: '2026-12-30T18:00:00.000Z',
  stale: false,
  lanes: {
    main: {
      lane: 'main',
      queueId: 'q-main',
      counts: {waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1},
      reports: 2,
      stop: {present: false},
      currentOutbox: {state: 'idle'},
    },
    qa: {
      lane: 'qa',
      queueId: 'q-qa',
      counts: {waiting: 0, running: 1, parked: 0, doneToday: 0, totalToday: 1},
      reports: 5,
      stop: {present: true},
      currentOutbox: {state: 'running'},
    },
    side: {
      lane: 'side',
      queueId: 'q-side',
      counts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0},
      reports: 0,
      stop: {present: false},
      currentOutbox: {state: 'idle'},
    },
  },
  host: {stopPresent: true, opencodeVersion: '2.4.4'},
  queue: {
    counts: {waiting: 2, running: 1, parked: 0, doneToday: 1, totalToday: 4},
    cards: [
      {id: 'qa-1', title: 'QA card', status: 'running', lane: 'qa', project: 'proj-a', hostId: 'vps-1'},
      {id: 'main-1', title: 'Main card', status: 'waiting', lane: 'main', project: 'proj-b'},
      {id: 'no-lane', title: 'No lane', status: 'waiting', project: 'proj-c'},
      {id: 'bad-lane', title: 'Unsafe lane', status: 'done', lane: '../qa', project: 'proj-d', hostId: 'vps-2'},
    ],
  },
  alerts: [
    {id: 'stop-present-qa', severity: 'warning', kind: 'stop', lane: 'qa', message: 'STOP qa'},
    {id: 'unverified-no-lane', severity: 'warning', kind: 'unverified-done', cardId: 'no-lane', lane: null, message: 'x'},
  ],
  failures: [
    {id: 'f-qa', cardId: 'qa-1', title: 'QA fail', lane: 'qa', kind: 'error', reason: 'error', source: 'report', project: 'proj-a'},
    {id: 'f-main', cardId: 'main-1', title: 'Main fail', lane: 'main', kind: 'failed', reason: 'timeout', source: 'outbox', project: 'proj-b'},
  ],
  sessions: [
    {id: 'ses-a', title: 'Session A', project: 'proj-a', hostId: 'vps-1', status: 'busy'},
    {id: 'ses-b', title: 'Session B', project: 'proj-b', status: 'idle'},
  ],
  totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 1},
};

function makeCard(overrides: Partial<DeckCard> = {}): DeckCard {
  return {
    id: 'card-1',
    title: 'Card',
    status: 'waiting',
    project: 'proj',
    agent: 'builder',
    model: null,
    startedAt: null,
    elapsedMinutes: null,
    lastActivity: null,
    tokens: null,
    costUsd: null,
    budget: null,
    currentStep: null,
    stopCondition: null,
    decisionPrompt: null,
    sessionId: null,
    reportText: null,
    verification: null,
    ...overrides,
  };
}

test('isolation: adapter preserves lane/project/hostId exactly per card and session (no cross-lane default)', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), isolationCollector);
  const cards = Object.fromEntries(snap.cards.map((c) => [c.id, c]));
  assert.equal(cards['qa-1'].lane, 'qa');
  assert.equal(cards['qa-1'].project, 'proj-a');
  assert.equal(cards['qa-1'].hostId, 'vps-1');
  assert.equal(cards['main-1'].lane, 'main');
  assert.equal(cards['main-1'].project, 'proj-b');
  assert.equal(cards['main-1'].hostId, undefined);
  // Missing/unsafe lane never defaults to main/side; project never fabricated.
  assert.equal(cards['no-lane'].lane, null);
  assert.equal(cards['no-lane'].project, 'proj-c');
  assert.equal(cards['bad-lane'].lane, null);
  assert.equal(cards['bad-lane'].project, 'proj-d');
  assert.equal(cards['bad-lane'].hostId, 'vps-2');

  const sessions = Object.fromEntries(snap.sessions.map((s) => [s.id, s]));
  assert.equal(sessions['ses-a'].project, 'proj-a');
  assert.equal(sessions['ses-a'].hostId, 'vps-1');
  assert.equal(sessions['ses-b'].project, 'proj-b');
  assert.equal(sessions['ses-b'].hostId, undefined);
});

test('isolation: null/unknown/unsafe lane cards are excluded from every lane count bucket and lane filter', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), isolationCollector);
  assert.deepEqual(snap.cards.map((c) => c.lane), ['qa', 'main', null, null]);

  const counts = deriveSnapshotLaneCounts(snap);
  assert.deepEqual(Object.keys(counts).sort(), ['main', 'qa', 'side']);
  assert.equal(counts.main.totalToday, 1);
  assert.equal(counts.main.waiting, 1);
  assert.equal(counts.qa.totalToday, 1);
  assert.equal(counts.qa.running, 1);
  assert.equal(counts.side.totalToday, 0);
  // Only cards with a configured safe lane are counted; null/unsafe excluded.
  const bucketTotal = Object.values(counts).reduce((sum, c) => sum + c.totalToday, 0);
  assert.equal(bucketTotal, 2);
  assert.equal(counts['../qa' as keyof typeof counts], undefined);

  // Default main/side buckets: custom qa lane excluded too, never leaks into main.
  const defaults = deriveLaneCounts(snap.cards);
  assert.deepEqual(Object.keys(defaults).sort(), ['main', 'side']);
  assert.equal(defaults.main.totalToday, 1);
  assert.equal(defaults.side.totalToday, 0);

  // Lane filter shows only that lane's cards.
  assert.deepEqual(filterQueueCards(snap.cards, {laneFilter: 'qa'}).map((c) => c.id), ['qa-1']);
  assert.deepEqual(filterQueueCards(snap.cards, {laneFilter: 'main'}).map((c) => c.id), ['main-1']);
  assert.deepEqual(filterQueueCards(snap.cards, {laneFilter: 'side'}), []);
});

test('isolation: per-lane counts reconcile exactly with cards and lane summaries stay per-lane', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), isolationCollector);
  const laneIds = deriveLaneIds(snap);
  assert.deepEqual(laneIds, ['main', 'qa', 'side']);

  // Recomputed counts from cards match the collector lane summaries exactly.
  const derived = deriveLaneCounts(snap.cards, laneIds);
  for (const summary of snap.lanes ?? []) {
    assert.deepEqual(derived[summary.lane], summary.counts, `counts mismatch for ${summary.lane}`);
  }
  // Sum of per-lane counts equals cards carrying a configured lane.
  const reconciled = Object.values(derived).reduce((sum, c) => sum + c.totalToday, 0);
  const laneCardCount = snap.cards.filter((c) => c.lane !== null && c.lane !== undefined).length;
  assert.equal(reconciled, laneCardCount);

  // Status breakdown per lane matches the cards (no cross-lane bleed).
  const cards: DeckCard[] = [
    makeCard({id: 'qa-w', lane: 'qa', status: 'waiting', project: 'proj-a'}),
    makeCard({id: 'qa-r', lane: 'qa', status: 'running', project: 'proj-a'}),
    makeCard({id: 'main-d', lane: 'main', status: 'done', project: 'proj-b'}),
    makeCard({id: 'null-r', lane: null, status: 'running', project: 'proj-c'}),
    makeCard({id: 'bad-r', lane: 'ops!' as DeckCard['lane'], status: 'running', project: 'proj-d'}),
  ];
  const counts = deriveLaneCounts(cards, ['main', 'side', 'qa']);
  assert.deepEqual(counts.qa, {waiting: 1, running: 1, parked: 0, doneToday: 0, totalToday: 2});
  assert.deepEqual(counts.main, {waiting: 0, running: 0, parked: 0, doneToday: 1, totalToday: 1});
  assert.deepEqual(counts.side, {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0});
  assert.equal(counts.main.running, 0);
  assert.equal(counts.qa.running, 1);
  assert.deepEqual(filterQueueCards(cards, {laneFilter: 'main'}).map((c) => c.id), ['main-d']);
  assert.deepEqual(filterQueueCards(cards, {laneFilter: 'qa'}).map((c) => c.id), ['qa-w', 'qa-r']);
});

test('isolation: custom lane label, summary and filter options carry only that lane', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), isolationCollector);
  const byLane = Object.fromEntries((snap.lanes ?? []).map((l) => [l.lane, l]));
  assert.equal(byLane.qa.queueId, 'q-qa');
  assert.equal(byLane.main.queueId, 'q-main');
  assert.equal(byLane.side.queueId, 'q-side');
  assert.equal(byLane.qa.reports, 5);
  assert.equal(byLane.main.reports, 2);
  assert.equal(byLane.side.reports, 0);
  assert.equal(byLane.qa.stop, true);
  assert.equal(byLane.main.stop, false);
  assert.equal(byLane.qa.outboxState, 'running');
  assert.equal(byLane.main.outboxState, 'idle');

  // Custom lane qa keeps raw label; main/side stay localized in both locales.
  assert.equal(getLaneDisplayLabel('qa', TRANSLATIONS.en), 'qa');
  assert.equal(getLaneDisplayLabel('qa', TRANSLATIONS.he), 'qa');
  assert.equal(getLaneDisplayLabel('main', TRANSLATIONS.en), TRANSLATIONS.en.laneMain);
  assert.equal(getLaneDisplayLabel('side', TRANSLATIONS.he), TRANSLATIONS.he.laneSide);

  const options = getLaneFilterOptions(snap, TRANSLATIONS.en);
  assert.deepEqual(options.map((o) => o.value), ['main', 'qa', 'side']);
  assert.deepEqual(options.find((o) => o.value === 'qa'), {value: 'qa', label: 'qa'});

  // Failures keep their own lane/project, never coerced.
  const failures = Object.fromEntries((snap.failures ?? []).map((f) => [f.id, f]));
  assert.equal(failures['f-qa'].lane, 'qa');
  assert.equal(failures['f-qa'].project, 'proj-a');
  assert.equal(failures['f-main'].lane, 'main');
  assert.equal(failures['f-main'].project, 'proj-b');
});
