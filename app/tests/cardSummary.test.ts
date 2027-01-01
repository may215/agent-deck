import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot, mapCardSummary} from '../src/lib/collectorAdapter.ts';
import {CardSummaryPanel, getCardSummaryData} from '../src/components/CardSummary.tsx';
import {CardDetailDrawer} from '../src/components/CardDetailDrawer.tsx';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {APP_VERSION} from '../src/config/version.ts';
import type {DeckCard} from '../src/types/snapshot.ts';

const SAMPLED_AT = '2026-12-31T15:00:00.000Z';

function collectorWith(cards: Array<Record<string, unknown>>) {
  return {
    contractVersion: '1.0.0',
    collectorVersion: '1.5.0',
    sampledAt: SAMPLED_AT,
    stale: false,
    host: {queueDir: '/q', stopPresent: false, opencodeVersion: '2.6.7', status: null, reportCount: 0},
    queue: {counts: {waiting: 0, running: 0, parked: 0, doneToday: cards.length, totalToday: cards.length}, cards},
    failures: [],
    alerts: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
  };
}

const SUMMARY = {
  version: 1,
  cardId: 'card-summary',
  state: 'done',
  compact: 'card card-summary · done · git 1 commit/1 uncommitted · verification verified (12/12 passed) · overlaps 1 · watchdog 1',
  git: {
    available: true,
    repoRoot: '/repo',
    branch: 'agent-deck/card-summary',
    head: 'abc1234',
    base: '0000000',
    commits: [{sha: 'abc1234', subject: 'feat: compact summary work'}],
    uncommitted: [' M src/dirty.ts'],
    uncommittedCount: 1,
    changedFiles: [{path: 'src/dirty.ts', status: 'modified', additions: 2, deletions: 1}],
    additions: 2,
    deletions: 1,
  },
  verification: {
    status: 'verified',
    ok: true,
    verified: true,
    receiptsCount: 1,
    passedReceipts: 1,
    failedReceipts: 0,
    passed: 12,
    failed: 0,
    total: 12,
    evidence: 'test: node --test (12/12 passed)',
    receipts: [{
      kind: 'test', command: 'node --test tests/*.test.ts', ok: true, exitCode: 0, passed: 12, failed: 0, total: 12,
    }],
  },
  overlaps: [{
    path: 'src/shared.ts', withCard: 'side-card', withLane: 'side', withWorkdir: '/wt/side', withBranch: 'agent-deck/side',
  }],
  watchdog: {
    warnings: [
      {code: 'stall', message: 'no events for 120s (warn threshold 90s)', at: '2026-12-31T14:59:00.000Z', observedMs: 120000, thresholdMs: 90000},
      {code: 'repeated_failure', message: '4 consecutive failures on bash:npm test', at: '2026-12-31T14:59:10.000Z', observed: 4, threshold: 4},
    ],
  },
  worktree: {path: '/wt/card-summary', branch: 'agent-deck/card-summary', baseSha: '0000000', created: true, cleanup: null},
  verifiedDone: true,
};

test('adapter maps compact summary, receipts, overlaps and watchdog warnings null-safely', () => {
  const snapshot = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWith([
    {
      id: 'card-summary',
      title: 'Summary card',
      status: 'done',
      lane: 'main',
      project: 'agent-deck',
      verification: {
        status: 'verified', claimed: 'done', evidence: 'test: node --test (12/12 passed)',
        testsPassed: 12, testsTotal: 12,
      },
      summary: SUMMARY,
    },
    {
      id: 'card-running',
      title: 'Running warnings',
      status: 'running',
      lane: 'side',
      project: 'agent-deck',
      overlapWarnings: [{path: 'src/shared.ts', withCard: 'card-summary', withLane: 'main'}],
      watchdogWarnings: [{code: 'high_turns', message: 'turn count 40', observed: 40, threshold: 40}],
    },
    {
      id: 'legacy-card',
      title: 'Legacy card',
      status: 'done',
      lane: 'main',
      project: 'agent-deck',
      summary: {bad: true},
      verificationReceipts: [{command: '', ok: true}, null, {kind: 'lint', command: 'npm run lint', ok: false, exitCode: 2}],
    },
  ]));
  const byId = new Map(snapshot.cards.map((c) => [c.id, c]));
  const card = byId.get('card-summary') as DeckCard;
  assert.equal(card.summary?.compact, SUMMARY.compact);
  assert.equal(card.summary?.git.commits[0].subject, 'feat: compact summary work');
  assert.equal(card.summary?.git.uncommittedCount, 1);
  assert.equal(card.summary?.verification.receipts[0].command, 'node --test tests/*.test.ts');
  assert.equal(card.summary?.overlaps[0].withCard, 'side-card');
  assert.equal(card.summary?.watchdog.warnings.length, 2);
  assert.equal(card.summary?.verifiedDone, true);
  assert.equal(card.verificationReceipts?.length, 1);
  assert.equal(card.overlapWarnings?.[0].path, 'src/shared.ts');
  assert.equal(card.watchdogWarnings?.[0].code, 'stall');

  const running = byId.get('card-running') as DeckCard;
  assert.equal(running.overlapWarnings?.[0].withCard, 'card-summary');
  assert.equal(running.watchdogWarnings?.[0].code, 'high_turns');
  assert.equal(running.summary, undefined);

  const legacy = byId.get('legacy-card') as DeckCard;
  assert.equal(legacy.summary, undefined);
  assert.equal(legacy.verificationReceipts?.length, 1);
  assert.equal(legacy.verificationReceipts?.[0].kind, 'lint');
  assert.equal(legacy.verificationReceipts?.[0].ok, false);

  assert.equal(mapCardSummary(null), null);
  assert.equal(mapCardSummary('junk'), null);
  assert.equal(mapCardSummary({bad: true}), null);
  assert.equal(getCardSummaryData(legacy).verifiedDone, false);
});

test('card summary panel renders git truth, receipts, overlaps and watchdog warnings in HE and EN', () => {
  const snapshot = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWith([
    {
      id: 'card-summary', title: 'Summary card', status: 'done', lane: 'main', project: 'agent-deck',
      verification: {status: 'verified', claimed: 'done', evidence: 'test: node --test', testsPassed: 12, testsTotal: 12},
      summary: SUMMARY,
    },
  ]));
  const card = snapshot.cards[0] as DeckCard;
  for (const locale of ['he', 'en'] as const) {
    const t = TRANSLATIONS[locale];
    const html = renderToStaticMarkup(React.createElement(CardSummaryPanel, {card, t}));
    assert.ok(html.includes('data-card-summary'), `${locale} panel present`);
    assert.ok(html.includes('data-summary-compact'));
    assert.ok(html.includes('feat: compact summary work'));
    assert.ok(html.includes('data-summary-git'));
    assert.ok(html.includes(' M src/dirty.ts'));
    assert.ok(html.includes('data-verification-receipt="ok"'));
    assert.ok(html.includes('node --test tests/*.test.ts'));
    assert.ok(html.includes('12/12'));
    assert.ok(html.includes('data-summary-overlap'));
    assert.ok(html.includes('src/shared.ts'));
    assert.ok(html.includes('side-card'));
    assert.ok(html.includes('data-summary-watchdog-code="stall"'));
    assert.ok(html.includes('data-summary-watchdog-code="repeated_failure"'));
    assert.ok(html.includes(t.cardSummaryTitle));
    assert.ok(html.includes(t.watchdogStall));
    assert.ok(html.includes(t.watchdogRepeatedFailure));
    assert.ok(html.includes('data-summary-worktree'));
    assert.ok(html.includes('agent-deck/card-summary'));
  }
  // Drawer embeds the summary and keeps legacy cards unchanged.
  const heHtml = renderToStaticMarkup(React.createElement(CardDetailDrawer, {
    card, stale: false, onClose: () => {}, onCopy: () => {}, t: TRANSLATIONS.he,
  }));
  assert.ok(heHtml.includes('data-card-summary'));
  const legacyCard: DeckCard = {
    ...card,
    id: 'legacy', title: 'Legacy', summary: null, summaryCompact: null, verificationReceipts: undefined,
    overlapWarnings: undefined, watchdogWarnings: undefined, worktree: null,
  };
  const legacyHtml = renderToStaticMarkup(React.createElement(CardDetailDrawer, {
    card: legacyCard, stale: false, onClose: () => {}, onCopy: () => {}, t: TRANSLATIONS.he,
  }));
  assert.equal(legacyHtml.includes('data-card-summary'), false);

  // Version bump documented.
  assert.equal(APP_VERSION, '3.2.0');
});
