import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {
  computeQueueColumnsView,
  deriveLaneCounts,
  filterQueueCards,
  isLaneStuck,
} from '../src/lib/queueCounts.ts';
import {
  countTodayFailures,
  filterFailures,
  isCardNeedsMe,
} from '../src/lib/failures.ts';
import {
  collectInboxItems,
  countOpenInboxItems,
  createEmptyInboxLocalState,
} from '../src/lib/needsMeInbox.ts';

const liveCollector = {
  contractVersion: '1.0.0',
  sampledAt: '2026-12-30T16:42:00.000Z',
  stale: false,
  host: {
    stopPresent: false,
    opencodeVersion: '2.4.4',
    lanes: {
      main: {
        lane: 'main',
        queueId: 'q-main',
        counts: {waiting: 0, running: 1, parked: 0, doneToday: 0, totalToday: 1},
        reports: 2,
        stop: {present: false},
        currentOutbox: {state: 'running'},
      },
      side: {
        lane: 'side',
        queueId: 'q-side',
        counts: {waiting: 0, running: 1, parked: 0, doneToday: 0, totalToday: 1},
        reports: 3,
        stop: {present: true},
        currentOutbox: {state: 'running'},
      },
    },
  },
  queue: {
    counts: {waiting: 0, running: 2, parked: 0, doneToday: 0, totalToday: 2},
    cards: [
      {id: 'main-1', title: 'Main card', status: 'running', lane: 'main', laneTag: 'x'},
      {id: 'side-1', title: 'Side card', status: 'running', lane: 'side'},
    ],
  },
  sessions: [],
  alerts: [
    {id: 'stop-present-side', severity: 'warning', kind: 'stop', lane: 'side', message: 'STOP side'},
  ],
  failures: [
    {id: 'old-budget', cardId: 'old-budget', title: 'Old budget', lane: 'main', kind: 'budget', reason: 'token-budget-exceeded', source: 'report', occurredAt: '2026-12-30T11:53:19.649Z'},
    {id: 'side-timeout', cardId: 'side-timeout', title: 'Side timeout', lane: 'side', kind: 'failed', reason: 'timeout', source: 'report', occurredAt: '2026-12-29T13:13:53.967Z'},
    {id: 'outbox-error', cardId: 'outbox-error', title: 'Outbox error', lane: 'main', kind: 'error', reason: 'error', source: 'outbox', occurredAt: '2026-12-30T15:00:00.000Z'},
  ],
  totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
};

test('part2_live_snapshot_has_lane_tags_lane_counts_failures_and_no_demo_badge_noise', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), liveCollector);
  assert.deepEqual(snap.cards.map((c) => c.lane), ['main', 'side']);
  assert.equal(snap.failures?.length, 3);
  assert.equal(snap.lanes?.length, 2);
  assert.equal(snap.lanes?.find((l) => l.lane === 'side')?.stop, true);
  assert.equal(countTodayFailures(snap), 2);
  // Cleanup: demo mock inbox/quotas/hosts are not inherited into live snapshots.
  assert.deepEqual(snap.needsMeInbox, []);
  assert.equal(snap.hosts?.length ?? 0, 0);
  assert.equal(snap.quotas, undefined);
  assert.equal(JSON.stringify(snap).includes('CI Runner 02'), false);
  const inbox = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse('2026-12-30T16:42:00.000Z')
  );
  assert.notEqual(countOpenInboxItems(inbox), 6, 'cleanup: live needs-me badge must not show demo count 6');
  // Current-day failures only; yesterday's side-timeout stays in failure history, not needs-me.
  assert.equal(inbox.filter((i) => i.category === 'failure').length, 2);
  assert.equal(inbox.some((i) => i.category === 'failure' && i.cardId === 'side-timeout'), false);
  assert.equal(inbox.filter((i) => i.category === 'stop-file' && i.lane === 'side').length, 1);
  assert.ok(inbox.some((i) => i.category === 'failure' && i.reason === 'token-budget-exceeded'));
});

test('part2_queue_lane_filter_counts_stuck_and_needs_me_tag', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), liveCollector);
  const laneCounts = deriveLaneCounts(snap.cards);
  assert.equal(laneCounts.main.totalToday, 1);
  assert.equal(laneCounts.side.running, 1);
  assert.equal(laneCounts.main.totalToday + laneCounts.side.totalToday, snap.cards.length);
  const sideOnly = filterQueueCards(snap.cards, {laneFilter: 'side'});
  assert.deepEqual(sideOnly.map((c) => c.id), ['side-1']);
  const view = computeQueueColumnsView(snap.cards, {laneFilter: 'main'});
  assert.equal(view.hasActiveFilters, true);
  assert.equal(view.columns.flatMap((c) => c.cards).length, 1);
  assert.equal(isLaneStuck(snap, 'side'), true);
  assert.equal(isLaneStuck(snap, 'main'), false);
  const parked = {...snap.cards[0], status: 'parked' as const};
  assert.equal(isCardNeedsMe(parked), true);
  assert.equal(isCardNeedsMe(snap.cards[0]), false);
  assert.equal(isCardNeedsMe(snap.cards[0], snap.failures?.[0]), true);
  const filteredFailures = filterFailures(snap.failures ?? [], {laneFilter: 'side'});
  assert.deepEqual(filteredFailures.map((f) => f.id), ['side-timeout']);
  assert.equal(filterFailures(snap.failures ?? [], {searchQuery: 'outbox'})[0].id, 'outbox-error');
});

test('part2_hebrew_and_rtl_are_the_defaults_and_ci_runner_fixture_is_gone', () => {
  const html = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
  assert.ok(html.includes('<html lang="he" dir="rtl">'));
  assert.equal(MOCK_SNAPSHOT.hosts?.some((h) => h.name === 'CI Runner 02'), false);
  assert.equal(MOCK_SNAPSHOT.cards.some((c) => c.hostId === 'ci-runner-push'), false);
});
