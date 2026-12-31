import {AlertTriangle, ShieldCheck, Users} from 'lucide-react';
import type {CardClaim, CardHistoryEvent} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';
import {
  formatClaimHolder,
  formatLeaseRemaining,
  getCardHistoryLabelKey,
  orderCardHistory,
} from '../lib/cardClaims.ts';

export interface CardClaimBadgeProps {
  claim?: CardClaim | null;
  t: TranslationDict;
}

// Compact board-card badge showing the single claim holder, lease state and
// listener count. Renders nothing when a card has no claim source.
export function CardClaimBadge({claim, t}: CardClaimBadgeProps) {
  if (!claim) return null;
  const active = claim.state === 'active';
  const holder = formatClaimHolder(claim);
  const stateLabel = active ? t.claimStateActive : t.claimStateExpired;
  const ariaLabel = active
    ? `${stateLabel}: ${holder}; ${t.claimLeaseRemaining}: ${formatLeaseRemaining(claim.leaseRemainingMs)}${
        claim.listeners.length > 0 ? `; ${t.claimListeners}: ${claim.listeners.length}` : ''
      }`
    : `${stateLabel}: ${holder}`;
  return (
    <span
      data-claim-state={claim.state}
      data-claim-holder={holder}
      data-claim-listeners={claim.listeners.length}
      aria-label={ariaLabel}
      className={[
        'inline-flex flex-wrap items-center gap-1 px-1.5 py-0.5 rounded border text-[11px] font-medium',
        active
          ? 'bg-emerald-500/15 border-emerald-600/35 text-emerald-950 dark:text-emerald-100'
          : 'bg-amber-500/15 border-amber-500/45 text-amber-950 dark:text-amber-100',
      ].join(' ')}
    >
      {active ? (
        <ShieldCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
      )}
      <span>{stateLabel}: {holder}</span>
      {active && (
        <span className="font-mono tabular-nums">
          · {t.claimLeaseRemaining} {formatLeaseRemaining(claim.leaseRemainingMs)}
        </span>
      )}
      {claim.listeners.length > 0 && (
        <span className="inline-flex items-center gap-1 font-mono tabular-nums">
          · <Users className="h-3 w-3" aria-hidden="true" /> {t.claimListeners}: {claim.listeners.length}
        </span>
      )}
    </span>
  );
}

export interface CardClaimHistoryProps {
  claim?: CardClaim | null;
  history?: CardHistoryEvent[] | null;
  t: TranslationDict;
}

// Full claim + timestamped card history panel for the card detail drawer.
export function CardClaimHistory({claim, history, t}: CardClaimHistoryProps) {
  const events = orderCardHistory(history);
  const state = claim?.state ?? 'unclaimed';
  const holderLabel = claim ? formatClaimHolder(claim) : t.claimUnclaimed;
  return (
    <section
      data-claim-history="true"
      data-claim-state={state}
      data-claim-history-count={events.length}
      aria-label={t.claimTitle}
      className="flex flex-col gap-3 text-start"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm leading-5 font-bold text-slate-800 dark:text-slate-100">
          {t.claimTitle}
        </h3>
        <span
          data-claim-state-badge={state}
          className={[
            'text-[11px] font-mono px-2 py-0.5 rounded-full border',
            state === 'active'
              ? 'bg-emerald-500/15 border-emerald-600/35 text-emerald-900 dark:text-emerald-200'
              : state === 'expired'
              ? 'bg-amber-500/15 border-amber-500/45 text-amber-950 dark:text-amber-100'
              : 'bg-slate-500/10 border-slate-500/30 text-slate-700 dark:text-slate-200',
          ].join(' ')}
        >
          {state === 'active'
            ? t.claimStateActive
            : state === 'expired'
            ? t.claimStateExpired
            : t.claimUnclaimed}
        </span>
      </div>

      {claim ? (
        <>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs leading-4">
            <div className="col-span-2 sm:col-span-1">
              <dt className="text-slate-500 dark:text-slate-400">{t.claimHolderLabel}</dt>
              <dd
                data-claim-holder={holderLabel}
                className="font-medium text-slate-900 dark:text-slate-100 mt-1 break-words"
              >
                {holderLabel}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.claimLeaseRemaining}</dt>
              <dd className="font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-1">
                {claim.state === 'active' ? formatLeaseRemaining(claim.leaseRemainingMs) : '0:00'}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.claimHeartbeatAt}</dt>
              <dd className="font-mono text-[11px] text-slate-900 dark:text-slate-100 mt-1 break-all">
                {claim.heartbeatAt}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.claimExpiresAt}</dt>
              <dd className="font-mono text-[11px] text-slate-900 dark:text-slate-100 mt-1 break-all">
                {claim.expiresAt}
              </dd>
            </div>
            <div className="col-span-2 sm:col-span-3">
              <dt className="text-slate-500 dark:text-slate-400">
                {t.claimListeners} ({claim.listeners.length})
              </dt>
              {claim.listeners.length === 0 ? (
                <dd className="text-slate-600 dark:text-slate-300 mt-1">{t.claimNoListeners}</dd>
              ) : (
                <dd className="mt-1">
                  <ul className="flex flex-wrap gap-1.5">
                    {claim.listeners.map((listener, idx) => (
                      <li
                        key={`${listener.agent}-${listener.lane}-${listener.pid ?? 'na'}-${idx}`}
                        data-claim-listener={listener.agent}
                        className="px-2 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/25 font-mono text-[11px] text-indigo-900 dark:text-indigo-100"
                      >
                        {listener.agent} · {listener.lane} · ×{listener.attempts}
                      </li>
                    ))}
                  </ul>
                </dd>
              )}
            </div>
          </dl>
        </>
      ) : (
        <p data-claim-empty="true" className="text-xs leading-4 text-slate-600 dark:text-slate-300">
          {t.claimUnclaimed}
        </p>
      )}

      <div className="border-t border-[var(--surface-divider)] pt-3 flex flex-col gap-2">
        <h4 className="text-xs leading-4 font-bold text-slate-700 dark:text-slate-200">
          {t.claimHistoryTitle} ({events.length})
        </h4>
        {events.length === 0 ? (
          <p data-claim-history-empty="true" className="text-xs leading-4 text-slate-600 dark:text-slate-300">
            {t.claimHistoryEmpty}
          </p>
        ) : (
          <ol data-claim-history-list="true" className="flex flex-col gap-1.5">
            {events.map((evt, idx) => {
              const labelKey = getCardHistoryLabelKey(evt.type);
              const actor = evt.holder ? `${evt.holder.agent} · ${evt.holder.lane}` : evt.actor;
              return (
                <li
                  key={`${evt.at ?? 'unknown'}-${evt.type}-${idx}`}
                  data-claim-history-type={evt.type}
                  className="rounded-lg px-2.5 py-1.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40 flex flex-wrap items-center gap-1.5 text-[11px] leading-4"
                >
                  <time
                    dateTime={evt.at ?? undefined}
                    className="font-mono tabular-nums text-slate-700 dark:text-slate-200"
                  >
                    {evt.at ?? t.modelUnknown}
                  </time>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="font-bold text-slate-900 dark:text-slate-100">{t[labelKey]}</span>
                  {actor && (
                    <>
                      <span aria-hidden="true" className="text-slate-400">·</span>
                      <span className="text-slate-700 dark:text-slate-200">{actor}</span>
                    </>
                  )}
                  {evt.from && evt.to && (
                    <span className="inline-flex items-center gap-1 font-mono text-slate-600 dark:text-slate-300">
                      <span>{evt.from}</span>
                      <span aria-hidden="true" className="inline-block rtl:rotate-180 text-indigo-600 dark:text-indigo-300">→</span>
                      <span>{evt.to}</span>
                    </span>
                  )}
                  {evt.detail && (
                    <span className="font-mono text-slate-600 dark:text-slate-300 break-all">
                      {evt.detail}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </section>
  );
}
