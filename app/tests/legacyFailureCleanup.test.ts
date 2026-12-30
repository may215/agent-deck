import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {
  getFailureTriageState,
  isFailureArchived,
  isFailureAutoHandled,
  isFailureParked,
} from '../src/lib/failures.ts';
import {
  collectInboxItems,
  createEmptyInboxLocalState,
} from '../src/lib/needsMeInbox.ts';
import {FailureTriageBadge} from '../src/screens/QueueBoardScreen.tsx';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import type {CardFailure} from '../src/types/snapshot.ts';

const SAMPLED_AT = '2026-12-30T18:00:00.000Z';

function liveSnap(failures: Array<Record<string, unknown>>) {
  return applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), {
    contractVersion: '1.0.0',
    sampledAt: SAMPLED_AT,
    stale: false,
    host: {stopPresent: false, opencodeVersion: '2.6.7', lanes: null},
    queue: {counts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0}, cards: []},
    alerts: [],
    failures,
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
  });
}

test('adapter maps archived state, resolving card link and legacy flags', () => {
  const snap = liveSnap([
    {
      id: 'old-archived', cardId: 'old-archived', title: 'Old resolved',
      lane: 'main', kind: 'failed', reason: 'timeout', source: 'report',
      occurredAt: '2026-12-28T10:00:00.000Z', classification: 'transient',
      resolution: 'archived', resolvedByCardId: 'resolver-card-1',
      legacy: true, sourceVersion: 'previous',
      auditEvents: {count: 1, lastEvent: 'archived', lastAt: '2026-12-30T18:00:00.000Z'},
    },
    {
      id: 'old-parked', cardId: 'old-parked', title: 'Old decision',
      lane: 'main', kind: 'decision', reason: 'needs-decision', source: 'needs-me',
      occurredAt: '2026-12-28T10:30:00.000Z', classification: 'decision',
      resolution: 'parked', legacy: true, sourceVersion: 'previous',
      evidence: {
        classification: 'decision', attempts: 1, maxAttempts: 2,
        errors: ['owner must choose'], lastError: 'owner must choose',
        lastState: 'token-budget-exceeded', reason: 'needs-decision',
        auditRef: 'ref', nextAttemptAt: null,
      },
    },
  ]);
  const byId = Object.fromEntries((snap.failures ?? []).map((f) => [f.id, f]));
  assert.equal(byId['old-archived'].resolution, 'archived');
  assert.equal(byId['old-archived'].resolvedByCardId, 'resolver-card-1');
  assert.equal(byId['old-archived'].legacy, true);
  assert.equal(byId['old-archived'].sourceVersion, 'previous');
  assert.equal(byId['old-parked'].resolution, 'parked');
  assert.equal(byId['old-parked'].legacy, true);
});

test('SSR archived badge shows label and resolving card link', () => {
  const failure: CardFailure = {
    id: 'old-archived', cardId: 'old-archived', title: 'Old resolved',
    lane: 'main', kind: 'failed', reason: 'timeout', source: 'report',
    occurredAt: '2026-12-28T10:00:00.000Z', classification: 'transient',
    resolution: 'archived', resolvedByCardId: 'resolver-card-1',
    children: [], evidence: null,
  };
  const html = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure, t: TRANSLATIONS.he})
  );
  assert.ok(html.includes('data-failure-triage-state="archived"'));
  assert.ok(html.includes('מאורכב'));
  assert.ok(html.includes('נפתר בכרטיס: resolver-card-1'));
  const htmlEn = renderToStaticMarkup(
    React.createElement(FailureTriageBadge, {failure, t: TRANSLATIONS.en})
  );
  assert.ok(htmlEn.includes('Archived'));
  assert.ok(htmlEn.includes('Resolved by card: resolver-card-1'));
});

test('state helpers treat archived as not parked and not auto-handled', () => {
  const base: CardFailure = {
    id: 'x', cardId: 'x', title: 'X', lane: 'main', kind: 'failed',
    reason: 'timeout', source: 'report', occurredAt: null,
  };
  const archived: CardFailure = {...base, resolution: 'archived'};
  assert.equal(getFailureTriageState(archived), 'archived');
  assert.equal(isFailureArchived(archived), true);
  assert.equal(isFailureParked(archived), false);
  assert.equal(isFailureAutoHandled(archived), false);
});

test('needs-me inbox includes explicitly parked legacy failure even when old date, excludes archived', () => {
  const snap = liveSnap([
    {
      id: 'old-parked', cardId: 'old-parked', title: 'Old decision',
      lane: 'main', kind: 'decision', reason: 'needs-decision', source: 'needs-me',
      occurredAt: '2026-12-28T10:30:00.000Z', classification: 'decision',
      resolution: 'parked', legacy: true,
      evidence: {
        classification: 'decision', attempts: 1, maxAttempts: 2,
        errors: ['owner must choose'], lastError: 'owner must choose',
        lastState: 'token-budget-exceeded', reason: 'needs-decision',
        auditRef: 'ref', nextAttemptAt: null,
      },
    },
    {
      id: 'old-archived', cardId: 'old-archived', title: 'Old resolved',
      lane: 'main', kind: 'failed', reason: 'timeout', source: 'report',
      occurredAt: '2026-12-30T17:00:00.000Z', classification: 'transient',
      resolution: 'archived', resolvedByCardId: 'resolver-card-1',
    },
    {
      id: 'old-retrying', cardId: 'old-retrying', title: 'Old retry',
      lane: 'main', kind: 'failed', reason: 'timeout', source: 'report',
      occurredAt: '2026-12-30T17:00:00.000Z', classification: 'transient',
      resolution: 'retrying', attempt: 2, maxAttempts: 2,
    },
  ]);
  const items = collectInboxItems(
    snap,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    createEmptyInboxLocalState(),
    Date.parse(SAMPLED_AT)
  );
  const failures = items.filter((i) => i.category === 'failure');
  assert.deepEqual(failures.map((i) => i.id), ['inbox-failure-old-parked']);
  assert.equal(failures[0].classification, 'decision');
  assert.equal(failures[0].triageState, 'parked');
});
