import {useEffect, useRef} from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Copy,
  GitBranch,
  Lock,
  Terminal,
  X,
} from 'lucide-react';
import type {AgentSession, SessionStatus} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';
import {formatInteger, formatMinutes, formatMissing, formatUsd} from '../lib/format.ts';
import {validateSessionContext} from '../lib/quotasAndContext.ts';
import {LiquidProgressBar, StatusCapsule, type CapsuleTone} from './GlassPrimitives.tsx';
import {ModelTag} from './ModelTag.tsx';
import {ModelSwitchHistory} from './ModelSwitchHistory.tsx';

interface SessionDetailDrawerProps {
  session: AgentSession | null;
  allSessions: AgentSession[];
  stale: boolean;
  onClose: () => void;
  onSelectSession: (session: AgentSession) => void;
  onCopy: (text: string) => void;
  t: TranslationDict;
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function getSessionStatusMeta(
  status: SessionStatus | null | undefined,
  t: TranslationDict
): {tone: CapsuleTone; label: string} {
  if (status === 'busy') return {tone: 'running', label: t.sessionStatusBusy};
  if (status === 'error') return {tone: 'error', label: t.sessionStatusError};
  if (status === 'idle') return {tone: 'waiting', label: t.sessionStatusIdle};
  return {tone: 'neutral', label: '—'};
}

export function SessionDetailDrawer({
  session,
  allSessions,
  stale,
  onClose,
  onSelectSession,
  onCopy,
  t,
}: SessionDetailDrawerProps) {
  const drawerRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!session) return;

    const previouslyFocused = document.activeElement as HTMLElement | null;
    const focusTimer = window.setTimeout(() => {
      closeButtonRef.current?.focus();
    }, 10);

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }

      if (e.key === 'Tab' && drawerRef.current) {
        const focusables = Array.from(
          drawerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null);

        if (focusables.length === 0) {
          e.preventDefault();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first || !drawerRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last.focus();
          }
        } else if (
          document.activeElement === last ||
          !drawerRef.current.contains(document.activeElement)
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', handleKeyDown);
      previouslyFocused?.focus?.();
    };
  }, [session, onClose]);

  if (!session) return null;

  const statusMeta = getSessionStatusMeta(session.status, t);
  const parentSession = session.parentId
    ? allSessions.find((s) => s.id === session.parentId) ?? null
    : null;
  const childSessions = allSessions.filter((s) => s.parentId === session.id);

  const contextValue = session.contextPercent ?? 0;
  const isContextHigh =
    session.contextPercent !== null &&
    session.contextPercent !== undefined &&
    session.contextPercent > 80;

  const getToolStatusLabel = (status: 'ok' | 'running' | 'error' | null) => {
    if (status === 'running') return t.toolStatusRunning;
    if (status === 'error') return t.toolStatusError;
    if (status === 'ok') return t.toolStatusOk;
    return '—';
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-session-title"
      aria-describedby="drawer-session-readonly"
    >
      <div
        className="fixed inset-0 bg-[var(--glass-scrim)] backdrop-blur-md transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        ref={drawerRef}
        className="liquid-glass-drawer relative z-10 m-3 sm:m-4 w-full max-w-xl rounded-2xl p-6 flex flex-col gap-5 overflow-y-auto max-h-[calc(100vh-32px)]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-2 min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs leading-4 font-medium text-slate-600 dark:text-slate-300">
              <span>{t.sessionDrawerTitle}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono text-slate-900 dark:text-white">{session.id}</span>
              <button
                type="button"
                onClick={() => onCopy(session.id)}
                aria-label={t.copySessionId}
                title={t.copySessionId}
                className="min-h-[44px] min-w-[44px] -my-3 inline-flex items-center justify-center rounded-lg text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
              >
                <Copy className="h-3.5 w-3.5" />
              </button>
            </div>
            <h2
              id="drawer-session-title"
              className="text-xl leading-7 font-bold text-slate-900 dark:text-white break-words"
            >
              {formatMissing(session.title)}
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <StatusCapsule tone={statusMeta.tone} label={statusMeta.label} stale={stale} />
              <span className="text-xs leading-4 text-slate-600 dark:text-slate-300">
                {session.parentId ? t.subagent : t.mainSession}
              </span>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t.closeSessionDrawerAria}
            title={t.dismiss}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl text-slate-700 dark:text-slate-200 hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 active:scale-95 transition shrink-0"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p
          id="drawer-session-readonly"
          className="text-xs leading-4 text-slate-600 dark:text-slate-300 border-b border-[var(--surface-divider)] pb-4"
        >
          {t.sessionReadOnlyNote}
        </p>

        {/* Core Metadata Grid */}
        <dl className="grid grid-cols-2 sm:grid-cols-3 gap-4 text-sm leading-5">
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.projectLabel}</dt>
            <dd className="font-medium text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(session.project)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.agentLabel}</dt>
            <dd className="font-medium text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(session.agent)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.modelLabel}</dt>
            <dd className="text-xs leading-4 font-medium text-slate-900 dark:text-slate-100 mt-1">
              <ModelTag model={session.model} variant={session.modelVariant} t={t} />
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.startedAtLabel}
            </dt>
            <dd className="font-mono text-xs leading-4 font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(session.startedAt)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">{t.elapsedLabel}</dt>
            <dd className="font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {formatMinutes(session.elapsedMinutes, t.minutesUnit)}
            </dd>
          </div>
          <div>
            <dt className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.lastActivityLabel}
            </dt>
            <dd className="font-mono text-xs leading-4 font-medium tabular-nums text-slate-900 dark:text-slate-100 mt-1">
              {formatMissing(session.lastActivity)}
            </dd>
          </div>
        </dl>

        {/* Model Switch History */}
        <div className="border-t border-[var(--surface-divider)] pt-4">
          <ModelSwitchHistory source={session} t={t} />
        </div>

        {/* Context % Bar with >80% Warning */}
        <div className="flex flex-col gap-2 border-t border-[var(--surface-divider)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-4">
            <span className="font-bold text-slate-700 dark:text-slate-200">{t.contextPercent}</span>
            <div className="flex items-center gap-2">
              {isContextHigh && (
                <span className="inline-flex items-center gap-1 font-bold text-amber-800 dark:text-amber-300">
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t.contextWarningLabel}</span>
                </span>
              )}
              <span
                className={[
                  'font-mono font-bold tabular-nums',
                  isContextHigh
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-slate-900 dark:text-white',
                ].join(' ')}
              >
                {session.contextPercent !== null && session.contextPercent !== undefined
                  ? `${session.contextPercent}%`
                  : '—'}
              </span>
            </div>
          </div>
          <LiquidProgressBar
            value={contextValue}
            max={100}
            tone={isContextHigh ? 'amber' : 'indigo'}
            ariaLabel={t.contextPercent}
          />

          {/* Delta 2: Per-Session Context Composition Breakdown (history/files/tools/system) + Top Files */}
          {session.context && (() => {
            const validation = validateSessionContext(session.context);
            const partMeta: Record<
              'history' | 'files' | 'tools' | 'system',
              {label: string; barClass: string}
            > = {
              history: {label: t.sessionContextHistory, barClass: 'bg-indigo-500'},
              files: {label: t.sessionContextFiles, barClass: 'bg-cyan-500'},
              tools: {label: t.sessionContextTools, barClass: 'bg-violet-500'},
              system: {label: t.sessionContextSystem, barClass: 'bg-slate-500'},
            };
            const denom = Math.max(1, session.context.used);
            return (
              <div className="mt-2 rounded-xl p-3 border border-[var(--surface-divider)] bg-white/45 dark:bg-slate-900/40 flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {t.sessionContextPartsTitle}
                  </span>
                  <span className="font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    {formatInteger(session.context.used)} / {formatInteger(session.context.limit)}
                  </span>
                </div>

                {/* Stacked composition bar */}
                <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-slate-900/10 dark:bg-white/10">
                  {session.context.parts.map((part) => (
                    <div
                      key={part.kind}
                      className={partMeta[part.kind].barClass}
                      style={{width: `${(part.tokens / denom) * 100}%`}}
                      title={`${partMeta[part.kind].label}: ${formatInteger(part.tokens)}`}
                    />
                  ))}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  {session.context.parts.map((part) => (
                    <div key={part.kind} className="flex items-center justify-between gap-1">
                      <span className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300">
                        <span className={`h-2 w-2 rounded-full ${partMeta[part.kind].barClass}`} />
                        <span>{partMeta[part.kind].label}</span>
                      </span>
                      <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-white">
                        {formatInteger(part.tokens)}
                      </span>
                    </div>
                  ))}
                </div>

                {validation.compactionWarning && (
                  <div className="text-[11px] font-medium text-amber-900 dark:text-amber-200 bg-amber-500/15 border border-amber-500/35 rounded-lg px-2.5 py-1.5 flex items-center justify-between gap-2">
                    <span>{t.sessionCompactionPred}</span>
                    <span className="font-mono font-bold tabular-nums">
                      {session.context.compactionPredictedInMinutes !== null
                        ? `~${session.context.compactionPredictedInMinutes} ${t.minutesUnit}`
                        : `${validation.usedPct}%`}
                    </span>
                  </div>
                )}

                {session.context.topFiles.length > 0 && (
                  <div className="pt-2 border-t border-[var(--surface-divider)] flex flex-col gap-1">
                    <span className="text-[11px] font-bold text-slate-600 dark:text-slate-300">
                      {t.sessionContextTopFiles}
                    </span>
                    {session.context.topFiles.map((f) => (
                      <div
                        key={f.path}
                        className="flex items-center justify-between gap-2 text-[11px] font-mono"
                      >
                        <span className="text-slate-700 dark:text-slate-200 truncate">{f.path}</span>
                        <span className="tabular-nums text-indigo-800 dark:text-indigo-200 shrink-0">
                          {formatInteger(f.tokens)}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}
        </div>

        {/* Full Token Breakdown + Cost */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300">
            {t.tokensBreakdownTitle}
          </span>
          <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs leading-4">
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensInput}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(session.tokens?.input)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensOutput}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(session.tokens?.output)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensReasoning}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(session.tokens?.reasoning)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensCacheRead}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(session.tokens?.cacheRead)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.tokensCacheWrite}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-slate-900 dark:text-white mt-0.5">
                {formatInteger(session.tokens?.cacheWrite)}
              </dd>
            </div>
            <div>
              <dt className="text-slate-500 dark:text-slate-400">{t.costLabel}</dt>
              <dd className="font-mono font-bold tabular-nums text-sm leading-5 text-indigo-700 dark:text-indigo-300 mt-0.5">
                {formatUsd(session.costUsd)}
              </dd>
            </div>
          </dl>
        </div>

        {/* Last Tools List */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <Terminal className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>{t.recentToolsTitle}</span>
          </span>
          {session.recentTools && session.recentTools.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {session.recentTools.map((tool) => (
                <li
                  key={tool.id}
                  className="rounded-xl p-3 border border-[var(--surface-divider)] bg-indigo-500/5 flex items-start justify-between gap-3 text-xs leading-4"
                >
                  <div className="min-w-0 flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-indigo-800 dark:text-indigo-200">
                        {formatMissing(tool.name)}
                      </span>
                      <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                        {formatMissing(tool.time)}
                      </span>
                    </div>
                    <p className="font-mono text-slate-700 dark:text-slate-200 break-all">
                      {formatMissing(tool.summary)}
                    </p>
                  </div>
                  <span
                    className={[
                      'shrink-0 font-medium',
                      tool.status === 'error'
                        ? 'text-red-700 dark:text-red-300'
                        : tool.status === 'running'
                        ? 'text-indigo-700 dark:text-indigo-300'
                        : 'text-emerald-700 dark:text-emerald-300',
                    ].join(' ')}
                  >
                    {getToolStatusLabel(tool.status)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {formatMissing(session.lastTool)}
            </p>
          )}
        </div>

        {/* Navigating Parent / Children Links */}
        <div className="flex flex-col gap-3 border-t border-[var(--surface-divider)] pt-4">
          <span className="text-xs leading-4 font-bold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
            <GitBranch className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>
              {session.parentId ? t.parentLinkLabel : t.childrenLinksLabel}
            </span>
          </span>

          {parentSession && (
            <button
              type="button"
              onClick={() => onSelectSession(parentSession)}
              className="min-h-[44px] w-full text-start rounded-xl px-3.5 py-2.5 border border-[var(--surface-divider)] hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                  {formatMissing(parentSession.agent)} · {formatMissing(parentSession.title)}
                </p>
                <p className="text-xs leading-4 font-mono text-slate-500 dark:text-slate-400">
                  {parentSession.id}
                </p>
              </div>
              <ArrowUpRight className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300 rtl:-scale-x-100" />
            </button>
          )}

          {!parentSession && (
            childSessions.length > 0 ? (
              <div className="flex flex-col gap-2">
                {childSessions.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onSelectSession(child)}
                    className="min-h-[44px] w-full text-start rounded-xl px-3.5 py-2.5 border border-[var(--surface-divider)] hover:bg-indigo-500/10 focus-visible:outline-2 focus-visible:outline-indigo-600 transition flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs leading-4 font-bold text-slate-900 dark:text-white truncate">
                        {formatMissing(child.agent)} · {formatMissing(child.title)}
                      </p>
                      <p className="text-xs leading-4 font-mono text-slate-500 dark:text-slate-400">
                        {child.id} · {formatMissing(child.contextPercent)}%
                      </p>
                    </div>
                    <ArrowUpRight className="h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-300 rtl:-scale-x-100" />
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-xs leading-4 text-slate-500 dark:text-slate-400">
                {t.noChildrenLabel}
              </p>
            )
          )}
        </div>

        {/* Footer: Copy Session ID + Disabled v2 Stop/Steer */}
        <div className="mt-auto pt-4 border-t border-[var(--surface-divider)] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => onCopy(session.id)}
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium text-slate-800 dark:text-slate-100 bg-indigo-500/10 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <Copy className="h-4 w-4" />
            <span>{t.copySessionId}</span>
          </button>

          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              disabled
              title={t.v2StopSteerNote}
              className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-lg text-sm leading-5 font-medium bg-indigo-600/35 text-white/80 cursor-not-allowed opacity-70"
            >
              <Lock className="h-4 w-4" />
              <span>{t.v2StopSteerLabel}</span>
            </button>
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400">
              {t.v2StopSteerNote}
            </span>
          </div>
        </div>
      </aside>
    </div>
  );
}
