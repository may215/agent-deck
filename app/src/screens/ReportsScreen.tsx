import {useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Clock,
  FileCheck2,
  Inbox,
  Lock,
  PauseCircle,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot} from '../types/snapshot.ts';
import {formatInteger, formatMissing, formatUsd} from '../lib/format.ts';
import {
  buildReportsAudit,
  formatReportTime,
  type ReportAuditRecord,
  type ReportAuditState,
} from '../lib/reportsAudit.ts';
import {
  AnimatedNumber,
  GlassCard,
  StatusCapsule,
  type CapsuleTone,
} from '../components/GlassPrimitives.tsx';

interface ReportsScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  animationsPaused: boolean;
  reducedMotion: boolean;
  onSelectReport: (record: ReportAuditRecord) => void;
  t: TranslationDict;
}

export function ReportsScreen({
  snapshot,
  locale,
  animationsPaused,
  reducedMotion,
  onSelectReport,
  t,
}: ReportsScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReportAuditState>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [justVerifiedIds, setJustVerifiedIds] = useState<Record<string, boolean>>({});

  const prevStateRef = useRef<Map<string, ReportAuditState>>(new Map());
  const isStale = snapshot.health.stale;
  const numLocale = locale === 'he' ? 'he-IL' : 'en-US';

  const audit = useMemo(() => buildReportsAudit(snapshot), [snapshot]);

  // Detect transitions into 'verified' during Simulate Live for verification pulse
  useEffect(() => {
    const nextMap = new Map<string, ReportAuditState>();
    const newlyVerified: Record<string, boolean> = {};

    for (const rec of audit.records) {
      nextMap.set(rec.card.id, rec.auditState);
      const prev = prevStateRef.current.get(rec.card.id);
      if (prev && prev !== 'verified' && rec.auditState === 'verified') {
        newlyVerified[rec.card.id] = true;
      }
    }

    prevStateRef.current = nextMap;

    if (Object.keys(newlyVerified).length > 0 && !reducedMotion && !animationsPaused) {
      setJustVerifiedIds((cur) => ({...cur, ...newlyVerified}));
      const timer = window.setTimeout(() => {
        setJustVerifiedIds((cur) => {
          const copy = {...cur};
          for (const id of Object.keys(newlyVerified)) {
            delete copy[id];
          }
          return copy;
        });
      }, 2800);
      return () => window.clearTimeout(timer);
    }
  }, [audit.records, reducedMotion, animationsPaused]);

  const projects = useMemo(
    () =>
      Array.from(
        new Set(snapshot.cards.map((c) => c.project).filter((v): v is string => Boolean(v)))
      ),
    [snapshot.cards]
  );

  const agents = useMemo(
    () =>
      Array.from(
        new Set(snapshot.cards.map((c) => c.agent).filter((v): v is string => Boolean(v)))
      ),
    [snapshot.cards]
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    statusFilter !== 'all' ||
    projectFilter !== 'all' ||
    agentFilter !== 'all';

  const clearAllFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setProjectFilter('all');
    setAgentFilter('all');
  };

  const matchesFilters = (rec: ReportAuditRecord) => {
    if (statusFilter !== 'all' && rec.auditState !== statusFilter) return false;
    if (projectFilter !== 'all' && rec.card.project !== projectFilter) return false;
    if (agentFilter !== 'all' && rec.card.agent !== agentFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const haystack = [
        rec.card.id,
        rec.card.title,
        rec.card.project,
        rec.card.agent,
        rec.card.reportText,
        rec.card.verification?.claimed,
        rec.card.verification?.evidence,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  };

  const filteredRecords = useMemo(
    () => audit.records.filter(matchesFilters),
    [audit.records, statusFilter, projectFilter, agentFilter, searchQuery]
  );

  const filteredMismatches = useMemo(
    () => audit.mismatchQueue.filter(matchesFilters),
    [audit.mismatchQueue, statusFilter, projectFilter, agentFilter, searchQuery]
  );

  const formatAge = (ageMin: number | null) => {
    if (ageMin === null) return '—';
    if (ageMin < 60) {
      return locale === 'he' ? `לפני ${ageMin} דק׳` : `${ageMin}m ago`;
    }
    const hrs = Math.floor(ageMin / 60);
    const mins = ageMin % 60;
    return locale === 'he' ? `לפני ${hrs} שע׳ ${mins} דק׳` : `${hrs}h ${mins}m ago`;
  };

  const getAuditBadge = (
    rec: ReportAuditRecord
  ): {tone: CapsuleTone; label: string} => {
    switch (rec.auditState) {
      case 'verified':
        return {tone: 'verified', label: t.verifiedDone};
      case 'mismatch':
        return {tone: 'error', label: t.reportsSummaryMismatch};
      case 'unverified':
        return {tone: 'unverified', label: t.unverifiedDone};
      case 'needs-decision':
        return {tone: 'parked', label: t.reportsSummaryNeedsDecision};
      default:
        return {
          tone: rec.card.status === 'running' ? 'running' : 'waiting',
          label: rec.card.status === 'running' ? t.statusRunning : t.statusWaiting,
        };
    }
  };

  // Liquid Ring SVG geometry
  const ringRadius = 36;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (audit.summary.verificationRatePct / 100) * ringCircumference;

  return (
    <div className="grid grid-cols-4 lg:grid-cols-12 gap-4 lg:gap-6">
      {/* Row 1: Summary Strip + Verification Rate Liquid Ring */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          {/* 5 Disjoint Summary Counters */}
          <div className="flex flex-col gap-3 flex-1">
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
              <div className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
                  {t.reportsSummaryReportsToday}
                </span>
                <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  <AnimatedNumber value={audit.summary.reportsToday} />
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-emerald-800 dark:text-emerald-300">
                  {t.reportsSummaryVerified}
                </span>
                <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
                  <AnimatedNumber value={audit.summary.verified} />
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-amber-800 dark:text-amber-300">
                  {t.reportsSummaryUnverified}
                </span>
                <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  <AnimatedNumber value={audit.summary.unverified} />
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-red-800 dark:text-red-300">
                  {t.reportsSummaryMismatch}
                </span>
                <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-red-700 dark:text-red-300">
                  <AnimatedNumber value={audit.summary.mismatch} />
                </span>
              </div>

              <div className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                  {t.reportsSummaryNeedsDecision}
                </span>
                <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  <AnimatedNumber value={audit.summary.needsDecision} />
                </span>
              </div>
            </div>

            <p className="text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
              {audit.summary.verified} + {audit.summary.unverified} + {audit.summary.mismatch} +{' '}
              {audit.summary.needsDecision} = {audit.summary.reportsToday} · {t.filterInProgress}:{' '}
              {audit.summary.inProgress} ({audit.records.length})
            </p>
          </div>

          {/* Verification Rate Liquid Ring */}
          <div className="flex items-center gap-4 pt-4 lg:pt-0 lg:ps-6 border-t lg:border-t-0 lg:border-s border-[var(--surface-divider)] shrink-0">
            <div className="relative h-24 w-24 shrink-0 flex items-center justify-center">
              <svg className="h-24 w-24 -rotate-90" viewBox="0 0 92 92" aria-hidden="true">
                <defs>
                  <linearGradient id="verifyLiquidRing" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#4F46E5" />
                    <stop offset="55%" stopColor="#0891B2" />
                    <stop offset="100%" stopColor="#16A34A" />
                  </linearGradient>
                </defs>
                <circle
                  cx="46"
                  cy="46"
                  r={ringRadius}
                  fill="none"
                  stroke="currentColor"
                  strokeOpacity="0.12"
                  strokeWidth="8"
                />
                <circle
                  cx="46"
                  cy="46"
                  r={ringRadius}
                  fill="none"
                  stroke="url(#verifyLiquidRing)"
                  strokeWidth="8"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  className={reducedMotion ? '' : 'transition-[stroke-dashoffset] duration-500 ease-out'}
                />
              </svg>
              <span className="absolute inset-0 flex items-center justify-center font-mono text-lg leading-6 font-bold tabular-nums text-slate-900 dark:text-white">
                <AnimatedNumber
                  value={audit.summary.verificationRatePct}
                  formatter={(v) => `${Math.round(v)}%`}
                />
              </span>
            </div>

            <div className="flex flex-col gap-0.5">
              <span className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {t.verificationRateLabel}
              </span>
              <span className="text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {audit.summary.verified}/{audit.summary.doneTotal} {t.statusDone}
              </span>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Row 2: Mismatch Queue (Oldest First, Age Shown) */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-4 border-amber-500/40">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <ShieldAlert
              className="h-5 w-5 text-red-700 dark:text-red-300 shrink-0"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
                {t.mismatchQueueTitle}
              </h2>
              <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                {t.mismatchQueueSubtitle}
              </p>
            </div>
          </div>

          <StatusCapsule
            tone={filteredMismatches.length > 0 ? 'error' : 'verified'}
            label={`${filteredMismatches.length}`}
            stale={isStale}
          />
        </div>

        {filteredMismatches.length === 0 ? (
          <div className="rounded-xl border border-emerald-600/25 bg-emerald-500/10 p-4 flex items-center gap-3">
            <ShieldCheck
              className="h-5 w-5 text-emerald-700 dark:text-emerald-300 shrink-0"
              aria-hidden="true"
            />
            <div>
              <p className="text-sm leading-5 font-bold text-emerald-950 dark:text-emerald-100">
                {t.mismatchEmptyTitle}
              </p>
              <p className="text-xs leading-4 text-emerald-900 dark:text-emerald-200">
                {t.mismatchEmptyDesc}
              </p>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {filteredMismatches.map((rec) => {
              const reasonText =
                rec.mismatchReason === 'contradicting-evidence'
                  ? t.mismatchReasonContradicting
                  : t.mismatchReasonMissing;
              return (
                <button
                  key={rec.card.id}
                  type="button"
                  onClick={() => onSelectReport(rec)}
                  className="w-full text-start rounded-xl p-4 border border-red-500/45 bg-amber-500/12 dark:bg-red-950/25 hover:bg-amber-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs leading-4 font-bold text-red-900 dark:text-red-200">
                      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>{reasonText}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono text-xs leading-4 font-bold tabular-nums text-amber-950 dark:text-amber-200">
                      <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {t.ageLabel}: {formatAge(rec.ageMinutes)}
                      </span>
                    </span>
                  </div>

                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                      {rec.card.title}
                    </h3>
                    <span className="font-mono text-xs leading-4 text-slate-600 dark:text-slate-300">
                      {rec.card.id} · {formatReportTime(rec.reportedTime)}
                    </span>
                  </div>

                  <p className="text-xs leading-4 font-mono text-slate-800 dark:text-slate-200">
                    {rec.card.verification?.evidence ?? t.missingEvidence}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Row 3: Search & Status / Project / Agent Filters */}
      <GlassCard className="col-span-4 lg:col-span-12 p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.v2ReportReadOnlyNote}</span>
          </span>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <X className="h-3.5 w-3.5" />
              <span>{t.clearFilters}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search
              className="h-4 w-4 text-slate-500 dark:text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchReportsPlaceholder}
              aria-label={t.searchReportsPlaceholder}
              className="min-h-[44px] w-full rounded-lg ps-9 pe-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ReportAuditState)}
            aria-label={t.filterAllStatuses}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">
              {t.filterAllStatuses} ({audit.records.length})
            </option>
            <option value="verified">
              {t.reportsSummaryVerified} ({audit.summary.verified})
            </option>
            <option value="mismatch">
              {t.filterMismatchOnly} ({audit.summary.mismatch})
            </option>
            <option value="unverified">
              {t.reportsSummaryUnverified} ({audit.summary.unverified})
            </option>
            <option value="needs-decision">
              {t.filterNeedsDecision} ({audit.summary.needsDecision})
            </option>
            <option value="in-progress">
              {t.filterInProgress} ({audit.summary.inProgress})
            </option>
          </select>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label={t.projectLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllProjects}</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            aria-label={t.agentLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllAgents}</option>
            {agents.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </div>
      </GlassCard>

      {/* Row 4: Full Verification Audit Ledger */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileCheck2
              className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0"
              aria-hidden="true"
            />
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
              {t.reportsListTitle}
            </h2>
          </div>
          <span className="font-mono text-xs leading-4 tabular-nums text-slate-600 dark:text-slate-300">
            {filteredRecords.length}/{audit.records.length}
          </span>
        </div>

        {filteredRecords.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--glass-rim-subtle)] p-8 text-center flex flex-col items-center gap-2">
            <Inbox className="h-7 w-7 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
              {t.emptyReportsTitle}
            </p>
            <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.emptyReportsDesc}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-2 min-h-[44px] px-4 rounded-lg text-xs leading-4 font-medium bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                {t.clearFilters}
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {filteredRecords.map((rec) => {
              const c = rec.card;
              const badge = getAuditBadge(rec);
              const pulsing = Boolean(justVerifiedIds[c.id]) && !reducedMotion && !animationsPaused;

              const surfaceClass =
                rec.auditState === 'verified'
                  ? 'border-emerald-600/30 bg-emerald-500/8 hover:bg-emerald-500/14'
                  : rec.auditState === 'mismatch'
                    ? 'border-red-500/45 bg-amber-500/12 dark:bg-red-950/25 hover:bg-amber-500/18'
                    : rec.auditState === 'unverified'
                      ? 'border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/16'
                      : rec.auditState === 'needs-decision'
                        ? 'liquid-glass-parked border-amber-500/35 hover:bg-amber-500/10'
                        : 'border-[var(--glass-rim-subtle)] bg-white/45 dark:bg-slate-900/40 hover:bg-indigo-500/8';

              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectReport(rec)}
                  className={[
                    'w-full text-start rounded-xl p-4 border focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-3',
                    surfaceClass,
                    pulsing ? 'report-verify-pulse' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <StatusCapsule tone={badge.tone} label={badge.label} stale={isStale} />
                      {pulsing && (
                        <StatusCapsule
                          tone="verified"
                          label={t.justVerifiedLabel}
                          stale={isStale}
                        />
                      )}
                      <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                        {c.title}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span>{c.id}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {t.reportedTimeLabel}: {formatReportTime(rec.reportedTime)}
                      </span>
                    </div>
                  </div>

                  {/* Metadata + Claimed vs Verified Summary + Evidence + Tokens/Cost */}
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs leading-4">
                    <div className="md:col-span-3 flex flex-col gap-0.5">
                      <span className="text-slate-500 dark:text-slate-400">
                        {t.projectLabel} / {t.agentLabel}
                      </span>
                      <span className="font-medium text-slate-900 dark:text-white">
                        {formatMissing(c.project)} · {formatMissing(c.agent)}
                      </span>
                    </div>

                    <div className="md:col-span-3 flex flex-col gap-0.5">
                      <span className="text-slate-500 dark:text-slate-400">
                        {t.claimedStatusLabel}
                      </span>
                      <span className="text-slate-900 dark:text-slate-100 truncate">
                        {c.verification?.claimed ??
                          (c.status === 'parked'
                            ? formatMissing(c.decisionPrompt)
                            : c.status === 'done'
                              ? t.statusDone
                              : t.reportInProgressLabel)}
                      </span>
                    </div>

                    <div className="md:col-span-4 flex flex-col gap-0.5">
                      <span className="text-slate-500 dark:text-slate-400">
                        {t.testsEvidence}
                      </span>
                      <span
                        className={[
                          'font-mono truncate inline-flex items-center gap-1.5',
                          rec.auditState === 'verified'
                            ? 'text-emerald-900 dark:text-emerald-200 font-medium'
                            : rec.auditState === 'mismatch'
                              ? 'text-red-900 dark:text-red-200 font-bold'
                              : rec.auditState === 'unverified'
                                ? 'text-amber-900 dark:text-amber-200 font-medium'
                                : 'text-slate-600 dark:text-slate-300',
                        ].join(' ')}
                      >
                        {rec.auditState === 'needs-decision' && (
                          <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        <span>
                          {c.verification?.evidence
                            ? c.verification.evidence
                            : c.status === 'done'
                              ? t.missingEvidence
                              : '—'}
                        </span>
                      </span>
                    </div>

                    <div className="md:col-span-2 flex md:flex-col items-end justify-between md:justify-center gap-0.5 font-mono tabular-nums">
                      <span className="font-bold text-indigo-700 dark:text-indigo-300">
                        {formatUsd(c.costUsd)}
                      </span>
                      <span className="text-slate-600 dark:text-slate-300">
                        {formatInteger(rec.allTokens, numLocale)} {t.tokensUnit}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </GlassCard>
    </div>
  );
}
