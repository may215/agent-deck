import type {Locale} from '../i18n/translations.ts';

/**
 * Lightweight persisted UI snapshot (current screen + locale mirror).
 * Kept separate from DeckSettings so navigation survives reloads and data
 * refreshes without touching full settings import/export/reset semantics.
 */
export const UI_STATE_STORAGE_KEY = 'agent_deck_ui_state_v1';

export const SCREEN_IDS = [
  'overview',
  'inbox',
  'queue',
  'sessions',
  'history',
  'tokens',
  'metrics',
  'reports',
  'control',
  'settings',
] as const;

export type PersistedScreenId = (typeof SCREEN_IDS)[number];

export const DEFAULT_SCREEN_ID: PersistedScreenId = 'overview';

export interface PersistedUiState {
  activeScreen: PersistedScreenId;
  locale: Locale | null;
}

export function isScreenId(value: unknown): value is PersistedScreenId {
  return typeof value === 'string' && (SCREEN_IDS as readonly string[]).includes(value);
}

export function normalizePersistedLocale(value: unknown): Locale | null {
  return value === 'en' || value === 'he' ? value : null;
}

export function createDefaultUiState(): PersistedUiState {
  return {activeScreen: DEFAULT_SCREEN_ID, locale: null};
}

export function loadPersistedUiState(): PersistedUiState {
  const fallback = createDefaultUiState();
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(UI_STATE_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      activeScreen: isScreenId(parsed.activeScreen) ? parsed.activeScreen : DEFAULT_SCREEN_ID,
      locale: normalizePersistedLocale(parsed.locale),
    };
  } catch {
    return fallback;
  }
}

export function savePersistedUiState(state: PersistedUiState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      UI_STATE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        activeScreen: isScreenId(state.activeScreen) ? state.activeScreen : DEFAULT_SCREEN_ID,
        locale: normalizePersistedLocale(state.locale),
      })
    );
  } catch {
    // Ignore storage quota/privacy restrictions
  }
}

/**
 * Resolves the initial UI state on boot: an explicitly persisted settings
 * locale wins, then the UI snapshot locale, then the supplied default.
 * Invalid screen ids always fall back to the home screen.
 */
export function resolveInitialUiState(
  explicitSettingsLocale: Locale | null,
  persistedUi: PersistedUiState,
  fallbackLocale: Locale = 'he'
): {activeScreen: PersistedScreenId; locale: Locale} {
  return {
    activeScreen: isScreenId(persistedUi.activeScreen)
      ? persistedUi.activeScreen
      : DEFAULT_SCREEN_ID,
    locale:
      normalizePersistedLocale(explicitSettingsLocale) ??
      normalizePersistedLocale(persistedUi.locale) ??
      normalizePersistedLocale(fallbackLocale) ??
      'he',
  };
}
