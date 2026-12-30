import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import type {DeckCard, LaneId} from '../src/types/snapshot.ts';
import {DEFAULT_LANE_IDS, isSafeLaneId} from '../src/types/snapshot.ts';
import type {CollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {applyCollectorSnapshot, normalizeLane} from '../src/lib/collectorAdapter.ts';
import {
  LANE_IDS,
  deriveLaneCounts,
  deriveLaneIds,
  deriveSnapshotLaneCounts,
  filterQueueCards,
  getLaneDisplayLabel,
  getLaneFilterOptions,
  isLaneStuck,
  resolveLaneIds,
} from '../src/lib/queueCounts.ts';
import {
  collectInboxItems,
  createEmptyInboxLocalState,
  getInboxLaneLabel,
} from '../src/lib/needsMeInbox.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

const multiLaneCollector: CollectorSnapshot = {
  contractVersion: '1.0.0',
  sampledAt: '2026-12-30T17:00:00.000Z',
  stale: false,
  lanes: {
    main: {
      lane: 'main',
      queueId: 'q-main',
      counts: {waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1},
      reports: 1,
      stop: {present: false},
      currentOutbox: {state: 'idle'},
    },
    side: {
      lane: 'side',
      queueId: 'q-side',
      counts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0},
      reports: 0,
      stop: {present: false},
      currentOutbox: {state: 'idle'},
    },
    qa: {
      lane: 'qa',
      queueId: 'q-qa',
      counts: {waiting: 1, running: 1, parked: 0, doneToday: 1, totalToday: 3},
      reports: 4,
      stop: {present: true},
      currentOutbox: {state: 'running'},
    },
    research: {
      lane: 'research',
      queueId: 'q-research',
      counts: {waiting: 0, running: 0, parked: 1, doneToday: 0, totalToday: 1},
      reports: 2,
      stop: {present: false},
      currentOutbox: {state: 'idle'},
    },
  },
  host: {stopPresent: true, opencodeVersion: '2.4.4'},
  queue: {
    counts: {waiting: 2, running: 1, parked: 1, doneToday: 2, totalToday: 6},
    cards: [
      {id: 'main-1', title: 'Main', status: 'waiting', lane: 'main'},
      {id: 'qa-1', title: 'QA 1', status: 'waiting', lane: 'qa'},
      {id: 'qa-2', title: 'QA 2', status: 'running', lane: 'qa'},
      {id: 'qa-3', title: 'QA 3', status: 'done', lane: 'qa', verified: true},
      {id: 'research-1', title: 'Research', status: 'parked', lane: 'research'},
      {id: 'no-lane', title: 'No lane', status: 'waiting'},
      {id: 'bad-lane', title: 'Bad lane', status: 'running', lane: '../QA'},
    ],
  },
  alerts: [],
  failures: [
    {
      id: 'f-qa',
      cardId: 'qa-2',
      title: 'QA timeout',
      lane: 'qa',
      kind: 'failed',
      reason: 'timeout',
      source: 'report',
      occurredAt: '2026-12-30T16:50:00.000Z',
    },
    {
      id: 'f-main',
      cardId: 'main-1',
      title: 'Main budget',
      lane: 'main',
      kind: 'budget',
      reason: 'budget',
      source: 'outbox',
    },
    {
      id: 'f-bad',
      cardId: 'no-lane',
      title: 'Bad lane failure',
      lane: 'bad lane',
      kind: 'error',
      reason: 'error',
      source: 'report',
    },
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

test('multiLane: isSafeLaneId guards configured safe lane names; unsafe becomes null', () => {
  for (const ok of ['main', 'side', 'qa', 'research', 'qa-2', 'lane_a', 'a', 'a'.repeat(31)]) {
    assert.equal(isSafeLaneId(ok), true, `expected safe: ${ok}`);
    assert.equal(normalizeLane(ok), ok);
  }
  const unsafe: unknown[] = [
    '',
    ' ',
    'Main',
    'QA',
    'qa lane',
    '../main',
    'a/b',
    'a'.repeat(32),
    '-qa',
    '_qa',
    null,
    undefined,
    7,
    {},
  ];
  for (const bad of unsafe) {
    assert.equal(isSafeLaneId(bad), false, `expected unsafe: ${String(bad)}`);
    assert.equal(normalizeLane(bad), null, `expected null lane: ${String(bad)}`);
  }
  assert.deepEqual(DEFAULT_LANE_IDS, ['main', 'side']);
  assert.deepEqual(LANE_IDS, ['main', 'side']);
});

test('multiLane: adapter maps every configured lane and excludes null/unsafe lanes from buckets', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), multiLaneCollector);
  assert.deepEqual(snap.lanes?.map((l) => l.lane), ['main', 'side', 'qa', 'research']);

  const byLane = Object.fromEntries((snap.lanes ?? []).map((l) => [l.lane, l]));
  assert.equal(byLane.qa.stop, true);
  assert.equal(byLane.qa.reports, 4);
  assert.equal(byLane.qa.queueId, 'q-qa');
  assert.equal(byLane.qa.outboxState, 'running');
  assert.equal(byLane.qa.counts.waiting, 1);
  assert.equal(byLane.qa.counts.running, 1);
  assert.equal(byLane.qa.counts.doneToday, 1);
  assert.equal(byLane.qa.counts.totalToday, 3);
  assert.equal(byLane.research.counts.parked, 1);
  assert.equal(byLane.research.stop, false);
  assert.equal(byLane.side.counts.totalToday, 0);

  // card lanes are preserved when safe; unsafe/absent -> null (never coerced to main)
  assert.deepEqual(
    snap.cards.map((c) => c.lane),
    ['main', 'qa', 'qa', 'qa', 'research', null, null]
  );

  const counts = deriveSnapshotLaneCounts(snap);
  assert.equal(counts.main.totalToday, 1);
  assert.equal(counts.main.running, 0);
  assert.equal(counts.side.totalToday, 0);
  assert.equal(counts.qa.totalToday, 3);
  assert.equal(counts.qa.doneToday, 1);
  assert.equal(counts.research.totalToday, 1);
  assert.equal(counts.research.parked, 1);
  // null/unsafe lane cards (2) are excluded from every configured bucket
  assert.equal(
    counts.main.totalToday + counts.side.totalToday + counts.qa.totalToday + counts.research.totalToday,
    5
  );
});

test('multiLane: adapter falls back to main/side with no lane data and adds lanes found on cards', () => {
  const bare: CollectorSnapshot = {
    contractVersion: '1.0.0',
    sampledAt: '2026-12-30T17:00:00.000Z',
    stale: false,
    host: {stopPresent: false},
    queue: {
      counts: {waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1},
      cards: [{id: 'c1', title: 'C1', status: 'waiting'}],
    },
    alerts: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
  };
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), bare);
  assert.deepEqual(snap.lanes?.map((l) => l.lane), ['main', 'side']);
  assert.equal(snap.lanes?.[0].counts.totalToday, 0);
  assert.equal(snap.lanes?.[1].counts.totalToday, 0);
  assert.equal(snap.cards[0].lane, null);

  const cardsOnly = structuredClone(bare);
  cardsOnly.queue.cards = [
    {id: 'r1', title: 'R1', status: 'running', lane: 'research'},
    {id: 'u1', title: 'U1', status: 'waiting', lane: 'ops!'},
  ];
  const snap2 = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), cardsOnly);
  assert.deepEqual(snap2.lanes?.map((l) => l.lane), ['research']);
  assert.equal(snap2.lanes?.[0].counts.running, 1);
  assert.equal(snap2.lanes?.[0].counts.totalToday, 1);
  assert.equal(snap2.cards[1].lane, null);
});

test('multiLane: lane counts and filters work for configured lanes and exclude unknown lanes', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), multiLaneCollector);
  const counts = deriveLaneCounts(snap.cards, ['main', 'side', 'qa', 'research']);
  assert.equal(counts.qa.totalToday, 3);
  assert.equal(counts.qa.waiting, 1);
  assert.equal(counts.qa.running, 1);
  assert.equal(counts.qa.doneToday, 1);
  assert.equal(counts.research.parked, 1);
  assert.equal(counts.main.totalToday, 1);
  assert.equal(counts.side.totalToday, 0);

  // default lanes (main/side): null + custom lane cards excluded, never leaking into main
  const defaults = deriveLaneCounts(snap.cards);
  assert.deepEqual(Object.keys(defaults).sort(), ['main', 'side']);
  assert.equal(defaults.main.totalToday, 1);
  assert.equal(defaults.side.totalToday, 0);

  const cards: DeckCard[] = [
    makeCard({id: 'null-lane', lane: null, status: 'running'}),
    makeCard({id: 'undefined-lane', status: 'waiting'}),
    makeCard({id: 'qa-lane', lane: 'qa', status: 'running'}),
    makeCard({id: 'unsafe-lane', lane: '../main' as LaneId, status: 'running'}),
    makeCard({id: 'main-lane', lane: 'main', status: 'done'}),
  ];
  const excluded = deriveLaneCounts(cards, ['main', 'side', 'qa']);
  assert.equal(excluded.main.totalToday, 1);
  assert.equal(excluded.main.running, 0);
  assert.equal(excluded.qa.totalToday, 1);
  assert.equal(excluded.side.totalToday, 0);
  assert.equal(excluded['../main'], undefined);

  assert.deepEqual(filterQueueCards(cards, {laneFilter: 'qa'}).map((c) => c.id), ['qa-lane']);
  assert.deepEqual(filterQueueCards(cards, {laneFilter: 'main'}).map((c) => c.id), ['main-lane']);
  assert.deepEqual(filterQueueCards(cards, {laneFilter: 'side'}), []);
});

test('multiLane: lane filter options, labels and stuck state derive from snapshot lanes', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), multiLaneCollector);
  const he = getLaneFilterOptions(snap, TRANSLATIONS.he);
  const en = getLaneFilterOptions(snap, TRANSLATIONS.en);
  assert.deepEqual(he, [
    {value: 'main', label: TRANSLATIONS.he.laneMain},
    {value: 'side', label: TRANSLATIONS.he.laneSide},
    {value: 'qa', label: 'qa'},
    {value: 'research', label: 'research'},
  ]);
  assert.deepEqual(en.map((o) => o.value), ['main', 'side', 'qa', 'research']);
  assert.deepEqual(en.map((o) => o.label), [
    TRANSLATIONS.en.laneMain,
    TRANSLATIONS.en.laneSide,
    'qa',
    'research',
  ]);

  // main/side stay localized, custom lanes keep their raw name in both locales
  assert.equal(TRANSLATIONS.he.laneMain, 'מסלול ראשי');
  assert.equal(TRANSLATIONS.he.laneSide, 'מסלול צד');
  assert.equal(getLaneDisplayLabel('main', TRANSLATIONS.en), 'Main lane');
  assert.equal(getLaneDisplayLabel('side', TRANSLATIONS.he), 'מסלול צד');
  assert.equal(getLaneDisplayLabel('qa', TRANSLATIONS.he), 'qa');
  assert.equal(getLaneDisplayLabel('qa', TRANSLATIONS.en), 'qa');

  assert.deepEqual(deriveLaneIds(snap), ['main', 'side', 'qa', 'research']);
  assert.deepEqual(resolveLaneIds([]), ['main', 'side']);
  assert.deepEqual(resolveLaneIds(['qa', 'qa', '../bad', 'research']), ['qa', 'research']);
  assert.deepEqual(deriveLaneIds({cards: [makeCard({lane: 'qa'})]}), ['qa']);
  assert.deepEqual(deriveLaneIds({cards: [makeCard({lane: null})]}), ['main', 'side']);

  assert.equal(isLaneStuck(snap, 'qa'), true);
  assert.equal(isLaneStuck(snap, 'research'), false);
  const stuckSnap = {
    ...snap,
    lanes: [],
    alerts: [],
    cards: [
      makeCard({lane: 'research', status: 'running', elapsedMinutes: 30}),
      makeCard({lane: null, status: 'running', elapsedMinutes: 45}),
    ],
  };
  assert.equal(isLaneStuck(stuckSnap, 'research'), true);
  assert.equal(isLaneStuck(stuckSnap, 'main'), false);
});

test('multiLane: needs-me inbox keeps custom lanes and labels main/side localized', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), multiLaneCollector);
  const items = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse('2026-12-30T17:00:00.000Z')
  );

  const stopItem = items.find((i) => i.category === 'stop-file' && i.lane === 'qa');
  assert.ok(stopItem);
  assert.equal(stopItem.titleEn, 'STOP file active for qa lane');
  assert.equal(stopItem.titleHe, 'דגל STOP פעיל במסלול qa');

  const qaFailure = items.find((i) => i.category === 'failure' && i.cardId === 'qa-2');
  assert.ok(qaFailure);
  assert.equal(qaFailure.lane, 'qa');
  assert.equal(qaFailure.titleEn, 'Failed: QA timeout (qa lane)');
  assert.equal(qaFailure.titleHe, 'נכשל: QA timeout (מסלול qa)');

  const mainFailure = items.find((i) => i.category === 'failure' && i.cardId === 'main-1');
  assert.ok(mainFailure);
  assert.equal(mainFailure.titleEn, 'Budget stopped: Main budget (main lane)');
  assert.equal(mainFailure.titleHe, 'נעצר תקציב: Main budget (מסלול ראשי)');

  // unsafe lane on a failure becomes null and is omitted from the title
  const badFailure = items.find((i) => i.category === 'failure' && i.cardId === 'no-lane');
  assert.ok(badFailure);
  assert.equal(badFailure.lane, null);
  assert.equal(badFailure.titleEn, 'Error: Bad lane failure');

  assert.equal(getInboxLaneLabel('main', 'he'), 'ראשי');
  assert.equal(getInboxLaneLabel('side', 'en'), 'side');
  assert.equal(getInboxLaneLabel('qa', 'he'), 'qa');
  assert.equal(getInboxLaneLabel('qa', 'en'), 'qa');
  assert.equal(getInboxLaneLabel(null, 'en'), '');
});

test('multiLane: screens derive lane options and labels dynamically (no fixed main/side UI)', () => {
  const board = readSource('src/screens/QueueBoardScreen.tsx');
  assert.ok(board.includes('getLaneFilterOptions'));
  assert.ok(board.includes('deriveSnapshotLaneCounts'));
  assert.ok(board.includes('getLaneDisplayLabel'));
  assert.equal(board.includes('LANE_IDS'), false);
  assert.equal(board.includes('<option value="main">'), false);
  assert.equal(board.includes('<option value="side">'), false);
  assert.equal(board.includes("=== 'side' ? t.laneSide"), false);

  const overview = readSource('src/screens/OverviewScreen.tsx');
  assert.ok(overview.includes('deriveLaneIds'));
  assert.ok(overview.includes('getLaneDisplayLabel'));
  assert.equal(overview.includes('LANE_IDS'), false);
  assert.equal(overview.includes("=== 'side' ? t.laneSide"), false);

  const inbox = readSource('src/screens/NeedsMeInboxScreen.tsx');
  assert.ok(inbox.includes('getLaneDisplayLabel'));
  assert.equal(inbox.includes("=== 'side' ? t.laneSide"), false);

  const adapterSrc = readSource('src/lib/collectorAdapter.ts');
  assert.ok(adapterSrc.includes('isSafeLaneId'));
  assert.equal(adapterSrc.includes("?? 'main'"), false);

  const countsSrc = readSource('src/lib/queueCounts.ts');
  assert.ok(countsSrc.includes('isSafeLaneId'));
  assert.equal(countsSrc.includes("?? 'main'"), false);
  assert.equal(countsSrc.includes("card.lane === 'side'"), false);
});
