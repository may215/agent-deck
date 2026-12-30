import React, {useMemo, useState} from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  Lock,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  XCircle,
} from 'lucide-react';
import type {Locale, TranslationDict} from '../i18n/translations.ts';
import type {AgentDeckSnapshot, ControlAuditEntry} from '../types/snapshot.ts';
import {evaluateMcpDeckQuery, type McpQueryResponse} from '../lib/controlPlane.ts';
import {
  getHostDisplayName,
  getSourceToolLabel,
  redactSensitiveText,
} from '../lib/multiAdapterHosts.ts';
import {formatMissing} from '../lib/format.ts';
import {GlassCard, StatusCapsule} from '../components/GlassPrimitives.tsx';
import type {PendingControlModalRequest} from '../components/ControlConfirmModal.tsx';

interface ControlMcpScreenProps {
  snapshot: AgentDeckSnapshot;
  locale: Locale;
  v2Armed: boolean;
  onToggleV2Armed: () => void;
  auditLog: ControlAuditEntry[];
  canUndoLastAction?: boolean;
  lastUndoableLabel?: string | null;
  onUndoLastAction?: () => void;
  onRequestControlAction: (req: PendingControlModalRequest) => void;
  t: TranslationDict;
}

export function ControlMcpScreen({
  snapshot,
  locale,
  v2Armed,
  onToggleV2Armed,
  auditLog,
  canUndoLastAction = false,
  lastUndoableLabel = null,
  onUndoLastAction,
  onRequestControlAction,
  t,
}: ControlMcpScreenProps) {
  const [mcpQuestion, setMcpQuestion] = useState('What are the active agents and queue status?');
  const [mcpAiEnabled, setMcpAiEnabled] = useState(false); // Strictly OFF by default
  const [mcpResponse, setMcpResponse] = useState<McpQueryResponse>(() =>
    evaluateMcpDeckQuery(snapshot, auditLog, 'agents and queue', {aiAnalyzeEnabled: false})
  );

  const actionableCards = useMemo(
    () =>
      snapshot.cards.filter(
        (c) =>
          Boolean(c.permissionPending) ||
          c.status === 'running' ||
          c.status === 'waiting' ||
          c.status === 'parked'
      ),
    [snapshot.cards]
  );

  const runMcpQuery = (queryText: string) => {
    setMcpQuestion(queryText);
    setMcpResponse(
      evaluateMcpDeckQuery(snapshot, auditLog, queryText, {aiAnalyzeEnabled: mcpAiEnabled})
    );
  };

  const handleMcpSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runMcpQuery(mcpQuestion);
  };

  const quickPrompts =
    locale === 'he'
      ? [
          {label: 'סוכנים ותור', query: 'agents and queue status'},
          {label: 'טוקנים ומכסות', query: 'tokens cost and quota usage'},
          {label: 'מארחים ו-Tailscale', query: 'remote hosts and tailscale status'},
          {label: 'יומן ביקורת v2', query: 'v2 control audit log'},
        ]
      : [
          {label: 'Agents & Queue', query: 'agents and queue status'},
          {label: 'Tokens & Quota', query: 'tokens cost and quota usage'},
          {label: 'Hosts & Tailscale', query: 'remote hosts and tailscale status'},
          {label: 'v2 Control Audit', query: 'v2 control audit log'},
        ];

  return (
    <div className="grid grid-cols-4 lg:grid-cols-12 gap-4 lg:gap-6">
      {/* Row 1: v2 Control Gate & Global Emergency / Queue Switches */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-col gap-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <ShieldAlert className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
              <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
                {t.controlArmTitle}
              </h2>
              <StatusCapsule
                tone={v2Armed ? 'running' : 'neutral'}
                label={v2Armed ? t.controlModeArmedBadge : t.readOnlyBadge}
                stale={snapshot.health.stale}
              />
            </div>
            <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
              {t.controlArmDesc}
            </p>
          </div>

          <button
            type="button"
            onClick={onToggleV2Armed}
            aria-pressed={v2Armed}
            className={[
              'min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-sm leading-5 font-medium transition shrink-0 focus-visible:outline-2 focus-visible:outline-indigo-600',
              v2Armed
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'bg-indigo-600 text-white hover:bg-indigo-700',
            ].join(' ')}
          >
            {v2Armed ? (
              <Lock className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{v2Armed ? t.controlDisarmBtn : t.controlArmBtn}</span>
          </button>
        </div>

        {/* Global Kill Switch + Queue Pause/Resume */}
        <div className="flex flex-wrap items-center gap-3 pt-4 border-t border-[var(--surface-divider)]">
          <button
            type="button"
            disabled={!v2Armed}
            onClick={() =>
              onRequestControlAction({
                action: 'toggle-kill-switch',
                targetType: 'global',
                targetId: 'stop-switch',
                targetLabel: snapshot.health.stopPresent
                  ? 'Clear STOP kill-switch file'
                  : 'Activate STOP kill-switch',
              })
            }
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium border border-red-500/40 bg-red-500/10 text-red-950 dark:text-red-100 hover:bg-red-500/20 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              {t.controlActionKillSwitch} ({snapshot.health.stopPresent ? 'ON' : 'OFF'})
            </span>
          </button>

          <button
            type="button"
            disabled={!v2Armed}
            onClick={() =>
              onRequestControlAction({
                action: snapshot.health.queuePaused ? 'resume-queue' : 'pause-queue',
                targetType: 'queue',
                targetId: 'global-queue',
                targetLabel: snapshot.health.queuePaused
                  ? 'Resume Bridge Queue Dispatch'
                  : 'Pause Bridge Queue Dispatch',
              })
            }
            className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-medium border border-amber-500/40 bg-amber-500/10 text-amber-950 dark:text-amber-100 hover:bg-amber-500/20 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
          >
            {snapshot.health.queuePaused ? (
              <PlayCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <PauseCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>
              {snapshot.health.queuePaused ? t.controlActionResumeQueue : t.controlActionPauseQueue}
            </span>
          </button>

          {canUndoLastAction && onUndoLastAction && (
            <button
              type="button"
              onClick={onUndoLastAction}
              className="min-h-[44px] px-4 inline-flex items-center gap-2 rounded-xl text-xs leading-4 font-bold border border-indigo-500/45 bg-indigo-500/15 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>
                {t.controlUndoBtn}
                {lastUndoableLabel ? ` (${lastUndoableLabel})` : ''}
              </span>
            </button>
          )}
        </div>
      </GlassCard>

      {/* Row 2: Actionable Permissions & Queue Card Controls (7 cols) + MCP Server Inspector (5 cols) */}
      <GlassCard className="col-span-4 lg:col-span-7 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.navQueue} ({actionableCards.length})
          </h2>
          {!v2Armed && (
            <span className="text-xs leading-4 text-slate-500 dark:text-slate-400 flex items-center gap-1">
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t.readOnlyBadge}</span>
            </span>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {actionableCards.map((card) => {
            const hasPerm = Boolean(card.permissionPending);
            return (
              <div
                key={card.id}
                className="rounded-xl p-4 border border-[var(--surface-divider)] bg-indigo-500/5 flex flex-col gap-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs leading-4 text-slate-600 dark:text-slate-300">
                      <span className="font-mono font-bold text-slate-900 dark:text-white">
                        {card.id}
                      </span>
                      <span>·</span>
                      <span>{formatMissing(card.project)}</span>
                      <span>·</span>
                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/12 font-mono text-[11px] text-indigo-800 dark:text-indigo-200">
                        {getSourceToolLabel(card.sourceTool, locale)}
                      </span>
                      {card.hostId && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-500/10 font-mono text-[11px]">
                          {getHostDisplayName(snapshot, card.hostId)}
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm leading-5 font-bold text-slate-900 dark:text-white mt-1">
                      {card.title}
                    </h3>
                  </div>
                  <StatusCapsule
                    tone={
                      card.status === 'running'
                        ? 'running'
                        : card.status === 'parked'
                          ? 'parked'
                          : 'waiting'
                    }
                    label={card.status}
                    stale={snapshot.health.stale}
                  />
                </div>

                {card.permissionPending && (
                  <div className="rounded-lg p-3 border border-amber-500/40 bg-amber-500/10 text-xs leading-4 text-amber-950 dark:text-amber-100">
                    <strong className="font-mono">{card.permissionPending.tool}:</strong>{' '}
                    <span>
                      {locale === 'he'
                        ? card.permissionPending.summaryHe
                        : card.permissionPending.summaryEn}
                    </span>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  {(hasPerm || card.status === 'parked') && (
                    <>
                      <button
                        type="button"
                        disabled={!v2Armed}
                        onClick={() =>
                          onRequestControlAction({
                            action: 'approve-permission',
                            targetType: 'card',
                            targetId: card.id,
                            targetLabel: card.title,
                          })
                        }
                        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-emerald-600/15 border border-emerald-600/35 text-emerald-950 dark:text-emerald-100 hover:bg-emerald-600/25 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.controlActionApprovePerm}</span>
                      </button>

                      <button
                        type="button"
                        disabled={!v2Armed}
                        onClick={() =>
                          onRequestControlAction({
                            action: 'deny-permission',
                            targetType: 'card',
                            targetId: card.id,
                            targetLabel: card.title,
                          })
                        }
                        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-red-500/15 border border-red-500/35 text-red-950 dark:text-red-100 hover:bg-red-500/25 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                      >
                        <XCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.controlActionDenyPerm}</span>
                      </button>
                    </>
                  )}

                  {(card.status === 'running' || card.status === 'waiting') && (
                    <>
                      <button
                        type="button"
                        disabled={!v2Armed}
                        onClick={() =>
                          onRequestControlAction({
                            action: 'steer-card',
                            targetType: 'card',
                            targetId: card.id,
                            targetLabel: card.title,
                          })
                        }
                        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-indigo-500/15 border border-indigo-500/35 text-indigo-950 dark:text-indigo-100 hover:bg-indigo-500/25 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                      >
                        <Send className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.controlActionSteerCard}</span>
                      </button>

                      <button
                        type="button"
                        disabled={!v2Armed}
                        onClick={() =>
                          onRequestControlAction({
                            action: 'stop-card',
                            targetType: 'card',
                            targetId: card.id,
                            targetLabel: card.title,
                          })
                        }
                        className="min-h-[44px] px-3 inline-flex items-center gap-1.5 rounded-lg text-xs leading-4 font-medium bg-amber-500/15 border border-amber-500/35 text-amber-950 dark:text-amber-100 hover:bg-amber-500/25 disabled:opacity-45 disabled:cursor-not-allowed focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
                      >
                        <PauseCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{t.controlActionStopCard}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </GlassCard>

      {/* MCP Server Read-Only Inspector ("Ask the Deck") */}
      <GlassCard className="col-span-4 lg:col-span-5 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Bot className="h-5 w-5 text-indigo-600 dark:text-indigo-400 shrink-0" aria-hidden="true" />
            <span>{t.mcpInspectorTitle}</span>
          </h2>
          <p className="text-xs leading-5 text-slate-600 dark:text-slate-300">
            {t.mcpInspectorDesc}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {quickPrompts.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => runMcpQuery(item.query)}
              className="min-h-[36px] px-3 rounded-lg text-xs leading-4 font-medium bg-indigo-500/10 border border-[var(--glass-rim-subtle)] text-indigo-900 dark:text-indigo-200 hover:bg-indigo-500/20 focus-visible:outline-2 focus-visible:outline-indigo-600 transition"
            >
              {item.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleMcpSubmit} className="flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            value={mcpQuestion}
            onChange={(e) => setMcpQuestion(e.target.value)}
            placeholder={t.mcpQueryPlaceholder}
            aria-label={t.mcpQueryPlaceholder}
            className="min-h-[44px] flex-1 rounded-xl px-3 text-sm leading-5 bg-white/75 dark:bg-slate-900/60 border border-[var(--glass-rim-subtle)] text-slate-900 dark:text-white focus-visible:outline-2 focus-visible:outline-indigo-600"
          />
          <button
            type="submit"
            className="min-h-[44px] px-4 inline-flex items-center justify-center gap-1.5 rounded-xl text-xs leading-4 font-medium bg-indigo-600 text-white hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-indigo-600 transition shrink-0"
          >
            <Terminal className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{t.mcpAskBtn}</span>
          </button>
        </form>

        <label className="min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 border border-[var(--surface-divider)] cursor-pointer">
          <div className="flex flex-col">
            <span className="text-xs leading-4 font-medium text-slate-800 dark:text-slate-100">
              {t.mcpAiToggleLabel}
            </span>
            <span className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
              {t.mcpAiOffNote}
            </span>
          </div>
          <input
            type="checkbox"
            checked={mcpAiEnabled}
            onChange={(e) => {
              const nextVal = e.target.checked;
              setMcpAiEnabled(nextVal);
              setMcpResponse(
                evaluateMcpDeckQuery(snapshot, auditLog, mcpQuestion, {aiAnalyzeEnabled: nextVal})
              );
            }}
            className="h-5 w-5 accent-indigo-600 rounded"
          />
        </label>

        <div className="rounded-xl p-4 border border-[var(--surface-divider)] bg-slate-950/5 dark:bg-slate-950/45 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs leading-4">
            <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300">
              {mcpResponse.toolName}
            </span>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              aiUsed={String(mcpResponse.aiUsed)}
            </span>
          </div>
          <p className="text-xs leading-5 text-slate-900 dark:text-slate-100">
            {locale === 'he' ? mcpResponse.summaryHe : mcpResponse.summaryEn}
          </p>
          <pre
            dir="ltr"
            tabIndex={0}
            className="text-[11px] leading-4 font-mono text-slate-700 dark:text-slate-200 overflow-x-auto max-h-52 rounded-lg p-2.5 bg-white/60 dark:bg-slate-900/70 border border-[var(--surface-divider)]"
          >
            {JSON.stringify(mcpResponse.payload, null, 2)}
          </pre>
        </div>
      </GlassCard>

      {/* Row 3: Immutable v2 Control Audit Trail Table */}
      <GlassCard className="col-span-4 lg:col-span-12 p-5 sm:p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg leading-7 font-bold text-slate-900 dark:text-white">
            {t.controlAuditLogTitle}
          </h2>
          <span className="font-mono text-xs leading-4 tabular-nums text-slate-600 dark:text-slate-300">
            {auditLog.length}
          </span>
        </div>

        {auditLog.length === 0 ? (
          <p className="text-xs leading-5 text-slate-600 dark:text-slate-300 py-4">
            {t.controlAuditEmpty}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse text-xs leading-4">
              <thead>
                <tr className="border-b border-[var(--surface-divider)] text-slate-500 dark:text-slate-400">
                  <th className="py-2.5 pe-3 text-start font-medium">{t.controlAuditColTime}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{t.controlAuditColAction}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{t.controlAuditColTarget}</th>
                  <th className="py-2.5 px-3 text-start font-medium">{t.controlAuditColTransition}</th>
                  <th className="py-2.5 ps-3 text-start font-medium">{t.controlAuditColReason}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--surface-divider)]">
                {auditLog.map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2.5 pe-3 font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {entry.timestamp.slice(11, 19)}
                    </td>
                    <td className="py-2.5 px-3 font-mono font-bold text-indigo-700 dark:text-indigo-300 whitespace-nowrap">
                      {entry.action}
                    </td>
                    <td className="py-2.5 px-3 text-slate-900 dark:text-white">
                      <span className="font-medium">{entry.targetLabel}</span>{' '}
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        ({entry.targetId})
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-slate-700 dark:text-slate-200">
                      {entry.previousState} → {entry.nextState}
                    </td>
                    <td className="py-2.5 ps-3 text-slate-800 dark:text-slate-100">
                      {redactSensitiveText(entry.reason)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </GlassCard>
    </div>
  );
}
