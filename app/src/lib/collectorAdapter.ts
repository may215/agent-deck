import type {
  AgentDeckSnapshot,
  AgentSession,
  CardFailure,
  CardVerification,
  DeckAlert,
  DeckCard,
  FailureAuditSummary,
  FailureClassification,
  FailureKind,
  FailureTriageEvidence,
  FailureTriageState,
  LaneId,
  LaneSummary,
  ModelSwitchEvent,
} from '../types/snapshot.ts';
import {DEFAULT_LANE_IDS, isSafeLaneId} from '../types/snapshot.ts';
import {getModelSwitchState} from './modelBreakdown.ts';

// Maps the local collector contract (queue/totals/alerts/lanes/failures) onto
// the UI snapshot. Demo-only fields from the base snapshot are cleared so live
// views never show fictional inbox items, hosts, quotas or totals.
export interface CollectorSnapshot {
  contractVersion: string;
  sampledAt: string;
  stale: boolean;
  host: {
    stopPresent: boolean;
    opencodeVersion?: string | null;
    status?: {opencodeVersion?: string} | null;
    lanes?: Record<string, Record<string, unknown>> | null;
  };
  queue: {
    counts: AgentDeckSnapshot['queueCounts'];
    cards: Array<Record<string, unknown>>;
  };
  alerts: Array<Record<string, unknown>>;
  sessions?: Array<Record<string, unknown>>;
  failures?: Array<Record<string, unknown>>;
  lanes?: Record<string, Record<string, unknown>> | null;
  totals: {tokensToday: number; costTodayUsd: number; completedToday: number};
}

export function isCollectorSnapshot(value: unknown): value is CollectorSnapshot {
  const v = value as CollectorSnapshot;
  return Boolean(v && typeof v === 'object' && v.queue && Array.isArray(v.queue.cards) && v.totals);
}

// Any configured safe lane name is preserved; unknown/unsafe values become null
// (never coerced to `main`).
export function normalizeLane(value: unknown): LaneId | null {
  return isSafeLaneId(value) ? value : null;
}

const FAILURE_CLASSIFICATIONS: readonly FailureClassification[] = ['budget', 'transient', 'error', 'decision'];
const FAILURE_TRIAGE_STATES: readonly FailureTriageState[] = ['retrying', 'requeued', 'split', 'parked', 'archived'];

function normalizeFailureClassification(value: unknown): FailureClassification | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return (FAILURE_CLASSIFICATIONS as readonly string[]).includes(v)
    ? (v as FailureClassification)
    : null;
}

function normalizeFailureTriageState(value: unknown): FailureTriageState | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return (FAILURE_TRIAGE_STATES as readonly string[]).includes(v)
    ? (v as FailureTriageState)
    : null;
}

function triageIntOrNull(value: unknown, min = 1): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const i = Math.floor(value);
  return i >= min ? i : null;
}

function mapFailureEvidence(value: unknown): FailureTriageEvidence | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const errors = Array.isArray(raw.errors)
    ? raw.errors
        .filter((e): e is string => typeof e === 'string' && e.trim().length > 0)
        .slice(0, 5)
    : [];
  return {
    classification: normalizeFailureClassification(raw.classification),
    attempts: triageIntOrNull(raw.attempts),
    maxAttempts: triageIntOrNull(raw.maxAttempts),
    errors,
    lastError: stringOrNull(raw.lastError),
    lastState: stringOrNull(raw.lastState),
    reason: stringOrNull(raw.reason),
    auditRef: stringOrNull(raw.auditRef),
    nextAttemptAt: stringOrNull(raw.nextAttemptAt),
  };
}

function mapFailureAuditEvents(value: unknown): FailureAuditSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const count = typeof raw.count === 'number' && Number.isFinite(raw.count) && raw.count >= 0
    ? Math.floor(raw.count)
    : 0;
  return {
    count,
    lastEvent: stringOrNull(raw.lastEvent),
    lastAt: stringOrNull(raw.lastAt),
  };
}

function normalizeFailureKind(value: unknown): FailureKind | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (v === 'failed' || v === 'budget' || v === 'error' || v === 'decision' || v === 'transient') {
    return v;
  }
  if (!v) return null;
  if (v.includes('budget') || v.includes('quota')) return 'budget';
  if (v.includes('decision')) return 'decision';
  if (v.includes('transient')) return 'transient';
  if (v.includes('error') || v.includes('crash')) return 'error';
  if (
    v.includes('fail') ||
    v.includes('timeout') ||
    v.includes('stop') ||
    v.includes('abort') ||
    v.includes('cancel') ||
    v.includes('reject')
  ) {
    return 'failed';
  }
  return null;
}

function countLaneCards(cards: readonly DeckCard[], lane: LaneId): LaneSummary['counts'] {
  const counts = {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0};
  for (const card of cards) {
    if (card.lane !== lane) continue;
    counts.totalToday += 1;
    if (card.status === 'waiting') counts.waiting += 1;
    else if (card.status === 'running') counts.running += 1;
    else if (card.status === 'parked') counts.parked += 1;
    else if (card.status === 'done') counts.doneToday += 1;
  }
  return counts;
}

// Raw collector modelSwitches array -> sanitized events; absent/non-array ->
// null (unknown source) so live snapshots never inherit demo switches.
function mapModelSwitches(value: unknown): ModelSwitchEvent[] | null {
  if (!Array.isArray(value)) return null;
  const state = getModelSwitchState({modelSwitches: value as ModelSwitchEvent[]});
  return state.status === 'known' ? state.switches : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

// Done-card verification is mapped only from an explicit source (raw.verified
// boolean or raw.verification object). Absent/default verification stays null
// so a normal done card is never fabricated as "unverified".
function mapVerification(
  raw: Record<string, unknown>,
  status: DeckCard['status']
): CardVerification | null {
  if (status !== 'done') return null;
  const nested =
    raw.verification && typeof raw.verification === 'object' && !Array.isArray(raw.verification)
      ? (raw.verification as Record<string, unknown>)
      : null;
  let resolved: CardVerification['status'] | null = null;
  if (nested?.status === 'verified' || nested?.status === 'unverified') {
    resolved = nested.status;
  } else if (raw.verified === true) {
    resolved = 'verified';
  } else if (raw.verified === false) {
    resolved = 'unverified';
  } else {
    return null;
  }
  const claimed =
    stringOrNull(nested?.claimed) ?? (raw.verified === false ? 'done' : null);
  return {
    status: resolved,
    claimed,
    evidence: stringOrNull(nested?.evidence) ?? stringOrNull(raw.evidence),
    testsPassed: numberOrNull(nested?.testsPassed),
    testsTotal: numberOrNull(nested?.testsTotal),
  };
}

function mapCard(raw: Record<string, unknown>): DeckCard {
  const tokens = Number(raw.tokens) || 0;
  const status = (['waiting', 'running', 'parked', 'done'].includes(String(raw.status))
    ? raw.status
    : 'waiting') as DeckCard['status'];
  const hostId = typeof raw.hostId === 'string' && raw.hostId ? raw.hostId : undefined;
  return {
    id: String(raw.id ?? 'card'),
    title: String(raw.title ?? raw.id ?? 'Untitled card'),
    status,
    project: typeof raw.project === 'string' ? raw.project : null,
    agent: (raw.agent as string) ?? null,
    ...(hostId ? {hostId} : {}),
    model: (raw.model as string) ?? null,
    startedAt: (raw.startedAt as string) ?? null,
    elapsedMinutes: (raw.elapsedMinutes as number) ?? null,
    lastActivity: (raw.lastActivityAt as string) ?? (raw.updatedAt as string) ?? null,
    tokens: tokens > 0 ? {input: tokens, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0} : null,
    costUsd: (raw.costUsd as number) ?? null,
    budget: raw.budget && typeof raw.budget === 'object'
      ? {
          maxMinutes: Number((raw.budget as Record<string, unknown>).maxMinutes) || null,
          maxTokens: Number((raw.budget as Record<string, unknown>).maxTokens) || null,
        }
      : null,
    currentStep: (raw.currentStep as string) ?? null,
    stopCondition: (raw.stopCondition as string) ?? null,
    decisionPrompt: (raw.decisionPrompt as string) ?? null,
    sessionId: (raw.sessionId as string) ?? null,
    reportText: (raw.report as string) ?? null,
    verification: mapVerification(raw, status),
    audit: null,
    lane: normalizeLane(raw.lane),
    modelSwitches: mapModelSwitches(raw.modelSwitches),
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
    lane: normalizeLane(raw.lane),
  };
}

function mapFailure(raw: Record<string, unknown>): CardFailure | null {
  const kind = normalizeFailureKind(raw.kind) ?? normalizeFailureKind(raw.reason);
  if (!kind) return null;
  const cardId = String(raw.cardId ?? raw.id ?? '');
  if (!cardId) return null;
  const failure: CardFailure = {
    id: String(raw.id ?? cardId),
    cardId,
    title: String(raw.title ?? cardId),
    lane: normalizeLane(raw.lane),
    kind,
    reason: String(raw.reason ?? kind),
    source: raw.source === 'outbox' ? 'outbox' : 'report',
    occurredAt: (raw.occurredAt as string) ?? null,
    project: typeof raw.project === 'string' ? raw.project : null,
    reportFile: (raw.reportFile as string) ?? null,
  };
  // Additive triage fields are attached only when the collector supplied any
  // triage data, so legacy failures keep their exact original shape.
  const classification = normalizeFailureClassification(raw.classification);
  const resolution = normalizeFailureTriageState(raw.resolution);
  const attempt = triageIntOrNull(raw.attempt);
  const maxAttempts = triageIntOrNull(raw.maxAttempts);
  const nextAttemptAt = stringOrNull(raw.nextAttemptAt);
  const sourceCardId = stringOrNull(raw.sourceCardId);
  const children = Array.isArray(raw.children)
    ? raw.children
        .filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
        .slice(0, 20)
    : [];
  const evidence = mapFailureEvidence(raw.evidence);
  const auditEvents = mapFailureAuditEvents(raw.auditEvents);
  const resolvedByCardId = stringOrNull(raw.resolvedByCardId);
  const sourceVersion = stringOrNull(raw.sourceVersion);
  const legacy = raw.legacy === true;
  const hasTriage =
    classification !== null ||
    resolution !== null ||
    attempt !== null ||
    maxAttempts !== null ||
    nextAttemptAt !== null ||
    sourceCardId !== null ||
    children.length > 0 ||
    evidence !== null ||
    auditEvents !== null ||
    resolvedByCardId !== null ||
    sourceVersion !== null ||
    legacy;
  if (hasTriage) {
    failure.classification = classification;
    failure.resolution = resolution;
    failure.attempt = attempt;
    failure.maxAttempts = maxAttempts;
    failure.nextAttemptAt = nextAttemptAt;
    failure.sourceCardId = sourceCardId;
    failure.children = children;
    failure.evidence = evidence;
    failure.auditEvents = auditEvents;
    if (resolvedByCardId !== null) failure.resolvedByCardId = resolvedByCardId;
    if (sourceVersion !== null) failure.sourceVersion = sourceVersion;
    if (legacy) failure.legacy = true;
  }
  return failure;
}

function safeLaneKeys(
  lanes: Record<string, Record<string, unknown>> | null | undefined
): LaneId[] {
  if (!lanes || typeof lanes !== 'object') return [];
  return Object.keys(lanes).filter(isSafeLaneId);
}

function rawLaneMeta(
  lane: LaneId,
  snapshotLanes: Record<string, Record<string, unknown>> | null | undefined,
  hostLanes: Record<string, Record<string, unknown>> | null | undefined
): Record<string, unknown> | null {
  for (const source of [snapshotLanes, hostLanes]) {
    if (!source || typeof source !== 'object') continue;
    const entry = source[lane];
    if (entry && typeof entry === 'object') return entry;
  }
  return null;
}

function mapLaneSummaries(
  snapshotLanes: Record<string, Record<string, unknown>> | null | undefined,
  hostLanes: Record<string, Record<string, unknown>> | null | undefined,
  cards: readonly DeckCard[]
): LaneSummary[] {
  const laneIds: LaneId[] = [];
  const seen = new Set<string>();
  const addLane = (value: unknown) => {
    if (!isSafeLaneId(value) || seen.has(value)) return;
    seen.add(value);
    laneIds.push(value);
  };
  for (const lane of safeLaneKeys(snapshotLanes)) addLane(lane);
  for (const lane of safeLaneKeys(hostLanes)) addLane(lane);
  for (const card of cards) addLane(card.lane);
  if (laneIds.length === 0) for (const lane of DEFAULT_LANE_IDS) addLane(lane);

  return laneIds.map((lane) => {
    const raw = rawLaneMeta(lane, snapshotLanes, hostLanes);
    if (raw && raw.counts && typeof raw.counts === 'object') {
      const c = raw.counts as Record<string, unknown>;
      const stopObj = raw.stop && typeof raw.stop === 'object' ? (raw.stop as Record<string, unknown>) : null;
      const currentOutbox =
        raw.currentOutbox && typeof raw.currentOutbox === 'object'
          ? (raw.currentOutbox as Record<string, unknown>)
          : null;
      return {
        lane,
        queueId: (raw.queueId as string) ?? null,
        counts: {
          waiting: Number(c.waiting) || 0,
          running: Number(c.running) || 0,
          parked: Number(c.parked) || 0,
          doneToday: Number(c.doneToday) || 0,
          totalToday: Number(c.totalToday) || 0,
        },
        reports: Number(raw.reports) || 0,
        stop: Boolean(stopObj?.present),
        outboxState: (currentOutbox?.state as string) ?? null,
      };
    }
    return {
      lane,
      queueId: null,
      counts: countLaneCards(cards, lane),
      reports: 0,
      stop: false,
      outboxState: null,
    };
  });
}

function mapSession(raw: Record<string, unknown>): AgentSession {
  const tokens = raw.tokens && typeof raw.tokens === 'object'
    ? (raw.tokens as Record<string, unknown>)
    : null;
  const status = raw.status === 'busy' || raw.status === 'error' ? raw.status : 'idle';
  const hostId = typeof raw.hostId === 'string' && raw.hostId ? raw.hostId : undefined;
  return {
    id: String(raw.id ?? 'session'),
    parentId: (raw.parentId as string) ?? null,
    title: (raw.title as string) ?? null,
    project: typeof raw.project === 'string' ? raw.project : null,
    agent: (raw.agent as string) ?? null,
    ...(hostId ? {hostId} : {}),
    model: (raw.model as string) ?? null,
    modelVariant: (raw.modelVariant as string) ?? null,
    status,
    startedAt: (raw.startedAt as string) ?? null,
    elapsedMinutes: (raw.elapsedMinutes as number) ?? null,
    lastActivity: (raw.lastActivity as string) ?? null,
    startOffsetMinutes: (raw.startOffsetMinutes as number) ?? null,
    endOffsetMinutes: (raw.endOffsetMinutes as number) ?? null,
    contextPercent: (raw.contextPercent as number) ?? null,
    lastTool: (raw.lastTool as string) ?? null,
    lastToolCall: (raw.lastToolCall as AgentSession['lastToolCall']) ?? null,
    recentTools: null,
    tokens: tokens
      ? {
          input: (tokens.input as number) ?? null,
          output: (tokens.output as number) ?? null,
          reasoning: (tokens.reasoning as number) ?? null,
          cacheRead: (tokens.cacheRead as number) ?? null,
          cacheWrite: (tokens.cacheWrite as number) ?? null,
        }
      : null,
    tokensTotal: (raw.tokensTotal as number) ?? null,
    costUsd: (raw.costUsd as number) ?? null,
    sourceTool: 'opencode',
    modelSwitches: mapModelSwitches(raw.modelSwitches),
  };
}

export function applyCollectorSnapshot(base: AgentDeckSnapshot, collector: CollectorSnapshot): AgentDeckSnapshot {
  const cards = collector.queue.cards.map(mapCard);
  const sessions = Array.isArray(collector.sessions)
    ? collector.sessions.filter((s) => s && typeof s === 'object').map(mapSession)
    : [];
  const failures = Array.isArray(collector.failures)
    ? collector.failures
        .filter((f) => f && typeof f === 'object')
        .map(mapFailure)
        .filter((f): f is CardFailure => Boolean(f))
    : [];
  const lanes = mapLaneSummaries(collector.lanes ?? null, collector.host.lanes, cards);
  return {
    ...base,
    health: {
      hostReachable: true,
      opencodeVersion:
        collector.host.opencodeVersion ??
        collector.host.status?.opencodeVersion ??
        base.health.opencodeVersion,
      stopPresent: collector.host.stopPresent,
      stale: collector.stale,
      capturedAt: collector.sampledAt,
    },
    queueCounts: collector.queue.counts,
    cards,
    sessions,
    alerts: (collector.alerts ?? []).map(mapAlert),
    lanes,
    failures,
    // Live collector snapshots must never inherit fictional demo/demo-fallback data.
    needsMeInbox: [],
    quotas: undefined,
    providerQuotas: [],
    loopAlerts: [],
    contextComposition: undefined,
    gitChanges: undefined,
    historicalSessions: [],
    snapshotHistory: [],
    configHealth: [],
    previousPeriod: undefined,
    activityHeatmap: [],
    sankeyFlows: [],
    hosts: [],
    collectorDiagnostics: undefined,
    totals: {
      today: {
        tokens: collector.totals.tokensToday,
        costUsd: collector.totals.costTodayUsd,
        done: collector.queue.counts.doneToday,
        total: collector.queue.counts.totalToday,
        breakdown: {
          input: collector.totals.tokensToday,
          output: 0,
          reasoning: 0,
          cacheRead: 0,
          cacheWrite: 0,
        },
      },
      sevenDays: {tokens: 0, costUsd: 0, daily: []},
    },
  };
}
