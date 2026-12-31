import type {
  CardClaim,
  CardHistoryEvent,
  CardHistoryEventType,
  DeckCard,
} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';

export interface ClaimOverview {
  active: number;
  expired: number;
  listeners: number;
  holders: string[];
  lastEventAt: string | null;
}

// Pure overview of claim state for the board's claim monitor strip. Uses card
// claims plus optional top-level claims (so claims for cards no longer in the
// queue are still counted). Never invents a claim when none exists.
export function deriveClaimOverview(
  cards: readonly DeckCard[],
  extraClaims: readonly CardClaim[] = []
): ClaimOverview {
  const byCard = new Map<string, CardClaim>();
  for (const claim of extraClaims) {
    if (claim && typeof claim.cardId === 'string' && claim.cardId) byCard.set(claim.cardId, claim);
  }
  for (const card of cards) {
    if (card.claim && typeof card.claim.cardId === 'string' && card.claim.cardId) {
      byCard.set(card.claim.cardId, card.claim);
    }
  }
  let active = 0;
  let expired = 0;
  let listeners = 0;
  const holders = new Set<string>();
  for (const claim of byCard.values()) {
    if (claim.state === 'active') active += 1;
    else expired += 1;
    listeners += Array.isArray(claim.listeners) ? claim.listeners.length : 0;
    if (claim.holder?.agent) holders.add(claim.holder.agent);
  }
  let lastEventAt: string | null = null;
  let lastMs = -Infinity;
  const consider = (events: readonly CardHistoryEvent[] | undefined) => {
    if (!Array.isArray(events)) return;
    for (const evt of events) {
      if (!evt?.at) continue;
      const ms = Date.parse(evt.at);
      if (Number.isFinite(ms) && ms > lastMs) {
        lastMs = ms;
        lastEventAt = evt.at;
      }
    }
  };
  for (const card of cards) consider(card.history);
  return {active, expired, listeners, holders: [...holders], lastEventAt};
}

export function formatClaimHolder(claim: CardClaim | null | undefined): string {
  if (!claim?.holder) return '';
  return `${claim.holder.agent} · ${claim.holder.lane}`;
}

export function formatLeaseRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil((Number.isFinite(ms) ? ms : 0) / 1000));
  const minutes = Math.floor(totalSec / 60);
  const seconds = totalSec % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

const EVENT_LABEL_KEYS: Record<CardHistoryEventType, keyof TranslationDict> = {
  claim_acquired: 'claimEventClaimAcquired',
  claim_denied: 'claimEventClaimDenied',
  claim_released: 'claimEventClaimReleased',
  claim_expired: 'claimEventClaimExpired',
  started: 'claimEventStarted',
  done: 'claimEventDone',
  failed: 'claimEventFailed',
  parked: 'claimEventParked',
  retrying: 'claimEventRetrying',
  requeued: 'claimEventRequeued',
  rejected: 'claimEventRejected',
  waiting: 'claimEventWaiting',
  stopped: 'claimEventStopped',
};

export function getCardHistoryLabelKey(type: string): keyof TranslationDict {
  return EVENT_LABEL_KEYS[type as CardHistoryEventType] ?? 'claimEventOther';
}

// Keeps chronological order (file order is append order) and never mutates the
// caller's array. Events with missing timestamps stay visible with null at.
export function orderCardHistory(events: readonly CardHistoryEvent[] | null | undefined): CardHistoryEvent[] {
  if (!Array.isArray(events)) return [];
  return events.slice(-100).map((evt, idx) => ({evt, idx})).sort((a, b) => {
    const am = a.evt.at ? Date.parse(a.evt.at) : NaN;
    const bm = b.evt.at ? Date.parse(b.evt.at) : NaN;
    const aOk = Number.isFinite(am);
    const bOk = Number.isFinite(bm);
    if (aOk && bOk && am !== bm) return am - bm;
    if (aOk !== bOk) return aOk ? -1 : 1;
    return a.idx - b.idx;
  }).map((x) => x.evt);
}
