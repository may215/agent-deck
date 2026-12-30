import {Suspense, lazy, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {AlertTriangle, RefreshCw} from 'lucide-react';
import {detectAdaptiveGlassQuality} from './config/theme.ts';
import {
  PALETTE_PRESETS,
  applySettingsToDocument,
  createDefaultSettings,
  loadPersistedSettings,
  readPersistedLocale,
  savePersistedSettings,
  type DeckSettings,
} from './config/settingsStore.ts';
import {
  loadPersistedUiState,
  resolveInitialUiState,
  savePersistedUiState,
} from './config/uiStateStore.ts';
import {getSnapshot} from './data/getSnapshot.ts';
import {buildSimulatedSnapshot} from './data/liveSimulation.ts';
import {markSnapshotStale} from './data/snapshotFreshness.ts';
import {
  POLL_FALLBACK_MS,
  STREAM_REFRESH_GRACE_MS,
  applyStreamSnapshotPayload,
  buildStreamUrl,
  createInitialLiveStreamState,
  mergeProgressEvents,
  parseHeartbeatMessage,
  parseProgressMessage,
  reduceLiveStream,
  type LiveStreamState,
  type SseMessage,
} from './data/liveStream.ts';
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
import {
  UNDO_WINDOW_MS,
  applyConfirmedControlAction,
  undoControlAction,
} from './lib/controlPlane.ts';
import type {
  AgentDeckSnapshot,
  AgentSession,
  ControlAuditEntry,
  DeckCard,
} from './types/snapshot.ts';
import {AppShell, type ScreenId} from './components/AppShell.tsx';
import {CardDetailDrawer} from './components/CardDetailDrawer.tsx';
import {CommandPalette} from './components/CommandPalette.tsx';
import {
  ControlConfirmModal,
  type PendingControlModalRequest,
} from './components/ControlConfirmModal.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {OfflineBanner} from './components/PWAInstallButton.tsx';
import {ReportDetailDrawer} from './components/ReportDetailDrawer.tsx';
import {SessionDetailDrawer} from './components/SessionDetailDrawer.tsx';
import {ToastViewport, type ToastMessage} from './components/ToastViewport.tsx';
import {classifyCardReport} from './lib/reportsAudit.ts';
import {OverviewScreen} from './screens/OverviewScreen.tsx';

const NeedsMeInboxScreen = lazy(() =>
  import('./screens/NeedsMeInboxScreen.tsx').then((m) => ({default: m.NeedsMeInboxScreen}))
);
const QueueBoardScreen = lazy(() =>
  import('./screens/QueueBoardScreen.tsx').then((m) => ({default: m.QueueBoardScreen}))
);
const SessionsScreen = lazy(() =>
  import('./screens/SessionsScreen.tsx').then((m) => ({default: m.SessionsScreen}))
);
const HistoryOpsScreen = lazy(() =>
  import('./screens/HistoryOpsScreen.tsx').then((m) => ({default: m.HistoryOpsScreen}))
);
const TokensCostScreen = lazy(() =>
  import('./screens/TokensCostScreen.tsx').then((m) => ({default: m.TokensCostScreen}))
);
const MetricsGraphsScreen = lazy(() =>
  import('./screens/MetricsGraphsScreen.tsx').then((m) => ({default: m.MetricsGraphsScreen}))
);
const ReportsScreen = lazy(() =>
  import('./screens/ReportsScreen.tsx').then((m) => ({default: m.ReportsScreen}))
);
const ControlMcpScreen = lazy(() =>
  import('./screens/ControlMcpScreen.tsx').then((m) => ({default: m.ControlMcpScreen}))
);
const SettingsScreen = lazy(() =>
  import('./screens/SettingsScreen.tsx').then((m) => ({default: m.SettingsScreen}))
);

function loadInitialAppState(): {settings: DeckSettings; activeScreen: ScreenId} {
  const settings = loadPersistedSettings();
  const initialUi = resolveInitialUiState(
    readPersistedLocale(),
    loadPersistedUiState(),
    settings.locale
  );
  return {
    settings: {...settings, locale: initialUi.locale},
    activeScreen: initialUi.activeScreen,
  };
}

export default function App() {
  const [initialState] = useState(loadInitialAppState);
  const [settings, setSettings] = useState<DeckSettings>(initialState.settings);
  const [activeScreen, setActiveScreen] = useState<ScreenId>(initialState.activeScreen);
  const [snapshot, setSnapshot] = useState<AgentDeckSnapshot | null>(null);
  const [snapshotError, setSnapshotError] = useState<string | null>(null);
  const lastSnapshotErrorRef = useRef<string | null>(null);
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
  const [v2Armed, setV2Armed] = useState(false);
  const [controlSnapshotOverride, setControlSnapshotOverride] = useState<AgentDeckSnapshot | null>(
    null
  );
  const [controlAuditLog, setControlAuditLog] = useState<ControlAuditEntry[]>([]);
  const [pendingControlModal, setPendingControlModal] =
    useState<PendingControlModalRequest | null>(null);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [lastUndoableControl, setLastUndoableControl] = useState<{
    previousSnapshot: AgentDeckSnapshot;
    auditEntry: ControlAuditEntry;
    expiresAtMs: number;
  } | null>(null);
  const streamStateRef = useRef<LiveStreamState>(createInitialLiveStreamState());
  const streamRefreshTimerRef = useRef<number | null>(null);
  const [streamPhase, setStreamPhase] = useState<LiveStreamState['phase']>('idle');

  const locale = settings.locale;
  const theme = settings.theme;
  const glassQuality = settings.glassQuality;
  const t = TRANSLATIONS[locale];

  const resolvedGlassQuality = glassQuality === 'auto' ? detectAdaptiveGlassQuality() : glassQuality;

  // Persist & apply language/theme/screen immediately so snapshot refreshes and reloads
  // never fall back to Hebrew or the home screen.
  useLayoutEffect(() => {
    savePersistedSettings(settings);
    savePersistedUiState({activeScreen, locale: settings.locale});
    applySettingsToDocument(settings, resolvedGlassQuality);
  }, [settings, resolvedGlassQuality, activeScreen]);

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

  // Global Cmd/Ctrl+K shortcut for Command Palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Auto-clear expired undo window cleanly
  useEffect(() => {
    if (!lastUndoableControl) return;
    const remaining = Math.max(0, lastUndoableControl.expiresAtMs - Date.now());
    const timer = window.setTimeout(() => setLastUndoableControl(null), remaining + 50);
    return () => window.clearTimeout(timer);
  }, [lastUndoableControl]);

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
        const liveOrigin =
          typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)
            ? window.location.origin
            : null;
        const data = await getSnapshot(
          liveOrigin
            ? {
                simulateStale: staleOverride,
                sourceMode: 'collector',
                collectorUrl: liveOrigin,
              }
            : {simulateStale: staleOverride}
        );
        setControlSnapshotOverride(null);
        setSnapshot(data);
        // Keep the live-stream dedupe log in sync with snapshots from polling/resync.
        streamStateRef.current = reduceLiveStream(streamStateRef.current, {
          type: 'seed',
          events: data.progressEvents ?? [],
        });
        lastSnapshotErrorRef.current = null;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logError('getSnapshot', msg);
        setSnapshotError(msg);
        // Keep the last known data visible, but explicitly labeled stale while
        // the collector/proxy is unavailable. The 5s poll clears both on recovery.
        setSnapshot((prev) => (prev ? markSnapshotStale(prev) : prev));
        setControlSnapshotOverride((prev) => (prev ? markSnapshotStale(prev) : prev));
        if (lastSnapshotErrorRef.current !== msg) {
          addToast('error', msg);
          lastSnapshotErrorRef.current = msg;
        }
      } finally {
        setIsRefreshing(false);
      }
    },
    [addToast]
  );

  useEffect(() => {
    if (simulateLive) {
      setControlSnapshotOverride(null);
      setSnapshot(buildSimulatedSnapshot(liveStep, {simulateStale}));
    } else {
      void loadSnapshot(simulateStale);
    }
  }, [loadSnapshot, simulateStale, simulateLive, liveStep]);

  const clearStreamRefreshTimer = useCallback(() => {
    if (streamRefreshTimerRef.current !== null) {
      window.clearTimeout(streamRefreshTimerRef.current);
      streamRefreshTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearStreamRefreshTimer(), [clearStreamRefreshTimer]);

  // Live collector updates via SSE (`/api/stream`). EventSource only exists in
  // the browser; SSR/tests/unsupported environments safely fall back to polling.
  useEffect(() => {
    if (simulateLive || simulateStale) {
      streamStateRef.current = createInitialLiveStreamState();
      setStreamPhase('idle');
      return;
    }
    if (typeof window === 'undefined' || typeof EventSource === 'undefined') {
      setStreamPhase('unsupported');
      return;
    }
    const source = new EventSource(buildStreamUrl('/api/stream', streamStateRef.current.lastSeq));

    const handleMessage = (message: SseMessage) => {
      if (message.kind === 'event' && message.event === 'snapshot') {
        const parsed = applyStreamSnapshotPayload(message.data);
        if (!parsed) return;
        const current = streamStateRef.current;
        const mergedEvents = mergeProgressEvents(current.events, parsed.progressEvents ?? []);
        const nextSnapshot: AgentDeckSnapshot = {...parsed, progressEvents: mergedEvents};
        const next = reduceLiveStream(current, {type: 'snapshot', events: mergedEvents});
        streamStateRef.current = {...next, phase: 'live'};
        setStreamPhase('live');
        clearStreamRefreshTimer();
        setControlSnapshotOverride(null);
        setSnapshot(nextSnapshot);
        setSnapshotError(null);
        lastSnapshotErrorRef.current = null;
        return;
      }
      if (message.kind === 'event' && message.event === 'progress') {
        const event = parseProgressMessage(message);
        if (!event) return;
        const current = streamStateRef.current;
        if (current.events.some((existing) => existing.id === event.id)) return;
        streamStateRef.current = reduceLiveStream(current, {type: 'progress', payload: event});
        const appendProgress = (prev: AgentDeckSnapshot | null) =>
          prev
            ? {...prev, progressEvents: mergeProgressEvents(prev.progressEvents ?? [], [event])}
            : prev;
        // Append immediately (deduped by id) without waiting for the next poll.
        setSnapshot(appendProgress);
        setControlSnapshotOverride(appendProgress);
        // The collector pushes a fresh snapshot right after each progress event;
        // if that follow-up snapshot is missed, trigger an immediate refresh.
        clearStreamRefreshTimer();
        streamRefreshTimerRef.current = window.setTimeout(() => {
          streamRefreshTimerRef.current = null;
          if (streamStateRef.current.snapshotRefreshDue) {
            streamStateRef.current = reduceLiveStream(streamStateRef.current, {
              type: 'refresh-requested',
            });
            void loadSnapshot(false);
          }
        }, STREAM_REFRESH_GRACE_MS);
        return;
      }
      const heartbeatAt = parseHeartbeatMessage(message);
      if (heartbeatAt) {
        streamStateRef.current = reduceLiveStream(streamStateRef.current, {
          type: 'heartbeat',
          at: heartbeatAt,
        });
      }
      // hello/unknown event types are ignored safely.
    };

    const onSnapshotEvent = (ev: Event) => {
      const me = ev as MessageEvent;
      handleMessage({
        kind: 'event',
        event: 'snapshot',
        data: typeof me.data === 'string' ? me.data : String(me.data ?? ''),
        id: me.lastEventId || null,
      });
    };
    const onProgressEvent = (ev: Event) => {
      const me = ev as MessageEvent;
      handleMessage({
        kind: 'event',
        event: 'progress',
        data: typeof me.data === 'string' ? me.data : String(me.data ?? ''),
        id: me.lastEventId || null,
      });
    };
    const onHeartbeatEvent = (ev: Event) => {
      const me = ev as MessageEvent;
      handleMessage({
        kind: 'event',
        event: 'heartbeat',
        data: typeof me.data === 'string' ? me.data : String(me.data ?? ''),
        id: me.lastEventId || null,
      });
    };
    source.addEventListener('snapshot', onSnapshotEvent);
    source.addEventListener('progress', onProgressEvent);
    source.addEventListener('heartbeat', onHeartbeatEvent);
    source.onopen = () => {
      streamStateRef.current = reduceLiveStream(streamStateRef.current, {type: 'open'});
      setStreamPhase('live');
      // Resync snapshot on every open (initial + native reconnect); Last-Event-ID
      // replays missed progress events without duplicate rows.
      void loadSnapshot(false);
      streamStateRef.current = reduceLiveStream(streamStateRef.current, {
        type: 'refresh-requested',
      });
    };
    source.onerror = () => {
      // Native EventSource auto-reconnects; polling resumes as fallback meanwhile.
      streamStateRef.current = reduceLiveStream(streamStateRef.current, {type: 'error'});
      setStreamPhase('reconnecting');
    };
    return () => {
      clearStreamRefreshTimer();
      source.close();
    };
  }, [simulateLive, simulateStale, loadSnapshot, clearStreamRefreshTimer]);

  // Fallback polling: only while the SSE stream is unavailable or disconnected.
  useEffect(() => {
    if (simulateLive || simulateStale) return;
    if (streamPhase === 'live') return;
    // Fallback cadence stays 5000ms (5s) so stale/error recovery matches the
    // original polling behavior whenever SSE is not connected.
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        void loadSnapshot(false);
      }
    }, POLL_FALLBACK_MS);
    return () => window.clearInterval(timer);
  }, [simulateLive, simulateStale, loadSnapshot, streamPhase]);

  // Deterministic demo cycle when "Simulate Live (Demo)" is active
  useEffect(() => {
    if (!simulateLive || !isTabVisible || simulateStale) return;
    const timer = window.setInterval(() => {
      setLiveStep((prev) => prev + 1);
    }, 2600);
    return () => window.clearInterval(timer);
  }, [simulateLive, isTabVisible, simulateStale]);

  const handleToggleSimulateLive = useCallback(() => {
    setControlSnapshotOverride(null);
    setSimulateLive((prev) => {
      const next = !prev;
      setLiveStep(next ? 1 : 0);
      return next;
    });
  }, []);

  const effectiveSnapshot = controlSnapshotOverride ?? snapshot;

  const reducedQuality = resolvedGlassQuality === 'reduced';
  const isStale = Boolean(effectiveSnapshot?.health.stale);
  const animationsPaused = !isTabVisible || isStale;
  const activityLevel: 'idle' | 'busy' | 'high' | 'stale' =
    isStale || !isTabVisible
      ? 'stale'
      : simulateLive
        ? 'high'
        : effectiveSnapshot?.cards.some((c) => c.status === 'running') ||
            effectiveSnapshot?.sessions.some((s) => s.status === 'busy')
          ? 'busy'
          : 'idle';

  const activeSelectedCard = selectedCard
    ? effectiveSnapshot?.cards.find((c) => c.id === selectedCard.id) ?? selectedCard
    : null;
  const activeSelectedSession = selectedSession
    ? effectiveSnapshot?.sessions.find((s) => s.id === selectedSession.id) ?? selectedSession
    : null;
  const activeSelectedReport =
    selectedReportCardId && effectiveSnapshot
      ? (() => {
          const matchedCard = effectiveSnapshot.cards.find((c) => c.id === selectedReportCardId);
          return matchedCard
            ? classifyCardReport(matchedCard, effectiveSnapshot.health.capturedAt)
            : null;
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
    if (!effectiveSnapshot) return [];
    return collectInboxItems(
      effectiveSnapshot,
      settings.alerts,
      inboxLocalState,
      Date.now(),
      inboxPreviewConditions
    );
  }, [effectiveSnapshot, settings.alerts, inboxLocalState, inboxPreviewConditions]);

  const inboxOpenCount = useMemo(() => countOpenInboxItems(inboxItems), [inboxItems]);

  const handleConfirmControlAction = useCallback(
    ({reason, steerPrompt}: {reason: string; steerPrompt?: string}) => {
      if (!effectiveSnapshot || !pendingControlModal) return;
      const result = applyConfirmedControlAction(effectiveSnapshot, {
        armed: v2Armed,
        confirmed: true,
        action: pendingControlModal.action,
        targetType: pendingControlModal.targetType,
        targetId: pendingControlModal.targetId,
        targetLabel: pendingControlModal.targetLabel,
        actor: 'local-operator',
        reason,
        steerPrompt,
      });
      if (!result.ok) {
        addToast('error', result.error);
        return;
      }
      const snapshotBefore = structuredClone(effectiveSnapshot);
      setControlSnapshotOverride(result.snapshot);
      setControlAuditLog((prev) => [result.auditEntry, ...prev]);
      if (result.auditEntry.reversible) {
        setLastUndoableControl({
          previousSnapshot: snapshotBefore,
          auditEntry: result.auditEntry,
          expiresAtMs: Date.now() + UNDO_WINDOW_MS,
        });
      } else {
        setLastUndoableControl(null);
      }
      setPendingControlModal(null);
      addToast('success', t.controlConfirmedToast);
    },
    [effectiveSnapshot, pendingControlModal, v2Armed, addToast, t.controlConfirmedToast]
  );

  const handleUndoControlAction = useCallback(() => {
    if (!lastUndoableControl) return;
    const res = undoControlAction(
      lastUndoableControl.previousSnapshot,
      lastUndoableControl.auditEntry,
      {actor: 'local-operator'}
    );
    if (!res.ok) {
      addToast('error', res.error);
      setLastUndoableControl(null);
      return;
    }
    setControlSnapshotOverride(res.snapshot);
    setControlAuditLog((prev) => [res.auditEntry, ...prev]);
    setLastUndoableControl(null);
    addToast('success', t.controlUndoneToast);
  }, [lastUndoableControl, addToast, t.controlUndoneToast]);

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
        snapshot={effectiveSnapshot}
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
        v2Armed={v2Armed}
        onOpenCommandPalette={() => setCommandPaletteOpen(true)}
        t={t}
      >
        {effectiveSnapshot ? (
          <ErrorBoundary
            locale={locale}
            resetKey={activeScreen}
            onResetToOverview={() => setActiveScreen('overview')}
          >
            <Suspense
              fallback={
                <div className="liquid-glass-card rounded-xl p-8 animate-pulse h-48" aria-busy="true" />
              }
            >
              {activeScreen === 'overview' ? (
            <OverviewScreen
              snapshot={effectiveSnapshot}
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
              snapshot={effectiveSnapshot}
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
              snapshot={effectiveSnapshot}
              locale={locale}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              reducedQuality={reducedQuality}
              onSelectCard={setSelectedCard}
              t={t}
            />
          ) : activeScreen === 'sessions' ? (
            <SessionsScreen
              snapshot={effectiveSnapshot}
              locale={locale}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              reducedQuality={reducedQuality}
              onSelectSession={setSelectedSession}
              t={t}
            />
          ) : activeScreen === 'history' ? (
            <HistoryOpsScreen
              snapshot={effectiveSnapshot}
              locale={locale}
              reducedMotion={prefersReducedMotion}
              retentionDays={settings.collector.historyRetentionDays}
              onChangeRetentionDays={(days) =>
                setSettings((prev) => ({
                  ...prev,
                  collector: {...prev.collector, historyRetentionDays: days},
                }))
              }
              onNotify={addToast}
              t={t}
            />
          ) : activeScreen === 'tokens' ? (
            <TokensCostScreen
              snapshot={effectiveSnapshot}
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
              snapshot={effectiveSnapshot}
              locale={locale}
              silentCardMinutesThreshold={settings.alerts.silentCardMinutes}
              manualQuotaLimits={settings.collector.manualQuotaLimits}
              v2Armed={v2Armed}
              onOpenControlPlane={() => setActiveScreen('control')}
              reducedMotion={prefersReducedMotion}
              onSelectCard={setSelectedCard}
              onSelectSession={setSelectedSession}
              onNotify={addToast}
              t={t}
            />
          ) : activeScreen === 'reports' ? (
            <ReportsScreen
              snapshot={effectiveSnapshot}
              locale={locale}
              animationsPaused={animationsPaused}
              reducedMotion={prefersReducedMotion}
              onSelectReport={(rec) => setSelectedReportCardId(rec.card.id)}
              t={t}
            />
          ) : activeScreen === 'control' ? (
            <ControlMcpScreen
              snapshot={effectiveSnapshot}
              locale={locale}
              v2Armed={v2Armed}
              onToggleV2Armed={() => setV2Armed((prev) => !prev)}
              auditLog={controlAuditLog}
              canUndoLastAction={Boolean(lastUndoableControl)}
              lastUndoableLabel={lastUndoableControl?.auditEntry.targetLabel ?? null}
              onUndoLastAction={handleUndoControlAction}
              onRequestControlAction={setPendingControlModal}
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
              snapshot={effectiveSnapshot}
              onCopy={(text) => void handleCopy(text)}
              onNotify={addToast}
              t={t}
            />
              )}
            </Suspense>
          </ErrorBoundary>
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
        v2Armed={v2Armed}
        onRequestControlAction={setPendingControlModal}
        onClose={() => setSelectedCard(null)}
        onCopy={(text) => void handleCopy(text)}
        t={t}
      />

      <SessionDetailDrawer
        session={activeSelectedSession}
        allSessions={effectiveSnapshot?.sessions ?? []}
        stale={isStale}
        onClose={() => setSelectedSession(null)}
        onSelectSession={setSelectedSession}
        onCopy={(text) => void handleCopy(text)}
        t={t}
      />

      {effectiveSnapshot && (
        <ReportDetailDrawer
          record={activeSelectedReport}
          snapshot={effectiveSnapshot}
          locale={locale}
          onClose={() => setSelectedReportCardId(null)}
          onCopy={(text) => void handleCopy(text)}
          onOpenCard={(card) => {
            setSelectedReportCardId(null);
            setSelectedCard(card);
          }}
          onOpenSession={(sessionId) => {
            const matchedSession =
              effectiveSnapshot.sessions.find((s) => s.id === sessionId) ?? null;
            if (matchedSession) {
              setSelectedReportCardId(null);
              setSelectedSession(matchedSession);
            }
          }}
          t={t}
        />
      )}

      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        snapshot={effectiveSnapshot}
        theme={theme}
        simulateLive={simulateLive}
        onSelectScreen={setActiveScreen}
        onSelectCard={setSelectedCard}
        onSelectSession={setSelectedSession}
        onToggleTheme={() =>
          setSettings((prev) => ({...prev, theme: prev.theme === 'light' ? 'dark' : 'light'}))
        }
        onToggleLocale={() =>
          setSettings((prev) => ({...prev, locale: prev.locale === 'he' ? 'en' : 'he'}))
        }
        onToggleSimulateLive={handleToggleSimulateLive}
        t={t}
      />

      <ControlConfirmModal
        request={pendingControlModal}
        onCancel={() => setPendingControlModal(null)}
        onConfirm={handleConfirmControlAction}
        t={t}
      />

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
