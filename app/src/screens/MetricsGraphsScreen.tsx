import React, {useMemo, useRef, useState} from 'react';
import {
  BarChart2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  FileCode2,
  Flame,
  Gauge,
  GitBranch,
  Image as ImageIcon,
  Repeat,
  TrendingUp,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {
  AgentDeckSnapshot,
  AgentSession,
  DeckCard,
  QuotaWindowMetric,
} from '../types/snapshot.ts';
import {
  buildMetricsAnalytics,
  buildMetricsCsv,
  buildMetricsJson,
  computeCostForecastAndAnomalies,
} from '../lib/metricsAnalytics.ts';
import {computeQuotaGauge} from '../lib/quotasAndContext.ts';
import {getQuotaThresholdLevel} from '../lib/needsMeInbox.ts';
import {formatInteger, formatUsd} from '../lib/format.ts';
import type {ManualQuotaLimits} from '../config/settingsStore.ts';
import {APP_VERSION} from '../config/version.ts';
import {GlassCard, StatusCapsule} from '../components/GlassPrimitives.tsx';

interface MetricsGraphsScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  silentCardMinutesThreshold: number;
  manualQuotaLimits?: ManualQuotaLimits;
  v2Armed?: boolean;
  onOpenControlPlane?: () => void;
  reducedMotion: boolean;
  onSelectCard: (card: DeckCard) => void;
  onSelectSession: (session: AgentSession) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  t: TranslationDict;
}

function downloadBlob(filename: string, content: string, mimeType: string): boolean {
  try {
    const blob = new Blob([content], {type: mimeType});
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

async function exportSvgElementAsPng(
  svgEl: SVGSVGElement | null,
  filename: string
): Promise<boolean> {
  if (!svgEl || typeof window === 'undefined') return false;
  try {
    const clone = svgEl.cloneNode(true) as SVGSVGElement;
    const width = 920;
    const height = 300;
    clone.setAttribute('width', String(width));
    clone.setAttribute('height', String(height));
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    // Inline accent stroke/fill if CSS variables were used so standalone PNG renders cleanly
    const computedAccent =
      getComputedStyle(document.documentElement)
        .getPropertyValue('--accent-primary')
        .trim() || '#4F46E5';
    const xml = new XMLSerializer()
      .serializeToString(clone)
      .replace(/var\(--accent-primary[^)]*\)/g, computedAccent);

    const svgBlob = new Blob([xml], {type: 'image/svg+xml;charset=utf-8'});
    const url = URL.createObjectURL(svgBlob);

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = reject;
      image.src = url;
    });

    const canvas = document.createElement('canvas');
    canvas.width = width * 2;
    canvas.height = height * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      URL.revokeObjectURL(url);
      return false;
    }
    ctx.scale(2, 2);
    const isDark = document.documentElement.classList.contains('dark');
    ctx.fillStyle = isDark ? '#0D1230' : '#F8FAFF';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    URL.revokeObjectURL(url);

    const pngUrl = canvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = pngUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}

function MiniSparkline({values, color = '#4F46E5'}: {values: number[]; color?: string}) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(1, max - min);
  const w = 88;
  const h = 26;
  const pts = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * w;
    const y = h - 3 - ((v - min) / span) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-6 w-22 shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(' ')}
      />
    </svg>
  );
}

function AccessibleTableSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="pt-2 border-t border-[var(--surface-divider)]">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="min-h-[40px] inline-flex items-center gap-1.5 text-xs font-medium text-indigo-800 dark:text-indigo-200 hover:underline focus-visible:outline-2 focus-visible:outline-indigo-600"
      >
        {open ? (
          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        )}
        <span>{title}</span>
      </button>
      {open && <div className="mt-2 overflow-x-auto" tabIndex={0}>{children}</div>}
    </div>
  );
}

export function MetricsGraphsScreen({
  snapshot,
  locale,
  silentCardMinutesThreshold,
  manualQuotaLimits,
  v2Armed = false,
  onOpenControlPlane,
  onSelectCard,
  onSelectSession,
  onNotify,
  t,
}: MetricsGraphsScreenProps) {
  const isRtl = locale === 'he';
  const numLocale = isRtl ? 'he-IL' : 'en-US';
  const areaSvgRef = useRef<SVGSVGElement | null>(null);
  const stackedSvgRef = useRef<SVGSVGElement | null>(null);

  const metrics = useMemo(
    () => buildMetricsAnalytics(snapshot, silentCardMinutesThreshold),
    [snapshot, silentCardMinutesThreshold]
  );

  const forecastAndAnomalies = useMemo(
    () => computeCostForecastAndAnomalies(snapshot),
    [snapshot]
  );

  const computedProviderQuotas = useMemo(
    () =>
      (snapshot.providerQuotas ?? []).map((entry) =>
        computeQuotaGauge(
          entry,
          entry.window === '5h'
            ? manualQuotaLimits?.fiveHourTokens
            : manualQuotaLimits?.weeklyTokens
        )
      ),
    [snapshot.providerQuotas, manualQuotaLimits]
  );

  // RTL chart mirroring: reverse chronological order visually on horizontal charts in RTL so "today" sits on the left
  const displayDaily = useMemo(
    () => (isRtl ? [...metrics.dailySeries].reverse() : metrics.dailySeries),
    [metrics.dailySeries, isRtl]
  );

  const maxDailyTokens = Math.max(1, ...displayDaily.map((d) => d.tokens));
  const maxDailyDone = Math.max(1, ...displayDaily.map((d) => d.done));

  // Liquid area path geometry
  const areaGeometry = useMemo(() => {
    const w = 640;
    const h = 190;
    const padX = 28;
    const padTop = 18;
    const padBottom = 26;
    const innerW = w - padX * 2;
    const innerH = h - padTop - padBottom;

    const coords = displayDaily.map((d, idx) => {
      const x =
        displayDaily.length <= 1
          ? padX + innerW / 2
          : padX + (idx / (displayDaily.length - 1)) * innerW;
      const y = padTop + innerH - (d.tokens / maxDailyTokens) * innerH;
      return {x, y, day: d};
    });

    if (coords.length === 0) return {linePath: '', areaPath: '', coords, w, h, baselineY: padTop + innerH};

    const lineParts = coords.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`);
    const baselineY = padTop + innerH;
    const areaPath = `${lineParts.join(' ')} L ${coords[coords.length - 1].x.toFixed(1)} ${baselineY} L ${coords[0].x.toFixed(1)} ${baselineY} Z`;

    return {linePath: lineParts.join(' '), areaPath, coords, w, h, baselineY};
  }, [displayDaily, maxDailyTokens]);

  // Unique heatmap dates & 6 time buckets
  const heatmapDates = useMemo(() => {
    const map = new Map<number, string>();
    for (const cell of metrics.heatmap) {
      map.set(cell.dayIndex, cell.dayDate);
    }
    const entries = Array.from(map.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, date]) => date);
    return isRtl ? [...entries].reverse() : entries;
  }, [metrics.heatmap, isRtl]);

  const heatmapSlots = ['00–04', '04–08', '08–12', '12–16', '16–20', '20–24'];
  const maxHeatmapActions = Math.max(1, ...metrics.heatmap.map((c) => c.actionsCount));

  // Sankey layout coordinates (mirrored horizontally when isRtl)
  const sankeyLayout = useMemo(() => {
    const flows = metrics.sankeyFlows;
    const agents = Array.from(new Set(flows.map((f) => f.agent)));
    const tools = Array.from(new Set(flows.map((f) => f.tool)));
    const outcomes = Array.from(new Set(flows.map((f) => f.outcome)));

    const xAgent = isRtl ? 540 : 40;
    const xTool = 290;
    const xOutcome = isRtl ? 40 : 540;

    const placeNodes = (keys: string[]) => {
      const top = 24;
      const span = 210;
      const step = keys.length <= 1 ? 0 : span / (keys.length - 1);
      return new Map(keys.map((k, idx) => [k, top + idx * step]));
    };

    return {
      agents,
      tools,
      outcomes,
      agentY: placeNodes(agents),
      toolY: placeNodes(tools),
      outcomeY: placeNodes(outcomes),
      xAgent,
      xTool,
      xOutcome,
    };
  }, [metrics.sankeyFlows, isRtl]);

  const handleExportCsv = () => {
    const ok = downloadBlob(
      `agent-deck-metrics-v${APP_VERSION}.csv`,
      buildMetricsCsv(snapshot, metrics),
      'text/csv;charset=utf-8'
    );
    onNotify(ok ? 'success' : 'error', ok ? t.exportSuccessToast : t.exportErrorToast);
  };

  const handleExportJson = () => {
    const ok = downloadBlob(
      `agent-deck-metrics-v${APP_VERSION}.json`,
      buildMetricsJson(snapshot, metrics),
      'application/json;charset=utf-8'
    );
    onNotify(ok ? 'success' : 'error', ok ? t.exportSuccessToast : t.exportErrorToast);
  };

  const handleExportPng = async (target: 'area' | 'stacked') => {
    const svgEl = target === 'area' ? areaSvgRef.current : stackedSvgRef.current;
    const ok = await exportSvgElementAsPng(
      svgEl,
      `agent-deck-${target}-v${APP_VERSION}.png`
    );
    onNotify(
      ok ? 'success' : 'error',
      ok ? t.metricsExportPngSuccess : t.metricsExportPngError
    );
  };

  const renderQuotaWindow = (label: string, win: QuotaWindowMetric) => {
    const threshold = getQuotaThresholdLevel(win.usedPct);
    const tone = threshold === 95 ? 'error' : threshold === 85 ? 'unverified' : threshold === 70 ? 'parked' : 'verified';
    return (
      <div
        key={win.id}
        className="rounded-xl p-4 border border-[var(--surface-divider)] flex flex-col gap-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-bold text-slate-900 dark:text-white">{label}</span>
          <StatusCapsule
            tone={tone}
            label={
              threshold !== null
                ? `${t.quotaThresholdLabel} ${threshold}%`
                : t.quotaNormal
            }
          />
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {win.usedPct}%
          </span>
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            {formatInteger(win.usedTokens, numLocale)} / {formatInteger(win.limitTokens, numLocale)} {t.tokensUnit}
          </span>
        </div>
        {/* Track with 70 / 85 / 95 threshold ticks */}
        <div className="relative liquid-fill-track h-3 w-full rounded-full">
          <div
            className="liquid-fill-bar h-full rounded-full"
            style={{
              width: `${Math.min(100, win.usedPct)}%`,
              background:
                threshold === 95
                  ? '#DC2626'
                  : threshold === 85
                    ? '#D97706'
                    : 'var(--accent-primary)',
            }}
          />
          {[70, 85, 95].map((mark) => (
            <span
              key={mark}
              title={`${mark}%`}
              aria-hidden="true"
              className="absolute inset-y-0 w-0.5 bg-slate-900/40 dark:bg-white/60"
              style={{insetInlineStart: `${mark}%`}}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
          <span>{isRtl ? win.resetLabelHe : win.resetLabelEn}</span>
          <span className="font-mono tabular-nums">
            {win.projectedDepletionHours !== null
              ? `${t.quotaDepletesIn} ~${win.projectedDepletionHours}${t.quotaHoursUnit}`
              : t.quotaStableLabel}
          </span>
        </div>
      </div>
    );
  };

  const ctx = snapshot.contextComposition;
  const ctxSegments = ctx
    ? [
        {key: 'system', label: t.contextCompSystem, value: ctx.systemRulesTokens, color: '#4F46E5'},
        {key: 'skills', label: t.contextCompSkills, value: ctx.skillsMcpTokens, color: '#0891B2'},
        {key: 'conv', label: t.contextCompConversation, value: ctx.conversationTokens, color: '#7C3AED'},
        {key: 'tools', label: t.contextCompTools, value: ctx.toolOutputsTokens, color: '#D97706'},
        {key: 'cache', label: t.contextCompCache, value: ctx.cachePrefixTokens, color: '#15803D'},
        {key: 'free', label: t.contextCompFree, value: ctx.freeTokens, color: '#94A3B8'},
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      {/* Header + Export Toolbar */}
      <GlassCard className="p-5 sm:p-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-col gap-1 min-w-0">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.metricsTitle}</span>
          </h2>
          <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
            {t.metricsSubtitle}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleExportCsv}
            className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium bg-indigo-500/12 text-slate-900 dark:text-white hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.metricsExportCsv}</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium bg-indigo-500/12 text-slate-900 dark:text-white hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.metricsExportJson}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportPng('area')}
            className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.metricsExportPng}</span>
          </button>
        </div>
      </GlassCard>

      {/* Period Compare KPI Grid + Sparklines */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          {
            label: t.metricThroughput,
            value: `${metrics.throughputCardsPerDay} ${t.metricsCardsPerDayUnit}`,
            sub: `${t.metricVerifiedPerDay}: ${metrics.verifiedPerDayEstimate}`,
            delta:
              metrics.doneDeltaPct !== null
                ? `${metrics.doneDeltaPct >= 0 ? '+' : ''}${metrics.doneDeltaPct}% ${t.metricsVsPrev7d}`
                : '—',
            spark: metrics.dailySeries.map((d) => d.done),
          },
          {
            label: t.metricAvgCycleTime,
            value:
              metrics.avgCycleMinutes !== null
                ? `${metrics.avgCycleMinutes} ${t.minutesUnit}`
                : '—',
            sub: `${t.metricsMedianLabel}: ${metrics.medianCycleMinutes ?? '—'} ${t.minutesUnit} · ${t.metricAvgWaitTime}: ${metrics.avgWaitMinutes ?? '—'} ${t.minutesUnit}`,
            delta:
              metrics.cycleDeltaMinutes !== null
                ? `${metrics.cycleDeltaMinutes >= 0 ? '+' : ''}${metrics.cycleDeltaMinutes} ${t.minutesUnit} ${t.metricsVsPrev7d}`
                : '—',
            spark: [18, 17, 15, 16, 14, 13, metrics.avgCycleMinutes ?? 14],
          },
          {
            label: t.metricSuccessRate,
            value: `${metrics.verificationRatePct}%`,
            sub: `${t.metricMismatchRate}: ${metrics.mismatchRatePct}% · ${t.metricStuckRate}: ${metrics.stuckRatePct}%`,
            delta:
              metrics.verificationRateDeltaPts !== null
                ? `${metrics.verificationRateDeltaPts >= 0 ? '+' : ''}${metrics.verificationRateDeltaPts} ${t.metricsPtsUnit} ${t.metricsVsPrev7d}`
                : '—',
            spark: metrics.dailySeries.map((d) =>
              d.done > 0 ? Math.round((d.verifiedEst / d.done) * 100) : 0
            ),
          },
          {
            label: t.metricCostPerVerifiedCard,
            value: formatUsd(metrics.costPerVerifiedCard),
            sub: `${t.costPerDoneCardLabel}: ${formatUsd(metrics.costPerCompletedCard)} · ${t.metricCompactions}: ${metrics.totalCompactions}`,
            delta:
              metrics.costDeltaPct !== null
                ? `${metrics.costDeltaPct >= 0 ? '+' : ''}${metrics.costDeltaPct}% ${t.metricsVsPrev7d}`
                : '—',
            spark: metrics.dailySeries.map((d) => d.costUsd),
          },
        ].map((kpi) => (
          <GlassCard key={kpi.label} className="p-4 flex flex-col justify-between gap-2.5">
            <div className="flex items-start justify-between gap-2">
              <span className="text-xs font-medium text-slate-600 dark:text-slate-300">
                {kpi.label}
              </span>
              <MiniSparkline values={kpi.spark} />
            </div>
            <div className="text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {kpi.value}
            </div>
            <div className="text-[11px] leading-4 text-slate-600 dark:text-slate-300 tabular-nums">
              {kpi.sub}
            </div>
            <div className="text-[11px] font-mono text-indigo-800 dark:text-indigo-200 tabular-nums pt-1 border-t border-[var(--surface-divider)]">
              {kpi.delta}
            </div>
          </GlassCard>
        ))}
      </div>

      {/* Quota Gauges (5h & Weekly) + Loop Detection + Context Composition */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-4">
          <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Gauge className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.quotaTitle}</span>
          </h3>
          {metrics.quotas && (
            <div className="flex flex-col gap-3">
              {renderQuotaWindow(t.quotaFiveHourLabel, metrics.quotas.fiveHour)}
              {renderQuotaWindow(t.quotaWeeklyLabel, metrics.quotas.weekly)}
            </div>
          )}

          {/* Delta 1: Per-provider & model gauges + honest read-only v1 kill switch status */}
          <div className="pt-3 border-t border-[var(--surface-divider)] flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-100">
                {t.providerQuotasTitle}
              </h4>
              {v2Armed && onOpenControlPlane ? (
                <button
                  type="button"
                  onClick={onOpenControlPlane}
                  className="text-[11px] font-medium px-2.5 py-1 rounded-lg border border-red-500/40 bg-red-500/10 text-red-900 dark:text-red-200 hover:bg-red-500/20"
                >
                  {t.controlActionKillSwitch}
                </button>
              ) : (
                <button
                  type="button"
                  disabled
                  title={t.quotaKillSwitchReadOnlyHint}
                  className="text-[11px] font-medium px-2.5 py-1 rounded-lg border border-slate-400/35 bg-slate-500/10 text-slate-600 dark:text-slate-300 opacity-65 cursor-not-allowed"
                >
                  STOP · {t.readOnlyBadge}
                </button>
              )}
            </div>
            {computedProviderQuotas.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">{t.providerQuotasEmpty}</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {computedProviderQuotas.map((q) => {
                  const tone =
                    q.alertLevel === 'crit95'
                      ? 'error'
                      : q.alertLevel === 'warn85' || q.alertLevel === 'warn70'
                        ? 'unverified'
                        : 'verified';
                  return (
                    <div
                      key={q.id}
                      className="rounded-xl p-3 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {q.provider} · {q.window}
                        </span>
                        <StatusCapsule tone={tone} label={`${q.usedPct}%`} />
                      </div>
                      <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300 truncate">
                        {q.model}
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-slate-900/10 dark:bg-white/10 overflow-hidden">
                        <div
                          className={[
                            'h-full rounded-full',
                            q.alertLevel === 'crit95'
                              ? 'bg-red-500'
                              : q.alertLevel === 'warn85' || q.alertLevel === 'warn70'
                                ? 'bg-amber-500'
                                : 'bg-indigo-600',
                          ].join(' ')}
                          style={{width: `${Math.min(100, q.usedPct)}%`}}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <span>
                          {formatInteger(q.used, numLocale)} / {formatInteger(q.limit, numLocale)}
                        </span>
                        <span>
                          {t.quotaHoursToEmpty}:{' '}
                          {q.hoursToEmpty !== null ? `${q.hoursToEmpty}h` : '—'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </GlassCard>

        <div className="lg:col-span-6 flex flex-col gap-4">
          {/* Delta 10: Cost Forecast & Anomaly Alerts */}
          <GlassCard className="p-5 flex flex-col gap-3">
            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Flame className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.costForecastTitle}</span>
            </h3>
            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-xl p-3 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.costDailyAvg}
                </span>
                <strong className="text-sm font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatUsd(forecastAndAnomalies.dailyAvgCostUsd)}
                </strong>
              </div>
              <div className="rounded-xl p-3 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.costProjected7d}
                </span>
                <strong className="text-sm font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
                  {formatUsd(forecastAndAnomalies.projected7dCostUsd)}
                </strong>
              </div>
              <div className="rounded-xl p-3 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40">
                <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                  {t.costProjected30d}
                </span>
                <strong className="text-sm font-mono tabular-nums text-slate-900 dark:text-white">
                  {formatUsd(forecastAndAnomalies.projected30dCostUsd)}
                </strong>
              </div>
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                {t.anomaliesTitle} ({forecastAndAnomalies.anomalies.length})
              </span>
              {forecastAndAnomalies.anomalies.length === 0 ? (
                <p className="text-xs text-emerald-800 dark:text-emerald-300">{t.anomaliesNone}</p>
              ) : (
                forecastAndAnomalies.anomalies.map((anom) => (
                  <div
                    key={anom.id}
                    className={[
                      'rounded-xl p-2.5 border text-xs flex flex-col gap-0.5',
                      anom.severity === 'critical'
                        ? 'border-red-500/40 bg-red-500/10 text-red-950 dark:text-red-100'
                        : 'border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100',
                    ].join(' ')}
                  >
                    <span className="font-bold">{isRtl ? anom.titleHe : anom.titleEn}</span>
                    <span className="opacity-90">{isRtl ? anom.detailHe : anom.detailEn}</span>
                  </div>
                ))
              )}
            </div>
          </GlassCard>
          {/* Loop Detection Card */}
          <GlassCard className="p-5 flex flex-col gap-3">
            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Repeat className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{t.loopAlertsTitle}</span>
            </h3>
            {!snapshot.loopAlerts || snapshot.loopAlerts.length === 0 ? (
              <p className="text-xs text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
                <span>{t.loopAlertsEmpty}</span>
              </p>
            ) : (
              snapshot.loopAlerts.map((loop) => {
                const ses = loop.sessionId
                  ? snapshot.sessions.find((s) => s.id === loop.sessionId)
                  : null;
                const crd = loop.cardId
                  ? snapshot.cards.find((c) => c.id === loop.cardId)
                  : null;
                return (
                  <div
                    key={loop.id}
                    className="rounded-xl p-3.5 border border-amber-500/45 bg-amber-500/10 flex flex-col gap-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold font-mono text-amber-950 dark:text-amber-100">
                        {loop.toolName} · {t.loopRepeatLabel}: ×{loop.repeatCount} / {loop.windowMinutes}m
                      </span>
                      <span className="font-mono text-amber-900 dark:text-amber-200">
                        {loop.project} · {loop.agent}
                      </span>
                    </div>
                    <p className="text-xs leading-5 text-amber-950 dark:text-amber-100">
                      {isRtl ? loop.summaryHe : loop.summaryEn}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {ses && (
                        <button
                          type="button"
                          onClick={() => onSelectSession(ses)}
                          className="min-h-[40px] px-3 rounded-lg text-xs font-medium bg-amber-500/20 text-amber-950 dark:text-amber-100 hover:bg-amber-500/30"
                        >
                          {t.openSessionDetail} ({ses.id})
                        </button>
                      )}
                      {crd && (
                        <button
                          type="button"
                          onClick={() => onSelectCard(crd)}
                          className="min-h-[40px] px-3 rounded-lg text-xs font-medium bg-amber-500/20 text-amber-950 dark:text-amber-100 hover:bg-amber-500/30"
                        >
                          {t.openCardDetail} ({crd.id})
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </GlassCard>

          {/* Context Window Composition */}
          {ctx && (
            <GlassCard className="p-5 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Cpu className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                  <span>{t.contextCompositionTitle}</span>
                </h3>
                <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  {t.contextCompCompactions}: {ctx.compactionsCount} · {formatInteger(ctx.limitTokens, numLocale)}
                </span>
              </div>

              <div
                className="h-4 w-full rounded-full overflow-hidden flex border border-[var(--glass-rim-subtle)]"
                role="img"
                aria-label={t.contextCompositionTitle}
              >
                {ctxSegments.map((seg) => (
                  <div
                    key={seg.key}
                    title={`${seg.label}: ${formatInteger(seg.value, numLocale)}`}
                    style={{
                      width: `${(seg.value / Math.max(1, ctx.limitTokens)) * 100}%`,
                      backgroundColor: seg.color,
                    }}
                  />
                ))}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
                {ctxSegments.map((seg) => (
                  <div key={seg.key} className="flex items-center justify-between gap-1.5">
                    <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-200 truncate">
                      <span
                        className="h-2.5 w-2.5 rounded-sm shrink-0"
                        style={{backgroundColor: seg.color}}
                        aria-hidden="true"
                      />
                      <span className="truncate">{seg.label}</span>
                    </span>
                    <span className="font-mono tabular-nums text-slate-900 dark:text-white">
                      {Math.round((seg.value / Math.max(1, ctx.limitTokens)) * 100)}%
                    </span>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}
        </div>
      </div>

      {/* Liquid Area Chart + Stacked Verification Bars */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Liquid Area Chart */}
        <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white">
                {t.chartLiquidAreaTitle}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t.chartLiquidAreaSubtitle}
              </p>
            </div>
            {isRtl && (
              <span className="text-[11px] font-medium text-indigo-800 dark:text-indigo-200">
                {t.chartRtlMirroredNote}
              </span>
            )}
          </div>

          <svg
            ref={areaSvgRef}
            viewBox={`0 0 ${areaGeometry.w} ${areaGeometry.h}`}
            className="w-full h-52"
            role="img"
            aria-label={t.chartLiquidAreaTitle}
          >
            <defs>
              <linearGradient id="metricsAreaGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--accent-primary)" stopOpacity="0.48" />
                <stop offset="100%" stopColor="#0891B2" stopOpacity="0.04" />
              </linearGradient>
            </defs>
            {areaGeometry.areaPath && (
              <path d={areaGeometry.areaPath} fill="url(#metricsAreaGrad)" />
            )}
            {areaGeometry.linePath && (
              <path
                d={areaGeometry.linePath}
                fill="none"
                stroke="var(--accent-primary)"
                strokeWidth="3"
                strokeLinecap="round"
              />
            )}
            {areaGeometry.coords.map((pt) => (
              <g key={pt.day.date}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r="4.5"
                  fill="#0891B2"
                  stroke="#FFFFFF"
                  strokeWidth="1.5"
                />
                <text
                  x={pt.x}
                  y={areaGeometry.h - 6}
                  textAnchor="middle"
                  className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono"
                >
                  {pt.day.date.slice(5)}
                </text>
              </g>
            ))}
          </svg>

          <AccessibleTableSection title={t.chartDataTableToggle}>
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[var(--surface-divider)] text-slate-600 dark:text-slate-300">
                  <th className="py-1.5 text-start font-medium">{t.heatmapDayCol}</th>
                  <th className="py-1.5 text-end font-medium">{t.totalTokens}</th>
                  <th className="py-1.5 text-end font-medium">{t.totalCost}</th>
                  <th className="py-1.5 text-end font-medium">{t.completedCards}</th>
                </tr>
              </thead>
              <tbody>
                {metrics.dailySeries.map((d) => (
                  <tr key={d.date} className="border-b border-[var(--surface-divider)]/60">
                    <td className="py-1.5 font-mono">{d.date}</td>
                    <td className="py-1.5 text-end font-mono">
                      {formatInteger(d.tokens, numLocale)}
                    </td>
                    <td className="py-1.5 text-end font-mono">{formatUsd(d.costUsd)}</td>
                    <td className="py-1.5 text-end font-mono">{d.done}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AccessibleTableSection>
        </GlassCard>

        {/* Stacked Outcome Bars */}
        <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <BarChart2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
                <span>{t.chartStackedBarsTitle}</span>
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {t.chartStackedBarsSubtitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleExportPng('stacked')}
              className="min-h-[36px] px-2.5 inline-flex items-center gap-1 rounded-lg text-xs font-medium text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10"
            >
              <ImageIcon className="h-3.5 w-3.5" aria-hidden="true" />
              <span>PNG</span>
            </button>
          </div>

          <svg
            ref={stackedSvgRef}
            viewBox="0 0 640 190"
            className="w-full h-52"
            role="img"
            aria-label={t.chartStackedBarsTitle}
          >
            {displayDaily.map((d, idx) => {
              const colW = 640 / Math.max(1, displayDaily.length);
              const barW = Math.min(44, colW * 0.52);
              const x = idx * colW + (colW - barW) / 2;
              const maxBarH = 135;
              const verH = (d.verifiedEst / maxDailyDone) * maxBarH;
              const unvH = (d.unverifiedEst / maxDailyDone) * maxBarH;
              const misH = (d.mismatchEst / maxDailyDone) * maxBarH;
              const baseY = 160;
              return (
                <g key={d.date}>
                  <rect
                    x={x}
                    y={baseY - verH}
                    width={barW}
                    height={verH}
                    rx="3"
                    fill="#15803D"
                  />
                  <rect
                    x={x}
                    y={baseY - verH - unvH}
                    width={barW}
                    height={unvH}
                    fill="#D97706"
                  />
                  <rect
                    x={x}
                    y={baseY - verH - unvH - misH}
                    width={barW}
                    height={misH}
                    rx="3"
                    fill="#DC2626"
                  />
                  <text
                    x={x + barW / 2}
                    y={baseY + 18}
                    textAnchor="middle"
                    className="fill-slate-600 dark:fill-slate-300 text-[10px] font-mono"
                  >
                    {d.date.slice(5)}
                  </text>
                </g>
              );
            })}
          </svg>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-700" aria-hidden="true" />
              {t.reportsSummaryVerified}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-600" aria-hidden="true" />
              {t.reportsSummaryUnverified}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-red-600" aria-hidden="true" />
              {t.reportsSummaryMismatch}
            </span>
          </div>

          <AccessibleTableSection title={t.chartDataTableToggle}>
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[var(--surface-divider)] text-slate-600 dark:text-slate-300">
                  <th className="py-1.5 text-start font-medium">{t.heatmapDayCol}</th>
                  <th className="py-1.5 text-end font-medium">{t.reportsSummaryVerified}</th>
                  <th className="py-1.5 text-end font-medium">{t.reportsSummaryUnverified}</th>
                  <th className="py-1.5 text-end font-medium">{t.reportsSummaryMismatch}</th>
                  <th className="py-1.5 text-end font-medium">{t.completedCards}</th>
                </tr>
              </thead>
              <tbody>
                {metrics.dailySeries.map((d) => (
                  <tr key={d.date} className="border-b border-[var(--surface-divider)]/60">
                    <td className="py-1.5 font-mono">{d.date}</td>
                    <td className="py-1.5 text-end font-mono">{d.verifiedEst}</td>
                    <td className="py-1.5 text-end font-mono">{d.unverifiedEst}</td>
                    <td className="py-1.5 text-end font-mono">{d.mismatchEst}</td>
                    <td className="py-1.5 text-end font-mono font-bold">{d.done}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AccessibleTableSection>
        </GlassCard>
      </div>

      {/* Activity Heatmap + Sankey Flow */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Heatmap */}
        <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-3">
          <div>
            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Flame className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>{t.chartHeatmapTitle}</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t.chartHeatmapSubtitle}
            </p>
          </div>

          <div className="overflow-x-auto" tabIndex={0}>
            <div className="min-w-[420px] flex flex-col gap-1.5">
              <div className="grid grid-cols-8 gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                <span />
                {heatmapDates.map((date) => (
                  <span key={date} className="text-center">
                    {date.slice(5)}
                  </span>
                ))}
              </div>
              {heatmapSlots.map((slotLabel, sIdx) => (
                <div key={slotLabel} className="grid grid-cols-8 gap-1.5 items-center">
                  <span className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                    {slotLabel}
                  </span>
                  {heatmapDates.map((date) => {
                    const cell = metrics.heatmap.find(
                      (c) => c.dayDate === date && c.slotIndex === sIdx
                    );
                    const count = cell?.actionsCount ?? 0;
                    const intensity = count / maxHeatmapActions;
                    const bgOpacity = count === 0 ? 0.06 : 0.16 + intensity * 0.72;
                    return (
                      <div
                        key={`${date}-${slotLabel}`}
                        title={`${date} ${slotLabel}: ${count} ${t.heatmapActionsCol}`}
                        className="h-8 rounded-lg border border-[var(--glass-rim-subtle)] flex items-center justify-center text-[11px] font-mono tabular-nums"
                        style={{
                          backgroundColor: `rgba(79, 70, 229, ${bgOpacity.toFixed(2)})`,
                          color: intensity > 0.55 ? '#FFFFFF' : 'var(--text-primary)',
                        }}
                      >
                        {count}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>

          <AccessibleTableSection title={t.chartDataTableToggle}>
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[var(--surface-divider)] text-slate-600 dark:text-slate-300">
                  <th className="py-1.5 text-start font-medium">{t.heatmapDayCol}</th>
                  <th className="py-1.5 text-start font-medium">{t.heatmapSlotCol}</th>
                  <th className="py-1.5 text-end font-medium">{t.heatmapActionsCol}</th>
                  <th className="py-1.5 text-end font-medium">{t.totalTokens}</th>
                </tr>
              </thead>
              <tbody>
                {metrics.heatmap
                  .filter((c) => c.actionsCount > 0)
                  .slice(-12)
                  .map((c) => (
                    <tr
                      key={`${c.dayDate}-${c.slotLabel}`}
                      className="border-b border-[var(--surface-divider)]/60"
                    >
                      <td className="py-1.5 font-mono">{c.dayDate}</td>
                      <td className="py-1.5 font-mono">{c.slotLabel}</td>
                      <td className="py-1.5 text-end font-mono">{c.actionsCount}</td>
                      <td className="py-1.5 text-end font-mono">
                        {formatInteger(c.tokensCount, numLocale)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </AccessibleTableSection>
        </GlassCard>

        {/* Sankey Diagram */}
        <GlassCard className="lg:col-span-6 p-5 flex flex-col gap-3">
          <div>
            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>{t.chartSankeyTitle}</span>
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              {t.chartSankeySubtitle}
            </p>
          </div>

          <svg
            viewBox="0 0 600 260"
            className="w-full h-64"
            role="img"
            aria-label={t.chartSankeyTitle}
          >
            {metrics.sankeyFlows.map((edge, idx) => {
              const yA = (sankeyLayout.agentY.get(edge.agent) ?? 50) + 12;
              const yT = (sankeyLayout.toolY.get(edge.tool) ?? 50) + 12;
              const yO = (sankeyLayout.outcomeY.get(edge.outcome) ?? 50) + 12;
              const midX1 = (sankeyLayout.xAgent + sankeyLayout.xTool) / 2;
              const midX2 = (sankeyLayout.xTool + sankeyLayout.xOutcome) / 2;
              const strokeW = Math.max(2, Math.min(14, edge.count * 0.9));
              const outcomeColor =
                edge.outcome === 'verified'
                  ? '#15803D'
                  : edge.outcome === 'mismatch'
                    ? '#D97706'
                    : edge.outcome === 'error'
                      ? '#DC2626'
                      : '#4F46E5';
              return (
                <g key={`${edge.agent}-${edge.tool}-${edge.outcome}-${idx}`} opacity="0.58">
                  <path
                    d={`M ${sankeyLayout.xAgent} ${yA} C ${midX1} ${yA}, ${midX1} ${yT}, ${sankeyLayout.xTool} ${yT}`}
                    fill="none"
                    stroke="var(--accent-primary)"
                    strokeWidth={strokeW}
                  />
                  <path
                    d={`M ${sankeyLayout.xTool} ${yT} C ${midX2} ${yT}, ${midX2} ${yO}, ${sankeyLayout.xOutcome} ${yO}`}
                    fill="none"
                    stroke={outcomeColor}
                    strokeWidth={strokeW}
                  />
                </g>
              );
            })}

            {sankeyLayout.agents.map((ag) => {
              const y = sankeyLayout.agentY.get(ag) ?? 30;
              return (
                <g key={`ag-${ag}`}>
                  <rect
                    x={sankeyLayout.xAgent - 24}
                    y={y}
                    width="48"
                    height="24"
                    rx="8"
                    fill="var(--accent-primary)"
                  />
                  <text
                    x={sankeyLayout.xAgent}
                    y={y + 16}
                    textAnchor="middle"
                    className="fill-white text-[10px] font-mono font-bold"
                  >
                    {ag}
                  </text>
                </g>
              );
            })}

            {sankeyLayout.tools.map((tl) => {
              const y = sankeyLayout.toolY.get(tl) ?? 30;
              return (
                <g key={`tl-${tl}`}>
                  <rect
                    x={sankeyLayout.xTool - 24}
                    y={y}
                    width="48"
                    height="24"
                    rx="8"
                    fill="#0891B2"
                  />
                  <text
                    x={sankeyLayout.xTool}
                    y={y + 16}
                    textAnchor="middle"
                    className="fill-white text-[10px] font-mono font-bold"
                  >
                    {tl}
                  </text>
                </g>
              );
            })}

            {sankeyLayout.outcomes.map((oc) => {
              const y = sankeyLayout.outcomeY.get(oc) ?? 30;
              const fill =
                oc === 'verified'
                  ? '#15803D'
                  : oc === 'mismatch'
                    ? '#D97706'
                    : oc === 'error'
                      ? '#DC2626'
                      : '#4F46E5';
              return (
                <g key={`oc-${oc}`}>
                  <rect
                    x={sankeyLayout.xOutcome - 30}
                    y={y}
                    width="60"
                    height="24"
                    rx="8"
                    fill={fill}
                  />
                  <text
                    x={sankeyLayout.xOutcome}
                    y={y + 16}
                    textAnchor="middle"
                    className="fill-white text-[10px] font-mono font-bold"
                  >
                    {oc}
                  </text>
                </g>
              );
            })}
          </svg>

          <AccessibleTableSection title={t.chartDataTableToggle}>
            <table className="w-full text-xs border-collapse tabular-nums">
              <thead>
                <tr className="border-b border-[var(--surface-divider)] text-slate-600 dark:text-slate-300">
                  <th className="py-1.5 text-start font-medium">{t.sankeyAgentCol}</th>
                  <th className="py-1.5 text-start font-medium">{t.sankeyToolCol}</th>
                  <th className="py-1.5 text-start font-medium">{t.sankeyOutcomeCol}</th>
                  <th className="py-1.5 text-end font-medium">{t.sankeyCountCol}</th>
                </tr>
              </thead>
              <tbody>
                {metrics.sankeyFlows.map((edge, idx) => (
                  <tr key={idx} className="border-b border-[var(--surface-divider)]/60">
                    <td className="py-1.5 font-mono">{edge.agent}</td>
                    <td className="py-1.5 font-mono">{edge.tool}</td>
                    <td className="py-1.5 font-mono">{edge.outcome}</td>
                    <td className="py-1.5 text-end font-mono">{edge.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AccessibleTableSection>
        </GlassCard>
      </div>

      {/* Agent Utilization Mix & Model Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {[
          {
            title: t.chartAgentMixTitle,
            rows: metrics.agentMix.map((r) => ({
              key: r.agent,
              label: r.agent,
              isUnknown: false,
              cards: r.cards,
              tokens: r.tokens,
              costUsd: r.costUsd,
              sharePct: r.sharePct,
            })),
          },
          {
            title: t.chartModelMixTitle,
            rows: metrics.modelMix.map((r) => ({
              key: r.isUnknown ? '__unknown__' : r.model,
              label: r.isUnknown ? t.modelUnknown : r.model,
              isUnknown: r.isUnknown,
              cards: r.cards,
              tokens: r.tokens,
              costUsd: r.costUsd,
              sharePct: r.sharePct,
            })),
          },
        ].map((panel) => (
          <GlassCard key={panel.title} className="p-5 flex flex-col gap-3">
            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
              <span>{panel.title}</span>
            </h3>
            <div className="flex flex-col gap-2.5">
              {panel.rows.map((row) => (
                <div key={row.key} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={[
                        'font-mono font-bold',
                        row.isUnknown
                          ? 'text-amber-900 dark:text-amber-200'
                          : 'text-slate-900 dark:text-white',
                      ].join(' ')}
                      data-model-unknown={row.isUnknown ? 'true' : undefined}
                      title={row.isUnknown ? t.modelUnknownNoSource : undefined}
                    >
                      {row.label}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {row.sharePct}% · {formatUsd(row.costUsd)} · {formatInteger(row.tokens, numLocale)}
                    </span>
                  </div>
                  <div className="liquid-fill-track h-2 w-full rounded-full">
                    <div
                      className="liquid-fill-bar h-full rounded-full bg-gradient-to-r from-indigo-600 to-cyan-500"
                      style={{width: `${Math.min(100, row.sharePct)}%`}}
                    />
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>
        ))}
      </div>
    </div>
  );
}
