import type {
  AgentDeckSnapshot,
  CardFailure,
  DeckCard,
  FailureKind,
  LaneId,
} from '../types/snapshot.ts';

export function getFailureKindTranslationKey(
  kind: FailureKind
): 'failureKindFailed' | 'failureKindBudget' | 'failureKindError' {
  if (kind === 'budget') return 'failureKindBudget';
  if (kind === 'error') return 'failureKindError';
  return 'failureKindFailed';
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
