import {useEffect, useRef} from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Copy,
  FileCode2,
  GitCommitHorizontal,
  Lock,
  PauseCircle,
  Server,
  ShieldCheck,
  X,
} from 'lucide-react';
import {APP_VERSION} from '../config/version.ts';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot, DeckCard} from '../types/snapshot.ts';
import {formatInteger, formatMissing, formatUsd} from '../lib/format.ts';
import {formatReportTime, type ReportAuditRecord} from '../lib/reportsAudit.ts';
import {LaneBadge} from './LaneFrame.tsx';
import {getLaneFrameClass, getLaneVisualKind} from '../lib/laneVisuals.ts';
import {StatusCapsule, type CapsuleTone} from './GlassPrimitives.tsx';

interface ReportDetailDrawerProps {
  record: ReportAuditRecord | null;
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  onClose: () => void;
  onCopy: (text: string) => void;
  onOpenCard: (card: DeckCard) => void;
  onOpenSession: (sessionId: string) => void;
  t: TranslationDict;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function ReportDetailDrawer({
  record,
  snapshot,
  locale,
  onClose,
  onCopy,
  onOpenCard,
  onOpenSession,
  t,
}: ReportDetailDrawerProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!record) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 10);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (
            document.activeElement === first ||
            !drawerRef.current.contains(document.activeElement)
          ) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !drawerRef.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [record, onClose]);

  if (!record) return null;

  const {card, auditState, mismatchReason, reportedTime} = record;
  const stale = snapshot.health.stale;
  const numLocale = locale === 'he' ? 'he-IL' : 'en-US';
  const linkedSession = card.sessionId
    ? snapshot.sessions.find((s) => s.id === card.sessionId) ?? null
    : null;

  const getCapsuleMeta = (): {tone: CapsuleTone; label: string} => {
    switch (auditState) {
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
          tone: card.status === 'running' ? 'running' : 'waiting',
          label: card.status === 'running' ? t.statusRunning : t.statusWaiting,
        };
    }
  };

  const capsuleMeta = getCapsuleMeta();
  const ver = card.verification;
  const evidenceText = ver?.evidence ?? null;
  const versionMarker =
    card.audit?.versionMarker ??
    `opencode ${formatMissing(snapshot.health.opencodeVersion)} · deck v${APP_VERSION}`;

  const testsLabel =
    ver?.testsPassed !== null &&
    ver?.testsPassed !== undefined &&
    ver?.testsTotal !== null &&
    ver?.testsTotal !== undefined
      ? `${ver.testsPassed}/${ver.testsTotal}`
      : '—';

  const testsMatched =
    ver?.testsPassed !== null &&
    ver?.testsPassed !== undefined &&
    ver?.testsTotal !== null &&
    ver?.testsTotal !== undefined &&
    ver.testsPassed === ver.testsTotal;

  const reportPayload = [
    `Card: ${card.id} — ${card.title}`,
    `Project: ${formatMissing(card.project)} | Agent: ${formatMissing(card.agent)} | Reported: ${formatReportTime(reportedTime)}`,
    `Claimed: ${formatMissing(ver?.claimed)}`,
    `Audit State: ${capsuleMeta.label}`,
    `Tests: ${testsLabel}`,
    `Evidence: ${formatMissing(evidenceText)}`,
    `Report Text: ${formatMissing(card.reportText)}`,
  ].join('\n');

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-drawer-title"
      aria-describedby="report-drawer-readonly"
    >
      {/* Depth-blurred scrim */}
      <div
        className="fixed inset-0 bg-[var(--glass-scrim)] backdrop-blur-md transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        ref={drawerRef}
        data-card-lane-kind={getLaneVisualKind(card.lane)}
        data-lane-frame={getLaneVisualKind(card.lane)}
        className={[
          'liquid-glass-drawer relative z-10 m-3 sm:m-4 w-full max-w-2xl rounded-2xl p-6 flex flex-col gap-5 overflow-y-auto max-h-[calc(100vh-32px)]',
          getLaneFrameClass(card.lane),
        ].join(' ')}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs leading-4 font-medium text-slate-600 dark:text-slate-300">
              <span>{t.reportDrawerTitle}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-900 dark:text-white">{card.id}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {t.reportedTimeLabel}: {formatReportTime(reportedTime)}
              </span>
            </div>

            <h2
              id="report-drawer-title"
              className="text-xl leading-7 font-bold text-slate-900 dark:text-white break-words"
            >
              {card.title}
            </h2>

            <div className="flex flex-wrap items-center gap-2">
              <StatusCapsule tone={capsuleMeta.tone} label={capsuleMeta.label} stale={stale} />
              <LaneBadge lane={card.lane} t={t} />
              <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                {formatMissing(card.project)} · {formatMissing(card.agent)} ·{' '}
                <span className="font-mono">{formatMissing(card.model)}</span>
              </span>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t.closeReportDrawerAria}
            title={t.dismiss}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-95 transition shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p
          id="report-drawer-readonly"
          className="text-xs leading-4 text-slate-600 dark:text-slate-300 border-b border-[var(--surface-divider)] pb-4"
        >
          {t.v2ReportReadOnlyNote}
        </p>

        {/* Cross-navigation links & Tokens/Cost strip */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs leading-4 font-mono tabular-nums text-slate-700 dark:text-slate-200">
            <span>
              {t.tokensUnit}:{' '}
              <strong className="text-slate-900 dark:text-white">
                {formatInteger(record.allTokens, numLocale)}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {t.costLabel}:{' '}
              <strong className="text-indigo-700 dark:text-indigo-300">
                {formatUsd(card.costUsd)}
              </strong>
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenCard(card)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-indigo-500/12 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <span>{t.openCardDetail}</span>
              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
            </button>

            <button
              type="button"
              disabled={!linkedSession}
              onClick={() => linkedSession && onOpenSession(linkedSession.id)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-cyan-500/12 text-cyan-900 dark:text-cyan-200 hover:bg-cyan-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              <span>{t.openSessionDetail}</span>
              <ArrowUpRight className="h-3.5 w-3.5 rtl:-scale-x-100" />
            </button>
          </div>
        </div>

        {/* Full Report Text */}
        <div className="rounded-xl p-4 border border-[var(--glass-rim-subtle)] bg-white/50 dark:bg-slate-900/40 flex flex-col gap-1.5">
          <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.reportTextLabel}
          </span>
          <p className="text-sm leading-5 text-slate-900 dark:text-slate-100">
            {formatMissing(card.reportText)}
          </p>
        </div>

        {/* Claimed vs Verified Side by Side */}
        <div className="flex flex-col gap-3">
          <h3 className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.reportSideBySideTitle}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl p-4 border border-[var(--glass-rim-subtle)] bg-white/45 dark:bg-slate-900/35 flex flex-col gap-2">
              <span className="text-xs leading-4 font-bold text-slate-700 dark:text-slate-200">
                {t.claimedStatusLabel}
              </span>
              <p className="text-xs leading-4 font-mono text-slate-600 dark:text-slate-300">
                {card.status === 'done'
                  ? t.statusDone
                  : card.status === 'parked'
                    ? t.statusParked
                    : card.status === 'running'
                      ? t.statusRunning
                      : t.statusWaiting}
              </p>
              <p className="text-sm leading-5 text-slate-900 dark:text-white">
                {formatMissing(ver?.claimed ?? card.decisionPrompt)}
              </p>
            </div>

            <div
              className={[
                'rounded-xl p-4 border flex flex-col gap-2',
                auditState === 'verified'
                  ? 'border-emerald-600/30 bg-emerald-500/10'
                  : auditState === 'mismatch'
                    ? 'border-red-500/45 bg-amber-500/12 dark:bg-red-950/30'
                    : auditState === 'unverified'
                      ? 'border-amber-500/45 bg-amber-500/10'
                      : 'border-[var(--glass-rim-subtle)] bg-white/45 dark:bg-slate-900/35',
              ].join(' ')}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs leading-4 font-bold text-slate-800 dark:text-slate-100">
                  {t.verifiedStatusLabel}
                </span>
                {auditState === 'verified' ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
                ) : auditState === 'mismatch' || auditState === 'unverified' ? (
                  <AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-300" />
                ) : auditState === 'needs-decision' ? (
                  <PauseCircle className="h-4 w-4 text-amber-700 dark:text-amber-300" />
                ) : (
                  <Clock className="h-4 w-4 text-slate-500" />
                )}
              </div>

              <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white">
                {mismatchReason === 'contradicting-evidence'
                  ? t.mismatchReasonContradicting
                  : mismatchReason === 'missing-evidence'
                    ? t.mismatchReasonMissing
                    : capsuleMeta.label}
              </p>

              <p className="text-xs leading-4 font-mono text-slate-800 dark:text-slate-100">
                {evidenceText ? evidenceText : card.status === 'done' ? t.missingEvidence : '—'}
              </p>
            </div>
          </div>
        </div>

        {/* Evidence Checklist */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <h3 className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.evidenceChecklistTitle}
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs leading-4">
            {/* Tests Claimed vs Verified */}
            <div className="rounded-xl p-3 border border-[var(--glass-rim-subtle)] flex items-start gap-2.5">
              {testsMatched ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              )}
              <div className="flex flex-col gap-0.5">
                <span className="text-slate-500 dark:text-slate-400">{t.checklistTestsMatch}</span>
                <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {testsLabel}
                </span>
              </div>
            </div>

            {/* Live Version Marker */}
            <div className="rounded-xl p-3 border border-[var(--glass-rim-subtle)] flex items-start gap-2.5">
              <GitCommitHorizontal className="h-4 w-4 text-indigo-600 dark:text-indigo-300 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="text-slate-500 dark:text-slate-400">
                  {t.checklistVersionMarker}
                </span>
                <span className="font-mono font-medium text-slate-900 dark:text-white truncate">
                  {versionMarker}
                </span>
              </div>
            </div>

            {/* Diff & Files Changed */}
            <div className="rounded-xl p-3 border border-[var(--glass-rim-subtle)] flex items-start gap-2.5">
              <FileCode2 className="h-4 w-4 text-cyan-700 dark:text-cyan-300 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-slate-500 dark:text-slate-400">{t.checklistDiffFiles}</span>
                <span className="font-mono font-medium text-slate-900 dark:text-white">
                  {formatMissing(card.audit?.diffSummary)}
                </span>
                {card.audit?.filesChanged && card.audit.filesChanged.length > 0 ? (
                  <ul className="flex flex-col gap-0.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {card.audit.filesChanged.map((file) => (
                      <li key={file} className="truncate">
                        {file}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span className="text-slate-500 dark:text-slate-400">{t.noFilesChanged}</span>
                )}
              </div>
            </div>

            {/* Collector Health at Capture */}
            <div className="rounded-xl p-3 border border-[var(--glass-rim-subtle)] flex items-start gap-2.5">
              <Server className="h-4 w-4 text-indigo-600 dark:text-indigo-300 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-0.5">
                <span className="text-slate-500 dark:text-slate-400">
                  {t.checklistHealthSnapshot}
                </span>
                <span className="font-medium text-slate-900 dark:text-white">
                  {snapshot.health.hostReachable
                    ? t.healthHostReachable
                    : t.healthHostUnreachable}{' '}
                  · {snapshot.health.stopPresent ? t.healthStopPresent : t.healthStopAbsent}
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {snapshot.health.stale ? t.liveStopped : t.liveActive}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Card Event Timeline */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <h3 className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.cardEventsTimelineTitle}
          </h3>

          {card.audit?.timeline && card.audit.timeline.length > 0 ? (
            <ol className="flex flex-col gap-2.5 ps-3 border-s-2 border-indigo-500/25">
              {card.audit.timeline.map((ev, idx) => (
                <li key={`${ev.time}-${idx}`} className="flex items-start gap-2.5 text-xs leading-4">
                  <span className="font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300 shrink-0">
                    {ev.time}
                  </span>
                  <span
                    className={
                      ev.kind === 'mismatch'
                        ? 'font-bold text-red-800 dark:text-red-300'
                        : ev.kind === 'verified'
                          ? 'font-bold text-emerald-800 dark:text-emerald-300'
                          : 'text-slate-800 dark:text-slate-100'
                    }
                  >
                    {ev.label}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.noTimelineEvents} ({formatMissing(card.lastActivity)})
            </p>
          )}
        </div>

        {/* Footer: Copy Actions + Disabled v2 Approve/Reject Placeholders */}
        <div className="mt-auto pt-4 border-t border-[var(--surface-divider)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onCopy(reportPayload)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-slate-800 dark:text-slate-100 bg-indigo-500/10 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{t.copyReport}</span>
            </button>

            <button
              type="button"
              onClick={() => onCopy(card.id)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-slate-800 dark:text-slate-100 bg-indigo-500/10 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{t.copyCardId}</span>
            </button>

            <button
              type="button"
              disabled={!evidenceText}
              onClick={() => evidenceText && onCopy(evidenceText)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-slate-800 dark:text-slate-100 bg-indigo-500/10 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-40 disabled:cursor-not-allowed transition"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{t.copyEvidence}</span>
            </button>
          </div>

          <div className="flex flex-col items-end gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                title={t.v2ReportActionNote}
                className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-emerald-600/25 text-emerald-950 dark:text-emerald-100 cursor-not-allowed opacity-65"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>{t.v2ApproveReportLabel}</span>
              </button>
              <button
                type="button"
                disabled
                title={t.v2ReportActionNote}
                className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-red-600/20 text-red-950 dark:text-red-100 cursor-not-allowed opacity-65"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>{t.v2RejectReportLabel}</span>
              </button>
            </div>
            <span className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              {t.v2ReportActionNote}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
