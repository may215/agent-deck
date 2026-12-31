import React from 'react';
import type {LaneId} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';
import {
  LANE_PALETTE,
  LANE_TAG_KEY,
  LANE_VISUAL_ORDER,
  getLaneVisualKind,
  type LaneVisualKind,
} from '../lib/laneVisuals.ts';

interface LaneBadgeProps {
  lane: LaneId | null | undefined;
  t: TranslationDict;
  className?: string;
}

// Always renders a visible text tag (Main / Side / Unknown) so lane identity
// never depends on color alone. Unknown lanes explicitly read "Unknown".
export function LaneBadge({lane, t, className = ''}: LaneBadgeProps) {
  const kind = getLaneVisualKind(lane);
  const label = t[LANE_TAG_KEY[kind]];
  return (
    <span
      data-lane-tag={kind}
      data-card-lane-kind={kind}
      className={[`lane-frame-${kind}`, className].filter(Boolean).join(' ')}
    >
      <span className="lane-tag" data-lane-tag-label={kind}>
        {label}
      </span>
    </span>
  );
}

interface LaneLegendProps {
  t: TranslationDict;
  className?: string;
}

// Visible color legend shown on the board: swatch + text label per lane.
export function LaneLegend({t, className = ''}: LaneLegendProps) {
  return (
    <div
      data-lane-legend="true"
      role="group"
      aria-label={t.laneLegendTitle}
      className={[
        'flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 border border-[var(--glass-rim-subtle)] bg-white/40 dark:bg-slate-900/30 text-xs leading-4 text-slate-700 dark:text-slate-200',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className="font-bold text-slate-900 dark:text-white">{t.laneLegendTitle}</span>
      {LANE_VISUAL_ORDER.map((kind: LaneVisualKind) => (
        <span
          key={kind}
          data-lane-legend-item={kind}
          className={`inline-flex items-center gap-1.5 lane-frame-${kind}`}
        >
          <span className="lane-swatch" aria-hidden="true" />
          <span className="lane-tag">{t[LANE_TAG_KEY[kind]]}</span>
        </span>
      ))}
    </div>
  );
}

// Exported for tests/tools that need the exact palette without importing CSS.
export {LANE_PALETTE};
