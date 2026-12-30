import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {ModelSwitchEvent} from '../types/snapshot.ts';
import {getModelSwitchSummary} from '../lib/historyCompare.ts';

export interface ModelSwitchHistoryProps {
  source: {modelSwitches?: ModelSwitchEvent[] | null} | null | undefined;
  t: TranslationDict;
  locale?: Locale;
  compact?: boolean;
  className?: string;
}

/**
 * Presentational model-switch history panel. Unknown (no source) and empty
 * (source present, zero switches) are distinct honest states; missing fields
 * inside an event render localized Unknown and are never invented.
 */
export function ModelSwitchHistory({
  source,
  t,
  locale,
  compact = false,
  className = '',
}: ModelSwitchHistoryProps) {
  const summary = getModelSwitchSummary(source);
  const isRtl = locale === 'he';

  return (
    <section
      data-model-switches-status={summary.status}
      aria-label={t.modelSwitchesTitle}
      dir={isRtl ? 'rtl' : undefined}
      className={[
        'flex flex-col gap-2 text-start',
        compact ? 'gap-1.5' : 'gap-2',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4
          className={[
            'font-bold text-slate-800 dark:text-slate-100',
            compact ? 'text-xs leading-4' : 'text-sm leading-5',
          ].join(' ')}
        >
          {t.modelSwitchesTitle}
        </h4>
        {summary.status === 'known' && (
          <span
            data-model-switches-count={summary.count}
            className="font-mono text-[11px] tabular-nums text-indigo-800 dark:text-indigo-200"
          >
            {t.modelSwitchesCount}: {summary.count}
          </span>
        )}
      </div>

      {summary.status === 'unknown' ? (
        <p
          data-model-switches-empty="unknown"
          className="text-xs leading-5 text-amber-900 dark:text-amber-200"
        >
          {t.modelSwitchesUnknown}
        </p>
      ) : summary.switches.length === 0 ? (
        <p
          data-model-switches-empty="none"
          className="text-xs leading-5 text-slate-600 dark:text-slate-300"
        >
          {t.modelSwitchesNone}
        </p>
      ) : (
        <ol className="flex flex-col gap-1.5">
          {summary.switches.map((sw, idx) => (
            <li
              key={`${sw.at ?? 'unknown'}-${idx}`}
              data-model-switch-row="true"
              className="rounded-lg px-2.5 py-1.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40 flex flex-wrap items-center gap-1.5 text-xs"
            >
              <time className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                {sw.at ?? t.modelUnknown}
              </time>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span
                dir="ltr"
                className="font-mono text-slate-900 dark:text-white break-all"
              >
                {sw.from ?? t.modelUnknown}
              </span>
              <span aria-hidden="true" className="inline-block rtl:rotate-180 text-indigo-600 dark:text-indigo-300">
                →
              </span>
              <span
                dir="ltr"
                className="font-mono text-slate-900 dark:text-white break-all"
              >
                {sw.to ?? t.modelUnknown}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
