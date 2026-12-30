import {useEffect, useMemo, useState} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  GitBranch,
  GitCommit,
  GitPullRequest,
  History,
  Moon,
  Pause,
  Play,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Wrench,
  XCircle,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot, ConfigHealthCheck, HistoricalSessionRecord} from '../types/snapshot.ts';
import {
  applyHistoryRetention,
  buildOvernightReport,
  computeSessionCompareDeltas,
  getModelSwitchSummary,
  getReplayStepState,
  summarizeConfigHealth,
  toggleCompareSessionSelection,
} from '../lib/historyCompare.ts';
import {formatInteger, formatUsd} from '../lib/format.ts';
import {GlassCard, StatusCapsule} from '../components/GlassPrimitives.tsx';
import {ModelTag} from '../components/ModelTag.tsx';
import {ModelSwitchHistory} from '../components/ModelSwitchHistory.tsx';

interface HistoryOpsScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  reducedMotion: boolean;
  retentionDays?: number;
  onChangeRetentionDays?: (days: number) => void;
  onNotify?: (type: 'success' | 'error', message: string) => void;
  t: TranslationDict;
}

export function HistoryOpsScreen({
  snapshot,
  locale,
  reducedMotion,
  retentionDays = 30,
  onChangeRetentionDays,
  onNotify,
  t,
}: HistoryOpsScreenProps) {
  const isRtl = locale === 'he';
  const numLocale = isRtl ? 'he-IL' : 'en-US';
  const sessions = snapshot.historicalSessions ?? [];
  const configChecks = snapshot.health.checks ?? snapshot.configHealth ?? [];
  const changes = snapshot.gitChanges ?? null;
  const rawStoredSnapshots = snapshot.snapshotHistory ?? [];
  const retainedSnapshots = useMemo(
    () => applyHistoryRetention(rawStoredSnapshots, retentionDays, snapshot.health.capturedAt).kept,
    [rawStoredSnapshots, retentionDays, snapshot.health.capturedAt]
  );
  const [snapshotScrubIndex, setSnapshotScrubIndex] = useState<number>(() =>
    Math.max(0, rawStoredSnapshots.length - 1)
  );
  const activeStoredSnapshot =
    retainedSnapshots[Math.min(snapshotScrubIndex, Math.max(0, retainedSnapshots.length - 1))] ??
    null;
  const overnightReport = useMemo(
    () => buildOvernightReport(retainedSnapshots, sessions),
    [retainedSnapshots, sessions]
  );

  const handleExportHistoryJson = () => {
    try {
      const payload = JSON.stringify(
        {
          exportedAt: snapshot.health.capturedAt,
          retentionDays,
          overnightReport,
          snapshots: retainedSnapshots,
          sessions,
        },
        null,
        2
      );
      const blob = new Blob([payload], {type: 'application/json;charset=utf-8'});
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `agent-deck-history-${snapshot.health.capturedAt.slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      onNotify?.('success', t.exportSuccessToast);
    } catch {
      onNotify?.('error', t.exportErrorToast);
    }
  };

  const [selectedSessionId, setSelectedSessionId] = useState<string>(
    () => sessions[0]?.id ?? ''
  );
  const [stepIndex, setStepIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [compareIds, setCompareIds] = useState<string[]>(() =>
    sessions.slice(0, 2).map((s) => s.id)
  );

  const activeSession: HistoricalSessionRecord | null = useMemo(
    () => sessions.find((s) => s.id === selectedSessionId) ?? sessions[0] ?? null,
    [sessions, selectedSessionId]
  );

  const replayState = useMemo(() => {
    if (!activeSession) {
      return {clampedIndex: 0, currentEvent: null, visibleEvents: [], progressPct: 0};
    }
    return getReplayStepState(activeSession, stepIndex);
  }, [activeSession, stepIndex]);

  useEffect(() => {
    if (!isPlaying || !activeSession || reducedMotion) return;
    const maxIdx = Math.max(0, activeSession.replayEvents.length - 1);
    if (replayState.clampedIndex >= maxIdx) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setStepIndex((prev) => {
        const next = prev + 1;
        if (next >= maxIdx) {
          setIsPlaying(false);
          return maxIdx;
        }
        return next;
      });
    }, 1400);
    return () => window.clearInterval(timer);
  }, [isPlaying, activeSession, replayState.clampedIndex, reducedMotion]);

  const compareSessions = useMemo(
    () =>
      compareIds
        .map((id) => sessions.find((s) => s.id === id))
        .filter((s): s is HistoricalSessionRecord => Boolean(s)),
    [compareIds, sessions]
  );

  const healthSummary = useMemo(
    () => summarizeConfigHealth(configChecks),
    [configChecks]
  );

  const configLabelMap: Record<ConfigHealthCheck['id'], string> = {
    hooks: t.configCheckHooks,
    settings: t.configCheckSettings,
    skills: t.configCheckSkills,
    mcp: t.configCheckMcp,
    'model-server': t.configCheckModelServer,
  };

  const renderOutcomeCapsule = (outcome: HistoricalSessionRecord['outcome']) => {
    const tone =
      outcome === 'verified'
        ? 'verified'
        : outcome === 'mismatch'
          ? 'unverified'
          : outcome === 'error'
            ? 'error'
            : outcome === 'running'
              ? 'running'
              : 'parked';
    const label =
      outcome === 'verified'
        ? t.verifiedDone
        : outcome === 'mismatch'
          ? t.reportsSummaryMismatch
          : outcome === 'error'
            ? t.sessionStatusError
            : outcome === 'running'
              ? t.statusRunning
              : t.unverifiedDone;
    return <StatusCapsule tone={tone} label={label} />;
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <GlassCard className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <History className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.historyTitle}</span>
          </h2>
          <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
            {t.historySubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {onChangeRetentionDays && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-200">
              <span>{t.historyRetentionDaysLabel}:</span>
              <input
                type="number"
                min={1}
                max={365}
                value={retentionDays}
                onChange={(e) =>
                  onChangeRetentionDays(Math.max(1, Math.min(365, Number(e.target.value) || 30)))
                }
                className="w-16 min-h-[38px] rounded-lg px-2 font-mono text-xs tabular-nums bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white"
              />
            </label>
          )}
          <button
            type="button"
            onClick={handleExportHistoryJson}
            className="min-h-[40px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.historyExportJsonBtn}</span>
          </button>
        </div>
      </GlassCard>

      {/* Delta 4: Overnight Report + Stored Snapshot Timeline Scrubber */}
      {retainedSnapshots.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Moon className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.overnightReportTitle}</span>
            </h3>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
              <div className="rounded-xl p-2.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.overnightSnapshotsCount}
                </span>
                <strong className="font-mono text-sm tabular-nums text-slate-900 dark:text-white">
                  {overnightReport.snapshotsAnalyzed}
                </strong>
              </div>
              <div className="rounded-xl p-2.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.statusDone}
                </span>
                <strong className="font-mono text-sm tabular-nums text-emerald-700 dark:text-emerald-300">
                  {overnightReport.cardsCompleted}
                </strong>
              </div>
              <div className="rounded-xl p-2.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.totalTokens}
                </span>
                <strong className="font-mono text-sm tabular-nums text-slate-900 dark:text-white">
                  {formatInteger(overnightReport.totalTokens, numLocale)}
                </strong>
              </div>
              <div className="rounded-xl p-2.5 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.totalCost}
                </span>
                <strong className="font-mono text-sm tabular-nums text-indigo-700 dark:text-indigo-300">
                  {formatUsd(overnightReport.totalCostUsd)}
                </strong>
              </div>
            </div>
            {overnightReport.topSessionTitle && (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                <strong>{t.overnightTopSession}:</strong> {overnightReport.topSessionTitle}
              </p>
            )}
          </GlassCard>

          <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {t.snapshotScrubberTitle}
              </h3>
              {activeStoredSnapshot && (
                <span className="font-mono text-xs text-indigo-800 dark:text-indigo-200">
                  {activeStoredSnapshot.capturedAt.slice(11, 16)} UTC
                </span>
              )}
            </div>
            <input
              type="range"
              min={0}
              max={Math.max(0, retainedSnapshots.length - 1)}
              value={Math.min(snapshotScrubIndex, Math.max(0, retainedSnapshots.length - 1))}
              onChange={(e) => setSnapshotScrubIndex(Number(e.target.value))}
              aria-label={t.snapshotScrubberTitle}
              className="w-full accent-indigo-600"
            />
            {activeStoredSnapshot && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Done</span>
                  <strong className="text-slate-900 dark:text-white">
                    {activeStoredSnapshot.doneToday}/{activeStoredSnapshot.totalToday}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Tokens</span>
                  <strong className="text-slate-900 dark:text-white">
                    {formatInteger(activeStoredSnapshot.tokensToday, numLocale)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Cost</span>
                  <strong className="text-indigo-700 dark:text-indigo-300">
                    {formatUsd(activeStoredSnapshot.costUsdToday)}
                  </strong>
                </div>
                <div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block">Mismatches</span>
                  <strong className="text-amber-700 dark:text-amber-300">
                    {activeStoredSnapshot.mismatchCount}
                  </strong>
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* Interactive Replay Timeline + Session Selector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Session History List with Compare Checkboxes */}
        <GlassCard className="lg:col-span-5 p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t.sessionTreeTitle}
            </h3>
            <span className="text-xs font-mono text-indigo-800 dark:text-indigo-200">
              {t.historyCompareMax3Note.replace('{count}', String(compareIds.length))}
            </span>
          </div>

          <div className="flex flex-col gap-2.5">
            {sessions.map((ses) => {
              const isSelectedForReplay = activeSession?.id === ses.id;
              const isCheckedCompare = compareIds.includes(ses.id);
              const switchSummary = getModelSwitchSummary(ses);
              return (
                <div
                  key={ses.id}
                  className={[
                    'rounded-xl p-3.5 border transition flex flex-col gap-2',
                    isSelectedForReplay
                      ? 'border-indigo-500/60 bg-indigo-500/12'
                      : 'border-[var(--surface-divider)] hover:bg-indigo-500/6',
                  ].join(' ')}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedSessionId(ses.id);
                        setStepIndex(0);
                        setIsPlaying(false);
                      }}
                      className="text-start flex-1 min-w-0 focus-visible:outline-2 focus-visible:outline-indigo-600 rounded"
                    >
                      <div className="text-sm font-bold text-slate-900 dark:text-white truncate">
                        {ses.title}
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 mt-0.5">
                        {ses.id} · {ses.project ?? '—'} · {ses.agent ?? '—'}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1.5">
                        <ModelTag model={ses.model} t={t} />
                        {switchSummary.status === 'known' && (
                          <span
                            data-model-switches-count={switchSummary.count}
                            className="font-mono text-[11px] tabular-nums text-indigo-800 dark:text-indigo-200"
                          >
                            {t.modelSwitchesCount}: {switchSummary.count}
                          </span>
                        )}
                      </div>
                    </button>

                    <label className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center cursor-pointer">
                      <input
                        type="checkbox"
                        checked={isCheckedCompare}
                        onChange={() =>
                          setCompareIds((prev) => toggleCompareSessionSelection(prev, ses.id, 3))
                        }
                        aria-label={`Compare ${ses.id}`}
                        className="h-4 w-4 accent-indigo-600 rounded"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {renderOutcomeCapsule(ses.outcome)}
                    <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                      {ses.durationMinutes} {t.minutesUnit} · {formatUsd(ses.costUsd)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </GlassCard>

        {/* Interactive Replay Timeline Scrubber */}
        <GlassCard className="lg:col-span-7 p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {t.historyReplayTitle}
              </h3>
              {activeSession && (
                <p className="text-xs font-mono text-slate-600 dark:text-slate-300">
                  {activeSession.title} ({activeSession.id})
                </p>
              )}
            </div>
            {activeSession && renderOutcomeCapsule(activeSession.outcome)}
          </div>

          {activeSession && (
            <div className="rounded-xl border border-[var(--surface-divider)] p-3">
              <ModelSwitchHistory source={activeSession} t={t} locale={locale} compact />
            </div>
          )}

          {activeSession && activeSession.replayEvents.length > 0 && (
            <>
              {/* Playback Controls */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setStepIndex((i) => Math.max(0, i - 1));
                  }}
                  disabled={replayState.clampedIndex <= 0}
                  aria-label={t.historyStepPrev}
                  className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium border border-[var(--glass-rim-subtle)] disabled:opacity-40 hover:bg-indigo-500/10"
                >
                  <SkipBack className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                  <span>{t.historyStepPrev}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (
                      !isPlaying &&
                      replayState.clampedIndex >= activeSession.replayEvents.length - 1
                    ) {
                      setStepIndex(0);
                    }
                    setIsPlaying((p) => !p);
                  }}
                  disabled={reducedMotion && !isPlaying}
                  className="min-h-[44px] px-4 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45"
                >
                  {isPlaying ? (
                    <>
                      <Pause className="h-4 w-4" aria-hidden="true" />
                      <span>{t.historyPauseReplay}</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4" aria-hidden="true" />
                      <span>{t.historyPlayReplay}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setStepIndex((i) =>
                      Math.min(activeSession.replayEvents.length - 1, i + 1)
                    );
                  }}
                  disabled={
                    replayState.clampedIndex >= activeSession.replayEvents.length - 1
                  }
                  aria-label={t.historyStepNext}
                  className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium border border-[var(--glass-rim-subtle)] disabled:opacity-40 hover:bg-indigo-500/10"
                >
                  <span>{t.historyStepNext}</span>
                  <SkipForward className="h-4 w-4 rtl:rotate-180" aria-hidden="true" />
                </button>
              </div>

              {/* Scrubber Range */}
              <div className="flex flex-col gap-1.5">
                <input
                  type="range"
                  min={0}
                  max={Math.max(0, activeSession.replayEvents.length - 1)}
                  step={1}
                  value={replayState.clampedIndex}
                  onChange={(e) => {
                    setIsPlaying(false);
                    setStepIndex(Number(e.target.value));
                  }}
                  aria-label={t.historyReplayTitle}
                  className="w-full accent-indigo-600 cursor-pointer"
                />
                {replayState.currentEvent && (
                  <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    <span>
                      +{replayState.currentEvent.offsetMin} {t.minutesUnit} (
                      {replayState.currentEvent.time})
                    </span>
                    <span className="text-center">
                      {t.contextPercent}:{' '}
                      {replayState.currentEvent.contextPct !== null
                        ? `${replayState.currentEvent.contextPct}%`
                        : '—'}
                    </span>
                    <span className="text-end">
                      {formatInteger(replayState.currentEvent.tokensCumulative, numLocale)}{' '}
                      {t.tokensUnit}
                    </span>
                  </div>
                )}
              </div>

              {/* Stepped Event Timeline */}
              <ol className="flex flex-col gap-2 pt-2 border-t border-[var(--surface-divider)]">
                {activeSession.replayEvents.map((ev, idx) => {
                  const reached = idx <= replayState.clampedIndex;
                  const isCurrent = idx === replayState.clampedIndex;
                  return (
                    <li
                      key={`${ev.time}-${idx}`}
                      className={[
                        'rounded-xl p-3 border text-xs transition flex items-start justify-between gap-3',
                        isCurrent
                          ? 'border-indigo-500/60 bg-indigo-500/14 text-slate-950 dark:text-white'
                          : reached
                            ? 'border-[var(--surface-divider)] bg-white/40 dark:bg-slate-900/30 text-slate-800 dark:text-slate-100'
                            : 'border-[var(--surface-divider)] opacity-45',
                      ].join(' ')}
                    >
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <div className="flex items-center gap-2 font-mono">
                          <span className="font-bold">{ev.time}</span>
                          {ev.tool && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-800 dark:text-indigo-200 text-[11px]">
                              {ev.tool}
                            </span>
                          )}
                        </div>
                        <span className="leading-5">
                          {isRtl ? ev.labelHe : ev.labelEn}
                        </span>
                      </div>
                      <span className="font-mono tabular-nums shrink-0 text-[11px]">
                        {ev.contextPct !== null ? `${ev.contextPct}%` : '—'}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </>
          )}
        </GlassCard>
      </div>

      {/* Compare Up to 3 Sessions */}
      <GlassCard className="p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              {t.historyCompareTitle}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t.historyCompareSubtitle}
            </p>
          </div>
          {compareIds.length > 0 && (
            <button
              type="button"
              onClick={() => setCompareIds([])}
              className="min-h-[40px] px-3 rounded-xl text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10"
            >
              {t.historyCompareClear}
            </button>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse tabular-nums">
            <thead>
              <tr className="border-b border-[var(--surface-divider)] text-slate-600 dark:text-slate-300">
                <th className="py-2 text-start font-medium">{t.historyMetricCol}</th>
                {compareSessions.map((ses) => (
                  <th key={ses.id} className="py-2 text-start font-mono font-bold text-slate-900 dark:text-white">
                    {ses.id} ({ses.agent})
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[
                {
                  label: t.historyDurationCol,
                  render: (s: HistoricalSessionRecord) => `${s.durationMinutes} ${t.minutesUnit}`,
                },
                {
                  label: t.historyWaitCol,
                  render: (s: HistoricalSessionRecord) =>
                    s.waitMinutes !== null ? `${s.waitMinutes} ${t.minutesUnit}` : '—',
                },
                {
                  label: t.totalTokens,
                  render: (s: HistoricalSessionRecord) => formatInteger(s.tokensTotal, numLocale),
                },
                {
                  label: t.totalCost,
                  render: (s: HistoricalSessionRecord) => formatUsd(s.costUsd),
                },
                {
                  label: t.metricContextPeak,
                  render: (s: HistoricalSessionRecord) =>
                    s.contextPeakPct !== null ? `${s.contextPeakPct}%` : '—',
                },
                {
                  label: t.historyCompactionsCol,
                  render: (s: HistoricalSessionRecord) =>
                    s.compactions !== null ? String(s.compactions) : '—',
                },
                {
                  label: t.historyToolCallsCol,
                  render: (s: HistoricalSessionRecord) =>
                    s.toolCallsCount !== null ? String(s.toolCallsCount) : '—',
                },
                {
                  label: t.historyOutcomeCol,
                  render: (s: HistoricalSessionRecord) => s.outcome,
                },
              ].map((row) => (
                <tr key={row.label} className="border-b border-[var(--surface-divider)]/60">
                  <td className="py-2 font-medium text-slate-700 dark:text-slate-200">
                    {row.label}
                  </td>
                  {compareSessions.map((ses, idx) => {
                    const baseline = compareSessions[0];
                    const deltas =
                      idx > 0 && baseline ? computeSessionCompareDeltas(baseline, ses) : null;
                    let deltaHint: string | null = null;
                    if (deltas) {
                      if (row.label === t.totalTokens) {
                        deltaHint = `${deltas.tokensDelta >= 0 ? '+' : ''}${formatInteger(deltas.tokensDelta, numLocale)}`;
                      } else if (row.label === t.totalCost && deltas.costUsdDelta !== null) {
                        deltaHint = `${deltas.costUsdDelta >= 0 ? '+' : ''}$${deltas.costUsdDelta.toFixed(2)}`;
                      } else if (row.label === t.historyDurationCol) {
                        deltaHint = `${deltas.durationMinutesDelta >= 0 ? '+' : ''}${deltas.durationMinutesDelta}m`;
                      } else if (row.label === t.metricContextPeak && deltas.contextPeakPctDelta !== null) {
                        deltaHint = `${deltas.contextPeakPctDelta >= 0 ? '+' : ''}${deltas.contextPeakPctDelta}%`;
                      }
                    }
                    return (
                      <td key={ses.id} className="py-2 font-mono text-slate-900 dark:text-white">
                        <span>{row.render(ses)}</span>
                        {idx === 0 && row.label === t.totalTokens && (
                          <span className="ms-1.5 text-[10px] text-indigo-700 dark:text-indigo-300">
                            ({t.historyCompareDeltaBaseline})
                          </span>
                        )}
                        {deltaHint && (
                          <span className="ms-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                            ({deltaHint})
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </GlassCard>

      {/* Changes View + Config Health Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Changes View */}
        {changes && (
          <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <GitPullRequest className="h-5 w-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <span>{t.changesViewTitle}</span>
              </h3>
              {changes.prNumber && (
                <StatusCapsule tone="running" label={`PR ${changes.prNumber}`} />
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl p-3 border border-[var(--surface-divider)] flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                  <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.changesBranchLabel}</span>
                </span>
                <span className="font-mono font-bold text-slate-900 dark:text-white truncate">
                  {changes.branch}
                </span>
              </div>
              <div className="rounded-xl p-3 border border-[var(--surface-divider)] flex items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-300">
                  {t.changesUncommittedLabel}
                </span>
                <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                  {changes.uncommittedFiles} (+{changes.addedLines} / -{changes.deletedLines})
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                {t.changesCommitsTitle}
              </h4>
              <ul className="flex flex-col gap-1.5">
                {changes.recentCommits.map((cm) => (
                  <li
                    key={cm.hash}
                    className="rounded-lg p-2.5 border border-[var(--surface-divider)] flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <GitCommit className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                      <span className="font-mono text-indigo-700 dark:text-indigo-300 shrink-0">
                        {cm.hash}
                      </span>
                      <span className="truncate text-slate-900 dark:text-white">{cm.message}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                      {cm.time}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-[var(--surface-divider)]">
              <h4 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                {t.changesCiTitle}
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {changes.ciChecks.map((ck) => {
                  const statusLabel =
                    ck.status === 'pass'
                      ? t.ciStatusPass
                      : ck.status === 'warn'
                        ? t.ciStatusWarn
                        : ck.status === 'fail'
                          ? t.ciStatusFail
                          : t.ciStatusPending;
                  const tone =
                    ck.status === 'pass'
                      ? 'verified'
                      : ck.status === 'warn'
                        ? 'unverified'
                        : ck.status === 'fail'
                          ? 'error'
                          : 'running';
                  return (
                    <div
                      key={ck.name}
                      className="rounded-xl p-2.5 border border-[var(--surface-divider)] flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="font-mono truncate text-slate-900 dark:text-white">
                        {ck.name}
                      </span>
                      <StatusCapsule tone={tone} label={statusLabel} />
                    </div>
                  );
                })}
              </div>
            </div>
          </GlassCard>
        )}

        {/* Config Health Panel */}
        <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Wrench className="h-5 w-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <span>{t.configHealthTitle}</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t.configHealthSubtitle}
              </p>
            </div>
            <StatusCapsule
              tone={
                healthSummary.overallStatus === 'pass'
                  ? 'verified'
                  : healthSummary.overallStatus === 'warn'
                    ? 'unverified'
                    : 'error'
              }
              label={`${healthSummary.passCount}/${healthSummary.total} ${t.configStatusPass}`}
            />
          </div>

          <div className="flex flex-col gap-2.5">
            {configChecks.length === 0 && (
              <p className="rounded-xl border border-dashed border-[var(--glass-rim-subtle)] p-4 text-xs text-slate-600 dark:text-slate-300">
                {t.configHealthEmpty}
              </p>
            )}
            {configChecks.map((check) => {
              const label = configLabelMap[check.id];
              const statusLabel =
                check.status === 'pass'
                  ? t.configStatusPass
                  : check.status === 'warn'
                    ? t.configStatusWarn
                    : t.configStatusFail;
              const Icon =
                check.status === 'pass'
                  ? CheckCircle2
                  : check.status === 'warn'
                    ? AlertTriangle
                    : XCircle;
              const toneColor =
                check.status === 'pass'
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : check.status === 'warn'
                    ? 'text-amber-700 dark:text-amber-300'
                    : 'text-red-700 dark:text-red-300';

              return (
                <div
                  key={check.id}
                  className="rounded-xl p-3.5 border border-[var(--surface-divider)] flex flex-col gap-1.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                      <span>{label}</span>
                    </span>
                    <div className="flex items-center gap-2 font-mono">
                      {check.latencyMs !== null && (
                        <span className="text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {check.latencyMs}ms
                        </span>
                      )}
                      <span className={`inline-flex items-center gap-1 font-bold ${toneColor}`}>
                        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>{statusLabel}</span>
                      </span>
                    </div>
                  </div>
                  <p className="text-xs leading-5 text-slate-700 dark:text-slate-200">
                    {isRtl ? check.detailHe : check.detailEn}
                  </p>
                  {check.lastCheckedAt && (
                    <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {t.configLastCheckedLabel}: {check.lastCheckedAt.slice(11, 19)} UTC
                    </span>
                  )}
                  {check.status !== 'pass' && (
                    <p className="text-[11px] leading-4 text-amber-900 dark:text-amber-200">
                      <strong>{t.configRemediationLabel}:</strong>{' '}
                      {isRtl ? check.remediationHe : check.remediationEn}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
