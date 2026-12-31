import {useState} from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Cpu,
  Database,
  GitBranch,
  HardDrive,
  Info,
  Lock,
  PauseCircle,
  Server,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {
  AgentDeckSnapshot,
  AgentSession,
  DeckCard,
  ProgressEvent,
  ProgressEventType,
} from '../types/snapshot.ts';
import {formatInteger, formatMinutes, formatMissing, formatUsd} from '../lib/format.ts';
import {
  getHostDisplayName,
  getSourceToolLabel,
  getStaleHosts,
  summarizeByTool,
} from '../lib/multiAdapterHosts.ts';
import {
  deriveLaneIds,
  deriveQueueCountsFromCards,
  deriveSnapshotLaneCounts,
  getLaneDisplayLabel,
  isLaneStuck,
} from '../lib/queueCounts.ts';
import {countTodayFailures} from '../lib/failures.ts';
import {
  LESSONS,
  getLessonFix,
  getLessonPreventionRule,
  getLessonRootCause,
  getLessonTitle,
} from '../data/lessons.ts';
import {
  AnimatedNumber,
  GlassCard,
  LiquidProgressBar,
  StatusCapsule,
  TokenStreamPulses,
} from '../components/GlassPrimitives.tsx';
import {AgentCommMap} from '../components/AgentCommMap.tsx';
import {ModelTag} from '../components/ModelTag.tsx';
import {LaneBadge} from '../components/LaneFrame.tsx';
import {getLaneFrameClass, getLaneVisualKind} from '../lib/laneVisuals.ts';

interface OverviewScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  onSelectCard: (card: DeckCard) => void;
  onSelectSession: (session: AgentSession) => void;
  onCopy: (text: string) => void;
  t: TranslationDict;
}

export const MAX_COLLAPSED_ALERTS = 3;

export function getVisibleAlerts<T>(alerts: T[], expanded: boolean): T[] {
  return expanded ? alerts : alerts.slice(0, MAX_COLLAPSED_ALERTS);
}

// Localized label for a bridge progress event type.
export function getProgressEventTypeLabel(type: ProgressEventType, t: TranslationDict): string {
  switch (type) {
    case 'card_started':
      return t.progressEventStarted;
    case 'card_done':
      return t.progressEventDone;
    case 'card_failed':
      return t.progressEventFailed;
    case 'card_stuck':
      return t.progressEventStuck;
    case 'queue_empty':
      return t.progressEventQueueEmpty;
    case 'stop':
      return t.progressEventStop;
    case 'disconnect':
      return t.progressEventDisconnect;
    default:
      return String(type);
  }
}

function formatProgressTime(at: string | null): string {
  if (!at) return '—';
  const ms = Date.parse(at);
  if (!Number.isFinite(ms)) return at;
  return new Date(ms).toISOString().slice(11, 19);
}

function progressTypeBadgeClass(type: ProgressEventType): string {
  if (type === 'card_done') return 'bg-emerald-500/15 border-emerald-500/40 text-emerald-900 dark:text-emerald-100';
  if (type === 'card_failed') return 'bg-red-500/15 border-red-500/40 text-red-900 dark:text-red-100';
  if (type === 'card_stuck' || type === 'stop' || type === 'disconnect') {
    return 'bg-amber-500/15 border-amber-500/40 text-amber-950 dark:text-amber-100';
  }
  return 'bg-indigo-500/15 border-indigo-500/35 text-indigo-900 dark:text-indigo-100';
}

function progressEventDetail(event: ProgressEvent, t: TranslationDict): string | null {
  const parts: string[] = [];
  if (event.reason) parts.push(`${t.progressEventReasonLabel}: ${event.reason}`);
  if (event.classification) parts.push(event.classification);
  if (event.resolution) parts.push(event.resolution);
  if (typeof event.waitedMs === 'number' && Number.isFinite(event.waitedMs)) {
    parts.push(`${Math.round(event.waitedMs / 1000)}${t.secondsUnit}`);
  }
  if (event.blockedBy?.cardId) parts.push(event.blockedBy.cardId);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function OverviewScreen({
  snapshot,
  locale,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  onSelectCard,
  onSelectSession,
  onCopy,
  t,
}: OverviewScreenProps) {
  const {health, cards, sessions, alerts, totals} = snapshot;
  const [alertsExpanded, setAlertsExpanded] = useState(false);
  const visibleAlerts = getVisibleAlerts(alerts, alertsExpanded);
  const hasMoreAlerts = alerts.length > MAX_COLLAPSED_ALERTS;
  const overviewIsEmpty = cards.length === 0 && sessions.length === 0;
  const numLocale = locale === 'he' ? 'he-IL' : 'en-US';
  const queueCounts = deriveQueueCountsFromCards(cards);
  const laneCounts = deriveSnapshotLaneCounts(snapshot);
  const laneIds = deriveLaneIds(snapshot);
  const failuresToday = countTodayFailures(snapshot);
  const isStale = health.stale;
  const streamActive = !isStale && !animationsPaused && !reducedMotion && !reducedQuality;

  const runningCard = cards.find((c) => c.status === 'running') ?? null;
  const parkedCards = cards.filter((c) => c.status === 'parked');
  const waitingCards = cards.filter((c) => c.status === 'waiting');
  const verifiedCard = cards.find(
    (c) => c.status === 'done' && c.verification?.status === 'verified'
  );
  const unverifiedCard = cards.find(
    (c) => c.status === 'done' && c.verification?.status === 'unverified'
  );

  const mainSession = sessions.find((s) => s.parentId === null) ?? null;
  const subagents = sessions.filter((s) => s.parentId !== null);

  const toolSummary = summarizeByTool(snapshot);
  const hosts = snapshot.hosts ?? [];
  const staleHosts = getStaleHosts(snapshot);
  const diag = snapshot.collectorDiagnostics;
  const progressEvents: ProgressEvent[] = snapshot.progressEvents ?? [];
  const bridgeHeartbeat = snapshot.bridgeHeartbeat ?? null;

  const runningActiveTokens = runningCard?.tokens
    ? (runningCard.tokens.input ?? 0) +
      (runningCard.tokens.output ?? 0) +
      (runningCard.tokens.reasoning ?? 0)
    : 0;

  return (
    <div className="grid grid-cols-4 lg:grid-cols-12 gap-4 lg:gap-6">
      {/* Row 1: Health Strip & Always-Visible Queue Counts (Done/Total) */}
      <GlassCard className="col-span-4 lg:col-span-12 p-4 sm:p-5" data-overview-health="true">
        <div className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
          {/* System Health Signals */}
          <div className="flex flex-wrap items-center gap-3 sm:gap-4">
            <StatusCapsule
              tone={health.hostReachable ? 'verified' : 'error'}
              label={`${t.healthHost}: ${
                health.hostReachable ? t.healthHostReachable : t.healthHostUnreachable
              }`}
              stale={isStale}
            />

            <div className="flex items-center gap-2 text-xs leading-4 text-slate-700 dark:text-slate-200">
              <Server className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
              <span>{t.healthOpenCodeVersion}:</span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatMissing(health.opencodeVersion)}
              </span>
            </div>

            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>

            <StatusCapsule
              tone={health.stopPresent ? 'error' : 'neutral'}
              label={`${t.healthStopFile}: ${
                health.stopPresent ? t.healthStopPresent : t.healthStopAbsent
              }`}
              stale={isStale}
            />
          </div>

          {/* Queue Counts Done / Total Always Visible */}
          <div className="flex flex-wrap items-center gap-4 sm:gap-6 pt-3 xl:pt-0 border-t xl:border-t-0 border-[var(--surface-divider)]">
            <div className="flex items-baseline gap-2">
              <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                {t.queueDoneTotal}
              </span>
              <span className="text-lg leading-7 font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                <AnimatedNumber value={queueCounts.doneToday} />/
                <AnimatedNumber value={queueCounts.totalToday} />
              </span>
            </div>

            <div className="flex items-center gap-4 text-xs leading-4">
              <span className="text-slate-700 dark:text-slate-200 tabular-nums">
                {t.queueRunning}:{' '}
                <strong className="font-bold text-indigo-700 dark:text-indigo-300">
                  {queueCounts.running}
                </strong>
              </span>
              <span className="text-slate-700 dark:text-slate-200 tabular-nums">
                {t.queueWaiting}: <strong className="font-bold">{queueCounts.waiting}</strong>
              </span>
              <span className="text-amber-800 dark:text-amber-300 tabular-nums">
                {t.queueParked}: <strong className="font-bold">{queueCounts.parked}</strong>
              </span>
              <span className="text-emerald-800 dark:text-emerald-300 tabular-nums">
                {t.queueDoneToday}: <strong className="font-bold">{queueCounts.doneToday}</strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs leading-4">
              <span className="text-slate-600 dark:text-slate-300">{t.laneCountsLabel}:</span>
              {laneIds.map((lane) => {
                const counts = laneCounts[lane];
                const stuck = isLaneStuck(snapshot, lane);
                return (
                  <span key={lane} className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 border border-cyan-500/30 text-[11px] font-medium text-cyan-950 dark:text-cyan-100">
                      {getLaneDisplayLabel(lane, t)}
                    </span>
                    <span className="font-mono tabular-nums font-bold">
                      {counts.doneToday}/{counts.totalToday}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400">
                      ({t.queueRunning} {counts.running} · {t.queueWaiting} {counts.waiting})
                    </span>
                    {stuck && (
                      <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/35 text-[11px] font-bold text-red-900 dark:text-red-200">
                        {t.laneStuckLabel}
                      </span>
                    )}
                  </span>
                );
              })}
              <span className="inline-flex items-center gap-1.5 font-medium text-red-900 dark:text-red-200">
                {t.failuresTodayLabel}:{' '}
                <strong className="font-mono tabular-nums">{failuresToday}</strong>
              </span>
            </div>
          </div>
        </div>
      </GlassCard>

      {overviewIsEmpty && (
        <GlassCard
          className="col-span-4 lg:col-span-12 p-4 sm:p-5"
          data-overview-empty="true"
        >
          <div role="status" className="flex items-start gap-3">
            <Info className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="min-w-0">
              <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {t.overviewEmptyTitle}
              </p>
              <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                {t.overviewEmptyDesc}
              </p>
            </div>
          </div>
        </GlassCard>
      )}

      {/* Row 2 Start: Primary Focal Anchor — Now Running Card (8 cols) */}
      <GlassCard
        interactive
        running={Boolean(runningCard) && !isStale && !animationsPaused}
        thinking={Boolean(runningCard) && !isStale && !animationsPaused}
        data-card-lane-kind={runningCard ? getLaneVisualKind(runningCard.lane) : undefined}
        data-lane-frame={runningCard ? getLaneVisualKind(runningCard.lane) : undefined}
        className={`col-span-4 lg:col-span-8 p-4 sm:p-5 flex flex-col gap-4 ${runningCard ? getLaneFrameClass(runningCard.lane) : ''}`}
      >
        {runningCard ? (
          <>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex flex-col gap-2 min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <StatusCapsule
                    tone="running"
                    label={t.nowRunningTitle}
                    stale={isStale || animationsPaused}
                  />
                  <TokenStreamPulses active={streamActive} />
                  <div className="flex flex-wrap items-center gap-2 text-xs leading-4 text-slate-600 dark:text-slate-300">
                    <span>{formatMissing(runningCard.project)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatMissing(runningCard.agent)}</span>
                    <span aria-hidden="true">·</span>
                    <ModelTag model={runningCard.model} t={t} />
                    <span aria-hidden="true">·</span>
                    <span className="px-2 py-0.5 rounded-md bg-indigo-500/12 border border-[var(--glass-rim-subtle)] font-mono text-[11px] text-indigo-900 dark:text-indigo-200">
                      {getSourceToolLabel(runningCard.sourceTool, locale)}
                    </span>
                    <LaneBadge lane={runningCard.lane} t={t} />
                    {runningCard.hostId && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-500/10 border border-[var(--surface-divider)] font-mono text-[11px] text-slate-700 dark:text-slate-200">
                        {getHostDisplayName(snapshot, runningCard.hostId)}
                      </span>
                    )}
                  </div>
                </div>
                <h2 className="text-xl leading-7 sm:text-2xl sm:leading-8 font-bold text-slate-900 dark:text-white text-balance">
                  {runningCard.title}
                </h2>
                <p className="text-sm leading-5 text-slate-700 dark:text-slate-200 flex items-center gap-2">
                  <Terminal className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
                  <span>
                    <span className="text-slate-500 dark:text-slate-400">{t.currentStep}: </span>
                    <strong className="font-medium">
                      {formatMissing(runningCard.currentStep)}
                    </strong>
                  </span>
                </p>
              </div>

              <button
                type="button"
                onClick={() => onSelectCard(runningCard)}
                className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-[0.98] transition whitespace-nowrap shrink-0 shadow-sm"
              >
                <span>{t.inspectCard}</span>
                <ArrowUpRight className="h-4 w-4 rtl:-scale-x-100" />
              </button>
            </div>

            {/* Elapsed, Cost & Liquid Budget Progress Bars */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[var(--surface-divider)]">
              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs leading-4">
                  <span className="text-slate-600 dark:text-slate-300">{t.elapsedLabel}</span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatMinutes(runningCard.elapsedMinutes, t.minutesUnit)} /{' '}
                    {formatMissing(runningCard.budget?.maxMinutes)} {t.minutesUnit}
                  </span>
                </div>
                <LiquidProgressBar
                  value={runningCard.elapsedMinutes ?? 0}
                  max={runningCard.budget?.maxMinutes ?? 45}
                  tone="indigo"
                  ariaLabel={t.elapsedLabel}
                />
              </div>

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between text-xs leading-4">
                  <span className="text-slate-600 dark:text-slate-300">{t.tokensUsedBudget}</span>
                  <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                    {formatInteger(runningActiveTokens)} /{' '}
                    {formatInteger(runningCard.budget?.maxTokens)}
                  </span>
                </div>
                <LiquidProgressBar
                  value={runningActiveTokens}
                  max={runningCard.budget?.maxTokens ?? 250000}
                  tone="cyan"
                  ariaLabel={t.tokensUsedBudget}
                />
              </div>
            </div>

            {/* Exact Token Breakdown & Cost */}
            <div className="grid grid-cols-3 sm:grid-cols-5 gap-3 pt-3 border-t border-[var(--surface-divider)]">
              <div>
                <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                  {t.tokensInput}
                </span>
                <span className="text-base leading-6 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {runningCard.tokens?.input !== null && runningCard.tokens?.input !== undefined ? (
                    <AnimatedNumber value={runningCard.tokens.input} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div>
                <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                  {t.tokensOutput}
                </span>
                <span className="text-base leading-6 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {runningCard.tokens?.output !== null && runningCard.tokens?.output !== undefined ? (
                    <AnimatedNumber value={runningCard.tokens.output} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div>
                <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                  {t.tokensReasoning}
                </span>
                <span className="text-base leading-6 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {runningCard.tokens?.reasoning !== null &&
                  runningCard.tokens?.reasoning !== undefined ? (
                    <AnimatedNumber value={runningCard.tokens.reasoning} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div>
                <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                  {t.tokensCacheRead}
                </span>
                <span className="text-base leading-6 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {runningCard.tokens?.cacheRead !== null &&
                  runningCard.tokens?.cacheRead !== undefined ? (
                    <AnimatedNumber value={runningCard.tokens.cacheRead} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
              <div>
                <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 block">
                  {t.costLabel}
                </span>
                <span className="text-base leading-6 font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                  {runningCard.costUsd !== null && runningCard.costUsd !== undefined ? (
                    <AnimatedNumber value={runningCard.costUsd} formatter={(v) => formatUsd(v)} />
                  ) : (
                    '—'
                  )}
                </span>
              </div>
            </div>
          </>
        ) : (
          <div
            data-overview-empty-state="running"
            className="flex flex-col items-center justify-center gap-1.5 py-4 text-center"
          >
            <CheckCircle2 className="h-6 w-6 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
              {t.noRunningCard}
            </p>
            <p className="text-xs leading-4 text-slate-600 dark:text-slate-300 max-w-md">
              {t.noRunningCardDesc}
            </p>
          </div>
        )}
      </GlassCard>

      {/* Row 2 End: Compact Active Alerts (max 3 collapsed, expandable) */}
      <GlassCard
        className="col-span-4 lg:col-span-4 p-4 sm:p-5 flex flex-col gap-3"
        data-overview-alerts="true"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
              {t.alertsTitle}
            </h2>
            <span
              data-overview-alert-count={alerts.length}
              className="px-2 py-0.5 rounded-full text-xs leading-4 font-mono font-bold tabular-nums bg-amber-500/15 border border-amber-500/35 text-amber-950 dark:text-amber-100"
            >
              {alerts.length}
            </span>
          </div>
          {hasMoreAlerts && (
            <button
              type="button"
              onClick={() => setAlertsExpanded((prev) => !prev)}
              aria-expanded={alertsExpanded}
              aria-controls="overview-alerts-list"
              data-overview-alerts-toggle="true"
              className="min-h-[44px] -my-2 px-2 inline-flex items-center gap-1 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition shrink-0"
            >
              <span>
                {alertsExpanded
                  ? t.collapseAlerts
                  : t.showAllAlerts.replace('{count}', String(alerts.length))}
              </span>
              {alertsExpanded ? (
                <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {alerts.length === 0 ? (
          <div
            data-overview-empty-state="alerts"
            className="flex flex-col items-center justify-center gap-1.5 py-5 text-center"
          >
            <ShieldCheck className="h-5 w-5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
            <p className="text-sm leading-5 font-medium text-slate-700 dark:text-slate-200">
              {t.noAlerts}
            </p>
          </div>
        ) : (
          <div
            id="overview-alerts-list"
            data-alerts-expanded={alertsExpanded ? 'true' : 'false'}
            tabIndex={alertsExpanded ? 0 : -1}
            className={[
              'flex flex-col gap-2 rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-600',
              alertsExpanded ? 'max-h-[320px] overflow-y-auto pe-1' : '',
            ].join(' ')}
          >
            {visibleAlerts.map((alert) => {
              const titleText =
                alert.kind === 'parked-decision'
                  ? t.alertParkedTitle
                  : alert.kind === 'waiting-stuck'
                    ? t.alertWaitingTitle
                    : t.alertUnverifiedTitle;
              const targetCard = cards.find((c) => c.id === alert.cardId) ?? null;

              return (
                <div
                  key={alert.id}
                  data-overview-alert={alert.id}
                  className="rounded-lg px-3 py-2 bg-amber-500/10 border border-amber-500/35 flex items-start gap-2"
                >
                  <AlertTriangle
                    className="h-4 w-4 mt-0.5 text-amber-700 dark:text-amber-300 shrink-0"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                    <span className="text-xs leading-4 font-bold text-amber-950 dark:text-amber-100 truncate">
                      {titleText}
                    </span>
                    {alert.cardTitle && (
                      <button
                        type="button"
                        onClick={() => targetCard && onSelectCard(targetCard)}
                        className="text-start text-xs leading-4 font-medium text-slate-900 dark:text-white hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600 rounded truncate"
                      >
                        {alert.cardTitle}
                      </button>
                    )}
                    <p className="text-[11px] leading-4 text-slate-700 dark:text-slate-200 line-clamp-2">
                      {formatMissing(alert.detail)}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCopy(alert.copyText)}
                    aria-label={t.copyAlert}
                    title={t.copyAlert}
                    className="min-h-[44px] min-w-[44px] -m-2 inline-flex items-center justify-center rounded-lg text-amber-900 dark:text-amber-200 hover:bg-amber-500/15 focus-visible:outline-2 focus-visible:outline-indigo-600 transition shrink-0"
                  >
                    <Copy className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Row 2.5: Live Agent Communication Map (12 cols) */}
      <div className="col-span-4 lg:col-span-12" data-overview-comm-map="true">
        <AgentCommMap
          snapshot={snapshot}
          animationsPaused={animationsPaused}
          reducedMotion={reducedMotion}
          reducedQuality={reducedQuality}
          onSelectSession={onSelectSession}
          t={t}
        />
      </div>

      {/* Live progress event log + bridge heartbeat (Card 19) */}
      <GlassCard
        className="col-span-4 lg:col-span-12 p-4 sm:p-5 flex flex-col gap-4"
        data-progress-events="true"
        role="region"
        aria-label={t.progressEventsAriaLabel}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <Terminal className="h-5 w-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
                {t.progressEventsTitle}
              </h2>
              <span
                data-progress-events-count={progressEvents.length}
                className="px-2 py-0.5 rounded-full text-xs leading-4 font-mono font-bold tabular-nums bg-indigo-500/15 border border-indigo-500/35 text-indigo-900 dark:text-indigo-100"
              >
                {progressEvents.length}
              </span>
            </div>
            <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.progressEventsSubtitle}
            </p>
          </div>
          <div
            data-bridge-heartbeat={bridgeHeartbeat ? (bridgeHeartbeat.alive ? 'alive' : 'stale') : 'missing'}
            role="status"
            aria-live="polite"
            aria-label={t.progressHeartbeatLabel}
            className={[
              'inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs leading-4 font-bold border',
              bridgeHeartbeat
                ? bridgeHeartbeat.alive
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-900 dark:text-emerald-100'
                  : 'bg-amber-500/15 border-amber-500/40 text-amber-950 dark:text-amber-100'
                : 'bg-slate-500/10 border-[var(--surface-divider)] text-slate-600 dark:text-slate-300',
            ].join(' ')}
          >
            <span>
              {t.progressHeartbeatLabel}:{' '}
              {bridgeHeartbeat
                ? bridgeHeartbeat.alive
                  ? t.progressHeartbeatAlive
                  : t.progressHeartbeatStale
                : t.progressHeartbeatMissing}
            </span>
            {bridgeHeartbeat && (
              <span className="font-mono tabular-nums">
                {bridgeHeartbeat.ageSec}
                {t.secondsUnit}
              </span>
            )}
          </div>
        </div>

        {progressEvents.length === 0 ? (
          <div
            data-progress-events-empty="true"
            className="rounded-xl p-4 border border-[var(--surface-divider)] text-center text-sm leading-5 text-slate-600 dark:text-slate-300"
          >
            {t.progressEventsEmpty}
          </div>
        ) : (
          <ul
            aria-label={t.progressEventsAriaLabel}
            className="grid grid-cols-1 lg:grid-cols-2 gap-3 list-none p-0 m-0"
          >
            {progressEvents.map((event) => {
              const typeLabel = getProgressEventTypeLabel(event.type, t);
              const detail = progressEventDetail(event, t);
              return (
                <li
                  key={event.id}
                  data-progress-event={event.id}
                  data-event-type={event.type}
                  className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-col gap-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        data-event-type-label={event.type}
                        className={[
                          'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] leading-4 font-bold border',
                          progressTypeBadgeClass(event.type),
                        ].join(' ')}
                      >
                        {typeLabel}
                      </span>
                      {event.cardId && (
                        <span className="text-xs leading-4 font-mono text-slate-800 dark:text-slate-100">
                          {t.progressEventCardLabel}: {event.cardId}
                        </span>
                      )}
                      {event.lane && (
                        <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                          {t.progressEventLaneLabel}: {getLaneDisplayLabel(event.lane, t)}
                        </span>
                      )}
                    </div>
                    <time
                      dateTime={event.at ?? undefined}
                      className="text-[11px] leading-4 font-mono tabular-nums text-slate-500 dark:text-slate-400"
                    >
                      {formatProgressTime(event.at)}
                    </time>
                  </div>
                  {detail && (
                    <p className="text-xs leading-4 text-slate-600 dark:text-slate-300 m-0 break-words">
                      {detail}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </GlassCard>

      {/* Row 3 Start: Queue, Parked Decision & Verified/Unverified Outcomes (7 cols) */}
      <GlassCard className="col-span-4 lg:col-span-7 p-5 sm:p-6 flex flex-col gap-5">
        <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
          {t.recentOutcomesTitle}
        </h2>

        {/* Highlighted Outcomes: Parked Decision, Done Verified (442/442), Done Unverified (Amber) */}
        <div className="flex flex-col gap-3">
          {parkedCards.map((card) => (
            <button
              key={card.id}
              type="button"
              onClick={() => onSelectCard(card)}
              className="w-full text-start rounded-xl p-4 border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/15 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusCapsule tone="parked" label={t.parkedDecisionPreview} stale={isStale} />
                <span className="text-xs leading-4 font-mono text-slate-600 dark:text-slate-300">
                  {formatMissing(card.project)} · {formatMissing(card.agent)}
                </span>
              </div>
              <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {card.title}
              </p>
              <p className="text-xs leading-4 text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                <PauseCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{formatMissing(card.decisionPrompt)}</span>
              </p>
            </button>
          ))}

          {verifiedCard && (
            <button
              key={verifiedCard.id}
              type="button"
              onClick={() => onSelectCard(verifiedCard)}
              className="w-full text-start rounded-xl p-4 border border-emerald-600/25 bg-emerald-500/10 hover:bg-emerald-500/15 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusCapsule tone="verified" label={t.verifiedDone} stale={isStale} />
                <span className="text-xs leading-4 font-mono tabular-nums text-emerald-900 dark:text-emerald-200 font-bold">
                  {verifiedCard.verification?.testsPassed ?? '—'}/
                  {verifiedCard.verification?.testsTotal ?? '—'}
                </span>
              </div>
              <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {verifiedCard.title}
              </p>
              <p className="text-xs leading-4 font-mono text-emerald-950 dark:text-emerald-100 flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>{formatMissing(verifiedCard.verification?.evidence)}</span>
              </p>
            </button>
          )}

          {unverifiedCard && (
            <button
              key={unverifiedCard.id}
              type="button"
              onClick={() => onSelectCard(unverifiedCard)}
              className="w-full text-start rounded-xl p-4 border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/15 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusCapsule tone="unverified" label={t.unverifiedDone} stale={isStale} />
                <span className="text-xs leading-4 font-mono text-amber-900 dark:text-amber-200 inline-flex flex-wrap items-center gap-1.5">
                  <span>{formatMissing(unverifiedCard.project)}</span>
                  <span aria-hidden="true">·</span>
                  <ModelTag model={unverifiedCard.model} t={t} />
                </span>
              </div>
              <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {unverifiedCard.title}
              </p>
              <p className="text-xs leading-4 text-amber-950 dark:text-amber-100 flex items-center gap-1.5">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{unverifiedCard.verification?.evidence ?? t.missingEvidence}</span>
              </p>
            </button>
          )}
        </div>

        {parkedCards.length === 0 && !verifiedCard && !unverifiedCard && (
          <div
            data-overview-empty-state="outcomes"
            className="rounded-xl p-4 border border-[var(--surface-divider)] text-center text-sm leading-5 text-slate-600 dark:text-slate-300"
          >
            {t.noOutcomes}
          </div>
        )}

        {/* Waiting Queue List */}
        <div className="pt-3 border-t border-[var(--surface-divider)] flex flex-col gap-2">
          <div className="flex items-center justify-between text-xs leading-4 text-slate-600 dark:text-slate-300">
            <span className="font-bold">{t.waitingQueuePreview}</span>
            <span className="font-mono tabular-nums">{waitingCards.length}</span>
          </div>
          {waitingCards.length === 0 ? (
            <div
              data-overview-empty-state="waiting"
              className="py-3 text-center text-sm leading-5 text-slate-600 dark:text-slate-300"
            >
              {t.noWaitingCards}
            </div>
          ) : (
          <div className="divide-y divide-[var(--surface-divider)]">
            {waitingCards.map((card) => (
              <button
                key={card.id}
                type="button"
                onClick={() => onSelectCard(card)}
                className="w-full min-h-[44px] py-2.5 px-2 text-start hover:bg-indigo-500/5 rounded-lg focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <p className="text-sm leading-5 font-medium text-slate-900 dark:text-slate-100 truncate">
                    {card.title}
                  </p>
                  <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
                    {formatMissing(card.project)} · {formatMissing(card.agent)} ·{' '}
                    <ModelTag model={card.model} t={t} /> ·{' '}
                    <span className="font-mono text-indigo-700 dark:text-indigo-300">
                      {getSourceToolLabel(card.sourceTool, locale)}
                    </span>
                    {card.hostId ? ` · ${getHostDisplayName(snapshot, card.hostId)}` : ''}
                  </p>
                </div>
                <span className="text-xs leading-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 shrink-0">
                  {formatUsd(card.costUsd)}
                </span>
              </button>
            ))}
          </div>
          )}
        </div>
      </GlassCard>

      {/* Row 3 End: Sessions Tree & Today / 7-Day Totals (5 cols) */}
      <div className="col-span-4 lg:col-span-5 flex flex-col gap-4 lg:gap-6">
        <GlassCard className="p-5 sm:p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
              {t.sessionsPreviewTitle}
            </h2>
            <GitBranch className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
          </div>

          {!mainSession ? (
            <div
              data-overview-empty-state="sessions"
              className="flex flex-col items-center justify-center gap-1.5 py-4 text-center"
            >
              <GitBranch className="h-5 w-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
              <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                {t.noOverviewSessionsTitle}
              </p>
              <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                {t.noOverviewSessionsDesc}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs leading-4 font-bold text-indigo-800 dark:text-indigo-200">
                    {t.mainSession} · <span className="font-mono">{mainSession.id}</span>
                  </span>
                  <span className="text-xs leading-4 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                    {t.contextPercent}: {formatMissing(mainSession.contextPercent)}%
                  </span>
                </div>
                <LiquidProgressBar
                  value={mainSession.contextPercent ?? 0}
                  max={100}
                  tone="indigo"
                  ariaLabel={mainSession.id}
                />
                <p className="text-xs leading-4 font-mono text-slate-600 dark:text-slate-300 truncate">
                  {t.lastTool}: {formatMissing(mainSession.lastTool)}
                </p>
              </div>

              {subagents.length === 0 && (
                <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
                  {t.noSubagents}
                </p>
              )}
              <div className="flex flex-col gap-2 ps-4 border-s border-[var(--surface-divider)]">
                {subagents.map((sub) => (
                  <div
                    key={sub.id}
                    className="rounded-xl p-3 border border-[var(--surface-divider)] flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs leading-4 font-medium text-slate-800 dark:text-slate-100">
                        {t.subagent}: <strong>{formatMissing(sub.agent)}</strong>{' '}
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          ({sub.id})
                        </span>
                      </span>
                      <span className="text-xs leading-4 font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                        {formatMissing(sub.contextPercent)}%
                      </span>
                    </div>
                    <LiquidProgressBar
                      value={sub.contextPercent ?? 0}
                      max={100}
                      tone={(sub.contextPercent ?? 0) > 80 ? 'amber' : 'cyan'}
                      ariaLabel={sub.id}
                    />
                    <div className="flex items-center justify-between gap-2 text-xs leading-4 text-slate-600 dark:text-slate-300">
                      <span className="font-mono truncate">{formatMissing(sub.lastTool)}</span>
                      <span className="shrink-0 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                        {t.parentSession}: {formatMissing(sub.parentId)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </GlassCard>

        <GlassCard className="p-5 sm:p-6 flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-4">
            <div className="flex flex-col gap-1">
              <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
                {t.totalsTodayTitle}
              </span>
              <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                <AnimatedNumber value={totals.today.costUsd} formatter={(v) => formatUsd(v)} />
              </span>
              <span className="text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                <AnimatedNumber
                  value={totals.today.tokens}
                  formatter={(v) => formatInteger(Math.round(v), numLocale)}
                />{' '}
                {t.tokensUnit}
              </span>
              <span className="text-xs leading-4 tabular-nums text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                <CheckCircle2 className="h-3.5 w-3.5" />
                {totals.today.done}/{totals.today.total} {t.completedCards}
              </span>
            </div>

            <div className="flex flex-col gap-1 ps-4 border-s border-[var(--surface-divider)]">
              <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
                {t.totalsSevenDaysTitle}
              </span>
              <span className="text-2xl leading-8 font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                {formatUsd(totals.sevenDays.costUsd)}
              </span>
              <span className="text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {formatInteger(totals.sevenDays.tokens, numLocale)} {t.tokensUnit}
              </span>
              <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
                {t.sevenDayWindowTag} · {totals.sevenDays.daily.length}
                {t.daysShortUnit}
              </span>
            </div>
          </div>
        </GlassCard>
      </div>

      {/* Row 4: Collector Depth & Security Posture Strip (12 cols) */}
      {diag && (
        <GlassCard className="col-span-4 lg:col-span-12 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4 text-xs leading-4 text-slate-700 dark:text-slate-200">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Database className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.opencodeDbLabel}:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {diag.opencodeDbMode}
              </span>
            </span>
            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <Cpu className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.opencodeServeLabel}:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {diag.serveStatus}
              </span>
            </span>
            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 font-medium">
              <HardDrive className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.historyStoreLabel}:</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white">
                {diag.historyStoreType}
              </span>
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-emerald-600/30 bg-emerald-500/10 text-xs leading-4 font-medium text-emerald-950 dark:text-emerald-100">
            <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{t.securityPostureLocalOnly}</span>
          </div>
        </GlassCard>
      )}

      {/* Row 5: Multi-Tool Adapters (5 cols) + Hosts & Remote Servers (7 cols) */}
      <GlassCard className="col-span-4 lg:col-span-5 p-5 sm:p-6 flex flex-col gap-4">
        <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
          {t.multiToolOverviewTitle}
        </h2>
        <div className="grid grid-cols-2 gap-3">
          {toolSummary.map((row) => (
            <div
              key={row.tool}
              className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-col gap-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                  {getSourceToolLabel(row.tool, locale)}
                </span>
                <span className="font-mono text-sm leading-5 font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                  {row.totalCards}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] leading-4 text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                <span>
                  {t.queueRunning}: {row.running}
                </span>
                <span>·</span>
                <span>
                  {t.queueDoneToday}: {row.done}
                </span>
              </div>
            </div>
          ))}
        </div>
      </GlassCard>

      <GlassCard className="col-span-4 lg:col-span-7 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.multiHostOverviewTitle}
          </h2>
          <span className="text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {hosts.length}
          </span>
        </div>

        {staleHosts.length > 0 && (
          <div
            role="alert"
            className="rounded-xl p-3 border border-amber-500/45 bg-amber-500/10 flex items-center gap-2.5 text-xs leading-4 text-amber-950 dark:text-amber-100"
          >
            <AlertTriangle className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0" aria-hidden="true" />
            <span>
              <strong>{t.staleHostAlertTitle}:</strong>{' '}
              {staleHosts.map((h) => h.name).join(', ')} — {t.staleHostAlertDesc}
            </span>
          </div>
        )}

        {hosts.length === 0 ? (
          <div
            data-overview-empty-state="hosts"
            className="rounded-xl p-4 border border-[var(--surface-divider)] text-center text-sm leading-5 text-slate-600 dark:text-slate-300"
          >
            {t.noHosts}
          </div>
        ) : (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {hosts.map((host) => {
            const transportLabel =
              host.transport === 'localhost'
                ? t.hostTransportLocal
                : host.transport === 'tailscale'
                  ? t.hostTransportTailscale
                  : t.hostTransportPush;
            return (
              <div
                key={host.id}
                className={[
                  'rounded-xl p-3.5 border flex flex-col gap-2',
                  host.stale || !host.reachable
                    ? 'border-amber-500/45 bg-amber-500/10'
                    : 'border-[var(--surface-divider)] bg-indigo-500/5',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                    {host.name}
                  </span>
                  <StatusCapsule
                    tone={host.stale || !host.reachable ? 'unverified' : 'verified'}
                    label={transportLabel}
                    stale={host.stale}
                  />
                </div>
                <span className="font-mono text-[11px] leading-4 text-slate-600 dark:text-slate-300 truncate">
                  {formatMissing(host.endpointLabel)}
                </span>
                <div className="flex items-center justify-between text-[11px] leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span>
                    {t.hostHeartbeatLabel}: {host.lastHeartbeatAgeSec}
                    {t.secondsUnit}
                  </span>
                  <span>
                    {host.queueRunning}/{host.queueWaiting + host.queueRunning + host.queueParked}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
        )}
      </GlassCard>

      {/* Lessons learned from today's failures with automatic prevention status */}
      <GlassCard
        className="col-span-4 lg:col-span-12 p-4 sm:p-5 flex flex-col gap-4"
        data-overview-lessons="true"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
              {t.lessonsTitle}
            </h2>
            <span
              data-overview-lessons-count={LESSONS.length}
              className="px-2 py-0.5 rounded-full text-xs leading-4 font-mono font-bold tabular-nums bg-indigo-500/15 border border-indigo-500/35 text-indigo-900 dark:text-indigo-100"
            >
              {LESSONS.length}
            </span>
          </div>
          <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
            {t.lessonsSubtitle}
          </p>
        </div>

        <ul className="grid grid-cols-1 lg:grid-cols-2 gap-3 list-none p-0 m-0">
          {LESSONS.map((lesson) => {
            const enforced = lesson.preventionStatus === 'enforced';
            const statusLabel = enforced ? t.preventionEnforced : t.preventionActive;
            return (
              <li
                key={lesson.id}
                data-lesson-id={lesson.id}
                data-prevention-status={lesson.preventionStatus}
                data-prevention-rule={lesson.preventionRuleId}
                className="rounded-xl p-3.5 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-col gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                    {getLessonTitle(lesson, locale)}
                  </h3>
                  <span
                    data-lesson-prevention-badge="true"
                    className={[
                      'shrink-0 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-4 font-bold border',
                      enforced
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-900 dark:text-emerald-100'
                        : 'bg-amber-500/15 border-amber-500/40 text-amber-950 dark:text-amber-100',
                    ].join(' ')}
                  >
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    {statusLabel}
                  </span>
                </div>

                <dl className="grid grid-cols-1 gap-1.5 text-xs leading-4 m-0">
                  <div>
                    <dt className="font-bold text-slate-700 dark:text-slate-200">{t.lessonRootCause}</dt>
                    <dd className="text-slate-600 dark:text-slate-300 m-0">{getLessonRootCause(lesson, locale)}</dd>
                  </div>
                  <div>
                    <dt className="font-bold text-slate-700 dark:text-slate-200">{t.lessonFix}</dt>
                    <dd className="text-slate-600 dark:text-slate-300 m-0">{getLessonFix(lesson, locale)}</dd>
                  </div>
                  <div>
                    <dt className="font-bold text-slate-700 dark:text-slate-200">{t.lessonPreventionRule}</dt>
                    <dd className="text-slate-600 dark:text-slate-300 m-0">
                      {getLessonPreventionRule(lesson, locale)}
                    </dd>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                    <span>
                      {t.lessonRegressionTest}: {lesson.regressionTest}
                    </span>
                    <span>{lesson.preventionRuleId}</span>
                    <span>
                      {t.lessonPreventionStatus}: {statusLabel}
                    </span>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      </GlassCard>
    </div>
  );
}
