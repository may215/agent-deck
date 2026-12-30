import type {
  CardChangesSummary,
  ProviderQuotaEntry,
  SessionContextDetail,
} from '../types/snapshot.ts';

export type QuotaAlertLevel = 'ok' | 'warn70' | 'warn85' | 'crit95';

export interface ComputedQuotaGauge {
  id: string;
  provider: string;
  model: string;
  window: '5h' | 'weekly';
  used: number;
  limit: number;
  remaining: number;
  usedPct: number;
  alertLevel: QuotaAlertLevel;
  hoursToEmpty: number | null;
  resetsAt: string;
}

export interface QuotaThresholdCrossing {
  key: string;
  quotaId: string;
  provider: string;
  model: string;
  window: '5h' | 'weekly';
  threshold: 70 | 85 | 95;
  usedPct: number;
}

export function classifyQuotaThreshold(usedPct: number): QuotaAlertLevel {
  if (usedPct >= 95) return 'crit95';
  if (usedPct >= 85) return 'warn85';
  if (usedPct >= 70) return 'warn70';
  return 'ok';
}

export function computeQuotaGauge(
  entry: ProviderQuotaEntry,
  manualLimitOverride?: number | null
): ComputedQuotaGauge {
  const effectiveLimit =
    typeof manualLimitOverride === 'number' && manualLimitOverride > 0
      ? manualLimitOverride
      : Math.max(1, entry.limit);
  const used = Math.max(0, entry.used);
  const remaining = Math.max(0, effectiveLimit - used);
  const usedPct = Math.round((used / effectiveLimit) * 1000) / 10;
  const alertLevel = classifyQuotaThreshold(usedPct);
  const hoursToEmpty =
    entry.burnRatePerHour > 0
      ? Math.round((remaining / entry.burnRatePerHour) * 100) / 100
      : null;

  return {
    id: entry.id,
    provider: entry.provider,
    model: entry.model,
    window: entry.window,
    used,
    limit: effectiveLimit,
    remaining,
    usedPct,
    alertLevel,
    hoursToEmpty,
    resetsAt: entry.resetsAt,
  };
}

/**
 * Emits a threshold crossing alert at most ONCE per (quotaId, threshold) crossing
 * when usage moves from below a threshold (70 / 85 / 95%) to at-or-above it.
 */
export function detectQuotaThresholdCrossings(
  previousEntries: readonly ProviderQuotaEntry[],
  nextEntries: readonly ProviderQuotaEntry[],
  alreadyFiredKeys: ReadonlySet<string>
): {crossings: QuotaThresholdCrossing[]; nextFiredKeys: Set<string>} {
  const thresholds: readonly (70 | 85 | 95)[] = [70, 85, 95];
  const prevById = new Map(previousEntries.map((item) => [item.id, computeQuotaGauge(item)]));
  const nextFiredKeys = new Set(alreadyFiredKeys);
  const crossings: QuotaThresholdCrossing[] = [];

  for (const next of nextEntries) {
    const nextGauge = computeQuotaGauge(next);
    const prevPct = prevById.get(next.id)?.usedPct ?? 0;

    for (const threshold of thresholds) {
      const key = `${next.id}:${threshold}`;
      if (prevPct < threshold && nextGauge.usedPct >= threshold && !nextFiredKeys.has(key)) {
        nextFiredKeys.add(key);
        crossings.push({
          key,
          quotaId: next.id,
          provider: next.provider,
          model: next.model,
          window: next.window,
          threshold,
          usedPct: nextGauge.usedPct,
        });
      }
    }
  }

  return {crossings, nextFiredKeys};
}

export interface SessionContextValidation {
  partsSum: number;
  matchesUsed: boolean;
  usedPct: number;
  isOver80Amber: boolean;
  compactionWarning: boolean;
}

export function validateSessionContext(ctx: SessionContextDetail): SessionContextValidation {
  const partsSum = ctx.parts.reduce((acc, p) => acc + Math.max(0, p.tokens), 0);
  const matchesUsed = partsSum === ctx.used;
  const usedPct = ctx.limit > 0 ? Math.round((ctx.used / ctx.limit) * 100) : 0;
  const isOver80Amber = usedPct >= 80;
  const compactionWarning =
    isOver80Amber ||
    (ctx.compactionPredictedInMinutes !== null && ctx.compactionPredictedInMinutes <= 15);

  return {
    partsSum,
    matchesUsed,
    usedPct,
    isOver80Amber,
    compactionWarning,
  };
}

const SECRET_PATH_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)(secrets?|credentials?|private)(\/|$|\.)/i,
  /\.(pem|key|p12|pfx|jks|keystore)$/i,
  /(^|\/)id_(rsa|ed25519|ecdsa)(\.pub)?$/i,
  /(^|\/)\.npmrc$/i,
  /(^|\/)service[-_]?account.*\.json$/i,
];

export function isSecretFilePath(filePath: string): boolean {
  const clean = filePath.trim();
  return SECRET_PATH_PATTERNS.some((rx) => rx.test(clean));
}

export function redactSecretPaths(paths: readonly string[]): string[] {
  return paths.map((p) => (isSecretFilePath(p) ? '[REDACTED_SECRET_PATH]' : p));
}

export function sanitizeCardChanges(changes: CardChangesSummary): CardChangesSummary {
  const safeFiles = redactSecretPaths(changes.files);
  const safeCommits = changes.commits.map((c) => ({
    ...c,
    message: c.message.replace(/(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,})/g, '[REDACTED_TOKEN]'),
  }));
  return {
    ...changes,
    files: safeFiles,
    additions: Math.max(0, changes.additions),
    deletions: Math.max(0, changes.deletions),
    commits: safeCommits,
    readOnlyVerified: true,
  };
}
