import {useEffect, useMemo, useRef, useState} from 'react';
import {
  Activity,
  Command,
  GitBranch,
  Layers,
  Moon,
  Play,
  Search,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import type {TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot, AgentSession, DeckCard} from '../types/snapshot.ts';
import type {ScreenId} from './AppShell.tsx';
import {LaneBadge} from './LaneFrame.tsx';
import {getLaneVisualKind, type LaneVisualKind} from '../lib/laneVisuals.ts';

export interface CommandPaletteItem {
  id: string;
  group: 'nav' | 'cards' | 'sessions' | 'actions';
  label: string;
  subtitle?: string;
  keywords: string;
  lane?: string | null;
  laneKind?: LaneVisualKind;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  snapshot: AgentDeckSnapshot | null;
  theme: 'light' | 'dark';
  simulateLive: boolean;
  onSelectScreen: (screen: ScreenId) => void;
  onSelectCard: (card: DeckCard) => void;
  onSelectSession: (session: AgentSession) => void;
  onToggleTheme: () => void;
  onToggleLocale: () => void;
  onToggleSimulateLive: () => void;
  t: TranslationDict;
}

export function CommandPalette({
  open,
  onClose,
  snapshot,
  theme,
  simulateLive,
  onSelectScreen,
  onSelectCard,
  onSelectSession,
  onToggleTheme,
  onToggleLocale,
  onToggleSimulateLive,
  t,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery('');
      setActiveIndex(0);
      return;
    }
    const timer = window.setTimeout(() => inputRef.current?.focus(), 10);
    return () => window.clearTimeout(timer);
  }, [open]);

  const allItems = useMemo<CommandPaletteItem[]>(() => {
    const navSpecs: Array<{id: ScreenId; label: string; kw: string}> = [
      {id: 'overview', label: t.navOverview, kw: 'overview home dashboard'},
      {id: 'inbox', label: t.navInbox, kw: 'inbox needs me alerts permissions'},
      {id: 'queue', label: t.navQueue, kw: 'queue board cards waiting running parked done'},
      {id: 'sessions', label: t.navSessions, kw: 'sessions subagents waterfall tree'},
      {id: 'history', label: t.navHistory, kw: 'history replay overnight config health git'},
      {id: 'tokens', label: t.navTokens, kw: 'tokens cost budget spend'},
      {id: 'metrics', label: t.navMetrics, kw: 'metrics graphs quotas forecast sankey heatmap'},
      {id: 'reports', label: t.navReports, kw: 'reports audit verified mismatch'},
      {id: 'control', label: t.navControl, kw: 'control v2 mcp kill switch pause audit'},
      {id: 'settings', label: t.navSettings, kw: 'settings theme colors fonts messaging collector'},
    ];

    const items: CommandPaletteItem[] = navSpecs.map((n) => ({
      id: `nav:${n.id}`,
      group: 'nav',
      label: n.label,
      keywords: `${n.label} ${n.kw}`.toLowerCase(),
      run: () => {
        onSelectScreen(n.id);
        onClose();
      },
    }));

    if (snapshot) {
      for (const card of snapshot.cards) {
        items.push({
          id: `card:${card.id}`,
          group: 'cards',
          label: card.title,
          subtitle: `${card.id} · ${card.project ?? '—'} · ${card.status}`,
          keywords: `${card.id} ${card.title} ${card.project ?? ''} ${card.agent ?? ''} ${card.status} ${card.lane ?? ''}`.toLowerCase(),
          lane: card.lane ?? null,
          laneKind: getLaneVisualKind(card.lane),
          run: () => {
            onSelectCard(card);
            onClose();
          },
        });
      }

      for (const ses of snapshot.sessions) {
        items.push({
          id: `ses:${ses.id}`,
          group: 'sessions',
          label: ses.title ?? ses.id,
          subtitle: `${ses.id} · ${ses.agent ?? '—'} · ${ses.contextPercent ?? 0}%`,
          keywords: `${ses.id} ${ses.title ?? ''} ${ses.agent ?? ''} ${ses.model ?? ''}`.toLowerCase(),
          run: () => {
            onSelectSession(ses);
            onClose();
          },
        });
      }
    }

    items.push(
      {
        id: 'act:theme',
        group: 'actions',
        label: theme === 'light' ? t.switchThemeDark : t.switchThemeLight,
        keywords: 'theme dark light mode appearance',
        run: () => {
          onToggleTheme();
          onClose();
        },
      },
      {
        id: 'act:locale',
        group: 'actions',
        label: t.switchLanguage,
        keywords: 'language locale hebrew english rtl ltr',
        run: () => {
          onToggleLocale();
          onClose();
        },
      },
      {
        id: 'act:sim',
        group: 'actions',
        label: simulateLive ? t.simulateLiveActive : t.simulateLive,
        keywords: 'simulate live demo playback',
        run: () => {
          onToggleSimulateLive();
          onClose();
        },
      }
    );

    return items;
  }, [
    snapshot,
    theme,
    simulateLive,
    onSelectScreen,
    onSelectCard,
    onSelectSession,
    onToggleTheme,
    onToggleLocale,
    onToggleSimulateLive,
    onClose,
    t,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems.slice(0, 14);
    return allItems.filter((item) => item.keywords.includes(q)).slice(0, 16);
  }, [allItems, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((idx) => (filtered.length === 0 ? 0 : (idx + 1) % filtered.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((idx) =>
          filtered.length === 0 ? 0 : (idx - 1 + filtered.length) % filtered.length
        );
      } else if (e.key === 'Enter' && filtered[activeIndex]) {
        e.preventDefault();
        filtered[activeIndex].run();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, filtered, activeIndex, onClose]);

  if (!open) return null;

  const groupLabel: Record<CommandPaletteItem['group'], string> = {
    nav: t.cmdPaletteGroupNav,
    cards: t.cmdPaletteGroupCards,
    sessions: t.cmdPaletteGroupSessions,
    actions: t.cmdPaletteGroupActions,
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4"
      role="dialog"
      aria-modal="true"
      aria-label={t.cmdPaletteTitle}
    >
      <div
        className="fixed inset-0 bg-[var(--glass-scrim)] backdrop-blur-md"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="liquid-glass-drawer relative z-10 w-full max-w-xl rounded-2xl overflow-hidden flex flex-col max-h-[72vh]">
        <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--surface-divider)]">
          <Search className="h-4 w-4 text-indigo-600 dark:text-indigo-300 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.cmdPalettePlaceholder}
            aria-label={t.cmdPalettePlaceholder}
            className="w-full bg-transparent text-sm leading-5 text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={t.dismiss}
            className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-slate-600 dark:text-slate-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-2 flex flex-col gap-1">
          {filtered.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500 dark:text-slate-400">
              {t.cmdPaletteNoResults}
            </p>
          ) : (
            filtered.map((item, idx) => {
              const isSelected = idx === activeIndex;
              const Icon =
                item.group === 'nav'
                  ? Activity
                  : item.group === 'cards'
                    ? Layers
                    : item.group === 'sessions'
                      ? GitBranch
                      : item.id === 'act:theme'
                        ? theme === 'light'
                          ? Moon
                          : Sun
                        : item.id === 'act:sim'
                          ? Play
                          : Sparkles;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.run}
                  data-card-lane-kind={item.group === 'cards' ? item.laneKind : undefined}
                  data-lane-frame={item.group === 'cards' ? item.laneKind : undefined}
                  data-selected={isSelected ? 'true' : 'false'}
                  className={[
                    'w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-start transition',
                    item.group === 'cards'
                      ? `lane-frame lane-frame-${item.laneKind ?? 'unknown'} lane-search-item`
                      : '',
                    isSelected
                      ? 'bg-indigo-600/18 dark:bg-indigo-400/22 text-indigo-950 dark:text-white'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-indigo-500/10',
                  ].join(' ')}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <Icon className="h-4 w-4 text-indigo-600 dark:text-indigo-300 shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <div className="text-sm font-medium truncate">{item.label}</div>
                      {item.subtitle && (
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                          {item.subtitle}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="flex items-center gap-2 shrink-0">
                    {item.group === 'cards' && <LaneBadge lane={item.lane} t={t} />}
                    <span className="text-[10px] font-medium uppercase tracking-wide px-2 py-0.5 rounded-md bg-slate-500/10 text-slate-600 dark:text-slate-300 shrink-0">
                      {groupLabel[item.group]}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-[var(--surface-divider)] flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5">
            <Command className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{t.cmdPaletteTitle}</span>
          </span>
          <span className="font-mono">{t.cmdPaletteHint}</span>
        </div>
      </div>
    </div>
  );
}
