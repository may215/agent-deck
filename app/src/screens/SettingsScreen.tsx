import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  AlertTriangle,
  Bell,
  Bug,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FolderPlus,
  Globe,
  Info,
  KeyRound,
  Lock,
  MessageSquare,
  Moon,
  Palette,
  RotateCcw,
  Send,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Trash2,
  Type,
  Upload,
  X,
} from 'lucide-react';
import {APP_STAGE, APP_VERSION, TOTAL_STAGES} from '../config/version.ts';
import type {GlassQuality, ThemeMode} from '../config/theme.ts';
import {
  MESSAGING_CHANNEL_IDS,
  PALETTE_PRESETS,
  buildFontStack,
  computeGlassSurfaceContrast,
  exportFullSettingsJson,
  exportPaletteJson,
  hexToRgba,
  parseImportedPaletteJson,
  readableTextOnColor,
  parseImportedSettingsJson,
  type DeckSettings,
  type HeadingFontChoice,
  type HebrewFontChoice,
  type LatinFontChoice,
  type MessagingChannelId,
  type MessagingEventKey,
  type PalettePresetId,
  type ThemePaletteColors,
} from '../config/settingsStore.ts';
import type {TranslationDict} from '../i18n/translations.ts';
import {
  clearErrorLogs,
  getErrorLogs,
  logError,
  subscribeErrorLogs,
  type ErrorLogEntry,
} from '../lib/errorLog.ts';
import {formatInteger, formatUsd} from '../lib/format.ts';
import {isLocalOrTailscaleEndpoint, redactSensitiveText} from '../lib/multiAdapterHosts.ts';
import {evaluateMessagingDispatch} from '../lib/messagingEngine.ts';
import type {AgentDeckSnapshot} from '../types/snapshot.ts';
import {GlassCard, StatusCapsule} from '../components/GlassPrimitives.tsx';
import {BrandIcon} from '../components/BrandIcon.tsx';
import {PWAInstallButton} from '../components/PWAInstallButton.tsx';

interface SettingsScreenProps {
  settings: DeckSettings;
  onUpdateSettings: (updater: (prev: DeckSettings) => DeckSettings) => void;
  onResetColors: () => void;
  onResetFonts: () => void;
  onResetAll: () => void;
  snapshot: AgentDeckSnapshot;
  onCopy: (text: string) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  t: TranslationDict;
}

const HEBREW_FONTS: HebrewFontChoice[] = ['Heebo', 'Assistant', 'Rubik'];
const LATIN_FONTS: LatinFontChoice[] = ['Inter', 'Plus Jakarta Sans', 'IBM Plex Sans'];
const HEADING_FONTS: HeadingFontChoice[] = [
  'match-ui',
  'Heebo',
  'Assistant',
  'Rubik',
  'Inter',
  'Plus Jakarta Sans',
  'IBM Plex Sans',
];

export function SettingsScreen({
  settings,
  onUpdateSettings,
  onResetColors,
  onResetFonts,
  onResetAll,
  snapshot,
  onCopy,
  onNotify,
  t,
}: SettingsScreenProps) {
  const [editingPaletteMode, setEditingPaletteMode] = useState<ThemeMode>(settings.theme);
  const [logs, setLogs] = useState<ErrorLogEntry[]>(() => getErrorLogs());
  const [logVersionFilter, setLogVersionFilter] = useState<string>('all');
  const [healthResult, setHealthResult] = useState<string | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  // Ephemeral masked collector token state: never written to localStorage or echoed back
  const [tokenDraft, setTokenDraft] = useState('');
  const [tokenAppliedMasked, setTokenAppliedMasked] = useState(false);
  const [collectorTestResult, setCollectorTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);
  const [newAllowlistProject, setNewAllowlistProject] = useState('');

  // Ephemeral session-only masked messaging secrets (never stored in localStorage or exported)
  const [channelSecretDrafts, setChannelSecretDrafts] = useState<
    Record<MessagingChannelId, string>
  >({
    slack: '',
    discord: '',
    telegram: '',
    email: '',
    webhook: '',
  });
  const [channelSecretMaskedMap, setChannelSecretMaskedMap] = useState<
    Record<MessagingChannelId, boolean>
  >({
    slack: false,
    discord: false,
    telegram: false,
    email: false,
    webhook: false,
  });

  const paletteFileInputRef = useRef<HTMLInputElement>(null);
  const settingsFileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setLogs(getErrorLogs());
    return subscribeErrorLogs(() => {
      setLogs(getErrorLogs());
    });
  }, []);

  const localeTag = settings.locale === 'he' ? 'he-IL' : 'en-US';

  const localizedSample = useMemo(() => {
    const dt = new Date(snapshot.health.capturedAt);
    const dateStr = Number.isNaN(dt.getTime())
      ? snapshot.health.capturedAt
      : new Intl.DateTimeFormat(localeTag, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        }).format(dt);
    return `${formatInteger(snapshot.totals.today.tokens, localeTag)} · ${formatUsd(
      snapshot.totals.today.costUsd
    )} · ${dateStr}`;
  }, [localeTag, snapshot.health.capturedAt, snapshot.totals.today.costUsd, snapshot.totals.today.tokens]);

  const activeEditPalette =
    editingPaletteMode === 'dark' ? settings.colors.dark : settings.colors.light;
  const contrastRatio = useMemo(
    () => computeGlassSurfaceContrast(activeEditPalette.bodyTextHex, editingPaletteMode),
    [activeEditPalette.bodyTextHex, editingPaletteMode]
  );
  const contrastPasses = contrastRatio >= 4.5;

  const {uiStack, headingStack} = useMemo(() => buildFontStack(settings.fonts), [settings.fonts]);

  const availableLogVersions = useMemo(
    () => Array.from(new Set([APP_VERSION, ...logs.map((l) => l.version)])),
    [logs]
  );

  const visibleLogs = useMemo(
    () =>
      logVersionFilter === 'all'
        ? logs
        : logs.filter((entry) => entry.version === logVersionFilter),
    [logs, logVersionFilter]
  );

  const sampleAgeSeconds = useMemo(() => {
    const capturedMs = Date.parse(snapshot.health.capturedAt);
    if (Number.isNaN(capturedMs)) return null;
    if (snapshot.health.stale) return settings.collector.staleThresholdSec + 45;
    return 12;
  }, [settings.collector.staleThresholdSec, snapshot.health.capturedAt, snapshot.health.stale]);

  const triggerDownload = (filename: string, content: string) => {
    try {
      const blob = new Blob([content], {type: 'application/json;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      return true;
    } catch {
      return false;
    }
  };

  const handleSelectPreset = (presetId: Exclude<PalettePresetId, 'custom'>) => {
    const preset = PALETTE_PRESETS[presetId];
    onUpdateSettings((prev) => ({
      ...prev,
      colors: {
        presetId,
        light: {...preset.light},
        dark: {...preset.dark},
      },
    }));
  };

  const handleEditPaletteColor = (field: keyof ThemePaletteColors, hex: string) => {
    onUpdateSettings((prev) => ({
      ...prev,
      colors: {
        ...prev.colors,
        presetId: 'custom',
        [editingPaletteMode]: {
          ...prev.colors[editingPaletteMode],
          [field]: hex.toUpperCase(),
        },
      },
    }));
  };

  const handleImportPaletteFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const result = parseImportedPaletteJson(raw, settings.colors);
      if (!result.ok) {
        onNotify('error', `${t.paletteImportErrorToast} (${result.error})`);
        return;
      }
      onUpdateSettings((prev) => ({...prev, colors: result.colors}));
      onNotify('success', t.paletteImportedToast);
    } catch {
      onNotify('error', t.paletteImportErrorToast);
    }
  };

  const handleImportSettingsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const raw = await file.text();
      const result = parseImportedSettingsJson(raw, settings);
      if (!result.ok) {
        onNotify('error', `${t.settingsImportErrorToast} (${result.error})`);
        return;
      }
      onUpdateSettings(() => result.settings);
      onNotify('success', t.settingsImportedToast);
    } catch {
      onNotify('error', t.settingsImportErrorToast);
    }
  };

  const handleTestCollectorConnection = () => {
    const urlStr = settings.collector.collectorUrl.trim();
    try {
      const parsed = new URL(urlStr);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Protocol');
      }
      setCollectorTestResult({ok: true, message: t.collectorTestResultOk});
    } catch {
      setCollectorTestResult({ok: false, message: t.collectorTestResultInvalid});
    }
  };

  const handleApplyMaskedToken = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tokenDraft.trim()) return;
    setTokenAppliedMasked(true);
    setTokenDraft('');
    onNotify('success', t.collectorTokenAppliedToast);
  };

  const handleAddAllowlistProject = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newAllowlistProject.trim();
    if (!cleaned) return;
    onUpdateSettings((prev) => {
      if (prev.collector.projectAllowlist.includes(cleaned)) return prev;
      return {
        ...prev,
        collector: {
          ...prev.collector,
          projectAllowlist: [...prev.collector.projectAllowlist, cleaned],
        },
      };
    });
    setNewAllowlistProject('');
  };

  const handleRemoveAllowlistProject = (slug: string) => {
    onUpdateSettings((prev) => ({
      ...prev,
      collector: {
        ...prev.collector,
        projectAllowlist: prev.collector.projectAllowlist.filter((p) => p !== slug),
      },
    }));
  };

  const handleCheckHealth = async () => {
    setCheckingHealth(true);
    try {
      const res = await fetch('/health');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      setHealthResult(`${t.healthStatusOk} · v${json.version} (S${json.stage})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setHealthResult(`${t.healthStatusFail} (${msg})`);
      logError('health-check', msg);
    } finally {
      setCheckingHealth(false);
    }
  };

  const ossPlaceholders = [
    {label: t.ossRepoLabel, ref: 'https://github.com/PLACEHOLDER/agent-deck-for-opencode'},
    {label: 'docs/ROADMAP.md', ref: 'docs/ROADMAP.md'},
    {label: 'docs/ADAPTERS.md', ref: 'docs/ADAPTERS.md'},
    {label: t.ossLicenseLabel, ref: 'LICENSE (MIT)'},
    {label: t.ossContributingLabel, ref: 'CONTRIBUTING.md'},
    {label: t.ossSecurityLabel, ref: 'SECURITY.md'},
    {label: t.ossChangelogLabel, ref: 'CHANGELOG.md'},
  ];

  return (
    <div className="grid grid-cols-4 lg:grid-cols-12 gap-4 lg:gap-6">
      {/* Row 0: Local Storage Persistence Banner */}
      <GlassCard className="col-span-4 lg:col-span-12 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 text-xs leading-4 text-slate-700 dark:text-slate-200">
          <Lock className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <span>{t.settingsSavedLocalNote}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <StatusCapsule tone="neutral" label={`v${APP_VERSION} · S${APP_STAGE}/${TOTAL_STAGES}`} stale={snapshot.health.stale} />
          <PWAInstallButton t={t} />
        </div>
      </GlassCard>

      {/* Row 1 Left (6 cols): Language, Theme & Glass Quality */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Globe className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.settingsAppearance}</span>
          </h2>
        </div>

        <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
          {t.settingsLanguageDesc}
        </p>

        <div className="flex items-center justify-between gap-4">
          <span className="text-sm leading-5 font-medium text-slate-800 dark:text-slate-100">
            {t.settingsLanguage}
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings((prev) => ({
                ...prev,
                locale: prev.locale === 'he' ? 'en' : 'he',
              }))
            }
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium bg-indigo-500/12 text-slate-900 dark:text-white hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{settings.locale === 'he' ? 'עברית (RTL)' : 'English (LTR)'}</span>
          </button>
        </div>

        <div className="rounded-xl p-3 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-wrap items-center justify-between gap-2 text-xs leading-4">
          <span className="text-slate-600 dark:text-slate-300">{t.settingsDateNumberPreviewLabel}</span>
          <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
            {localizedSample}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4 pt-2 border-t border-[var(--surface-divider)]">
          <span className="text-sm leading-5 font-medium text-slate-800 dark:text-slate-100">
            {settings.theme === 'light' ? t.switchThemeLight : t.switchThemeDark}
          </span>
          <button
            type="button"
            onClick={() =>
              onUpdateSettings((prev) => ({
                ...prev,
                theme: prev.theme === 'light' ? 'dark' : 'light',
              }))
            }
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium bg-indigo-500/12 text-slate-900 dark:text-white hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            {settings.theme === 'light' ? (
              <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{settings.theme === 'light' ? t.switchThemeLight : t.switchThemeDark}</span>
          </button>
        </div>

        <div className="flex flex-col gap-2 pt-2 border-t border-[var(--surface-divider)]">
          <label
            htmlFor="glass-quality-select"
            className="text-sm leading-5 font-medium text-slate-800 dark:text-slate-100"
          >
            {t.settingsGlassQuality}
          </label>
          <select
            id="glass-quality-select"
            value={settings.glassQuality}
            onChange={(e) =>
              onUpdateSettings((prev) => ({
                ...prev,
                glassQuality: e.target.value as GlassQuality,
              }))
            }
            className="min-h-[44px] rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="auto">{t.glassAuto}</option>
            <option value="high">{t.glassHigh}</option>
            <option value="reduced">{t.glassReduced}</option>
          </select>
        </div>
      </GlassCard>

      {/* Row 1 Right (6 cols): Font & Typography Management */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Type className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.settingsFontsTitle}</span>
          </h2>
          <button
            type="button"
            onClick={onResetFonts}
            className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.resetFontsBtn}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="font-hebrew-select"
              className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200"
            >
              {t.fontHebrewLabel}
            </label>
            <select
              id="font-hebrew-select"
              value={settings.fonts.hebrewFont}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  fonts: {...prev.fonts, hebrewFont: e.target.value as HebrewFontChoice},
                }))
              }
              className="min-h-[44px] rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              {HEBREW_FONTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="font-latin-select"
              className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200"
            >
              {t.fontLatinLabel}
            </label>
            <select
              id="font-latin-select"
              value={settings.fonts.latinFont}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  fonts: {...prev.fonts, latinFont: e.target.value as LatinFontChoice},
                }))
              }
              className="min-h-[44px] rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              {LATIN_FONTS.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="font-heading-select"
              className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200"
            >
              {t.fontHeadingLabel}
            </label>
            <select
              id="font-heading-select"
              value={settings.fonts.headingFont}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  fonts: {...prev.fonts, headingFont: e.target.value as HeadingFontChoice},
                }))
              }
              className="min-h-[44px] rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              {HEADING_FONTS.map((f) => (
                <option key={f} value={f}>
                  {f === 'match-ui' ? t.fontMatchUi : f}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs leading-4">
            <label htmlFor="font-scale-range" className="font-medium text-slate-700 dark:text-slate-200">
              {t.fontScaleLabel}
            </label>
            <span className="font-mono tabular-nums font-bold text-indigo-700 dark:text-indigo-300">
              {Math.round(settings.fonts.scale * 100)}%
            </span>
          </div>
          <input
            id="font-scale-range"
            type="range"
            min="0.9"
            max="1.15"
            step="0.05"
            value={settings.fonts.scale}
            onChange={(e) =>
              onUpdateSettings((prev) => ({
                ...prev,
                fonts: {...prev.fonts, scale: Number(e.target.value)},
              }))
            }
            className="w-full accent-indigo-600 min-h-[36px]"
          />
        </div>

        <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 border border-[var(--surface-divider)] cursor-pointer">
          <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
            {t.fontTabularToggle}
          </span>
          <input
            type="checkbox"
            checked={settings.fonts.tabularNumbers}
            onChange={(e) =>
              onUpdateSettings((prev) => ({
                ...prev,
                fonts: {...prev.fonts, tabularNumbers: e.target.checked},
              }))
            }
            className="h-5 w-5 accent-indigo-600 rounded"
          />
        </label>

        {/* Live Bilingual Font Preview */}
        <div
          className="rounded-xl p-4 border border-[var(--glass-rim-subtle)] bg-indigo-500/5 flex flex-col gap-1.5"
          style={{fontFamily: uiStack}}
        >
          <span
            className="text-xs leading-4 font-bold text-indigo-700 dark:text-indigo-300"
            style={{fontFamily: headingStack}}
          >
            {t.fontPreviewTitle}
          </span>
          <p
            className={`text-sm leading-6 text-slate-900 dark:text-white ${
              settings.fonts.tabularNumbers ? 'tabular-nums' : ''
            }`}
          >
            {t.fontPreviewSentence}
          </p>
        </div>
      </GlassCard>

      {/* Row 2 (12 cols): Color Management + Contrast Checker + Live Liquid Glass Preview */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Palette className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.settingsColorsTitle}</span>
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const ok = triggerDownload('agent-deck-palette.json', exportPaletteJson(settings.colors));
                onNotify(ok ? 'success' : 'error', ok ? t.paletteExportedToast : t.paletteImportErrorToast);
              }}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-indigo-500/10 text-slate-800 dark:text-slate-100 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.exportPaletteBtn}</span>
            </button>

            <button
              type="button"
              onClick={() => paletteFileInputRef.current?.click()}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-indigo-500/10 text-slate-800 dark:text-slate-100 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.importPaletteBtn}</span>
            </button>
            <input
              ref={paletteFileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={(e) => void handleImportPaletteFile(e)}
              className="hidden"
              aria-hidden="true"
            />

            <button
              type="button"
              onClick={onResetColors}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.resetColorsBtn}</span>
            </button>
          </div>
        </div>

        {/* Palette Presets (4 built-in + custom status) */}
        <div className="flex flex-col gap-2">
          <span className="text-xs leading-4 font-medium text-slate-600 dark:text-slate-300">
            {t.settingsPalettePresetLabel}:{' '}
            <strong className="text-slate-900 dark:text-white">
              {settings.colors.presetId === 'custom'
                ? t.presetCustom
                : settings.colors.presetId === 'ocean'
                  ? t.presetOcean
                  : settings.colors.presetId === 'emerald'
                    ? t.presetEmerald
                    : settings.colors.presetId === 'amethyst'
                      ? t.presetAmethyst
                      : t.presetIndigo}
            </strong>
          </span>

          <div className="flex flex-wrap gap-2">
            {(
              [
                {id: 'indigo', label: t.presetIndigo, swatch: PALETTE_PRESETS.indigo.light.accentHex},
                {id: 'ocean', label: t.presetOcean, swatch: PALETTE_PRESETS.ocean.light.accentHex},
                {id: 'emerald', label: t.presetEmerald, swatch: PALETTE_PRESETS.emerald.light.accentHex},
                {id: 'amethyst', label: t.presetAmethyst, swatch: PALETTE_PRESETS.amethyst.light.accentHex},
              ] as const
            ).map((preset) => {
              const active = settings.colors.presetId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleSelectPreset(preset.id)}
                  aria-pressed={active}
                  className={[
                    'min-h-[44px] px-3.5 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium border transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                    active
                      ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                      : 'bg-white/60 dark:bg-slate-900/45 border-[var(--glass-rim-subtle)] text-slate-800 dark:text-slate-100 hover:bg-indigo-500/10',
                  ].join(' ')}
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-white/80 shrink-0"
                    style={{backgroundColor: preset.swatch}}
                    aria-hidden="true"
                  />
                  <span>{preset.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Light / Dark separate palette pickers */}
          <div className="lg:col-span-7 flex flex-col gap-4">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setEditingPaletteMode('light')}
                aria-pressed={editingPaletteMode === 'light'}
                className={[
                  'min-h-[44px] px-3.5 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium border transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                  editingPaletteMode === 'light'
                    ? 'bg-indigo-600/15 text-indigo-950 dark:text-indigo-100 border-indigo-500/45'
                    : 'border-[var(--surface-divider)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                ].join(' ')}
              >
                <Sun className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t.settingsEditingLightPalette}</span>
              </button>

              <button
                type="button"
                onClick={() => setEditingPaletteMode('dark')}
                aria-pressed={editingPaletteMode === 'dark'}
                className={[
                  'min-h-[44px] px-3.5 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium border transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                  editingPaletteMode === 'dark'
                    ? 'bg-indigo-600/20 text-indigo-950 dark:text-indigo-100 border-indigo-500/45'
                    : 'border-[var(--surface-divider)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                ].join(' ')}
              >
                <Moon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{t.settingsEditingDarkPalette}</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {(
                [
                  {key: 'accentHex', label: t.colorAccentLabel},
                  {key: 'auroraPrimaryHex', label: t.colorAurora1Label},
                  {key: 'auroraSecondaryHex', label: t.colorAurora2Label},
                  {key: 'auroraTertiaryHex', label: t.colorAurora3Label},
                  {key: 'bodyTextHex', label: t.colorBodyTextLabel},
                ] as const
              ).map(({key, label}) => (
                <label
                  key={key}
                  className="rounded-xl p-2.5 border border-[var(--surface-divider)] flex flex-col gap-2 cursor-pointer"
                >
                  <span className="text-[11px] leading-4 font-medium text-slate-700 dark:text-slate-200">
                    {label}
                  </span>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={activeEditPalette[key]}
                      onChange={(e) => handleEditPaletteColor(key, e.target.value)}
                      aria-label={`${editingPaletteMode} ${label}`}
                      className="h-8 w-10 rounded cursor-pointer border-0 bg-transparent p-0"
                    />
                    <span className="font-mono text-[11px] tabular-nums text-slate-700 dark:text-slate-200">
                      {activeEditPalette[key]}
                    </span>
                  </div>
                </label>
              ))}
            </div>

            {/* WCAG 4.5:1 Contrast Checker */}
            <div
              className={[
                'rounded-xl p-3.5 border flex flex-wrap items-center justify-between gap-2 text-xs leading-4',
                contrastPasses
                  ? 'border-emerald-600/30 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100'
                  : 'border-red-500/50 bg-red-500/15 text-red-950 dark:text-red-100',
              ].join(' ')}
              role="status"
            >
              <div className="flex items-center gap-2">
                {contrastPasses ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-red-700 dark:text-red-300 shrink-0" aria-hidden="true" />
                )}
                <span>
                  {t.contrastRatioLabel}:{' '}
                  <strong className="font-mono tabular-nums">{contrastRatio.toFixed(2)}:1</strong>
                </span>
              </div>
              <span className="font-bold">
                {contrastPasses ? t.contrastPassBadge : t.contrastWarningBadge}
              </span>
              {!contrastPasses && (
                <p className="w-full text-xs leading-4 mt-1">{t.contrastLowWarningText}</p>
              )}
            </div>
          </div>

          {/* Live Liquid Glass Preview Card */}
          <div
            className="lg:col-span-5 relative overflow-hidden rounded-2xl p-5 border border-[var(--glass-rim)]"
            style={{
              background:
                editingPaletteMode === 'dark'
                  ? 'linear-gradient(155deg, #070919 0%, #0d1230 50%, #141942 100%)'
                  : 'linear-gradient(155deg, #e7ecff 0%, #f5f7ff 50%, #ffffff 100%)',
            }}
          >
            <div
              className="pointer-events-none absolute -top-8 -start-8 h-32 w-32 rounded-full blur-2xl"
              style={{background: hexToRgba(activeEditPalette.auroraPrimaryHex, 0.55)}}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute -bottom-8 -end-6 h-32 w-32 rounded-full blur-2xl"
              style={{background: hexToRgba(activeEditPalette.auroraTertiaryHex, 0.45)}}
              aria-hidden="true"
            />

            <div
              className="relative rounded-xl p-4 backdrop-blur-md border flex flex-col gap-3"
              style={{
                background:
                  editingPaletteMode === 'dark'
                    ? 'rgba(20, 25, 58, 0.74)'
                    : 'rgba(255, 255, 255, 0.80)',
                borderColor: hexToRgba(activeEditPalette.accentHex, 0.35),
                color: activeEditPalette.bodyTextHex,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm leading-5 font-bold">{t.glassPreviewTitle}</span>
                <span
                  className="px-2.5 py-1 rounded-full text-[11px] font-bold shrink-0"
                  style={{
                    backgroundColor: activeEditPalette.accentHex,
                    color: readableTextOnColor(activeEditPalette.accentHex),
                  }}
                >
                  {editingPaletteMode === 'dark' ? t.paletteModeDarkTag : t.paletteModeLightTag}
                </span>
              </div>
              <p className="text-xs leading-5 opacity-90">{t.glassPreviewBody}</p>
              <div className="h-2 w-full rounded-full overflow-hidden bg-black/10 dark:bg-white/10">
                <div
                  className="h-full rounded-full w-3/4"
                  style={{
                    background: `linear-gradient(90deg, ${activeEditPalette.accentHex}, ${activeEditPalette.auroraTertiaryHex})`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Row 3 Left (6 cols): Alerts & Thresholds */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-4">
        <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <SlidersHorizontal className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <span>{t.thresholdsTitle}</span>
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
              {t.silentCardMinutesLabel}
            </span>
            <input
              type="number"
              min={5}
              max={240}
              value={settings.alerts.silentCardMinutes}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {
                    ...prev.alerts,
                    silentCardMinutes: Math.max(5, Math.min(240, Number(e.target.value) || 5)),
                  },
                }))
              }
              className="min-h-[44px] rounded-lg px-3 font-mono text-sm tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
              {t.budgetWarningPctLabel}
            </span>
            <input
              type="number"
              min={50}
              max={100}
              value={settings.alerts.budgetWarningPct}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {
                    ...prev.alerts,
                    budgetWarningPct: Math.max(50, Math.min(100, Number(e.target.value) || 85)),
                  },
                }))
              }
              className="min-h-[44px] rounded-lg px-3 font-mono text-sm tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
              {t.contextWarningPctLabel}
            </span>
            <input
              type="number"
              min={50}
              max={99}
              value={settings.alerts.contextWarningPct}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {
                    ...prev.alerts,
                    contextWarningPct: Math.max(50, Math.min(99, Number(e.target.value) || 80)),
                  },
                }))
              }
              className="min-h-[44px] rounded-lg px-3 font-mono text-sm tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </label>
        </div>

        <div className="flex flex-col gap-2">
          <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 border border-[var(--surface-divider)] cursor-pointer">
            <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
              {t.queueEmptyAlertLabel}
            </span>
            <input
              type="checkbox"
              checked={settings.alerts.queueEmptyAlert}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {...prev.alerts, queueEmptyAlert: e.target.checked},
                }))
              }
              className="h-5 w-5 accent-indigo-600 rounded"
            />
          </label>

          <div className="rounded-xl p-3 border border-[var(--surface-divider)] flex flex-col gap-3">
            <label className="min-h-[36px] flex items-center justify-between gap-3 cursor-pointer">
              <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
                {t.quietHoursToggleLabel}
              </span>
              <input
                type="checkbox"
                checked={settings.alerts.quietHoursEnabled}
                onChange={(e) =>
                  onUpdateSettings((prev) => ({
                    ...prev,
                    alerts: {...prev.alerts, quietHoursEnabled: e.target.checked},
                  }))
                }
                className="h-5 w-5 accent-indigo-600 rounded"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                  {t.quietHoursStartLabel}
                </span>
                <input
                  type="time"
                  disabled={!settings.alerts.quietHoursEnabled}
                  value={settings.alerts.quietHoursStart}
                  onChange={(e) =>
                    onUpdateSettings((prev) => ({
                      ...prev,
                      alerts: {...prev.alerts, quietHoursStart: e.target.value},
                    }))
                  }
                  className="min-h-[44px] rounded-lg px-3 font-mono text-sm bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white disabled:opacity-50"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                  {t.quietHoursEndLabel}
                </span>
                <input
                  type="time"
                  disabled={!settings.alerts.quietHoursEnabled}
                  value={settings.alerts.quietHoursEnd}
                  onChange={(e) =>
                    onUpdateSettings((prev) => ({
                      ...prev,
                      alerts: {...prev.alerts, quietHoursEnd: e.target.value},
                    }))
                  }
                  className="min-h-[44px] rounded-lg px-3 font-mono text-sm bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white disabled:opacity-50"
                />
              </label>
            </div>
          </div>

          <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 border border-[var(--surface-divider)] cursor-pointer">
            <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
              {t.shabbatPauseToggleLabel}
            </span>
            <input
              type="checkbox"
              checked={settings.alerts.shabbatHolidayPause}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {...prev.alerts, shabbatHolidayPause: e.target.checked},
                }))
              }
              className="h-5 w-5 accent-indigo-600 rounded"
            />
          </label>
        </div>

        {/* Notification Channels */}
        <div className="pt-2 border-t border-[var(--surface-divider)] flex flex-col gap-2">
          <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.notificationsTitle}</span>
          </h3>

          <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 border border-[var(--surface-divider)] cursor-pointer">
            <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
              {t.notifyInAppLabel}
            </span>
            <input
              type="checkbox"
              checked={settings.alerts.notifyInApp}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {...prev.alerts, notifyInApp: e.target.checked},
                }))
              }
              className="h-5 w-5 accent-indigo-600 rounded"
            />
          </label>

          <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 border border-[var(--surface-divider)] cursor-pointer">
            <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
              {t.notifyDesktopLabel}
            </span>
            <input
              type="checkbox"
              checked={settings.alerts.notifyDesktop}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  alerts: {...prev.alerts, notifyDesktop: e.target.checked},
                }))
              }
              className="h-5 w-5 accent-indigo-600 rounded"
            />
          </label>

          <div className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 border border-dashed border-[var(--surface-divider)] opacity-75">
            <div className="flex flex-col">
              <span className="text-sm leading-5 text-slate-800 dark:text-slate-100">
                {t.notifyWebhookLabel}
              </span>
              <span className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                {t.v2WebhookNote}
              </span>
            </div>
            <input
              type="checkbox"
              disabled
              checked={false}
              aria-label={t.notifyWebhookLabel}
              className="h-5 w-5 rounded"
            />
          </div>
        </div>
      </GlassCard>

      {/* Row 3 Right (6 cols): Collector Readiness Panel */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Server className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.collectorTitle}</span>
          </h2>
          <StatusCapsule
            tone={snapshot.health.hostReachable ? 'verified' : 'unverified'}
            label={
              snapshot.health.hostReachable
                ? snapshot.health.stale
                  ? t.liveStopped
                  : t.liveActive
                : t.collectorStatusDemoLabel
            }
            stale={snapshot.health.stale}
          />
        </div>

        <p className="text-xs leading-4 text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{t.collectorReadOnlyNote}</span>
        </p>

        {/* Collector URL + Test Connection */}
        <div className="flex flex-col gap-2">
          <label
            htmlFor="collector-url-input"
            className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200"
          >
            {t.collectorUrlLabel}
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="collector-url-input"
              type="url"
              dir="ltr"
              value={settings.collector.collectorUrl}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  collector: {...prev.collector, collectorUrl: e.target.value},
                }))
              }
              className="min-h-[44px] flex-1 rounded-lg px-3 font-mono text-xs leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
            <button
              type="button"
              onClick={handleTestCollectorConnection}
              className="min-h-[44px] px-4 rounded-lg text-xs leading-4 font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition shrink-0"
            >
              {t.collectorTestBtn}
            </button>
          </div>
          {(() => {
            const localOrTs = isLocalOrTailscaleEndpoint(settings.collector.collectorUrl);
            return (
              <div
                className={[
                  'rounded-lg px-3 py-2 text-xs leading-4 border flex flex-wrap items-center justify-between gap-2',
                  localOrTs
                    ? 'border-emerald-600/25 bg-emerald-500/10 text-emerald-950 dark:text-emerald-100'
                    : 'border-amber-500/45 bg-amber-500/10 text-amber-950 dark:text-amber-100',
                ].join(' ')}
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {localOrTs ? t.securityPostureLocalOnly : `${t.securityPostureLabel}: remote/public endpoint`}
                  </span>
                </span>
                <span className="font-mono text-[11px] opacity-85 truncate">
                  {redactSensitiveText(settings.collector.collectorUrl || '—')}
                </span>
              </div>
            );
          })()}

          {collectorTestResult && (
            <div
              role="status"
              className={[
                'rounded-lg p-3 text-xs leading-4 border',
                collectorTestResult.ok
                  ? 'border-amber-500/45 bg-amber-500/10 text-amber-950 dark:text-amber-100'
                  : 'border-red-500/45 bg-red-500/10 text-red-950 dark:text-red-100',
              ].join(' ')}
            >
              {collectorTestResult.message}
            </div>
          )}
        </div>

        {/* Masked Token Field (never displayed back, never stored in localStorage) */}
        <form onSubmit={handleApplyMaskedToken} className="flex flex-col gap-2">
          <label
            htmlFor="collector-token-input"
            className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <KeyRound className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.collectorTokenLabel}</span>
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              id="collector-token-input"
              type="password"
              dir="ltr"
              autoComplete="off"
              value={tokenDraft}
              onChange={(e) => setTokenDraft(e.target.value)}
              placeholder={
                tokenAppliedMasked ? t.collectorTokenConfiguredHint : t.collectorTokenPlaceholder
              }
              className="min-h-[44px] flex-1 rounded-lg px-3 font-mono text-xs leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
            <button
              type="submit"
              disabled={!tokenDraft.trim()}
              className="min-h-[44px] px-4 rounded-lg text-xs leading-4 font-medium bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-45 transition shrink-0"
            >
              {t.collectorTokenApplyBtn}
            </button>
          </div>
          <span className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
            {t.collectorTokenNeverShownNote}
          </span>
        </form>

        {/* Data Contract, Sample Age & Stale Threshold */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--surface-divider)]">
          <div>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.collectorContractLabel}
            </span>
            <p className="font-mono text-xs leading-5 font-bold text-slate-900 dark:text-white mt-0.5">
              {settings.collector.dataContractVersion}
            </p>
          </div>
          <div>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.collectorSampleAgeLabel}
            </span>
            <p className="font-mono text-xs leading-5 font-bold tabular-nums text-slate-900 dark:text-white mt-0.5">
              {sampleAgeSeconds !== null ? `${sampleAgeSeconds}${t.secondsUnit}` : '—'}
            </p>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.collectorStaleThresholdLabel}
            </span>
            <input
              type="number"
              min={15}
              max={3600}
              value={settings.collector.staleThresholdSec}
              onChange={(e) =>
                onUpdateSettings((prev) => ({
                  ...prev,
                  collector: {
                    ...prev.collector,
                    staleThresholdSec: Math.max(15, Math.min(3600, Number(e.target.value) || 120)),
                  },
                }))
              }
              className="min-h-[44px] rounded-lg px-3 font-mono text-xs tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
            />
          </label>
        </div>

        {/* Delta 1: Manual Quota Limit Overrides (fallback when provider API unavailable) */}
        <div className="flex flex-col gap-2 pt-2 border-t border-[var(--surface-divider)]">
          <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
            {t.quotaManualLimitsTitle}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-600 dark:text-slate-300">
                {t.quotaManualFiveHourLabel}
              </span>
              <input
                type="number"
                min={0}
                step={100000}
                placeholder="Auto (collector)"
                value={settings.collector.manualQuotaLimits.fiveHourTokens ?? ''}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onUpdateSettings((prev) => ({
                    ...prev,
                    collector: {
                      ...prev.collector,
                      manualQuotaLimits: {
                        ...prev.collector.manualQuotaLimits,
                        fiveHourTokens: Number.isFinite(val) && val > 0 ? Math.round(val) : null,
                      },
                    },
                  }));
                }}
                className="min-h-[44px] rounded-lg px-3 font-mono text-xs tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-xs text-slate-600 dark:text-slate-300">
                {t.quotaManualWeeklyLabel}
              </span>
              <input
                type="number"
                min={0}
                step={500000}
                placeholder="Auto (collector)"
                value={settings.collector.manualQuotaLimits.weeklyTokens ?? ''}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  onUpdateSettings((prev) => ({
                    ...prev,
                    collector: {
                      ...prev.collector,
                      manualQuotaLimits: {
                        ...prev.collector.manualQuotaLimits,
                        weeklyTokens: Number.isFinite(val) && val > 0 ? Math.round(val) : null,
                      },
                    },
                  }));
                }}
                className="min-h-[44px] rounded-lg px-3 font-mono text-xs tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
              />
            </label>
          </div>
        </div>

        {/* Projects Allowlist Editor */}
        <div className="flex flex-col gap-2 pt-2 border-t border-[var(--surface-divider)]">
          <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200">
            {t.collectorAllowlistLabel}
          </span>
          <form onSubmit={handleAddAllowlistProject} className="flex gap-2">
            <input
              type="text"
              dir="ltr"
              value={newAllowlistProject}
              onChange={(e) => setNewAllowlistProject(e.target.value)}
              placeholder={t.collectorAllowlistPlaceholder}
              aria-label={t.collectorAllowlistPlaceholder}
              className="min-h-[44px] flex-1 rounded-lg px-3 font-mono text-xs bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={!newAllowlistProject.trim()}
              className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-45 transition"
            >
              <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.collectorAllowlistAddBtn}</span>
            </button>
          </form>

          {settings.collector.projectAllowlist.length === 0 ? (
            <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.collectorAllowlistEmpty}
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {settings.collector.projectAllowlist.map((proj) => (
                <span
                  key={proj}
                  className="inline-flex items-center gap-1.5 rounded-full ps-3 pe-1.5 py-1 text-xs font-mono bg-indigo-500/12 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
                >
                  <span>{proj}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveAllowlistProject(proj)}
                    aria-label={`${t.dismiss} ${proj}`}
                    className="h-7 w-7 inline-flex items-center justify-center rounded-full hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Setup Instructions Summary + Copy */}
        <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs leading-4 font-bold text-slate-900 dark:text-white">
              {t.collectorSetupTitle}
            </span>
            <button
              type="button"
              onClick={() => onCopy(t.collectorSetupSummary)}
              className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/15 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.copySetupSummary}</span>
            </button>
          </div>
          <p className="text-xs leading-5 text-slate-700 dark:text-slate-200">
            {t.collectorSetupSummary}
          </p>
        </div>
      </GlassCard>

      {/* Row 4 Left (6 cols): App Section — Version, Health & Error Logs by Version */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.settingsVersionHealth}</span>
          </h2>
        </div>

        <dl className="grid grid-cols-2 gap-4 text-sm leading-5">
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.appVersion}</dt>
            <dd className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-1">
              v{APP_VERSION} ({t.stageLabel} {APP_STAGE}/{TOTAL_STAGES})
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.healthOpenCodeVersion}
            </dt>
            <dd className="font-mono font-bold tabular-nums text-slate-900 dark:text-white mt-1">
              {snapshot.health.opencodeVersion ?? '—'}
            </dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--surface-divider)]">
          <div className="text-xs leading-4 font-mono text-slate-700 dark:text-slate-200">
            {t.healthEndpoint}: {healthResult ?? '/health'}
          </div>
          <button
            type="button"
            onClick={() => void handleCheckHealth()}
            disabled={checkingHealth}
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50 transition"
          >
            <Activity className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.checkHealth}</span>
          </button>
        </div>

        {/* Error Logs by Version */}
        <div className="pt-3 border-t border-[var(--surface-divider)] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Bug className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.errorLogsTitle}</span>
            </h3>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={logVersionFilter}
                onChange={(e) => setLogVersionFilter(e.target.value)}
                aria-label={t.errorLogsTitle}
                className="min-h-[44px] rounded-lg px-2.5 text-xs font-mono bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
              >
                <option value="all">{t.errorLogsAllVersionsOption}</option>
                {availableLogVersions.map((ver) => (
                  <option key={ver} value={ver}>
                    v{ver}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => logError('diagnostics', 'Sample read-only diagnostic check')}
                className="min-h-[44px] px-3 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                {t.simulateErrorLog}
              </button>

              <button
                type="button"
                onClick={clearErrorLogs}
                aria-label={t.clearLogs}
                title={t.clearLogs}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {visibleLogs.length === 0 ? (
            <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.errorLogsEmpty}
            </p>
          ) : (
            <ul className="flex flex-col gap-2 max-h-52 overflow-y-auto">
              {visibleLogs.map((entry) => (
                <li
                  key={entry.id}
                  className="rounded-lg p-2.5 border border-[var(--surface-divider)] text-xs leading-4 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <span className="font-mono text-slate-500 dark:text-slate-400">
                      [v{entry.version}] {entry.source}:{' '}
                    </span>
                    <span className="text-slate-900 dark:text-slate-100 break-words">
                      {entry.message}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCopy(JSON.stringify(entry))}
                    aria-label={t.copy}
                    className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-indigo-500/10 shrink-0"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </GlassCard>

      {/* Row 4 Right (6 cols): Export / Import / Reset All + About & Open Source Placeholders */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-5">
        <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Info className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <span>{t.appSectionTitle}</span>
        </h2>

        <div className="flex flex-wrap gap-2.5">
          <button
            type="button"
            onClick={() => {
              const ok = triggerDownload(
                `agent-deck-settings-v${APP_VERSION}.json`,
                exportFullSettingsJson(settings)
              );
              onNotify(ok ? 'success' : 'error', ok ? t.settingsExportedToast : t.settingsImportErrorToast);
            }}
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium bg-indigo-500/12 text-slate-900 dark:text-white hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.exportSettingsBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => settingsFileInputRef.current?.click()}
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium bg-indigo-500/12 text-slate-900 dark:text-white hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Upload className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.importSettingsBtn}</span>
          </button>
          <input
            ref={settingsFileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleImportSettingsFile(e)}
            className="hidden"
            aria-hidden="true"
          />

          <button
            type="button"
            onClick={() => {
              onResetAll();
              setTokenDraft('');
              setTokenAppliedMasked(false);
              setCollectorTestResult(null);
              setChannelSecretDrafts({
                slack: '',
                discord: '',
                telegram: '',
                email: '',
                webhook: '',
              });
              setChannelSecretMaskedMap({
                slack: false,
                discord: false,
                telegram: false,
                email: false,
                webhook: false,
              });
            }}
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium border border-red-500/35 bg-red-500/10 text-red-900 dark:text-red-200 hover:bg-red-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.resetAllSettingsBtn}</span>
          </button>
        </div>

        {/* About & Open-Source Links Placeholders */}
        <div className="pt-3 border-t border-[var(--surface-divider)] flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <BrandIcon className="h-7 w-7 shrink-0" />
              <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {t.aboutOpenSourceTitle}
              </h3>
            </div>
            <span className="text-[11px] leading-4 px-2 py-0.5 rounded-full bg-indigo-500/10 text-indigo-800 dark:text-indigo-200">
              {t.linkPlaceholderTag}
            </span>
          </div>

          <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
            {t.aboutOpenSourceDesc}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {ossPlaceholders.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => {
                  onCopy(item.ref);
                  onNotify('success', t.ossPlaceholderToast);
                }}
                className="min-h-[44px] px-3 py-2 rounded-xl border border-[var(--surface-divider)] hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex items-center justify-between gap-2 text-start text-xs leading-4 text-slate-800 dark:text-slate-100"
              >
                <span className="truncate font-medium">{item.label}</span>
                <ExternalLink className="h-3.5 w-3.5 opacity-65 shrink-0" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </GlassCard>
      {/* Row 5 (12 cols): Stage 7 Messaging Integrations */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.messagingSectionTitle}</span>
            </h2>
            <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
              {t.messagingSectionDesc}
            </p>
          </div>
          <span className="text-xs leading-4 px-3 py-1.5 rounded-full border border-[var(--glass-rim-subtle)] bg-indigo-500/10 text-indigo-950 dark:text-indigo-100">
            {t.messagingQuietRespectNote}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {MESSAGING_CHANNEL_IDS.map((channelId) => {
            const cfg = settings.messaging.channels[channelId];
            const channelTitleMap: Record<MessagingChannelId, string> = {
              slack: t.msgChannelSlack,
              discord: t.msgChannelDiscord,
              telegram: t.msgChannelTelegram,
              email: t.msgChannelEmail,
              webhook: t.msgChannelWebhook,
            };
            const eventLabels: Array<{key: MessagingEventKey; label: string}> = [
              {key: 'stuck', label: t.msgEventStuck},
              {key: 'parkedPermission', label: t.msgEventParkedPermission},
              {key: 'errorStop', label: t.msgEventErrorStop},
              {key: 'mismatch', label: t.msgEventMismatch},
              {key: 'quota', label: t.msgEventQuota},
              {key: 'done', label: t.msgEventDone},
            ];

            const updateChannel = (
              updater: (c: typeof cfg) => typeof cfg
            ) => {
              onUpdateSettings((prev) => ({
                ...prev,
                messaging: {
                  ...prev.messaging,
                  channels: {
                    ...prev.messaging.channels,
                    [channelId]: updater(prev.messaging.channels[channelId]),
                  },
                },
              }));
            };

            return (
              <div
                key={channelId}
                className="rounded-2xl p-4 border border-[var(--surface-divider)] flex flex-col gap-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      {channelTitleMap[channelId]}
                    </span>
                    <StatusCapsule
                      tone={cfg.enabled ? 'verified' : 'waiting'}
                      label={cfg.enabled ? t.messagingEnabledLabel : t.demoModeLabel}
                    />
                  </div>
                  <label className="min-h-[36px] inline-flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-800 dark:text-slate-100">
                    <input
                      type="checkbox"
                      checked={cfg.enabled}
                      onChange={(e) =>
                        updateChannel((c) => ({...c, enabled: e.target.checked}))
                      }
                      aria-label={`${channelTitleMap[channelId]} ${t.messagingEnabledLabel}`}
                      className="h-5 w-5 accent-indigo-600 rounded"
                    />
                    <span>{t.messagingEnabledLabel}</span>
                  </label>
                </div>

                {/* Non-secret display label */}
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {t.messagingTargetLabel}
                  </span>
                  <input
                    type="text"
                    dir="ltr"
                    value={cfg.targetLabel}
                    onChange={(e) =>
                      updateChannel((c) => ({...c, targetLabel: e.target.value}))
                    }
                    className="min-h-[44px] rounded-lg px-3 font-mono text-xs bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
                  />
                </label>

                {/* Masked Webhook / Token input — cleared on submit, never stored or echoed back */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!channelSecretDrafts[channelId].trim()) return;
                    setChannelSecretMaskedMap((prev) => ({...prev, [channelId]: true}));
                    setChannelSecretDrafts((prev) => ({...prev, [channelId]: ''}));
                    onNotify('success', t.messagingSecretAppliedToast);
                  }}
                  className="flex flex-col gap-1.5"
                >
                  <label
                    htmlFor={`msg-secret-${channelId}`}
                    className="text-xs font-medium text-slate-700 dark:text-slate-200"
                  >
                    {t.messagingSecretLabel}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`msg-secret-${channelId}`}
                      type="password"
                      dir="ltr"
                      autoComplete="off"
                      value={channelSecretDrafts[channelId]}
                      onChange={(e) =>
                        setChannelSecretDrafts((prev) => ({
                          ...prev,
                          [channelId]: e.target.value,
                        }))
                      }
                      placeholder={
                        channelSecretMaskedMap[channelId]
                          ? t.messagingSecretMaskedHint
                          : t.messagingSecretPlaceholder
                      }
                      className="min-h-[44px] flex-1 rounded-lg px-3 font-mono text-xs bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
                    />
                    <button
                      type="submit"
                      disabled={!channelSecretDrafts[channelId].trim()}
                      className="min-h-[44px] px-3 rounded-lg text-xs font-medium bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 disabled:opacity-45 shrink-0"
                    >
                      {t.messagingApplySecretBtn}
                    </button>
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {t.messagingSecretNeverStoredNote}
                  </span>
                </form>

                {/* Delivery Mode, Dedupe & Cooldown */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {t.messagingDeliveryLabel}
                    </span>
                    <select
                      value={cfg.deliveryMode}
                      onChange={(e) =>
                        updateChannel((c) => ({
                          ...c,
                          deliveryMode: e.target.value === 'digest' ? 'digest' : 'instant',
                        }))
                      }
                      className="min-h-[44px] rounded-lg px-2.5 text-xs bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
                    >
                      <option value="instant">{t.messagingDeliveryInstant}</option>
                      <option value="digest">{t.messagingDeliveryDigest}</option>
                    </select>
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {t.messagingDedupeMinLabel}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={240}
                      value={cfg.dedupeMinutes}
                      onChange={(e) =>
                        updateChannel((c) => ({
                          ...c,
                          dedupeMinutes: Math.max(1, Math.min(240, Number(e.target.value) || 15)),
                        }))
                      }
                      className="min-h-[44px] rounded-lg px-3 font-mono text-xs tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
                    />
                  </label>

                  <label className="flex flex-col gap-1">
                    <span className="text-xs text-slate-600 dark:text-slate-300">
                      {t.messagingCooldownMinLabel}
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={cfg.cooldownMinutes}
                      onChange={(e) =>
                        updateChannel((c) => ({
                          ...c,
                          cooldownMinutes: Math.max(1, Math.min(1440, Number(e.target.value) || 30)),
                        }))
                      }
                      className="min-h-[44px] rounded-lg px-3 font-mono text-xs tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
                    />
                  </label>
                </div>

                {/* Event Routing Checkboxes */}
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {t.messagingEventsLabel}
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                    {eventLabels.map(({key, label}) => (
                      <label
                        key={key}
                        className="min-h-[36px] flex items-center gap-2 rounded-lg px-2 border border-[var(--surface-divider)] cursor-pointer text-xs text-slate-800 dark:text-slate-100"
                      >
                        <input
                          type="checkbox"
                          checked={cfg.events[key]}
                          onChange={(e) =>
                            updateChannel((c) => ({
                              ...c,
                              events: {...c.events, [key]: e.target.checked},
                            }))
                          }
                          className="h-4 w-4 accent-indigo-600 rounded shrink-0"
                        />
                        <span className="truncate">{label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Honest Demo Test Message Button */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--surface-divider)]">
                  {!cfg.enabled ? (
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      {t.messagingChannelDisabledNote}
                    </span>
                  ) : (
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {cfg.targetLabel}
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={!cfg.enabled}
                    onClick={() =>
                      onNotify(
                        'success',
                        `${channelTitleMap[channelId]}: ${t.messagingTestDemoToast}`
                      )
                    }
                    className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                  >
                    <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.messagingTestBtn}</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Delta 8: Live Event Routing Matrix Summary */}
        <div className="pt-3 border-t border-[var(--surface-divider)] flex flex-col gap-2">
          <h3 className="text-xs font-bold text-slate-800 dark:text-slate-100">
            {t.messagingMatrixTitle}
          </h3>
          <div className="overflow-x-auto" tabIndex={0}>
            <table className="w-full text-[11px] border-collapse font-mono">
              <thead>
                <tr className="border-b border-[var(--surface-divider)] text-slate-500 dark:text-slate-400">
                  <th className="py-1.5 text-start">Event</th>
                  {MESSAGING_CHANNEL_IDS.map((cid) => (
                    <th key={cid} className="py-1.5 text-center capitalize">
                      {cid}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(
                  [
                    'stuck',
                    'parkedPermission',
                    'errorStop',
                    'mismatch',
                    'quota',
                    'done',
                  ] as MessagingEventKey[]
                ).map((evKey) => {
                  const decisions = evaluateMessagingDispatch(
                    {
                      id: `preview-${evKey}`,
                      eventKey: evKey,
                      dedupeKey: evKey,
                      title: evKey,
                      body: 'routing-check',
                      timestampMs: Date.now(),
                    },
                    settings,
                    [],
                    {localTimeHHMM: '14:00', isShabbatOrHoliday: false}
                  );
                  return (
                    <tr key={evKey} className="border-b border-[var(--surface-divider)]/50">
                      <td className="py-1.5 text-slate-800 dark:text-slate-100">{evKey}</td>
                      {decisions.map((d) => (
                        <td key={d.channelId} className="py-1.5 text-center">
                          <span
                            className={
                              d.status === 'send-instant'
                                ? 'text-emerald-700 dark:text-emerald-300 font-bold'
                                : d.status === 'queue-digest'
                                  ? 'text-indigo-700 dark:text-indigo-300 font-bold'
                                  : 'text-slate-400'
                            }
                          >
                            {d.status === 'send-instant'
                              ? 'INSTANT'
                              : d.status === 'queue-digest'
                                ? 'DIGEST'
                                : '—'}
                          </span>
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </GlassCard>
    </div>
  );
}
