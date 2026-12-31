import React from 'react';
import type {CardFailure, DeckCard} from '../types/snapshot.ts';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import {formatMinutes} from '../lib/format.ts';

type TimeoutReasonKey =
  | 'timeoutReasonStall'
  | 'timeoutReasonTotalBudget'
  | 'timeoutNeedsMeMaxAttempts'
  | 'timeoutNeedsMeOther';

export function getTimeoutReasonKey(reason: string | null | undefined): TimeoutReasonKey {
  const value = typeof reason === 'string' ? reason.trim().toLowerCase() : '';
  if (value === 'stall' || value === 'no-progress' || value === 'no_progress') {
    return 'timeoutReasonStall';
  }
  if (value === 'total-budget' || value === 'total_budget' || value === 'time-budget' || value === 'time_budget') {
    return 'timeoutReasonTotalBudget';
  }
  if (value === 'max-attempts' || value === 'max_attempts') {
    return 'timeoutNeedsMeMaxAttempts';
  }
  return 'timeoutNeedsMeOther';
}

function formatClock(value: string | null | undefined): string {
  if (typeof value !== 'string' || !value.trim()) return '—';
  const m = /T(\d{2}:\d{2}(?::\d{2})?)/.exec(value);
  return m ? m[1] : value.slice(0, 19);
}

interface CardRuntimeMetaProps {
  card: DeckCard;
  failure?: CardFailure | null;
  t: TranslationDict;
  locale?: Locale;
}

// Per-card runtime watchdog strip: elapsed, time limit, last heartbeat,
// attempt number and timeout / needs-me reason. Shown for running, waiting,
// failed and parked cards; done cards without failures stay clean.
export function CardRuntimeMeta({card, failure = null, t}: CardRuntimeMetaProps) {
  const relevant =
    card.status === 'running' ||
    card.status === 'waiting' ||
    card.status === 'parked' ||
    Boolean(failure);
  if (!relevant) return null;

  const attempt = card.attempt ?? failure?.attempt ?? failure?.evidence?.attempts ?? null;
  const maxAttempts =
    card.maxAttempts ?? failure?.maxAttempts ?? failure?.evidence?.maxAttempts ?? null;
  const elapsedMinutes =
    card.status === 'waiting'
      ? card.waitingElapsedMinutes ?? card.elapsedMinutes ?? null
      : card.elapsedMinutes ?? null;
  const timeLimit = card.budget?.maxMinutes ?? null;
  const timeoutReason = card.timeoutReason ?? failure?.evidence?.timeoutReason ?? null;
  const needsMeReason =
    card.needsMeReason ??
    (card.status === 'parked' || failure?.resolution === 'parked'
      ? failure?.reason ?? null
      : null);
  const heartbeat = card.heartbeatAt ?? null;
  const lastProgress = card.lastProgressAt ?? null;
  const changed = card.changedSincePrevious ?? failure?.evidence?.changedSincePrevious ?? null;

  const elapsedText =
    elapsedMinutes !== null && elapsedMinutes !== undefined
      ? formatMinutes(elapsedMinutes, t.minutesUnit)
      : '—';
  const limitText =
    timeLimit !== null && timeLimit !== undefined
      ? `${timeLimit} ${t.minutesUnit}`
      : '—';
  const attemptText =
    attempt !== null && attempt !== undefined
      ? maxAttempts !== null && maxAttempts !== undefined
        ? `${attempt}/${maxAttempts}`
        : String(attempt)
      : '—';
  const timeoutText = timeoutReason ? t[getTimeoutReasonKey(timeoutReason)] : null;
  const needsMeText = needsMeReason ? t[getTimeoutReasonKey(needsMeReason)] : null;

  const ariaParts = [
    `${t.runtimeElapsed}: ${elapsedText}`,
    `${t.runtimeTimeLimit}: ${limitText}`,
    `${t.runtimeLastHeartbeat}: ${formatClock(heartbeat)}`,
    `${t.failureTriageAttempt}: ${attemptText}`,
  ];
  if (timeoutText) ariaParts.push(`${t.runtimeTimeoutReason}: ${timeoutText}`);
  if (needsMeText) ariaParts.push(`${t.runtimeNeedsMeReason}: ${needsMeText}`);

  return (
    <div
      data-card-runtime="true"
      data-card-status={card.status}
      data-card-attempt={attempt !== null && attempt !== undefined ? String(attempt) : ''}
      data-card-max-attempts={maxAttempts !== null && maxAttempts !== undefined ? String(maxAttempts) : ''}
      data-card-time-limit={timeLimit !== null && timeLimit !== undefined ? String(timeLimit) : ''}
      data-card-timeout-reason={timeoutReason ?? ''}
      data-card-needs-me-reason={needsMeReason ?? ''}
      aria-label={ariaParts.join(' · ')}
      className="grid grid-cols-2 gap-1 rounded-lg bg-slate-500/5 dark:bg-white/5 border border-[var(--surface-divider)] px-2 py-1.5 text-[11px] leading-4 font-mono text-slate-700 dark:text-slate-200"
    >
      <span>{t.runtimeElapsed}: {elapsedText}</span>
      <span>{t.runtimeTimeLimit}: {limitText}</span>
      <span>{t.runtimeLastHeartbeat}: {formatClock(heartbeat)}</span>
      <span>{t.failureTriageAttempt}: {attemptText}</span>
      {lastProgress && (
        <span className="col-span-2 truncate">
          {t.runtimeLastProgress}: {formatClock(lastProgress)}
          {card.lastProgressKind ? ` (${card.lastProgressKind})` : ''}
        </span>
      )}
      {timeoutText && (
        <span data-timeout-reason={timeoutReason ?? ''} className="col-span-2 font-bold text-red-900 dark:text-red-200">
          {t.runtimeTimeoutReason}: {timeoutText}
        </span>
      )}
      {needsMeText && (
        <span data-needs-me-reason={needsMeReason ?? ''} className="col-span-2 font-bold text-amber-900 dark:text-amber-100">
          {t.runtimeNeedsMeReason}: {needsMeText}
        </span>
      )}
      {changed && (
        <span className="col-span-2 truncate" title={changed}>
          {t.runtimeChangedSincePrevious}: {changed}
        </span>
      )}
    </div>
  );
}
