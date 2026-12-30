import {createDefaultSettings} from '../config/settingsStore.ts';
import {TRANSLATIONS, type TranslationDict} from '../i18n/translations.ts';

export interface TopBarControlLabels {
  statusCapsuleLabel: string;
  simulateLiveButtonLabel: string;
}

/**
 * Ensures the top bar status capsule (collector/snapshot mode) and the single
 * Simulate-live toggle button never display identical duplicate labels.
 */
export function resolveTopBarControlLabels(params: {
  isStale: boolean;
  simulateLive: boolean;
  t: Pick<TranslationDict, 'liveStopped' | 'liveActive' | 'simulateLive' | 'simulateLiveStop'>;
}): TopBarControlLabels {
  const {isStale, simulateLive, t} = params;
  return {
    statusCapsuleLabel: isStale ? t.liveStopped : t.liveActive,
    simulateLiveButtonLabel: simulateLive ? t.simulateLiveStop : t.simulateLive,
  };
}

/**
 * Resolves the reset-all confirmation toast using the restored default locale
 * rather than the pre-reset locale.
 */
export function getPostResetToastMessage(): string {
  const defaults = createDefaultSettings();
  return TRANSLATIONS[defaults.locale].settingsResetToast;
}
