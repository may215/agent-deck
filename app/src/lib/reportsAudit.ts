import type {AgentDeckSnapshot, DeckCard} from '../types/snapshot.ts';

export type ReportAuditState =
  | 'verified'
  | 'mismatch'
  | 'unverified'
  | 'needs-decision'
  | 'in-progress';

export interface ReportAuditRecord {
  card: DeckCard;
  auditState: ReportAuditState;
  isMismatch: boolean;
  mismatchReason: 'missing-evidence' | 'contradicting-evidence' | null;
  reportedTime: string | null;
  ageMinutes: number | null;
  activeTokens: number | null;
  allTokens: number | null;
}

function parseHhMmToMinutes(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = value.match(/^(\d{2}):(\d{2})/);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (Number.isNaN(hh) || Number.isNaN(mm)) return null;
  return hh * 60 + mm;
}

function parseIsoMs(value: string | null | undefined): number | null {
  if (!value || !value.includes('T')) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Display helper: ISO report timestamps show HH:MM UTC; legacy HH:MM stays as-is. */
export function formatReportTime(value: string | null | undefined): string {
  if (!value) return '—';
  if (value.includes('T')) {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
  }
  return value;
}

export function extractReportedTime(card: DeckCard): string | null {
  if (card.audit?.reportedAt) return card.audit.reportedAt;
  if (card.lastActivity && card.lastActivity.includes('T')) return card.lastActivity;
  const match = card.lastActivity?.match(/^(\d{2}:\d{2})/);
  if (match) return match[1];
  return card.startedAt ?? null;
}

export function computeAgeMinutes(
  reportedTime: string | null,
  snapshotCapturedAt: string
): number | null {
  const repMs = parseIsoMs(reportedTime);
  const capMs = parseIsoMs(snapshotCapturedAt);
  if (repMs !== null && capMs !== null) {
    const diffMs = capMs - repMs;
    return diffMs >= 0 ? Math.floor(diffMs / 60_000) : null;
  }
  const repMin = parseHhMmToMinutes(reportedTime);
  const capMatch = snapshotCapturedAt.match(/T(\d{2}):(\d{2})/);
  if (repMin === null || !capMatch) return null;
  const capMin = Number(capMatch[1]) * 60 + Number(capMatch[2]);
  if (Number.isNaN(capMin)) return null;
  const diff = capMin - repMin;
  return diff >= 0 ? diff : diff + 24 * 60;
}

export function classifyCardReport(
  card: DeckCard,
  snapshotCapturedAt: string
): ReportAuditRecord {
  const ver = card.verification;
  const reportedTime = extractReportedTime(card);
  const ageMinutes = computeAgeMinutes(reportedTime, snapshotCapturedAt);

  const activeTokens = card.tokens
    ? (card.tokens.input ?? 0) + (card.tokens.output ?? 0) + (card.tokens.reasoning ?? 0)
    : null;
  const allTokens = card.tokens
    ? (card.tokens.input ?? 0) +
      (card.tokens.output ?? 0) +
      (card.tokens.reasoning ?? 0) +
      (card.tokens.cacheRead ?? 0) +
      (card.tokens.cacheWrite ?? 0)
    : null;

  let auditState: ReportAuditState;
  let isMismatch = false;
  let mismatchReason: ReportAuditRecord['mismatchReason'] = null;

  if (card.status === 'parked') {
    auditState = 'needs-decision';
  } else if (card.status === 'done') {
    const hasContradiction =
      ver?.testsPassed !== null &&
      ver?.testsPassed !== undefined &&
      ver?.testsTotal !== null &&
      ver?.testsTotal !== undefined &&
      ver.testsPassed < ver.testsTotal;

    const missingEvidence = !ver?.evidence || ver.evidence.trim() === '';

    if (ver?.status === 'verified' && !hasContradiction && !missingEvidence) {
      auditState = 'verified';
    } else if (hasContradiction) {
      auditState = 'mismatch';
      isMismatch = true;
      mismatchReason = 'contradicting-evidence';
    } else if (ver?.claimed && missingEvidence) {
      auditState = 'mismatch';
      isMismatch = true;
      mismatchReason = 'missing-evidence';
    } else {
      auditState = 'unverified';
    }
  } else {
    auditState = 'in-progress';
  }

  return {
    card,
    auditState,
    isMismatch,
    mismatchReason,
    reportedTime,
    ageMinutes,
    activeTokens,
    allTokens,
  };
}

export interface ReportsSummaryStats {
  reportsToday: number;
  verified: number;
  unverified: number;
  mismatch: number;
  needsDecision: number;
  inProgress: number;
  doneTotal: number;
  verificationRatePct: number;
}

export function buildReportsAudit(snapshot: AgentDeckSnapshot): {
  records: ReportAuditRecord[];
  mismatchQueue: ReportAuditRecord[];
  summary: ReportsSummaryStats;
} {
  const records = snapshot.cards.map((card) =>
    classifyCardReport(card, snapshot.health.capturedAt)
  );

  // Disjoint audit categories so no card is ever double-counted in the summary strip
  const verified = records.filter((r) => r.auditState === 'verified').length;
  const unverified = records.filter((r) => r.auditState === 'unverified').length;
  const mismatch = records.filter((r) => r.auditState === 'mismatch').length;
  const needsDecision = records.filter((r) => r.auditState === 'needs-decision').length;
  const inProgress = records.filter((r) => r.auditState === 'in-progress').length;

  const doneTotal = verified + unverified + mismatch;
  const reportsToday = verified + unverified + mismatch + needsDecision;

  const verificationRatePct =
    doneTotal > 0 ? Math.round((verified / doneTotal) * 100) : 0;

  // Mismatch queue: oldest first (largest ageMinutes first)
  const mismatchQueue = records
    .filter((r) => r.isMismatch)
    .sort((a, b) => (b.ageMinutes ?? -1) - (a.ageMinutes ?? -1));

  return {
    records,
    mismatchQueue,
    summary: {
      reportsToday,
      verified,
      unverified,
      mismatch,
      needsDecision,
      inProgress,
      doneTotal,
      verificationRatePct,
    },
  };
}
