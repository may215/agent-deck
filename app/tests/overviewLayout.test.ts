import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {getVisibleAlerts, MAX_COLLAPSED_ALERTS, OverviewScreen} from '../src/screens/OverviewScreen.tsx';
import type {AgentDeckSnapshot, DeckAlert} from '../src/types/snapshot.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
const t = TRANSLATIONS.en;

function renderOverview(snapshot: AgentDeckSnapshot): string {
  return renderToStaticMarkup(
    React.createElement(OverviewScreen, {
      snapshot,
      locale: 'en',
      animationsPaused: false,
      reducedMotion: false,
      reducedQuality: false,
      onSelectCard: () => {},
      onSelectSession: () => {},
      onCopy: () => {},
      t,
    })
  );
}

function makeAlerts(count: number): DeckAlert[] {
  return Array.from({length: count}, (_, index) => ({
    id: `alert-test-${index + 1}`,
    severity: 'warning' as const,
    kind: 'unverified-done' as const,
    titleKey: 'alertUnverifiedTitle',
    cardId: `card-${index + 1}`,
    cardTitle: `Alert card ${index + 1}`,
    detail: `Done claimed without verification: alert card ${index + 1}`,
    copyText: `copy alert ${index + 1}`,
  }));
}

function makeEmptySnapshot(): AgentDeckSnapshot {
  return {
    ...structuredClone(MOCK_SNAPSHOT),
    cards: [],
    sessions: [],
    alerts: [],
    failures: [],
    hosts: [],
    lanes: [],
    historicalSessions: [],
    snapshotHistory: [],
    queueCounts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0},
    totals: {
      today: {tokens: 0, costUsd: 0, done: 0, total: 0},
      sevenDays: {tokens: 0, costUsd: 0, daily: []},
    },
    collectorDiagnostics: undefined,
  };
}

test('overview layout: alerts collapse to max 3 and expand to all', () => {
  assert.equal(MAX_COLLAPSED_ALERTS, 3);
  const alerts = makeAlerts(5);
  assert.deepEqual(
    getVisibleAlerts(alerts, false).map((a) => a.id),
    ['alert-test-1', 'alert-test-2', 'alert-test-3']
  );
  assert.equal(getVisibleAlerts(alerts, true).length, 5);

  const snapshot = {...structuredClone(MOCK_SNAPSHOT), alerts: makeAlerts(13)};
  const html = renderOverview(snapshot);
  const renderedAlerts = html.match(/data-overview-alert="alert-test-\d+"/g) ?? [];
  assert.equal(renderedAlerts.length, 3, 'only 3 alerts should render while collapsed');
  assert.ok(html.includes('data-overview-alerts-toggle="true"'));
  assert.ok(html.includes('aria-expanded="false"'));
  assert.ok(html.includes('aria-controls="overview-alerts-list"'));
  assert.ok(html.includes('Show all 13 alerts'));
  assert.ok(html.includes('data-overview-alert-count="13"'));
  assert.equal(html.includes('alert-test-4'), false);
});

test('overview layout: three or fewer alerts render all without expand toggle', () => {
  const alerts = makeAlerts(3);
  const snapshot = {...structuredClone(MOCK_SNAPSHOT), alerts};
  const html = renderOverview(snapshot);
  const renderedAlerts = html.match(/data-overview-alert="alert-test-\d+"/g) ?? [];
  assert.equal(renderedAlerts.length, 3);
  assert.equal(html.includes('data-overview-alerts-toggle'), false);

  const twoAlerts = makeAlerts(2);
  const twoHtml = renderOverview({...structuredClone(MOCK_SNAPSHOT), alerts: twoAlerts});
  assert.equal((twoHtml.match(/data-overview-alert="alert-test-\d+"/g) ?? []).length, 2);
  assert.equal(twoHtml.includes('data-overview-alerts-toggle'), false);
});

test('overview layout: counts, now-running and alerts precede comm map; alerts card stays compact', () => {
  const src = readSource('src/screens/OverviewScreen.tsx');
  const healthIndex = src.indexOf('data-overview-health="true"');
  const runningIndex = src.indexOf('data-overview-alert-count=');
  const alertsIndex = src.indexOf('data-overview-alerts="true"');
  const commIndex = src.indexOf('data-overview-comm-map="true"');
  assert.ok(healthIndex > -1 && runningIndex > -1 && alertsIndex > healthIndex && commIndex > alertsIndex);
  assert.ok(src.includes('lg:col-span-8 p-4 sm:p-5 flex flex-col gap-4'));
  assert.ok(src.includes('lg:col-span-4 p-4 sm:p-5 flex flex-col gap-3'));
  assert.ok(src.includes('visibleAlerts.map'));
  assert.equal(src.includes('alerts.map('), false);
  assert.ok(src.includes("max-h-[320px] overflow-y-auto pe-1"));
  assert.ok(src.includes('aria-expanded={alertsExpanded}'));
  assert.ok(src.includes('setAlertsExpanded((prev) => !prev)'));
});

test('overview layout: empty snapshot shows clear empty states everywhere', () => {
  const html = renderOverview(makeEmptySnapshot());
  assert.ok(html.includes('data-overview-empty="true"'));
  assert.ok(html.includes('data-overview-empty-state="running"'));
  assert.ok(html.includes('data-overview-empty-state="alerts"'));
  assert.ok(html.includes('data-overview-empty-state="outcomes"'));
  assert.ok(html.includes('data-overview-empty-state="waiting"'));
  assert.ok(html.includes('data-overview-empty-state="sessions"'));
  assert.ok(html.includes('data-overview-empty-state="hosts"'));
  assert.ok(html.includes('data-comm-empty="true"'));
  for (const text of [
    t.overviewEmptyTitle,
    t.overviewEmptyDesc,
    t.noRunningCard,
    t.noRunningCardDesc,
    t.noAlerts,
    t.noOutcomes,
    t.noWaitingCards,
    t.noOverviewSessionsTitle,
    t.noOverviewSessionsDesc,
    t.noHosts,
    t.commMapEmpty,
  ]) {
    assert.ok(html.includes(text), `empty state text missing: ${text}`);
  }
});

test('overview layout: populated snapshot keeps data and hides full-overview empty banner', () => {
  const snapshot = structuredClone(MOCK_SNAPSHOT);
  const running = snapshot.cards.find((c) => c.status === 'running');
  assert.ok(running, 'mock snapshot must include a running card');
  const html = renderOverview(snapshot);
  assert.equal(html.includes('data-overview-empty="true"'), false);
  assert.ok(html.includes(running.title));
  assert.equal(html.includes('data-overview-empty-state="running"'), false);
  assert.equal(html.includes('data-overview-empty-state="sessions"'), false);
  assert.equal(html.includes('data-comm-empty="true"'), false);
  assert.ok(html.includes('data-overview-comm-map="true"'));
});

test('overview layout: comm map scroll region is accessible and alerts copy button stays labelled', () => {
  const map = readSource('src/components/AgentCommMap.tsx');
  assert.ok(map.includes('role="region"'));
  assert.ok(map.includes('aria-label={t.commMapTitle}'));
  assert.ok(map.includes('tabIndex={0}'));
  assert.ok(map.includes('data-comm-empty="true"'));
  const overview = readSource('src/screens/OverviewScreen.tsx');
  assert.ok(overview.includes('aria-label={t.copyAlert}'));
  const keys = [
    'showAllAlerts',
    'collapseAlerts',
    'noRunningCardDesc',
    'overviewEmptyTitle',
    'overviewEmptyDesc',
    'noWaitingCards',
    'noOutcomes',
    'noOverviewSessionsTitle',
    'noOverviewSessionsDesc',
    'noSubagents',
    'noHosts',
    'commMapEmpty',
  ] as const;
  for (const key of keys) {
    assert.ok(TRANSLATIONS.he[key].trim().length > 0, `missing he key ${key}`);
    assert.ok(TRANSLATIONS.en[key].trim().length > 0, `missing en key ${key}`);
  }
});
