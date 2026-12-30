import type {
  ActivityHeatmapCell,
  AgentDeckSnapshot,
  QuotaSummary,
  SankeyEdgeRecord,
} from '../types/snapshot.ts';
import {buildReportsAudit} from './reportsAudit.ts';
import {buildModelBreakdown} from './modelBreakdown.ts';
import {
  aggregateCardsByField,
  buildCardAnalyticsRow,
  computeCostPerCompletedCard,
  sumCardTokenBreakdowns,
} from './tokensAnalytics.ts';

export interface MetricsAnalyticsSummary {
  // Strictly reconciled with TokensCostScreen & ReportsScreen
  todayTokens: number;
  todayCostUsd: number;
  doneToday: number;
  totalToday: number;
  costPerCompletedCard: number | null;
  verifiedCount: number;
  unverifiedCount: number;
  mismatchCount: number;
  needsDecisionCount: number;
  verificationRatePct: number;
  mismatchRatePct: number;
  stuckCount: number;
  stuckRatePct: number;
  costPerVerifiedCard: number | null;
  // Cycle & throughput
  throughputCardsPerDay: number;
  verifiedPerDayEstimate: number;
  avgCycleMinutes: number | null;
  medianCycleMinutes: number | null;
  avgWaitMinutes: number | null;
  medianWaitMinutes: number | null;
  // Context & compactions
  avgContextPeakPct: number;
  totalCompactions: number;
  // 7-day & period compare
  sevenDayTokens: number;
  sevenDayCostUsd: number;
  sevenDayDone: number;
  tokensDeltaPct: number | null;
  costDeltaPct: number | null;
  doneDeltaPct: number | null;
  cycleDeltaMinutes: number | null;
  verificationRateDeltaPts: number | null;
  // Breakdowns & charts
  agentMix: Array<{
    agent: string;
    cards: number;
    tokens: number;
    costUsd: number;
    sharePct: number;
  }>;
  modelMix: Array<{
    model: string;
    isUnknown: boolean;
    cards: number;
    tokens: number;
    costUsd: number;
    sharePct: number;
  }>;
  dailySeries: Array<{
    date: string;
    tokens: number;
    costUsd: number;
    done: number;
    verifiedEst: number;
    mismatchEst: number;
    unverifiedEst: number;
  }>;
  heatmap: ActivityHeatmapCell[];
  sankeyFlows: SankeyEdgeRecord[];
  quotas: QuotaSummary | null;
}

function medianOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return Number(((sorted[mid - 1] + sorted[mid]) / 2).toFixed(1));
}

function averageOf(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Number((sum / values.length).toFixed(1));
}

function pctDelta(current: number, previous: number | undefined): number | null {
  if (previous === undefined || previous <= 0) return null;
  return Number((((current - previous) / previous) * 100).toFixed(1));
}

export function buildMetricsAnalytics(
  snapshot: AgentDeckSnapshot,
  silentCardThresholdMin = 20
): MetricsAnalyticsSummary {
  const tokenSums = sumCardTokenBreakdowns(snapshot.cards);
  const cardRows = snapshot.cards.map(buildCardAnalyticsRow);
  const reportsAudit = buildReportsAudit(snapshot);

  // Strict reconciliation with Tokens & Reports modules
  const todayTokens = snapshot.totals.today.tokens;
  const todayCostUsd = snapshot.totals.today.costUsd;
  const doneToday = snapshot.queueCounts.doneToday;
  const totalToday = snapshot.queueCounts.totalToday;
  const costPerCompletedCard = computeCostPerCompletedCard(todayCostUsd, doneToday);

  const verifiedCount = reportsAudit.summary.verified;
  const unverifiedCount = reportsAudit.summary.unverified;
  const mismatchCount = reportsAudit.summary.mismatch;
  const needsDecisionCount = reportsAudit.summary.needsDecision;
  const verificationRatePct = reportsAudit.summary.verificationRatePct;

  const mismatchRatePct =
    doneToday > 0 ? Math.round((mismatchCount / doneToday) * 100) : 0;
  const costPerVerifiedCard =
    verifiedCount > 0 ? Number((todayCostUsd / verifiedCount).toFixed(2)) : null;

  const stuckCards = snapshot.cards.filter(
    (c) =>
      c.status === 'running' &&
      c.elapsedMinutes !== null &&
      c.elapsedMinutes >= silentCardThresholdMin
  );
  const stuckCount = stuckCards.length + (snapshot.loopAlerts?.length ?? 0);
  const activeOrDoneDenom = Math.max(1, snapshot.cards.length);
  const stuckRatePct = Math.round((stuckCards.length / activeOrDoneDenom) * 100);

  // Historical cycle & wait metrics from real report/session timing.
  // Missing wait data stays null (never filled with demo defaults).
  const hist = snapshot.historicalSessions ?? [];
  const cycleSamples =
    hist.length > 0
      ? hist
          .map((h) => h.cycleMinutes)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      : snapshot.cards
          .map((c) => c.elapsedMinutes)
          .filter((v): v is number => typeof v === 'number');
  const waitSamples = hist
    .map((h) => h.waitMinutes)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const avgCycleMinutes = averageOf(cycleSamples);
  const medianCycleMinutes = medianOf(cycleSamples);
  const avgWaitMinutes = averageOf(waitSamples);
  const medianWaitMinutes = medianOf(waitSamples);

  const daily = snapshot.totals.sevenDays.daily;
  const sevenDayDone = daily.reduce((acc, d) => acc + d.done, 0);
  const daysCount = Math.max(1, daily.length);
  const throughputCardsPerDay = Number((sevenDayDone / daysCount).toFixed(1));

  // Build stacked series: today's bar uses exact verified/unverified/mismatch
  // counts. Prior days use real per-day buckets when the collector supplies
  // them; only legacy/mock snapshots without buckets fall back to the old
  // snapshot-profile estimate.
  const verRatio = doneToday > 0 ? verifiedCount / doneToday : 0.7;
  const misRatio = doneToday > 0 ? mismatchCount / doneToday : 0.15;

  const dailySeries = daily.map((d, idx) => {
    const isToday = idx === daily.length - 1;
    if (isToday) {
      return {
        date: d.date,
        tokens: d.tokens,
        costUsd: d.costUsd,
        done: d.done,
        verifiedEst: verifiedCount,
        mismatchEst: mismatchCount,
        unverifiedEst: unverifiedCount,
      };
    }
    if (
      typeof d.verified === 'number' &&
      typeof d.unverified === 'number' &&
      typeof d.mismatch === 'number'
    ) {
      return {
        date: d.date,
        tokens: d.tokens,
        costUsd: d.costUsd,
        done: d.done,
        verifiedEst: d.verified,
        mismatchEst: d.mismatch,
        unverifiedEst: d.unverified,
      };
    }
    const verifiedEst = Math.round(d.done * verRatio);
    const mismatchEst = Math.min(d.done - verifiedEst, Math.round(d.done * misRatio));
    const unverifiedEst = Math.max(0, d.done - verifiedEst - mismatchEst);
    return {
      date: d.date,
      tokens: d.tokens,
      costUsd: d.costUsd,
      done: d.done,
      verifiedEst,
      mismatchEst,
      unverifiedEst,
    };
  });

  const sevenDayVerifiedSum = dailySeries.reduce((acc, d) => acc + d.verifiedEst, 0);
  const verifiedPerDayEstimate = Number((sevenDayVerifiedSum / daysCount).toFixed(1));

  // Context & compactions
  const contextPeaks =
    hist.length > 0
      ? hist
          .map((h) => h.contextPeakPct)
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      : snapshot.sessions
          .map((s) => s.contextPercent)
          .filter((v): v is number => typeof v === 'number');
  const avgContextPeakPct =
    contextPeaks.length > 0
      ? Math.round(contextPeaks.reduce((a, b) => a + b, 0) / contextPeaks.length)
      : 0;
  const totalCompactions =
    hist.length > 0
      ? hist.reduce((acc, h) => acc + (h.compactions ?? 0), 0)
      : snapshot.contextComposition?.compactionsCount ?? 0;

  // Agent mix reconciled from cards via aggregateCardsByField; model mix uses
  // buildModelBreakdown so cards without a model become an explicit unknown row.
  const byAgent = aggregateCardsByField(cardRows, 'agent');
  const byModel = buildModelBreakdown(cardRows.map((row) => row.card));
  const totalTokensForMix = Math.max(1, tokenSums.allTokens);

  const agentMix = byAgent
    .map((row) => ({
      agent: row.label,
      cards: row.cardCount,
      tokens: row.allTokens,
      costUsd: row.costUsd,
      sharePct: Math.round((row.allTokens / totalTokensForMix) * 100),
    }))
    .sort((a, b) => b.tokens - a.tokens);

  const modelMix = byModel
    .map((row) => ({
      model: row.model ?? '',
      isUnknown: row.isUnknown,
      cards: row.cardCount,
      tokens: row.allTokens,
      costUsd: row.costUsd,
      sharePct: Math.round((row.allTokens / totalTokensForMix) * 100),
    }))
    .sort((a, b) => b.tokens - a.tokens);

  const prev = snapshot.previousPeriod;
  const sevenDayTokens = snapshot.totals.sevenDays.tokens;
  const sevenDayCostUsd = snapshot.totals.sevenDays.costUsd;

  return {
    todayTokens,
    todayCostUsd,
    doneToday,
    totalToday,
    costPerCompletedCard,
    verifiedCount,
    unverifiedCount,
    mismatchCount,
    needsDecisionCount,
    verificationRatePct,
    mismatchRatePct,
    stuckCount,
    stuckRatePct,
    costPerVerifiedCard,
    throughputCardsPerDay,
    verifiedPerDayEstimate,
    avgCycleMinutes,
    medianCycleMinutes,
    avgWaitMinutes,
    medianWaitMinutes,
    avgContextPeakPct,
    totalCompactions,
    sevenDayTokens,
    sevenDayCostUsd,
    sevenDayDone,
    tokensDeltaPct: pctDelta(sevenDayTokens, prev?.prev7dTokens),
    costDeltaPct: pctDelta(sevenDayCostUsd, prev?.prev7dCostUsd),
    doneDeltaPct: pctDelta(sevenDayDone, prev?.prev7dDone),
    cycleDeltaMinutes:
      avgCycleMinutes !== null && prev
        ? Number((avgCycleMinutes - prev.prevAvgCycleMin).toFixed(1))
        : null,
    verificationRateDeltaPts: prev
      ? verificationRatePct - prev.prevVerificationRatePct
      : null,
    agentMix,
    modelMix,
    dailySeries,
    heatmap: snapshot.activityHeatmap ?? [],
    sankeyFlows: snapshot.sankeyFlows ?? [],
    quotas: snapshot.quotas ?? null,
  };
}

export function buildMetricsCsv(
  snapshot: AgentDeckSnapshot,
  summary: MetricsAnalyticsSummary
): string {
  const rows: string[] = [
    'section,metric,value',
    `kpi,today_tokens,${summary.todayTokens}`,
    `kpi,today_cost_usd,${summary.todayCostUsd.toFixed(2)}`,
    `kpi,done_today,${summary.doneToday}`,
    `kpi,verified_today,${summary.verifiedCount}`,
    `kpi,mismatch_today,${summary.mismatchCount}`,
    `kpi,verification_rate_pct,${summary.verificationRatePct}`,
    `kpi,cost_per_done_card_usd,${summary.costPerCompletedCard?.toFixed(2) ?? ''}`,
    `kpi,cost_per_verified_card_usd,${summary.costPerVerifiedCard?.toFixed(2) ?? ''}`,
    `kpi,throughput_cards_per_day,${summary.throughputCardsPerDay}`,
    `kpi,avg_cycle_minutes,${summary.avgCycleMinutes ?? ''}`,
    `kpi,avg_wait_minutes,${summary.avgWaitMinutes ?? ''}`,
    `kpi,total_compactions,${summary.totalCompactions}`,
    '',
    'date,tokens,cost_usd,done,verified,mismatch,unverified',
  ];

  for (const day of summary.dailySeries) {
    rows.push(
      `${day.date},${day.tokens},${day.costUsd.toFixed(2)},${day.done},${day.verifiedEst},${day.mismatchEst},${day.unverifiedEst}`
    );
  }

  rows.push('');
  rows.push('agent,tool,outcome,count,tokens');
  for (const edge of summary.sankeyFlows) {
    rows.push(`${edge.agent},${edge.tool},${edge.outcome},${edge.count},${edge.tokens}`);
  }

  const exportMode =
    snapshot.collectorDiagnostics?.sourceMode === 'mock' ? 'demo-readonly' : 'live-readonly';
  rows.push('');
  rows.push(`captured_at,${snapshot.health.capturedAt},${exportMode}`);

  return `\uFEFF${rows.join('\n')}`;
}

export function buildMetricsJson(
  snapshot: AgentDeckSnapshot,
  summary: MetricsAnalyticsSummary
): string {
  return JSON.stringify(
    {
      exportedAt: snapshot.health.capturedAt,
      mode:
        snapshot.collectorDiagnostics?.sourceMode === 'mock' ? 'demo-readonly' : 'live-readonly',
      reconciledTotals: {
        todayTokens: summary.todayTokens,
        todayCostUsd: summary.todayCostUsd,
        doneToday: summary.doneToday,
        verifiedCount: summary.verifiedCount,
        mismatchCount: summary.mismatchCount,
        unverifiedCount: summary.unverifiedCount,
        verificationRatePct: summary.verificationRatePct,
        costPerCompletedCard: summary.costPerCompletedCard,
        costPerVerifiedCard: summary.costPerVerifiedCard,
      },
      summary,
    },
    null,
    2
  );
}

export interface CostForecastAndAnomalies {
  dailyAvgCostUsd: number;
  projected7dCostUsd: number;
  projected30dCostUsd: number;
  dailyAvgTokens: number;
  todayVsAvgRatio: number;
  anomalies: Array<{
    id: string;
    severity: 'warning' | 'critical';
    kind: 'token-spike' | 'over-budget-card' | 'mismatch-rate' | 'loop-detected';
    titleEn: string;
    titleHe: string;
    detailEn: string;
    detailHe: string;
  }>;
}

export function computeCostForecastAndAnomalies(
  snapshot: AgentDeckSnapshot
): CostForecastAndAnomalies {
  const daily = snapshot.totals.sevenDays.daily;
  const days = Math.max(1, daily.length);
  const total7dCost = daily.reduce((acc, d) => acc + d.costUsd, 0);
  const total7dTokens = daily.reduce((acc, d) => acc + d.tokens, 0);
  const dailyAvgCostUsd = Number((total7dCost / days).toFixed(2));
  const dailyAvgTokens = Math.round(total7dTokens / days);
  const projected7dCostUsd = Number((dailyAvgCostUsd * 7).toFixed(2));
  const projected30dCostUsd = Number((dailyAvgCostUsd * 30).toFixed(2));
  const todayVsAvgRatio =
    dailyAvgTokens > 0 ? Number((snapshot.totals.today.tokens / dailyAvgTokens).toFixed(2)) : 1;

  const anomalies: CostForecastAndAnomalies['anomalies'] = [];

  if (todayVsAvgRatio >= 1.25) {
    anomalies.push({
      id: 'anom-token-spike',
      severity: todayVsAvgRatio >= 1.5 ? 'critical' : 'warning',
      kind: 'token-spike',
      titleEn: `Token burn ${todayVsAvgRatio.toFixed(2)}× above 7-day daily average`,
      titleHe: `צריכת טוקנים גבוהה פי ${todayVsAvgRatio.toFixed(2)} מממוצע 7 הימים`,
      detailEn: `Today: ${snapshot.totals.today.tokens.toLocaleString()} tokens vs 7d avg ${dailyAvgTokens.toLocaleString()}.`,
      detailHe: `היום: ${snapshot.totals.today.tokens.toLocaleString()} טוקנים מול ממוצע יומי ${dailyAvgTokens.toLocaleString()}.`,
    });
  }

  const overBudgetCards = snapshot.cards.filter((c) => {
    const maxTokens = c.budget?.maxTokens ?? null;
    if (!maxTokens || !c.tokens) return false;
    const active =
      (c.tokens.input ?? 0) + (c.tokens.output ?? 0) + (c.tokens.reasoning ?? 0);
    return active > maxTokens;
  });
  if (overBudgetCards.length > 0) {
    anomalies.push({
      id: 'anom-over-budget',
      severity: 'warning',
      kind: 'over-budget-card',
      titleEn: `${overBudgetCards.length} card(s) exceeded token budget`,
      titleHe: `${overBudgetCards.length} כרטיסים חרגו מתקציב הטוקנים`,
      detailEn: overBudgetCards.map((c) => c.title).join(', '),
      detailHe: overBudgetCards.map((c) => c.title).join(', '),
    });
  }

  const loopCount = snapshot.loopAlerts?.length ?? 0;
  if (loopCount > 0) {
    anomalies.push({
      id: 'anom-loop',
      severity: 'warning',
      kind: 'loop-detected',
      titleEn: `${loopCount} repeated tool-loop anomaly detected`,
      titleHe: `זוהתה אנומליית לולאת כלים חוזרת (${loopCount})`,
      detailEn: snapshot.loopAlerts?.[0]?.summaryEn ?? '',
      detailHe: snapshot.loopAlerts?.[0]?.summaryHe ?? '',
    });
  }

  return {
    dailyAvgCostUsd,
    projected7dCostUsd,
    projected30dCostUsd,
    dailyAvgTokens,
    todayVsAvgRatio,
    anomalies,
  };
}

