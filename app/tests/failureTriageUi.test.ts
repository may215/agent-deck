import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {
  filterFailures,
  getFailureClassificationTranslationKey,
  getFailureKindTranslationKey,
  getFailureTriageState,
  isFailureAutoHandled,
  isFailureParked,
} from '../src/lib/failures.ts';
import {
  collectInboxItems,
  createEmptyInboxLocalState,
  getInboxItemCopy,
} from '../src/lib/needsMeInbox.ts';
import {FailureTriageBadge} from '../src/screens/QueueBoardScreen.tsx';
import {QueueBoardScreen} from '../src/screens/QueueBoardScreen.tsx';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import type {CardFailure} from '../src/types/snapshot.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
const SAMPLED_AT = '2026-12-30T18:00:00.000Z';

const RETRYING = {
  id: 'f-retry',
  cardId: 'f-retry',
  title: 'Retry card',
  lane: 'main',
  kind: 'failed',
  reason: 'timeout',
  source: 'outbox',
  occurredAt: '2026-12-30T17:00:00.000Z',
  classification: 'transient',
  resolution: 'retrying',
  attempt: 2,
  maxAttempts: 3,
  nextAttemptAt: '2026-12-30T17:05:00.000Z',
  sourceCardId: 'f-retry',
  children: [],
  evidence: {
    classification: 'transient',
    attempts: 2,
    maxAttempts: 3,
    errors: ['network timeout'],
    lastError: 'network timeout',
    lastState: 'failed',
    reason: 'timeout',
    auditRef: 'audit-retry-1',
    nextAttemptAt: '2026-12-30T17:05:00.000Z',
  },
  auditEvents: {count: 2, lastEvent: 'retried', lastAt: '2026-12-30T17:00:00.000Z'},
};

const SPLIT = {
  id: 'card-s',
  cardId: 'card-s',
  title: 'Budget split parent',
  lane: 'main',
  kind: 'budget',
  reason: 'budget-split',
  source: 'report',
  occurredAt: '2026-12-30T16:30:00.000Z',
  classification: 'budget',
  resolution: 'split',
  attempt: 1,
  maxAttempts: 2,
  nextAttemptAt: null,
  sourceCardId: 'card-s',
  children: ['card-s-s1', 'card-s-s2'],
  evidence: {
    classification: 'budget',
    attempts: 1,
    maxAttempts: 2,
    errors: [],
    lastError: 'token-budget-exceeded',
    lastState: 'failed',
    reason: 'budget-split',
    auditRef: 'audit-split-1',
    nextAttemptAt: null,
  },
  auditEvents: {count: 3, lastEvent: 'split', lastAt: '2026-12-30T16:30:00.000Z'},
};

const REQUEUED = {
  id: 'card-s-s1',
  cardId: 'card-s-s1',
  title: 'Split child one',
  lane: 'main',
  kind: 'budget',
  reason: 'budget-split-child',
  source: 'report',
  occurredAt: '2026-12-30T16:31:00.000Z',
  classification: 'budget',
  resolution: 'requeued',
  sourceCardId: 'card-s',
  children: [],
  evidence: null,
  auditEvents: {count: 1, lastEvent: 'split-child', lastAt: '2026-12-30T16:31:00.000Z'},
};

const PARKED_DECISION = {
  id: 'f-decision',
  cardId: 'f-decision',
  title: 'Choose a database',
  lane: 'side',
  kind: 'decision',
  reason: 'needs-decision',
  source: 'report',
  occurredAt: '2026-12-30T16:45:00.000Z',
  classification: 'decision',
  resolution: 'parked',
  attempt: 1,
  maxAttempts: 2,
  nextAttemptAt: null,
  sourceCardId: 'f-decision',
  children: [],
  evidence: {
    classification: 'decision',
    attempts: 1,
    maxAttempts: 2,
    errors: ['needs-decision'],
    lastError: 'choose A or B',
    lastState: 'failed',
    reason: 'needs-decision',
    auditRef: 'audit-park-1',
    nextAttemptAt: null,
  },
  auditEvents: {count: 1, lastEvent: 'parked', lastAt: '2026-12-30T16:45:00.000Z'},
};

const PARKED_ERROR = {
  id: 'f-error',
  cardId: 'f-error',
  title: 'Crash on boot',
  lane: 'main',
  kind: 'error',
  reason: 'boom',
  source: 'outbox',
  occurredAt: '2026-12-30T16:50:00.000Z',
  classification: 'error',
  resolution: 'parked',
  attempt: 2,
  maxAttempts: 2,
  sourceCardId: 'f-error',
  children: [],
  evidence: {
    classification: 'error',
    attempts: 2,
    maxAttempts: 2,
    errors: ['boom'],
    lastError: 'boom',
    lastState: 'error',
    reason: 'boom',
    auditRef: 'audit-park-2',
    nextAttemptAt: null,
  },
  auditEvents: {count: 2, lastEvent: 'parked', lastAt: '2026-12-30T16:50:00.000Z'},
};

const LEGACY_BUDGET = {
  id: 'legacy-budget',
  cardId: 'legacy-budget',
  title: 'Legacy budget',
  lane: 'main',
  kind: 'budget',
  reason: 'token-budget-exceeded',
  source: 'report',
  occurredAt: '2026-12-30T12:00:00.000Z',
};

const LEGACY_ERROR = {
  id: 'legacy-error',
  cardId: 'legacy-error',
  title: 'Legacy error',
  lane: 'main',
  kind: 'error',
  reason: 'error',
  source: 'outbox',
  occurredAt: '2026-12-30T12:05:00.000Z',
};

function makeCollector(failures: Array<Record<string, unknown>> = []) {
  return {
    contractVersion: '1.0.0',
    sampledAt: SAMPLED_AT,
    stale: false,
    host: {stopPresent: false, opencodeVersion: '2.6.7', lanes: null},
    queue: {
      counts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0},
      cards: [],
    },
    alerts: [],
    failures,
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
  };
}

function liveSnap(failures: Array<Record<string, unknown>> = []) {
  return applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), makeCollector(failures));
}

function allFailures() {
  const snap = liveSnap([
    RETRYING,
    SPLIT,
    REQUEUED,
    PARKED_DECISION,
    PARKED_ERROR,
    LEGACY_BUDGET,
    LEGACY_ERROR,
  ]);
  return snap.failures ?? [];
}

test('adapter maps additive triage fields and keeps legacy failures unchanged', () => {
  const failures = allFailures();
  const byId = Object.fromEntries(failures.map((f) => [f.id, f]));

  const retry = byId['f-retry'];
  assert.equal(retry.kind, 'failed');
  assert.equal(retry.classification, 'transient');
  assert.equal(retry.resolution, 'retrying');
  assert.equal(retry.attempt, 2);
  assert.equal(retry.maxAttempts, 3);
  assert.equal(retry.nextAttemptAt, '2026-12-30T17:05:00.000Z');
  assert.equal(retry.sourceCardId, 'f-retry');
  assert.deepEqual(retry.children, []);
  assert.equal(retry.evidence?.lastError, 'network timeout');
  assert.deepEqual(retry.evidence?.errors, ['network timeout']);
  assert.deepEqual(retry.auditEvents, {
    count: 2,
    lastEvent: 'retried',
    lastAt: '2026-12-30T17:00:00.000Z',
  });

  const split = byId['card-s'];
  assert.equal(split.classification, 'budget');
  assert.equal(split.resolution, 'split');
  assert.deepEqual(split.children, ['card-s-s1', 'card-s-s2']);

  const requeued = byId['card-s-s1'];
  assert.equal(requeued.resolution, 'requeued');
  assert.equal(requeued.sourceCardId, 'card-s');
  assert.equal(requeued.evidence, null);

  const decision = byId['f-decision'];
  assert.equal(decision.kind, 'decision');
  assert.equal(decision.classification, 'decision');
  assert.equal(decision.resolution, 'parked');

  const error = byId['f-error'];
  assert.equal(error.kind, 'error');
  assert.equal(error.resolution, 'parked');

  // Legacy failures keep their exact original shape (no triage keys attached).
  assert.deepEqual(byId['legacy-budget'], {
    id: 'legacy-budget',
    cardId: 'legacy-budget',
    title: 'Legacy budget',
    lane: 'main',
    kind: 'budget',
    reason: 'token-budget-exceeded',
    source: 'report',
    occurredAt: '2026-12-30T12:00:00.000Z',
    project: null,
    reportFile: null,
  });
  assert.equal('classification' in byId['legacy-budget'], false);
  assert.equal('resolution' in byId['legacy-budget'], false);
  assert.equal('evidence' in byId['legacy-budget'], false);
  assert.equal('auditEvents' in byId['legacy-budget'], false);
});

test('adapter triage mapping is null-safe for malformed triage payloads', () => {
  const snap = liveSnap([
    {
      id: 'garbage',
      cardId: 'garbage',
      title: 'Garbage triage',
      lane: 'main',
      kind: 'error',
      reason: 'boom',
      source: 'report',
      occurredAt: '2026-12-30T15:00:00.000Z',
      classification: 42,
      resolution: 'weird-state',
      attempt: 'two',
      maxAttempts: -4,
      nextAttemptAt: {nope: true},
      sourceCardId: ['x'],
      children: [1, null, 'ok-child', '', '  '],
      evidence: {
        classification: 'not-a-class',
        attempts: -1,
        maxAttempts: Infinity,
        errors: [1, null, '  ', 'real error'],
        lastError: 9,
        lastState: {x: 1},
        reason: null,
        auditRef: false,
        nextAttemptAt: [],
      },
      auditEvents: {count: 'many', lastEvent: 7, lastAt: {}},
    },
  ]);
  const f = snap.failures?.find((x) => x.id === 'garbage');
  assert.ok(f, 'failure still mapped');
  // children / evidence / auditEvents are objects/arrays -> triage block attached safely
  assert.equal(f.classification, null);
  assert.equal(f.resolution, null);
  assert.equal(f.attempt, null);
  assert.equal(f.maxAttempts, null);
  assert.equal(f.nextAttemptAt, null);
  assert.equal(f.sourceCardId, null);
  assert.deepEqual(f.children, ['ok-child']);
  assert.deepEqual(f.evidence, {
    classification: null,
    attempts: null,
    maxAttempts: null,
    errors: ['real error'],
    lastError: null,
    lastState: null,
    reason: null,
    auditRef: null,
    nextAttemptAt: null,
  });
  assert.deepEqual(f.auditEvents, {count: 0, lastEvent: null, lastAt: null});

  // Fully absent triage (no triage keys at all) -> untouched legacy object.
  const plain = liveSnap([LEGACY_ERROR]).failures?.[0];
  assert.deepEqual(plain, {
    id: 'legacy-error',
    cardId: 'legacy-error',
    title: 'Legacy error',
    lane: 'main',
    kind: 'error',
    reason: 'error',
    source: 'outbox',
    occurredAt: '2026-12-30T12:05:00.000Z',
    project: null,
    reportFile: null,
  });

  // Unknown classification falls back to existing kind label.
  assert.equal(getFailureKindTranslationKey('error'), 'failureKindError');
  assert.equal(getFailureClassificationTranslationKey(null), null);
});

test('classification labels HE/EN for decision and transient with exact parity', () => {
  assert.equal(getFailureKindTranslationKey('budget'), 'failureKindBudget');
  assert.equal(getFailureKindTranslationKey('error'), 'failureKindError');
  assert.equal(getFailureKindTranslationKey('failed'), 'failureKindFailed');
  assert.equal(getFailureKindTranslationKey('decision'), 'failureKindDecision');
  assert.equal(getFailureKindTranslationKey('transient'), 'failureKindTransient');
  assert.equal(getFailureClassificationTranslationKey('decision'), 'failureKindDecision');
  assert.equal(getFailureClassificationTranslationKey('transient'), 'failureKindTransient');

  assert.equal(TRANSLATIONS.he.failureKindDecision, 'דורש החלטה');
  assert.equal(TRANSLATIONS.en.failureKindDecision, 'Decision needed');
  assert.equal(TRANSLATIONS.he.failureKindTransient, 'תקלה זמנית');
  assert.equal(TRANSLATIONS.en.failureKindTransient, 'Transient failure');

  const newKeys = [
    'failureKindDecision',
    'failureKindTransient',
    'failureTriageLabel',
    'failureTriageRetrying',
    'failureTriageRequeued',
    'failureTriageSplit',
    'failureTriageParked',
    'failureTriageAttempt',
    'failureTriageAttempts',
    'failureTriageNextAttempt',
    'failureTriageChildren',
    'failureTriageClassification',
    'failureTriageEvidence',
  ] as const;
  for (const key of newKeys) {
    assert.ok(TRANSLATIONS.he[key].trim().length > 0, `missing HE ${key}`);
    assert.ok(TRANSLATIONS.en[key].trim().length > 0, `missing EN ${key}`);
  }
  // Full dictionary parity stays exact.
  assert.deepEqual(
    Object.keys(TRANSLATIONS.he).sort(),
    Object.keys(TRANSLATIONS.en).sort()
  );
});

test('failure search/filter includes triage state, classification and children', () => {
  const failures = allFailures();
  const ids = (q: string) => filterFailures(failures, {searchQuery: q}).map((f) => f.id).sort();

  assert.deepEqual(ids('retrying'), ['f-retry']);
  assert.ok(ids('split').includes('card-s'));
  assert.ok(ids('requeued').includes('card-s-s1'));
  assert.ok(ids('parked').includes('f-decision'));
  assert.ok(ids('parked').includes('f-error'));
  assert.deepEqual(ids('needs-decision'), ['f-decision']);
  assert.ok(ids('card-s-s2').includes('card-s'));
  assert.ok(ids('transient').includes('f-retry'));
  assert.ok(ids('decision').includes('f-decision'));
  assert.deepEqual(ids('legacy budget'), ['legacy-budget']);
  // Lane filter still excludes other lanes.
  assert.deepEqual(
    filterFailures(failures, {searchQuery: 'parked', laneFilter: 'side'}).map((f) => f.id),
    ['f-decision']
  );
});

test('SSR: failures column badge renders each triage state with accessible text', () => {
  const failures = allFailures();
  const byId = Object.fromEntries(failures.map((f) => [f.id, f]));

  const retryHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['f-retry'], t: TRANSLATIONS.en})
  );
  assert.ok(retryHtml.includes('data-failure-triage-state="retrying"'));
  assert.ok(retryHtml.includes('Retrying'));
  assert.ok(retryHtml.includes('Attempt 2/3'));
  assert.ok(retryHtml.includes('Next attempt: 2026-12-30 17:05'));
  assert.ok(retryHtml.includes('aria-label="Retrying: Attempt 2/3 · Next attempt: 2026-12-30 17:05"'));

  const retryHe = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['f-retry'], t: TRANSLATIONS.he})
  );
  assert.ok(retryHe.includes('ניסיון חוזר'));
  assert.ok(retryHe.includes('ניסיון 2/3'));
  assert.ok(retryHe.includes('ניסיון הבא'));

  const splitHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['card-s'], t: TRANSLATIONS.en})
  );
  assert.ok(splitHtml.includes('data-failure-triage-state="split"'));
  assert.ok(splitHtml.includes('Split'));
  assert.ok(splitHtml.includes('Children: 2'));
  assert.ok(splitHtml.includes('aria-label="Split: Children: 2"'));

  const requeuedHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['card-s-s1'], t: TRANSLATIONS.en})
  );
  assert.ok(requeuedHtml.includes('data-failure-triage-state="requeued"'));
  assert.ok(requeuedHtml.includes('Requeued'));
  assert.ok(requeuedHtml.includes('Children: 0'));
  assert.ok(requeuedHtml.includes('aria-label="Requeued: Children: 0"'));

  const parkedHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['f-decision'], t: TRANSLATIONS.en})
  );
  assert.ok(parkedHtml.includes('data-failure-triage-state="parked"'));
  assert.ok(parkedHtml.includes('Parked — needs me'));
  assert.ok(parkedHtml.includes('Classification: Decision needed'));
  assert.ok(parkedHtml.includes('Attempts: 1/2'));
  assert.ok(parkedHtml.includes('Evidence: choose A or B'));
  assert.ok(parkedHtml.includes('aria-label="Parked — needs me: Classification: Decision needed'));

  const parkedErrorHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['f-error'], t: TRANSLATIONS.en})
  );
  assert.ok(parkedErrorHtml.includes('Classification: Error'));
  assert.ok(parkedErrorHtml.includes('Attempts: 2/2'));
  assert.ok(parkedErrorHtml.includes('Evidence: boom'));

  const parkedHe = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['f-decision'], t: TRANSLATIONS.he})
  );
  assert.ok(parkedHe.includes('חונה — צריך אותי'));
  assert.ok(parkedHe.includes('סיווג: דורש החלטה'));
  assert.ok(parkedHe.includes('ניסיונות: 1/2'));
  assert.ok(parkedHe.includes('ראיות: choose A or B'));

  // Legacy failures render no badge at all (no empty badge, no undefined).
  const legacyHtml = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure: byId['legacy-budget'], t: TRANSLATIONS.en})
  );
  assert.equal(legacyHtml, '');
  assert.equal(byId['legacy-budget'].resolution, undefined);
  assert.equal(getFailureTriageState(byId['legacy-budget']), null);
});

test('SSR: queue board failures column renders triage badges for all states and legacy untouched', () => {
  const snap = liveSnap([
    RETRYING,
    SPLIT,
    REQUEUED,
    PARKED_DECISION,
    PARKED_ERROR,
    LEGACY_BUDGET,
    LEGACY_ERROR,
  ]);
  const html = renderToStaticMarkup(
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
  // Visible labels are real text (not color-only) and badges carry data attributes.
  assert.equal(html.split('data-failure-triage-state="retrying"').length - 1, 1);
  assert.equal(html.split('data-failure-triage-state="split"').length - 1, 1);
  assert.equal(html.split('data-failure-triage-state="requeued"').length - 1, 1);
  assert.equal(html.split('data-failure-triage-state="parked"').length - 1, 2);
  assert.ok(html.includes('Retrying'));
  assert.ok(html.includes('Attempt 2/3'));
  assert.ok(html.includes('Next attempt: 2026-12-30 17:05'));
  assert.ok(html.includes('Children: 2'));
  assert.ok(html.includes('Parked — needs me'));
  assert.ok(html.includes('Classification: Decision needed'));
  assert.ok(html.includes('Evidence: choose A or B'));
  // Legacy failures still render, with kind labels and no badge/undefined.
  assert.ok(html.includes('Legacy budget'));
  assert.ok(html.includes('Legacy error'));
  assert.equal(html.includes('undefined'), false);
  assert.equal(html.includes('NaN'), false);

  const boardSource = readSource('src/screens/QueueBoardScreen.tsx');
  assert.ok(boardSource.includes('data-failure-triage-state={state}'));
  assert.ok(boardSource.includes('<FailureTriageBadge failure={failure} t={t} />'));
});

test('needs-me inbox: parked failures appear with classification+evidence, retrying stays out', () => {
  const snap = liveSnap([
    RETRYING,
    SPLIT,
    REQUEUED,
    PARKED_DECISION,
    PARKED_ERROR,
    LEGACY_BUDGET,
    LEGACY_ERROR,
  ]);
  const items = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  const failureItems = items.filter((i) => i.category === 'failure');
  const byCard = Object.fromEntries(failureItems.map((i) => [i.cardId, i]));

  // Retrying and auto-requeued/split failures are not parked needs-me items.
  assert.equal(byCard['f-retry'], undefined);
  assert.equal(byCard['card-s'], undefined);
  assert.equal(byCard['card-s-s1'], undefined);

  const decision = byCard['f-decision'];
  assert.ok(decision, 'parked decision failure is in inbox');
  assert.equal(decision.classification, 'decision');
  assert.equal(decision.triageState, 'parked');
  assert.equal(decision.attempts, 1);
  assert.equal(decision.maxAttempts, 2);
  assert.equal(decision.evidence, 'choose A or B');
  assert.equal(decision.lane, 'side');
  assert.ok(decision.titleEn.includes('Decision needed'));
  assert.ok(decision.titleEn.includes('Choose a database'));
  assert.ok(decision.detailEn.includes('Classification: Decision needed'));
  assert.ok(decision.detailEn.includes('Attempts: 1/2'));
  assert.ok(decision.detailEn.includes('Evidence: choose A or B'));
  const decisionHe = getInboxItemCopy(decision, 'he');
  assert.ok(decisionHe.title.includes('דורש החלטה'));
  assert.ok(decisionHe.detail.includes('סיווג: דורש החלטה'));
  assert.ok(decisionHe.detail.includes('ניסיונות: 1/2'));
  assert.ok(decisionHe.detail.includes('ראיות: choose A or B'));

  const parkedError = byCard['f-error'];
  assert.ok(parkedError, 'parked error failure is in inbox');
  assert.equal(parkedError.classification, 'error');
  assert.equal(parkedError.triageState, 'parked');
  assert.ok(parkedError.detailEn.includes('Attempts: 2/2'));
  assert.ok(parkedError.detailEn.includes('Evidence: boom'));

  // Legacy failures keep their exact previous inbox shape/copy.
  const legacy = byCard['legacy-budget'];
  assert.ok(legacy);
  assert.equal(legacy.titleEn, 'Budget stopped: Legacy budget (main lane)');
  assert.equal(legacy.detailEn, 'Reason: token-budget-exceeded · source: report');
  assert.equal('triageState' in legacy, false);
  assert.equal('evidence' in legacy, false);
  assert.equal('classification' in legacy, false);
  const legacyError = byCard['legacy-error'];
  assert.ok(legacyError);
  assert.equal(legacyError.titleEn, 'Error: Legacy error (main lane)');
});

test('triage helpers classify parked vs auto-handled and ignore unknown states', () => {
  const legacy: CardFailure = {
    id: 'l',
    cardId: 'l',
    title: 'Legacy',
    lane: null,
    kind: 'failed',
    reason: 'timeout',
    source: 'report',
    occurredAt: null,
  };
  assert.equal(getFailureTriageState(legacy), null);
  assert.equal(isFailureParked(legacy), false);
  assert.equal(isFailureAutoHandled(legacy), false);

  const parked = {...legacy, resolution: 'parked' as const};
  assert.equal(isFailureParked(parked), true);
  assert.equal(isFailureAutoHandled(parked), false);

  const retrying = {...legacy, resolution: 'retrying' as const};
  assert.equal(isFailureParked(retrying), false);
  assert.equal(isFailureAutoHandled(retrying), true);

  const unknown = {...legacy, resolution: 'bogus' as unknown as 'parked'};
  assert.equal(getFailureTriageState(unknown), null);
  assert.equal(isFailureParked(unknown), false);
  assert.equal(isFailureAutoHandled(unknown), false);
});
