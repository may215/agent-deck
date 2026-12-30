import {useId} from 'react';
import {Activity, Cpu, Database, GitBranch, Layers, ShieldCheck} from 'lucide-react';
import type {TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot, AgentSession} from '../types/snapshot.ts';
import {GlassCard, StatusCapsule} from './GlassPrimitives.tsx';

interface AgentCommMapProps {
  snapshot: AgentDeckSnapshot;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  onSelectSession?: (session: AgentSession) => void;
  t: TranslationDict;
}

interface ThreadDef {
  id: string;
  d: string;
  label: string;
  labelX: number;
  labelY: number;
  active: boolean;
  durationSec: number;
  color: string;
  markerId: string;
}

export function AgentCommMap({
  snapshot,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  onSelectSession,
  t,
}: AgentCommMapProps) {
  const uid = useId().replace(/:/g, '');
  const isStale = snapshot.health.stale;
  const mainSession = snapshot.sessions.find((s) => s.parentId === null) ?? null;
  const subagents = snapshot.sessions.filter((s) => s.parentId !== null).slice(0, 2);
  const sub1 = subagents[0] ?? null;
  const sub2 = subagents[1] ?? null;
  const runningCard = snapshot.cards.find((c) => c.status === 'running') ?? null;

  const showPackets = !animationsPaused && !reducedMotion && !reducedQuality && !isStale;
  const showRipples = showPackets;

  const mainBusy = mainSession?.status === 'busy';
  const sub1Busy = sub1?.status === 'busy';
  const sub2Busy = sub2?.status === 'busy';

  const threads: ThreadDef[] = [
    {
      id: 'collector-queue',
      d: 'M 150 76 C 185 58, 210 58, 244 76',
      label: t.commEdgeSync,
      labelX: 197,
      labelY: 54,
      active: snapshot.health.hostReachable && !isStale,
      durationSec: 2.8,
      color: '#0891B2',
      markerId: `arrow-cyan-${uid}`,
    },
    {
      id: 'queue-main',
      d: 'M 332 76 C 368 56, 396 56, 430 76',
      label: t.commEdgeDispatch,
      labelX: 381,
      labelY: 52,
      active: Boolean(runningCard),
      durationSec: mainBusy ? 2.1 : 4.8,
      color: '#4F46E5',
      markerId: `arrow-indigo-${uid}`,
    },
    {
      id: 'main-model-out',
      d: 'M 556 64 C 608 38, 666 38, 718 64',
      label: t.commEdgeTokens,
      labelX: 637,
      labelY: 34,
      active: mainBusy,
      durationSec: mainBusy ? 1.6 : 5.0,
      color: '#4F46E5',
      markerId: `arrow-indigo-${uid}`,
    },
    {
      id: 'model-main-in',
      d: 'M 718 90 C 666 116, 608 116, 556 90',
      label: '',
      labelX: 637,
      labelY: 118,
      active: mainBusy,
      durationSec: mainBusy ? 1.7 : 5.2,
      color: '#06B6D4',
      markerId: `arrow-cyan-${uid}`,
    },
    {
      id: 'main-verified',
      d: 'M 550 102 C 640 132, 718 158, 772 198',
      label: t.commEdgeVerify,
      labelX: 696,
      labelY: 140,
      active: snapshot.queueCounts.doneToday > 0,
      durationSec: 3.1,
      color: '#16A34A',
      markerId: `arrow-emerald-${uid}`,
    },
  ];

  if (sub1) {
    threads.push(
      {
        id: 'main-sub1-down',
        d: 'M 462 110 C 420 148, 378 164, 336 196',
        label: t.commEdgeDelegate,
        labelX: 374,
        labelY: 146,
        active: sub1Busy,
        durationSec: sub1Busy ? 2.0 : 5.6,
        color: '#6366F1',
        markerId: `arrow-indigo-${uid}`,
      },
      {
        id: 'sub1-main-up',
        d: 'M 358 202 C 406 184, 444 154, 480 112',
        label: t.commEdgeResults,
        labelX: 432,
        labelY: 178,
        active: sub1Busy,
        durationSec: sub1Busy ? 2.2 : 5.8,
        color: '#0891B2',
        markerId: `arrow-cyan-${uid}`,
      }
    );
  }

  if (sub2) {
    threads.push(
      {
        id: 'main-sub2-down',
        d: 'M 516 112 C 534 148, 554 166, 578 196',
        label: t.commEdgeDelegate,
        labelX: 520,
        labelY: 162,
        active: sub2Busy,
        durationSec: sub2Busy ? 1.8 : 5.4,
        color: '#6366F1',
        markerId: `arrow-indigo-${uid}`,
      },
      {
        id: 'sub2-main-up',
        d: 'M 604 196 C 584 154, 560 134, 536 110',
        label: t.commEdgeResults,
        labelX: 604,
        labelY: 148,
        active: sub2Busy,
        durationSec: sub2Busy ? 1.9 : 5.6,
        color: '#06B6D4',
        markerId: `arrow-cyan-${uid}`,
      }
    );
  }

  const stateHint =
    animationsPaused || isStale
      ? t.commPausedLabel
      : reducedMotion
      ? t.commReducedLabel
      : t.commMapSubtitle;
  const topologyEmpty = !mainSession && !sub1 && !sub2 && snapshot.cards.length === 0;

  return (
    <GlassCard className="p-5 sm:p-6 flex flex-col gap-4 overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.commMapTitle}
          </h2>
          <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">{stateHint}</p>
        </div>

        <StatusCapsule
          tone={isStale || animationsPaused ? 'unverified' : mainBusy ? 'running' : 'neutral'}
          label={
            isStale || animationsPaused
              ? t.liveStopped
              : mainBusy
              ? `${mainSession?.agent ?? 'agent'} · ${t.thinkingLabel}`
              : t.statusWaiting
          }
          stale={isStale || animationsPaused}
        />
      </div>

      {/* Responsive Topology Canvas (fixed LTR coordinate space, localized labels) */}
      {topologyEmpty ? (
        <div
          data-comm-empty="true"
          className="flex flex-col items-center justify-center gap-1.5 py-6 text-center rounded-xl border border-[var(--surface-divider)]"
        >
          <GitBranch className="h-5 w-5 text-slate-400 dark:text-slate-500" aria-hidden="true" />
          <p className="text-sm leading-5 font-medium text-slate-700 dark:text-slate-200">
            {t.commMapEmpty}
          </p>
        </div>
      ) : (
      <div
        dir="ltr"
        role="region"
        aria-label={t.commMapTitle}
        tabIndex={0}
        className="relative w-full overflow-x-auto pb-1 focus-visible:outline-2 focus-visible:outline-indigo-600 rounded-lg"
      >
        <div className="relative min-w-[740px] h-[270px] mx-auto max-w-[920px]">
          <svg
            viewBox="0 0 880 270"
            className="absolute inset-0 h-full w-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <marker
                id={`arrow-indigo-${uid}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#4F46E5" />
              </marker>
              <marker
                id={`arrow-cyan-${uid}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#0891B2" />
              </marker>
              <marker
                id={`arrow-emerald-${uid}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#16A34A" />
              </marker>
              <filter id={`packet-glow-${uid}`} x="-80%" y="-80%" width="260%" height="260%">
                <feGaussianBlur stdDeviation="2.5" result="blur" />
                <feMerge>
                  <feMergeNode in="blur" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>

            {threads.map((thread) => (
              <g
                key={thread.id}
                style={{opacity: thread.active ? 0.92 : 0.36}}
              >
                <path
                  id={`path-${thread.id}-${uid}`}
                  d={thread.d}
                  fill="none"
                  stroke={thread.color}
                  strokeWidth={thread.active ? 2.25 : 1.5}
                  strokeDasharray={thread.active ? undefined : '4 4'}
                  markerEnd={`url(#${thread.markerId})`}
                />

                {thread.label && (
                  <text
                    x={thread.labelX}
                    y={thread.labelY}
                    textAnchor="middle"
                    className="fill-slate-700 dark:fill-slate-200 text-[10px] font-medium"
                  >
                    {thread.label}
                  </text>
                )}

                {showPackets && (
                  <circle
                    r={thread.active ? 4.2 : 3}
                    fill={thread.color}
                    filter={`url(#packet-glow-${uid})`}
                  >
                    <animateMotion
                      dur={`${thread.durationSec}s`}
                      repeatCount="indefinite"
                      rotate="auto"
                    >
                      <mpath href={`#path-${thread.id}-${uid}`} />
                    </animateMotion>
                  </circle>
                )}
              </g>
            ))}
          </svg>

          {/* Collector Node */}
          <div className="absolute left-[2%] top-[44px] w-[148px] liquid-glass-capsule rounded-xl px-3 py-2.5 flex items-center gap-2.5">
            <Database className="h-4 w-4 text-cyan-700 dark:text-cyan-300 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                {t.commNodeCollector}
              </p>
              <p className="text-[11px] leading-4 font-mono text-slate-600 dark:text-slate-300 truncate">
                v{snapshot.health.opencodeVersion ?? '—'}
              </p>
            </div>
          </div>

          {/* Queue Node */}
          <div className="absolute left-[24%] top-[44px] w-[132px] liquid-glass-capsule rounded-xl px-3 py-2.5 flex items-center gap-2.5">
            <Layers className="h-4 w-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                {t.commNodeQueue}
              </p>
              <p className="text-[11px] leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {snapshot.queueCounts.waiting}/{snapshot.queueCounts.running}/
                {snapshot.queueCounts.parked}
              </p>
            </div>
          </div>

          {/* Main Session Node (clickable + ripple on active tool call) */}
          <div className="absolute left-[46%] top-[40px] w-[166px]">
            {showRipples && mainBusy && (
              <span
                aria-hidden="true"
                className="node-ripple-ring absolute -inset-1.5 rounded-2xl border border-indigo-500/55 pointer-events-none"
              />
            )}
            <button
              type="button"
              onClick={() => mainSession && onSelectSession?.(mainSession)}
              disabled={!mainSession || !onSelectSession}
              className={[
                'relative w-full text-start liquid-glass-capsule rounded-xl px-3 py-2.5 flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-indigo-600 transition',
                mainBusy && !isStale && !animationsPaused ? 'liquid-glass-running' : '',
                onSelectSession && mainSession ? 'hover:scale-[1.02] cursor-pointer' : 'cursor-default',
              ].join(' ')}
            >
              <Activity className="h-4 w-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                  {t.commNodeMain}
                </p>
                <p className="text-[11px] leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 truncate">
                  {mainSession?.agent ?? '—'} · {mainSession?.contextPercent ?? '—'}%
                </p>
              </div>
            </button>
          </div>

          {/* Model Node */}
          <div className="absolute left-[76%] top-[44px] w-[158px] liquid-glass-capsule rounded-xl px-3 py-2.5 flex items-center gap-2.5">
            <Cpu className="h-4 w-4 text-indigo-700 dark:text-indigo-300 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                {t.commNodeModel}
              </p>
              <p className="text-[11px] leading-4 font-mono text-slate-600 dark:text-slate-300 truncate">
                {runningCard?.model ?? mainSession?.model ?? '—'}
              </p>
            </div>
          </div>

          {/* Subagent 1 Node */}
          {sub1 && (
            <div
              className="absolute left-[27%] top-[194px] w-[160px]"
              style={{opacity: sub1Busy ? 1 : 0.72}}
            >
              {showRipples && sub1Busy && (
                <span
                  aria-hidden="true"
                  className="node-ripple-ring absolute -inset-1.5 rounded-2xl border border-cyan-500/55 pointer-events-none"
                />
              )}
              <button
                type="button"
                onClick={() => onSelectSession?.(sub1)}
                disabled={!onSelectSession}
                className="relative w-full text-start liquid-glass-capsule rounded-xl px-3 py-2 flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-indigo-600 transition hover:scale-[1.02]"
              >
                <GitBranch className="h-4 w-4 text-cyan-700 dark:text-cyan-300 shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                    {sub1.agent ?? '—'}
                  </p>
                  <p className="text-[11px] leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300 truncate">
                    {sub1.status ?? '—'} · {sub1.contextPercent ?? '—'}%
                  </p>
                </div>
              </button>
            </div>
          )}

          {/* Subagent 2 Node */}
          {sub2 && (
            <div
              className="absolute left-[54%] top-[194px] w-[164px]"
              style={{opacity: sub2Busy ? 1 : 0.72}}
            >
              {showRipples && sub2Busy && (
                <span
                  aria-hidden="true"
                  className="node-ripple-ring absolute -inset-1.5 rounded-2xl border border-cyan-500/55 pointer-events-none"
                />
              )}
              <button
                type="button"
                onClick={() => onSelectSession?.(sub2)}
                disabled={!onSelectSession}
                className={[
                  'relative w-full text-start liquid-glass-capsule rounded-xl px-3 py-2 flex items-center gap-2 focus-visible:outline-2 focus-visible:outline-indigo-600 transition hover:scale-[1.02]',
                  sub2Busy && !isStale && !animationsPaused ? 'liquid-glass-running' : '',
                ].join(' ')}
              >
                <GitBranch
                  className={[
                    'h-4 w-4 shrink-0',
                    (sub2.contextPercent ?? 0) > 80
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-cyan-700 dark:text-cyan-300',
                  ].join(' ')}
                />
                <div className="min-w-0">
                  <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                    {sub2.agent ?? '—'}
                  </p>
                  <p
                    className={[
                      'text-[11px] leading-4 font-mono tabular-nums truncate',
                      (sub2.contextPercent ?? 0) > 80
                        ? 'text-amber-800 dark:text-amber-300 font-bold'
                        : 'text-slate-600 dark:text-slate-300',
                    ].join(' ')}
                  >
                    {sub2.status ?? '—'} · {sub2.contextPercent ?? '—'}%
                  </p>
                </div>
              </button>
            </div>
          )}

          {/* Verified Output Node */}
          <div className="absolute left-[79%] top-[194px] w-[144px] liquid-glass-capsule rounded-xl px-3 py-2 flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0" />
            <div className="min-w-0">
              <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                {t.commNodeVerified}
              </p>
              <p className="text-[11px] leading-4 font-mono tabular-nums text-emerald-800 dark:text-emerald-300">
                {snapshot.queueCounts.doneToday}/{snapshot.queueCounts.totalToday}
              </p>
            </div>
          </div>
        </div>
      </div>
      )}
    </GlassCard>
  );
}
