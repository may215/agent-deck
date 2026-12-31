import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {
  applyCollectorSnapshot,
  mapCardClaim,
  mapCardHistory,
} from '../src/lib/collectorAdapter.ts';
import {
  deriveClaimOverview,
  formatClaimHolder,
  formatLeaseRemaining,
  getCardHistoryLabelKey,
  orderCardHistory,
} from '../src/lib/cardClaims.ts';
import {CardClaimBadge, CardClaimHistory} from '../src/components/CardClaim.tsx';
import {CardDetailDrawer} from '../src/components/CardDetailDrawer.tsx';
import {QueueBoardScreen} from '../src/screens/QueueBoardScreen.tsx';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import type {CardClaim, CardHistoryEvent, DeckCard} from '../src/types/snapshot.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

const CLAIM: CardClaim = {
  cardId: 'card-live',
  lane: 'main',
  holder: {agent: 'builder', lane: 'main', pid: 9001, sessionId: 'ses_live'},
  state: 'active',
  claimedAt: '2026-12-31T09:00:00.000Z',
  heartbeatAt: '2026-12-31T09:01:30.000Z',
  expiresAt: '2026-12-31T09:03:30.000Z',
  ageMs: 90000,
  leaseRemainingMs: 120000,
  renewals: 3,
  listeners: [{
    agent: 'reviewer', lane: 'side', pid: 9002, sessionId: null,
    firstSeenAt: '2026-12-31T09:00:30.000Z', lastSeenAt: '2026-12-31T09:01:00.000Z', attempts: 2,
  }],
};

const HISTORY: CardHistoryEvent[] = [
  {
    at: '2026-12-31T09:00:00.000Z', cardId: 'card-live', lane: 'main', type: 'claim_acquired',
    actor: 'builder', holder: {agent: 'builder', lane: 'main', pid: 9001, sessionId: null},
    from: null, to: 'main', detail: 'lease_ms:120000',
  },
  {
    at: '2026-12-31T09:00:10.000Z', cardId: 'card-live', lane: 'main', type: 'started',
    actor: 'builder', holder: {agent: 'builder', lane: 'main', pid: 9001, sessionId: 'ses_live'},
    from: null, to: 'started', detail: 'queue',
  },
  {
    at: '2026-12-31T09:00:30.000Z', cardId: 'card-live', lane: 'side', type: 'claim_denied',
    actor: 'reviewer', holder: {agent: 'builder', lane: 'main', pid: 9001, sessionId: null},
    from: null, to: null, detail: 'already_held_by:builder@main',
  },
];

function collectorWithCards(cards: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}) {
  return {
    contractVersion: '1.0.0',
    collectorVersion: '1.3.0',
    sampledAt: '2026-12-31T09:02:00.000Z',
    stale: false,
    host: {queueDir: '/q', stopPresent: false, opencodeVersion: '2.6.7', status: null, reportCount: 0},
    queue: {
      counts: {waiting: 0, running: 1, parked: 0, doneToday: 0, totalToday: 1},
      cards,
    },
    alerts: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
    ...extra,
  };
}

test('adapter maps claims/history safely, ignores malformed entries and clears demo values on live snapshots', () => {
  const rawClaim = {
    ...CLAIM,
    tokenHash: 'a'.repeat(64),
    extraSecret: 'never-map-me',
    listeners: [
      ...CLAIM.listeners,
      {agent: '', lane: 'side'},
      null,
    ],
  };
  const mapped = mapCardClaim(rawClaim);
  assert.ok(mapped);
  assert.equal(mapped.holder.agent, 'builder');
  assert.equal(mapped.holder.sessionId, 'ses_live');
  assert.equal(mapped.listeners.length, 1);
  assert.equal(mapped.listeners[0].attempts, 2);
  assert.equal(JSON.stringify(mapped).includes('never-map-me'), false);
  assert.equal(JSON.stringify(mapped).includes('tokenHash'), false);
  assert.equal(mapCardClaim({cardId: 'x', holder: {agent: 'a', lane: 'main'}, state: 'active'}), null);
  assert.equal(mapCardClaim(null), null);

  const history = mapCardHistory([
    ...HISTORY,
    {at: '2026-12-31T09:00:40.000Z', cardId: 'card-live', type: 'bogus_event'},
    {at: 123, cardId: 'card-live', type: 'done'},
    null,
    'nope',
  ]);
  assert.deepEqual(history.map((e) => e.type), ['claim_acquired', 'started', 'claim_denied', 'done']);
  assert.equal(history[3].at, null);
  assert.deepEqual(mapCardHistory('not-an-array'), []);

  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWithCards([
    {id: 'card-live', title: 'Live claim card', lane: 'main', status: 'running', claim: rawClaim, history: [...HISTORY], modelSwitches: null},
    {id: 'card-plain', title: 'No claim card', lane: 'main', status: 'waiting', claim: {bad: true}, history: 'bad'},
  ], {cardClaims: [rawClaim, {bad: true}], cardHistory: HISTORY}));
  const live = snap.cards.find((c) => c.id === 'card-live');
  const plain = snap.cards.find((c) => c.id === 'card-plain');
  assert.ok(live?.claim);
  assert.equal(live.claim.state, 'active');
  assert.equal(live.claim.listeners.length, 1);
  assert.equal(live.history?.length, 3);
  assert.equal(plain?.claim, null);
  assert.deepEqual(plain?.history, []);
  assert.equal(snap.cardClaims?.length, 1);
  assert.equal(snap.cardClaims?.[0].cardId, 'card-live');
  assert.equal(snap.cardHistory?.length, 3);
});

test('claim helpers: overview counts, holder/lease formatting, labels and ordering', () => {
  const overview = deriveClaimOverview(MOCK_SNAPSHOT.cards, MOCK_SNAPSHOT.cardClaims ?? []);
  assert.equal(overview.active, 1);
  assert.equal(overview.expired, 1);
  assert.equal(overview.listeners, 1);
  assert.ok(overview.holders.includes('builder'));
  assert.ok(overview.holders.includes('reviewer'));
  assert.equal(overview.lastEventAt, '2026-12-29T23:40:00Z');

  assert.equal(formatClaimHolder(CLAIM), 'builder · main');
  assert.equal(formatLeaseRemaining(120000), '2:00');
  assert.equal(formatLeaseRemaining(5900), '0:06');
  assert.equal(formatLeaseRemaining(-5), '0:00');
  assert.equal(getCardHistoryLabelKey('claim_acquired'), 'claimEventClaimAcquired');
  assert.equal(getCardHistoryLabelKey('unknown-type'), 'claimEventOther');

  const ordered = orderCardHistory([
    {at: '2026-12-31T09:00:20.000Z', cardId: 'c', lane: 'main', type: 'done', actor: null, holder: null, from: null, to: null, detail: null},
    {at: null, cardId: 'c', lane: 'main', type: 'failed', actor: null, holder: null, from: null, to: null, detail: null},
    {at: '2026-12-31T09:00:10.000Z', cardId: 'c', lane: 'main', type: 'started', actor: null, holder: null, from: null, to: null, detail: null},
  ]);
  assert.deepEqual(ordered.map((e) => e.type), ['started', 'done', 'failed']);
});

test('SSR: board cards show single holder/listeners and claim monitor; drawer shows timestamped history', () => {
  const boardHtml = renderToStaticMarkup(
    React.createElement(QueueBoardScreen, {
      snapshot: MOCK_SNAPSHOT,
      locale: 'en',
      animationsPaused: true,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      t: TRANSLATIONS.en,
    })
  );
  assert.ok(boardHtml.includes('data-claim-monitor="true"'));
  assert.ok(boardHtml.includes('data-claim-active="1"'));
  assert.ok(boardHtml.includes('data-claim-expired="1"'));
  assert.ok(boardHtml.includes('data-claim-listeners="1"'));
  assert.ok(boardHtml.includes('Claim monitor'));
  assert.ok(boardHtml.includes('data-claim-state="active"'));
  assert.ok(boardHtml.includes('data-claim-holder="builder · main"'));
  assert.ok(boardHtml.includes('data-claim-state="expired"'));
  assert.ok(boardHtml.includes('data-claim-holder="reviewer · side"'));
  assert.ok(boardHtml.includes('Active claim: builder · main'));
  assert.ok(boardHtml.includes('Lease remaining'));

  const heBoard = renderToStaticMarkup(
    React.createElement(QueueBoardScreen, {
      snapshot: MOCK_SNAPSHOT,
      locale: 'he',
      animationsPaused: true,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      t: TRANSLATIONS.he,
    })
  );
  assert.ok(heBoard.includes('מאזין תפיסות'));
  assert.ok(heBoard.includes('תפיסה פעילה: builder · main'));

  const card = MOCK_SNAPSHOT.cards.find((c) => c.id === 'card-101') as DeckCard;
  const drawerHtml = renderToStaticMarkup(
    React.createElement(CardDetailDrawer, {
      card,
      stale: false,
      onClose: () => {},
      onCopy: () => {},
      t: TRANSLATIONS.en,
    })
  );
  assert.ok(drawerHtml.includes('data-claim-history="true"'));
  assert.ok(drawerHtml.includes('data-claim-history-count="3"'));
  assert.ok(drawerHtml.includes('Card claim &amp; history'));
  assert.ok(drawerHtml.includes('<time'));
  assert.ok(drawerHtml.includes('dateTime="2026-12-29T23:36:40Z"') || drawerHtml.includes('datetime="2026-12-29T23:36:40Z"'));
  assert.ok(drawerHtml.includes('Card claimed'));
  assert.ok(drawerHtml.includes('Claim denied'));
  assert.ok(drawerHtml.includes('data-claim-listener="reviewer"'));
  assert.ok(drawerHtml.includes('builder · main'));

  const plainCard: DeckCard = {...card, id: 'card-plain', claim: null, history: []};
  const plainHtml = renderToStaticMarkup(
    React.createElement(CardDetailDrawer, {
      card: plainCard,
      stale: false,
      onClose: () => {},
      onCopy: () => {},
      t: TRANSLATIONS.he,
    })
  );
  assert.ok(plainHtml.includes('data-claim-state="unclaimed"'));
  assert.ok(plainHtml.includes('data-claim-history-empty="true"'));
  assert.ok(plainHtml.includes(TRANSLATIONS.he.claimHistoryEmpty));
  assert.ok(plainHtml.includes(TRANSLATIONS.he.claimUnclaimed));

  const badgeHe = renderToStaticMarkup(React.createElement(CardClaimBadge, {claim: CLAIM, t: TRANSLATIONS.he}));
  assert.ok(badgeHe.includes('תפיסה פעילה'));
  assert.ok(badgeHe.includes('מאזינים: 1'));

  const historyHe = renderToStaticMarkup(
    React.createElement(CardClaimHistory, {claim: CLAIM, history: HISTORY, t: TRANSLATIONS.he})
  );
  assert.ok(historyHe.includes('היסטוריית כרטיס'));
  assert.ok(historyHe.includes('הכרטיס נתפס'));
  assert.ok(historyHe.includes('תפיסה נדחתה'));

  // Wiring guards: card renders the badge, drawer renders the history panel.
  assert.ok(readSource('src/screens/QueueBoardScreen.tsx').includes('<CardClaimBadge claim={card.claim}'));
  assert.ok(readSource('src/components/CardDetailDrawer.tsx').includes('<CardClaimHistory claim={card.claim}'));
});
