import React, {useLayoutEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  Clock,
  Inbox,
  Lock,
  PauseCircle,
  Search,
  ShieldCheck,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {
  AgentDeckSnapshot,
  AgentSourceTool,
  CardFailure,
  CardStatus,
  DeckCard,
  FailureTriageState,
  LaneId,
} from '../types/snapshot.ts';
import {formatInteger, formatMinutes, formatMissing} from '../lib/format.ts';
import {
  SOURCE_TOOL_IDS,
  getHostDisplayName,
  getSourceToolLabel,
} from '../lib/multiAdapterHosts.ts';
import {
  computeQueueColumnsView,
  deriveSnapshotLaneCounts,
  getLaneDisplayLabel,
  getLaneFilterOptions,
  isLaneStuck,
} from '../lib/queueCounts.ts';
import {
  countTodayFailures,
  filterFailures,
  getFailureClassificationTranslationKey,
  getFailureKindTranslationKey,
  getFailureTriageState,
  isCardNeedsMe,
  isCardStuck,
  shortFailureText,
} from '../lib/failures.ts';
import {
  GlassCard,
  LiquidProgressBar,
  StatusCapsule,
  TokenStreamPulses,
  type CapsuleTone,
} from '../components/GlassPrimitives.tsx';
import {ModelTag} from '../components/ModelTag.tsx';
import {CardClaimBadge} from '../components/CardClaim.tsx';
import {CardRuntimeMeta, getTimeoutReasonKey} from '../components/CardRuntime.tsx';
import {LaneBadge, LaneLegend} from '../components/LaneFrame.tsx';
import {deriveClaimOverview} from '../lib/cardClaims.ts';
import {getLaneFrameClass, getLaneVisualKind} from '../lib/laneVisuals.ts';

interface QueueBoardScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  onSelectCard: (card: DeckCard) => void;
  t: TranslationDict;
}

const FAILURE_TRIAGE_LABEL_KEYS: Record<
  FailureTriageState,
  | 'failureTriageRetrying'
  | 'failureTriageRequeued'
  | 'failureTriageSplit'
  | 'failureTriageParked'
  | 'failureTriageArchived'
> = {
  retrying: 'failureTriageRetrying',
  requeued: 'failureTriageRequeued',
  split: 'failureTriageSplit',
  parked: 'failureTriageParked',
  archived: 'failureTriageArchived',
};

const FAILURE_TRIAGE_TONE_CLASSES: Record<FailureTriageState, string> = {
  retrying:
    'bg-indigo-500/15 border-indigo-500/40 text-indigo-950 dark:text-indigo-100',
  requeued:
    'bg-cyan-500/15 border-cyan-500/40 text-cyan-950 dark:text-cyan-100',
  split: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-950 dark:text-cyan-100',
  parked: 'bg-amber-500/15 border-amber-500/40 text-amber-950 dark:text-amber-100',
  archived: 'bg-slate-500/15 border-slate-500/40 text-slate-900 dark:text-slate-100',
};

export interface FailureTriageBadgeProps {
  failure: CardFailure;
  t: TranslationDict;
}

// Triage state badge for a failure entry. Legacy failures (no resolution) render
// nothing at all. Meaning is carried by the visible text label + aria-label,
// never by color alone.
export function FailureTriageBadge({failure, t}: FailureTriageBadgeProps) {
  const state = getFailureTriageState(failure);
  if (!state) return null;
  const label = t[FAILURE_TRIAGE_LABEL_KEYS[state]];
  const detailParts: string[] = [];
  if (state === 'retrying') {
    const attempt = failure.attempt ?? failure.evidence?.attempts ?? null;
    const maxAttempts = failure.maxAttempts ?? failure.evidence?.maxAttempts ?? null;
    if (attempt !== null && attempt !== undefined) {
      detailParts.push(
        maxAttempts !== null && maxAttempts !== undefined
          ? `${t.failureTriageAttempt} ${attempt}/${maxAttempts}`
          : `${t.failureTriageAttempt} ${attempt}`
      );
    }
    if (failure.nextAttemptAt) {
      detailParts.push(
        `${t.failureTriageNextAttempt}: ${failure.nextAttemptAt.slice(0, 16).replace('T', ' ')}`
      );
    }
  } else if (state === 'requeued' || state === 'split') {
    detailParts.push(`${t.failureTriageChildren}: ${failure.children?.length ?? 0}`);
  } else if (state === 'archived') {
    if (failure.resolvedByCardId) {
      detailParts.push(`${t.failureTriageResolvedBy}: ${failure.resolvedByCardId}`);
    }
  } else if (state === 'parked') {
    const cls = failure.classification ?? failure.evidence?.classification ?? null;
    const clsKey = getFailureClassificationTranslationKey(cls);
    if (clsKey) {
      detailParts.push(`${t.failureTriageClassification}: ${t[clsKey]}`);
    }
    const attempts = failure.evidence?.attempts ?? failure.attempt ?? null;
    const maxAttempts = failure.evidence?.maxAttempts ?? failure.maxAttempts ?? null;
    if (attempts !== null && attempts !== undefined) {
      detailParts.push(
        `${t.failureTriageAttempts}: ${
          maxAttempts !== null && maxAttempts !== undefined
            ? `${attempts}/${maxAttempts}`
            : attempts
        }`
      );
    }
    const evidenceText = shortFailureText(
      failure.evidence?.lastError ?? failure.evidence?.reason ?? failure.reason,
      80
    );
    if (evidenceText) {
      detailParts.push(`${t.failureTriageEvidence}: ${evidenceText}`);
    }
    if (failure.evidence?.timeoutReason) {
      detailParts.push(
        `${t.runtimeTimeoutReason}: ${t[getTimeoutReasonKey(failure.evidence.timeoutReason)]}`
      );
    }
  }
  const detail = detailParts.join(' · ');
  const ariaLabel = detail ? `${label}: ${detail}` : label;
  return (
    <span
      data-failure-triage-state={state}
      aria-label={ariaLabel}
      className={[
        'inline-flex flex-wrap items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] leading-4 font-bold border self-start',
        FAILURE_TRIAGE_TONE_CLASSES[state],
      ].join(' ')}
    >
      <span>{label}</span>
      {detail && <span className="font-mono font-medium">· {detail}</span>}
    </span>
  );
}

interface QueueCardButtonProps {
  card: DeckCard;
  failure?: CardFailure | null;
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  stale: boolean;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  flashState?: 'ignite' | 'settle';
  registerRef: (id: string, el: HTMLButtonElement | null) => void;
  onSelect: (card: DeckCard) => void;
  t: TranslationDict;
}

function QueueCardButton({
  card,
  failure = null,
  snapshot,
  locale,
  stale,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  flashState,
  registerRef,
  onSelect,
  t,
}: QueueCardButtonProps) {
  const btnRef = useRef<HTMLButtonElement | null>(null);

  const setRefs = (el: HTMLButtonElement | null) => {
    btnRef.current = el;
    registerRef(card.id, el);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!btnRef.current) return;
    const rect = btnRef.current.getBoundingClientRect();
    btnRef.current.style.setProperty('--mx', `${e.clientX - rect.left}px`);
    btnRef.current.style.setProperty('--my', `${e.clientY - rect.top}px`);
  };

  const isRunning = card.status === 'running';
  const isParked = card.status === 'parked';
  const isDone = card.status === 'done';
  const isUnverified = isDone && card.verification?.status === 'unverified';
  const isVerified = isDone && card.verification?.status === 'verified';
  const needsMe = isCardNeedsMe(card, failure, snapshot.health.capturedAt);
  const stuck = isCardStuck(card);
  const failureKindLabel = failure ? t[getFailureKindTranslationKey(failure.kind)] : null;

  const getStatusCapsuleMeta = (): {tone: CapsuleTone; label: string} => {
    if (isRunning) return {tone: 'running', label: t.statusRunning};
    if (card.status === 'waiting') return {tone: 'waiting', label: t.statusWaiting};
    if (isParked) return {tone: 'parked', label: t.statusParked};
    if (isUnverified) return {tone: 'unverified', label: t.unverifiedDone};
    return {tone: 'verified', label: t.verifiedDone};
  };

  const capsuleMeta = getStatusCapsuleMeta();

  const activeTokens = card.tokens
    ? (card.tokens.input ?? 0) + (card.tokens.output ?? 0) + (card.tokens.reasoning ?? 0)
    : null;
  const maxTokens = card.budget?.maxTokens ?? null;

  const timingText =
    card.elapsedMinutes !== null && card.elapsedMinutes !== undefined
      ? formatMinutes(card.elapsedMinutes, t.minutesUnit)
      : card.startedAt
      ? `${t.startedAtLabel}: ${card.startedAt}`
      : '—';

  return (
    <button
      ref={setRefs}
      type="button"
      onClick={() => onSelect(card)}
      onMouseMove={handleMouseMove}
      data-card-lane-kind={getLaneVisualKind(card.lane)}
      data-lane-frame={getLaneVisualKind(card.lane)}
      className={[
        'liquid-glass-card liquid-glass-interactive overflow-hidden w-full text-start rounded-xl p-4 flex flex-col gap-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 active:scale-[0.99]',
        getLaneFrameClass(card.lane),
        isRunning && !stale && !animationsPaused ? 'liquid-glass-running' : '',
        isParked ? 'liquid-glass-parked' : '',
        flashState === 'ignite' && !reducedMotion ? 'card-flash-ignite' : '',
        flashState === 'settle' && !reducedMotion ? 'card-flash-settle' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {isRunning && !stale && !animationsPaused && (
        <span aria-hidden="true" className="neural-shimmer-layer absolute inset-0 rounded-xl" />
      )}
      {/* Status capsule + timing */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <StatusCapsule
            tone={capsuleMeta.tone}
            label={capsuleMeta.label}
            stale={stale || animationsPaused}
          />
          {isRunning && (
            <TokenStreamPulses
              active={!stale && !animationsPaused && !reducedMotion && !reducedQuality}
            />
          )}
        </div>
        <span className="inline-flex items-center gap-1 text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
          <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{timingText}</span>
        </span>
      </div>

      {/* Title & unboxed metadata */}
      <div className="flex flex-col gap-1 min-w-0">
        <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white break-words">
          {card.title}
        </h3>
        <div className="flex flex-wrap items-center gap-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
          <span>{formatMissing(card.project)}</span>
          <span aria-hidden="true">·</span>
          <span>{formatMissing(card.agent)}</span>
          <span aria-hidden="true">·</span>
          <ModelTag model={card.model} t={t} />
          <span aria-hidden="true">·</span>
          <span className="px-1.5 py-0.5 rounded bg-indigo-500/10 font-mono text-[11px] text-indigo-800 dark:text-indigo-200">
            {getSourceToolLabel(card.sourceTool, locale)}
          </span>
          <LaneBadge lane={card.lane} t={t} />
          {needsMe && (
            <span className="px-1.5 py-0.5 rounded bg-amber-500/20 border border-amber-500/40 text-[11px] font-bold text-amber-950 dark:text-amber-100">
              {t.needsMeTag}
            </span>
          )}
          {stuck && (
            <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/35 text-[11px] font-bold text-red-900 dark:text-red-200">
              {t.laneStuckLabel}
            </span>
          )}
          <CardClaimBadge claim={card.claim} t={t} />
          {card.hostId && (
            <span className="px-1.5 py-0.5 rounded bg-slate-500/10 font-mono text-[11px] text-slate-700 dark:text-slate-200">
              {getHostDisplayName(snapshot, card.hostId)}
            </span>
          )}
        </div>
      </div>

      {/* Tokens vs budget liquid bar */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2 text-xs leading-4">
          <span className="text-slate-500 dark:text-slate-400">{t.tokensUnit}</span>
          <span className="font-mono tabular-nums text-slate-800 dark:text-slate-100">
            {formatInteger(activeTokens)} / {formatInteger(maxTokens)}
          </span>
        </div>
        <LiquidProgressBar
          value={activeTokens ?? 0}
          max={maxTokens ?? 1}
          tone={isParked || isUnverified ? 'amber' : isVerified ? 'emerald' : 'indigo'}
          ariaLabel={`${card.title} ${t.tokensUsedBudget}`}
        />
      </div>

      {/* Parked decision prompt or Done verification evidence */}
      {isParked && card.decisionPrompt && (
        <p className="text-xs leading-4 text-amber-950 dark:text-amber-100 bg-amber-500/10 border border-amber-500/30 rounded-lg p-2.5 flex items-start gap-1.5">
          <PauseCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{card.decisionPrompt}</span>
        </p>
      )}

      {isVerified && (
        <p className="text-xs leading-4 font-mono text-emerald-950 dark:text-emerald-100 bg-emerald-500/10 border border-emerald-600/25 rounded-lg p-2.5 flex items-start gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{formatMissing(card.verification?.evidence)}</span>
        </p>
      )}

      {isUnverified && (
        <p className="text-xs leading-4 text-amber-950 dark:text-amber-100 bg-amber-500/10 border border-amber-500/35 rounded-lg p-2.5 flex items-start gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{card.verification?.evidence ?? t.missingEvidence}</span>
        </p>
      )}

      {failure && (
        <p className="text-xs leading-4 text-red-950 dark:text-red-100 bg-red-500/10 border border-red-500/35 rounded-lg p-2.5 flex items-start gap-1.5">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            <strong>{failureKindLabel}</strong> · {t.failureReasonLabel}:{' '}
            <span className="font-mono">{failure.reason}</span>
          </span>
        </p>
      )}

      <CardRuntimeMeta card={card} failure={failure} t={t} locale={locale} />

      {/* Last activity footer */}
      <div className="pt-2 border-t border-[var(--surface-divider)] flex items-center justify-between gap-2 text-xs leading-4 text-slate-600 dark:text-slate-300">
        <span className="truncate font-mono">{formatMissing(card.lastActivity)}</span>
        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          {card.id}
        </span>
      </div>
    </button>
  );
}

export function QueueBoardScreen({
  snapshot,
  locale,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  onSelectCard,
  t,
}: QueueBoardScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | CardStatus>('all');
  const [toolFilter, setToolFilter] = useState<'all' | AgentSourceTool>('all');
  const [hostFilter, setHostFilter] = useState<string>('all');
  const [laneFilter, setLaneFilter] = useState<'all' | LaneId>('all');
  const [flashMap, setFlashMap] = useState<Record<string, 'ignite' | 'settle'>>({});

  const cardElsRef = useRef<Map<string, HTMLButtonElement>>(new Map());
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const prevStatusRef = useRef<Map<string, CardStatus>>(new Map());

  const registerCardRef = (id: string, el: HTMLButtonElement | null) => {
    if (el) {
      cardElsRef.current.set(id, el);
    } else {
      cardElsRef.current.delete(id);
    }
  };

  const isStale = snapshot.health.stale;

  const projects = useMemo(
    () =>
      Array.from(
        new Set(snapshot.cards.map((c) => c.project).filter((v): v is string => Boolean(v)))
      ),
    [snapshot.cards]
  );

  const agents = useMemo(
    () =>
      Array.from(
        new Set(snapshot.cards.map((c) => c.agent).filter((v): v is string => Boolean(v)))
      ),
    [snapshot.cards]
  );

  const hosts = useMemo(() => snapshot.hosts ?? [], [snapshot.hosts]);

  const queueView = useMemo(
    () =>
      computeQueueColumnsView(snapshot.cards, {
        searchQuery,
        projectFilter,
        agentFilter,
        statusFilter,
        toolFilter,
        hostFilter,
        laneFilter,
      }),
    [
      snapshot.cards,
      projectFilter,
      agentFilter,
      statusFilter,
      toolFilter,
      hostFilter,
      laneFilter,
      searchQuery,
    ]
  );

  const hasActiveFilters = queueView.hasActiveFilters;
  const laneCounts = useMemo(() => deriveSnapshotLaneCounts(snapshot), [snapshot]);
  const laneOptions = useMemo(() => getLaneFilterOptions(snapshot, t), [snapshot, t]);
  const failuresToday = useMemo(() => countTodayFailures(snapshot), [snapshot]);
  const allFailures = snapshot.failures ?? [];
  const failureView = useMemo(
    () => filterFailures(allFailures, {searchQuery, laneFilter}),
    [allFailures, searchQuery, laneFilter]
  );
  const failureByCardId = useMemo(() => {
    const map = new Map<string, CardFailure>();
    for (const failure of allFailures) {
      if (!map.has(failure.cardId)) map.set(failure.cardId, failure);
    }
    return map;
  }, [allFailures]);

  const filteredCards = useMemo(
    () => queueView.columns.flatMap((col) => col.cards),
    [queueView]
  );

  const clearAllFilters = () => {
    setSearchQuery('');
    setProjectFilter('all');
    setAgentFilter('all');
    setStatusFilter('all');
    setToolFilter('all');
    setHostFilter('all');
    setLaneFilter('all');
  };

  // Spring FLIP animation when cards glide across columns or reorder
  useLayoutEffect(() => {
    const nextRects = new Map<string, DOMRect>();
    const nextStatuses = new Map<string, CardStatus>();
    const newFlashes: Record<string, 'ignite' | 'settle'> = {};

    filteredCards.forEach((card) => {
      nextStatuses.set(card.id, card.status);
      const el = cardElsRef.current.get(card.id);
      if (!el) return;

      const currentRect = el.getBoundingClientRect();
      nextRects.set(card.id, currentRect);

      const prevRect = prevRectsRef.current.get(card.id);
      const prevStatus = prevStatusRef.current.get(card.id);

      if (prevStatus && prevStatus !== card.status) {
        if (prevStatus === 'waiting' && card.status === 'running') {
          newFlashes[card.id] = 'ignite';
        } else if (prevStatus === 'running' && card.status === 'done') {
          newFlashes[card.id] = 'settle';
        }
      }

      if (!reducedMotion && !animationsPaused && prevRect) {
        const dx = prevRect.left - currentRect.left;
        const dy = prevRect.top - currentRect.top;
        if (Math.abs(dx) > 2 || Math.abs(dy) > 2) {
          el.style.transition = 'none';
          el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
          void el.getBoundingClientRect();
          requestAnimationFrame(() => {
            el.style.transition = 'transform 520ms cubic-bezier(0.22, 1.15, 0.36, 1)';
            el.style.transform = 'translate3d(0, 0, 0)';
          });
        }
      } else if (!reducedMotion && !animationsPaused && prevRectsRef.current.size > 0 && !prevRect) {
        // Newly visible card slides in smoothly
        el.style.transition = 'none';
        el.style.opacity = '0';
        el.style.transform = 'translate3d(0, 14px, 0) scale(0.98)';
        void el.getBoundingClientRect();
        requestAnimationFrame(() => {
          el.style.transition =
            'transform 380ms cubic-bezier(0.22, 1.15, 0.36, 1), opacity 260ms ease';
          el.style.opacity = '1';
          el.style.transform = 'translate3d(0, 0, 0) scale(1)';
        });
      }
    });

    prevRectsRef.current = nextRects;
    prevStatusRef.current = nextStatuses;

    if (Object.keys(newFlashes).length > 0) {
      setFlashMap((prev) => ({...prev, ...newFlashes}));
      const timer = window.setTimeout(() => {
        setFlashMap((prev) => {
          const copy = {...prev};
          for (const id of Object.keys(newFlashes)) {
            delete copy[id];
          }
          return copy;
        });
      }, 1050);
      return () => window.clearTimeout(timer);
    }
  }, [filteredCards, reducedMotion, animationsPaused]);

  const columnMeta: Record<CardStatus, {title: string; tone: CapsuleTone}> = {
    waiting: {title: t.columnWaiting, tone: 'waiting'},
    running: {title: t.columnRunning, tone: 'running'},
    parked: {title: t.columnParked, tone: 'parked'},
    done: {title: t.columnDoneToday, tone: 'verified'},
  };
  const claimOverview = deriveClaimOverview(snapshot.cards, snapshot.cardClaims ?? []);

  return (
    <div className="flex flex-col gap-6">
      {/* Top Toolbar: Persistent Done/Total + Search + Project/Agent/Status Filters */}
      <GlassCard className="p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
              {t.queueDoneTotal}:{' '}
              <span className="font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                {queueView.counts.doneToday}/{queueView.counts.totalToday}
              </span>
            </span>
            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>
            <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.laneCountsLabel}:
            </span>
            {laneOptions.map(({value: lane, label}) => {
              const counts = laneCounts[lane];
              const stuck = isLaneStuck(snapshot, lane);
              return (
                <span
                  key={lane}
                  className="inline-flex flex-wrap items-center gap-1.5 text-xs leading-4 text-slate-700 dark:text-slate-200"
                >
                  <span className={`lane-tag lane-frame-${getLaneVisualKind(lane)}`}>
                    {label}
                  </span>
                  <span className="font-mono tabular-nums">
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
            <span className="inline-flex items-center gap-1.5 text-xs leading-4 font-medium text-red-900 dark:text-red-200">
              {t.failuresTodayLabel}:{' '}
              <strong className="font-mono tabular-nums">{failuresToday}</strong>
            </span>
            <span aria-hidden="true" className="text-slate-400 hidden sm:inline">
              ·
            </span>
            <span className="inline-flex items-center gap-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t.v2BoardReadOnlyNote}</span>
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

        <LaneLegend t={t} />

        {/* Claim monitor strip: single-holder claims, lease states and listeners */}
        <div
          data-claim-monitor="true"
          data-claim-active={claimOverview.active}
          data-claim-expired={claimOverview.expired}
          data-claim-listeners={claimOverview.listeners}
          className="flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 border border-[var(--glass-rim-subtle)] bg-emerald-500/5 text-xs leading-4 text-slate-700 dark:text-slate-200"
        >
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
          <span className="font-bold text-slate-900 dark:text-white">{t.claimMonitorTitle}</span>
          <span className="font-mono tabular-nums">
            {t.claimMonitorActive}: <strong>{claimOverview.active}</strong>
          </span>
          <span aria-hidden="true" className="text-slate-400">·</span>
          <span className="font-mono tabular-nums">
            {t.claimMonitorExpired}: <strong>{claimOverview.expired}</strong>
          </span>
          <span aria-hidden="true" className="text-slate-400">·</span>
          <span className="font-mono tabular-nums">
            {t.claimMonitorListeners}: <strong>{claimOverview.listeners}</strong>
          </span>
          {claimOverview.holders.length > 0 && (
            <>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono text-[11px] break-all">
                {t.claimHolderLabel}: {claimOverview.holders.join(', ')}
              </span>
            </>
          )}
        </div>

        {/* Filter Controls */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-7 gap-3">
          <div className="relative">
            <Search
              className="h-4 w-4 text-slate-500 dark:text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchCardsPlaceholder}
              aria-label={t.searchCardsPlaceholder}
              className="min-h-[44px] w-full rounded-lg ps-9 pe-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus-visible:outline-2 focus-visible:outline-indigo-600"
            />
          </div>

          <select
            value={laneFilter}
            onChange={(e) => setLaneFilter(e.target.value as 'all' | LaneId)}
            aria-label={t.laneCountsLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllLanes}</option>
            {laneOptions.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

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
            onChange={(e) => setStatusFilter(e.target.value as 'all' | CardStatus)}
            aria-label={t.filterAllStatuses}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllStatuses}</option>
            <option value="waiting">{t.columnWaiting}</option>
            <option value="running">{t.columnRunning}</option>
            <option value="parked">{t.columnParked}</option>
            <option value="done">{t.columnDoneToday}</option>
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

      {/* Four Frosted-Glass Tray Columns (12-col desktop -> 3 cols each; 4-col mobile -> stacked) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4 items-start">
        {queueView.columns.map((col) => {
          const meta = columnMeta[col.status];
          const columnCards = col.cards;
          return (
            <section
              key={col.status}
              aria-label={meta.title}
              className="liquid-glass-tray min-w-0 rounded-2xl p-4 flex flex-col gap-4"
            >
              {/* Column Header with Reconciled Count */}
              <header className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[var(--surface-divider)]">
                <div className="flex flex-1 items-center gap-2 min-w-0">
                  <h2 className="sr-only">{meta.title}</h2>
                  <StatusCapsule tone={meta.tone} label={meta.title} stale={isStale} wrap />
                </div>
                <span className="font-mono text-sm leading-5 font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
                  {col.headerCountLabel}
                </span>
              </header>

              {/* Column Cards or Empty State */}
              {columnCards.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--glass-rim-subtle)] p-6 text-center flex flex-col items-center gap-2">
                  <Inbox
                    className="h-6 w-6 text-slate-500 dark:text-slate-400"
                    aria-hidden="true"
                  />
                  <p className="text-sm leading-5 font-medium text-slate-800 dark:text-slate-100">
                    {t.emptyColumnTitle}
                  </p>
                  <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                    {hasActiveFilters ? t.emptyColumnFilteredDesc : t.emptyColumnDesc}
                  </p>
                  {hasActiveFilters && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="mt-2 min-h-[44px] px-3 rounded-lg text-xs leading-4 font-medium bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                    >
                      {t.clearFilters}
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {columnCards.map((card) => (
                    <QueueCardButton
                      key={card.id}
                      card={card}
                      failure={failureByCardId.get(card.id) ?? null}
                      snapshot={snapshot}
                      locale={locale}
                      stale={isStale}
                      animationsPaused={animationsPaused}
                      reducedMotion={reducedMotion}
                      reducedQuality={reducedQuality}
                      flashState={flashMap[card.id]}
                      registerRef={registerCardRef}
                      onSelect={onSelectCard}
                      t={t}
                    />
                  ))}
                </div>
              )}
            </section>
          );
        })}

        {/* Failures column derived from reports/ and outbox files */}
        <section
          aria-label={t.failuresColumnTitle}
          className="liquid-glass-tray min-w-0 rounded-2xl p-4 flex flex-col gap-4"
        >
          <header className="flex items-center justify-between gap-2 pb-3 border-b border-[var(--surface-divider)]">
            <div className="flex items-center gap-2 min-w-0">
              <h2 className="sr-only">{t.failuresColumnTitle}</h2>
              <StatusCapsule tone="error" label={t.failuresColumnTitle} stale={isStale} />
            </div>
            <span className="font-mono text-sm leading-5 font-bold tabular-nums text-slate-900 dark:text-white shrink-0">
              {failureView.length === allFailures.length
                ? String(failureView.length)
                : `${failureView.length}/${allFailures.length}`}
            </span>
          </header>

          {failureView.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--glass-rim-subtle)] p-6 text-center flex flex-col items-center gap-2">
              <ShieldCheck className="h-6 w-6 text-slate-500 dark:text-slate-400" aria-hidden="true" />
              <p className="text-sm leading-5 font-medium text-slate-800 dark:text-slate-100">
                {t.noFailures}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {failureView.map((failure) => {
                const kindLabel = t[getFailureKindTranslationKey(failure.kind)];
                const matchedCard = snapshot.cards.find((card) => card.id === failure.cardId) ?? null;
                const failureLaneKind = getLaneVisualKind(failure.lane);
                return (
                  <div
                    key={`${failure.id}-${failure.source}-${failure.occurredAt ?? ''}`}
                    data-card-lane-kind={failureLaneKind}
                    data-lane-frame={failureLaneKind}
                    className={[
                      'rounded-xl p-3 bg-red-500/5 flex flex-col gap-2',
                      getLaneFrameClass(failure.lane),
                    ].join(' ')}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span
                        className={[
                          'px-2 py-0.5 rounded-md text-[11px] leading-4 font-bold border',
                          failure.kind === 'budget' || failure.kind === 'decision'
                            ? 'bg-amber-500/15 border-amber-500/40 text-amber-950 dark:text-amber-100'
                            : 'bg-red-500/15 border-red-500/40 text-red-950 dark:text-red-100',
                        ].join(' ')}
                      >
                        {kindLabel}
                      </span>
                      <LaneBadge lane={failure.lane} t={t} />
                    </div>
                    <FailureTriageBadge failure={failure} t={t} />
                    <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white break-words">
                      {failure.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] leading-4">
                      <span className="px-1.5 py-0.5 rounded bg-red-500/10 border border-red-500/30 font-mono text-red-900 dark:text-red-200 break-all">
                        {t.failureReasonLabel}: {failure.reason}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-500/10 text-slate-700 dark:text-slate-200">
                        {failure.source === 'outbox'
                          ? t.failureSourceOutbox
                          : t.failureSourceReport}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] leading-4 text-slate-600 dark:text-slate-300">
                      <span className="truncate font-mono">
                        {failure.occurredAt
                          ? failure.occurredAt.slice(0, 16).replace('T', ' ')
                          : '—'}
                      </span>
                      {matchedCard && (
                        <button
                          type="button"
                          onClick={() => onSelectCard(matchedCard)}
                          className="min-h-[32px] px-2 rounded-lg text-[11px] font-medium bg-indigo-500/10 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition shrink-0"
                        >
                          {t.inspectCard}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
