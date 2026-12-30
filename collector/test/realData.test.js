import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot, applyOutboxStatuses } from '../src/collector.js';

const now = new Date('2026-12-30T18:00:00.000Z');

async function writeJson(path, value) {
  await writeFile(path, JSON.stringify(value));
}

async function makeRealQueue() {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-real-data-'));
  await writeJson(join(dir, 'queue.json'), {
    queue_id: 'q-main',
    cards: [
      {
        id: 'card-done-verified',
        title: 'Verified report card',
        agent: 'build',
        model: { providerID: 'provider-x', id: 'model-y' },
        directory: '/work/proj-a',
        token_budget: 500000,
        timeout_minutes: 60,
      },
      {
        id: 'card-done-unverified',
        title: 'Handoff without test evidence',
        agent: 'build',
        model: 'provider-x/model-y',
        directory: '/work/proj-a',
        token_budget: 250000,
      },
      {
        id: 'card-running',
        title: 'Actually running card',
        agent: 'build',
        model: 'provider-x/model-y',
        directory: '/work/proj-b',
      },
    ],
  });
  // Batch summary is already done, but outbox-main still points at the active run.
  await writeJson(join(dir, 'queue-outbox-main.json'), {
    lane: 'main',
    queue_id: 'q-main',
    state: 'done',
    results: [
      { id: 'card-done-verified', state: 'done', outcome: 'succeeded' },
      { id: 'card-done-unverified', state: 'done', outcome: 'succeeded' },
    ],
  });
  await writeJson(join(dir, 'outbox-main.json'), {
    id: 'card-running',
    lane: 'main',
    state: 'running',
    updated_at: '2026-12-30T17:55:00.000Z',
  });
  const statusFile = join(dir, 'status.json');
  await mkdir(join(dir, 'reports'), { recursive: true });
  const reportFiles = {
    'main-card-done-verified.json': {
      id: 'card-done-verified',
      title: 'Verified report card',
      state: 'done',
      outcome: 'succeeded',
      lane: 'main',
      directory: '/work/proj-a',
      session_id: 'ses_verified',
      started_at: '2026-12-30T17:30:00.000Z',
      finished_at: '2026-12-30T17:40:00.000Z',
      tokens: { input: 1000, output: 200, reasoning: 50, cache: { read: 10000, write: 0 } },
      last_texts: ['All checks green.\n- tests: 12/12 passed, exit 0'],
      git: { branch: 'feat/x', changed_files: ['a.ts'], diff_stat: '1 file changed' },
    },
    // Duplicate copy of the same report under a different filename.
    'card-done-verified.json': {
      id: 'card-done-verified',
      title: 'Verified report card',
      state: 'done',
      outcome: 'succeeded',
      directory: '/work/proj-a',
      session_id: 'ses_verified',
      started_at: '2026-12-30T17:30:00.000Z',
      finished_at: '2026-12-30T17:40:00.000Z',
      tokens: { input: 1000, output: 200, reasoning: 50, cache: { read: 10000, write: 0 } },
      last_texts: ['All checks green.\n- tests: 12/12 passed, exit 0'],
    },
    'card-done-unverified.json': {
      id: 'card-done-unverified',
      title: 'Handoff without test evidence',
      state: 'done',
      outcome: 'succeeded',
      directory: '/work/proj-a',
      session_id: 'ses_unverified',
      started_at: '2026-12-30T16:00:00.000Z',
      finished_at: '2026-12-30T16:10:00.000Z',
      tokens: { input: 500, output: 100, reasoning: 25, cache: { read: 0, write: 0 } },
      last_texts: ['Finished the handoff without test output.'],
    },
    'side-old-budget.json': {
      id: 'old-budget-card',
      title: 'Old budget-stopped card',
      state: 'token-budget-exceeded',
      outcome: null,
      lane: 'side',
      session_id: 'ses_old',
      started_at: '2026-12-30T15:00:00.000Z',
      finished_at: '2026-12-30T15:05:00.000Z',
      tokens: { input: 200, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      last_texts: [],
    },
    'prior-day.json': {
      id: 'prior-day-card',
      title: 'Previous day verified card',
      state: 'done',
      outcome: 'succeeded',
      session_id: 'ses_prior',
      started_at: '2026-12-29T10:00:00.000Z',
      finished_at: '2026-12-29T10:20:00.000Z',
      tokens: { input: 3000, output: 400, reasoning: 100, cache: { read: 2000, write: 0 } },
      last_texts: ['Prior day tests: 8/8 passed'],
    },
  };
  for (const [name, body] of Object.entries(reportFiles)) {
    await writeJson(join(dir, 'reports', name), body);
  }
  await writeJson(statusFile, {
    info: { version: '2.4.4' },
    active: { data: { ses_running: { type: 'running' } } },
    sessions: {
      data: [
        {
          id: 'ses_verified',
          title: 'Verified report card',
          agent: 'build',
          model: { providerID: 'provider-x', id: 'model-y' },
          cost: 0.4,
          tokens: { input: 1000, output: 200, reasoning: 50, cache: { read: 10000, write: 0 } },
          time: { created: 1798651800000, updated: 1798652400000 },
          location: { directory: '/work/proj-a' },
        },
        {
          id: 'ses_unverified',
          title: 'Handoff without test evidence',
          agent: 'build',
          model: { providerID: 'provider-x', id: 'model-y' },
          cost: 0.1,
          tokens: { input: 500, output: 100, reasoning: 25, cache: { read: 0, write: 0 } },
          time: { created: 1798646400000, updated: 1798647000000 },
          location: { directory: '/work/proj-a' },
        },
      ],
    },
  });
  return { dir, statusFile };
}

test('outbox current running card wins when batch queue-outbox is already done', () => {
  const cards = [{ id: 'done' }, { id: 'running' }, { id: 'waiting' }];
  const result = applyOutboxStatuses(
    cards,
    { state: 'done', results: [{ id: 'done' }] },
    { id: 'running', state: 'running' }
  );
  assert.deepEqual(
    result.map((card) => [card.id, card.status]),
    [
      ['done', 'done'],
      ['running', 'running'],
      ['waiting', 'waiting'],
    ]
  );
});

test('real reports enrich cards with tokens, cost, verification, history, daily series, heatmap and snapshot timeline', async () => {
  const { dir, statusFile } = await makeRealQueue();
  try {
    const snap = await collectSnapshot({ queueDir: dir, statusFile, now });
    assert.deepEqual(snap.queue.counts, {
      waiting: 0,
      running: 1,
      parked: 0,
      doneToday: 2,
      totalToday: 3,
    });

    const verified = snap.queue.cards.find((card) => card.id === 'card-done-verified');
    assert.ok(verified);
    assert.equal(verified.status, 'done');
    assert.equal(verified.model, 'provider-x/model-y');
    assert.equal(verified.project, 'proj-a');
    assert.equal(verified.tokens.input, 1000);
    assert.equal(verified.tokens.cacheRead, 10000);
    assert.equal(verified.costUsd, 0.4);
    assert.equal(verified.elapsedMinutes, 10);
    assert.equal(verified.verification.status, 'verified');
    assert.equal(verified.verification.claimed, 'done');
    assert.equal(verified.verification.testsPassed, 12);
    assert.equal(verified.verification.testsTotal, 12);
    assert.match(verified.verification.evidence, /12\/12 passed/);
    assert.equal(verified.sessionId, 'ses_verified');
    assert.ok(verified.report.includes('All checks green'));

    const unverified = snap.queue.cards.find((card) => card.id === 'card-done-unverified');
    assert.ok(unverified);
    assert.equal(unverified.verification.status, 'unverified');
    assert.equal(unverified.verification.claimed, 'done');
    assert.equal(unverified.verification.evidence, null);
    assert.equal(unverified.costUsd, 0.1);
    assert.equal(unverified.tokens.cacheRead, 0);

    const running = snap.queue.cards.find((card) => card.id === 'card-running');
    assert.equal(running.status, 'running');
    assert.equal(running.tokens, undefined);
    assert.equal(running.costUsd, undefined);

    // Totals include real per-card token breakdowns (active + cache) and costs.
    const expectedTokens = 1000 + 200 + 50 + 10000 + 500 + 100 + 25;
    assert.equal(snap.totals.tokensToday, expectedTokens);
    assert.equal(snap.totals.costTodayUsd, 0.5);
    assert.equal(snap.totals.completedToday, 2);

    // 5 report files, 4 unique reports (duplicate copy deduplicated).
    assert.equal(snap.host.reportCount, 5);
    assert.equal(snap.host.reportUniqueCount, 4);

    // Daily series is real: prior day tokens/done/verified, today's buckets.
    const daily = snap.totals.sevenDays.daily;
    assert.equal(daily.length, 7);
    const today = daily[daily.length - 1];
    assert.equal(today.date, '2026-12-30');
    assert.equal(today.tokens, expectedTokens + 200);
    assert.equal(today.done, 2); // verified + unverified; the budget-stopped report is a failure, not done
    assert.equal(today.verified, 1);
    assert.equal(today.mismatch, 1);
    const prior = daily.find((day) => day.date === '2026-12-29');
    assert.ok(prior);
    assert.equal(prior.tokens, 3000 + 400 + 100 + 2000);
    assert.equal(prior.done, 1);
    assert.equal(prior.verified, 1);

    // Activity heatmap covers 7 days x 6 slots and aggregates real reports.
    assert.equal(snap.activityHeatmap.length, 42);
    const actions = snap.activityHeatmap.reduce((sum, cell) => sum + cell.actionsCount, 0);
    assert.equal(actions, 4);
    const heatTokens = snap.activityHeatmap.reduce((sum, cell) => sum + cell.tokensCount, 0);
    assert.equal(heatTokens, expectedTokens + 200 + 5500);

    // History: real sessions from reports, replay start/end from report timestamps.
    assert.equal(snap.historicalSessions.length, 4);
    const verifiedSession = snap.historicalSessions.find((item) => item.id === 'card-done-verified');
    assert.ok(verifiedSession);
    assert.equal(verifiedSession.outcome, 'verified');
    assert.equal(verifiedSession.durationMinutes, 10);
    assert.equal(verifiedSession.waitMinutes, null);
    assert.equal(verifiedSession.contextPeakPct, null);
    assert.equal(verifiedSession.toolCallsCount, null);
    assert.equal(verifiedSession.costUsd, 0.4);
    assert.equal(verifiedSession.replayEvents.length, 2);
    assert.equal(verifiedSession.replayEvents[0].kind, 'start');
    assert.equal(verifiedSession.replayEvents[1].kind, 'verify');
    assert.equal(verifiedSession.replayEvents[1].offsetMin, 10);
    const oldSession = snap.historicalSessions.find((item) => item.id === 'old-budget-card');
    assert.equal(oldSession.outcome, 'error');
    assert.equal(oldSession.replayEvents[1].kind, 'error');

    // Snapshot timeline: one point per real completed report + current point.
    assert.equal(snap.snapshotHistory.length, 3);
    assert.equal(snap.snapshotHistory[0].doneToday, 1);
    assert.equal(snap.snapshotHistory[1].doneToday, 2);
    const current = snap.snapshotHistory[snap.snapshotHistory.length - 1];
    assert.equal(current.doneToday, 2);
    assert.equal(current.totalToday, 3);
    assert.equal(current.tokensToday, expectedTokens);
    assert.equal(current.mismatchCount, 1);
    assert.equal(current.activeCards, 1);

    // Sankey uses only real card fields (agent build, source tool opencode).
    assert.ok(snap.sankeyFlows.some((edge) => edge.agent === 'build' && edge.outcome === 'verified' && edge.count === 1));
    assert.ok(snap.sankeyFlows.some((edge) => edge.agent === 'build' && edge.outcome === 'mismatch' && edge.count === 1));

    // No previous-week reports in the fixture -> no fabricated comparison period.
    assert.equal(snap.previousPeriod, undefined);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('real queue ingestion redacts secrets in report text and evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-real-redact-'));
  try {
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeJson(join(dir, 'queue.json'), {
      cards: [{ id: 'secret-card', title: 'Secret card', status: 'done' }],
    });
    await writeJson(join(dir, 'reports', 'secret-card.json'), {
      id: 'secret-card',
      title: 'Secret card api_key=supersecretvalue',
      state: 'done',
      outcome: 'succeeded',
      started_at: '2026-12-30T17:00:00.000Z',
      finished_at: '2026-12-30T17:01:00.000Z',
      tokens: { input: 10, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
      last_texts: ['tests: 1/1 passed token: abc123'],
    });
    const snap = await collectSnapshot({ queueDir: dir, now, statusFile: null });
    assert.equal(JSON.stringify(snap).includes('supersecretvalue'), false);
    assert.equal(JSON.stringify(snap).includes('abc123'), false);
    const card = snap.queue.cards[0];
    assert.equal(card.verification.status, 'verified');
    assert.ok(!card.report.includes('abc123'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
