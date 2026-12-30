import assert from 'node:assert/strict';
import test from 'node:test';
import {buildSimulatedSnapshot} from '../src/data/liveSimulation.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {computeQueueColumnsView} from '../src/lib/queueCounts.ts';

test('queue_column_header_counts_match_visible_cards_across_simulation_steps', () => {
  for (let step = 0; step <= 12; step += 1) {
    const snap = buildSimulatedSnapshot(step);
    const view = computeQueueColumnsView(snap.cards);

    // Every column header count equals rendered visible cards in that column
    for (const col of view.columns) {
      assert.equal(
        Number(col.headerCountLabel),
        col.cards.length,
        `Step ${step} column "${col.status}" header count (${col.headerCountLabel}) must match visible cards (${col.cards.length})`
      );
      assert.equal(col.visibleCount, col.cards.length);
      assert.equal(col.totalInColumn, col.cards.length);
    }

    // Snapshot queueCounts reconcile with column cards and totalToday
    const waitingCol = view.columns.find((c) => c.status === 'waiting')!;
    const runningCol = view.columns.find((c) => c.status === 'running')!;
    const parkedCol = view.columns.find((c) => c.status === 'parked')!;
    const doneCol = view.columns.find((c) => c.status === 'done')!;

    assert.equal(snap.queueCounts.waiting, waitingCol.cards.length);
    assert.equal(snap.queueCounts.running, runningCol.cards.length);
    assert.equal(snap.queueCounts.parked, parkedCol.cards.length);
    assert.equal(snap.queueCounts.doneToday, doneCol.cards.length);
    assert.equal(
      snap.queueCounts.waiting +
        snap.queueCounts.running +
        snap.queueCounts.parked +
        snap.queueCounts.doneToday,
      snap.queueCounts.totalToday
    );
    assert.equal(snap.queueCounts.totalToday, snap.cards.length);
    assert.equal(snap.totals.today.done, snap.queueCounts.doneToday);
    assert.equal(snap.totals.today.total, snap.queueCounts.totalToday);
  }
});

test('queue_column_header_counts_resist_stale_snapshot_counts_and_respect_filters', () => {
  // Intentionally corrupt snapshot.queueCounts to verify UI derivation ignores lagging metadata
  const mutated = structuredClone(MOCK_SNAPSHOT);
  mutated.cards[1].status = 'running';
  mutated.cards[2].status = 'parked';
  mutated.queueCounts = {waiting: 99, running: 99, parked: 99, doneToday: 99, totalToday: 99};

  const unfiltered = computeQueueColumnsView(mutated.cards);
  for (const col of unfiltered.columns) {
    assert.equal(Number(col.headerCountLabel), col.cards.length);
  }
  assert.equal(unfiltered.counts.doneToday, 7);
  assert.equal(unfiltered.counts.totalToday, 12);

  const filtered = computeQueueColumnsView(mutated.cards, {projectFilter: 'demo-crm'});
  for (const col of filtered.columns) {
    const expectedTotal = mutated.cards.filter((c) => c.status === col.status).length;
    assert.equal(col.headerCountLabel, `${col.cards.length}/${expectedTotal}`);
  }
});
