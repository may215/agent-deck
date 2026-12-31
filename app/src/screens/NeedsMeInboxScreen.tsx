import {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Gauge,
  HelpCircle,
  Inbox,
  Layers,
  OctagonAlert,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {
  AgentDeckSnapshot,
  AgentSession,
  DeckCard,
  InboxCategory,
} from '../types/snapshot.ts';
import {
  ALL_INBOX_CATEGORIES,
  getInboxItemCopy,
  type EnrichedInboxItem,
  type InboxPreviewConditions,
} from '../lib/needsMeInbox.ts';
import {formatInteger} from '../lib/format.ts';
import {getLaneDisplayLabel} from '../lib/queueCounts.ts';
import {GlassCard, StatusCapsule} from '../components/GlassPrimitives.tsx';
import {LaneBadge} from '../components/LaneFrame.tsx';
import {getLaneFrameClass, getLaneVisualKind} from '../lib/laneVisuals.ts';

interface NeedsMeInboxScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  items: EnrichedInboxItem[];
  previewConditions: InboxPreviewConditions;
  onTogglePreviewCondition: (key: keyof InboxPreviewConditions) => void;
  onMarkSeen: (itemId: string, seen: boolean) => void;
  onSnooze: (itemId: string, durationMinutes: number | null) => void;
  onClearLocalState: () => void;
  onOpenCard: (card: DeckCard) => void;
  onOpenSession: (session: AgentSession) => void;
  onOpenReport: (cardId: string) => void;
  onNotify: (type: 'success' | 'error', message: string) => void;
  t: TranslationDict;
}

type StatusViewFilter = 'all' | 'open' | 'snoozed' | 'seen';

export function NeedsMeInboxScreen({
  snapshot,
  locale,
  items,
  previewConditions,
  onTogglePreviewCondition,
  onMarkSeen,
  onSnooze,
  onClearLocalState,
  onOpenCard,
  onOpenSession,
  onOpenReport,
  onNotify,
  t,
}: NeedsMeInboxScreenProps) {
  const [statusFilter, setStatusFilter] = useState<StatusViewFilter>('open');
  const [categoryFilter, setCategoryFilter] = useState<'all' | InboxCategory>('all');
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? window.Notification.permission
      : 'unsupported'
  );

  const numLocale = locale === 'he' ? 'he-IL' : 'en-US';

  const counts = useMemo(() => {
    const open = items.filter((i) => !i.isSeen && !i.isSnoozed).length;
    const snoozed = items.filter((i) => i.isSnoozed).length;
    const seen = items.filter((i) => i.isSeen).length;
    return {open, snoozed, seen, total: items.length};
  }, [items]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (statusFilter === 'open' && (item.isSeen || item.isSnoozed)) return false;
      if (statusFilter === 'snoozed' && !item.isSnoozed) return false;
      if (statusFilter === 'seen' && !item.isSeen) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      return true;
    });
  }, [items, statusFilter, categoryFilter]);

  const categoryLabels: Record<InboxCategory, string> = {
    permission: t.inboxCatPermission,
    question: t.inboxCatQuestion,
    error: t.inboxCatError,
    stuck: t.inboxCatStuck,
    'queue-empty': t.inboxCatQueueEmpty,
    'stop-file': t.inboxCatStopFile,
    mismatch: t.inboxCatMismatch,
    quota: t.inboxCatQuota,
    failure: t.inboxCatFailure,
  };

  const renderCategoryIcon = (category: InboxCategory) => {
    switch (category) {
      case 'permission':
        return <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'question':
        return <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'error':
        return <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'stuck':
        return <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'queue-empty':
        return <Layers className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'stop-file':
        return <OctagonAlert className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'mismatch':
        return <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'quota':
        return <Gauge className="h-4 w-4 shrink-0" aria-hidden="true" />;
      case 'failure':
        return <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />;
    }
  };

  const handleRequestDesktopPermission = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      setNotificationPermission('unsupported');
      onNotify('error', t.inboxDesktopUnsupported);
      return;
    }
    try {
      const res = await window.Notification.requestPermission();
      setNotificationPermission(res);
      onNotify('success', t.inboxDesktopDemoToast);
    } catch {
      onNotify('success', t.inboxDesktopDemoToast);
    }
  };

  const permissionStatusText =
    notificationPermission === 'granted'
      ? t.inboxDesktopGranted
      : notificationPermission === 'denied'
        ? t.inboxDesktopDenied
        : notificationPermission === 'default'
          ? t.inboxDesktopDefault
          : t.inboxDesktopUnsupported;

  return (
    <div className="flex flex-col gap-6">
      {/* Header & Summary Strip */}
      <GlassCard className="p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1 min-w-0">
            <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Inbox className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.inboxTitle}</span>
            </h2>
            <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
              {t.inboxSubtitle}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs leading-4 px-3 py-1.5 rounded-full border border-[var(--glass-rim-subtle)] bg-indigo-500/10 text-indigo-950 dark:text-indigo-100">
              {t.inboxLocalOnlyBadge}
            </span>
            <button
              type="button"
              onClick={() => {
                onClearLocalState();
                onNotify('success', t.inboxLocalClearedToast);
              }}
              className="min-h-[44px] px-3.5 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium border border-[var(--glass-rim-subtle)] text-slate-800 dark:text-slate-100 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t.inboxClearLocalBtn}</span>
            </button>
          </div>
        </div>

        {/* Summary Metric Strip */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--surface-divider)]">
          <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] flex items-center justify-between gap-2">
            <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.inboxOpenCountLabel}
            </span>
            <strong className="text-xl font-bold font-mono tabular-nums text-indigo-700 dark:text-indigo-300">
              {formatInteger(counts.open, numLocale)}
            </strong>
          </div>
          <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] flex items-center justify-between gap-2">
            <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.inboxSnoozedCountLabel}
            </span>
            <strong className="text-xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-300">
              {formatInteger(counts.snoozed, numLocale)}
            </strong>
          </div>
          <div className="rounded-xl p-3.5 border border-[var(--surface-divider)] flex items-center justify-between gap-2">
            <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
              {t.inboxSeenCountLabel}
            </span>
            <strong className="text-xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-300">
              {formatInteger(counts.seen, numLocale)}
            </strong>
          </div>
        </div>

        {/* Demo Condition Toggles & Filters */}
        <div className="flex flex-col gap-3 pt-2 border-t border-[var(--surface-divider)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t.inboxFilterAll}>
              {(
                [
                  {id: 'open', label: `${t.inboxFilterOpen} (${counts.open})`},
                  {id: 'snoozed', label: `${t.inboxFilterSnoozed} (${counts.snoozed})`},
                  {id: 'seen', label: `${t.inboxFilterSeen} (${counts.seen})`},
                  {id: 'all', label: `${t.inboxFilterAll} (${counts.total})`},
                ] as const
              ).map((tab) => {
                const active = statusFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    aria-pressed={active}
                    className={[
                      'min-h-[44px] px-3.5 rounded-xl text-xs leading-4 font-medium transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                      active
                        ? 'bg-indigo-600 text-white shadow-sm'
                        : 'bg-white/60 dark:bg-slate-900/45 border border-[var(--glass-rim-subtle)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                    ].join(' ')}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Honest Demo Triggers for STOP / Queue-empty preview */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
                {t.inboxDemoTriggersLabel}:
              </span>
              <button
                type="button"
                onClick={() => onTogglePreviewCondition('previewStopFile')}
                aria-pressed={Boolean(previewConditions.previewStopFile)}
                className={[
                  'min-h-[44px] px-3 rounded-xl text-xs leading-4 font-medium border transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                  previewConditions.previewStopFile
                    ? 'border-red-500/50 bg-red-500/15 text-red-900 dark:text-red-100'
                    : 'border-[var(--glass-rim-subtle)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                ].join(' ')}
              >
                {t.inboxPreviewStopToggle}
              </button>
              <button
                type="button"
                onClick={() => onTogglePreviewCondition('previewQueueEmpty')}
                aria-pressed={Boolean(previewConditions.previewQueueEmpty)}
                className={[
                  'min-h-[44px] px-3 rounded-xl text-xs leading-4 font-medium border transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                  previewConditions.previewQueueEmpty
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-900 dark:text-amber-100'
                    : 'border-[var(--glass-rim-subtle)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                ].join(' ')}
              >
                {t.inboxPreviewQueueEmptyToggle}
              </button>
            </div>
          </div>

          {/* Category Filter Chips */}
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => setCategoryFilter('all')}
              aria-pressed={categoryFilter === 'all'}
              className={[
                'min-h-[44px] px-3 rounded-xl text-xs leading-4 font-medium transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                categoryFilter === 'all'
                  ? 'bg-indigo-600/18 text-indigo-950 dark:text-indigo-100 border border-indigo-500/45'
                  : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 border border-transparent',
              ].join(' ')}
            >
              {t.inboxFilterAll}
            </button>
            {ALL_INBOX_CATEGORIES.map((cat) => {
              const active = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  aria-pressed={active}
                  className={[
                    'min-h-[44px] px-3 rounded-xl text-xs leading-4 font-medium inline-flex items-center gap-1.5 transition focus-visible:outline-2 focus-visible:outline-indigo-600',
                    active
                      ? 'bg-indigo-600/18 text-indigo-950 dark:text-indigo-100 border border-indigo-500/45'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 border border-transparent',
                  ].join(' ')}
                >
                  {renderCategoryIcon(cat)}
                  <span>{categoryLabels[cat]}</span>
                </button>
              );
            })}
          </div>
        </div>
      </GlassCard>

      {/* Main Layout: Inbox List (8 cols) + Desktop Notification Honest Placeholder (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 flex flex-col gap-3">
          {filteredItems.length === 0 ? (
            <GlassCard className="p-8 text-center flex flex-col items-center gap-3">
              <CheckCircle2 className="h-10 w-10 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
              <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white">
                {t.inboxEmptyTitle}
              </h3>
              <p className="text-xs leading-5 text-slate-600 dark:text-slate-300 max-w-md">
                {t.inboxEmptyDesc}
              </p>
              {(statusFilter !== 'all' || categoryFilter !== 'all') && (
                <button
                  type="button"
                  onClick={() => {
                    setStatusFilter('all');
                    setCategoryFilter('all');
                  }}
                  className="min-h-[44px] px-4 rounded-xl text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                >
                  {t.clearFilters}
                </button>
              )}
            </GlassCard>
          ) : (
            filteredItems.map((item) => {
              const {title, detail} = getInboxItemCopy(item, locale);
              const matchedCard = item.cardId
                ? snapshot.cards.find((c) => c.id === item.cardId) ?? null
                : null;
              const matchedSession = item.sessionId
                ? snapshot.sessions.find((s) => s.id === item.sessionId) ?? null
                : null;

              const sevTone =
                item.severity === 'critical'
                  ? 'error'
                  : item.severity === 'warning'
                    ? 'unverified'
                    : 'neutral';
              const sevLabel =
                item.severity === 'critical'
                  ? t.inboxSevCritical
                  : item.severity === 'warning'
                    ? t.inboxSevWarning
                    : t.inboxSevInfo;
              const itemLane = item.lane ?? matchedCard?.lane ?? null;
              const itemLaneKind = getLaneVisualKind(itemLane);

              return (
                <GlassCard
                  key={item.id}
                  data-card-lane-kind={itemLaneKind}
                  data-lane-frame={itemLaneKind}
                  className={`${getLaneFrameClass(itemLane)} p-4 sm:p-5 flex flex-col gap-3 ${item.isSeen || item.isSnoozed ? 'opacity-80' : ''}`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <StatusCapsule tone={sevTone} label={sevLabel} />
                      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-indigo-900 dark:text-indigo-200">
                        {renderCategoryIcon(item.category)}
                        <span>{categoryLabels[item.category]}</span>
                      </span>
                      <span aria-hidden="true" className="text-slate-400">
                        ·
                      </span>
                      <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        {formatInteger(item.ageMinutes, numLocale)} {t.minutesUnit}
                      </span>
                      <LaneBadge lane={itemLane} t={t} />
                      {item.reason && (
                        <span className="text-[11px] leading-4 px-2 py-0.5 rounded-md bg-red-500/10 border border-red-500/30 font-mono text-red-900 dark:text-red-200">
                          {t.failureReasonLabel}: {item.reason}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-600 dark:text-slate-300">
                      {item.project && <span>{item.project}</span>}
                      {item.agent && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{item.agent}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col gap-1">
                    <h3 className="text-sm sm:text-base leading-6 font-bold text-slate-900 dark:text-white">
                      {title}
                    </h3>
                    <p className="text-xs leading-5 text-slate-700 dark:text-slate-200">
                      {detail}
                    </p>
                  </div>

                  {/* Click-through Links & Local-Only Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--surface-divider)]">
                    <div className="flex flex-wrap items-center gap-2">
                      {matchedCard && (
                        <button
                          type="button"
                          onClick={() => onOpenCard(matchedCard)}
                          className="min-h-[44px] px-3 rounded-xl text-xs font-medium bg-indigo-500/12 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                        >
                          {t.openCardDetail} ({matchedCard.id})
                        </button>
                      )}
                      {matchedSession && (
                        <button
                          type="button"
                          onClick={() => onOpenSession(matchedSession)}
                          className="min-h-[44px] px-3 rounded-xl text-xs font-medium bg-indigo-500/12 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                        >
                          {t.openSessionDetail}
                        </button>
                      )}
                      {item.category === 'mismatch' && matchedCard && (
                        <button
                          type="button"
                          onClick={() => onOpenReport(matchedCard.id)}
                          className="min-h-[44px] px-3 rounded-xl text-xs font-medium bg-amber-500/15 text-amber-950 dark:text-amber-100 hover:bg-amber-500/25 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                        >
                          {t.navReports}
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.isSnoozed ? (
                        <button
                          type="button"
                          onClick={() => onSnooze(item.id, null)}
                          className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium border border-[var(--glass-rim-subtle)] text-slate-800 dark:text-slate-100 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                        >
                          <Bell className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>{t.inboxUnsnooze}</span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => onSnooze(item.id, 30)}
                            className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium border border-[var(--glass-rim-subtle)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                          >
                            <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.inboxSnooze30m}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onSnooze(item.id, 120)}
                            className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium border border-[var(--glass-rim-subtle)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                          >
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.inboxSnooze2h}</span>
                          </button>
                        </>
                      )}

                      <button
                        type="button"
                        onClick={() => onMarkSeen(item.id, !item.isSeen)}
                        className={[
                          'min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-xl text-xs font-medium focus-visible:outline-2 focus-visible:outline-indigo-600 transition',
                          item.isSeen
                            ? 'border border-[var(--glass-rim-subtle)] text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10'
                            : 'bg-indigo-600 text-white hover:bg-indigo-700',
                        ].join(' ')}
                      >
                        {item.isSeen ? (
                          <>
                            <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.inboxMarkUnseen}</span>
                          </>
                        ) : (
                          <>
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>{t.inboxMarkSeen}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </GlassCard>
              );
            })
          )}
        </div>

        {/* Side Rail: Honest Desktop Notification Permission Placeholder + Quota Watch */}
        <div className="lg:col-span-4 flex flex-col gap-4">
          <GlassCard className="p-5 flex flex-col gap-3">
            <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Bell className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <span>{t.inboxDesktopTitle}</span>
            </h3>
            <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
              {t.inboxDesktopDesc}
            </p>
            <div className="rounded-xl p-3 border border-[var(--surface-divider)] flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300">{t.inboxDesktopStatusLabel}</span>
              <span className="font-mono font-bold text-slate-900 dark:text-white flex items-center gap-1">
                {notificationPermission === 'granted' && (
                  <Check className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
                )}
                <span>{permissionStatusText}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleRequestDesktopPermission()}
              className="min-h-[44px] px-4 rounded-xl text-xs font-medium bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              {t.inboxDesktopRequestBtn}
            </button>
          </GlassCard>

          {snapshot.quotas && (
            <GlassCard className="p-5 flex flex-col gap-3">
              <h3 className="text-base leading-6 font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Gauge className="h-4 w-4 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
                <span>{t.quotaTitle}</span>
              </h3>
              {[
                {
                  label: t.quotaFiveHourLabel,
                  win: snapshot.quotas.fiveHour,
                },
                {
                  label: t.quotaWeeklyLabel,
                  win: snapshot.quotas.weekly,
                },
              ].map(({label, win}) => (
                <div key={win.id} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-800 dark:text-slate-100">{label}</span>
                    <span className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {win.usedPct}%
                    </span>
                  </div>
                  <div className="liquid-fill-track h-2.5 w-full rounded-full">
                    <div
                      className={`liquid-fill-bar h-full rounded-full ${
                        win.usedPct >= 95
                          ? 'bg-red-600'
                          : win.usedPct >= 85
                            ? 'bg-amber-500'
                            : 'bg-indigo-600'
                      }`}
                      style={{width: `${Math.min(100, win.usedPct)}%`}}
                    />
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    {locale === 'he' ? win.resetLabelHe : win.resetLabelEn}
                  </span>
                </div>
              ))}
            </GlassCard>
          )}
        </div>
      </div>
    </div>
  );
}
