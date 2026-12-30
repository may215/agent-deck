import type {GlassQuality, ThemeMode} from './theme.ts';
import type {Locale} from '../i18n/translations.ts';

export type PalettePresetId = 'indigo' | 'ocean' | 'emerald' | 'amethyst' | 'custom';

export interface ThemePaletteColors {
  accentHex: string;
  auroraPrimaryHex: string;
  auroraSecondaryHex: string;
  auroraTertiaryHex: string;
  bodyTextHex: string;
}

export interface ColorSettings {
  presetId: PalettePresetId;
  light: ThemePaletteColors;
  dark: ThemePaletteColors;
}

export type HebrewFontChoice = 'Heebo' | 'Assistant' | 'Rubik';
export type LatinFontChoice = 'Inter' | 'Plus Jakarta Sans' | 'IBM Plex Sans';
export type HeadingFontChoice = 'match-ui' | HebrewFontChoice | LatinFontChoice;

export interface FontSettings {
  hebrewFont: HebrewFontChoice;
  latinFont: LatinFontChoice;
  headingFont: HeadingFontChoice;
  scale: number;
  tabularNumbers: boolean;
}

export interface AlertsThresholdsSettings {
  silentCardMinutes: number;
  budgetWarningPct: number;
  contextWarningPct: number;
  queueEmptyAlert: boolean;
  quietHoursEnabled: boolean;
  quietHoursStart: string;
  quietHoursEnd: string;
  shabbatHolidayPause: boolean;
  notifyInApp: boolean;
  notifyDesktop: boolean;
  notifyWebhookPlaceholder: boolean;
}

export interface ManualQuotaLimits {
  fiveHourTokens: number | null;
  weeklyTokens: number | null;
}

export interface CollectorSettings {
  collectorUrl: string;
  dataContractVersion: string;
  staleThresholdSec: number;
  projectAllowlist: string[];
  historyRetentionDays: number;
  manualQuotaLimits: ManualQuotaLimits;
}

export type MessagingChannelId = 'slack' | 'discord' | 'telegram' | 'email' | 'webhook';

export type MessagingEventKey =
  | 'stuck'
  | 'parkedPermission'
  | 'errorStop'
  | 'mismatch'
  | 'quota'
  | 'done';

export interface MessagingChannelConfig {
  id: MessagingChannelId;
  enabled: boolean;
  targetLabel: string;
  deliveryMode: 'instant' | 'digest';
  dedupeMinutes: number;
  cooldownMinutes: number;
  events: Record<MessagingEventKey, boolean>;
}

export interface MessagingIntegrationsSettings {
  channels: Record<MessagingChannelId, MessagingChannelConfig>;
}

export interface DeckSettings {
  locale: Locale;
  theme: ThemeMode;
  glassQuality: GlassQuality;
  colors: ColorSettings;
  fonts: FontSettings;
  alerts: AlertsThresholdsSettings;
  collector: CollectorSettings;
  messaging: MessagingIntegrationsSettings;
}

export const SETTINGS_STORAGE_KEY = 'agent_deck_settings_v2';

export const PALETTE_PRESETS: Record<
  Exclude<PalettePresetId, 'custom'>,
  {light: ThemePaletteColors; dark: ThemePaletteColors}
> = {
  indigo: {
    light: {
      accentHex: '#4F46E5',
      auroraPrimaryHex: '#6366F1',
      auroraSecondaryHex: '#8B5CF6',
      auroraTertiaryHex: '#06B6D4',
      bodyTextHex: '#0F172A',
    },
    dark: {
      accentHex: '#818CF8',
      auroraPrimaryHex: '#6366F1',
      auroraSecondaryHex: '#8B5CF6',
      auroraTertiaryHex: '#22D3EE',
      bodyTextHex: '#F8FAFC',
    },
  },
  ocean: {
    light: {
      accentHex: '#0284C7',
      auroraPrimaryHex: '#0EA5E9',
      auroraSecondaryHex: '#2563EB',
      auroraTertiaryHex: '#14B8A6',
      bodyTextHex: '#0F172A',
    },
    dark: {
      accentHex: '#38BDF8',
      auroraPrimaryHex: '#0284C7',
      auroraSecondaryHex: '#3B82F6',
      auroraTertiaryHex: '#2DD4BF',
      bodyTextHex: '#F8FAFC',
    },
  },
  emerald: {
    light: {
      accentHex: '#059669',
      auroraPrimaryHex: '#10B981',
      auroraSecondaryHex: '#0D9488',
      auroraTertiaryHex: '#06B6D4',
      bodyTextHex: '#0F172A',
    },
    dark: {
      accentHex: '#34D399',
      auroraPrimaryHex: '#059669',
      auroraSecondaryHex: '#14B8A6',
      auroraTertiaryHex: '#22D3EE',
      bodyTextHex: '#F8FAFC',
    },
  },
  amethyst: {
    light: {
      accentHex: '#9333EA',
      auroraPrimaryHex: '#A855F7',
      auroraSecondaryHex: '#EC4899',
      auroraTertiaryHex: '#6366F1',
      bodyTextHex: '#0F172A',
    },
    dark: {
      accentHex: '#C084FC',
      auroraPrimaryHex: '#9333EA',
      auroraSecondaryHex: '#F472B6',
      auroraTertiaryHex: '#818CF8',
      bodyTextHex: '#F8FAFC',
    },
  },
};

export function createDefaultSettings(): DeckSettings {
  return {
    locale: 'he',
    theme: 'light',
    glassQuality: 'auto',
    colors: {
      presetId: 'indigo',
      light: {...PALETTE_PRESETS.indigo.light},
      dark: {...PALETTE_PRESETS.indigo.dark},
    },
    fonts: {
      hebrewFont: 'Heebo',
      latinFont: 'Inter',
      headingFont: 'match-ui',
      scale: 1,
      tabularNumbers: true,
    },
    alerts: {
      silentCardMinutes: 20,
      budgetWarningPct: 85,
      contextWarningPct: 80,
      queueEmptyAlert: false,
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
      shabbatHolidayPause: false,
      notifyInApp: true,
      notifyDesktop: false,
      notifyWebhookPlaceholder: false,
    },
    collector: {
      collectorUrl: 'http://127.0.0.1:4311',
      dataContractVersion: '1.1.0 (AgentDeckSnapshot)',
      staleThresholdSec: 120,
      projectAllowlist: ['demo-crm', 'demo-billing'],
      historyRetentionDays: 30,
      manualQuotaLimits: {
        fiveHourTokens: null,
        weeklyTokens: null,
      },
    },
    messaging: createDefaultMessagingSettings(),
  };
}

export const MESSAGING_CHANNEL_IDS: readonly MessagingChannelId[] = [
  'slack',
  'discord',
  'telegram',
  'email',
  'webhook',
];

function createDefaultChannelConfig(
  id: MessagingChannelId,
  targetLabel: string,
  enabled = false
): MessagingChannelConfig {
  return {
    id,
    enabled,
    targetLabel,
    deliveryMode: id === 'email' ? 'digest' : 'instant',
    dedupeMinutes: 15,
    cooldownMinutes: 30,
    events: {
      stuck: true,
      parkedPermission: true,
      errorStop: true,
      mismatch: true,
      quota: true,
      done: false,
    },
  };
}

export function createDefaultMessagingSettings(): MessagingIntegrationsSettings {
  return {
    channels: {
      slack: createDefaultChannelConfig('slack', '#opencode-deck-alerts', false),
      discord: createDefaultChannelConfig('discord', '#agent-telemetry', false),
      telegram: createDefaultChannelConfig('telegram', '@ops_lead_bot', false),
      email: createDefaultChannelConfig('email', 'ops-digest@example.invalid', false),
      webhook: createDefaultChannelConfig('webhook', 'local-webhook-receiver', false),
    },
  };
}

export function normalizeHex(hex: string, fallback = '#4F46E5'): string {
  const trimmed = hex.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  return fallback.toUpperCase();
}

function hexToRgb(hex: string): {r: number; g: number; b: number} {
  const clean = normalizeHex(hex).slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

export function hexToRgba(hex: string, alpha: number): string {
  const {r, g, b} = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function relativeLuminance(hex: string): number {
  const {r, g, b} = hexToRgb(hex);
  const channels = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

export function computeContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

// Pick the WCAG-AA text color for an arbitrary accent/background color.
export function readableTextOnColor(bgHex: string): '#FFFFFF' | '#000000' {
  const normalized = normalizeHex(bgHex, '#4F46E5');
  const white = computeContrastRatio('#FFFFFF', normalized);
  const black = computeContrastRatio('#000000', normalized);
  return white >= black ? '#FFFFFF' : '#000000';
}

// Effective backdrop-composited card glass surface in Light & Dark modes
export function computeGlassSurfaceContrast(bodyTextHex: string, theme: ThemeMode): number {
  const glassBackdrop = theme === 'light' ? '#F8FAFF' : '#121636';
  return computeContrastRatio(bodyTextHex, glassBackdrop);
}

function sanitizeThemePalette(
  raw: unknown,
  fallback: ThemePaletteColors
): ThemePaletteColors {
  if (!raw || typeof raw !== 'object') return {...fallback};
  const obj = raw as Record<string, unknown>;
  return {
    accentHex:
      typeof obj.accentHex === 'string' ? normalizeHex(obj.accentHex, fallback.accentHex) : fallback.accentHex,
    auroraPrimaryHex:
      typeof obj.auroraPrimaryHex === 'string'
        ? normalizeHex(obj.auroraPrimaryHex, fallback.auroraPrimaryHex)
        : fallback.auroraPrimaryHex,
    auroraSecondaryHex:
      typeof obj.auroraSecondaryHex === 'string'
        ? normalizeHex(obj.auroraSecondaryHex, fallback.auroraSecondaryHex)
        : fallback.auroraSecondaryHex,
    auroraTertiaryHex:
      typeof obj.auroraTertiaryHex === 'string'
        ? normalizeHex(obj.auroraTertiaryHex, fallback.auroraTertiaryHex)
        : fallback.auroraTertiaryHex,
    bodyTextHex:
      typeof obj.bodyTextHex === 'string'
        ? normalizeHex(obj.bodyTextHex, fallback.bodyTextHex)
        : fallback.bodyTextHex,
  };
}

function sanitizePaletteSettings(raw: unknown, fallback: ColorSettings): ColorSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      presetId: fallback.presetId,
      light: {...fallback.light},
      dark: {...fallback.dark},
    };
  }
  const obj = raw as Record<string, unknown>;
  const presetCandidate = obj.presetId;
  const presetId: PalettePresetId =
    presetCandidate === 'indigo' ||
    presetCandidate === 'ocean' ||
    presetCandidate === 'emerald' ||
    presetCandidate === 'amethyst' ||
    presetCandidate === 'custom'
      ? presetCandidate
      : fallback.presetId;

  return {
    presetId,
    light: sanitizeThemePalette(obj.light, fallback.light),
    dark: sanitizeThemePalette(obj.dark, fallback.dark),
  };
}

function sanitizeFontSettings(raw: unknown, fallback: FontSettings): FontSettings {
  if (!raw || typeof raw !== 'object') return {...fallback};
  const obj = raw as Record<string, unknown>;
  const hebrewFont: HebrewFontChoice =
    obj.hebrewFont === 'Heebo' || obj.hebrewFont === 'Assistant' || obj.hebrewFont === 'Rubik'
      ? obj.hebrewFont
      : fallback.hebrewFont;
  const latinFont: LatinFontChoice =
    obj.latinFont === 'Inter' ||
    obj.latinFont === 'Plus Jakarta Sans' ||
    obj.latinFont === 'IBM Plex Sans'
      ? obj.latinFont
      : fallback.latinFont;
  const validHeading = new Set<HeadingFontChoice>([
    'match-ui',
    'Heebo',
    'Assistant',
    'Rubik',
    'Inter',
    'Plus Jakarta Sans',
    'IBM Plex Sans',
  ]);
  const headingFont: HeadingFontChoice =
    typeof obj.headingFont === 'string' && validHeading.has(obj.headingFont as HeadingFontChoice)
      ? (obj.headingFont as HeadingFontChoice)
      : fallback.headingFont;

  const scaleRaw = typeof obj.scale === 'number' && !Number.isNaN(obj.scale) ? obj.scale : fallback.scale;
  const scale = Number(Math.min(1.15, Math.max(0.9, scaleRaw)).toFixed(2));

  return {
    hebrewFont,
    latinFont,
    headingFont,
    scale,
    tabularNumbers: typeof obj.tabularNumbers === 'boolean' ? obj.tabularNumbers : fallback.tabularNumbers,
  };
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || Number.isNaN(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

function sanitizeAlertsSettings(
  raw: unknown,
  fallback: AlertsThresholdsSettings
): AlertsThresholdsSettings {
  if (!raw || typeof raw !== 'object') return {...fallback};
  const obj = raw as Record<string, unknown>;
  const hhmm = /^\d{2}:\d{2}$/;
  return {
    silentCardMinutes: clampInt(obj.silentCardMinutes, 5, 240, fallback.silentCardMinutes),
    budgetWarningPct: clampInt(obj.budgetWarningPct, 50, 100, fallback.budgetWarningPct),
    contextWarningPct: clampInt(obj.contextWarningPct, 50, 99, fallback.contextWarningPct),
    queueEmptyAlert:
      typeof obj.queueEmptyAlert === 'boolean' ? obj.queueEmptyAlert : fallback.queueEmptyAlert,
    quietHoursEnabled:
      typeof obj.quietHoursEnabled === 'boolean'
        ? obj.quietHoursEnabled
        : fallback.quietHoursEnabled,
    quietHoursStart:
      typeof obj.quietHoursStart === 'string' && hhmm.test(obj.quietHoursStart)
        ? obj.quietHoursStart
        : fallback.quietHoursStart,
    quietHoursEnd:
      typeof obj.quietHoursEnd === 'string' && hhmm.test(obj.quietHoursEnd)
        ? obj.quietHoursEnd
        : fallback.quietHoursEnd,
    shabbatHolidayPause:
      typeof obj.shabbatHolidayPause === 'boolean'
        ? obj.shabbatHolidayPause
        : fallback.shabbatHolidayPause,
    notifyInApp: typeof obj.notifyInApp === 'boolean' ? obj.notifyInApp : fallback.notifyInApp,
    notifyDesktop:
      typeof obj.notifyDesktop === 'boolean' ? obj.notifyDesktop : fallback.notifyDesktop,
    notifyWebhookPlaceholder:
      typeof obj.notifyWebhookPlaceholder === 'boolean'
        ? obj.notifyWebhookPlaceholder
        : fallback.notifyWebhookPlaceholder,
  };
}

function sanitizeCollectorSettings(
  raw: unknown,
  fallback: CollectorSettings
): CollectorSettings {
  if (!raw || typeof raw !== 'object') {
    return {...fallback, projectAllowlist: [...fallback.projectAllowlist]};
  }
  const obj = raw as Record<string, unknown>;
  const allowlist = Array.isArray(obj.projectAllowlist)
    ? Array.from(
        new Set(
          obj.projectAllowlist
            .filter((x): x is string => typeof x === 'string')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      )
    : [...fallback.projectAllowlist];

  const rawManual =
    obj.manualQuotaLimits && typeof obj.manualQuotaLimits === 'object'
      ? (obj.manualQuotaLimits as Record<string, unknown>)
      : {};
  const parseOptLimit = (v: unknown): number | null => {
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) return null;
    return Math.round(n);
  };

  return {
    collectorUrl:
      typeof obj.collectorUrl === 'string' && obj.collectorUrl.trim()
        ? obj.collectorUrl.trim()
        : fallback.collectorUrl,
    dataContractVersion: fallback.dataContractVersion,
    staleThresholdSec: clampInt(obj.staleThresholdSec, 15, 3600, fallback.staleThresholdSec),
    projectAllowlist: allowlist,
    historyRetentionDays: clampInt(
      obj.historyRetentionDays,
      1,
      365,
      fallback.historyRetentionDays
    ),
    manualQuotaLimits: {
      fiveHourTokens: parseOptLimit(rawManual.fiveHourTokens),
      weeklyTokens: parseOptLimit(rawManual.weeklyTokens),
    },
  };
}

function sanitizeMessagingSettings(
  raw: unknown,
  fallback: MessagingIntegrationsSettings
): MessagingIntegrationsSettings {
  if (!raw || typeof raw !== 'object') {
    return createDefaultMessagingSettings();
  }
  const obj = raw as Record<string, unknown>;
  const rawChannels =
    obj.channels && typeof obj.channels === 'object'
      ? (obj.channels as Record<string, unknown>)
      : {};

  const out = {} as Record<MessagingChannelId, MessagingChannelConfig>;
  for (const id of MESSAGING_CHANNEL_IDS) {
    const def = fallback.channels[id];
    const cand = rawChannels[id];
    if (!cand || typeof cand !== 'object') {
      out[id] = {...def, events: {...def.events}};
      continue;
    }
    const c = cand as Record<string, unknown>;
    const rawEvents =
      c.events && typeof c.events === 'object' ? (c.events as Record<string, unknown>) : {};
    // Never accept secret fields from persisted/imported payloads
    const rawTarget =
      typeof c.targetLabel === 'string' && c.targetLabel.trim()
        ? c.targetLabel.trim().slice(0, 80)
        : def.targetLabel;
    out[id] = {
      id,
      enabled: typeof c.enabled === 'boolean' ? c.enabled : def.enabled,
      targetLabel: rawTarget.startsWith('http') ? def.targetLabel : rawTarget,
      deliveryMode: c.deliveryMode === 'digest' ? 'digest' : 'instant',
      dedupeMinutes: clampInt(c.dedupeMinutes, 1, 240, def.dedupeMinutes),
      cooldownMinutes: clampInt(c.cooldownMinutes, 1, 1440, def.cooldownMinutes),
      events: {
        stuck: typeof rawEvents.stuck === 'boolean' ? rawEvents.stuck : def.events.stuck,
        parkedPermission:
          typeof rawEvents.parkedPermission === 'boolean'
            ? rawEvents.parkedPermission
            : def.events.parkedPermission,
        errorStop:
          typeof rawEvents.errorStop === 'boolean' ? rawEvents.errorStop : def.events.errorStop,
        mismatch:
          typeof rawEvents.mismatch === 'boolean' ? rawEvents.mismatch : def.events.mismatch,
        quota: typeof rawEvents.quota === 'boolean' ? rawEvents.quota : def.events.quota,
        done: typeof rawEvents.done === 'boolean' ? rawEvents.done : def.events.done,
      },
    };
  }
  return {channels: out};
}

/** Returns the explicitly persisted locale, or null when unset/invalid. */
export function readPersistedLocale(): Locale | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed.locale === 'en' ? 'en' : parsed.locale === 'he' ? 'he' : null;
  } catch {
    return null;
  }
}

export function loadPersistedSettings(): DeckSettings {
  const defaults = createDefaultSettings();
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return {
      locale: parsed.locale === 'en' ? 'en' : 'he',
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      glassQuality:
        parsed.glassQuality === 'high' || parsed.glassQuality === 'reduced'
          ? parsed.glassQuality
          : 'auto',
      colors: sanitizePaletteSettings(parsed.colors, defaults.colors),
      fonts: sanitizeFontSettings(parsed.fonts, defaults.fonts),
      alerts: sanitizeAlertsSettings(parsed.alerts, defaults.alerts),
      collector: sanitizeCollectorSettings(parsed.collector, defaults.collector),
      messaging: sanitizeMessagingSettings(parsed.messaging, defaults.messaging),
    };
  } catch {
    return defaults;
  }
}

export function savePersistedSettings(settings: DeckSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota restrictions in sandboxed environments
  }
}

export function buildFontStack(fonts: FontSettings): {uiStack: string; headingStack: string} {
  const uiStack = `'${fonts.hebrewFont}', '${fonts.latinFont}', 'Assistant', 'Inter', system-ui, -apple-system, sans-serif`;
  const headingStack =
    fonts.headingFont === 'match-ui'
      ? uiStack
      : `'${fonts.headingFont}', '${fonts.hebrewFont}', '${fonts.latinFont}', system-ui, sans-serif`;
  return {uiStack, headingStack};
}

export function applySettingsToDocument(settings: DeckSettings, resolvedGlassQuality: 'high' | 'reduced'): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.lang = settings.locale;
  root.dir = settings.locale === 'he' ? 'rtl' : 'ltr';
  root.classList.toggle('dark', settings.theme === 'dark');
  root.setAttribute('data-glass-quality', resolvedGlassQuality);
  root.setAttribute('data-tabular-nums', settings.fonts.tabularNumbers ? 'true' : 'false');

  const {uiStack, headingStack} = buildFontStack(settings.fonts);
  root.style.setProperty('--font-sans', uiStack);
  root.style.setProperty('--font-heading', headingStack);
  root.style.setProperty('--font-scale', String(settings.fonts.scale));

  const palette = settings.theme === 'dark' ? settings.colors.dark : settings.colors.light;
  const primaryAlpha = settings.theme === 'dark' ? 0.26 : 0.22;
  const secondaryAlpha = settings.theme === 'dark' ? 0.20 : 0.16;
  const tertiaryAlpha = settings.theme === 'dark' ? 0.16 : 0.14;

  root.style.setProperty('--accent-primary', palette.accentHex);
  root.style.setProperty('--accent-soft', hexToRgba(palette.accentHex, 0.14));
  root.style.setProperty('--focus-ring', palette.accentHex);
  root.style.setProperty('--aurora-indigo', hexToRgba(palette.auroraPrimaryHex, primaryAlpha));
  root.style.setProperty('--aurora-violet', hexToRgba(palette.auroraSecondaryHex, secondaryAlpha));
  root.style.setProperty('--aurora-cyan', hexToRgba(palette.auroraTertiaryHex, tertiaryAlpha));
  root.style.setProperty('--text-primary', palette.bodyTextHex);
}

export function exportPaletteJson(colors: ColorSettings): string {
  return JSON.stringify(
    {
      schema: 'agent-deck-palette-v1',
      ...colors,
    },
    null,
    2
  );
}

export function parseImportedPaletteJson(
  rawJson: string,
  fallback: ColorSettings
): {ok: true; colors: ColorSettings} | {ok: false; error: string} {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || (!parsed.light && !parsed.dark)) {
      return {ok: false, error: 'Missing light/dark palette definitions'};
    }
    return {ok: true, colors: sanitizePaletteSettings(parsed, fallback)};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'Invalid JSON'};
  }
}

export function exportFullSettingsJson(settings: DeckSettings): string {
  // Never includes collector tokens or any credentials
  return JSON.stringify(
    {
      schema: 'agent-deck-settings-v1',
      exportedAt: new Date().toISOString(),
      settings,
    },
    null,
    2
  );
}

export function parseImportedSettingsJson(
  rawJson: string,
  fallback: DeckSettings
): {ok: true; settings: DeckSettings} | {ok: false; error: string} {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    const candidate =
      parsed && typeof parsed === 'object' && parsed.settings && typeof parsed.settings === 'object'
        ? (parsed.settings as Record<string, unknown>)
        : parsed;

    if (!candidate || typeof candidate !== 'object' || (!candidate.colors && !candidate.fonts && !candidate.alerts)) {
      return {ok: false, error: 'Unrecognized settings JSON format'};
    }

    const defaults = createDefaultSettings();
    const merged: DeckSettings = {
      locale: candidate.locale === 'en' ? 'en' : candidate.locale === 'he' ? 'he' : fallback.locale,
      theme: candidate.theme === 'dark' ? 'dark' : candidate.theme === 'light' ? 'light' : fallback.theme,
      glassQuality:
        candidate.glassQuality === 'auto' ||
        candidate.glassQuality === 'high' ||
        candidate.glassQuality === 'reduced'
          ? candidate.glassQuality
          : fallback.glassQuality,
      colors: sanitizePaletteSettings(candidate.colors, defaults.colors),
      fonts: sanitizeFontSettings(candidate.fonts, defaults.fonts),
      alerts: sanitizeAlertsSettings(candidate.alerts, defaults.alerts),
      collector: sanitizeCollectorSettings(candidate.collector, defaults.collector),
      messaging: sanitizeMessagingSettings(candidate.messaging, defaults.messaging),
    };
    return {ok: true, settings: merged};
  } catch (err) {
    return {ok: false, error: err instanceof Error ? err.message : 'Invalid JSON'};
  }
}
