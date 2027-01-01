import type {
  ActivityHeatmapCell,
  AgentDeckSnapshot,
  AgentSession,
  BridgeHeartbeat,
  CardClaim,
  CardControl,
  CardControlAction,
  CardControlAuditEvent,
  CardControlResult,
  CardClaimHolder,
  CardClaimListener,
  CardClaimState,
  CardFailure,
  CardHistoryEvent,
  CardHistoryEventType,
  CardSummary,
  CardVerification,
  DailyTotal,
  FactoryAuditEvent,
  FactoryJob,
  FactoryMachine,
  FactorySnapshot,
  DeckAlert,
  DeckCard,
  FailureAuditSummary,
  FailureClassification,
  FailureKind,
  FailureTriageEvidence,
  FailureTriageState,
  HistoricalSessionRecord,
  LaneId,
  LaneSummary,
  ModelSwitchEvent,
  PreviousPeriodComparison,
  ProgressEvent,
  ProgressEventBlockedBy,
  ProgressEventType,
  ReplayTraceEvent,
  SankeyEdgeRecord,
  StoredSnapshotEntry,
  SummaryChangedFile,
  SummaryGitCommit,
  SummaryOverlapWarning,
  SummaryVerification,
  TokenBreakdown,
  VerificationReceipt,
  WatchdogWarning,
} from '../types/snapshot.ts';
import {DEFAULT_LANE_IDS, PROGRESS_EVENT_TYPES, isSafeLaneId} from '../types/snapshot.ts';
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
  totals: {
    tokensToday: number;
    costTodayUsd: number;
    completedToday: number;
    sevenDays?: {tokens?: number; costUsd?: number; daily?: Array<Record<string, unknown>>} | null;
  };
  historicalSessions?: Array<Record<string, unknown>>;
  snapshotHistory?: Array<Record<string, unknown>>;
  previousPeriod?: Record<string, unknown> | null;
  activityHeatmap?: Array<Record<string, unknown>>;
  sankeyFlows?: Array<Record<string, unknown>>;
  // Card 18 additive fields; absent on older collectors.
  progressEvents?: unknown;
  bridgeHeartbeat?: unknown;
  cardClaims?: unknown;
  cardControls?: unknown;
  cardControlHistory?: unknown;
  cardHistory?: unknown;
  factory?: unknown;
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
  const evidence: FailureTriageEvidence = {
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
  const timeoutReason = stringOrNull(raw.timeoutReason ?? raw.timeout_reason);
  if (timeoutReason) evidence.timeoutReason = timeoutReason;
  const elapsedMs = triageIntOrNull(raw.elapsedMs ?? raw.elapsed_ms, 0);
  if (elapsedMs !== null) evidence.elapsedMs = elapsedMs;
  const limitMs = triageIntOrNull(raw.limitMs ?? raw.limit_ms, 0);
  if (limitMs !== null) evidence.limitMs = limitMs;
  const startedAt = stringOrNull(raw.startedAt ?? raw.started_at);
  if (startedAt) evidence.startedAt = startedAt;
  const endedAt = stringOrNull(raw.endedAt ?? raw.ended_at);
  if (endedAt) evidence.endedAt = endedAt;
  const lastProgressAt = stringOrNull(raw.lastProgressAt ?? raw.last_progress_at);
  if (lastProgressAt) evidence.lastProgressAt = lastProgressAt;
  const lastProgressKind = stringOrNull(raw.lastProgressKind ?? raw.last_progress_kind);
  if (lastProgressKind) evidence.lastProgressKind = lastProgressKind;
  const changedSincePrevious = stringOrNull(raw.changedSincePrevious ?? raw.changed_since_previous);
  if (changedSincePrevious) evidence.changedSincePrevious = changedSincePrevious;
  const prevRaw = raw.previousAttempt ?? raw.previous_attempt;
  if (prevRaw && typeof prevRaw === 'object' && !Array.isArray(prevRaw)) {
    const prev = prevRaw as Record<string, unknown>;
    const mappedPrev: NonNullable<FailureTriageEvidence['previousAttempt']> = {};
    const pAttempt = triageIntOrNull(prev.attempt);
    if (pAttempt !== null) mappedPrev.attempt = pAttempt;
    const pElapsed = triageIntOrNull(prev.elapsedMs ?? prev.elapsed_ms, 0);
    if (pElapsed !== null) mappedPrev.elapsedMs = pElapsed;
    const pLimit = triageIntOrNull(prev.limitMs ?? prev.limit_ms, 0);
    if (pLimit !== null) mappedPrev.limitMs = pLimit;
    const pReason = stringOrNull(prev.reason);
    if (pReason) mappedPrev.reason = pReason;
    const pStarted = stringOrNull(prev.startedAt ?? prev.started_at);
    if (pStarted) mappedPrev.startedAt = pStarted;
    const pEnded = stringOrNull(prev.endedAt ?? prev.ended_at);
    if (pEnded) mappedPrev.endedAt = pEnded;
    const pKind = stringOrNull(prev.lastProgressKind ?? prev.last_progress_kind);
    if (pKind) mappedPrev.lastProgressKind = pKind;
    if (Object.keys(mappedPrev).length > 0) evidence.previousAttempt = mappedPrev;
  }
  return evidence;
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

function mapTokens(raw: unknown): TokenBreakdown | null {
  if (typeof raw === 'number') {
    return raw > 0 ? {input: raw, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0} : null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  const cache =
    value.cache && typeof value.cache === 'object' && !Array.isArray(value.cache)
      ? (value.cache as Record<string, unknown>)
      : null;
  const pick = (candidate: unknown) => (typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null);
  const input = pick(value.input);
  const output = pick(value.output);
  const reasoning = pick(value.reasoning);
  const cacheRead = pick(value.cacheRead) ?? pick(cache?.read);
  const cacheWrite = pick(value.cacheWrite) ?? pick(cache?.write);
  if (input === null && output === null && reasoning === null && cacheRead === null && cacheWrite === null) {
    return null;
  }
  return {
    input: input ?? 0,
    output: output ?? 0,
    reasoning: reasoning ?? 0,
    cacheRead: cacheRead ?? 0,
    cacheWrite: cacheWrite ?? 0,
  };
}

const CARD_HISTORY_EVENT_TYPES: readonly CardHistoryEventType[] = [
  'claim_acquired', 'claim_denied', 'claim_released', 'claim_expired',
  'started', 'done', 'failed', 'parked', 'retrying', 'requeued',
  'rejected', 'waiting', 'stopped',
];
const CARD_HISTORY_EVENT_SET = new Set<string>(CARD_HISTORY_EVENT_TYPES);

function claimStringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function mapClaimHolder(value: unknown): CardClaimHolder | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const agent = claimStringOrNull(raw.agent);
  const lane = claimStringOrNull(raw.lane);
  if (!agent || !lane) return null;
  const pid = typeof raw.pid === 'number' && Number.isFinite(raw.pid) && raw.pid > 0 ? Math.floor(raw.pid) : null;
  return {agent, lane, pid, sessionId: claimStringOrNull(raw.sessionId)};
}

function mapClaimListener(value: unknown): CardClaimListener | null {
  const holder = mapClaimHolder(value);
  if (!holder) return null;
  const raw = value as Record<string, unknown>;
  const firstSeenAt = claimStringOrNull(raw.firstSeenAt);
  const lastSeenAt = claimStringOrNull(raw.lastSeenAt);
  if (!firstSeenAt || !lastSeenAt) return null;
  const attempts = typeof raw.attempts === 'number' && Number.isFinite(raw.attempts) && raw.attempts > 0
    ? Math.floor(raw.attempts)
    : 1;
  return {...holder, firstSeenAt, lastSeenAt, attempts};
}

export function mapCardClaim(value: unknown): CardClaim | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const cardId = claimStringOrNull(raw.cardId);
  const holder = mapClaimHolder(raw.holder);
  const state = raw.state === 'active' || raw.state === 'expired' ? (raw.state as CardClaimState) : null;
  const claimedAt = claimStringOrNull(raw.claimedAt);
  const heartbeatAt = claimStringOrNull(raw.heartbeatAt);
  const expiresAt = claimStringOrNull(raw.expiresAt);
  if (!cardId || !holder || !state || !claimedAt || !heartbeatAt || !expiresAt) return null;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
  const listeners = Array.isArray(raw.listeners)
    ? raw.listeners.map(mapClaimListener).filter((l): l is CardClaimListener => Boolean(l)).slice(0, 10)
    : [];
  return {
    cardId,
    lane: claimStringOrNull(raw.lane) ?? holder.lane,
    holder,
    state,
    claimedAt,
    heartbeatAt,
    expiresAt,
    ageMs: num(raw.ageMs),
    leaseRemainingMs: num(raw.leaseRemainingMs),
    renewals: Math.floor(num(raw.renewals)),
    listeners,
  };
}

export function mapCardHistory(value: unknown): CardHistoryEvent[] {
  if (!Array.isArray(value)) return [];
  const out: CardHistoryEvent[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const cardId = claimStringOrNull(raw.cardId);
    if (!cardId || typeof raw.type !== 'string' || !CARD_HISTORY_EVENT_SET.has(raw.type)) continue;
    const holder = mapClaimHolder(raw.holder);
    out.push({
      at: claimStringOrNull(raw.at),
      cardId,
      lane: claimStringOrNull(raw.lane) ?? holder?.lane ?? '',
      type: raw.type as CardHistoryEventType,
      actor: claimStringOrNull(raw.actor),
      holder,
      from: claimStringOrNull(raw.from),
      to: claimStringOrNull(raw.to),
      detail: claimStringOrNull(raw.detail),
    });
  }
  return out.slice(-100);
}

function mapVerificationReceipt(value: unknown): VerificationReceipt | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const command = stringOrNull(raw.command);
  if (!command) return null;
  const kindRaw = stringOrNull(raw.kind);
  const kind: VerificationReceipt['kind'] = ['test', 'lint', 'typecheck', 'build', 'check'].includes(String(kindRaw))
    ? (kindRaw as VerificationReceipt['kind'])
    : 'check';
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  const exitRaw = raw.exitCode ?? raw.exit_code;
  return {
    kind,
    command,
    ok: raw.ok === true,
    exitCode: typeof exitRaw === 'number' && Number.isFinite(exitRaw) ? exitRaw : null,
    passed: count(raw.passed),
    failed: count(raw.failed),
    total: count(raw.total),
  };
}

function mapVerificationReceipts(value: unknown): VerificationReceipt[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.map(mapVerificationReceipt).filter((r): r is VerificationReceipt => Boolean(r));
  return list.length > 0 ? list : null;
}

function mapOverlapWarning(value: unknown): SummaryOverlapWarning | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const path = stringOrNull(raw.path);
  const withCard = stringOrNull(raw.withCard ?? raw.with_card);
  if (!path || !withCard) return null;
  return {
    path,
    withCard,
    withLane: stringOrNull(raw.withLane ?? raw.with_lane),
    withWorkdir: stringOrNull(raw.withWorkdir ?? raw.with_workdir),
    withBranch: stringOrNull(raw.withBranch ?? raw.with_branch),
  };
}

function mapOverlapWarnings(value: unknown): SummaryOverlapWarning[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.map(mapOverlapWarning).filter((w): w is SummaryOverlapWarning => Boolean(w));
  return list.length > 0 ? list : null;
}

function mapWatchdogWarning(value: unknown): WatchdogWarning | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const code = stringOrNull(raw.code);
  if (!code) return null;
  const out: WatchdogWarning = {
    code,
    message: stringOrNull(raw.message) ?? '',
    at: stringOrNull(raw.at),
  };
  for (const [key, rawKey] of [
    ['observed', 'observed'],
    ['threshold', 'threshold'],
    ['observedMs', 'observedMs'],
    ['thresholdMs', 'thresholdMs'],
  ] as const) {
    const candidate = raw[rawKey] ?? (key === 'observedMs' ? raw.observed_ms : key === 'thresholdMs' ? raw.threshold_ms : undefined);
    if (typeof candidate === 'number' && Number.isFinite(candidate)) out[key] = candidate;
  }
  const signature = stringOrNull(raw.signature);
  if (signature) out.signature = signature;
  return out;
}

function mapWatchdogWarnings(value: unknown): WatchdogWarning[] | null {
  if (!Array.isArray(value)) return null;
  const list = value.map(mapWatchdogWarning).filter((w): w is WatchdogWarning => Boolean(w));
  return list.length > 0 ? list : null;
}

export function mapCardSummary(value: unknown): CardSummary | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const gitRaw = raw.git && typeof raw.git === 'object' && !Array.isArray(raw.git)
    ? (raw.git as Record<string, unknown>)
    : {};
  const int = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const commits = (Array.isArray(gitRaw.commits) ? gitRaw.commits : [])
    .map((c) => {
      if (!c || typeof c !== 'object') return null;
      const entry = c as Record<string, unknown>;
      const sha = stringOrNull(entry.sha);
      if (!sha) return null;
      return {sha, subject: stringOrNull(entry.subject) ?? ''};
    })
    .filter((c): c is SummaryGitCommit => Boolean(c));
  const uncommitted = (Array.isArray(gitRaw.uncommitted) ? gitRaw.uncommitted : [])
    .map((line) => stringOrNull(line))
    .filter((line): line is string => Boolean(line));
  const changedRaw = gitRaw.changedFiles ?? gitRaw.changed_files;
  const changedFiles = (Array.isArray(changedRaw) ? changedRaw : [])
    .map((f) => {
      if (!f || typeof f !== 'object') return null;
      const entry = f as Record<string, unknown>;
      const path = stringOrNull(entry.path);
      if (!path) return null;
      return {
        path,
        status: stringOrNull(entry.status) ?? 'modified',
        additions: int(entry.additions),
        deletions: int(entry.deletions),
      };
    })
    .filter((f): f is SummaryChangedFile => Boolean(f));
  const verificationRaw = raw.verification && typeof raw.verification === 'object' && !Array.isArray(raw.verification)
    ? (raw.verification as Record<string, unknown>)
    : {};
  const receipts = mapVerificationReceipts(verificationRaw.receipts) ?? [];
  const statusRaw = stringOrNull(verificationRaw.status);
  const verificationStatus: SummaryVerification['status'] =
    statusRaw === 'verified' || statusRaw === 'failed' || statusRaw === 'unverified'
      ? statusRaw
      : 'unverified';
  const numberOrNull = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  const overlapRaw = raw.overlaps;
  const overlaps = mapOverlapWarnings(overlapRaw) ?? [];
  const watchdogRaw = raw.watchdog && typeof raw.watchdog === 'object' && !Array.isArray(raw.watchdog)
    ? (raw.watchdog as Record<string, unknown>)
    : {};
  const warningList = mapWatchdogWarnings(watchdogRaw.warnings) ?? [];
  const worktreeRaw = raw.worktree && typeof raw.worktree === 'object' && !Array.isArray(raw.worktree)
    ? (raw.worktree as Record<string, unknown>)
    : null;
  const cleanupRaw = worktreeRaw?.cleanup && typeof worktreeRaw.cleanup === 'object'
    ? (worktreeRaw.cleanup as Record<string, unknown>)
    : null;
  const compact = stringOrNull(raw.compact) ?? '';
  if (!compact && commits.length === 0 && receipts.length === 0 && overlaps.length === 0 && warningList.length === 0) {
    // Keep explicit structured summaries even when empty, but never crash on junk.
    if (typeof raw.version !== 'number' && !raw.verification) return null;
  }
  return {
    version: numberOrNull(raw.version) ?? 1,
    cardId: stringOrNull(raw.cardId ?? raw.card_id),
    state: stringOrNull(raw.state),
    compact,
    git: {
      available: gitRaw.available === true,
      repoRoot: stringOrNull(gitRaw.repoRoot ?? gitRaw.repo_root),
      branch: stringOrNull(gitRaw.branch),
      head: stringOrNull(gitRaw.head),
      base: stringOrNull(gitRaw.base),
      commits,
      uncommitted,
      uncommittedCount: numberOrNull(gitRaw.uncommittedCount ?? gitRaw.uncommitted_count) ?? uncommitted.length,
      changedFiles,
      additions: int(gitRaw.additions),
      deletions: int(gitRaw.deletions),
    },
    verification: {
      status: verificationStatus,
      ok: verificationRaw.ok === true,
      verified: verificationRaw.verified === true,
      receiptsCount: numberOrNull(verificationRaw.receiptsCount ?? verificationRaw.receipts_count) ?? receipts.length,
      passedReceipts: numberOrNull(verificationRaw.passedReceipts ?? verificationRaw.passed_receipts) ?? 0,
      failedReceipts: numberOrNull(verificationRaw.failedReceipts ?? verificationRaw.failed_receipts) ?? 0,
      passed: numberOrNull(verificationRaw.passed),
      failed: numberOrNull(verificationRaw.failed),
      total: numberOrNull(verificationRaw.total),
      evidence: stringOrNull(verificationRaw.evidence),
      receipts,
    },
    overlaps,
    watchdog: {warnings: warningList},
    worktree: worktreeRaw
      ? {
          path: stringOrNull(worktreeRaw.path),
          branch: stringOrNull(worktreeRaw.branch),
          baseSha: stringOrNull(worktreeRaw.baseSha ?? worktreeRaw.base_sha),
          created: worktreeRaw.created === true,
          cleanup: cleanupRaw
            ? {
                ok: cleanupRaw.ok === true,
                removed: cleanupRaw.removed === true,
                reason: stringOrNull(cleanupRaw.reason),
              }
            : null,
        }
      : null,
    verifiedDone: raw.verifiedDone === true || raw.verified_done === true,
  };
}

export function mapCardControl(value: unknown): CardControl | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const cardId = claimStringOrNull(raw.cardId);
  const lane = normalizeLane(raw.lane);
  const action: CardControlAction | null = raw.action === 'start' || raw.action === 'priority' ? raw.action : null;
  const requestedAt = claimStringOrNull(raw.requestedAt);
  if (!cardId || !lane || !action || !requestedAt) return null;
  const priority = action === 'priority' && typeof raw.priority === 'number' && Number.isFinite(raw.priority)
    ? Math.min(100, Math.max(1, Math.floor(raw.priority)))
    : null;
  return {
    cardId,
    lane,
    action,
    priority,
    state: raw.state === 'started' ? 'started' : 'pending',
    requestedAt,
    actor: claimStringOrNull(raw.actor),
    reason: claimStringOrNull(raw.reason),
    startedAt: claimStringOrNull(raw.startedAt),
  };
}

export function mapCardControlAudit(value: unknown): CardControlAuditEvent[] {
  if (!Array.isArray(value)) return [];
  const results: CardControlResult[] = ['requested', 'denied', 'started', 'consumed'];
  const out: CardControlAuditEvent[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const cardId = claimStringOrNull(raw.cardId);
    const at = claimStringOrNull(raw.at);
    const action = raw.action === 'start' || raw.action === 'priority' ? raw.action : null;
    const result = typeof raw.result === 'string' && (results as string[]).includes(raw.result)
      ? (raw.result as CardControlResult)
      : null;
    if (!cardId || !at || !action || !result) continue;
    out.push({
      at,
      cardId,
      lane: normalizeLane(raw.lane),
      action,
      result,
      priority: typeof raw.priority === 'number' && Number.isFinite(raw.priority) ? Math.floor(raw.priority) : null,
      actor: claimStringOrNull(raw.actor),
      reason: claimStringOrNull(raw.reason),
      detail: claimStringOrNull(raw.detail),
    });
  }
  return out;
}

function mapCard(raw: Record<string, unknown>): DeckCard {
  const tokens = mapTokens(raw.tokens);
  const status = (['waiting', 'running', 'parked', 'done'].includes(String(raw.status))
    ? raw.status
    : 'waiting') as DeckCard['status'];
  const hostId = typeof raw.hostId === 'string' && raw.hostId ? raw.hostId : undefined;
  const summary = mapCardSummary(raw.summary);
  const summaryReceipts = summary?.verification.receipts ?? [];
  const receipts = mapVerificationReceipts(raw.verificationReceipts) ?? (summaryReceipts.length > 0 ? summaryReceipts : null);
  const overlaps = mapOverlapWarnings(raw.overlapWarnings) ?? (summary?.overlaps.length ? summary.overlaps : null);
  const warnings = mapWatchdogWarnings(raw.watchdogWarnings) ?? (summary?.watchdog.warnings.length ? summary.watchdog.warnings : null);
  const workdir = stringOrNull(raw.workdir);
  const worktree = summary?.worktree ?? null;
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
    tokens,
    costUsd: typeof raw.costUsd === 'number' && Number.isFinite(raw.costUsd) ? raw.costUsd : null,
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
    claim: mapCardClaim(raw.claim),
    history: mapCardHistory(raw.history),
    control: mapCardControl(raw.control),
    ...mapCardRuntime(raw),
    ...(summary ? {summary, summaryCompact: summary.compact || null} : {}),
    ...(receipts ? {verificationReceipts: receipts} : {}),
    ...(overlaps ? {overlapWarnings: overlaps} : {}),
    ...(warnings ? {watchdogWarnings: warnings} : {}),
    ...(workdir ? {workdir} : {}),
    ...(worktree ? {worktree} : {}),
  };
}

function mapCardRuntime(raw: Record<string, unknown>): Partial<DeckCard> {
  const out: Partial<DeckCard> = {};
  const heartbeatAt = stringOrNull(raw.heartbeatAt);
  if (heartbeatAt) out.heartbeatAt = heartbeatAt;
  const lastProgressAt = stringOrNull(raw.lastProgressAt);
  if (lastProgressAt) out.lastProgressAt = lastProgressAt;
  const lastProgressKind = stringOrNull(raw.lastProgressKind);
  if (lastProgressKind) out.lastProgressKind = lastProgressKind;
  const attempt = triageIntOrNull(raw.attempt);
  if (attempt !== null) out.attempt = attempt;
  const maxAttempts = triageIntOrNull(raw.maxAttempts);
  if (maxAttempts !== null) out.maxAttempts = maxAttempts;
  const retryNotBefore = stringOrNull(raw.retryNotBefore);
  if (retryNotBefore) out.retryNotBefore = retryNotBefore;
  const timeoutReason = stringOrNull(raw.timeoutReason);
  if (timeoutReason) out.timeoutReason = timeoutReason;
  const timeoutElapsedMs = triageIntOrNull(raw.timeoutElapsedMs, 0);
  if (timeoutElapsedMs !== null) out.timeoutElapsedMs = timeoutElapsedMs;
  const timeoutLimitMs = triageIntOrNull(raw.timeoutLimitMs, 0);
  if (timeoutLimitMs !== null) out.timeoutLimitMs = timeoutLimitMs;
  const waitingElapsedMinutes = typeof raw.waitingElapsedMinutes === 'number' && Number.isFinite(raw.waitingElapsedMinutes)
    ? raw.waitingElapsedMinutes
    : null;
  if (waitingElapsedMinutes !== null) out.waitingElapsedMinutes = waitingElapsedMinutes;
  const needsMeReason = stringOrNull(raw.needsMeReason);
  if (needsMeReason) out.needsMeReason = needsMeReason;
  const needsMeClassification = normalizeFailureClassification(raw.needsMeClassification);
  if (needsMeClassification) out.needsMeClassification = needsMeClassification;
  const changedSincePrevious = stringOrNull(raw.changedSincePrevious);
  if (changedSincePrevious) out.changedSincePrevious = changedSincePrevious;
  return out;
}

function mapAlert(raw: Record<string, unknown>): DeckAlert {
  const kind = String(raw.kind ?? 'host');
  return {
    id: String(raw.id ?? kind),
    severity: raw.severity === 'critical' ? 'error' : raw.severity === 'info' ? 'info' : 'warning',
    kind: kind === 'needs-decision' ? 'parked-decision' : kind === 'unverified-done' ? 'unverified-done' : kind === 'waiting-stuck' ? 'waiting-stuck' : 'host',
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

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

const REPLAY_KINDS: readonly ReplayTraceEvent['kind'][] = [
  'start',
  'tool',
  'subagent',
  'compaction',
  'error',
  'verify',
  'finish',
];

const HISTORY_OUTCOMES: readonly HistoricalSessionRecord['outcome'][] = [
  'verified',
  'mismatch',
  'unverified',
  'running',
  'error',
];

function mapReplayEvents(value: unknown): ReplayTraceEvent[] {
  if (!Array.isArray(value)) return [];
  const events: ReplayTraceEvent[] = [];
  for (const item of value.slice(0, 80)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const kind = REPLAY_KINDS.includes(raw.kind as ReplayTraceEvent['kind'])
      ? (raw.kind as ReplayTraceEvent['kind'])
      : 'finish';
    const time = nullableString(raw.time);
    if (!time) continue;
    events.push({
      offsetMin: finiteNumber(raw.offsetMin) ?? 0,
      time,
      kind,
      labelEn: nullableString(raw.labelEn) ?? time,
      labelHe: nullableString(raw.labelHe) ?? nullableString(raw.labelEn) ?? time,
      tool: nullableString(raw.tool),
      contextPct: finiteNumber(raw.contextPct),
      tokensCumulative: finiteNumber(raw.tokensCumulative) ?? 0,
    });
  }
  return events;
}

function mapHistoricalSessions(value: unknown): HistoricalSessionRecord[] {
  if (!Array.isArray(value)) return [];
  const out: HistoricalSessionRecord[] = [];
  for (const item of value.slice(0, 120)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const id = nullableString(raw.id);
    const title = nullableString(raw.title);
    const startedAt = nullableString(raw.startedAt);
    if (!id || !title || !startedAt) continue;
    const outcome = HISTORY_OUTCOMES.includes(raw.outcome as HistoricalSessionRecord['outcome'])
      ? (raw.outcome as HistoricalSessionRecord['outcome'])
      : 'unverified';
    const duration = finiteNumber(raw.durationMinutes) ?? 0;
    out.push({
      id,
      title,
      project: nullableString(raw.project),
      agent: nullableString(raw.agent),
      model: nullableString(raw.model),
      startedAt,
      durationMinutes: duration,
      waitMinutes: finiteNumber(raw.waitMinutes),
      cycleMinutes: finiteNumber(raw.cycleMinutes) ?? duration,
      contextPeakPct: finiteNumber(raw.contextPeakPct),
      compactions: finiteNumber(raw.compactions),
      tokensTotal: finiteNumber(raw.tokensTotal) ?? 0,
      costUsd: finiteNumber(raw.costUsd),
      outcome,
      toolCallsCount: finiteNumber(raw.toolCallsCount),
      replayEvents: mapReplayEvents(raw.replayEvents),
      modelSwitches: mapModelSwitches(raw.modelSwitches),
    });
  }
  return out;
}

function mapSnapshotHistory(value: unknown): StoredSnapshotEntry[] {
  if (!Array.isArray(value)) return [];
  const out: StoredSnapshotEntry[] = [];
  for (const item of value.slice(-240)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const capturedAt = nullableString(raw.capturedAt);
    if (!capturedAt || !Number.isFinite(Date.parse(capturedAt))) continue;
    out.push({
      id: nullableString(raw.id) ?? `snap-${capturedAt}`,
      capturedAt,
      doneToday: finiteNumber(raw.doneToday) ?? 0,
      totalToday: finiteNumber(raw.totalToday) ?? 0,
      tokensToday: finiteNumber(raw.tokensToday) ?? 0,
      costUsdToday: finiteNumber(raw.costUsdToday) ?? 0,
      mismatchCount: finiteNumber(raw.mismatchCount) ?? 0,
      activeCards: finiteNumber(raw.activeCards) ?? 0,
    });
  }
  return out.sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

function mapActivityHeatmap(value: unknown): ActivityHeatmapCell[] {
  if (!Array.isArray(value)) return [];
  const out: ActivityHeatmapCell[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const dayIndex = finiteNumber(raw.dayIndex);
    const slotIndex = finiteNumber(raw.slotIndex);
    const dayDate = nullableString(raw.dayDate);
    const slotLabel = nullableString(raw.slotLabel);
    if (dayIndex === null || slotIndex === null || !dayDate || !slotLabel) continue;
    out.push({
      dayIndex: Math.max(0, Math.min(6, Math.floor(dayIndex))),
      dayDate,
      slotIndex: Math.max(0, Math.min(5, Math.floor(slotIndex))),
      slotLabel,
      actionsCount: finiteNumber(raw.actionsCount) ?? 0,
      tokensCount: finiteNumber(raw.tokensCount) ?? 0,
    });
  }
  return out;
}

function mapSankeyFlows(value: unknown): SankeyEdgeRecord[] {
  if (!Array.isArray(value)) return [];
  const out: SankeyEdgeRecord[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const agent = nullableString(raw.agent);
    const tool = nullableString(raw.tool);
    const outcome = raw.outcome === 'verified' || raw.outcome === 'active' || raw.outcome === 'mismatch' || raw.outcome === 'error'
      ? raw.outcome
      : null;
    if (!agent || !tool || !outcome) continue;
    out.push({
      agent,
      tool,
      outcome,
      count: finiteNumber(raw.count) ?? 0,
      tokens: finiteNumber(raw.tokens) ?? 0,
    });
  }
  return out;
}

function mapPreviousPeriod(value: unknown): PreviousPeriodComparison | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const fields = [
    'prev7dTokens',
    'prev7dCostUsd',
    'prev7dDone',
    'prevAvgCycleMin',
    'prevAvgWaitMin',
    'prevVerificationRatePct',
  ] as const;
  if (fields.some((field) => finiteNumber(raw[field]) === null)) return undefined;
  return {
    prev7dTokens: finiteNumber(raw.prev7dTokens) ?? 0,
    prev7dCostUsd: finiteNumber(raw.prev7dCostUsd) ?? 0,
    prev7dDone: finiteNumber(raw.prev7dDone) ?? 0,
    prevAvgCycleMin: finiteNumber(raw.prevAvgCycleMin) ?? 0,
    prevAvgWaitMin: finiteNumber(raw.prevAvgWaitMin) ?? 0,
    prevVerificationRatePct: finiteNumber(raw.prevVerificationRatePct) ?? 0,
  };
}

function mapDailyTotals(value: unknown): DailyTotal[] {
  if (!Array.isArray(value)) return [];
  const out: DailyTotal[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const raw = item as Record<string, unknown>;
    const date = nullableString(raw.date);
    if (!date) continue;
    const day: DailyTotal = {
      date,
      tokens: finiteNumber(raw.tokens) ?? 0,
      costUsd: finiteNumber(raw.costUsd) ?? 0,
      done: finiteNumber(raw.done) ?? 0,
    };
    const verified = finiteNumber(raw.verified);
    const unverified = finiteNumber(raw.unverified);
    const mismatch = finiteNumber(raw.mismatch);
    const needsDecision = finiteNumber(raw.needsDecision);
    const avgCycleMinutes = finiteNumber(raw.avgCycleMinutes);
    if (verified !== null) day.verified = verified;
    if (unverified !== null) day.unverified = unverified;
    if (mismatch !== null) day.mismatch = mismatch;
    if (needsDecision !== null) day.needsDecision = needsDecision;
    if (avgCycleMinutes !== null) day.avgCycleMinutes = avgCycleMinutes;
    out.push(day);
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

export const MAX_PROGRESS_EVENTS = 500;

function progressTextOrNull(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text ? text : null;
}

function mapBlockedBy(value: unknown): ProgressEventBlockedBy | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' || typeof value === 'number') {
    const cardId = progressTextOrNull(value);
    return cardId ? {lane: null, cardId} : null;
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const lane = normalizeLane(raw.lane ?? raw.laneName ?? null);
  const cardId = progressTextOrNull(raw.cardId ?? raw.card_id ?? null);
  return lane || cardId ? {lane, cardId} : null;
}

// Null-safe mapping of one bridge/collector progress event. Unknown types,
// malformed objects and events without a positive integer seq map to null.
export function mapProgressEvent(value: unknown): ProgressEvent | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!(PROGRESS_EVENT_TYPES as readonly string[]).includes(type)) return null;
  const seqRaw = Number(raw.seq);
  if (!Number.isSafeInteger(seqRaw) || seqRaw <= 0) return null;
  const seq = seqRaw;
  const id = progressTextOrNull(raw.id) ?? `evt_${seq}`;
  const waitedRaw = Number(raw.waitedMs);
  const waitedMs =
    raw.waitedMs !== null && raw.waitedMs !== undefined && raw.waitedMs !== '' &&
    Number.isFinite(waitedRaw) && waitedRaw >= 0
      ? Math.floor(waitedRaw)
      : null;
  return {
    id,
    seq,
    type: type as ProgressEventType,
    at: progressTextOrNull(raw.at),
    lane: normalizeLane(raw.lane),
    cardId: progressTextOrNull(raw.cardId),
    state: progressTextOrNull(raw.state),
    reason: progressTextOrNull(raw.reason),
    classification: progressTextOrNull(raw.classification),
    resolution: progressTextOrNull(raw.resolution),
    waitedMs,
    blockedBy: mapBlockedBy(raw.blockedBy),
    scope: progressTextOrNull(raw.scope),
    project: progressTextOrNull(raw.project),
  };
}

// Maps an event array null-safely: skips malformed/unknown entries, dedupes by
// id (first occurrence wins), preserves input order and caps to the newest 500.
export function mapProgressEvents(value: unknown): ProgressEvent[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: ProgressEvent[] = [];
  for (const entry of value) {
    const event = mapProgressEvent(entry);
    if (!event || seen.has(event.id)) continue;
    seen.add(event.id);
    out.push(event);
  }
  return out.length > MAX_PROGRESS_EVENTS ? out.slice(-MAX_PROGRESS_EVENTS) : out;
}

// Null-safe mapping of the collector snapshot's `bridgeHeartbeat`; never guessed.
export function mapBridgeHeartbeat(value: unknown): BridgeHeartbeat | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const at = typeof raw.at === 'string' && raw.at.trim() ? raw.at : null;
  const intervalMs = finiteNumber(raw.intervalMs);
  const ageSec = finiteNumber(raw.ageSec);
  if (!at || intervalMs === null || intervalMs <= 0 || ageSec === null || ageSec < 0) return null;
  const lanes: LaneId[] = [];
  if (Array.isArray(raw.lanes)) {
    for (const entry of raw.lanes) {
      const lane = normalizeLane(entry);
      if (lane && !lanes.includes(lane)) lanes.push(lane);
    }
  }
  return {
    at,
    ageSec: Math.max(0, Math.round(ageSec)),
    alive: raw.alive === true,
    intervalMs: Math.floor(intervalMs),
    lanes,
  };
}

function mapFactoryMachine(raw: unknown): FactoryMachine | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id : null;
  if (!id) return null;
  const count = (v: unknown) => {
    const n = finiteNumber(v);
    return n !== null && n >= 0 ? Math.floor(n) : 0;
  };
  return {
    id,
    kind: typeof r.kind === 'string' && r.kind ? r.kind : null,
    route: typeof r.route === 'string' && r.route ? r.route : null,
    isolation: typeof r.isolation === 'string' && r.isolation ? r.isolation : null,
    isolationVerified: r.isolationVerified === true,
    eligible: r.eligible === true,
    status: typeof r.status === 'string' && r.status ? r.status : 'unknown',
    online: r.online === true,
    currentJobId: typeof r.currentJobId === 'string' && r.currentJobId ? r.currentJobId : null,
    lastSeenAt: typeof r.lastSeenAt === 'string' && r.lastSeenAt ? r.lastSeenAt : null,
    lastHeartbeatAt: typeof r.lastHeartbeatAt === 'string' && r.lastHeartbeatAt ? r.lastHeartbeatAt : null,
    heartbeatAgeSec: finiteNumber(r.heartbeatAgeSec),
    lastProgress: typeof r.lastProgress === 'string' && r.lastProgress ? r.lastProgress : null,
    lastError: typeof r.lastError === 'string' && r.lastError ? r.lastError : null,
    doneJobs: count(r.doneJobs),
  };
}

function mapFactoryJob(raw: unknown): FactoryJob | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' && r.id.trim() ? r.id : null;
  if (!id) return null;
  const count = (v: unknown) => {
    const n = finiteNumber(v);
    return n !== null && n >= 0 ? Math.floor(n) : 0;
  };
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const usageRaw = r.usage && typeof r.usage === 'object' && !Array.isArray(r.usage) ? (r.usage as Record<string, unknown>) : {};
  return {
    id,
    title: text(r.title) ?? id,
    project: text(r.project),
    lane: text(r.lane),
    role: text(r.role),
    route: text(r.route) ?? 'auto',
    routeRequested: text(r.routeRequested),
    machineId: text(r.machineId),
    status: text(r.status) ?? 'unknown',
    attempts: count(r.attempts),
    maxAttempts: count(r.maxAttempts),
    timeBudgetMs: finiteNumber(r.timeBudgetMs),
    queuedAt: text(r.queuedAt),
    startedAt: text(r.startedAt),
    heartbeatAt: text(r.heartbeatAt),
    heartbeatAgeSec: finiteNumber(r.heartbeatAgeSec),
    finishedAt: text(r.finishedAt),
    parkedReason: text(r.parkedReason),
    lastFailureReason: text(r.lastFailureReason),
    proofVerified: r.proofVerified === true,
    proofCommand: text(r.proofCommand),
    usage: {tokens: count(usageRaw.tokens), ms: count(usageRaw.ms)},
  };
}

function mapFactoryAudit(raw: unknown): FactoryAuditEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' && v ? v : null);
  return {
    at: text(r.at),
    type: text(r.type),
    jobId: text(r.jobId),
    machineId: text(r.machineId),
    attempt: finiteNumber(r.attempt),
    reason: text(r.reason),
    code: text(r.code),
  };
}

// Null-safe mapping of the collector's opt-in factory fleet snapshot. Never
// guesses missing machines/jobs/counts; malformed entries are dropped.
export function mapFactorySnapshot(value: unknown): FactorySnapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const r = value as Record<string, unknown>;
  const countsRaw = r.counts && typeof r.counts === 'object' && !Array.isArray(r.counts) ? (r.counts as Record<string, unknown>) : {};
  const count = (v: unknown) => {
    const n = finiteNumber(v);
    return n !== null && n >= 0 ? Math.floor(n) : 0;
  };
  return {
    fleetVersion: count(r.fleetVersion),
    coordinatorVersion: typeof r.coordinatorVersion === 'string' && r.coordinatorVersion ? r.coordinatorVersion : null,
    generatedAt: typeof r.generatedAt === 'string' && r.generatedAt ? r.generatedAt : null,
    counts: {
      jobs: count(countsRaw.jobs),
      queued: count(countsRaw.queued),
      running: count(countsRaw.running),
      done: count(countsRaw.done),
      parked: count(countsRaw.parked),
      onlineMachines: count(countsRaw.onlineMachines),
      activeMachines: count(countsRaw.activeMachines),
    },
    machines: Array.isArray(r.machines) ? r.machines.map(mapFactoryMachine).filter((m): m is FactoryMachine => Boolean(m)) : [],
    jobs: Array.isArray(r.jobs) ? r.jobs.map(mapFactoryJob).filter((j): j is FactoryJob => Boolean(j)) : [],
    recentAudit: Array.isArray(r.recentAudit) ? r.recentAudit.map(mapFactoryAudit).filter((a): a is FactoryAuditEvent => Boolean(a)) : [],
  };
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
  const daily = mapDailyTotals(collector.totals.sevenDays?.daily);
  const sevenDayTokens = daily.reduce((sum, day) => sum + day.tokens, 0);
  const sevenDayCost = Number(daily.reduce((sum, day) => sum + day.costUsd, 0).toFixed(2));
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
    historicalSessions: mapHistoricalSessions(collector.historicalSessions),
    snapshotHistory: mapSnapshotHistory(collector.snapshotHistory),
    configHealth: [],
    previousPeriod: mapPreviousPeriod(collector.previousPeriod),
    activityHeatmap: mapActivityHeatmap(collector.activityHeatmap),
    sankeyFlows: mapSankeyFlows(collector.sankeyFlows),
    hosts: [],
    collectorDiagnostics: undefined,
    // Live progress log + bridge heartbeat replace any demo values entirely.
    progressEvents: mapProgressEvents(collector.progressEvents),
    bridgeHeartbeat: mapBridgeHeartbeat(collector.bridgeHeartbeat),
    factory: mapFactorySnapshot(collector.factory),
    cardClaims: Array.isArray(collector.cardClaims)
      ? collector.cardClaims.map(mapCardClaim).filter((c): c is CardClaim => Boolean(c))
      : [],
    cardHistory: mapCardHistory(collector.cardHistory),
    cardControls: Array.isArray(collector.cardControls)
      ? collector.cardControls.map(mapCardControl).filter((c): c is CardControl => Boolean(c))
      : [],
    cardControlHistory: mapCardControlAudit(collector.cardControlHistory),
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
      sevenDays: {
        tokens: daily.length > 0 ? sevenDayTokens : 0,
        costUsd: daily.length > 0 ? sevenDayCost : 0,
        daily,
      },
    },
  };
}
