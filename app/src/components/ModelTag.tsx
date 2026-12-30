import type {TranslationDict} from '../i18n/translations.ts';
import {hasModelSource} from '../lib/modelBreakdown.ts';

export interface ModelTagProps {
  model: string | null | undefined;
  variant?: string | null;
  t: TranslationDict;
  className?: string;
}

export function getModelLabel(model: string | null | undefined, t: TranslationDict): string {
  return hasModelSource(model) ? model.trim() : t.modelUnknown;
}

/**
 * Visible model chip. Missing/blank model always renders the localized
 * Unknown label with a no-source hint (never '—', never blank, never guessed).
 */
export function ModelTag({model, variant, t, className = ''}: ModelTagProps) {
  if (!hasModelSource(model)) {
    return (
      <span
        data-model-tag="true"
        data-model-unknown="true"
        title={t.modelUnknownNoSource}
        aria-label={`${t.modelUnknown}: ${t.modelUnknownNoSource}`}
        className={[
          'inline-flex items-center px-1.5 py-0.5 rounded border border-amber-500/35 bg-amber-500/15 font-mono text-[11px] font-medium text-amber-950 dark:text-amber-100 whitespace-nowrap',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {t.modelUnknown}
      </span>
    );
  }

  const trimmedModel = model.trim();
  const trimmedVariant =
    typeof variant === 'string' && variant.trim().length > 0 ? variant.trim() : null;

  return (
    <span
      data-model-tag="true"
      title={trimmedVariant ? `${trimmedModel} · ${trimmedVariant}` : trimmedModel}
      className={[
        'inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-500/10 border border-indigo-500/20 font-mono text-[11px] text-indigo-800 dark:text-indigo-200 whitespace-nowrap',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span>{trimmedModel}</span>
      {trimmedVariant && (
        <span className="text-indigo-700/80 dark:text-indigo-300/80">· {trimmedVariant}</span>
      )}
    </span>
  );
}
