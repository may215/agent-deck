import type {
  AgentDeckSnapshot,
  CardFailure,
  DeckCard,
  FailureClassification,
  FailureKind,
  FailureTriageState,
  LaneId,
} from '../types/snapshot.ts';

export type FailureKindTranslationKey =
  | 'failureKindFailed'
  | 'failureKindBudget'
  | 'failureKindError'
  | 'failureKindDecision'
  | 'failureKindTransient';

export function getFailureKindTranslationKey(kind: FailureKind): FailureKindTranslationKey {
  if (kind === 'budget') return 'failureKindBudget';
  if (kind === 'error') return 'failureKindError';
  if (kind === 'decision') return 'failureKindDecision';
  if (kind === 'transient') return 'failureKindTransient';
  return 'failureKindFailed';
}

export function getFailureClassificationTranslationKey(
  classification: FailureClassification | null | undefined
): FailureKindTranslationKey | null {
  if (classification === 'budget') return 'failureKindBudget';
  if (classification === 'error') return 'failureKindError';
  if (classification === 'decision') return 'failureKindDecision';
  if (classification === 'transient') return 'failureKindTransient';
  return null;
}

export const FAILURE_TRIAGE_STATES: readonly FailureTriageState[] = [
  'retrying',
  'requeued',
  'split',
  'parked',
];

export function normalizeFailureTriageState(value: unknown): FailureTriageState | null {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return (FAILURE_TRIAGE_STATES as readonly string[]).includes(v)
    ? (v as FailureTriageState)
    : null;
}

export function getFailureTriageState(failure: CardFailure): FailureTriageState | null {
  return normalizeFailureTriageState(failure.resolution);
}

// A failure is parked in needs-me only when triage explicitly parked it.
export function isFailureParked(failure: CardFailure): boolean {
  return getFailureTriageState(failure) === 'parked';
}

// Retrying/requeued/split failures are handled automatically and are not
// parked needs-me items (they stay visible in the failures column).
export function isFailureAutoHandled(failure: CardFailure): boolean {
  const state = getFailureTriageState(failure);
  return state === 'retrying' || state === 'requeued' || state === 'split';
}

export function shortFailureText(value: string | null | undefined, max = 80): string | null {
  if (typeof value !== 'string') return null;
  const out = value.replace(/\s+/g, ' ').trim();
  if (!out) return null;
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

export function filterFailures(
  failures: readonly CardFailure[],
  filters: {searchQuery?: string; laneFilter?: 'all' | LaneId} = {}
): CardFailure[] {
  const q = (filters.searchQuery ?? '').trim().toLowerCase();
  const laneFilter = filters.laneFilter ?? 'all';
  return failures.filter((failure) => {
    if (laneFilter !== 'all' && failure.lane !== laneFilter) return false;
    if (!q) return true;
    const haystack = [
      failure.cardId,
      failure.title,
      failure.lane,
      failure.kind,
      failure.reason,
      failure.source,
      failure.project,
      failure.classification,
      failure.resolution,
      failure.sourceCardId,
      failure.attempt != null ? String(failure.attempt) : null,
      failure.maxAttempts != null ? String(failure.maxAttempts) : null,
      ...(failure.children ?? []),
      failure.evidence?.classification,
      failure.evidence?.reason,
      failure.evidence?.lastError,
      failure.evidence?.lastState,
      failure.evidence?.auditRef,
      ...(failure.evidence?.errors ?? []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function failureMatchesDate(failure: CardFailure, capturedAt: string): boolean {
  const day = capturedAt.slice(0, 10);
  return Boolean(day) && Boolean(failure.occurredAt) && failure.occurredAt!.slice(0, 10) === day;
}

export function countTodayFailures(snapshot: AgentDeckSnapshot): number {
  return (snapshot.failures ?? []).filter((failure) =>
    failureMatchesDate(failure, snapshot.health.capturedAt)
  ).length;
}

export function failureAgeMinutes(occurredAt: string | null, capturedAt: string): number {
  if (!occurredAt) return 0;
  const diff = Date.parse(capturedAt) - Date.parse(occurredAt);
  if (!Number.isFinite(diff) || diff <= 0) return 0;
  return Math.floor(diff / 60_000);
}

export function isCardNeedsMe(card: DeckCard, failure?: CardFailure | null): boolean {
  if (failure) return true;
  if (card.permissionPending) return true;
  if (card.status === 'parked') return true;
  if (card.status === 'done' && card.verification?.status === 'unverified') return true;
  return false;
}

export function isCardStuck(card: DeckCard, silentMinutes = 20): boolean {
  return (
    card.status === 'running' &&
    card.elapsedMinutes !== null &&
    card.elapsedMinutes !== undefined &&
    card.elapsedMinutes >= silentMinutes
  );
}
