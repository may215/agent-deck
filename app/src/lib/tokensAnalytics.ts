import type {AgentDeckSnapshot, AgentSession, DeckCard, TokenBreakdown} from '../types/snapshot.ts';
import {buildModelBreakdown} from './modelBreakdown.ts';
import {reconcileSnapshotCounts} from './queueCounts.ts';

export interface TokenMetrics {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  activeTokens: number;
  allTokens: number;
}

/**
 * Single source of truth for reconciling all token totals, cost totals,
 * 5-bucket breakdown, 7-day today entry, 7-day aggregate, and queue counts
 * strictly from snapshot.cards.
 */
export function reconcileSnapshotTotals(snapshot: AgentDeckSnapshot): AgentDeckSnapshot {
  reconcileSnapshotCounts(snapshot);

  const summed = sumCardTokenBreakdowns(snapshot.cards);
  snapshot.totals.today.tokens = summed.allTokens;
  snapshot.totals.today.costUsd = summed.costUsd;
  snapshot.totals.today.breakdown = {
    input: summed.input,
    output: summed.output,
    reasoning: summed.reasoning,
    cacheRead: summed.cacheRead,
    cacheWrite: summed.cacheWrite,
  };

  const daily = snapshot.totals.sevenDays.daily;
  if (daily.length > 0) {
    const todayEntry = daily[daily.length - 1];
    todayEntry.tokens = summed.allTokens;
    todayEntry.costUsd = summed.costUsd;
    todayEntry.done = snapshot.queueCounts.doneToday;
  }

  let sevenDayTokens = 0;
  let sevenDayCost = 0;
  for (const day of daily) {
    sevenDayTokens += day.tokens;
    sevenDayCost += day.costUsd;
  }
  snapshot.totals.sevenDays.tokens = sevenDayTokens;
  snapshot.totals.sevenDays.costUsd = Number(sevenDayCost.toFixed(2));

  return snapshot;
}

export interface CardAnalyticsRow {
  card: DeckCard;
  activeTokens: number | null;
  allTokens: number | null;
  maxTokens: number | null;
  tokenRatio: number | null;
  timeRatio: number | null;
  isOverTokenBudget: boolean;
  isOverTimeBudget: boolean;
  isOverBudget: boolean;
  burnRateTokensPerMin: number | null;
  cacheHitRate: number | null;
}

export interface GroupAnalyticsRow {
  key: string;
  label: string;
  cardCount: number;
  doneCount: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  activeTokens: number;
  allTokens: number;
  maxTokensBudget: number;
  costUsd: number;
  cacheHitRate: number | null;
  overBudgetCount: number;
  utilizationRatio: number | null;
}

export interface SessionTokenSavingRow {
  session: AgentSession;
  contextPercent: number | null;
  contextLimitTokens: number | null;
  estimatedContextUsedTokens: number | null;
  burnRateTokensPerMin: number | null;
  burnRateCostPerHour: number | null;
}

export function getActiveTokens(tokens: TokenBreakdown | null | undefined): number | null {
  if (!tokens) return null;
  return (tokens.input ?? 0) + (tokens.output ?? 0) + (tokens.reasoning ?? 0);
}

export function getAllTokens(tokens: TokenBreakdown | null | undefined): number | null {
  if (!tokens) return null;
  return (
    (tokens.input ?? 0) +
    (tokens.output ?? 0) +
    (tokens.reasoning ?? 0) +
    (tokens.cacheRead ?? 0) +
    (tokens.cacheWrite ?? 0)
  );
}

export function computeCacheHitRate(
  input: number | null | undefined,
  cacheRead: number | null | undefined
): number | null {
  const inp = input ?? 0;
  const cr = cacheRead ?? 0;
  const denom = inp + cr;
  if (denom <= 0) return null;
  return (cr / denom) * 100;
}

export function computeCostPerCompletedCard(
  todayCostUsd: number,
  completedCardsCount: number
): number | null {
  if (completedCardsCount <= 0) return null;
  return todayCostUsd / completedCardsCount;
}

export function sumCardTokenBreakdowns(cards: readonly DeckCard[]): TokenMetrics & {costUsd: number} {
  let input = 0;
  let output = 0;
  let reasoning = 0;
  let cacheRead = 0;
  let cacheWrite = 0;
  let costUsd = 0;

  for (const card of cards) {
    if (card.tokens) {
      input += card.tokens.input ?? 0;
      output += card.tokens.output ?? 0;
      reasoning += card.tokens.reasoning ?? 0;
      cacheRead += card.tokens.cacheRead ?? 0;
      cacheWrite += card.tokens.cacheWrite ?? 0;
    }
    if (typeof card.costUsd === 'number') {
      costUsd += card.costUsd;
    }
  }

  const activeTokens = input + output + reasoning;
  const allTokens = activeTokens + cacheRead + cacheWrite;

  return {
    input,
    output,
    reasoning,
    cacheRead,
    cacheWrite,
    activeTokens,
    allTokens,
    costUsd: Number(costUsd.toFixed(2)),
  };
}

export function buildCardAnalyticsRow(card: DeckCard): CardAnalyticsRow {
  const activeTokens = getActiveTokens(card.tokens);
  const allTokens = getAllTokens(card.tokens);
  const maxTokens = card.budget?.maxTokens ?? null;
  const maxMinutes = card.budget?.maxMinutes ?? null;

  const tokenRatio =
    activeTokens !== null && maxTokens !== null && maxTokens > 0
      ? activeTokens / maxTokens
      : null;
  const timeRatio =
    card.elapsedMinutes !== null && maxMinutes !== null && maxMinutes > 0
      ? card.elapsedMinutes / maxMinutes
      : null;

  const isOverTokenBudget = tokenRatio !== null && tokenRatio > 1;
  const isOverTimeBudget = timeRatio !== null && timeRatio > 1;

  const burnRateTokensPerMin =
    activeTokens !== null && card.elapsedMinutes !== null && card.elapsedMinutes > 0
      ? Math.round(activeTokens / card.elapsedMinutes)
      : null;

  const cacheHitRate = card.tokens
    ? computeCacheHitRate(card.tokens.input, card.tokens.cacheRead)
    : null;

  return {
    card,
    activeTokens,
    allTokens,
    maxTokens,
    tokenRatio,
    timeRatio,
    isOverTokenBudget,
    isOverTimeBudget,
    isOverBudget: isOverTokenBudget || isOverTimeBudget,
    burnRateTokensPerMin,
    cacheHitRate,
  };
}

export function aggregateCardsByField(
  rows: readonly CardAnalyticsRow[],
  field: 'agent' | 'model' | 'project'
): GroupAnalyticsRow[] {
  const map = new Map<string, GroupAnalyticsRow>();

  for (const row of rows) {
    const rawKey = row.card[field];
    const key = rawKey ?? '__missing__';
    const label = rawKey ?? '—';

    let entry = map.get(key);
    if (!entry) {
      entry = {
        key,
        label,
        cardCount: 0,
        doneCount: 0,
        input: 0,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
        activeTokens: 0,
        allTokens: 0,
        maxTokensBudget: 0,
        costUsd: 0,
        cacheHitRate: null,
        overBudgetCount: 0,
        utilizationRatio: null,
      };
      map.set(key, entry);
    }

    entry.cardCount += 1;
    if (row.card.status === 'done') entry.doneCount += 1;

    if (row.card.tokens) {
      entry.input += row.card.tokens.input ?? 0;
      entry.output += row.card.tokens.output ?? 0;
      entry.reasoning += row.card.tokens.reasoning ?? 0;
      entry.cacheRead += row.card.tokens.cacheRead ?? 0;
      entry.cacheWrite += row.card.tokens.cacheWrite ?? 0;
    }
    if (row.activeTokens !== null) entry.activeTokens += row.activeTokens;
    if (row.allTokens !== null) entry.allTokens += row.allTokens;
    if (row.maxTokens !== null && row.activeTokens !== null) {
      entry.maxTokensBudget += row.maxTokens;
    }
    if (typeof row.card.costUsd === 'number') {
      entry.costUsd = Number((entry.costUsd + row.card.costUsd).toFixed(2));
    }
    if (row.isOverBudget) entry.overBudgetCount += 1;
  }

  for (const entry of map.values()) {
    entry.cacheHitRate = computeCacheHitRate(entry.input, entry.cacheRead);
    entry.utilizationRatio =
      entry.maxTokensBudget > 0 ? entry.activeTokens / entry.maxTokensBudget : null;
  }

  return Array.from(map.values());
}

export function buildSessionSavingRows(
  sessions: readonly AgentSession[]
): SessionTokenSavingRow[] {
  return sessions.map((session) => {
    const contextPercent = session.contextPercent ?? null;
    const contextLimitTokens = session.contextLimitTokens ?? null;
    const estimatedContextUsedTokens =
      contextPercent !== null && contextLimitTokens !== null
        ? Math.round((contextPercent / 100) * contextLimitTokens)
        : null;

    const active = session.tokens
      ? (session.tokens.input ?? 0) +
        (session.tokens.output ?? 0) +
        (session.tokens.reasoning ?? 0)
      : session.tokensTotal ?? null;

    const burnRateTokensPerMin =
      active !== null && session.elapsedMinutes !== null && session.elapsedMinutes > 0
        ? Math.round(active / session.elapsedMinutes)
        : null;

    const burnRateCostPerHour =
      session.costUsd !== null && session.elapsedMinutes !== null && session.elapsedMinutes > 0
        ? Number(((session.costUsd / session.elapsedMinutes) * 60).toFixed(2))
        : null;

    return {
      session,
      contextPercent,
      contextLimitTokens,
      estimatedContextUsedTokens,
      burnRateTokensPerMin,
      burnRateCostPerHour,
    };
  });
}

function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildTokensCsv(
  snapshot: AgentDeckSnapshot,
  cardRows: readonly CardAnalyticsRow[]
): string {
  const headers = [
    'card_id',
    'title',
    'status',
    'project',
    'agent',
    'model',
    'elapsed_min',
    'budget_min',
    'input_tokens',
    'output_tokens',
    'reasoning_tokens',
    'cache_read_tokens',
    'cache_write_tokens',
    'active_tokens',
    'budget_tokens',
    'over_budget',
    'cache_hit_pct',
    'burn_rate_tok_per_min',
    'cost_usd',
  ];

  const lines = [headers.join(',')];

  for (const row of cardRows) {
    const c = row.card;
    lines.push(
      [
        c.id,
        c.title,
        c.status,
        c.project,
        c.agent,
        c.model,
        c.elapsedMinutes,
        c.budget?.maxMinutes ?? null,
        c.tokens?.input ?? null,
        c.tokens?.output ?? null,
        c.tokens?.reasoning ?? null,
        c.tokens?.cacheRead ?? null,
        c.tokens?.cacheWrite ?? null,
        row.activeTokens,
        row.maxTokens,
        row.isOverBudget,
        row.cacheHitRate !== null ? row.cacheHitRate.toFixed(1) : null,
        row.burnRateTokensPerMin,
        c.costUsd !== null ? c.costUsd.toFixed(2) : null,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push('seven_day_date,tokens,cost_usd,done_cards');
  for (const day of snapshot.totals.sevenDays.daily) {
    lines.push(
      [day.date, day.tokens, day.costUsd.toFixed(2), day.done].map(escapeCsvCell).join(',')
    );
  }

  // UTF-8 BOM ensures Excel opens Hebrew/UTF-8 content cleanly
  return `\uFEFF${lines.join('\n')}`;
}

export function buildTokensJson(
  snapshot: AgentDeckSnapshot,
  cardRows: readonly CardAnalyticsRow[]
): string {
  const payload = {
    exportedAt: snapshot.health.capturedAt,
    mode:
      snapshot.collectorDiagnostics?.sourceMode === 'mock' ? 'demo-readonly' : 'live-readonly',
    todayTotals: snapshot.totals.today,
    sevenDayTotals: snapshot.totals.sevenDays,
    cards: cardRows.map((row) => ({
      id: row.card.id,
      title: row.card.title,
      status: row.card.status,
      project: row.card.project,
      agent: row.card.agent,
      model: row.card.model,
      elapsedMinutes: row.card.elapsedMinutes,
      budget: row.card.budget,
      tokens: row.card.tokens,
      activeTokens: row.activeTokens,
      allTokens: row.allTokens,
      isOverBudget: row.isOverBudget,
      cacheHitRatePct: row.cacheHitRate !== null ? Number(row.cacheHitRate.toFixed(1)) : null,
      burnRateTokensPerMin: row.burnRateTokensPerMin,
      costUsd: row.card.costUsd,
    })),
    byAgent: aggregateCardsByField(cardRows, 'agent'),
    byModel: buildModelBreakdown(cardRows.map((row) => row.card)),
    byProject: aggregateCardsByField(cardRows, 'project'),
    sessionsContext: buildSessionSavingRows(snapshot.sessions).map((s) => ({
      id: s.session.id,
      agent: s.session.agent,
      model: s.session.model,
      contextPercent: s.contextPercent,
      contextLimitTokens: s.contextLimitTokens,
      estimatedContextUsedTokens: s.estimatedContextUsedTokens,
      burnRateTokensPerMin: s.burnRateTokensPerMin,
      burnRateCostPerHour: s.burnRateCostPerHour,
    })),
  };
  return JSON.stringify(payload, null, 2);
}
