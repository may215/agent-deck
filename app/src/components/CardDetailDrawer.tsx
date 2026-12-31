import {useEffect, useRef} from 'react';
import {AlertTriangle, CheckCircle2, Copy, Lock, PauseCircle, Send, X, XCircle} from 'lucide-react';
import type {DeckCard} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';
import {formatInteger, formatMinutes, formatMissing, formatUsd} from '../lib/format.ts';
import {sanitizeCardChanges} from '../lib/quotasAndContext.ts';
import {LiquidProgressBar, StatusCapsule, type CapsuleTone} from './GlassPrimitives.tsx';
import {ModelTag, getModelLabel} from './ModelTag.tsx';
import {ModelSwitchHistory} from './ModelSwitchHistory.tsx';
import {CardClaimHistory} from './CardClaim.tsx';
import {CardRuntimeMeta} from './CardRuntime.tsx';
import {CardSummaryPanel} from './CardSummary.tsx';
import {LaneBadge} from './LaneFrame.tsx';
import {getLaneFrameClass, getLaneVisualKind} from '../lib/laneVisuals.ts';
import type {PendingControlModalRequest} from './ControlConfirmModal.tsx';

interface CardDetailDrawerProps {
  card: DeckCard | null;
  stale: boolean;
  v2Armed?: boolean;
  onRequestControlAction?: (req: PendingControlModalRequest) => void;
  onClose: () => void;
  onCopy: (text: string) => void;
  t: TranslationDict;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function CardDetailDrawer({
  card,
  stale,
  v2Armed = false,
  onRequestControlAction,
  onClose,
  onCopy,
  t,
}: CardDetailDrawerProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!card) return;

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
          if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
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
  }, [card, onClose]);

  if (!card) return null;

  const getStatusMeta = (): {tone: CapsuleTone; label: string} => {
    if (card.status === 'running') return {tone: 'running', label: t.statusRunning};
    if (card.status === 'waiting') return {tone: 'waiting', label: t.statusWaiting};
    if (card.status === 'parked') return {tone: 'parked', label: t.statusParked};
    if (card.verification?.status === 'unverified') {
      return {tone: 'unverified', label: t.unverifiedDone};
    }
    return {tone: 'verified', label: t.verifiedDone};
  };

  const statusMeta = getStatusMeta();
  const activeTokens = card.tokens
    ? (card.tokens.input ?? 0) + (card.tokens.output ?? 0) + (card.tokens.reasoning ?? 0)
    : null;

  const reportCopyPayload = [
    `Card: ${card.id} — ${card.title}`,
    `Project: ${formatMissing(card.project)} | Agent: ${formatMissing(card.agent)} | Model: ${getModelLabel(card.model, t)}`,
    `Status: ${statusMeta.label}`,
    `Session: ${formatMissing(card.sessionId)}`,
    `Report: ${formatMissing(card.reportText)}`,
    `Claimed: ${formatMissing(card.verification?.claimed)}`,
    `Verification: ${card.verification ? card.verification.status : '—'}`,
    `Evidence: ${formatMissing(card.verification?.evidence)}`,
  ].join('\n');

  const isUnverifiedMismatch = card.verification?.status === 'unverified';
  const isVerified = card.verification?.status === 'verified';

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-card-title"
      aria-describedby="drawer-readonly-desc"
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
          'liquid-glass-drawer relative z-10 m-3 sm:m-4 w-full max-w-xl rounded-2xl p-6 flex flex-col gap-5 overflow-y-auto max-h-[calc(100vh-32px)]',
          getLaneFrameClass(card.lane),
        ].join(' ')}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs leading-4 font-medium text-slate-600 dark:text-slate-300">
              <span>{t.drawerTitle}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-900 dark:text-white">{card.id}</span>
              <button
                type="button"
                onClick={() => onCopy(card.id)}
                aria-label={t.copyCardId}
                title={t.copyCardId}
                className="min-h-[44px] min-w-[44px] -my-3 inline-flex items-center justify-center rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            <h2
              id="drawer-card-title"
              className="text-xl leading-7 font-bold text-slate-900 dark:text-white break-words"
            >
              {card.title}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <StatusCapsule tone={statusMeta.tone} label={statusMeta.label} stale={stale} />
              <LaneBadge lane={card.lane} t={t} />
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t.closeDrawerAria}
            title={t.dismiss}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-95 transition shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p
          id="drawer-readonly-desc"
          className="text-xs leading-4 text-slate-600 dark:text-slate-300 border-b border-[var(--surface-divider)] pb-4"
        >
          {t.drawerReadOnlyNote}
        </p>

        {/* Core Metadata Grid */}
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm leading-5">
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.projectLabel}</dt>
            <dd className="font-medium text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.project)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.agentLabel}</dt>
            <dd className="font-medium text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.agent)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.modelLabel}</dt>
            <dd className="text-xs leading-4 font-medium text-slate-900 dark:text-slate-100 mt-1">
              <ModelTag model={card.model} t={t} />
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.startedAtLabel}
            </dt>
            <dd className="font-mono text-xs leading-4 font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.startedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.elapsedLabel}</dt>
            <dd className="font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {formatMinutes(card.elapsedMinutes, t.minutesUnit)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.costLabel}</dt>
            <dd className="font-medium tabular-nums text-indigo-700 dark:text-indigo-300 mt-1">
              {formatUsd(card.costUsd)}
            </dd>
          </div>
        </dl>

        <CardRuntimeMeta card={card} t={t} />

        {/* Model Switch History */}
        <div className="border-t border-[var(--surface-divider)] pt-4">
          <ModelSwitchHistory source={card} t={t} />
        </div>

        {/* Delta 23: Single-agent claim holder, listeners and timestamped card history */}
        <div className="border-t border-[var(--surface-divider)] pt-4">
          <CardClaimHistory claim={card.claim} history={card.history} t={t} />
        </div>

        {/* Last Activity, Current Step, Stop Condition */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4 text-sm leading-5">
          <div>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
              {t.lastActivityLabel}
            </span>
            <p className="font-mono text-xs leading-4 text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.lastActivity)}
            </p>
          </div>

          <div>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
              {t.currentStep}
            </span>
            <p className="text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.currentStep)}
            </p>
          </div>

          <div>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
              {t.stopCondition}
            </span>
            <p className="text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.stopCondition)}
            </p>
          </div>
        </div>

        {/* Budget (Time + Tokens) with Liquid Bars */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.budgetLabel}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs leading-4">
                <span className="text-slate-600 dark:text-slate-300">{t.timeBudgetLabel}</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatMinutes(card.elapsedMinutes, t.minutesUnit)} /{' '}
                  {card.budget?.maxMinutes !== null && card.budget?.maxMinutes !== undefined
                    ? `${card.budget.maxMinutes} ${t.minutesUnit}`
                    : '—'}
                </span>
              </div>
              <LiquidProgressBar
                value={card.elapsedMinutes ?? 0}
                max={card.budget?.maxMinutes ?? 1}
                tone={card.status === 'parked' ? 'amber' : 'indigo'}
                ariaLabel={t.timeBudgetLabel}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-xs leading-4">
                <span className="text-slate-600 dark:text-slate-300">{t.tokensUsedBudget}</span>
                <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatInteger(activeTokens)} / {formatInteger(card.budget?.maxTokens)}
                </span>
              </div>
              <LiquidProgressBar
                value={activeTokens ?? 0}
                max={card.budget?.maxTokens ?? 1}
                tone={card.status === 'parked' ? 'amber' : 'cyan'}
                ariaLabel={t.tokensUsedBudget}
              />
            </div>
          </div>
        </div>

        {/* Full Token Breakdown: input / output / reasoning / cache read / cache write */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.tokensBreakdownTitle}
          </span>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs leading-4">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensInput}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(card.tokens?.input)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensOutput}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(card.tokens?.output)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensReasoning}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(card.tokens?.reasoning)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensCacheRead}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(card.tokens?.cacheRead)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensCacheWrite}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(card.tokens?.cacheWrite)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.costLabel}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-indigo-700 dark:text-indigo-300 mt-0.5">
                {formatUsd(card.costUsd)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Session ID + Copy */}
        <div className="flex items-center justify-between gap-3 border-t border-[var(--surface-divider)] pt-4">
          <div className="min-w-0">
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
              {t.sessionId}
            </span>
            <p className="font-mono text-xs leading-4 text-slate-900 dark:text-slate-100 truncate mt-1">
              {formatMissing(card.sessionId)}
            </p>
          </div>
          <button
            type="button"
            disabled={!card.sessionId}
            onClick={() => card.sessionId && onCopy(card.sessionId)}
            aria-label={t.copySessionId}
            className="min-h-[44px] px-3 inline-flex items-center gap-2 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-40 disabled:cursor-not-allowed transition shrink-0"
          >
            <Copy className="h-3.5 w-3.5" />
            <span>{t.copySessionId}</span>
          </button>
        </div>

        {/* Decision Prompt if Parked */}
        {card.decisionPrompt && (
          <div className="rounded-xl p-3.5 bg-amber-500/10 border border-amber-500/35">
            <span className="text-xs leading-4 font-bold text-amber-900 dark:text-amber-200 block">
              {t.decisionPrompt}
            </span>
            <p className="text-sm leading-5 text-amber-950 dark:text-amber-100 mt-1">
              {card.decisionPrompt}
            </p>
          </div>
        )}

        {/* Report Text + Claimed vs Verified Evidence Highlight */}
        <div className="border-t border-[var(--surface-divider)] pt-4 flex flex-col gap-3 text-sm leading-5">
          <div>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
              {t.reportTextLabel}
            </span>
            <p className="text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(card.reportText)}
            </p>
          </div>

          <div
            className={[
              'rounded-xl p-3.5 border flex flex-col gap-2',
              isUnverifiedMismatch
                ? 'border-red-500/45 bg-amber-500/10 dark:bg-red-950/25'
                : isVerified
                ? 'border-emerald-600/30 bg-emerald-500/10'
                : 'border-[var(--surface-divider)] bg-indigo-500/5',
            ].join(' ')}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs leading-4 font-bold text-slate-800 dark:text-slate-100">
                {t.reportVerified}
              </span>
              {isUnverifiedMismatch && (
                <span className="inline-flex items-center gap-1 text-xs leading-4 font-bold text-red-800 dark:text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{t.unverifiedDone}</span>
                </span>
              )}
              {isVerified && (
                <span className="inline-flex items-center gap-1 text-xs leading-4 font-bold text-emerald-800 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    {card.verification?.testsPassed ?? '—'}/{card.verification?.testsTotal ?? '—'}
                  </span>
                </span>
              )}
            </div>

            <div>
              <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                {t.reportClaimed}
              </span>
              <p className="text-xs leading-4 text-slate-900 dark:text-slate-100 mt-0.5">
                {formatMissing(card.verification?.claimed)}
              </p>
            </div>

            <div>
              <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                {t.testsEvidence}
              </span>
              <p
                className={[
                  'text-xs leading-4 mt-0.5',
                  isVerified
                    ? 'font-mono text-emerald-900 dark:text-emerald-200'
                    : isUnverifiedMismatch
                    ? 'font-medium text-red-800 dark:text-red-200'
                    : 'text-slate-700 dark:text-slate-200',
                ].join(' ')}
              >
                {isUnverifiedMismatch
                  ? `${t.missingEvidence} — ${t.evidenceMismatchLabel}`
                  : formatMissing(card.verification?.evidence)}
              </p>
            </div>
          </div>

          {/* Compact verified summary: git truth, verification receipts, overlaps, warn-only watchdog */}
          <CardSummaryPanel card={card} t={t} />

          {/* Delta 3: Per-Card Changes, Commits, CI Checks & PR (Read-Only Git) */}
          {card.changes && (() => {
            const safeChanges = sanitizeCardChanges(card.changes);
            return (
              <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs leading-4 font-bold text-slate-900 dark:text-white">
                    {t.cardChangesTitle}
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-900 dark:text-emerald-200 border border-emerald-500/30">
                    {t.cardChangesReadOnlyBadge}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
                  <span className="text-slate-700 dark:text-slate-200">
                    {t.cardChangesBranch}: <strong>{safeChanges.branch}</strong>
                  </span>
                  {safeChanges.prNumber && (
                    <span className="text-indigo-800 dark:text-indigo-200 font-bold">
                      PR {safeChanges.prNumber}
                    </span>
                  )}
                  <span className="text-emerald-700 dark:text-emerald-300 tabular-nums">
                    +{safeChanges.additions}
                  </span>
                  <span className="text-red-700 dark:text-red-300 tabular-nums">
                    -{safeChanges.deletions}
                  </span>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                    {t.cardChangesFiles} ({safeChanges.files.length})
                  </span>
                  <ul className="flex flex-col gap-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-200">
                    {safeChanges.files.map((filePath, idx) => (
                      <li key={`${filePath}-${idx}`} className="truncate">
                        {filePath}
                      </li>
                    ))}
                  </ul>
                </div>

                {safeChanges.commits.length > 0 && (
                  <div className="flex flex-col gap-1 pt-2 border-t border-[var(--surface-divider)]">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {t.cardChangesCommits} ({safeChanges.commits.length})
                    </span>
                    {safeChanges.commits.map((c) => (
                      <div key={c.hash} className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="truncate text-slate-800 dark:text-slate-100">
                          <code className="text-indigo-700 dark:text-indigo-300 me-1.5">{c.hash}</code>
                          {c.message}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                          {c.time}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {safeChanges.checks.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[var(--surface-divider)]">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300 me-1">
                      {t.cardChangesChecks}:
                    </span>
                    {safeChanges.checks.map((chk) => (
                      <StatusCapsule
                        key={chk.name}
                        tone={
                          chk.status === 'pass'
                            ? 'verified'
                            : chk.status === 'fail'
                              ? 'error'
                              : chk.status === 'warn'
                                ? 'unverified'
                                : 'running'
                        }
                        label={`${chk.name} (${chk.status})`}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Footer Actions: Copy Card ID, Copy Report + Disabled v2 Control */}
        <div className="mt-auto pt-4 border-t border-[var(--surface-divider)] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => onCopy(reportCopyPayload)}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-slate-800 dark:text-slate-100 bg-indigo-500/10 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Copy className="h-3.5 w-3.5" />
              <span>{t.copyReport}</span>
            </button>
          </div>

          {v2Armed && onRequestControlAction ? (
            <div className="flex flex-wrap items-center gap-2">
              {(card.permissionPending || card.status === 'parked') && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestControlAction({
                        action: 'approve-permission',
                        targetType: 'card',
                        targetId: card.id,
                        targetLabel: card.title,
                      })
                    }
                    className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-emerald-600 text-white hover:bg-emerald-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                  >
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>{t.controlActionApprovePerm}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestControlAction({
                        action: 'deny-permission',
                        targetType: 'card',
                        targetId: card.id,
                        targetLabel: card.title,
                      })
                    }
                    className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-red-600 text-white hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                  >
                    <XCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{t.controlActionDenyPerm}</span>
                  </button>
                </>
              )}
              {(card.status === 'running' || card.status === 'waiting') && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestControlAction({
                        action: 'steer-card',
                        targetType: 'card',
                        targetId: card.id,
                        targetLabel: card.title,
                      })
                    }
                    className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    <span>{t.controlActionSteerCard}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onRequestControlAction({
                        action: 'stop-card',
                        targetType: 'card',
                        targetId: card.id,
                        targetLabel: card.title,
                      })
                    }
                    className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-amber-600 text-white hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                  >
                    <PauseCircle className="h-4 w-4" aria-hidden="true" />
                    <span>{t.controlActionStopCard}</span>
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col items-end gap-1">
              <button
                type="button"
                disabled
                title={t.v2ActionNote}
                className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium bg-indigo-600/35 text-white/80 cursor-not-allowed opacity-70"
              >
                <Lock className="h-4 w-4" />
                <span>{t.v2ActionLabel}</span>
              </button>
              <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
                {t.v2ActionNote}
              </span>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
