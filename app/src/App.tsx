import {useCallback, useEffect, useMemo, useState} from 'react';
import {AlertTriangle, RefreshCw} from 'lucide-react';
import {detectAdaptiveGlassQuality} from './config/theme.ts';
import {
  PALETTE_PRESETS,
  applySettingsToDocument,
  createDefaultSettings,
  loadPersistedSettings,
  savePersistedSettings,
  type DeckSettings,
} from './config/settingsStore.ts';
import {getSnapshot} from './data/getSnapshot.ts';
import {buildSimulatedSnapshot} from './data/liveSimulation.ts';
import {TRANSLATIONS} from './i18n/translations.ts';
import {logError} from './lib/errorLog.ts';
import {
  collectInboxItems,
  countOpenInboxItems,
  createEmptyInboxLocalState,
  loadInboxLocalState,
  markInboxItemSeen,
  saveInboxLocalState,
  snoozeInboxItem,
  type InboxLocalState,
  type InboxPreviewConditions,
} from './lib/needsMeInbox.ts';
import {getPostResetToastMessage} from './lib/topBarControls.ts';
import type {AgentDeckSnapshot, AgentSession, DeckCard} from './types/snapshot.ts';
import {AppShell, type ScreenId} from './components/AppShell.tsx';
import {CardDetailDrawer} from './components/CardDetailDrawer.tsx';
import {OfflineBanner} from './components/PWAInstallButton.tsx';
import {ReportDetailDrawer} from './components/ReportDetailDrawer.tsx';
import {SessionDetailDrawer} from './components/SessionDetailDrawer.tsx';
import {ToastViewport, type ToastMessage} from './components/ToastViewport.tsx';
import {classifyCardReport} from './lib/reportsAudit.ts';
import {OverviewScreen} from './screens/OverviewScreen.tsx';
import {NeedsMeInboxScreen} from './screens/NeedsMeInboxScreen.tsx';
import {QueueBoardScreen} from './screens/QueueBoardScreen.tsx';
import {SessionsScreen} from './screens/SessionsScreen.tsx';
import {HistoryOpsScreen} from './screens/HistoryOpsScreen.tsx';
import {TokensCostScreen} from './screens/TokensCostScreen.tsx';
import {MetricsGraphsScreen} from './screens/MetricsGraphsScreen.tsx';
import {ReportsScreen} from './screens/ReportsScreen.tsx';
import {SettingsScreen} from './screens/SettingsScreen.tsx';

export default function App() {
  const [settings, setSettings] = useState<DeckSettings>(() => loadPersistedSettings());
  const [activeScreen, setActiveScreen] = useState<ScreenId>('overview');
  const [snapshot, setSnapshot] = useState<AgentDeckSnapshot | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const [simulateStale, setSimulateStale] = useState(false);
  const [simulateLive, setSimulateLive] = useState(false);
  const [liveStep, setLiveStep] = useState(0);
  const [isTabVisible, setIsTabVisible] = useState(() =>
    typeof document === 'undefined' ? true : document.visibilityState !== 'hidden'
  );
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(() =>
    typeof window === 'undefined'
      ? false
      : Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedCard, setSelectedCard] = useState<DeckCard | null>(null);
  const [selectedSession, setSelectedSession] = useState<AgentSession | null>(null);
  const [selectedReportCardId, setSelectedReportCardId] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [inboxLocalState, setInboxLocalState] = useState<InboxLocalState>(() =>
    loadInboxLocalState()
  );
  const [inboxPreviewConditions, setInboxPreviewConditions] = useState<InboxPreviewConditions>({
    previewStopFile: false,
    previewQueueEmpty: false,
  });

  const locale = settings.locale;
  const theme = settings.theme;
  const glassQuality = settings.glassQuality;
  const t = TRANSLATIONS[locale];

  const resolvedGlassQuality = glassQuality === 'auto' ? detectAdaptiveGlassQuality() : glassQuality;

  // Persist & apply language, theme, colors, typography, and glass quality immediately without reload
  useEffect(() => {
    savePersistedSettings(settings);
    applySettingsToDocument(settings, resolvedGlassQuality);
  }, [settings, resolvedGlassQuality]);

  useEffect(() => {
    saveInboxLocalState(inboxLocalState);
  }, [inboxLocalState]);

  // Pause animations when tab is hidden
  useEffect(() => {
    const onVisibilityChange = () => {
      setIsTabVisible(document.visibilityState !== 'hidden');
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, []);

  // Track OS prefers-reduced-motion
  useEffect(() => {
    const mql = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!mql) return;
    const onChange = (e: MediaQueryListEvent) => setPrefersReducedMotion(e.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  // Global uncaught error tracking tagged by APP_VERSION
  useEffect(() => {
    const onError = (event: ErrorEvent) => {
      logError('window.error', event.message || 'Unknown error');
    };
    const onRejection = (event: PromiseRejectionEvent) => {
      const msg = event.reason instanceof Error ? event.reason.message : String(event.reason);
      logError('unhandledrejection', msg);
    };
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    return () => {
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
    };
  }, []);

  const addToast = useCallback((type: 'success' | 'error', message: string, copyText?: string) => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev, {id, type, message, copyText}]);
    // Success toasts auto-dismiss; error toasts stay until dismissed
    if (type === 'success') {
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3200);
    }
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const loadSnapshot = useCallback(
    async (staleOverride: boolean) => {
      setIsRefreshing(true);
      setSnapshotError(null);
      try {
        const data = await getSnapshot({simulateStale: staleOverride});
        setSnapshot(data);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logError('getSnapshot', msg);
        setSnapshotError(msg);
        addToast('error', msg);
      } finally {
        setIsRefreshing(false);
      }
    },
    [addToast]
  );

  useEffect(() => {
    if (simulateLive) {
      setSnapshot(buildSimulatedSnapshot(liveStep, {simulateStale}));
    } else {
      void loadSnapshot(simulateStale);
    }
  }, [loadSnapshot, simulateStale, simulateLive, liveStep]);

  // Deterministic demo cycle when "Simulate live (Demo)" is active
  useEffect(() => {
    if (!simulateLive || !isTabVisible || simulateStale) return;
    const timer = window.setInterval(() => {
      setLiveStep((prev) => prev + 1);
    }, 2600);
    return () => window.clearInterval(timer);
  }, [simulateLive, isTabVisible, simulateStale]);

  const handleToggleSimulateLive = useCallback(() => {
    setSimulateLive((prev) => {
      const next = !prev;
      setLiveStep(next ? 1 : 0);
      return next;
    });
  }, []);

  const reducedQuality = resolvedGlassQuality === 'reduced';
  const isStale = Boolean(snapshot?.health.stale);
  const animationsPaused = !isTabVisible || isStale;
  const activityLevel: 'idle' | 'busy' | 'high' | 'stale' =
    isStale || !isTabVisible
      ? 'stale'
      : simulateLive
        ? 'high'
        : snapshot?.cards.some((c) => c.status === 'running') ||
            snapshot?.sessions.some((s) => s.status === 'busy')
          ? 'busy'
          : 'idle';

  const activeSelectedCard = selectedCard
    ? snapshot?.cards.find((c) => c.id === selectedCard.id) ?? selectedCard
    : null;
  const activeSelectedSession = selectedSession
    ? snapshot?.sessions.find((s) => s.id === selectedSession.id) ?? selectedSession
    : null;
  const activeSelectedReport =
    selectedReportCardId && snapshot
      ? (() => {
          const matchedCard = snapshot.cards.find((c) => c.id === selectedReportCardId);
          return matchedCard ? classifyCardReport(matchedCard, snapshot.health.capturedAt) : null;
        })()
      : null;

  const handleCopy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        addToast('success', t.copiedToast, text);
      } catch (err) {
        const msg = err instanceof Error ? err.message : t.copyErrorToast;
        logError('clipboard', msg);
        addToast('error', t.copyErrorToast, text);
      }
    },
    [addToast, t.copiedToast, t.copyErrorToast]
  );

  const inboxItems = useMemo(() => {
    if (!snapshot) return [];
    return collectInboxItems(
      snapshot,
      settings.alerts,
      inboxLocalState,
      Date.now(),
      inboxPreviewConditions
    );
  }, [snapshot, settings.alerts, inboxLocalState, inboxPreviewConditions]);

  const inboxOpenCount = useMemo(() => countOpenInboxItems(inboxItems), [inboxItems]);

  return (
    <>
      <AppShell
        activeScreen={activeScreen}
        onSelectScreen={setActiveScreen}
        locale={locale}
        onToggleLocale={() =>
          setSettings((prev) => ({...prev, locale: prev.locale === 'he' ? 'en' : 'he'}))
        }
        theme={theme}
        onToggleTheme={() =>
          setSettings((prev) => ({...prev, theme: prev.theme === 'light' ? 'dark' : 'light'}))
        }
        snapshot={snapshot}
        isRefreshing={isRefreshing}
        onRefresh={() => {
          if (simulateLive) {
            setLiveStep((prev) => prev + 1);
          } else {
            void loadSnapshot(simulateStale);
          }
        }}
        simulateStale={simulateStale}
        onToggleSimulateStale={() => setSimulateStale((prev) => !prev)}
        simulateLive={simulateLive}
        onToggleSimulateLive={handleToggleSimulateLive}
        animationsPaused={animationsPaused}
        activityLevel={activityLevel}
        inboxOpenCount={inboxOpenCount}
        t={t}
      >
        {snapshot ? (
          activeScreen === 'overview' ? (
            <OverviewScreen
              snapshot={snapshot}
              locale={locale}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              reducedQuality={reducedQuality}
              onSelectCard={setSelectedCard}
              onSelectSession={setSelectedSession}
              onCopy={(text) => void handleCopy(text)}
              t={t}
            />
          ) : activeScreen === 'inbox' ? (
            <NeedsMeInboxScreen
              snapshot={snapshot}
              locale={locale}
              items={inboxItems}
              previewConditions={inboxPreviewConditions}
              onTogglePreviewCondition={(key) =>
                setInboxPreviewConditions((prev) => ({...prev, [key]: !prev[key]}))
              }
              onMarkSeen={(itemId, seen) =>
                setInboxLocalState((prev) => markInboxItemSeen(prev, itemId, seen))
              }
              onSnooze={(itemId, durationMinutes) =>
                setInboxLocalState((prev) => snoozeInboxItem(prev, itemId, durationMinutes))
              }
              onClearLocalState={() => setInboxLocalState(createEmptyInboxLocalState())}
              onOpenCard={setSelectedCard}
              onOpenSession={setSelectedSession}
              onOpenReport={(cardId) => setSelectedReportCardId(cardId)}
              onNotify={addToast}
              t={t}
            />
          ) : activeScreen === 'queue' ? (
            <QueueBoardScreen
              snapshot={snapshot}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              reducedQuality={reducedQuality}
              onSelectCard={setSelectedCard}
              t={t}
            />
          ) : activeScreen === 'sessions' ? (
            <SessionsScreen
              snapshot={snapshot}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              reducedQuality={reducedQuality}
              onSelectSession={setSelectedSession}
              t={t}
            />
          ) : activeScreen === 'history' ? (
            <HistoryOpsScreen
              snapshot={snapshot}
              locale={locale}
              reducedMotion={prefersReducedMotion}
              t={t}
            />
          ) : activeScreen === 'tokens' ? (
            <TokensCostScreen
              snapshot={snapshot}
              locale={locale}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              reducedQuality={reducedQuality}
              onSelectCard={setSelectedCard}
              onSelectSession={setSelectedSession}
              onNotify={addToast}
              t={t}
            />
          ) : activeScreen === 'metrics' ? (
            <MetricsGraphsScreen
              snapshot={snapshot}
              locale={locale}
              silentCardMinutesThreshold={settings.alerts.silentCardMinutes}
              reducedMotion={prefersReducedMotion}
              onSelectCard={setSelectedCard}
              onSelectSession={setSelectedSession}
              onNotify={addToast}
              t={t}
            />
          ) : activeScreen === 'reports' ? (
            <ReportsScreen
              snapshot={snapshot}
              locale={locale}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              onSelectReport={(rec) => setSelectedReportCardId(rec.card.id)}
              t={t}
            />
          ) : (
            <SettingsScreen
              settings={settings}
              onUpdateSettings={setSettings}
              onResetColors={() => {
                setSettings((prev) => ({
                  ...prev,
                  colors: {
                    presetId: 'indigo',
                    light: {...PALETTE_PRESETS.indigo.light},
                    dark: {...PALETTE_PRESETS.indigo.dark},
                  },
                }));
              }}
              onResetFonts={() => {
                const def = createDefaultSettings().fonts;
                setSettings((prev) => ({...prev, fonts: def}));
              }}
              onResetAll={() => {
                setSettings(createDefaultSettings());
                addToast('success', getPostResetToastMessage());
              }}
              snapshot={snapshot}
              onCopy={(text) => void handleCopy(text)}
              onNotify={addToast}
              t={t}
            />
          )
        ) : snapshotError ? (
          <div
            role="alert"
            className="liquid-glass-card rounded-xl p-6 sm:p-8 border-red-500/40 bg-red-500/10 flex flex-col items-start gap-4"
          >
            <div className="flex items-center gap-2.5 text-red-900 dark:text-red-200 font-bold text-base">
              <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>{t.loadErrorTitle}</span>
            </div>
            <p className="text-xs font-mono text-red-900/90 dark:text-red-200/90">
              {snapshotError}
            </p>
            <button
              type="button"
              onClick={() => void loadSnapshot(simulateStale)}
              className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              <span>{t.loadErrorRetry}</span>
            </button>
          </div>
        ) : (
          <div className="liquid-glass-card rounded-xl p-8 animate-pulse h-48" aria-busy="true" />
        )}
      </AppShell>

      <CardDetailDrawer
        card={activeSelectedCard}
        stale={isStale}
        onClose={() => setSelectedCard(null)}
        onCopy={(text) => void handleCopy(text)}
        t={t}
      />

      <SessionDetailDrawer
        session={activeSelectedSession}
        allSessions={snapshot?.sessions ?? []}
        stale={isStale}
        onClose={() => setSelectedSession(null)}
        onSelectSession={setSelectedSession}
        onCopy={(text) => void handleCopy(text)}
        t={t}
      />

      {snapshot && (
        <ReportDetailDrawer
          record={activeSelectedReport}
          snapshot={snapshot}
          locale={locale}
          onClose={() => setSelectedReportCardId(null)}
          onCopy={(text) => void handleCopy(text)}
          onOpenCard={(card) => {
            setSelectedReportCardId(null);
            setSelectedCard(card);
          }}
          onOpenSession={(sessionId) => {
            const matchedSession = snapshot.sessions.find((s) => s.id === sessionId) ?? null;
            if (matchedSession) {
              setSelectedReportCardId(null);
              setSelectedSession(matchedSession);
            }
          }}
          t={t}
        />
      )}

      <ToastViewport
        toasts={toasts}
        onDismiss={dismissToast}
        onCopy={(text) => void handleCopy(text)}
        t={t}
      />

      <OfflineBanner t={t} />
    </>
  );
}
