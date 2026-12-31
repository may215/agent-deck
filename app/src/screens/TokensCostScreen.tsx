import {useMemo, useState} from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Cpu,
  Download,
  FileJson,
  Flame,
  Inbox,
  Lock,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot, AgentSession, DeckCard} from '../types/snapshot.ts';
import {formatInteger, formatMinutes, formatMissing, formatUsd} from '../lib/format.ts';
import {
  UNKNOWN_MODEL_KEY,
  buildModelBreakdown,
  hasModelSource,
  type ModelBreakdownRow,
} from '../lib/modelBreakdown.ts';
import {
  aggregateCardsByField,
  buildCardAnalyticsRow,
  buildSessionSavingRows,
  buildTokensCsv,
  buildTokensJson,
  computeCacheHitRate,
  computeCostPerCompletedCard,
  sumCardTokenBreakdowns,
  type CardAnalyticsRow,
  type GroupAnalyticsRow,
} from '../lib/tokensAnalytics.ts';
import {
  AnimatedNumber,
  GlassCard,
  LiquidProgressBar,
  StatusCapsule,
  TokenStreamPulses,
} from '../components/GlassPrimitives.tsx';
import {ModelTag} from '../components/ModelTag.tsx';
import {LaneBadge} from '../components/LaneFrame.tsx';
import {getLaneFrameClass, getLaneVisualKind} from '../lib/laneVisuals.ts';

interface TokensCostScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  animationsPaused: boolean;
  reducedMotion: boolean;
  reducedQuality: boolean;
  onSelectCard: (card: DeckCard) => void;
  onSelectSession: (session: AgentSession) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  t: TranslationDict;
}

type BreakdownTab = 'card' | 'agent' | 'model' | 'project';
type SortKey =
  | 'name'
  | 'activeTokens'
  | 'cacheRead'
  | 'cacheHitRate'
  | 'utilization'
  | 'burnRate'
  | 'costUsd'
  | 'cards';

function matchesModelFilter(cardModel: string | null | undefined, filter: string): boolean {
  if (filter === 'all') return true;
  if (filter === UNKNOWN_MODEL_KEY) return !hasModelSource(cardModel);
  return hasModelSource(cardModel) && cardModel.trim() === filter;
}

export function TokensCostScreen({
  snapshot,
  locale,
  animationsPaused,
  reducedMotion,
  reducedQuality,
  onSelectCard,
  onSelectSession,
  onNotify,
  t,
}: TokensCostScreenProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [agentFilter, setAgentFilter] = useState<string>('all');
  const [modelFilter, setModelFilter] = useState<string>('all');
  const [activeTab, setActiveTab] = useState<BreakdownTab>('card');
  const [sortKey, setSortKey] = useState<SortKey>('costUsd');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [activeDayIndex, setActiveDayIndex] = useState<number | null>(null);

  const isStale = snapshot.health.stale;
  const numLocale = locale === 'he' ? 'he-IL' : 'en-US';
  const hasRunningCard = snapshot.cards.some((c) => c.status === 'running');
  const streamActive = !isStale && !animationsPaused && !reducedMotion && !reducedQuality && hasRunningCard;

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

  const models = useMemo(
    () =>
      Array.from(
        new Set(
          snapshot.cards
            .map((c) => c.model)
            .filter(hasModelSource)
            .map((m) => m.trim())
        )
      ),
    [snapshot.cards]
  );

  const hasUnknownModelCards = useMemo(
    () => snapshot.cards.some((c) => !hasModelSource(c.model)),
    [snapshot.cards]
  );

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    projectFilter !== 'all' ||
    agentFilter !== 'all' ||
    modelFilter !== 'all';

  const clearAllFilters = () => {
    setSearchQuery('');
    setProjectFilter('all');
    setAgentFilter('all');
    setModelFilter('all');
  };

  const filteredCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.cards.filter((card) => {
      if (projectFilter !== 'all' && card.project !== projectFilter) return false;
      if (agentFilter !== 'all' && card.agent !== agentFilter) return false;
      if (!matchesModelFilter(card.model, modelFilter)) return false;
      if (q) {
        const haystack = [card.id, card.title, card.project, card.agent, card.model]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.cards, projectFilter, agentFilter, modelFilter, searchQuery]);

  const cardRows = useMemo(
    () => filteredCards.map((c) => buildCardAnalyticsRow(c)),
    [filteredCards]
  );

  // Today totals: single source of truth from sumCardTokenBreakdowns(filteredCards)
  // Unfiltered matches snapshot.totals.today, 5 buckets, Overview today total, and 7-day today entry identically
  const heroTotals = useMemo(() => {
    const summed = sumCardTokenBreakdowns(filteredCards);
    const doneCards = filteredCards.filter((c) => c.status === 'done');

    return {
      totalTokens: summed.allTokens,
      costUsd: summed.costUsd,
      doneCount: doneCards.length,
      totalCount: filteredCards.length,
      input: summed.input,
      output: summed.output,
      reasoning: summed.reasoning,
      cacheRead: summed.cacheRead,
      cacheWrite: summed.cacheWrite,
      cacheHitRate: computeCacheHitRate(summed.input, summed.cacheRead),
      costPerCompletedCard: computeCostPerCompletedCard(summed.costUsd, doneCards.length),
    };
  }, [filteredCards]);

  // Burn rate across cards with elapsedMinutes > 0 and tokens
  const aggregateBurn = useMemo(() => {
    let totalActive = 0;
    let totalMinutes = 0;
    let totalCost = 0;
    for (const row of cardRows) {
      if (row.activeTokens !== null && row.card.elapsedMinutes && row.card.elapsedMinutes > 0) {
        totalActive += row.activeTokens;
        totalMinutes += row.card.elapsedMinutes;
        totalCost += row.card.costUsd ?? 0;
      }
    }
    return {
      tokensPerMin: totalMinutes > 0 ? Math.round(totalActive / totalMinutes) : null,
      usdPerHour: totalMinutes > 0 ? Number(((totalCost / totalMinutes) * 60).toFixed(2)) : null,
    };
  }, [cardRows]);

  const overBudgetRows = useMemo(
    () =>
      cardRows.filter(
        (r) =>
          r.isOverBudget ||
          (r.tokenRatio !== null && r.tokenRatio >= 0.85) ||
          (r.timeRatio !== null && r.timeRatio >= 0.85)
      ),
    [cardRows]
  );

  const strictOverBudgetCount = useMemo(
    () => cardRows.filter((r) => r.isOverBudget).length,
    [cardRows]
  );

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snapshot.sessions.filter((s) => {
      if (projectFilter !== 'all' && s.project !== projectFilter) return false;
      if (agentFilter !== 'all' && s.agent !== agentFilter) return false;
      if (!matchesModelFilter(s.model, modelFilter)) return false;
      if (q) {
        const haystack = [s.id, s.title, s.project, s.agent, s.model]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.sessions, projectFilter, agentFilter, modelFilter, searchQuery]);

  const sessionSavingRows = useMemo(
    () => buildSessionSavingRows(filteredSessions),
    [filteredSessions]
  );

  // Breakdown aggregations + sorting
  const modelRows = useMemo(
    () => buildModelBreakdown(cardRows.map((r) => r.card)),
    [cardRows]
  );

  const groupedRows = useMemo(() => {
    if (activeTab === 'card' || activeTab === 'model') return [];
    return aggregateCardsByField(cardRows, activeTab);
  }, [activeTab, cardRows]);

  const toggleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const sortedCardRows = useMemo(() => {
    const copy = [...cardRows];
    const mult = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortKey) {
        case 'name':
          return a.card.title.localeCompare(b.card.title) * mult;
        case 'activeTokens':
          return ((a.activeTokens ?? -1) - (b.activeTokens ?? -1)) * mult;
        case 'cacheRead':
          return ((a.card.tokens?.cacheRead ?? -1) - (b.card.tokens?.cacheRead ?? -1)) * mult;
        case 'cacheHitRate':
          return ((a.cacheHitRate ?? -1) - (b.cacheHitRate ?? -1)) * mult;
        case 'utilization':
          return ((a.tokenRatio ?? -1) - (b.tokenRatio ?? -1)) * mult;
        case 'burnRate':
          return ((a.burnRateTokensPerMin ?? -1) - (b.burnRateTokensPerMin ?? -1)) * mult;
        case 'costUsd':
          return ((a.card.costUsd ?? -1) - (b.card.costUsd ?? -1)) * mult;
        default:
          return 0;
      }
    });
    return copy;
  }, [cardRows, sortKey, sortDir]);

  const sortedGroupRows = useMemo(() => {
    const copy = [...groupedRows];
    const mult = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortKey) {
        case 'name':
          return a.label.localeCompare(b.label) * mult;
        case 'cards':
          return (a.cardCount - b.cardCount) * mult;
        case 'activeTokens':
          return (a.activeTokens - b.activeTokens) * mult;
        case 'cacheRead':
          return (a.cacheRead - b.cacheRead) * mult;
        case 'cacheHitRate':
          return ((a.cacheHitRate ?? -1) - (b.cacheHitRate ?? -1)) * mult;
        case 'utilization':
          return ((a.utilizationRatio ?? -1) - (b.utilizationRatio ?? -1)) * mult;
        case 'costUsd':
          return (a.costUsd - b.costUsd) * mult;
        default:
          return 0;
      }
    });
    return copy;
  }, [groupedRows, sortKey, sortDir]);

  const sortedModelRows = useMemo(() => {
    const copy = [...modelRows];
    const mult = sortDir === 'asc' ? 1 : -1;
    copy.sort((a, b) => {
      switch (sortKey) {
        case 'name': {
          const aLabel = a.isUnknown ? t.modelUnknown : a.model ?? '';
          const bLabel = b.isUnknown ? t.modelUnknown : b.model ?? '';
          return aLabel.localeCompare(bLabel) * mult;
        }
        case 'cards':
          return (a.cardCount - b.cardCount) * mult;
        case 'activeTokens':
          return (a.activeTokens - b.activeTokens) * mult;
        case 'cacheRead':
          return (a.cacheRead - b.cacheRead) * mult;
        case 'costUsd':
          return (a.costUsd - b.costUsd) * mult;
        default:
          return 0;
      }
    });
    return copy;
  }, [modelRows, sortKey, sortDir, t.modelUnknown]);

  // Download triggers for CSV / JSON export
  const triggerDownload = (filename: string, content: string, mime: string) => {
    try {
      const blob = new Blob([content], {type: mime});
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      onNotify('success', t.exportSuccessToast);
    } catch {
      onNotify('error', t.exportErrorToast);
    }
  };

  // 7-day chart geometry
  const dailyData = snapshot.totals.sevenDays.daily;
  const maxDailyTokens = Math.max(1, ...dailyData.map((d) => d.tokens));
  const maxDailyCost = Math.max(0.1, ...dailyData.map((d) => d.costUsd));
  const sevenDayCostTotal = dailyData.reduce((acc, d) => acc + d.costUsd, 0);
  const sevenDayTokensTotal = dailyData.reduce((acc, d) => acc + d.tokens, 0);
  const sevenDayDoneTotal = dailyData.reduce((acc, d) => acc + d.done, 0);

  const chartWidth = 700;
  const chartHeight = 200;
  const padX = 36;
  const padTop = 20;
  const padBottom = 16;
  const plotW = chartWidth - padX * 2;
  const plotH = chartHeight - padTop - padBottom;
  const slotW = dailyData.length > 0 ? plotW / dailyData.length : plotW;

  const costLinePoints = dailyData
    .map((d, idx) => {
      const cx = padX + slotW * idx + slotW / 2;
      const cy = padTop + plotH - (d.costUsd / maxDailyCost) * (plotH * 0.88);
      return `${cx.toFixed(1)},${cy.toFixed(1)}`;
    })
    .join(' ');

  const areaPath =
    dailyData.length > 0
      ? `M ${(padX + slotW / 2).toFixed(1)} ${(padTop + plotH).toFixed(1)} ` +
        dailyData
          .map((d, idx) => {
            const cx = padX + slotW * idx + slotW / 2;
            const cy = padTop + plotH - (d.tokens / maxDailyTokens) * (plotH * 0.9);
            return `L ${cx.toFixed(1)} ${cy.toFixed(1)}`;
          })
          .join(' ') +
        ` L ${(padX + slotW * (dailyData.length - 1) + slotW / 2).toFixed(1)} ${(
          padTop + plotH
        ).toFixed(1)} Z`
      : '';

  const formatDayShort = (isoDate: string) => {
    const dt = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) return isoDate;
    return new Intl.DateTimeFormat(numLocale, {month: 'numeric', day: 'numeric'}).format(dt);
  };

  const formatDayLong = (isoDate: string) => {
    const dt = new Date(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(dt.getTime())) return isoDate;
    return new Intl.DateTimeFormat(numLocale, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    }).format(dt);
  };

  const compositionTotal = Math.max(
    1,
    heroTotals.input +
      heroTotals.output +
      heroTotals.reasoning +
      heroTotals.cacheRead +
      heroTotals.cacheWrite
  );

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="h-3.5 w-3.5 opacity-55 shrink-0" aria-hidden="true" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" aria-hidden="true" />
    ) : (
      <ArrowDown className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-300 shrink-0" aria-hidden="true" />
    );
  };

  const SortHeaderButton = ({
    columnKey,
    label,
    alignEnd = false,
  }: {
    columnKey: SortKey;
    label: string;
    alignEnd?: boolean;
  }) => (
    <th
      scope="col"
      aria-sort={
        sortKey !== columnKey ? 'none' : sortDir === 'asc' ? 'ascending' : 'descending'
      }
      className="py-3 px-3 text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap"
    >
      <button
        type="button"
        onClick={() => toggleSort(columnKey)}
        className={[
          'min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-1.5 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition',
          alignEnd ? 'ms-auto' : '',
        ].join(' ')}
      >
        <span>{label}</span>
        {renderSortIcon(columnKey)}
      </button>
    </th>
  );

  return (
    <div className="grid grid-cols-4 lg:grid-cols-12 gap-4 lg:gap-6">
      {/* Row 0: Filters & Export Toolbar */}
      <GlassCard className="col-span-4 lg:col-span-12 p-4 sm:p-5 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 text-xs leading-4 text-slate-600 dark:text-slate-300">
              <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t.tokensFiltersReadOnlyNote}</span>
            </span>
            {hasActiveFilters && (
              <>
                <span aria-hidden="true" className="text-slate-400">
                  ·
                </span>
                <span className="text-xs leading-4 font-medium font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                  {t.filteredScopeLabel}: {filteredCards.length}/{snapshot.cards.length}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition whitespace-nowrap"
              >
                <X className="h-3.5 w-3.5" />
                <span>{t.clearFilters}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `agent-deck-tokens-${snapshot.health.capturedAt.slice(0, 10)}.csv`,
                  buildTokensCsv(snapshot, cardRows),
                  'text/csv;charset=utf-8'
                )
              }
              className="min-h-[44px] px-3.5 inline-flex items-center gap-2 rounded-lg text-xs leading-4 font-medium bg-indigo-600/12 text-indigo-900 dark:text-indigo-100 border border-indigo-500/30 hover:bg-indigo-600/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition whitespace-nowrap"
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t.exportCsv}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                triggerDownload(
                  `agent-deck-tokens-${snapshot.health.capturedAt.slice(0, 10)}.json`,
                  buildTokensJson(snapshot, cardRows),
                  'application/json;charset=utf-8'
                )
              }
              className="min-h-[44px] px-3.5 inline-flex items-center gap-2 rounded-lg text-xs leading-4 font-medium bg-cyan-600/12 text-cyan-950 dark:text-cyan-100 border border-cyan-500/30 hover:bg-cyan-600/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition whitespace-nowrap"
            >
              <FileJson className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{t.exportJson}</span>
            </button>
          </div>
        </div>

        {/* Filter Inputs */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search
              className="h-4 w-4 text-slate-500 dark:text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.searchTokensPlaceholder}
              aria-label={t.searchTokensPlaceholder}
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
            value={modelFilter}
            onChange={(e) => setModelFilter(e.target.value)}
            aria-label={t.modelLabel}
            className="min-h-[44px] w-full rounded-lg px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <option value="all">{t.filterAllModels}</option>
            {models.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
            {hasUnknownModelCards && (
              <option value={UNKNOWN_MODEL_KEY}>{t.filterUnknownModel}</option>
            )}
          </select>
        </div>
      </GlassCard>

      {/* Row 1: Primary Focal Anchor — Today Totals & Token Breakdown (8 cols) */}
      <GlassCard
        running={hasRunningCard && !isStale && !animationsPaused}
        thinking={hasRunningCard && !isStale && !animationsPaused}
        className="col-span-4 lg:col-span-8 p-5 sm:p-6 flex flex-col justify-between gap-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <StatusCapsule
              tone={hasRunningCard ? 'running' : 'neutral'}
              label={t.tokensHeroTitle}
              stale={isStale || animationsPaused}
            />
            <TokenStreamPulses active={streamActive} />
          </div>
          <span className="text-xs leading-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {t.completedCards}:{' '}
            <strong className="text-slate-900 dark:text-white">
              <AnimatedNumber value={heroTotals.doneCount} />/{heroTotals.totalCount}
            </strong>
          </span>
        </div>

        {/* Hero KPI Numbers */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.totalCost}
            </span>
            <span className="text-3xl leading-10 font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
              <AnimatedNumber value={heroTotals.costUsd} formatter={formatUsd} />
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.totalTokens}
            </span>
            <span className="text-3xl leading-10 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              <AnimatedNumber
                value={heroTotals.totalTokens}
                formatter={(n) => formatInteger(Math.round(n), numLocale)}
              />
            </span>
          </div>

          <div className="flex flex-col gap-1">
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.costPerDoneCardLabel}
            </span>
            <span className="text-3xl leading-10 font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {heroTotals.costPerCompletedCard !== null ? (
                <AnimatedNumber value={heroTotals.costPerCompletedCard} formatter={formatUsd} />
              ) : (
                '—'
              )}
            </span>
          </div>
        </div>

        {/* Proportional Token Composition Liquid Bar */}
        <div className="flex flex-col gap-2">
          <div
            className="liquid-fill-track h-3 w-full rounded-full flex overflow-hidden"
            aria-label={t.tokensBreakdownTitle}
          >
            <div
              className="h-full bg-indigo-600 dark:bg-indigo-400 transition-[width] duration-300"
              style={{width: `${(heroTotals.input / compositionTotal) * 100}%`}}
              title={`${t.tokensInput}: ${formatInteger(heroTotals.input, numLocale)}`}
            />
            <div
              className="h-full bg-cyan-600 dark:bg-cyan-400 transition-[width] duration-300"
              style={{width: `${(heroTotals.output / compositionTotal) * 100}%`}}
              title={`${t.tokensOutput}: ${formatInteger(heroTotals.output, numLocale)}`}
            />
            <div
              className="h-full bg-violet-600 dark:bg-violet-400 transition-[width] duration-300"
              style={{width: `${(heroTotals.reasoning / compositionTotal) * 100}%`}}
              title={`${t.tokensReasoning}: ${formatInteger(heroTotals.reasoning, numLocale)}`}
            />
            <div
              className="h-full bg-emerald-600 dark:bg-emerald-400 transition-[width] duration-300"
              style={{width: `${(heroTotals.cacheRead / compositionTotal) * 100}%`}}
              title={`${t.tokensCacheRead}: ${formatInteger(heroTotals.cacheRead, numLocale)}`}
            />
            <div
              className="h-full bg-amber-500 dark:bg-amber-400 transition-[width] duration-300"
              style={{width: `${(heroTotals.cacheWrite / compositionTotal) * 100}%`}}
              title={`${t.tokensCacheWrite}: ${formatInteger(heroTotals.cacheWrite, numLocale)}`}
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 border-t border-[var(--surface-divider)]">
            {[
              {label: t.tokensInput, value: heroTotals.input, dot: 'bg-indigo-600 dark:bg-indigo-400'},
              {label: t.tokensOutput, value: heroTotals.output, dot: 'bg-cyan-600 dark:bg-cyan-400'},
              {
                label: t.tokensReasoning,
                value: heroTotals.reasoning,
                dot: 'bg-violet-600 dark:bg-violet-400',
              },
              {
                label: t.tokensCacheRead,
                value: heroTotals.cacheRead,
                dot: 'bg-emerald-600 dark:bg-emerald-400',
              },
              {
                label: t.tokensCacheWrite,
                value: heroTotals.cacheWrite,
                dot: 'bg-amber-500 dark:bg-amber-400',
              },
            ].map((item) => (
              <div key={item.label} className="flex flex-col gap-0.5">
                <span className="inline-flex items-center gap-1.5 text-xs leading-4 text-slate-500 dark:text-slate-400">
                  <span className={`h-2 w-2 rounded-full shrink-0 ${item.dot}`} aria-hidden="true" />
                  <span>{item.label}</span>
                </span>
                <span className="font-mono text-sm leading-5 font-bold tabular-nums text-slate-900 dark:text-white">
                  <AnimatedNumber
                    value={item.value}
                    formatter={(n) => formatInteger(Math.round(n), numLocale)}
                  />
                </span>
              </div>
            ))}
          </div>
        </div>
      </GlassCard>

      {/* Row 1 Side: Efficiency, Cache Hit Rate & Over-Budget Count (4 cols) */}
      <GlassCard className="col-span-4 lg:col-span-4 p-5 sm:p-6 flex flex-col justify-between gap-4">
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs leading-4 font-medium text-slate-600 dark:text-slate-300">
              {t.cacheHitRateLabel}
            </span>
            <span className="text-xl leading-7 font-bold font-mono tabular-nums text-cyan-800 dark:text-cyan-300">
              {heroTotals.cacheHitRate !== null ? (
                <AnimatedNumber
                  value={heroTotals.cacheHitRate}
                  formatter={(v) => `${v.toFixed(1)}%`}
                />
              ) : (
                '—'
              )}
            </span>
          </div>
          <LiquidProgressBar
            value={heroTotals.cacheHitRate ?? 0}
            max={100}
            tone="cyan"
            ariaLabel={t.cacheHitRateLabel}
          />
          <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
            {t.cacheHitFormulaHint}
          </span>
        </div>

        <div className="pt-3 border-t border-[var(--surface-divider)] flex items-center justify-between gap-2">
          <div className="flex flex-col gap-0.5">
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.activeBurnRateLabel}
            </span>
            <span className="font-mono text-sm leading-5 font-bold tabular-nums text-slate-900 dark:text-white">
              {aggregateBurn.tokensPerMin !== null ? (
                <>
                  <AnimatedNumber
                    value={aggregateBurn.tokensPerMin}
                    formatter={(v) => formatInteger(Math.round(v), numLocale)}
                  />{' '}
                  {t.tokensPerMinUnit}
                </>
              ) : (
                '—'
              )}
            </span>
          </div>
          <span className="font-mono text-xs leading-4 tabular-nums text-slate-700 dark:text-slate-200">
            {aggregateBurn.usdPerHour !== null
              ? `${formatUsd(aggregateBurn.usdPerHour)} · ${t.usdPerHourUnit}`
              : '—'}
          </span>
        </div>

        <div
          className={[
            'pt-3 border-t border-[var(--surface-divider)] flex items-center justify-between gap-2 rounded-xl p-3',
            strictOverBudgetCount > 0
              ? 'bg-amber-500/12 border border-amber-500/35'
              : 'bg-emerald-500/10 border border-emerald-500/25',
          ].join(' ')}
        >
          <div className="flex items-center gap-2 min-w-0">
            {strictOverBudgetCount > 0 ? (
              <AlertTriangle
                className="h-4 w-4 text-amber-700 dark:text-amber-300 shrink-0"
                aria-hidden="true"
              />
            ) : (
              <CheckCircle2
                className="h-4 w-4 text-emerald-700 dark:text-emerald-300 shrink-0"
                aria-hidden="true"
              />
            )}
            <span className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
              {strictOverBudgetCount > 0 ? t.overBudgetCountLabel : t.withinBudgetLabel}
            </span>
          </div>
          <span
            className={[
              'font-mono text-base leading-6 font-bold tabular-nums shrink-0',
              strictOverBudgetCount > 0
                ? 'text-amber-900 dark:text-amber-200'
                : 'text-emerald-900 dark:text-emerald-200',
            ].join(' ')}
          >
            {strictOverBudgetCount}
          </span>
        </div>
      </GlassCard>

      {/* Row 2: 7-Day Indigo-to-Cyan Liquid Chart (12 cols) */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-4 overflow-visible">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
              {t.sevenDayChartTitle}
            </h2>
            <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.sevenDayChartSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs leading-4">
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
              <span
                className="h-2.5 w-4 rounded-sm bg-gradient-to-r from-indigo-600 to-cyan-500 shrink-0"
                aria-hidden="true"
              />
              <span>
                {t.sevenDayBarLegend}:{' '}
                <strong className="font-mono tabular-nums">
                  {formatInteger(sevenDayTokensTotal, numLocale)}
                </strong>
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-200">
              <span className="h-0.5 w-4 bg-cyan-500 shrink-0" aria-hidden="true" />
              <span>
                {t.sevenDayCostLegend}:{' '}
                <strong className="font-mono tabular-nums">{formatUsd(sevenDayCostTotal)}</strong>
              </span>
            </span>
            <span className="text-slate-700 dark:text-slate-200 font-mono tabular-nums">
              {t.sevenDayDoneLegend}: <strong>{sevenDayDoneTotal}</strong>
            </span>
          </div>
        </div>

        {/* Interactive SVG + Overlay Columns */}
        <div className="relative pt-2" dir="ltr">
          {/* Tooltip anchored above active day */}
          {activeDayIndex !== null && dailyData[activeDayIndex] && (
            <div
              role="status"
              className="liquid-glass-chrome absolute top-0 z-20 rounded-xl px-3.5 py-2.5 text-xs leading-4 shadow-lg pointer-events-none"
              style={{
                left: `${Math.min(82, Math.max(18, ((activeDayIndex + 0.5) / dailyData.length) * 100))}%`,
                transform: 'translateX(-50%)',
              }}
              dir={locale === 'he' ? 'rtl' : 'ltr'}
            >
              <p className="font-bold text-slate-900 dark:text-white mb-1">
                {formatDayLong(dailyData[activeDayIndex].date)}
              </p>
              <div className="flex flex-col gap-0.5 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                <span>
                  {t.sevenDayBarLegend}:{' '}
                  <strong>{formatInteger(dailyData[activeDayIndex].tokens, numLocale)}</strong>
                </span>
                <span>
                  {t.costLabel}:{' '}
                  <strong>{formatUsd(dailyData[activeDayIndex].costUsd)}</strong>
                </span>
                <span>
                  {t.completedCards}: <strong>{dailyData[activeDayIndex].done}</strong>
                </span>
              </div>
            </div>
          )}

          <svg
            viewBox={`0 0 ${chartWidth} ${chartHeight}`}
            className="w-full h-52 overflow-visible"
            role="img"
            aria-label={t.sevenDayChartTitle}
          >
            <defs>
              <linearGradient id="liquidBarGrad" x1="0%" y1="100%" x2="0%" y2="0%">
                <stop offset="0%" stopColor="#4F46E5" stopOpacity="0.88" />
                <stop offset="60%" stopColor="#6366F1" stopOpacity="0.82" />
                <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.92" />
              </linearGradient>
              <linearGradient id="liquidAreaGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.22" />
                <stop offset="100%" stopColor="#4F46E5" stopOpacity="0.02" />
              </linearGradient>
            </defs>

            {/* Horizontal hairline grid */}
            {[0.25, 0.5, 0.75, 1].map((frac) => {
              const y = padTop + plotH * (1 - frac);
              return (
                <line
                  key={frac}
                  x1={padX}
                  x2={chartWidth - padX}
                  y1={y}
                  y2={y}
                  stroke="currentColor"
                  strokeOpacity="0.08"
                  strokeDasharray="4 4"
                />
              );
            })}

            {/* Soft liquid area envelope */}
            {areaPath && <path d={areaPath} fill="url(#liquidAreaGrad)" />}

            {/* Daily liquid bars */}
            {dailyData.map((day, idx) => {
              const barW = Math.min(44, slotW * 0.52);
              const barH = Math.max(8, (day.tokens / maxDailyTokens) * (plotH * 0.9));
              const x = padX + slotW * idx + (slotW - barW) / 2;
              const y = padTop + plotH - barH;
              const isSelected = activeDayIndex === idx;

              return (
                <g key={day.date}>
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={8}
                    fill="url(#liquidBarGrad)"
                    opacity={activeDayIndex === null || isSelected ? 1 : 0.55}
                    className="transition-opacity duration-150"
                  />
                  {isSelected && (
                    <rect
                      x={x - 2}
                      y={y - 2}
                      width={barW + 4}
                      height={barH + 4}
                      rx={10}
                      fill="none"
                      stroke="#22D3EE"
                      strokeWidth="2"
                    />
                  )}
                </g>
              );
            })}

            {/* Cost polyline + point nodes */}
            {dailyData.length > 1 && (
              <polyline
                fill="none"
                stroke="#0891B2"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={costLinePoints}
              />
            )}

            {dailyData.map((day, idx) => {
              const cx = padX + slotW * idx + slotW / 2;
              const cy = padTop + plotH - (day.costUsd / maxDailyCost) * (plotH * 0.88);
              const isSelected = activeDayIndex === idx;
              return (
                <circle
                  key={`${day.date}-pt`}
                  cx={cx}
                  cy={cy}
                  r={isSelected ? 6 : 4}
                  fill="#22D3EE"
                  stroke="#0F172A"
                  strokeWidth="1.5"
                />
              );
            })}
          </svg>

          {/* Interactive Hit Columns + Localized Day & Done Labels */}
          <div
            className="grid gap-1 mt-1"
            style={{
              gridTemplateColumns: `repeat(${dailyData.length}, minmax(0, 1fr))`,
              paddingInline: '5%',
            }}
          >
            {dailyData.map((day, idx) => {
              const isSelected = activeDayIndex === idx;
              return (
                <button
                  key={day.date}
                  type="button"
                  onMouseEnter={() => setActiveDayIndex(idx)}
                  onMouseLeave={() => setActiveDayIndex((cur) => (cur === idx ? null : cur))}
                  onFocus={() => setActiveDayIndex(idx)}
                  onBlur={() => setActiveDayIndex((cur) => (cur === idx ? null : cur))}
                  onClick={() => setActiveDayIndex((cur) => (cur === idx ? null : idx))}
                  aria-pressed={isSelected}
                  className={[
                    'min-h-[44px] rounded-lg px-1 py-1.5 flex flex-col items-center justify-center gap-0.5 text-center transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                    isSelected ? 'bg-indigo-500/15' : 'hover:bg-indigo-500/8',
                  ].join(' ')}
                >
                  <span className="text-xs leading-4 font-medium text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                    {formatDayShort(day.date)}
                  </span>
                  <span className="text-[11px] leading-4 text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {day.done}✓ · {formatUsd(day.costUsd)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </GlassCard>

      {/* Row 3: Breakdowns — Per Card / Agent / Model / Project Sortable Table (12 cols) */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.breakdownTitle}
          </h2>

          {/* Segmented Tab Controls */}
          <div
            role="tablist"
            aria-label={t.breakdownTitle}
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-indigo-500/8 border border-[var(--glass-rim-subtle)]"
          >
            {(
              [
                {id: 'card', label: t.tabByCard},
                {id: 'agent', label: t.tabByAgent},
                {id: 'model', label: t.tabByModel},
                {id: 'project', label: t.tabByProject},
              ] as const
            ).map((tab) => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => {
                    setActiveTab(tab.id);
                    if (tab.id === 'card' && sortKey === 'cards') setSortKey('costUsd');
                    if (tab.id !== 'card' && sortKey === 'burnRate') setSortKey('costUsd');
                  }}
                  className={[
                    'min-h-[40px] px-3 rounded-lg text-xs leading-4 font-medium transition whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-indigo-600',
                    selected
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-500/12',
                  ].join(' ')}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {cardRows.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--glass-rim-subtle)] p-8 text-center flex flex-col items-center gap-2">
            <Inbox className="h-7 w-7 text-slate-500 dark:text-slate-400" aria-hidden="true" />
            <p className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
              {t.emptyTokensTitle}
            </p>
            <p className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.emptyTokensDesc}
            </p>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-2 min-h-[44px] px-4 rounded-lg text-xs leading-4 font-medium bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                {t.clearFilters}
              </button>
            )}
          </div>
        ) : activeTab === 'model' ? (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-start border-collapse min-w-[920px]">
              <thead>
                <tr className="border-b border-[var(--surface-divider)]">
                  <SortHeaderButton columnKey="name" label={t.colName} />
                  <SortHeaderButton columnKey="cards" label={t.colCardsCount} />
                  <SortHeaderButton columnKey="activeTokens" label={t.colActiveTokens} />
                  <SortHeaderButton columnKey="cacheRead" label={t.tokensCacheRead} />
                  <th
                    scope="col"
                    className="py-3 px-3 text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    {t.tokensCacheWrite}
                  </th>
                  <th
                    scope="col"
                    className="py-3 px-3 text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    {t.totalTokens}
                  </th>
                  <SortHeaderButton columnKey="costUsd" label={t.costLabel} />
                  <th
                    scope="col"
                    className="py-3 px-3 text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    {t.colTokenShare}
                  </th>
                  <th
                    scope="col"
                    className="py-3 px-3 text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 whitespace-nowrap"
                  >
                    {t.colCostShare}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--surface-divider)] text-sm leading-5">
                {sortedModelRows.map((row: ModelBreakdownRow) => (
                  <tr
                    key={row.key}
                    className="hover:bg-indigo-500/6 transition-colors"
                    data-model-row={row.isUnknown ? UNKNOWN_MODEL_KEY : row.key}
                  >
                    <td className="py-3 px-3 whitespace-nowrap">
                      <ModelTag model={row.model} t={t} />
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {row.doneCount}/{row.cardCount}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                      {formatInteger(row.activeTokens, numLocale)}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {formatInteger(row.cacheRead, numLocale)}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {formatInteger(row.cacheWrite, numLocale)}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                      {formatInteger(row.allTokens, numLocale)}
                    </td>
                    <td className="py-3 px-3 font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                      {formatUsd(row.costUsd)}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {`${row.tokenSharePct.toFixed(1)}%`}
                    </td>
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                      {`${row.costSharePct.toFixed(1)}%`}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--surface-divider)] bg-indigo-500/6 font-bold text-sm leading-5">
                  <td className="py-3 px-3 text-slate-900 dark:text-white whitespace-nowrap">
                    {t.totalTokens} ({formatInteger(heroTotals.totalTokens, numLocale)})
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {heroTotals.doneCount}/{heroTotals.totalCount}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatInteger(
                      heroTotals.input + heroTotals.output + heroTotals.reasoning,
                      numLocale
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatInteger(heroTotals.cacheRead, numLocale)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatInteger(heroTotals.cacheWrite, numLocale)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatInteger(heroTotals.totalTokens, numLocale)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                    {formatUsd(heroTotals.costUsd)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {heroTotals.totalTokens > 0 ? '100.0%' : '0.0%'}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {heroTotals.costUsd > 0 ? '100.0%' : '0.0%'}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-start border-collapse min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--surface-divider)]">
                  <SortHeaderButton columnKey="name" label={t.colName} />
                  {activeTab !== 'card' && (
                    <SortHeaderButton columnKey="cards" label={t.colCardsCount} />
                  )}
                  <SortHeaderButton columnKey="activeTokens" label={t.colActiveTokens} />
                  <SortHeaderButton columnKey="cacheRead" label={t.tokensCacheRead} />
                  <SortHeaderButton columnKey="cacheHitRate" label={t.cacheHitRateLabel} />
                  <SortHeaderButton columnKey="utilization" label={t.colBudgetUtilization} />
                  {activeTab === 'card' && (
                    <SortHeaderButton columnKey="burnRate" label={t.colBurnRate} />
                  )}
                  <SortHeaderButton columnKey="costUsd" label={t.costLabel} />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--surface-divider)] text-sm leading-5">
                {activeTab === 'card'
                  ? sortedCardRows.map((row: CardAnalyticsRow) => {
                      const c = row.card;
                      return (
                        <tr
                          key={c.id}
                          data-card-lane-kind={getLaneVisualKind(c.lane)}
                          data-lane-frame={getLaneVisualKind(c.lane)}
                          className={[
                            'hover:bg-indigo-500/6 transition-colors lane-row',
                            getLaneFrameClass(c.lane),
                            row.isOverBudget ? 'bg-amber-500/8' : '',
                          ].join(' ')}
                        >
                          <td className="py-3 px-3 min-w-[220px]">
                            <button
                              type="button"
                              onClick={() => onSelectCard(c)}
                              className="text-start group focus-visible:outline-2 focus-visible:outline-indigo-600 rounded"
                            >
                              <div className="font-bold text-slate-900 dark:text-white group-hover:text-indigo-700 dark:group-hover:text-indigo-300 transition-colors">
                                {c.title}
                              </div>
                              <div className="text-xs leading-4 text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                                <span className="font-mono">{c.id}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatMissing(c.project)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatMissing(c.agent)}</span>
                                <span aria-hidden="true">·</span>
                                <ModelTag model={c.model} t={t} />
                                <LaneBadge lane={c.lane} t={t} />
                              </div>
                            </button>
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            {row.activeTokens !== null ? (
                              <AnimatedNumber
                                value={row.activeTokens}
                                formatter={(n) => formatInteger(Math.round(n), numLocale)}
                              />
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {c.tokens?.cacheRead !== null && c.tokens?.cacheRead !== undefined ? (
                              <AnimatedNumber
                                value={c.tokens.cacheRead}
                                formatter={(n) => formatInteger(Math.round(n), numLocale)}
                              />
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {row.cacheHitRate !== null ? `${row.cacheHitRate.toFixed(1)}%` : '—'}
                          </td>

                          <td className="py-3 px-3 min-w-[170px]">
                            {row.activeTokens !== null && row.maxTokens !== null ? (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-2 text-xs leading-4 font-mono tabular-nums">
                                  <span
                                    className={
                                      row.isOverBudget
                                        ? 'font-bold text-amber-900 dark:text-amber-200'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }
                                  >
                                    {Math.round((row.tokenRatio ?? 0) * 100)}%
                                  </span>
                                  {row.isOverBudget && (
                                    <span className="inline-flex items-center gap-1 font-sans font-bold text-amber-800 dark:text-amber-300">
                                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                      <span>{t.overBudgetWarning}</span>
                                    </span>
                                  )}
                                </div>
                                <LiquidProgressBar
                                  value={row.activeTokens}
                                  max={row.maxTokens}
                                  tone={row.isOverBudget ? 'amber' : 'indigo'}
                                  ariaLabel={`${c.title} ${t.colBudgetUtilization}`}
                                />
                              </div>
                            ) : (
                              <span className="text-slate-500 dark:text-slate-400 font-mono">
                                —
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {row.burnRateTokensPerMin !== null
                              ? `${formatInteger(row.burnRateTokensPerMin, numLocale)} ${t.tokensPerMinUnit}`
                              : '—'}
                          </td>

                          <td className="py-3 px-3 font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            {c.costUsd !== null ? (
                              <AnimatedNumber value={c.costUsd} formatter={formatUsd} />
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      );
                    })
                  : sortedGroupRows.map((group: GroupAnalyticsRow) => {
                      const hasOver = group.overBudgetCount > 0;
                      return (
                        <tr
                          key={group.key}
                          className={[
                            'hover:bg-indigo-500/6 transition-colors',
                            hasOver ? 'bg-amber-500/6' : '',
                          ].join(' ')}
                        >
                          <td className="py-3 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            <span>{group.label}</span>
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {group.doneCount}/{group.cardCount}
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            <AnimatedNumber
                              value={group.activeTokens}
                              formatter={(n) => formatInteger(Math.round(n), numLocale)}
                            />
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            <AnimatedNumber
                              value={group.cacheRead}
                              formatter={(n) => formatInteger(Math.round(n), numLocale)}
                            />
                          </td>

                          <td className="py-3 px-3 font-mono tabular-nums text-slate-700 dark:text-slate-200 whitespace-nowrap">
                            {group.cacheHitRate !== null ? `${group.cacheHitRate.toFixed(1)}%` : '—'}
                          </td>

                          <td className="py-3 px-3 min-w-[170px]">
                            {group.utilizationRatio !== null ? (
                              <div className="flex flex-col gap-1">
                                <div className="flex items-center justify-between gap-2 text-xs leading-4 font-mono tabular-nums">
                                  <span className="text-slate-700 dark:text-slate-200">
                                    {Math.round(group.utilizationRatio * 100)}%
                                  </span>
                                  {hasOver && (
                                    <span className="inline-flex items-center gap-1 font-sans font-bold text-amber-800 dark:text-amber-300">
                                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                                      <span>
                                        {group.overBudgetCount} {t.overBudgetWarning}
                                      </span>
                                    </span>
                                  )}
                                </div>
                                <LiquidProgressBar
                                  value={group.activeTokens}
                                  max={group.maxTokensBudget}
                                  tone={hasOver ? 'amber' : 'indigo'}
                                  ariaLabel={`${group.label} ${t.colBudgetUtilization}`}
                                />
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>

                          <td className="py-3 px-3 font-mono font-bold tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                            <AnimatedNumber value={group.costUsd} formatter={formatUsd} />
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-[var(--surface-divider)] bg-indigo-500/6 font-bold text-sm leading-5">
                  <td className="py-3 px-3 text-slate-900 dark:text-white">
                    {t.totalTokens} ({formatInteger(heroTotals.totalTokens, numLocale)})
                  </td>
                  {activeTab !== 'card' && (
                    <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white">
                      {heroTotals.doneCount}/{heroTotals.totalCount}
                    </td>
                  )}
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatInteger(
                      heroTotals.input + heroTotals.output + heroTotals.reasoning,
                      numLocale
                    )}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {formatInteger(heroTotals.cacheRead, numLocale)}
                  </td>
                  <td className="py-3 px-3 font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                    {heroTotals.cacheHitRate !== null ? `${heroTotals.cacheHitRate.toFixed(1)}%` : '—'}
                  </td>
                  <td className="py-3 px-3 text-xs leading-4 text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                    {t.tokensCacheWrite}: {formatInteger(heroTotals.cacheWrite, numLocale)}
                  </td>
                  {activeTab === 'card' && <td className="py-3 px-3 text-slate-500">—</td>}
                  <td className="py-3 px-3 font-mono tabular-nums text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                    {formatUsd(heroTotals.costUsd)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </GlassCard>

      {/* Row 4 Left (6 cols): Token-Saving View — Fixed Context Size & Burn Rate per Session */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <Cpu className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.tokenSavingViewTitle}
          </h2>
        </div>

        {sessionSavingRows.length === 0 ? (
          <p className="text-sm leading-5 text-slate-600 dark:text-slate-300">
            {t.emptySessionsDesc}
          </p>
        ) : (
          <div className="flex flex-col gap-3">
            {sessionSavingRows.map((row) => {
              const s = row.session;
              const highContext = (row.contextPercent ?? 0) >= 80;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => onSelectSession(s)}
                  className="w-full text-start rounded-xl p-4 border border-[var(--glass-rim-subtle)] bg-white/45 dark:bg-slate-900/40 hover:bg-indigo-500/8 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                      {formatMissing(s.title)}
                    </span>
                    <span className="font-mono text-xs leading-4 text-slate-600 dark:text-slate-300">
                      {formatMissing(s.agent)} ·{' '}
                      <ModelTag model={s.model} variant={s.modelVariant} t={t} />
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-4">
                    <span className="text-slate-600 dark:text-slate-300">
                      {t.fixedContextSizeLabel}:{' '}
                      <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                        {row.contextLimitTokens !== null
                          ? formatInteger(row.contextLimitTokens, numLocale)
                          : '—'}
                      </strong>
                    </span>
                    <span
                      className={[
                        'font-mono font-bold tabular-nums',
                        highContext
                          ? 'text-amber-800 dark:text-amber-300'
                          : 'text-slate-800 dark:text-slate-100',
                      ].join(' ')}
                    >
                      {row.estimatedContextUsedTokens !== null
                        ? `${formatInteger(row.estimatedContextUsedTokens, numLocale)} (${row.contextPercent}%)`
                        : row.contextPercent !== null
                          ? `${row.contextPercent}%`
                          : '—'}
                    </span>
                  </div>

                  <LiquidProgressBar
                    value={row.contextPercent ?? 0}
                    max={100}
                    tone={highContext ? 'amber' : 'cyan'}
                    ariaLabel={`${formatMissing(s.title)} ${t.contextUsedLabel}`}
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-4 text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                    <span>
                      {t.colBurnRate}:{' '}
                      {row.burnRateTokensPerMin !== null
                        ? `${formatInteger(row.burnRateTokensPerMin, numLocale)} ${t.tokensPerMinUnit}`
                        : '—'}
                    </span>
                    <span>
                      {row.burnRateCostPerHour !== null
                        ? `${formatUsd(row.burnRateCostPerHour)} · ${t.usdPerHourUnit}`
                        : '—'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </GlassCard>

      {/* Row 4 Right (6 cols): Over-Budget & High-Burn Watchlist */}
      <GlassCard className="col-span-4 lg:col-span-6 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <Flame className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.overBudgetWatchTitle}
          </h2>
        </div>

        {overBudgetRows.length === 0 ? (
          <div className="rounded-xl border border-emerald-600/25 bg-emerald-500/10 p-5 flex items-center gap-3">
            <ShieldCheck
              className="h-5 w-5 text-emerald-700 dark:text-emerald-300 shrink-0"
              aria-hidden="true"
            />
            <p className="text-sm leading-5 font-medium text-emerald-950 dark:text-emerald-100">
              {t.noOverBudgetCards}
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {overBudgetRows.map((row) => {
              const c = row.card;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => onSelectCard(c)}
                  className={[
                    'w-full text-start rounded-xl p-4 border focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex flex-col gap-2.5',
                    row.isOverBudget
                      ? 'border-amber-500/45 bg-amber-500/12 hover:bg-amber-500/18'
                      : 'border-[var(--glass-rim-subtle)] bg-white/45 dark:bg-slate-900/40 hover:bg-indigo-500/8',
                  ].join(' ')}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm leading-5 font-bold text-slate-900 dark:text-white">
                      {c.title}
                    </span>
                    <StatusCapsule
                      tone={row.isOverBudget ? 'unverified' : 'neutral'}
                      label={row.isOverBudget ? t.overBudgetWarning : t.withinBudgetLabel}
                      stale={isStale}
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs leading-4 font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    <span>
                      {t.tokensUnit}:{' '}
                      <strong>
                        {formatInteger(row.activeTokens, numLocale)} /{' '}
                        {formatInteger(row.maxTokens, numLocale)}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.elapsedLabel}:{' '}
                      <strong>
                        {formatMinutes(c.elapsedMinutes, t.minutesUnit)} /{' '}
                        {formatMissing(c.budget?.maxMinutes)} {t.minutesUnit}
                      </strong>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {t.costLabel}: <strong>{formatUsd(c.costUsd)}</strong>
                    </span>
                  </div>

                  {row.activeTokens !== null && row.maxTokens !== null && (
                    <LiquidProgressBar
                      value={row.activeTokens}
                      max={row.maxTokens}
                      tone="amber"
                      ariaLabel={`${c.title} ${t.colBudgetUtilization}`}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}
      </GlassCard>
    </div>
  );
}
