import type {
  ConfigHealthCheck,
  HistoricalSessionRecord,
  ModelSwitchEvent,
  ReplayTraceEvent,
} from '../types/snapshot.ts';

export interface ModelSwitchSummary {
  status: 'unknown' | 'known';
  switches: ModelSwitchEvent[];
  count: number;
}

function normalizeSummaryField(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * null/undefined (or non-array) modelSwitches -> 'unknown' (no source).
 * An array (even empty) -> 'known' with sanitized entries: non-object entries
 * are dropped, non-string/empty/whitespace fields become null, source order is
 * preserved, and values are never invented or inferred from session.model.
 */
export function getModelSwitchSummary(
  source: {modelSwitches?: ModelSwitchEvent[] | null} | null | undefined
): ModelSwitchSummary {
  const raw: unknown = source?.modelSwitches;
  if (raw === null || raw === undefined || !Array.isArray(raw)) {
    return {status: 'unknown', switches: [], count: 0};
  }

  const switches: ModelSwitchEvent[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    switches.push({
      at: normalizeSummaryField(record.at),
      from: normalizeSummaryField(record.from),
      to: normalizeSummaryField(record.to),
    });
  }

  return {status: 'known', switches, count: switches.length};
}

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

export interface SessionCompareDeltas {
  baselineId: string;
  targetId: string;
  tokensDelta: number;
  costUsdDelta: number | null;
  durationMinutesDelta: number;
  contextPeakPctDelta: number | null;
  compactionsDelta: number | null;
}

export function computeSessionCompareDeltas(
  baseline: HistoricalSessionRecord,
  target: HistoricalSessionRecord
): SessionCompareDeltas {
  return {
    baselineId: baseline.id,
    targetId: target.id,
    tokensDelta: target.tokensTotal - baseline.tokensTotal,
    costUsdDelta:
      typeof baseline.costUsd === 'number' && typeof target.costUsd === 'number'
        ? Number((target.costUsd - baseline.costUsd).toFixed(2))
        : null,
    durationMinutesDelta: target.durationMinutes - baseline.durationMinutes,
    contextPeakPctDelta:
      typeof baseline.contextPeakPct === 'number' && typeof target.contextPeakPct === 'number'
        ? target.contextPeakPct - baseline.contextPeakPct
        : null,
    compactionsDelta:
      typeof baseline.compactions === 'number' && typeof target.compactions === 'number'
        ? target.compactions - baseline.compactions
        : null,
  };
}

export interface OvernightReportSummary {
  snapshotsAnalyzed: number;
  cardsCompleted: number;
  verifiedSessions: number;
  mismatchesDetected: number;
  totalTokens: number;
  totalCostUsd: number;
  topSessionTitle: string | null;
  windowStartIso: string | null;
  windowEndIso: string | null;
}

export function buildOvernightReport(
  snapshots: readonly import('../types/snapshot.ts').StoredSnapshotEntry[],
  sessions: readonly HistoricalSessionRecord[]
): OvernightReportSummary {
  const sorted = [...snapshots].sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  const latest = sorted[sorted.length - 1];
  const verifiedSessions = sessions.filter((s) => s.outcome === 'verified').length;
  const topSession = [...sessions].sort((a, b) => b.tokensTotal - a.tokensTotal)[0] ?? null;

  return {
    snapshotsAnalyzed: sorted.length,
    cardsCompleted: latest?.doneToday ?? sessions.filter((s) => s.outcome === 'verified').length,
    verifiedSessions,
    mismatchesDetected:
      latest?.mismatchCount ?? sessions.filter((s) => s.outcome === 'mismatch').length,
    totalTokens: latest?.tokensToday ?? sessions.reduce((acc, s) => acc + s.tokensTotal, 0),
    totalCostUsd:
      latest?.costUsdToday ??
      Number(sessions.reduce((acc, s) => acc + (s.costUsd ?? 0), 0).toFixed(2)),
    topSessionTitle: topSession?.title ?? null,
    windowStartIso: sorted[0]?.capturedAt ?? null,
    windowEndIso: latest?.capturedAt ?? null,
  };
}

export function applyHistoryRetention<T extends {capturedAt: string}>(
  entries: readonly T[],
  retentionDays: number,
  nowIso: string
): {kept: T[]; purgedCount: number} {
  const nowMs = Date.parse(nowIso);
  const maxAgeMs = Math.max(1, retentionDays) * 24 * 60 * 60 * 1000;
  const kept: T[] = [];
  let purgedCount = 0;

  for (const entry of entries) {
    const ts = Date.parse(entry.capturedAt);
    if (Number.isFinite(nowMs) && Number.isFinite(ts) && nowMs - ts > maxAgeMs) {
      purgedCount += 1;
    } else {
      kept.push(entry);
    }
  }

  return {kept, purgedCount};
}

/**
 * Safely executes a read-only config health probe. If the probe throws, returns a
 * structured 'fail' check instead of crashing the collector or UI.
 */
export function runSafeConfigProbe(
  id: ConfigHealthCheck['id'],
  probeFn: () => {
    status: ConfigHealthCheck['status'];
    latencyMs: number | null;
    detailEn: string;
    detailHe: string;
    remediationEn: string;
    remediationHe: string;
  },
  nowIso = new Date().toISOString()
): ConfigHealthCheck {
  try {
    const res = probeFn();
    return {
      id,
      status: res.status,
      latencyMs: res.latencyMs,
      lastCheckedAt: nowIso,
      detailEn: res.detailEn,
      detailHe: res.detailHe,
      remediationEn: res.remediationEn,
      remediationHe: res.remediationHe,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      id,
      status: 'fail',
      latencyMs: null,
      lastCheckedAt: nowIso,
      detailEn: `Probe failed safely: ${msg}`,
      detailHe: `בדיקת תקינות נכשלה באופן מבוקר: ${msg}`,
      remediationEn: `Verify local ${id} configuration and retry read-only probe.`,
      remediationHe: `בדוק את תצורת ${id} המקומית והרץ שוב בדיקת קריאה בלבד.`,
    };
  }
}

export function getConfigCheckStaleAgeSec(
  check: ConfigHealthCheck,
  nowIso: string
): number | null {
  if (!check.lastCheckedAt) return null;
  const checkMs = Date.parse(check.lastCheckedAt);
  const nowMs = Date.parse(nowIso);
  if (!Number.isFinite(checkMs) || !Number.isFinite(nowMs)) return null;
  return Math.max(0, Math.round((nowMs - checkMs) / 1000));
}

