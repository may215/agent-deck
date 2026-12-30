import assert from 'node:assert/strict';
import test from 'node:test';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {
  buildCardAnalyticsRow,
  buildTokensJson,
  reconcileSnapshotTotals,
  sumCardTokenBreakdowns,
} from '../src/lib/tokensAnalytics.ts';
import {buildReportsAudit, computeAgeMinutes, formatReportTime} from '../src/lib/reportsAudit.ts';
import {buildMetricsAnalytics, buildMetricsJson} from '../src/lib/metricsAnalytics.ts';
import {
  collectInboxItems,
  createEmptyInboxLocalState,
} from '../src/lib/needsMeInbox.ts';

const SAMPLED_AT = '2026-12-30T18:00:00.000Z';

const livePayload = {
  contractVersion: '1.0.0',
  collectorVersion: '1.1.0',
  sampledAt: SAMPLED_AT,
  stale: false,
  lanes: {
    main: {
      lane: 'main',
      queueId: 'q-main',
      counts: { waiting: 0, running: 1, parked: 0, doneToday: 2, totalToday: 3 },
      reports: 3,
      stop: { present: false },
      currentOutbox: { state: 'running' },
    },
  },
  host: {
    queueDir: '/q',
    stopPresent: false,
    opencodeVersion: '2.4.4',
    reportCount: 5,
    reportUniqueCount: 4,
    status: null,
    lanes: {
      main: {
        counts: { waiting: 0, running: 1, parked: 0, doneToday: 2, totalToday: 3 },
        reports: 3,
        stop: { present: false },
        currentOutbox: { state: 'running' },
      },
    },
  },
  queue: {
    counts: { waiting: 0, running: 1, parked: 0, doneToday: 2, totalToday: 3 },
    cards: [
      {
        id: 'card-verified',
        title: 'Verified card',
        status: 'done',
        project: 'proj-a',
        agent: 'build',
        model: 'provider-x/model-y',
        lane: 'main',
        tokens: { input: 1000, output: 200, reasoning: 50, cacheRead: 10000, cacheWrite: 0 },
        costUsd: 0.4,
        startedAt: '2026-12-30T17:30:00.000Z',
        elapsedMinutes: 10,
        lastActivityAt: '2026-12-30T17:40:00.000Z',
        report: 'All checks green.\n- tests: 12/12 passed',
        sessionId: 'ses_verified',
        verification: {
          status: 'verified',
          claimed: 'done',
          evidence: 'tests: 12/12 passed',
          testsPassed: 12,
          testsTotal: 12,
        },
      },
      {
        id: 'card-mismatch',
        title: 'Done without test evidence',
        status: 'done',
        project: 'proj-a',
        agent: 'build',
        model: 'provider-x/model-y',
        lane: 'main',
        tokens: { input: 500, output: 100, reasoning: 25, cacheRead: 0, cacheWrite: 0 },
        costUsd: 0.1,
        startedAt: '2026-12-30T16:00:00.000Z',
        elapsedMinutes: 10,
        lastActivityAt: '2026-12-30T16:10:00.000Z',
        report: 'Finished the handoff without test output.',
        sessionId: 'ses_unverified',
        verification: { status: 'unverified', claimed: 'done', evidence: null, testsPassed: null, testsTotal: null },
      },
      {
        id: 'card-running',
        title: 'Actually running card',
        status: 'running',
        project: 'proj-b',
        agent: 'build',
        model: 'provider-x/model-y',
        lane: 'main',
        tokens: null,
        costUsd: null,
        startedAt: '2026-12-30T17:55:00.000Z',
        elapsedMinutes: 5,
        lastActivityAt: '2026-12-30T17:55:00.000Z',
        report: null,
        sessionId: null,
        verification: null,
      },
    ],
  },
  sessions: [
    {
      id: 'ses_verified',
      title: 'Verified card',
      project: 'proj-a',
      agent: 'build',
      model: 'provider-x/model-y',
      status: 'idle',
      startedAt: '2026-12-30T17:30:00.000Z',
      elapsedMinutes: 10,
      lastActivity: '2026-12-30T17:40:00.000Z',
      contextPercent: null,
      tokens: { input: 1000, output: 200, reasoning: 50, cacheRead: 10000, cacheWrite: 0 },
      tokensTotal: 1250,
      costUsd: 0.4,
    },
  ],
  alerts: [],
  failures: [
    {
      id: 'parked-decision-card',
      cardId: 'parked-decision-card',
      title: 'Owner decision card',
      lane: 'main',
      kind: 'decision',
      reason: 'needs-decision',
      source: 'report',
      occurredAt: '2026-12-28T09:59:02.338Z',
      classification: 'decision',
      resolution: 'parked',
      attempt: 1,
      maxAttempts: 2,
      evidence: {
        classification: 'decision',
        attempts: 1,
        maxAttempts: 2,
        errors: ['Owner must choose A or B before retrying'],
        lastError: 'Owner must choose A or B before retrying',
        lastState: 'token-budget-exceeded',
        reason: 'needs-decision',
      },
    },
  ],
  totals: {
    tokensToday: 11875,
    costTodayUsd: 0.5,
    completedToday: 2,
    sevenDays: {
      tokens: 17475,
      costUsd: 0.5,
      daily: [
        { date: '2026-12-29', tokens: 5600, costUsd: 0, done: 1, verified: 1, unverified: 0, mismatch: 0 },
        {
          date: '2026-12-30',
          tokens: 11875,
          costUsd: 0.5,
          done: 2,
          verified: 1,
          unverified: 0,
          mismatch: 1,
        },
      ],
    },
  },
  historicalSessions: [
    {
      id: 'card-verified',
      title: 'Verified card',
      project: 'proj-a',
      agent: 'build',
      model: 'provider-x/model-y',
      startedAt: '2026-12-30T17:30:00.000Z',
      durationMinutes: 10,
      waitMinutes: null,
      cycleMinutes: 10,
      contextPeakPct: null,
      compactions: null,
      tokensTotal: 1250,
      costUsd: 0.4,
      outcome: 'verified',
      toolCallsCount: null,
      replayEvents: [
        { offsetMin: 0, time: '17:30', kind: 'start', labelEn: 'Session started', labelHe: 'הסשן החל', tool: null, contextPct: null, tokensCumulative: 0 },
        { offsetMin: 10, time: '17:40', kind: 'verify', labelEn: 'Report verified with test evidence', labelHe: 'הדוח אומת', tool: null, contextPct: null, tokensCumulative: 1250 },
      ],
    },
    {
      id: 'card-mismatch',
      title: 'Done without test evidence',
      project: 'proj-a',
      agent: 'build',
      model: 'provider-x/model-y',
      startedAt: '2026-12-30T16:00:00.000Z',
      durationMinutes: 10,
      waitMinutes: null,
      cycleMinutes: 10,
      contextPeakPct: null,
      compactions: null,
      tokensTotal: 625,
      costUsd: 0.1,
      outcome: 'mismatch',
      toolCallsCount: null,
      replayEvents: [],
    },
  ],
  snapshotHistory: [
    { id: 'report-1', capturedAt: '2026-12-30T16:10:00.000Z', doneToday: 1, totalToday: 3, tokensToday: 625, costUsdToday: 0.1, mismatchCount: 1, activeCards: 1 },
    { id: 'report-2', capturedAt: '2026-12-30T17:40:00.000Z', doneToday: 2, totalToday: 3, tokensToday: 11875, costUsdToday: 0.5, mismatchCount: 1, activeCards: 1 },
    { id: 'current-1', capturedAt: SAMPLED_AT, doneToday: 2, totalToday: 3, tokensToday: 11875, costUsdToday: 0.5, mismatchCount: 1, activeCards: 1 },
  ],
  activityHeatmap: [
    { dayIndex: 6, dayDate: '2026-12-30', slotIndex: 4, slotLabel: '16–20', actionsCount: 4, tokensCount: 17475 },
  ],
  sankeyFlows: [
    { agent: 'build', tool: 'opencode', outcome: 'verified', count: 1, tokens: 11250 },
    { agent: 'build', tool: 'opencode', outcome: 'mismatch', count: 1, tokens: 625 },
  ],
};

function liveSnapshot() {
  return reconcileSnapshotTotals(
    applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), structuredClone(livePayload))
  );
}

test('real collector payload maps card tokens/cost/verification and reconciles totals across screens', () => {
  const snap = liveSnapshot();
  const cards = snap.cards;
  assert.equal(cards.length, 3);
  const verified = cards.find((card) => card.id === 'card-verified')!;
  assert.equal(verified.tokens?.input, 1000);
  assert.equal(verified.tokens?.cacheRead, 10000);
  assert.equal(verified.costUsd, 0.4);
  assert.equal(verified.verification?.status, 'verified');
  assert.equal(verified.verification?.testsPassed, 12);
  assert.equal(verified.verification?.testsTotal, 12);
  assert.equal(verified.lastActivity, '2026-12-30T17:40:00.000Z');
  assert.equal(verified.sessionId, 'ses_verified');

  // Totals = per-card sum = token breakdown = metrics screen = 7-day today entry.
  const sums = sumCardTokenBreakdowns(cards);
  assert.equal(snap.totals.today.tokens, 11875);
  assert.equal(snap.totals.today.tokens, sums.allTokens);
  assert.equal(snap.totals.today.breakdown?.input, sums.input);
  assert.equal(snap.totals.today.breakdown?.cacheRead, 10000);
  assert.equal(snap.totals.today.costUsd, 0.5);
  const lastDaily = snap.totals.sevenDays.daily[snap.totals.sevenDays.daily.length - 1];
  assert.equal(lastDaily.tokens, snap.totals.today.tokens);
  assert.equal(lastDaily.costUsd, snap.totals.today.costUsd);
  assert.equal(lastDaily.done, snap.queueCounts.doneToday);
  assert.deepEqual(snap.queueCounts, { waiting: 0, running: 1, parked: 0, doneToday: 2, totalToday: 3 });

  const metrics = buildMetricsAnalytics(snap);
  assert.equal(metrics.todayTokens, snap.totals.today.tokens);
  assert.equal(metrics.todayCostUsd, snap.totals.today.costUsd);
  assert.equal(metrics.doneToday, snap.queueCounts.doneToday);
  assert.equal(metrics.verifiedCount, 1);
  assert.equal(metrics.mismatchCount, 1);
  assert.equal(metrics.unverifiedCount, 0);
  assert.equal(metrics.avgWaitMinutes, null, 'missing wait data must stay null, not a demo default');
  assert.equal(metrics.avgCycleMinutes, 10);
  assert.equal(metrics.dailySeries[0].verifiedEst, 1, 'prior day uses real verified bucket');
  assert.equal(metrics.dailySeries[0].done, 1);
  assert.equal(metrics.dailySeries[0].unverifiedEst, 0);
  assert.equal(metrics.dailySeries[0].mismatchEst, 0);
  assert.equal(metrics.heatmap.length, 1);
  assert.equal(metrics.sankeyFlows.length, 2);
  assert.equal(metrics.modelMix[0].model, 'provider-x/model-y');
  assert.equal(metrics.modelMix[0].tokens, 11875);
});

test('real reports audit and needs-me inbox derive only from real mismatches and parked failures', () => {
  const snap = liveSnapshot();
  const audit = buildReportsAudit(snap);
  assert.equal(audit.summary.reportsToday, 2);
  assert.equal(audit.summary.verified, 1);
  assert.equal(audit.summary.mismatch, 1);
  assert.equal(audit.summary.unverified, 0);
  assert.equal(audit.summary.needsDecision, 0);
  assert.equal(audit.summary.inProgress, 1);
  assert.equal(audit.summary.doneTotal, 2);
  assert.equal(audit.mismatchQueue.length, 1);
  assert.equal(audit.mismatchQueue[0].card.id, 'card-mismatch');
  assert.equal(audit.mismatchQueue[0].mismatchReason, 'missing-evidence');
  assert.equal(audit.mismatchQueue[0].ageMinutes, 110);
  assert.equal(formatReportTime(audit.mismatchQueue[0].reportedTime), '16:10 UTC');

  const inbox = collectInboxItems(
    snap,
    { silentCardMinutes: 20, queueEmptyAlert: true },
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  assert.equal(inbox.filter((item) => item.category === 'mismatch').length, 1);
  assert.equal(inbox.filter((item) => item.category === 'failure').length, 1);
  const parked = inbox.find((item) => item.category === 'failure')!;
  assert.equal(parked.cardId, 'parked-decision-card');
  assert.equal(parked.classification, 'decision');
  assert.equal(parked.triageState, 'parked');
  assert.equal(parked.attempts, 1);
  assert.equal(parked.maxAttempts, 2);
  assert.equal(inbox.some((item) => item.category === 'queue-empty'), false);
  assert.equal(inbox.some((item) => item.category === 'stop-file'), false);
  // No fictional demo inbox items are inherited by live snapshots.
  assert.equal(inbox.some((item) => item.id.startsWith('inbox_demo')), false);
  assert.equal(JSON.stringify(snap).includes('demo-crm'), false);
  assert.equal(JSON.stringify(snap).includes('Widget position choice'), false);
});

test('history, replay, snapshot timeline, heatmap and sankey map from real collector fields', () => {
  const snap = liveSnapshot();
  assert.equal(snap.historicalSessions?.length, 2);
  const first = snap.historicalSessions![0];
  assert.equal(first.outcome, 'verified');
  assert.equal(first.waitMinutes, null);
  assert.equal(first.costUsd, 0.4);
  assert.equal(first.replayEvents.length, 2);
  assert.equal(first.replayEvents[1].kind, 'verify');
  assert.equal(first.replayEvents[1].contextPct, null);
  assert.equal(first.replayEvents[1].tokensCumulative, 1250);
  assert.equal(snap.snapshotHistory?.length, 3);
  assert.equal(snap.snapshotHistory?.[2].doneToday, 2);
  assert.equal(snap.snapshotHistory?.[2].tokensToday, 11875);
  assert.equal(snap.activityHeatmap?.[0].actionsCount, 4);
  assert.equal(snap.sankeyFlows?.[0].outcome, 'verified');
  assert.equal(snap.previousPeriod, undefined);
});

test('live exports are labelled live-readonly and never demo-readonly', () => {
  const snap = liveSnapshot();
  const metrics = buildMetricsAnalytics(snap);
  const metricsJson = JSON.parse(buildMetricsJson(snap, metrics));
  assert.equal(metricsJson.mode, 'live-readonly');
  const tokensJson = JSON.parse(
    buildTokensJson(snap, snap.cards.map((card) => buildCardAnalyticsRow(card)))
  );
  assert.equal(tokensJson.mode, 'live-readonly');
});

test('ISO report timestamps compute age in minutes and malformed history rows are dropped', () => {
  assert.equal(computeAgeMinutes('2026-12-30T17:00:00.000Z', '2026-12-30T18:00:00.000Z'), 60);
  assert.equal(computeAgeMinutes('23:00', '2026-12-29T01:10:00Z'), 130);
  assert.equal(formatReportTime('2026-12-30T17:00:00.000Z'), '17:00 UTC');
  assert.equal(formatReportTime('23:13'), '23:13');

  const payload = structuredClone(livePayload) as Record<string, unknown>;
  payload.historicalSessions = [{ id: 'bad' }, null, ...(livePayload.historicalSessions as unknown[])];
  payload.snapshotHistory = [{ capturedAt: 'not-a-date' }, ...(livePayload.snapshotHistory as unknown[])];
  const snap = reconcileSnapshotTotals(
    applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), payload as typeof livePayload)
  );
  assert.equal(snap.historicalSessions?.length, 2);
  assert.equal(snap.snapshotHistory?.length, 3);
});
