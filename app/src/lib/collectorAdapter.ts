import type {AgentDeckSnapshot, DeckAlert, DeckCard} from '../types/snapshot.ts';

// Maps the local collector contract (queue/totals/alerts) onto the UI snapshot.
// Fields the collector does not provide yet keep the base values and stay
// labeled demo in the UI; queue, counts, totals, alerts and health are live.
export interface CollectorSnapshot {
  contractVersion: string;
  sampledAt: string;
  stale: boolean;
  host: {stopPresent: boolean; status?: {opencodeVersion?: string} | null};
  queue: {
    counts: AgentDeckSnapshot['queueCounts'];
    cards: Array<Record<string, unknown>>;
  };
  alerts: Array<Record<string, unknown>>;
  totals: {tokensToday: number; costTodayUsd: number; completedToday: number};
}

export function isCollectorSnapshot(value: unknown): value is CollectorSnapshot {
  const v = value as CollectorSnapshot;
  return Boolean(v && typeof v === 'object' && v.queue && Array.isArray(v.queue.cards) && v.totals);
}

function mapCard(raw: Record<string, unknown>): DeckCard {
  const tokens = Number(raw.tokens) || 0;
  const status = (['waiting', 'running', 'parked', 'done'].includes(String(raw.status))
    ? raw.status
    : 'waiting') as DeckCard['status'];
  return {
    id: String(raw.id ?? 'card'),
    title: String(raw.title ?? raw.id ?? 'Untitled card'),
    status,
    project: (raw.project as string) ?? null,
    agent: (raw.agent as string) ?? null,
    model: (raw.model as string) ?? null,
    startedAt: (raw.startedAt as string) ?? null,
    elapsedMinutes: (raw.elapsedMinutes as number) ?? null,
    lastActivity: (raw.lastActivityAt as string) ?? (raw.updatedAt as string) ?? null,
    tokens: tokens > 0 ? {input: tokens, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0} : null,
    costUsd: (raw.costUsd as number) ?? null,
    budget: null,
    currentStep: (raw.currentStep as string) ?? null,
    stopCondition: (raw.stopCondition as string) ?? null,
    decisionPrompt: (raw.decisionPrompt as string) ?? null,
    sessionId: (raw.sessionId as string) ?? null,
    reportText: (raw.report as string) ?? null,
    verification: status === 'done'
      ? {status: raw.verified === true ? 'verified' : 'unverified', claimed: 'done', evidence: (raw.evidence as string) ?? null, testsPassed: null, testsTotal: null}
      : null,
    audit: null,
  };
}

function mapAlert(raw: Record<string, unknown>): DeckAlert {
  const kind = String(raw.kind ?? 'host');
  return {
    id: String(raw.id ?? kind),
    severity: raw.severity === 'critical' ? 'error' : raw.severity === 'info' ? 'info' : 'warning',
    kind: kind === 'needs-decision' ? 'parked-decision' : kind === 'unverified-done' ? 'unverified-done' : 'host',
    titleKey: 'alertHost',
    cardId: (raw.cardId as string) ?? null,
    cardTitle: null,
    detail: String(raw.message ?? ''),
    copyText: String(raw.message ?? ''),
  };
}

export function applyCollectorSnapshot(base: AgentDeckSnapshot, collector: CollectorSnapshot): AgentDeckSnapshot {
  const cards = collector.queue.cards.map(mapCard);
  return {
    ...base,
    health: {
      hostReachable: true,
      opencodeVersion: collector.host.status?.opencodeVersion ?? base.health.opencodeVersion,
      stopPresent: collector.host.stopPresent,
      stale: collector.stale,
      capturedAt: collector.sampledAt,
    },
    queueCounts: collector.queue.counts,
    cards,
    alerts: collector.alerts.map(mapAlert),
    totals: {
      ...base.totals,
      today: {
        tokens: collector.totals.tokensToday,
        costUsd: collector.totals.costTodayUsd,
        done: collector.queue.counts.doneToday,
        total: collector.queue.counts.totalToday,
        breakdown: {input: collector.totals.tokensToday, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0},
      },
    },
  };
}
