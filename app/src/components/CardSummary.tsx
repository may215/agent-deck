import {AlertTriangle, CheckCircle2, GitBranch, Layers, ShieldCheck} from 'lucide-react';
import type {DeckCard, SummaryOverlapWarning, VerificationReceipt, WatchdogWarning} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';

interface CardSummaryProps {
  card: DeckCard;
  t: TranslationDict;
}

function receiptTone(ok: boolean) {
  return ok
    ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
    : 'border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200';
}

function watchdogLabel(code: string, t: TranslationDict): string {
  if (code === 'stall') return t.watchdogStall;
  if (code === 'repeated_failure') return t.watchdogRepeatedFailure;
  if (code === 'high_turns') return t.watchdogHighTurns;
  return code;
}

export function getCardSummaryData(card: DeckCard): {
  compact: string;
  git: NonNullable<DeckCard['summary']>['git'] | null;
  verification: NonNullable<DeckCard['summary']>['verification'] | null;
  receipts: VerificationReceipt[];
  overlaps: SummaryOverlapWarning[];
  warnings: WatchdogWarning[];
  worktree: NonNullable<DeckCard['summary']>['worktree'] | null;
  verifiedDone: boolean;
} {
  const summary = card.summary ?? null;
  const receipts = card.verificationReceipts ?? summary?.verification.receipts ?? [];
  const overlaps = card.overlapWarnings ?? summary?.overlaps ?? [];
  const warnings = card.watchdogWarnings ?? summary?.watchdog.warnings ?? [];
  const compact = card.summaryCompact ?? summary?.compact ?? '';
  return {
    compact,
    git: summary?.git ?? null,
    verification: summary?.verification ?? null,
    receipts,
    overlaps,
    warnings,
    worktree: card.worktree ?? summary?.worktree ?? null,
    verifiedDone: summary?.verifiedDone === true || card.verification?.status === 'verified',
  };
}

export function CardSummaryPanel({card, t}: CardSummaryProps) {
  const data = getCardSummaryData(card);
  const hasAnything = Boolean(
    data.compact
    || data.git
    || data.receipts.length > 0
    || data.overlaps.length > 0
    || data.warnings.length > 0
    || data.worktree
  );
  if (!hasAnything) return null;
  const status = data.verification?.status ?? (data.receipts.length > 0
    ? (data.receipts.every((r) => r.ok) ? 'verified' : 'failed')
    : 'unverified');
  const statusLabel = status === 'verified'
    ? t.cardSummaryVerified
    : status === 'failed'
      ? t.cardSummaryFailed
      : t.cardSummaryUnverified;
  const statusClasses = status === 'verified'
    ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200'
    : status === 'failed'
      ? 'border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200'
      : 'border-[var(--surface-divider)] bg-indigo-500/5 text-slate-700 dark:text-slate-200';

  return (
    <section
      data-card-summary
      data-summary-status={status}
      data-summary-verified-done={data.verifiedDone ? 'true' : 'false'}
      aria-label={t.cardSummaryTitle}
      className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40 flex flex-col gap-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs leading-4 font-bold text-slate-900 dark:text-white">
          <Layers className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{t.cardSummaryTitle}</span>
        </span>
        {data.compact && (
          <code
            data-summary-compact
            className="text-[10px] leading-4 font-mono px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-900 dark:text-indigo-200 border border-indigo-500/25 break-all"
          >
            {data.compact}
          </code>
        )}
      </div>

      {data.git && (
        <div data-summary-git className="flex flex-col gap-1.5 text-xs leading-4">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200">
            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.cardSummaryGit}</span>
            {data.git.branch && (
              <code className="text-[10px] font-mono text-indigo-800 dark:text-indigo-200">{data.git.branch}</code>
            )}
            {data.git.head && (
              <code className="text-[10px] font-mono text-slate-500 dark:text-slate-400">{data.git.head}</code>
            )}
          </span>
          <div>
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {t.cardSummaryCommits} ({data.git.commits.length})
            </span>
            {data.git.commits.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.cardSummaryNoCommits}</p>
            ) : (
              <ul className="flex flex-col gap-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-200">
                {data.git.commits.map((c) => (
                  <li key={c.sha} className="truncate">
                    <code className="text-indigo-700 dark:text-indigo-300 me-1.5">{c.sha}</code>
                    {c.subject}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {t.cardSummaryUncommitted} ({data.git.uncommittedCount})
            </span>
            {data.git.uncommitted.length === 0 ? (
              <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.cardSummaryNoUncommitted}</p>
            ) : (
              <ul className="flex flex-col gap-0.5 text-[11px] font-mono text-slate-700 dark:text-slate-200">
                {data.git.uncommitted.map((line, idx) => (
                  <li key={`${line}-${idx}`} className="truncate">{line}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {(data.verification || data.receipts.length > 0) && (
        <div data-summary-verification data-verification-status={status} className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-slate-700 dark:text-slate-200">
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.cardSummaryVerification}</span>
            </span>
            <span className={`inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full border ${statusClasses}`}>
              {status === 'verified'
                ? <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                : <AlertTriangle className="h-3 w-3" aria-hidden="true" />}
              <span>{statusLabel}</span>
              {data.verification && data.verification.passed !== null && data.verification.total !== null && (
                <span className="tabular-nums">
                  {data.verification.passed}/{data.verification.total}
                </span>
              )}
            </span>
          </div>
          {data.receipts.length > 0 && (
            <ul className="flex flex-col gap-1">
              {data.receipts.map((r, idx) => (
                <li
                  key={`${r.command}-${idx}`}
                  data-verification-receipt={r.ok ? 'ok' : 'fail'}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2 py-1 text-[11px] font-mono ${receiptTone(r.ok)}`}
                >
                  <span className="truncate">
                    <span className="font-bold uppercase me-1.5">{r.kind}</span>
                    {r.command}
                  </span>
                  <span className="tabular-nums shrink-0">
                    {t.cardSummaryReceiptExit}: {r.exitCode ?? '—'}
                    {r.passed !== null && r.total !== null ? ` · ${r.passed}/${r.total}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div data-summary-overlaps className="flex flex-col gap-1">
        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
          {t.cardSummaryOverlaps} ({data.overlaps.length})
        </span>
        {data.overlaps.length === 0 ? (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.cardSummaryNoOverlaps}</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {data.overlaps.map((o, idx) => (
              <li
                key={`${o.path}-${o.withCard}-${idx}`}
                data-summary-overlap
                className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] font-mono text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{o.path}</span>
                <span className="text-amber-800 dark:text-amber-300">
                  {t.cardSummaryOverlapWith} {o.withLane ? `${o.withLane}/` : ''}{o.withCard}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div data-summary-watchdog className="flex flex-col gap-1">
        <span className="text-[11px] font-bold text-slate-700 dark:text-slate-200">
          {t.cardSummaryWatchdog} ({data.warnings.length})
        </span>
        {data.warnings.length === 0 ? (
          <p className="text-[11px] text-slate-500 dark:text-slate-400">{t.cardSummaryNoWatchdog}</p>
        ) : (
          <ul className="flex flex-col gap-0.5">
            {data.warnings.map((w, idx) => (
              <li
                key={`${w.code}-${idx}`}
                data-summary-watchdog-code={w.code}
                className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="font-bold">{watchdogLabel(w.code, t)}</span>
                <span className="font-mono">{w.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {data.worktree && (
        <div data-summary-worktree className="text-[11px] text-slate-600 dark:text-slate-300">
          <span className="font-bold">{t.cardSummaryWorktree}:</span>{' '}
          <code className="font-mono">{data.worktree.branch ?? '—'}</code>
          {' · '}
          <code className="font-mono break-all">{data.worktree.path ?? '—'}</code>
        </div>
      )}
    </section>
  );
}
