export type ThemeMode = 'light' | 'dark';
export type GlassQuality = 'auto' | 'high' | 'reduced';

export const FONT_TOKENS = {
  sans: "'Heebo', 'Assistant', 'Inter', system-ui, -apple-system, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
  weights: {
    regular: 400,
    medium: 500,
    bold: 700,
  },
  scale: {
    xs: {size: '12px', lineHeight: '16px'},
    sm: {size: '14px', lineHeight: '20px'},
    base: {size: '16px', lineHeight: '24px'},
    lg: {size: '18px', lineHeight: '28px'},
    xl: {size: '20px', lineHeight: '28px'},
    '2xl': {size: '24px', lineHeight: '32px'},
    '3xl': {size: '32px', lineHeight: '40px'},
  },
} as const;

export const SPACING_SCALE = [4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96] as const;

export const PALETTE_TOKENS = {
  light: {
    canvasFrom: '#EEF2FF',
    canvasVia: '#F8FAFC',
    canvasTo: '#FFFFFF',
    textPrimary: '#0F172A',
    textSecondary: '#334155',
    textMuted: '#475569',
    accentIndigo: '#4F46E5',
    accentCyan: '#0891B2',
    accentViolet: '#7C3AED',
    verifiedEmerald: '#15803D',
    warningAmber: '#B45309',
    dangerCrimson: '#B91C1C',
  },
  dark: {
    canvasFrom: '#090B1E',
    canvasVia: '#0F1435',
    canvasTo: '#161B47',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    accentIndigo: '#818CF8',
    accentCyan: '#22D3EE',
    accentViolet: '#A78BFA',
    verifiedEmerald: '#4ADE80',
    warningAmber: '#FBBF24',
    dangerCrimson: '#F87171',
  },
} as const;

export function detectAdaptiveGlassQuality(): 'high' | 'reduced' {
  if (typeof window === 'undefined') return 'high';
  const prefersReducedTransparency = window.matchMedia?.('(prefers-reduced-transparency: reduce)').matches;
  const prefersReducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const lowCores = typeof navigator.hardwareConcurrency === 'number' && navigator.hardwareConcurrency <= 2;
  const lowMemory =
    'deviceMemory' in navigator &&
    typeof (navigator as Navigator & {deviceMemory?: number}).deviceMemory === 'number' &&
    ((navigator as Navigator & {deviceMemory?: number}).deviceMemory ?? 8) <= 2;

  if (prefersReducedTransparency || prefersReducedMotion || lowCores || lowMemory) {
    return 'reduced';
  }
  return 'high';
}
