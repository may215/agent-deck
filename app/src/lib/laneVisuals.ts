import type {LaneId} from '../types/snapshot.ts';

// Visual lane identity: only the two explicit lanes get a colored frame.
// Any missing/unknown/custom lane stays neutral and is labeled "Unknown" — never guessed.
export type LaneVisualKind = 'main' | 'side' | 'unknown';

export const LANE_VISUAL_ORDER: readonly LaneVisualKind[] = ['main', 'side', 'unknown'];

export function getLaneVisualKind(lane: LaneId | null | undefined): LaneVisualKind {
  if (lane === 'main') return 'main';
  if (lane === 'side') return 'side';
  return 'unknown';
}

export function getLaneFrameClass(lane: LaneId | null | undefined): string {
  return `lane-frame lane-frame-${getLaneVisualKind(lane)}`;
}

export function getLaneKindFrameClass(kind: LaneVisualKind): string {
  return `lane-frame lane-frame-${kind}`;
}

export type LaneTagTranslationKey = 'laneTagMain' | 'laneTagSide' | 'laneTagUnknown';

export const LANE_TAG_KEY: Record<LaneVisualKind, LaneTagTranslationKey> = {
  main: 'laneTagMain',
  side: 'laneTagSide',
  unknown: 'laneTagUnknown',
};

export interface LaneColorTokens {
  frame: string;
  tagBg: string;
  tagText: string;
  tagBorder: string;
  surface: string;
}

export interface LanePaletteEntry {
  light: LaneColorTokens;
  dark: LaneColorTokens;
}

// Mirrors the CSS custom properties in src/index.css (kept in sync by tests).
// main = blue, side = purple, unknown = neutral slate.
export const LANE_PALETTE: Record<LaneVisualKind, LanePaletteEntry> = {
  main: {
    light: {
      frame: '#1d4ed8',
      tagBg: '#dbeafe',
      tagText: '#1e3a8a',
      tagBorder: '#1d4ed8',
      surface: '#ffffff',
    },
    dark: {
      frame: '#60a5fa',
      tagBg: '#172554',
      tagText: '#dbeafe',
      tagBorder: '#60a5fa',
      surface: '#0d1230',
    },
  },
  side: {
    light: {
      frame: '#7e22ce',
      tagBg: '#f3e8ff',
      tagText: '#581c87',
      tagBorder: '#7e22ce',
      surface: '#ffffff',
    },
    dark: {
      frame: '#c084fc',
      tagBg: '#3b0764',
      tagText: '#f3e8ff',
      tagBorder: '#c084fc',
      surface: '#0d1230',
    },
  },
  unknown: {
    light: {
      frame: '#475569',
      tagBg: '#f1f5f9',
      tagText: '#1e293b',
      tagBorder: '#475569',
      surface: '#ffffff',
    },
    dark: {
      frame: '#94a3b8',
      tagBg: '#1e293b',
      tagText: '#f1f5f9',
      tagBorder: '#94a3b8',
      surface: '#0d1230',
    },
  },
};
