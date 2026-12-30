import assert from 'node:assert/strict';
import test from 'node:test';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {buildSimulatedSnapshot} from '../src/data/liveSimulation.ts';
import {
  aggregateCardsByField,
  buildCardAnalyticsRow,
  buildSessionSavingRows,
  buildTokensCsv,
  buildTokensJson,
} from '../src/lib/tokensAnalytics.ts';

test('tokens_analytics_detects_over_budget_and_builds_exports', () => {
  const cardRows = MOCK_SNAPSHOT.cards.map(buildCardAnalyticsRow);
  const overBudget = cardRows.filter((r) => r.isOverBudget);
  assert.equal(overBudget.length, 1);
  assert.equal(overBudget[0].card.id, 'card-095');

  const byAgent = aggregateCardsByField(cardRows, 'agent');
  assert.ok(byAgent.some((g) => g.key === 'architect' && g.overBudgetCount === 1));

  const sessionRows = buildSessionSavingRows(MOCK_SNAPSHOT.sessions);
  assert.equal(sessionRows[0].contextLimitTokens, 200000);
  assert.equal(sessionRows[0].estimatedContextUsedTokens, 92000);

  const csv = buildTokensCsv(MOCK_SNAPSHOT, cardRows);
  assert.ok(csv.includes('card-095'));
  assert.ok(csv.includes('seven_day_date'));

  const json = JSON.parse(buildTokensJson(MOCK_SNAPSHOT, cardRows));
  assert.equal(json.todayTotals.costUsd, 2.18);
  assert.equal(json.cards.length, 12);

  // Simulate live ticks today totals and restores cleanly on step 0
  const sim1 = buildSimulatedSnapshot(1);
  const sim0 = buildSimulatedSnapshot(0);
  assert.ok(sim1.totals.today.tokens > sim0.totals.today.tokens);
  assert.equal(sim0.totals.today.tokens, MOCK_SNAPSHOT.totals.today.tokens);
});
