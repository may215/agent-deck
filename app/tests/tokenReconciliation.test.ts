import assert from 'node:assert/strict';
import test from 'node:test';
import {getSnapshot} from '../src/data/getSnapshot.ts';
import {buildSimulatedSnapshot} from '../src/data/liveSimulation.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {
  aggregateCardsByField,
  buildCardAnalyticsRow,
  computeCostPerCompletedCard,
  sumCardTokenBreakdowns,
} from '../src/lib/tokensAnalytics.ts';
import {formatUsd} from '../src/lib/format.ts';

function assertSnapshotReconciles(label: string, snap: typeof MOCK_SNAPSHOT) {
  const cardSum = sumCardTokenBreakdowns(snap.cards);
  const breakdown = snap.totals.today.breakdown;
  assert.ok(breakdown, `${label}: today.breakdown must be present`);

  const bucketSum =
    (breakdown.input ?? 0) +
    (breakdown.output ?? 0) +
    (breakdown.reasoning ?? 0) +
    (breakdown.cacheRead ?? 0) +
    (breakdown.cacheWrite ?? 0);

  // Hero = 5-bucket sum = per-card breakdown sum = Overview today total
  assert.equal(snap.totals.today.tokens, bucketSum, `${label}: hero must equal 5-bucket sum`);
  assert.equal(
    snap.totals.today.tokens,
    cardSum.allTokens,
    `${label}: hero must equal per-card sum`
  );
  assert.equal(breakdown.input, cardSum.input, `${label}: input bucket must match cards`);
  assert.equal(breakdown.output, cardSum.output, `${label}: output bucket must match cards`);
  assert.equal(
    breakdown.reasoning,
    cardSum.reasoning,
    `${label}: reasoning bucket must match cards`
  );
  assert.equal(
    breakdown.cacheRead,
    cardSum.cacheRead,
    `${label}: cacheRead bucket must match cards`
  );
  assert.equal(
    breakdown.cacheWrite,
    cardSum.cacheWrite,
    `${label}: cacheWrite bucket must match cards`
  );
  assert.equal(snap.totals.today.costUsd, cardSum.costUsd, `${label}: costUsd must match cards`);

  // 7-day today entry = hero = card sum
  const todayEntry = snap.totals.sevenDays.daily[snap.totals.sevenDays.daily.length - 1];
  assert.ok(todayEntry, `${label}: 7-day daily tail must exist`);
  assert.equal(todayEntry.tokens, snap.totals.today.tokens, `${label}: 7-day today tokens`);
  assert.equal(todayEntry.costUsd, snap.totals.today.costUsd, `${label}: 7-day today cost`);
  assert.equal(todayEntry.done, snap.totals.today.done, `${label}: 7-day today done`);

  // 7-day totals = sum of daily entries
  const expectedSevenDayTokens = snap.totals.sevenDays.daily.reduce((a, d) => a + d.tokens, 0);
  const expectedSevenDayCost = Number(
    snap.totals.sevenDays.daily.reduce((a, d) => a + d.costUsd, 0).toFixed(2)
  );
  assert.equal(snap.totals.sevenDays.tokens, expectedSevenDayTokens);
  assert.equal(snap.totals.sevenDays.costUsd, expectedSevenDayCost);

  // Per-agent, per-model, and per-project totals also reconcile identically to per-card sum
  const rows = snap.cards.map(buildCardAnalyticsRow);
  for (const field of ['agent', 'model', 'project'] as const) {
    const groups = aggregateCardsByField(rows, field);
    const groupTokens = groups.reduce((a, g) => a + g.allTokens, 0);
    const groupCost = Number(groups.reduce((a, g) => a + g.costUsd, 0).toFixed(2));
    assert.equal(groupTokens, cardSum.allTokens, `${label}: ${field} sum must equal card sum`);
    assert.equal(groupCost, cardSum.costUsd, `${label}: ${field} cost must equal card cost`);
  }
}

test('token_totals_reconcile_hero_buckets_cards_overview_and_seven_day_today', async () => {
  assertSnapshotReconciles('MOCK_SNAPSHOT', MOCK_SNAPSHOT);
  assertSnapshotReconciles('getSnapshot()', await getSnapshot());

  // Exact known base snapshot reconciliation figures
  assert.equal(MOCK_SNAPSHOT.totals.today.tokens, 2209116);
  assert.equal(MOCK_SNAPSHOT.totals.today.costUsd, 2.18);
  assert.equal(MOCK_SNAPSHOT.totals.today.breakdown?.input, 449734);
  assert.equal(MOCK_SNAPSHOT.totals.today.breakdown?.output, 30820);
  assert.equal(MOCK_SNAPSHOT.totals.today.breakdown?.reasoning, 17851);
  assert.equal(MOCK_SNAPSHOT.totals.today.breakdown?.cacheRead, 1649811);
  assert.equal(MOCK_SNAPSHOT.totals.today.breakdown?.cacheWrite, 60900);
  assert.equal(MOCK_SNAPSHOT.totals.sevenDays.tokens, 11645650);

  for (let step = 0; step <= 12; step += 1) {
    assertSnapshotReconciles(`sim_step_${step}`, buildSimulatedSnapshot(step));
  }
});

test('cost_per_completed_card_divides_today_cost_by_completed_cards_not_eleven', () => {
  const todayCost = MOCK_SNAPSHOT.totals.today.costUsd;
  const doneCount = MOCK_SNAPSHOT.cards.filter((c) => c.status === 'done').length;

  assert.equal(todayCost, 2.18);
  assert.equal(doneCount, 7);

  const costPerDone = computeCostPerCompletedCard(todayCost, doneCount);
  assert.ok(costPerDone !== null);
  assert.equal(formatUsd(costPerDone), '$0.31');
  assert.notEqual(formatUsd(todayCost / 11), '$0.31');
  assert.equal(computeCostPerCompletedCard(todayCost, 0), null);
});
