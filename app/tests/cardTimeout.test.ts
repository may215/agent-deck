import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {CardRuntimeMeta, getTimeoutReasonKey} from '../src/components/CardRuntime.tsx';
import {FailureTriageBadge, QueueBoardScreen} from '../src/screens/QueueBoardScreen.tsx';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {collectInboxItems, createEmptyInboxLocalState, getInboxItemCopy} from '../src/lib/needsMeInbox.ts';
import type {CardFailure, DeckCard} from '../src/types/snapshot.ts';

const SAMPLED_AT = '2026-12-31T10:00:00.000Z';

function collectorWith(cards: Array<Record<string, unknown>>, failures: Array<Record<string, unknown>> = []) {
  return {
    contractVersion: '1.0.0',
    collectorVersion: '1.4.0',
    sampledAt: SAMPLED_AT,
    stale: false,
    host: {queueDir: '/q', stopPresent: false, opencodeVersion: '2.6.7', status: null, reportCount: 0},
    queue: {counts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: cards.length}, cards},
    failures,
    alerts: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
  };
}

const BASE_CARD = {
  project: 'agent-deck',
  agent: 'builder',
  model: 'deepseek-v4.1-flash-1214',
  tokens: {input: 100, output: 20, reasoning: 5},
  costUsd: 0.01,
  lastActivityAt: '2026-12-31T09:59:30.000Z',
};

test('adapter maps runtime heartbeat/timeout/attempt fields null-safely', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWith([
    {
      ...BASE_CARD,
      id: 'run-card', title: 'Running card', status: 'running', lane: 'main',
      elapsedMinutes: 7.5,
      budget: {maxMinutes: 30, maxTokens: 5000},
      heartbeatAt: '2026-12-31T09:59:40.000Z',
      lastProgressAt: '2026-12-31T09:59:35.000Z',
      lastProgressKind: 'tokens',
      attempt: 2, maxAttempts: 3,
      timeoutReason: 'stall',
      timeoutElapsedMs: 200, timeoutLimitMs: 180,
      changedSincePrevious: 'elapsed_ms 180 -> 200 (+20)',
    },
    {
      ...BASE_CARD,
      id: 'wait-card', title: 'Waiting card', status: 'waiting', lane: 'main',
      waitingElapsedMinutes: 4,
      budget: {maxMinutes: 1, maxTokens: null},
      attempt: 2, maxAttempts: 2,
      retryNotBefore: '2026-12-31T10:05:00.000Z',
      timeoutReason: 'stall',
      timeoutElapsedMs: 'bad',
      attemptBad: 99,
    },
    {
      ...BASE_CARD,
      id: 'park-card', title: 'Parked card', status: 'parked', lane: 'main',
      budget: {maxMinutes: 1, maxTokens: null},
      needsMeReason: 'max-attempts', needsMeClassification: 'transient',
      timeoutReason: 'total-budget', timeoutElapsedMs: 240, timeoutLimitMs: 240,
      attempt: 2, maxAttempts: 2,
    },
    {
      ...BASE_CARD,
      id: 'legacy-card', title: 'Legacy card', status: 'running', lane: 'main',
      heartbeatAt: {bad: true},
      attempt: 'nope',
      timeoutReason: '',
    },
  ]));

  const byId = Object.fromEntries(snap.cards.map((c) => [c.id, c]));
  const run = byId['run-card'];
  assert.equal(run.heartbeatAt, '2026-12-31T09:59:40.000Z');
  assert.equal(run.lastProgressAt, '2026-12-31T09:59:35.000Z');
  assert.equal(run.lastProgressKind, 'tokens');
  assert.equal(run.attempt, 2);
  assert.equal(run.maxAttempts, 3);
  assert.equal(run.timeoutReason, 'stall');
  assert.equal(run.timeoutElapsedMs, 200);
  assert.equal(run.timeoutLimitMs, 180);
  assert.equal(run.changedSincePrevious, 'elapsed_ms 180 -> 200 (+20)');

  const wait = byId['wait-card'];
  assert.equal(wait.waitingElapsedMinutes, 4);
  assert.equal(wait.retryNotBefore, '2026-12-31T10:05:00.000Z');
  assert.equal(wait.timeoutElapsedMs, undefined);
  assert.equal(wait.attempt, 2);

  const park = byId['park-card'];
  assert.equal(park.needsMeReason, 'max-attempts');
  assert.equal(park.needsMeClassification, 'transient');
  assert.equal(park.timeoutReason, 'total-budget');
  assert.equal(park.timeoutElapsedMs, 240);

  const legacy = byId['legacy-card'];
  assert.equal(legacy.heartbeatAt, undefined);
  assert.equal(legacy.attempt, undefined);
  assert.equal(legacy.timeoutReason, undefined);
  assert.equal(legacy.maxAttempts, undefined);
  assert.equal(JSON.stringify(legacy).includes('undefined'), false);
});

test('timeout reason translation keys cover stall, total budget and needs-me', () => {
  assert.equal(getTimeoutReasonKey('stall'), 'timeoutReasonStall');
  assert.equal(getTimeoutReasonKey('total-budget'), 'timeoutReasonTotalBudget');
  assert.equal(getTimeoutReasonKey('max-attempts'), 'timeoutNeedsMeMaxAttempts');
  assert.equal(getTimeoutReasonKey('weird'), 'timeoutNeedsMeOther');
  assert.equal(getTimeoutReasonKey(null), 'timeoutNeedsMeOther');
  for (const key of Object.keys(TRANSLATIONS.he) as Array<keyof typeof TRANSLATIONS.he>) {
    if (key.startsWith('runtime') || key.startsWith('timeout')) {
      assert.equal(typeof TRANSLATIONS.en[key], 'string', `missing EN key ${key}`);
      assert.ok(TRANSLATIONS.he[key].length > 0 && TRANSLATIONS.en[key].length > 0);
    }
  }
});

test('deck shows elapsed, time limit, last heartbeat, attempt and timeout/needs-me for running, waiting and failed cards', () => {
  const running: DeckCard = {
    ...(MOCK_SNAPSHOT.cards[0] as DeckCard),
    id: 'run-card', title: 'Running retry card', status: 'running', lane: 'main',
    elapsedMinutes: 7.5,
    budget: {maxMinutes: 30, maxTokens: 5000},
    heartbeatAt: '2026-12-31T09:59:40.000Z',
    lastProgressAt: '2026-12-31T09:59:35.000Z',
    lastProgressKind: 'tokens',
    attempt: 2, maxAttempts: 3,
    timeoutReason: 'stall',
  };
  const waiting: DeckCard = {
    ...(MOCK_SNAPSHOT.cards[0] as DeckCard),
    id: 'wait-card', title: 'Waiting retry card', status: 'waiting', lane: 'main',
    elapsedMinutes: null,
    waitingElapsedMinutes: 4,
    budget: {maxMinutes: 1, maxTokens: null},
    attempt: 2, maxAttempts: 2,
    timeoutReason: 'stall',
    changedSincePrevious: 'elapsed_ms 150 -> 160 (+10)',
  };
  const parked: DeckCard = {
    ...(MOCK_SNAPSHOT.cards[0] as DeckCard),
    id: 'park-card', title: 'Parked timeout card', status: 'parked', lane: 'main',
    elapsedMinutes: 0.1,
    budget: {maxMinutes: 1, maxTokens: null},
    attempt: 2, maxAttempts: 2,
    timeoutReason: 'stall',
    needsMeReason: 'max-attempts',
  };
  const legacy: DeckCard = {
    ...(MOCK_SNAPSHOT.cards[0] as DeckCard),
    id: 'legacy-card', title: 'Legacy running card', status: 'running', lane: 'main',
    elapsedMinutes: null,
    budget: null,
  };
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWith([]));
  snap.cards = [running, waiting, parked, legacy];
  snap.failures = [];
  snap.health = {...snap.health, capturedAt: SAMPLED_AT, stale: false};

  const heHtml = renderToStaticMarkup(
    React.createElement(QueueBoardScreen, {
      snapshot: snap,
      locale: 'he',
      animationsPaused: true,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      t: TRANSLATIONS.he,
    })
  );
  for (const fragment of [
    'data-card-runtime="true"',
    'data-card-status="running"',
    'data-card-attempt="2"',
    'data-card-max-attempts="3"',
    'data-card-time-limit="30"',
    'data-card-timeout-reason="stall"',
    'data-card-needs-me-reason="max-attempts"',
    'זמן שעבר',
    'גבול זמן',
    'דופק אחרון',
    '09:59:40',
    '2/3',
    'סיבת timeout',
    'אין התקדמות',
    'צריך אותי',
    'מקסימום ניסיונות',
    'מה השתנה מהניסיון הקודם',
  ]) {
    assert.ok(heHtml.includes(fragment), `Hebrew deck missing: ${fragment}`);
  }
  // Waiting card shows waiting elapsed (4 min) and its own limit (1 min).
  assert.ok(heHtml.includes('~4דק׳'));
  assert.ok(heHtml.includes('1 דק׳'));

  const enHtml = renderToStaticMarkup(
    React.createElement(QueueBoardScreen, {
      snapshot: snap,
      locale: 'en',
      animationsPaused: true,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      t: TRANSLATIONS.en,
    })
  );
  for (const fragment of [
    'Elapsed',
    'Time limit',
    'Last heartbeat',
    'Timeout reason',
    'No progress (stalled)',
    'Needs me',
    'Max attempts reached',
    'Changed since previous attempt',
  ]) {
    assert.ok(enHtml.includes(fragment), `English deck missing: ${fragment}`);
  }
  assert.equal(enHtml.includes('undefined'), false);
  assert.equal(enHtml.includes('NaN'), false);

  // Legacy card still renders runtime row with safe placeholders, no crash.
  const legacyHtml = renderToStaticMarkup(
    React.createElement(CardRuntimeMeta, {card: legacy, t: TRANSLATIONS.en})
  );
  assert.ok(legacyHtml.includes('data-card-runtime="true"'));
  assert.ok(legacyHtml.includes('—'));
  assert.equal(legacyHtml.includes('NaN'), false);

  // Done cards without failure stay clean (no runtime strip).
  const doneHtml = renderToStaticMarkup(
    React.createElement(CardRuntimeMeta, {
      card: {...legacy, id: 'done-card', status: 'done'},
      failure: null,
      t: TRANSLATIONS.en,
    })
  );
  assert.equal(doneHtml, '');
});

test('failure badge + needs-me inbox surface timeout reason and changed-since evidence', () => {
  const failure: CardFailure = {
    id: 'f-timeout',
    cardId: 'f-timeout',
    title: 'Timed out twice',
    lane: 'main',
    kind: 'failed',
    reason: 'max-attempts',
    source: 'report',
    occurredAt: SAMPLED_AT,
    classification: 'transient',
    resolution: 'parked',
    attempt: 2,
    maxAttempts: 2,
    sourceCardId: 'f-timeout',
    children: [],
    evidence: {
      classification: 'transient',
      attempts: 2,
      maxAttempts: 2,
      errors: ['timeout:stall'],
      lastError: 'timeout:stall',
      lastState: 'timeout',
      reason: null,
      auditRef: 'audit-1',
      nextAttemptAt: null,
      timeoutReason: 'stall',
      elapsedMs: 150,
      limitMs: 150,
      changedSincePrevious: 'elapsed_ms 140 -> 150 (+10)',
      previousAttempt: {attempt: 1, elapsedMs: 140, limitMs: 150, reason: 'stall'},
    },
    auditEvents: {count: 2, lastEvent: 'parked', lastAt: SAMPLED_AT},
  };
  const html = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure, t: TRANSLATIONS.en})
  );
  assert.ok(html.includes('Timeout reason: No progress (stalled)'));
  const heHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure, t: TRANSLATIONS.he})
  );
  assert.ok(heHtml.includes('סיבת timeout: אין התקדמות'));

  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWith([], [{
    id: 'f-timeout',
    cardId: 'f-timeout',
    title: 'Timed out twice',
    lane: 'main',
    kind: 'failed',
    reason: 'max-attempts',
    source: 'report',
    occurredAt: SAMPLED_AT,
    classification: 'transient',
    resolution: 'parked',
    attempt: 2,
    maxAttempts: 2,
    evidence: {
      classification: 'transient', attempts: 2, max_attempts: 2, errors: ['timeout:stall'],
      last_error: 'timeout:stall', last_state: 'timeout', reason: 'max-attempts',
      audit_ref: 'audit-1', timeout_reason: 'stall', elapsed_ms: 150, limit_ms: 150,
      changed_since_previous: 'elapsed_ms 140 -> 150 (+10)',
      previous_attempt: {attempt: 1, elapsed_ms: 140, limit_ms: 150, reason: 'stall'},
    },
    auditEvents: {count: 2, lastEvent: 'parked', lastAt: SAMPLED_AT},
  }]));
  const inbox = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  const item = inbox.find((it) => it.category === 'failure');
  assert.ok(item);
  const enCopy = getInboxItemCopy(item, 'en');
  const heCopy = getInboxItemCopy(item, 'he');
  assert.ok(enCopy.detail.includes('Timeout reason: stall'));
  assert.ok(enCopy.detail.includes('Changed since previous: elapsed_ms 140 -> 150 (+10)'));
  assert.ok(heCopy.detail.includes('סיבת timeout: אין התקדמות'));
  assert.ok(heCopy.detail.includes('מה השתנה מהניסיון הקודם: elapsed_ms 140 -> 150 (+10)'));
});
