import test from 'node:test';
import assert from 'node:assert/strict';
import type {DeckCard} from '../src/types/snapshot.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {
  UNKNOWN_MODEL_KEY,
  buildModelBreakdown,
  getModelSwitchState,
  hasModelSource,
} from '../src/lib/modelBreakdown.ts';
import {
  buildCardAnalyticsRow,
  buildTokensJson,
  sumCardTokenBreakdowns,
} from '../src/lib/tokensAnalytics.ts';

function makeCard(overrides: Partial<DeckCard> = {}): DeckCard {
  return {
    id: 'card-1',
    title: 'Card',
    status: 'running',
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

test('modelBreakdown: happy grouping reconciles 5 buckets, cost and shares', () => {
  const cards: DeckCard[] = [
    makeCard({
      id: 'a1',
      model: 'alibaba/deepseek-v4',
      status: 'done',
      tokens: {input: 100, output: 50, reasoning: 10, cacheRead: 40, cacheWrite: 0},
      costUsd: 0.6,
    }),
    makeCard({
      id: 'a2',
      model: 'alibaba/deepseek-v4',
      status: 'running',
      tokens: {input: 50, output: 25, reasoning: 5, cacheRead: 10, cacheWrite: 10},
      costUsd: 0.4,
    }),
    makeCard({
      id: 'b1',
      model: 'openai/gpt-5',
      status: 'waiting',
      tokens: {input: 200, output: 0, reasoning: 0, cacheRead: 100, cacheWrite: 0},
      costUsd: 1.0,
    }),
  ];

  const rows = buildModelBreakdown(cards);
  assert.equal(rows.length, 2);
  // Sorted by allTokens desc: deepseek total = 150+20+50=... let's compute below
  const deepseek = rows.find((r) => r.key === 'alibaba/deepseek-v4');
  const gpt = rows.find((r) => r.key === 'openai/gpt-5');
  assert.ok(deepseek && gpt);

  assert.equal(deepseek.model, 'alibaba/deepseek-v4');
  assert.equal(deepseek.isUnknown, false);
  assert.equal(deepseek.cardCount, 2);
  assert.equal(deepseek.doneCount, 1);
  assert.equal(deepseek.input, 150);
  assert.equal(deepseek.output, 75);
  assert.equal(deepseek.reasoning, 15);
  assert.equal(deepseek.cacheRead, 50);
  assert.equal(deepseek.cacheWrite, 10);
  assert.equal(deepseek.activeTokens, 240);
  assert.equal(deepseek.allTokens, 300);
  assert.equal(deepseek.costUsd, 1);

  assert.equal(gpt.cardCount, 1);
  assert.equal(gpt.activeTokens, 200);
  assert.equal(gpt.allTokens, 300);
  assert.equal(gpt.costUsd, 1);

  // Both rows tie on allTokens and cost -> key ascending: alibaba before openai
  assert.deepEqual(
    rows.map((r) => r.key),
    ['alibaba/deepseek-v4', 'openai/gpt-5']
  );

  // Shares: 300/600 = 50%, cost 1/2 = 50%
  for (const row of rows) {
    assert.equal(row.tokenSharePct, 50);
    assert.equal(row.costSharePct, 50);
  }

  // Exact reconciliation to sumCardTokenBreakdowns
  const totals = sumCardTokenBreakdowns(cards);
  assert.equal(rows.reduce((a, r) => a + r.input, 0), totals.input);
  assert.equal(rows.reduce((a, r) => a + r.output, 0), totals.output);
  assert.equal(rows.reduce((a, r) => a + r.reasoning, 0), totals.reasoning);
  assert.equal(rows.reduce((a, r) => a + r.cacheRead, 0), totals.cacheRead);
  assert.equal(rows.reduce((a, r) => a + r.cacheWrite, 0), totals.cacheWrite);
  assert.equal(rows.reduce((a, r) => a + r.activeTokens, 0), totals.activeTokens);
  assert.equal(rows.reduce((a, r) => a + r.allTokens, 0), totals.allTokens);
  assert.equal(
    Number(rows.reduce((a, r) => a + r.costUsd, 0).toFixed(2)),
    totals.costUsd
  );
});

test('modelBreakdown: null/empty/whitespace model grouped as unknown, never guessed', () => {
  const cards: DeckCard[] = [
    makeCard({
      id: 'u1',
      model: null,
      project: 'project-a',
      agent: 'builder',
      tokens: {input: 10, output: 5, reasoning: 1, cacheRead: 2, cacheWrite: 3},
      costUsd: 0.25,
    }),
    makeCard({
      id: 'u2',
      model: '',
      project: 'project-b',
      agent: 'qa',
      tokens: {input: 20, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      costUsd: 0.5,
    }),
    makeCard({
      id: 'u3',
      model: '   ',
      tokens: {input: 30, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      costUsd: 0.25,
    }),
    makeCard({
      id: 'k1',
      model: 'alibaba/deepseek-v4',
      tokens: {input: 100, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      costUsd: 1.0,
    }),
  ];

  const rows = buildModelBreakdown(cards);
  assert.equal(rows.length, 2);
  const unknown = rows.find((r) => r.key === UNKNOWN_MODEL_KEY);
  assert.ok(unknown, 'unknown group must exist');
  assert.equal(unknown.isUnknown, true);
  assert.equal(unknown.model, null);
  // No guessing from project/agent/id -> single unknown group with 3 cards
  assert.equal(unknown.cardCount, 3);
  assert.equal(unknown.input, 60);
  assert.equal(unknown.output, 5);
  assert.equal(unknown.reasoning, 1);
  assert.equal(unknown.cacheRead, 2);
  assert.equal(unknown.cacheWrite, 3);
  assert.equal(unknown.activeTokens, 66);
  assert.equal(unknown.allTokens, 71);
  assert.equal(unknown.costUsd, 1);

  const known = rows.find((r) => r.key === 'alibaba/deepseek-v4');
  assert.ok(known);
  assert.equal(known.allTokens, 100);
  // Sorted: known (100) before unknown (71)
  assert.equal(rows[0].key, 'alibaba/deepseek-v4');

  const totals = sumCardTokenBreakdowns(cards);
  assert.equal(rows.reduce((a, r) => a + r.allTokens, 0), totals.allTokens);
  assert.equal(
    Number(rows.reduce((a, r) => a + r.costUsd, 0).toFixed(2)),
    totals.costUsd
  );
});

test('modelBreakdown: zero totals produce 0 shares (never NaN) and empty cards -> []', () => {
  assert.deepEqual(buildModelBreakdown([]), []);

  const noData = buildModelBreakdown([
    makeCard({id: 'z1', model: 'm1', tokens: null, costUsd: null}),
    makeCard({
      id: 'z2',
      model: null,
      tokens: {input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      costUsd: 0,
    }),
  ]);
  assert.equal(noData.length, 2);
  for (const row of noData) {
    assert.equal(row.tokenSharePct, 0);
    assert.equal(row.costSharePct, 0);
    assert.equal(Number.isNaN(row.tokenSharePct), false);
    assert.equal(Number.isNaN(row.costSharePct), false);
  }
  assert.ok(noData.some((r) => r.key === UNKNOWN_MODEL_KEY && r.isUnknown));
});

test('modelBreakdown: mock snapshot rows reconcile with sumCardTokenBreakdowns', () => {
  const rows = buildModelBreakdown(MOCK_SNAPSHOT.cards);
  const totals = sumCardTokenBreakdowns(MOCK_SNAPSHOT.cards);
  assert.ok(rows.length > 0);
  assert.equal(rows.reduce((a, r) => a + r.allTokens, 0), totals.allTokens);
  assert.equal(
    Number(rows.reduce((a, r) => a + r.costUsd, 0).toFixed(2)),
    totals.costUsd
  );
  assert.equal(
    rows.reduce((a, r) => a + r.cardCount, 0),
    MOCK_SNAPSHOT.cards.length
  );
});

test('hasModelSource accepts only non-empty trimmed strings', () => {
  assert.equal(hasModelSource('alibaba/deepseek-v4'), true);
  assert.equal(hasModelSource('  padded  '), true);
  assert.equal(hasModelSource(''), false);
  assert.equal(hasModelSource('   '), false);
  assert.equal(hasModelSource(null), false);
  assert.equal(hasModelSource(undefined), false);
  assert.equal(hasModelSource(42), false);
  assert.equal(hasModelSource({model: 'x'}), false);
});

test('getModelSwitchState: unknown vs empty vs known with sanitized ordered events', () => {
  assert.deepEqual(getModelSwitchState(null), {status: 'unknown', switches: []});
  assert.deepEqual(getModelSwitchState(undefined), {status: 'unknown', switches: []});
  assert.deepEqual(getModelSwitchState({}), {status: 'unknown', switches: []});
  assert.deepEqual(getModelSwitchState({modelSwitches: null}), {status: 'unknown', switches: []});

  assert.deepEqual(getModelSwitchState({modelSwitches: []}), {status: 'known', switches: []});

  const state = getModelSwitchState({
    modelSwitches: [
      {at: '2026-12-30T10:00:00Z', from: 'model-a', to: 'model-b'},
      {at: '', from: '   ', to: 'model-c'},
      null as unknown as {at: string | null; from: string | null; to: string | null},
      'garbage' as unknown as {at: string | null; from: string | null; to: string | null},
      {at: null, from: null, to: 'model-d'},
    ],
  });
  assert.equal(state.status, 'known');
  assert.deepEqual(state.switches, [
    {at: '2026-12-30T10:00:00Z', from: 'model-a', to: 'model-b'},
    {at: null, from: null, to: 'model-c'},
    {at: null, from: null, to: 'model-d'},
  ]);
});

test('buildTokensJson byModel export includes unknown group and keeps existing totals', () => {
  const cards: DeckCard[] = [
    makeCard({
      id: 'j1',
      model: 'alibaba/deepseek-v4',
      tokens: {input: 100, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      costUsd: 1,
    }),
    makeCard({
      id: 'j2',
      model: null,
      tokens: {input: 50, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      costUsd: 0.5,
    }),
  ];
  const snapshot = structuredClone(MOCK_SNAPSHOT);
  snapshot.cards = cards;
  const cardRows = cards.map(buildCardAnalyticsRow);
  const json = JSON.parse(buildTokensJson(snapshot, cardRows));

  // Existing keys keep working
  assert.equal(json.todayTotals.costUsd, snapshot.totals.today.costUsd);
  assert.ok(Array.isArray(json.sevenDayTotals.daily));
  assert.equal(json.cards.length, 2);
  assert.ok(Array.isArray(json.byAgent));
  assert.ok(Array.isArray(json.byProject));

  // byModel now exports model-level rows including the unknown group
  assert.equal(json.byModel.length, 2);
  const unknownRow = json.byModel.find((row: {key: string}) => row.key === UNKNOWN_MODEL_KEY);
  assert.ok(unknownRow, 'byModel export must include unknown group');
  assert.equal(unknownRow.model, null);
  assert.equal(unknownRow.isUnknown, true);
  assert.equal(unknownRow.allTokens, 50);
  assert.equal(unknownRow.costUsd, 0.5);
  assert.ok(typeof unknownRow.tokenSharePct === 'number');
  assert.ok(typeof unknownRow.costSharePct === 'number');
  const knownRow = json.byModel.find((row: {key: string}) => row.key === 'alibaba/deepseek-v4');
  assert.ok(knownRow);
  assert.equal(knownRow.allTokens, 100);
});
