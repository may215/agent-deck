import React, {useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Clock,
  GitBranch,
  Inbox,
  Lock,
  Search,
  Terminal,
  X,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {
  AgentDeckSnapshot,
  AgentSession,
  AgentSourceTool,
  SessionStatus,
} from '../types/snapshot.ts';
import {formatInteger, formatMinutes, formatMissing, formatUsd} from '../lib/format.ts';
import {
  SOURCE_TOOL_IDS,
  getHostDisplayName,
  getSourceToolLabel,
} from '../lib/multiAdapterHosts.ts';
import {
  GlassCard,
  LiquidProgressBar,
  StatusCapsule,
  TokenStreamPulses,
} from '../components/GlassPrimitives.tsx';
import {AgentCommMap} from '../components/AgentCommMap.tsx';
import {getSessionStatusMeta} from '../components/SessionDetailDrawer.tsx';

interface SessionsScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  onSelectSession: (session: AgentSession) => void;
  t: TranslationDict;
}

interface SessionRowCardProps {
  session: AgentSession;
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  depth: number;
  stale: boolean;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  onSelect: (session: AgentSession) => void;
  t: TranslationDict;
}

function SessionRowCard({
  session,
  snapshot,
  locale,
  depth,
  stale,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  onSelect,
  t,
}: SessionRowCardProps) {
  const btnRef = useRef<HTMLButtonElement>(null);

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    btnRef.current.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    btnRef.current.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  const statusMeta = getSessionStatusMeta(session.status, t);
  const isBusy = session.status === 'busy';
  const contextVal = session.contextPercent ?? 0;
  const isContextWarning =
    session.contextPercent !== null &&
    session.contextPercent !== undefined &&
    session.contextPercent > 80;

  const cacheCombined =
    session.tokens &&
    (session.tokens.cacheRead !== null || session.tokens.cacheWrite !== null)
      ? (session.tokens.cacheRead ?? 0) + (session.tokens.cacheWrite ?? 0)
      : null;

  const getToolStatusText = (status: 'ok' | 'running' | 'error' | null | undefined) => {
    if (status === 'running') return t.toolStatusRunning;
    if (status === 'error') return t.toolStatusError;
    if (status === 'ok') return t.toolStatusOk;
    return '—';
  };

  return (
    <div className={depth > 0 ? 'relative ps-6 sm:ps-8' : ''}>
      {/* Connecting liquid thread for nested subagents */}
      {depth > 0 && (
        <>
          <span
            aria-hidden="true"
            className="absolute top-0 bottom-0 start-2.5 sm:start-3 w-0.5 rounded-full bg-gradient-to-b from-indigo-500/60 via-cyan-500/45 to-indigo-400/20"
          />
          <span
            aria-hidden="true"
            className="absolute top-8 start-2.5 sm:start-3 w-3.5 sm:w-5 h-0.5 rounded-full bg-indigo-500/55"
          />
        </>
      )}

      <button
        ref={btnRef}
        type="button"
        onClick={() => onSelect(session)}
        onMouseMove={handleMouseMove}
        className={[
          'liquid-glass-card liquid-glass-interactive overflow-hidden w-full text-start rounded-xl p-4 sm:p-5 flex flex-col gap-4 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-[0.995]',
          isBusy && !stale && !animationsPaused ? 'liquid-glass-running' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {isBusy && !stale && !animationsPaused && (
          <span aria-hidden="true" className="neural-shimmer-layer absolute inset-0 rounded-xl" />
        )}
        {/* Top Row: Title, Metadata, Status Pill & Timings */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <StatusCapsule
                tone={statusMeta.tone}
                label={statusMeta.label}
                stale={stale || animationsPaused}
              />
              <TokenStreamPulses
                active={isBusy && !stale && !animationsPaused && !reducedMotion && !reducedQuality}
              />
              <span className="text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300">
                {session.parentId ? t.subagent : t.mainSession}
              </span>
              <span className="text-xs leading-4 font-mono text-slate-500 dark:text-slate-400">
                {session.id}
              </span>
            </div>

            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white break-words">
              {formatMissing(session.title)}
            </h3>

            <div className="flex flex-wrap items-center gap-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
              <span>{formatMissing(session.project)}</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-800 dark:text-slate-100">
                {formatMissing(session.agent)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">
                {formatMissing(session.model)}
                {session.modelVariant ? ` (${session.modelVariant})` : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 font-mono text-[11px] text-indigo-800 dark:text-indigo-200">
                {getSourceToolLabel(session.sourceTool, locale)}
              </span>
              {session.hostId && (
                <span className="px-1.5 py-0.5 rounded bg-slate-500/10 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                  {getHostDisplayName(snapshot, session.hostId)}
                </span>
              )}
            </div>
          </div>

          {/* Started / Elapsed / Last Activity */}
          <div className="flex flex-wrap items-center gap-3 text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 shrink-0">
            <span className="inline-flex items-center gap-1">
              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                {t.startedAtLabel}: {formatMissing(session.startedAt)}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>{formatMinutes(session.elapsedMinutes, t.minutesUnit)}</span>
            <span aria-hidden="true">·</span>
            <span>
              {t.lastActivityLabel}: {formatMissing(session.lastActivity)}
            </span>
          </div>
        </div>

        {/* Middle Row: Context % Bar (>80% warning) + Tokens (in/out/reasoning/cache) + Cost */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-3 border-t border-[var(--surface-divider)] items-center">
          <div className="lg:col-span-5 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2 text-xs leading-4">
              <span className="text-slate-600 dark:text-slate-300">{t.contextPercent}</span>
              <span
                className={[
                  'inline-flex items-center gap-1 font-mono font-bold tabular-nums',
                  isContextWarning
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-slate-900 dark:text-white',
                ].join(' ')}
              >
                {isContextWarning && <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />}
                <span>
                  {session.contextPercent !== null && session.contextPercent !== undefined
                    ? `${session.contextPercent}%`
                    : '—'}
                </span>
              </span>
            </div>
            <LiquidProgressBar
              value={contextVal}
              max={100}
              tone={isContextWarning ? 'amber' : 'indigo'}
              ariaLabel={`${session.id} ${t.contextPercent}`}
            />
          </div>

          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs leading-4">
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">{t.tokensInput}</span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInteger(session.tokens?.input)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">{t.tokensOutput}</span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInteger(session.tokens?.output)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">{t.tokensReasoning}</span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInteger(session.tokens?.reasoning)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">{t.tokensCacheRead}</span>
              <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                {formatInteger(cacheCombined)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 dark:text-slate-400 block">{t.costLabel}</span>
              <span className="font-mono font-bold tabular-nums text-indigo-700 dark:text-indigo-300">
                {formatUsd(session.costUsd)}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom Row: Last Tool Call (name, summary, time, status) */}
        <div className="pt-3 border-t border-[var(--surface-divider)] flex flex-wrap items-center justify-between gap-2 text-xs leading-4">
          <div className="flex items-center gap-2 min-w-0">
            <Terminal className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span className="text-slate-500 dark:text-slate-400 shrink-0">{t.lastTool}:</span>
            <span className="font-mono font-bold text-slate-900 dark:text-white shrink-0">
              {formatMissing(session.lastToolCall?.name)}
            </span>
            <span className="font-mono text-slate-700 dark:text-slate-200 truncate">
              {formatMissing(session.lastToolCall?.summary ?? session.lastTool)}
            </span>
          </div>

          <div className="flex items-center gap-2 font-mono tabular-nums shrink-0">
            <span className="text-slate-500 dark:text-slate-400">
              {formatMissing(session.lastToolCall?.time)}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={[
                'font-sans font-medium',
                session.lastToolCall?.status === 'error'
                  ? 'text-red-700 dark:text-red-300'
                  : session.lastToolCall?.status === 'running'
                  ? 'text-indigo-700 dark:text-indigo-300'
                  : 'text-emerald-700 dark:text-emerald-300',
              ].join(' ')}
            >
              {getToolStatusText(session.lastToolCall?.status)}
            </span>
          </div>
        </div>
      </button>
    </div>
  );
}

export function SessionsScreen({
  snapshot,
  locale,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  onSelectSession,
  t,
}: SessionsScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | SessionStatus>('all');
  const [toolFilter, setToolFilter] = useState<'all' | AgentSourceTool>('all');
  const [hostFilter, setHostFilter] = useState<string>('all');

  const isStale = snapshot.health.stale;

  const projects = useMemo(
    () =>
      Array.from(
        new Set(snapshot.sessions.map((s) => s.project).filter((v): v is string => Boolean(v)))
      ),
    [snapshot.sessions]
  );

  const agents = useMemo(
    () =>
      Array.from(
        new Set(snapshot.sessions.map((s) => s.agent).filter((v): v is string => Boolean(v)))
      ),
    [snapshot.sessions]
  );

  const hosts = useMemo(() => snapshot.hosts ?? [], [snapshot.hosts]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    projectFilter !== 'all' ||
    agentFilter !== 'all' ||
    statusFilter !== 'all' ||
    toolFilter !== 'all' ||
    hostFilter !== 'all';

  const clearAllFilters = () => {
    setSearchQuery('');
    setProjectFilter('all');
    setAgentFilter('all');
    setStatusFilter('all');
    setToolFilter('all');
    setHostFilter('all');
  };

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.sessions.filter((session) => {
      if (projectFilter !== 'all' && session.project !== projectFilter) return false;
      if (agentFilter !== 'all' && session.agent !== agentFilter) return false;
      if (statusFilter !== 'all' && session.status !== statusFilter) return false;
      if (toolFilter !== 'all' && (session.sourceTool ?? 'opencode') !== toolFilter) return false;
      if (hostFilter !== 'all' && (session.hostId ?? 'mac-studio-local') !== hostFilter) return false;
      if (q) {
        const haystack = [
          session.id,
          session.title,
          session.project,
          session.agent,
          session.model,
          session.modelVariant,
          session.sourceTool,
          session.hostId,
          session.lastTool,
          session.lastToolCall?.name,
          session.lastToolCall?.summary,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.sessions, projectFilter, agentFilter, statusFilter, toolFilter, hostFilter, searchQuery]);

  // Build hierarchical tree preserving parentId nesting even when filters match children
  const treeItems = useMemo(() => {
    const visibleIds = new Set(filteredSessions.map((s) => s.id));
    const ordered: Array<{session: AgentSession; depth: number}> = [];
    const visited = new Set<string>();

    const walk = (parentId: string | null, depth: number) => {
      const children = filteredSessions.filter((s) => s.parentId === parentId);
      for (const child of children) {
        if (visited.has(child.id)) continue;
        visited.add(child.id);
        ordered.push({session: child, depth});
        walk(child.id, depth + 1);
      }
    };

    walk(null, 0);

    // Promote filtered orphan children whose parent was filtered out
    for (const session of filteredSessions) {
      if (!visited.has(session.id) && (!session.parentId || !visibleIds.has(session.parentId))) {
        visited.add(session.id);
        ordered.push({session, depth: 0});
        walk(session.id, 1);
      }
    }

    return ordered;
  }, [filteredSessions]);

  // Compute waterfall total span in minutes from snapshot offsets
  const totalTimelineMinutes = useMemo(() => {
    const maxEnd = snapshot.sessions.reduce((max, s) => {
      const start = s.startOffsetMinutes ?? 0;
      const end = s.endOffsetMinutes ?? start + (s.elapsedMinutes ?? 0);
      return Math.max(max, end);
    }, 0);
    return Math.max(1, maxEnd);
  }, [snapshot.sessions]);

  return (
    <div className="flex flex-col gap-6">
      {/* Filters & Search Toolbar */}
      <GlassCard className="p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm leading-5 font-bold text-slate-900 dark:text-white tabular-nums">
              {t.sessionTreeTitle}: {filteredSessions.length}/{snapshot.sessions.length}
            </span>
            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t.v2SessionReadOnlyNote}</span>
            </span>
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearAllFilters}
              className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <X className="h-3.5 w-3.5" />
              <span>{t.clearFilters}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3">
          <div className="relative">
            <Search
              className="h-4 w-4 text-slate-500 dark:text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchSessionsPlaceholder}
              aria-label={t.searchSessionsPlaceholder}
              className="min-h-[44px] w-full rounded-lg ps-9 pe-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </div>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label={t.projectLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllProjects}</option>
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <select
            value={agentFilter}
            onChange={(e) => setAgentFilter(e.target.value)}
            aria-label={t.agentLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllAgents}</option>
            {agents.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | SessionStatus)}
            aria-label={t.filterAllStatuses}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllStatuses}</option>
            <option value="busy">{t.sessionStatusBusy}</option>
            <option value="idle">{t.sessionStatusIdle}</option>
            <option value="error">{t.sessionStatusError}</option>
          </select>

          <select
            value={toolFilter}
            onChange={(e) => setToolFilter(e.target.value as 'all' | AgentSourceTool)}
            aria-label={t.filterToolLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllTools}</option>
            {SOURCE_TOOL_IDS.map((tool) => (
              <option key={tool} value={tool}>
                {getSourceToolLabel(tool, locale)}
              </option>
            ))}
          </select>

          <select
            value={hostFilter}
            onChange={(e) => setHostFilter(e.target.value)}
            aria-label={t.filterHostLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllHosts}</option>
            {hosts.map((host) => (
              <option key={host.id} value={host.id}>
                {host.name}
              </option>
            ))}
          </select>
        </div>
      </GlassCard>

      {/* Live Agent Communication Map */}
      <AgentCommMap
        snapshot={snapshot}
        animationsPaused={animationsPaused}
        reducedMotion={reducedMotion}
        reducedQuality={reducedQuality}
        onSelectSession={onSelectSession}
        t={t}
      />

      {/* Execution Waterfall (Time × Agent Lanes) */}
      <GlassCard className="p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.sessionWaterfallTitle}
          </h2>
          <div className="flex items-center gap-2 text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
            <span>{t.waterfallTimeAxis}:</span>
            <span>
              0{t.minutesUnit} → {totalTimelineMinutes}
              {t.minutesUnit} ({t.waterfallNow})
            </span>
          </div>
        </div>

        {treeItems.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--glass-rim-subtle)] p-6 text-center flex flex-col items-center gap-2">
            <Inbox className="h-6 w-6 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <p className="text-sm leading-5 font-medium text-slate-800 dark:text-slate-100">
              {t.waterfallNoBars}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {/* Axis Ticks */}
            <div className="hidden sm:grid sm:grid-cols-12 gap-4 text-xs leading-4 font-mono tabular-nums text-slate-500 dark:text-slate-400">
              <div className="sm:col-span-3">{t.agentLabel}</div>
              <div className="sm:col-span-9 flex items-center justify-between px-1">
                <span>0{t.minutesUnit}</span>
                <span>
                  {Math.round(totalTimelineMinutes / 2)}
                  {t.minutesUnit}
                </span>
                <span className="font-bold text-indigo-700 dark:text-indigo-300">
                  {totalTimelineMinutes}
                  {t.minutesUnit} · {t.waterfallNow}
                </span>
              </div>
            </div>

            {treeItems.map(({session, depth}) => {
              const startOffset = session.startOffsetMinutes ?? 0;
              const isRunningToNow = session.endOffsetMinutes === null && session.status === 'busy';
              const endOffset = isRunningToNow
                ? totalTimelineMinutes
                : session.endOffsetMinutes ?? startOffset + (session.elapsedMinutes ?? 1);

              const startPercent = Math.min(95, Math.max(0, (startOffset / totalTimelineMinutes) * 100));
              const widthPercent = Math.max(
                8,
                Math.min(100 - startPercent, ((endOffset - startOffset) / totalTimelineMinutes) * 100)
              );

              return (
                <div
                  key={`lane-${session.id}`}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-4 items-center"
                >
                  <div
                    className={[
                      'sm:col-span-3 flex items-center gap-2 min-w-0',
                      depth > 0 ? 'ps-4' : '',
                    ].join(' ')}
                  >
                    <GitBranch
                      className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                      {formatMissing(session.agent)}
                    </span>
                    <span className="text-xs leading-4 font-mono text-slate-500 dark:text-slate-400 truncate">
                      {session.id}
                    </span>
                  </div>

                  <div className="sm:col-span-9 relative h-11 rounded-xl bg-indigo-500/8 dark:bg-indigo-950/35 border border-[var(--surface-divider)] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => onSelectSession(session)}
                      style={{
                        insetInlineStart: `${startPercent}%`,
                        inlineSize: `${widthPercent}%`,
                      }}
                      aria-label={`${formatMissing(session.agent)} ${session.id}`}
                      className={[
                        'absolute top-1 bottom-1 rounded-lg px-3 flex items-center justify-between gap-2 text-xs leading-4 font-medium transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                        isRunningToNow
                          ? 'bg-gradient-to-r from-indigo-600/85 via-indigo-500/85 to-cyan-500/85 text-white border border-white/45'
                          : session.status === 'error'
                          ? 'bg-red-600/75 text-white border border-white/30'
                          : 'bg-white/75 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 border border-[var(--glass-rim-subtle)]',
                        isRunningToNow && !isStale ? 'liquid-glass-running' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      <span className="truncate font-mono">
                        {formatMissing(session.startedAt)} · {formatMinutes(session.elapsedMinutes, t.minutesUnit)}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums">
                        {session.contextPercent !== null && session.contextPercent !== undefined
                          ? `${session.contextPercent}%`
                          : '—'}
                      </span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Hierarchical Session Tree */}
      <section aria-label={t.sessionTreeTitle} className="flex flex-col gap-4">
        <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
          {t.sessionTreeTitle}
        </h2>

        {treeItems.length === 0 ? (
          <GlassCard className="p-8 text-center flex flex-col items-center gap-3">
            <Inbox className="h-7 w-7 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <p className="text-base leading-6 font-bold text-slate-900 dark:text-white">
              {t.emptySessionsTitle}
            </p>
            <p className="text-sm leading-5 text-slate-600 dark:text-slate-300">
              {t.emptySessionsDesc}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="min-h-[44px] px-4 rounded-lg text-sm leading-5 font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                {t.clearFilters}
              </button>
            )}
          </GlassCard>
        ) : (
          <div className="flex flex-col gap-3">
            {treeItems.map(({session, depth}) => (
              <SessionRowCard
                key={session.id}
                session={session}
                snapshot={snapshot}
                locale={locale}
                depth={depth}
                stale={isStale}
                animationsPaused={animationsPaused}
                reducedMotion={reducedMotion}
                reducedQuality={reducedQuality}
                onSelect={onSelectSession}
                t={t}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
