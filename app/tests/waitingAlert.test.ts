import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import type {CollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {OverviewScreen} from '../src/screens/OverviewScreen.tsx';
import type {AgentDeckSnapshot} from '../src/types/snapshot.ts';

const collector = {
  contractVersion: '1.0.0',
  sampledAt: '2026-12-30T10:00:00.000Z',
  stale: false,
  lanes: {
    side: {
      lane: 'side', queueId: 'q-side', counts: {waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1},
      reports: 0, stop: {present: false}, currentOutbox: {state: 'idle'},
    },
  },
  host: {stopPresent: false, opencodeVersion: '2.4.4'},
  queue: {
    counts: {waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1},
    cards: [{
      id: 'wait-11m', title: 'Waiting card', status: 'waiting', lane: 'side', project: 'proj',
      waitingReason: 'directory_locked', waitingSince: '2026-12-30T09:49:00.000Z',
      waitingBlockedBy: {lane: 'main', card_id: 'holder-card'}, waitingAlert: true,
    }],
  },
  alerts: [{
    id: 'waiting-stuck-wait-11m', severity: 'warning', kind: 'waiting-stuck', cardId: 'wait-11m', lane: 'side',
    message: 'Waiting 11m without a run: Waiting card (directory_locked held_by main/holder-card)',
    reason: 'directory_locked', waitedMinutes: 11,
  }],
  failures: [],
  sessions: [],
  totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
} as unknown as CollectorSnapshot;

function renderOverview(snapshot: AgentDeckSnapshot, locale: 'he' | 'en'): string {
  return renderToStaticMarkup(React.createElement(OverviewScreen, {
    snapshot,
    locale,
    animationsPaused: false,
    reducedMotion: false,
    reducedQuality: false,
    onSelectCard: () => {},
    onSelectSession: () => {},
    onCopy: () => {},
    t: TRANSLATIONS[locale],
  }));
}

test('collector waiting-stuck alert is mapped and shown with localized title and reason', () => {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collector);
  const alert = snap.alerts.find((a) => a.id === 'waiting-stuck-wait-11m');
  assert.ok(alert, 'waiting-stuck alert should survive adapter mapping');
  assert.equal(alert.kind, 'waiting-stuck');
  assert.ok(alert.detail?.includes('directory_locked held_by main/holder-card'));
  const en = renderOverview(snap, 'en');
  assert.ok(en.includes('data-overview-alert="waiting-stuck-wait-11m"'));
  assert.ok(en.includes(TRANSLATIONS.en.alertWaitingTitle));
  assert.ok(en.includes('directory_locked held_by main/holder-card'));
  const he = renderOverview(snap, 'he');
  assert.ok(he.includes(TRANSLATIONS.he.alertWaitingTitle));
  assert.notEqual(TRANSLATIONS.he.alertWaitingTitle, TRANSLATIONS.en.alertWaitingTitle);
});
