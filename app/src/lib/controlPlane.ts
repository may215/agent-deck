import type {
  AgentDeckSnapshot,
  ControlActionType,
  ControlAuditEntry,
} from '../types/snapshot.ts';
import {reconcileSnapshotTotals} from './tokensAnalytics.ts';
import {redactSensitiveText} from './multiAdapterHosts.ts';

export interface ControlActionRequest {
  armed: boolean;
  confirmed: boolean;
  action: ControlActionType;
  targetType: ControlAuditEntry['targetType'];
  targetId: string;
  targetLabel: string;
  actor: string;
  reason: string;
  steerPrompt?: string;
}

export type ControlActionResult =
  | {
      ok: true;
      snapshot: AgentDeckSnapshot;
      auditEntry: ControlAuditEntry;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Enforces explicit v2 arming + user confirmation + non-empty reason
 * before mutating a snapshot clone and emitting an immutable audit entry.
 */
export function applyConfirmedControlAction(
  snapshot: AgentDeckSnapshot,
  request: ControlActionRequest,
  nowIso = new Date().toISOString()
): ControlActionResult {
  if (!request.armed) {
    return {ok: false, error: 'Read-only v1 guard active: arm v2 Control Plane first.'};
  }
  if (!request.confirmed) {
    return {ok: false, error: 'Confirmation required before executing any v2 control action.'};
  }
  const cleanReason = redactSensitiveText(request.reason.trim());
  if (!cleanReason) {
    return {ok: false, error: 'Audit reason is required for all v2 control actions.'};
  }

  const next: AgentDeckSnapshot = structuredClone(snapshot);
  const timeShort = nowIso.slice(11, 16);
  let previousState = '';
  let nextState = '';

  if (request.action === 'toggle-kill-switch') {
    previousState = next.health.stopPresent ? 'STOP_PRESENT' : 'DISPATCH_ACTIVE';
    next.health.stopPresent = !next.health.stopPresent;
    nextState = next.health.stopPresent ? 'STOP_PRESENT' : 'DISPATCH_ACTIVE';
  } else if (request.action === 'pause-queue') {
    previousState = next.health.queuePaused ? 'PAUSED' : 'ACTIVE';
    next.health.queuePaused = true;
    nextState = 'PAUSED';
  } else if (request.action === 'resume-queue') {
    previousState = next.health.queuePaused ? 'PAUSED' : 'ACTIVE';
    next.health.queuePaused = false;
    nextState = 'ACTIVE';
  } else {
    const card = next.cards.find((c) => c.id === request.targetId);
    if (!card) {
      return {ok: false, error: `Card "${request.targetId}" not found in current snapshot.`};
    }

    if (request.action === 'approve-permission') {
      previousState = `${card.status} (${card.permissionPending?.tool ?? 'decision'})`;
      card.permissionPending = null;
      if (card.status === 'parked') {
        card.status = 'waiting';
        card.currentStep = 'Approved — queued for pickup';
        card.decisionPrompt = null;
      }
      card.lastActivity = `${timeShort} · v2 Permission approved`;
      nextState = `${card.status} (approved)`;
    } else if (request.action === 'deny-permission') {
      previousState = `${card.status} (${card.permissionPending?.tool ?? 'decision'})`;
      card.permissionPending = null;
      card.status = 'parked';
      card.currentStep = `Denied by operator: ${cleanReason}`;
      card.lastActivity = `${timeShort} · v2 Permission denied`;
      nextState = 'parked (denied)';
    } else if (request.action === 'stop-card') {
      previousState = card.status;
      card.status = 'parked';
      card.currentStep = `Stopped by operator: ${cleanReason}`;
      card.lastActivity = `${timeShort} · v2 Stopped via control plane`;
      if (card.sessionId) {
        const ses = next.sessions.find((s) => s.id === card.sessionId);
        if (ses) {
          ses.status = 'idle';
          ses.lastActivity = timeShort;
        }
      }
      nextState = 'parked (stopped)';
    } else if (request.action === 'steer-card') {
      const cleanSteer = redactSensitiveText((request.steerPrompt ?? cleanReason).trim());
      previousState = card.currentStep ?? card.status;
      card.currentStep = `Steered: ${cleanSteer}`;
      card.lastActivity = `${timeShort} · v2 Steer note queued`;
      nextState = card.currentStep;
    }
  }

  next.health.capturedAt = nowIso;

  const reversible = isReversibleControlAction(request.action);

  const auditEntry: ControlAuditEntry = {
    id: `audit_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    action: request.action,
    targetType: request.targetType,
    targetId: request.targetId,
    targetLabel: request.targetLabel,
    actor: request.actor || 'local-operator',
    reason: cleanReason,
    mode: 'demo-confirmed',
    previousState,
    nextState,
    verifiedByConfirmation: true,
    reversible,
    undoneByAuditId: null,
  };

  return {
    ok: true,
    snapshot: reconcileSnapshotTotals(next),
    auditEntry,
  };
}

export const UNDO_WINDOW_MS = 15_000;

export function isReversibleControlAction(action: ControlActionType): boolean {
  return (
    action === 'pause-queue' ||
    action === 'resume-queue' ||
    action === 'toggle-kill-switch' ||
    action === 'steer-card' ||
    action === 'stop-card'
  );
}

export function undoControlAction(
  previousSnapshot: AgentDeckSnapshot,
  originalAudit: ControlAuditEntry,
  options: {
    actor: string;
    nowIso?: string;
    undoWindowMs?: number;
  }
): ControlActionResult {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const maxWindow = options.undoWindowMs ?? UNDO_WINDOW_MS;
  if (!isReversibleControlAction(originalAudit.action)) {
    return {ok: false, error: `Action "${originalAudit.action}" does not support automatic undo.`};
  }
  const origMs = Date.parse(originalAudit.timestamp);
  const nowMs = Date.parse(nowIso);
  if (Number.isFinite(origMs) && Number.isFinite(nowMs) && nowMs - origMs > maxWindow) {
    return {ok: false, error: 'Undo window expired. Apply a new confirmed v2 control action instead.'};
  }

  const restored = reconcileSnapshotTotals(structuredClone(previousSnapshot));
  restored.health.capturedAt = nowIso;

  const undoAuditEntry: ControlAuditEntry = {
    id: `audit_undo_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    action: 'undo-control',
    targetType: originalAudit.targetType,
    targetId: originalAudit.targetId,
    targetLabel: `Undo: ${originalAudit.targetLabel}`,
    actor: options.actor || 'local-operator',
    reason: `Reverted ${originalAudit.action} (${originalAudit.id}) within undo window`,
    mode: 'demo-confirmed',
    previousState: originalAudit.nextState,
    nextState: originalAudit.previousState,
    verifiedByConfirmation: true,
    reversible: false,
    undoneByAuditId: null,
  };

  return {
    ok: true,
    snapshot: restored,
    auditEntry: undoAuditEntry,
  };
}

export interface McpQueryResponse {
  toolName: string;
  aiUsed: boolean;
  summaryEn: string;
  summaryHe: string;
  payload: Record<string, unknown>;
}

/**
 * Deterministic read-only MCP inspection tool ("ask the deck about agents/usage").
 * AI analyze is strictly OFF by default and never fires automatically.
 */
export function evaluateMcpDeckQuery(
  snapshot: AgentDeckSnapshot,
  auditLog: readonly ControlAuditEntry[],
  question: string,
  options: {aiAnalyzeEnabled?: boolean} = {}
): McpQueryResponse {
  const q = question.toLowerCase();
  const aiUsed = false; // Deterministic read-only deck inspection does not invoke external LLMs
  const noteAiEn = options.aiAnalyzeEnabled
    ? 'AI synthesize flag armed (local heuristic active; no external API called in demo).'
    : 'AI analyze OFF (deterministic deck telemetry only).';
  const noteAiHe = options.aiAnalyzeEnabled
    ? 'מצב סינתזת AI פעיל (פועל מקומית ללא קריאת שרת חיצונית בדמו).'
    : 'ניתוח AI כבוי כברירת מחדל (טלמטריה דטרמיניסטית בלבד).';

  if (q.includes('host') || q.includes('tailscale') || q.includes('server')) {
    const hosts = snapshot.hosts ?? [];
    const staleHosts = hosts.filter((h) => h.stale || !h.reachable);
    return {
      toolName: 'deck.get_hosts',
      aiUsed,
      summaryEn: `${hosts.length} hosts tracked (${staleHosts.length} stale/unreachable). ${noteAiEn}`,
      summaryHe: `${hosts.length} מארחים מנוטרים (${staleHosts.length} לא עדכניים). ${noteAiHe}`,
      payload: {
        hosts: hosts.map((h) => ({
          id: h.id,
          name: h.name,
          transport: h.transport,
          stale: h.stale,
          reachable: h.reachable,
        })),
      },
    };
  }

  if (q.includes('cost') || q.includes('token') || q.includes('usage') || q.includes('quota')) {
    return {
      toolName: 'deck.get_usage_and_quotas',
      aiUsed,
      summaryEn: `Today: ${snapshot.totals.today.tokens.toLocaleString()} tokens ($${snapshot.totals.today.costUsd.toFixed(2)}), 5h quota ${snapshot.quotas?.fiveHour.usedPct ?? 0}%, weekly ${snapshot.quotas?.weekly.usedPct ?? 0}%. ${noteAiEn}`,
      summaryHe: `היום: ${snapshot.totals.today.tokens.toLocaleString()} טוקנים ($${snapshot.totals.today.costUsd.toFixed(2)}), מכסת 5 שעות ${snapshot.quotas?.fiveHour.usedPct ?? 0}%, שבועית ${snapshot.quotas?.weekly.usedPct ?? 0}%. ${noteAiHe}`,
      payload: {
        todayTokens: snapshot.totals.today.tokens,
        todayCostUsd: snapshot.totals.today.costUsd,
        fiveHourPct: snapshot.quotas?.fiveHour.usedPct ?? null,
        weeklyPct: snapshot.quotas?.weekly.usedPct ?? null,
      },
    };
  }

  if (q.includes('audit') || q.includes('control') || q.includes('v2')) {
    return {
      toolName: 'deck.get_control_audit',
      aiUsed,
      summaryEn: `${auditLog.length} confirmed v2 control audit entries recorded. STOP=${snapshot.health.stopPresent}, QueuePaused=${Boolean(snapshot.health.queuePaused)}. ${noteAiEn}`,
      summaryHe: `${auditLog.length} רשומות ביקורת v2 מאושרות. STOP=${snapshot.health.stopPresent}, תור מושהה=${Boolean(snapshot.health.queuePaused)}. ${noteAiHe}`,
      payload: {
        auditCount: auditLog.length,
        stopPresent: snapshot.health.stopPresent,
        queuePaused: Boolean(snapshot.health.queuePaused),
        recentAudit: auditLog.slice(0, 5),
      },
    };
  }

  // Default: agents, queue & active sessions overview
  const busySessions = snapshot.sessions.filter((s) => s.status === 'busy');
  return {
    toolName: 'deck.get_agents_and_queue',
    aiUsed,
    summaryEn: `Queue: ${snapshot.queueCounts.running} running, ${snapshot.queueCounts.waiting} waiting, ${snapshot.queueCounts.parked} parked, ${snapshot.queueCounts.doneToday}/${snapshot.queueCounts.totalToday} done. Busy sessions: ${busySessions.length}/${snapshot.sessions.length}. ${noteAiEn}`,
    summaryHe: `תור: ${snapshot.queueCounts.running} בביצוע, ${snapshot.queueCounts.waiting} ממתינים, ${snapshot.queueCounts.parked} חונים, ${snapshot.queueCounts.doneToday}/${snapshot.queueCounts.totalToday} הושלמו. סשנים פעילים: ${busySessions.length}/${snapshot.sessions.length}. ${noteAiHe}`,
    payload: {
      queueCounts: snapshot.queueCounts,
      busySessionIds: busySessions.map((s) => s.id),
      activeAdapters: snapshot.collectorDiagnostics?.adaptersActive ?? ['opencode'],
      loopAlerts: snapshot.loopAlerts?.length ?? 0,
    },
  };
}
