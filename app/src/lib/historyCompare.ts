import type {
  ConfigHealthCheck,
  HistoricalSessionRecord,
  ReplayTraceEvent,
} from '../types/snapshot.ts';

export function getReplayStepState(
  session: HistoricalSessionRecord,
  stepIndex: number
): {
  clampedIndex: number;
  currentEvent: ReplayTraceEvent | null;
  visibleEvents: ReplayTraceEvent[];
  progressPct: number;
} {
  const events = session.replayEvents;
  if (events.length === 0) {
    return {
      clampedIndex: 0,
      currentEvent: null,
      visibleEvents: [],
      progressPct: 0,
    };
  }
  const clampedIndex = Math.max(0, Math.min(events.length - 1, stepIndex));
  const currentEvent = events[clampedIndex];
  const visibleEvents = events.slice(0, clampedIndex + 1);
  const progressPct =
    events.length <= 1 ? 100 : Math.round((clampedIndex / (events.length - 1)) * 100);
  return {
    clampedIndex,
    currentEvent,
    visibleEvents,
    progressPct,
  };
}

export function toggleCompareSessionSelection(
  currentIds: readonly string[],
  targetId: string,
  maxCompare = 3
): string[] {
  if (currentIds.includes(targetId)) {
    return currentIds.filter((id) => id !== targetId);
  }
  if (currentIds.length >= maxCompare) {
    // Keep most recent (maxCompare - 1) and append targetId so comparison smoothly rotates up to 3
    return [...currentIds.slice(1), targetId];
  }
  return [...currentIds, targetId];
}

export function summarizeConfigHealth(checks: readonly ConfigHealthCheck[]): {
  total: number;
  passCount: number;
  warnCount: number;
  failCount: number;
  overallStatus: 'pass' | 'warn' | 'fail';
} {
  const passCount = checks.filter((c) => c.status === 'pass').length;
  const warnCount = checks.filter((c) => c.status === 'warn').length;
  const failCount = checks.filter((c) => c.status === 'fail').length;
  const overallStatus = failCount > 0 ? 'fail' : warnCount > 0 ? 'warn' : 'pass';
  return {
    total: checks.length,
    passCount,
    warnCount,
    failCount,
    overallStatus,
  };
}
