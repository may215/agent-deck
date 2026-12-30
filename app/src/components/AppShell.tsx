import React, {useState} from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  ChevronLeft,
  Command,
  FileCheck2,
  GitBranch,
  Globe,
  History,
  Inbox,
  Layers,
  Menu,
  Moon,
  Pause,
  Play,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sun,
  TrendingUp,
  X,
} from 'lucide-react';
import {APP_VERSION} from '../config/version.ts';
import type {ThemeMode} from '../config/theme.ts';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot} from '../types/snapshot.ts';
import {deriveQueueCountsFromCards} from '../lib/queueCounts.ts';
import {resolveTopBarControlLabels} from '../lib/topBarControls.ts';
import {StatusCapsule} from './GlassPrimitives.tsx';
import {BrandIcon} from './BrandIcon.tsx';
import {PWAInstallButton} from './PWAInstallButton.tsx';

export type ScreenId =
  | 'overview'
  | 'inbox'
  | 'queue'
  | 'sessions'
  | 'history'
  | 'tokens'
  | 'metrics'
  | 'reports'
  | 'control'
  | 'settings';

interface AppShellProps {
  activeScreen: ScreenId;
  onSelectScreen: (screen: ScreenId) => void;
  locale: Locale;
  onToggleLocale: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  snapshot: AgentDeckSnapshot | null;
  isRefreshing: boolean;
  onRefresh: () => void;
  simulateStale: boolean;
  onToggleSimulateStale: () => void;
  simulateLive: boolean;
  onToggleSimulateLive: () => void;
  animationsPaused: boolean;
  activityLevel: 'idle' | 'busy' | 'high' | 'stale';
  inboxOpenCount: number;
  v2Armed?: boolean;
  onOpenCommandPalette?: () => void;
  t: TranslationDict;
  children: React.ReactNode;
}

export function AppShell({
  activeScreen,
  onSelectScreen,
  locale,
  onToggleLocale,
  theme,
  onToggleTheme,
  snapshot,
  isRefreshing,
  onRefresh,
  simulateStale,
  onToggleSimulateStale,
  simulateLive,
  onToggleSimulateLive,
  animationsPaused,
  activityLevel,
  inboxOpenCount,
  v2Armed = false,
  onOpenCommandPalette,
  t,
  children,
}: AppShellProps) {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isStale = Boolean(snapshot?.health.stale);
  const derivedCounts = snapshot ? deriveQueueCountsFromCards(snapshot.cards) : null;
  const doneToday = derivedCounts?.doneToday ?? 0;
  const totalToday = derivedCounts?.totalToday ?? 0;

  const {statusCapsuleLabel, simulateLiveButtonLabel} = resolveTopBarControlLabels({
    isStale,
    simulateLive,
    t,
  });

  const navItems: Array<{
    id: ScreenId;
    label: string;
    stage: number;
    badge?: number;
    Icon: React.ComponentType<{className?: string}>;
  }> = [
    {id: 'overview', label: t.navOverview, stage: 1, Icon: Activity},
    {id: 'inbox', label: t.navInbox, stage: 7, badge: inboxOpenCount, Icon: Inbox},
    {id: 'queue', label: t.navQueue, stage: 2, Icon: Layers},
    {id: 'sessions', label: t.navSessions, stage: 3, Icon: GitBranch},
    {id: 'history', label: t.navHistory, stage: 7, Icon: History},
    {id: 'tokens', label: t.navTokens, stage: 4, Icon: BarChart3},
    {id: 'metrics', label: t.navMetrics, stage: 7, Icon: TrendingUp},
    {id: 'reports', label: t.navReports, stage: 5, Icon: FileCheck2},
    {id: 'control', label: t.navControl, stage: 8, Icon: ShieldAlert},
    {id: 'settings', label: t.navSettings, stage: 6, Icon: Settings},
  ];

  const activeNav = navItems.find((item) => item.id === activeScreen) ?? navItems[0];

  const handleSelectNav = (id: ScreenId) => {
    onSelectScreen(id);
    setMobileMenuOpen(false);
  };

  return (
    <div
      data-stale={isStale ? 'true' : 'false'}
      data-animations-paused={animationsPaused ? 'true' : 'false'}
      data-activity={activityLevel}
      className="relative min-h-screen w-full text-[var(--text-primary)]"
    >
      {/* Ambient Indigo / Violet / Cyan Aurora behind frosted glass */}
      <div className="pointer-events-none fixed inset-0 -z-10 overflow-hidden" aria-hidden="true">
        <div
          className="aurora-blob absolute -top-24 start-[-8%] h-[440px] w-[440px] rounded-full blur-[90px]"
          style={{background: 'var(--aurora-indigo)'}}
        />
        <div
          className="aurora-blob-alt absolute top-[28%] end-[-6%] h-[380px] w-[380px] rounded-full blur-[95px]"
          style={{background: 'var(--aurora-violet)'}}
        />
        <div
          className="aurora-blob absolute -bottom-24 start-[30%] h-[360px] w-[460px] rounded-full blur-[100px]"
          style={{background: 'var(--aurora-cyan)'}}
        />
      </div>

      {/* Mobile Scrim */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-[var(--glass-scrim)] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Floating Detached Glass Sidebar (240px / 64px) */}
      <aside
        aria-label={t.appName}
        className={[
          'liquid-glass-chrome fixed top-4 bottom-4 start-4 z-50 rounded-[22px] flex flex-col justify-between transition-[width,transform] duration-200',
          sidebarCollapsed ? 'lg:w-16' : 'lg:w-60',
          mobileMenuOpen ? 'translate-x-0 w-60' : 'max-lg:hidden',
        ].join(' ')}
      >
        <div className="flex flex-col gap-3 p-2 min-h-0 flex-1">
          {/* Brand Header */}
          <div className="flex items-center justify-between gap-2 px-1 pt-1 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectNav('overview')}
              className="min-h-[44px] flex items-center gap-3 rounded-xl px-1.5 text-start focus-visible:outline-2 focus-visible:outline-indigo-600 min-w-0"
            >
              <BrandIcon className="h-9 w-9 shrink-0 drop-shadow-sm" />
              {(!sidebarCollapsed || mobileMenuOpen) && (
                <span className="text-sm leading-5 font-bold text-slate-900 dark:text-white truncate">
                  {t.appName}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label={t.closeMenu}
              className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600"
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Navigation Links */}
          <nav className="flex flex-col gap-1 mt-1 overflow-y-auto flex-1 pe-0.5">
            {navItems.map(({id, label, badge, Icon}) => {
              const isActive = activeScreen === id;
              const isCollapsedDesktop = sidebarCollapsed && !mobileMenuOpen;
              const showBadge = typeof badge === 'number' && badge > 0;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectNav(id)}
                  aria-current={isActive ? 'page' : undefined}
                  title={isCollapsedDesktop ? label : undefined}
                  className={[
                    'relative min-h-[44px] w-full flex items-center gap-3 rounded-xl px-3 text-sm leading-5 font-medium transition whitespace-nowrap focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-[0.99] shrink-0',
                    isCollapsedDesktop ? 'justify-center px-0' : 'justify-between',
                    isActive
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                  ].join(' ')}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Icon className="h-5 w-5 shrink-0" />
                    {!isCollapsedDesktop && <span className="truncate">{label}</span>}
                  </span>
                  {showBadge && !isCollapsedDesktop && (
                    <span
                      data-testid="inbox-nav-badge"
                      className={[
                        'px-2 py-0.5 rounded-full text-[11px] font-mono font-bold tabular-nums shrink-0',
                        isActive
                          ? 'bg-indigo-800 text-white'
                          : 'bg-indigo-600 text-white',
                      ].join(' ')}
                    >
                      {badge}
                    </span>
                  )}
                  {showBadge && isCollapsedDesktop && (
                    <span
                      aria-label={String(badge)}
                      className="absolute top-1.5 end-1.5 h-2.5 w-2.5 rounded-full bg-indigo-500 ring-2 ring-white dark:ring-slate-900"
                    />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Sidebar Footer: Version + Collapse Toggle */}
        <div className="p-2 flex flex-col gap-2 border-t border-[var(--surface-divider)]">
          {(!sidebarCollapsed || mobileMenuOpen) && (
            <div className="px-2 py-1 flex items-center justify-between text-xs leading-4 text-slate-600 dark:text-slate-300 gap-2">
              <span className="truncate">
                {v2Armed ? t.controlModeArmedBadge : t.readOnlyBadge}
              </span>
              <span className="font-mono tabular-nums shrink-0">v{APP_VERSION}</span>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((c) => !c)}
            aria-label={sidebarCollapsed ? t.expandSidebar : t.collapseSidebar}
            title={sidebarCollapsed ? t.expandSidebar : t.collapseSidebar}
            className="hidden lg:inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl text-xs leading-4 font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <ChevronLeft
              className={[
                'h-4 w-4 transition-transform',
                sidebarCollapsed ? 'rotate-180 rtl:rotate-0' : 'rtl:rotate-180',
              ].join(' ')}
            />
            {!sidebarCollapsed && <span>{t.collapseSidebar}</span>}
          </button>
        </div>
      </aside>

      {/* Main Layout Offset by Floating Sidebar */}
      <div
        className={[
          'transition-[margin] duration-200 min-h-screen',
          sidebarCollapsed ? 'lg:ms-[88px]' : 'lg:ms-[264px]',
        ].join(' ')}
      >
        {/* Floating Detached Glass Top Bar (56px height, margin from edges, content scrolls beneath) */}
        <div className="sticky top-4 z-30 px-4 lg:px-6 pt-4">
          <header className="liquid-glass-chrome mx-auto max-w-[1440px] h-14 rounded-[20px] px-3 sm:px-4 flex items-center justify-between gap-3">
            {/* Start Zone: Mobile trigger + Screen title + Persistent Done/Total */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label={t.openMenu}
                className="lg:hidden min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600"
              >
                <Menu className="h-5 w-5" />
              </button>

              <h1 className="text-base sm:text-lg leading-7 font-bold text-slate-900 dark:text-white truncate">
                {activeNav.label}
              </h1>

              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs leading-4 font-medium text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                <span aria-hidden="true">·</span>
                <span>{t.queueDoneTotal}:</span>
                <strong className="font-mono tabular-nums text-slate-900 dark:text-white">
                  {doneToday}/{totalToday}
                </strong>
              </span>
            </div>

            {/* End Zone: Live status capsule + PWA Install + Demo toggles + Refresh + Lang + Theme */}
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <div className="hidden md:flex">
                <StatusCapsule
                  tone={isStale ? 'unverified' : 'running'}
                  label={statusCapsuleLabel}
                  stale={isStale}
                />
              </div>

              <PWAInstallButton t={t} compact />

              {onOpenCommandPalette && (
                <button
                  type="button"
                  onClick={onOpenCommandPalette}
                  aria-label={t.cmdPaletteOpenBtn}
                  title={t.cmdPaletteOpenBtn}
                  className="min-h-[44px] px-2.5 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition whitespace-nowrap"
                >
                  <Command className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden xl:inline font-mono">⌘K</span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleSimulateLive}
                aria-pressed={simulateLive}
                title={simulateLiveButtonLabel}
                className={[
                  'min-h-[44px] px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium transition whitespace-nowrap focus-visible:outline-2 focus-visible:outline-indigo-600',
                  simulateLive
                    ? 'bg-indigo-600/20 text-indigo-950 dark:text-indigo-100 border border-indigo-500/45 shadow-sm'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                ].join(' ')}
              >
                {simulateLive ? (
                  <Pause className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
                ) : (
                  <Play className="h-4 w-4 shrink-0" />
                )}
                <span className="hidden lg:inline">{simulateLiveButtonLabel}</span>
              </button>

              <button
                type="button"
                onClick={onToggleSimulateStale}
                aria-pressed={simulateStale}
                title={t.simulateStale}
                className={[
                  'min-h-[44px] px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium transition whitespace-nowrap focus-visible:outline-2 focus-visible:outline-indigo-600',
                  simulateStale
                    ? 'bg-amber-500/20 text-amber-900 dark:text-amber-100 border border-amber-500/40'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10',
                ].join(' ')}
              >
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span className="hidden xl:inline">{t.simulateStale}</span>
              </button>

              <button
                type="button"
                onClick={onRefresh}
                disabled={isRefreshing}
                aria-label={t.refreshSnapshot}
                title={t.refreshSnapshot}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 disabled:opacity-50 transition"
              >
                <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={onToggleLocale}
                className="min-h-[44px] px-2.5 sm:px-3 inline-flex items-center gap-1.5 rounded-xl text-xs leading-4 font-medium text-slate-800 dark:text-slate-100 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition whitespace-nowrap"
              >
                <Globe className="h-4 w-4 shrink-0" />
                <span>{t.switchLanguage}</span>
              </button>

              <button
                type="button"
                onClick={onToggleTheme}
                aria-label={theme === 'light' ? t.switchThemeDark : t.switchThemeLight}
                title={theme === 'light' ? t.switchThemeDark : t.switchThemeLight}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-800 dark:text-slate-100 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                {theme === 'light' ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
              </button>
            </div>
          </header>
        </div>

        {/* Scrollable Content Viewport (max-w 1440, gutters 16px mobile / 24px desktop) */}
        <main className="mx-auto max-w-[1440px] px-4 lg:px-6 py-6 flex flex-col gap-6">
          {/* Stale Data Banner */}
          {isStale && (
            <div
              role="alert"
              className="liquid-glass-card rounded-xl p-4 border-amber-500/50 bg-amber-500/10 flex items-start gap-3"
            >
              <AlertTriangle className="h-5 w-5 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <p className="text-sm leading-5 font-bold text-amber-950 dark:text-amber-100">
                  {t.staleBannerTitle}
                </p>
                <p className="text-xs leading-4 text-amber-900 dark:text-amber-200">
                  {t.staleBannerDesc}
                </p>
              </div>
            </div>
          )}

          {/* Operator Queue Paused Banner (from confirmed v2 control action) */}
          {snapshot?.health.queuePaused && (
            <div
              role="status"
              className="liquid-glass-card rounded-xl p-4 border-indigo-500/45 bg-indigo-500/10 flex items-center gap-3 text-sm leading-5 font-medium text-indigo-950 dark:text-indigo-100"
            >
              <ShieldAlert className="h-5 w-5 text-indigo-700 dark:text-indigo-300 shrink-0" aria-hidden="true" />
              <span>{t.controlQueuePausedBanner}</span>
            </div>
          )}

          {children}
        </main>
      </div>
    </div>
  );
}
