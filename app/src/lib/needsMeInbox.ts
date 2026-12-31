import type {Locale} from '../i18n/translations.ts';
import type {
  AgentDeckSnapshot,
  CardFailure,
  FailureClassification,
  InboxCategory,
  InboxSeverity,
  LaneId,
  NeedsMeItem,
} from '../types/snapshot.ts';
import {buildReportsAudit} from './reportsAudit.ts';
import {
  failureAgeMinutes,
  getFailureTriageState,
  isCurrentFailure,
  isFailureAutoHandled,
  isFailureParked,
  shortFailureText,
} from './failures.ts';
import type {AlertsThresholdsSettings} from '../config/settingsStore.ts';

export const INBOX_LOCAL_STATE_KEY = 'agent_deck_inbox_state_v1';

export interface InboxLocalState {
  seenIds: string[];
  snoozedUntilMs: Record<string, number>;
}

export interface InboxPreviewConditions {
  previewStopFile?: boolean;
  previewQueueEmpty?: boolean;
}

export interface EnrichedInboxItem extends NeedsMeItem {
  isSeen: boolean;
  isSnoozed: boolean;
  snoozedUntilMs: number | null;
}

export function createEmptyInboxLocalState(): InboxLocalState {
  return {seenIds: [], snoozedUntilMs: {}};
}

export function loadInboxLocalState(): InboxLocalState {
  if (typeof window === 'undefined') return createEmptyInboxLocalState();
  try {
    const raw = window.localStorage.getItem(INBOX_LOCAL_STATE_KEY);
    if (!raw) return createEmptyInboxLocalState();
    const parsed = JSON.parse(raw) as Partial<InboxLocalState>;
    const seenIds = Array.isArray(parsed.seenIds)
      ? parsed.seenIds.filter((x): x is string => typeof x === 'string')
      : [];
    const snoozedUntilMs: Record<string, number> = {};
    if (parsed.snoozedUntilMs && typeof parsed.snoozedUntilMs === 'object') {
      for (const [k, v] of Object.entries(parsed.snoozedUntilMs)) {
        if (typeof v === 'number' && Number.isFinite(v)) {
          snoozedUntilMs[k] = v;
        }
      }
    }
    return {seenIds, snoozedUntilMs};
  } catch {
    return createEmptyInboxLocalState();
  }
}

export function saveInboxLocalState(state: InboxLocalState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INBOX_LOCAL_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors in sandboxed iframes
  }
}

export function markInboxItemSeen(
  state: InboxLocalState,
  itemId: string,
  seen: boolean
): InboxLocalState {
  const nextSeen = new Set(state.seenIds);
  if (seen) nextSeen.add(itemId);
  else nextSeen.delete(itemId);
  return {
    ...state,
    seenIds: Array.from(nextSeen),
  };
}

export function snoozeInboxItem(
  state: InboxLocalState,
  itemId: string,
  durationMinutes: number | null,
  nowMs = Date.now()
): InboxLocalState {
  const nextSnoozed = {...state.snoozedUntilMs};
  if (durationMinutes === null || durationMinutes <= 0) {
    delete nextSnoozed[itemId];
  } else {
    nextSnoozed[itemId] = nowMs + durationMinutes * 60_000;
  }
  return {
    ...state,
    snoozedUntilMs: nextSnoozed,
  };
}

export function getQuotaThresholdLevel(usedPct: number): 95 | 85 | 70 | null {
  if (usedPct >= 95) return 95;
  if (usedPct >= 85) return 85;
  if (usedPct >= 70) return 70;
  return null;
}

// Localized lane word for main/side (matches existing inbox copy); custom lanes keep their raw name.
export function getInboxLaneLabel(lane: LaneId | null | undefined, locale: Locale): string {
  if (!lane) return '';
  if (lane === 'main') return locale === 'he' ? 'ראשי' : 'main';
  if (lane === 'side') return locale === 'he' ? 'צד' : 'side';
  return lane;
}

function classificationLabels(classification: FailureClassification): {he: string; en: string} {
  if (classification === 'budget') return {he: 'נעצר תקציב', en: 'Budget stopped'};
  if (classification === 'decision') return {he: 'דורש החלטה', en: 'Decision needed'};
  if (classification === 'transient') return {he: 'תקלה זמנית', en: 'Transient failure'};
  return {he: 'שגיאה', en: 'Error'};
}

function failureKindLabels(failure: CardFailure): {he: string; en: string} {
  const classification =
    failure.classification ??
    failure.evidence?.classification ??
    (failure.kind === 'budget' ||
    failure.kind === 'error' ||
    failure.kind === 'decision' ||
    failure.kind === 'transient'
      ? failure.kind
      : null);
  if (classification) return classificationLabels(classification);
  return {he: 'נכשל', en: 'Failed'};
}

const SEVERITY_RANK: Record<InboxSeverity, number> = {
  critical: 3,
  warning: 2,
  info: 1,
};

export function collectInboxItems(
  snapshot: AgentDeckSnapshot,
  thresholds: Pick<AlertsThresholdsSettings, 'silentCardMinutes' | 'queueEmptyAlert'>,
  localState: InboxLocalState,
  nowMs = Date.now(),
  preview: InboxPreviewConditions = {}
): EnrichedInboxItem[] {
  const items: NeedsMeItem[] = [];
  const seenKeySet = new Set<string>();

  const pushUnique = (item: NeedsMeItem) => {
    if (seenKeySet.has(item.id)) return;
    seenKeySet.add(item.id);
    items.push(item);
  };

  // 1. Seeded snapshot items (permission, question, error, etc.)
  for (const item of snapshot.needsMeInbox ?? []) {
    pushUnique(item);
  }

  // 2. STOP file condition (global or per-lane)
  const laneStopSummaries = (snapshot.lanes ?? []).filter((lane) => lane.stop);
  for (const lane of laneStopSummaries) {
    const laneHe = getInboxLaneLabel(lane.lane, 'he');
    const laneEn = getInboxLaneLabel(lane.lane, 'en');
    pushUnique({
      id: `inbox-stop-lane-${lane.lane}`,
      category: 'stop-file',
      severity: 'critical',
      titleEn: `STOP file active for ${laneEn} lane`,
      titleHe: `דגל STOP פעיל במסלול ${laneHe}`,
      detailEn: `Lane ${laneEn} is paused; waiting cards are not picked up until the STOP flag is removed.`,
      detailHe: `המסלול ${laneHe} עצור; כרטיסים ממתינים לא נמשכים עד להסרת דגל STOP.`,
      ageMinutes: 1,
      project: null,
      agent: null,
      cardId: null,
      sessionId: null,
      sourceKind: 'derived-health',
      lane: lane.lane,
      reason: 'STOP',
    });
  }
  if (((snapshot.health.stopPresent && laneStopSummaries.length === 0) || preview.previewStopFile)) {
    pushUnique({
      id: 'inbox-stop-active',
      category: 'stop-file',
      severity: 'critical',
      titleEn: 'STOP file detected — dispatch halted',
      titleHe: 'דגל STOP פעיל — שיגור משימות נעצר',
      detailEn:
        preview.previewStopFile && !snapshot.health.stopPresent
          ? 'Demo preview: when STOP exists in OpenCode workspace, new queue pickups pause until removed manually.'
          : 'STOP marker present on OpenCode host; running workers wind down safely without starting waiting cards.',
      detailHe:
        preview.previewStopFile && !snapshot.health.stopPresent
          ? 'תצוגת דמו: כשקובץ STOP קיים בסביבת OpenCode, משיכות תור חדשות מושעות עד להסרה ידנית.'
          : 'זוהה קובץ STOP במארח OpenCode; סוכנים פעילים נעצרים בבטחה ללא משיכת כרטיסים ממתינים.',
      ageMinutes: 1,
      project: null,
      agent: null,
      cardId: null,
      sessionId: null,
      sourceKind: 'derived-health',
    });
  }

  // 3. Queue-empty alert condition
  const isQueueEmpty =
    snapshot.queueCounts.waiting === 0 && snapshot.queueCounts.running === 0;
  if ((thresholds.queueEmptyAlert && isQueueEmpty) || preview.previewQueueEmpty) {
    pushUnique({
      id: 'inbox-queue-empty',
      category: 'queue-empty',
      severity: 'info',
      titleEn: 'Queue is empty — no waiting or running cards',
      titleHe: 'התור ריק — אין משימות ממתינות או בביצוע',
      detailEn:
        preview.previewQueueEmpty && !isQueueEmpty
          ? 'Demo preview: fires when waiting + running reach 0 while Queue-empty alert is enabled in Settings.'
          : 'Waiting and Running trays reached zero. Add cards to OpenCode backlog to resume.',
      detailHe:
        preview.previewQueueEmpty && !isQueueEmpty
          ? 'תצוגת דמו: מופעל כאשר סכום ממתינות + בביצוע מגיע ל-0 והתראת תור ריק מופעלת בהגדרות.'
          : 'עמודות ממתינות ובביצוע הגיעו לאפס. ניתן להוסיף משימות לתור המקומי להמשך.',
      ageMinutes: 2,
      project: null,
      agent: null,
      cardId: null,
      sessionId: null,
      sourceKind: 'derived-health',
    });
  }

  // 4. Stuck / silent cards & loop alerts
  for (const card of snapshot.cards) {
    if (
      card.status === 'running' &&
      card.elapsedMinutes !== null &&
      card.elapsedMinutes >= thresholds.silentCardMinutes
    ) {
      pushUnique({
        id: `inbox-stuck-${card.id}`,
        category: 'stuck',
        severity: 'warning',
        titleEn: `Long-running card (${card.elapsedMinutes}m >= ${thresholds.silentCardMinutes}m threshold): ${card.title}`,
        titleHe: `כרטיס איטי / תקוע (${card.elapsedMinutes} דק׳ ≥ סף ${thresholds.silentCardMinutes}): ${card.title}`,
        detailEn: card.currentStep ?? 'Card exceeded silent/duration threshold without terminal status.',
        detailHe: card.currentStep ?? 'הכרטיס חרג מסף הזמן השקט ללא סיום.',
        ageMinutes: card.elapsedMinutes,
        project: card.project,
        agent: card.agent,
        cardId: card.id,
        sessionId: card.sessionId,
        sourceKind: 'derived-health',
        lane: card.lane ?? null,
      });
    }
  }

  for (const loop of snapshot.loopAlerts ?? []) {
    pushUnique({
      id: `inbox-loop-${loop.id}`,
      category: 'stuck',
      severity: loop.severity,
      titleEn: `Potential tool loop (${loop.toolName} ×${loop.repeatCount} in ${loop.windowMinutes}m)`,
      titleHe: `חשד ללולאת כלי (${loop.toolName} ×${loop.repeatCount} ב-${loop.windowMinutes} דק׳)`,
      detailEn: loop.summaryEn,
      detailHe: loop.summaryHe,
      ageMinutes: loop.windowMinutes,
      project: loop.project,
      agent: loop.agent,
      cardId: loop.cardId,
      sessionId: loop.sessionId,
      sourceKind: 'derived-loop',
    });
  }

  // 5. Claimed-done mismatch / unverified cards from Reports audit
  const audit = buildReportsAudit(snapshot);
  for (const rec of audit.records) {
    // Default/unknown verification is not a mismatch; only explicit
    // contradicting or claimed-without-evidence outcomes need attention.
    if (rec.isMismatch) {
      pushUnique({
        id: `inbox-mismatch-${rec.card.id}`,
        category: 'mismatch',
        severity: rec.isMismatch ? 'critical' : 'warning',
        titleEn:
          rec.mismatchReason === 'contradicting-evidence'
            ? `Verification contradiction: ${rec.card.title}`
            : `Done without test evidence: ${rec.card.title}`,
        titleHe:
          rec.mismatchReason === 'contradicting-evidence'
            ? `סתירת ראיות באימות: ${rec.card.title}`
            : `דווח כהושלם ללא ראיות בדיקה: ${rec.card.title}`,
        detailEn:
          rec.card.verification?.evidence ??
          (rec.card.reportText
            ? shortFailureText(rec.card.reportText, 220) ?? 'Missing verification log.'
            : 'Missing verification log.'),
        detailHe:
          rec.card.verification?.evidence ??
          (rec.card.reportText
            ? shortFailureText(rec.card.reportText, 220) ?? 'חסר תיעוד הרצת בדיקות.'
            : 'חסר תיעוד הרצת בדיקות.'),
        ageMinutes: rec.ageMinutes ?? 15,
        project: rec.card.project,
        agent: rec.card.agent,
        cardId: rec.card.id,
        sessionId: rec.card.sessionId,
        sourceKind: 'derived-mismatch',
        lane: rec.card.lane ?? null,
      });
    }
  }

  // 5b. Failure reports / outbox failures (failed, budget-stopped, error)
  // Only current failures (same day as snapshot); old report history is not needs-me.
  // Retrying / requeued / split failures are handled automatically and stay out
  // of the inbox; parked failures join with classification + evidence.
  for (const failure of snapshot.failures ?? []) {
    const parked = isFailureParked(failure);
    // Explicitly parked failures are open owner decisions regardless of their
    // original report date; archived failures never enter the inbox.
    if (getFailureTriageState(failure) === 'archived') continue;
    if (!parked && !isCurrentFailure(failure, snapshot.health.capturedAt)) continue;
    if (isFailureAutoHandled(failure)) continue;
    const labels = failureKindLabels(failure);
    const failureLaneHe = getInboxLaneLabel(failure.lane, 'he');
    const failureLaneEn = getInboxLaneLabel(failure.lane, 'en');
    const laneHe = failureLaneHe ? `מסלול ${failureLaneHe}` : '';
    const laneEn = failureLaneEn ? `${failureLaneEn} lane` : '';
    const sourceHe = failure.source === 'outbox' ? 'outbox' : 'דוח';
    const sourceEn = failure.source === 'outbox' ? 'outbox' : 'report';
    const classification =
      failure.classification ?? failure.evidence?.classification ?? null;
    const attempts = failure.evidence?.attempts ?? failure.attempt ?? null;
    const maxAttempts = failure.evidence?.maxAttempts ?? failure.maxAttempts ?? null;
    const evidenceText = parked
      ? shortFailureText(failure.evidence?.lastError ?? failure.evidence?.reason ?? failure.reason, 120)
      : null;
    const attemptsEn = attempts != null
      ? (maxAttempts != null ? `${attempts}/${maxAttempts}` : String(attempts))
      : null;
    const detailEnParts = [`Reason: ${failure.reason} · source: ${sourceEn}`];
    const detailHeParts = [`סיבה: ${failure.reason} · מקור: ${sourceHe}`];
    if (parked) {
      if (classification) {
        detailEnParts.push(`Classification: ${classificationLabels(classification).en}`);
        detailHeParts.push(`סיווג: ${classificationLabels(classification).he}`);
      }
      if (attemptsEn) {
        detailEnParts.push(`Attempts: ${attemptsEn}`);
        detailHeParts.push(`ניסיונות: ${attemptsEn}`);
      }
      if (evidenceText) {
        detailEnParts.push(`Evidence: ${evidenceText}`);
        detailHeParts.push(`ראיות: ${evidenceText}`);
      }
      if (failure.evidence?.timeoutReason) {
        const toHe =
          failure.evidence.timeoutReason === 'stall'
            ? 'אין התקדמות'
            : failure.evidence.timeoutReason === 'total-budget'
              ? 'חריגת תקציב זמן'
              : failure.evidence.timeoutReason;
        detailEnParts.push(`Timeout reason: ${failure.evidence.timeoutReason}`);
        detailHeParts.push(`סיבת timeout: ${toHe}`);
      }
      if (failure.evidence?.changedSincePrevious) {
        detailEnParts.push(`Changed since previous: ${failure.evidence.changedSincePrevious}`);
        detailHeParts.push(`מה השתנה מהניסיון הקודם: ${failure.evidence.changedSincePrevious}`);
      }
    }
    const triageFields: Partial<NeedsMeItem> =
      parked || failure.classification || failure.resolution
        ? {
            classification,
            triageState: getFailureTriageState(failure),
            attempts,
            maxAttempts,
            evidence: evidenceText,
          }
        : {};
    pushUnique({
      id: `inbox-failure-${failure.id}`,
      category: 'failure',
      severity: failure.kind === 'budget' ? 'warning' : 'critical',
      titleEn: `${labels.en}: ${failure.title}${laneEn ? ` (${laneEn})` : ''}`,
      titleHe: `${labels.he}: ${failure.title}${laneHe ? ` (${laneHe})` : ''}`,
      detailEn: detailEnParts.join(' · '),
      detailHe: detailHeParts.join(' · '),
      ageMinutes: failureAgeMinutes(failure.occurredAt, snapshot.health.capturedAt),
      project: failure.project ?? null,
      agent: null,
      cardId: failure.cardId,
      sessionId: null,
      sourceKind: 'derived-failure',
      lane: failure.lane,
      reason: failure.reason,
      ...triageFields,
    });
  }

  // 6. Quota threshold alerts (70% / 85% / 95%)
  if (snapshot.quotas) {
    const windows = [snapshot.quotas.fiveHour, snapshot.quotas.weekly];
    for (const win of windows) {
      const level = getQuotaThresholdLevel(win.usedPct);
      if (level !== null) {
        const isFiveHour = win.id === 'five-hour';
        pushUnique({
          id: `inbox-quota-${win.id}`,
          category: 'quota',
          severity: level >= 95 ? 'critical' : level >= 85 ? 'warning' : 'info',
          titleEn: `${isFiveHour ? '5-hour' : 'Weekly'} token quota reached ${win.usedPct}% (>= ${level}% threshold)`,
          titleHe: `מכסת טוקנים (${isFiveHour ? 'חלון 5 שעות' : 'שבועית'}) הגיעה ל-${win.usedPct}% (≥ סף ${level}%)`,
          detailEn: `${win.resetLabelEn} · Burn rate ~${Math.round(win.burnRateTokensPerHour / 1000)}k tok/hr`,
          detailHe: `${win.resetLabelHe} · קצב צריכה ~${Math.round(win.burnRateTokensPerHour / 1000)}k טוקנים/שעה`,
          ageMinutes: isFiveHour ? 4 : 22,
          project: null,
          agent: null,
          cardId: null,
          sessionId: null,
          sourceKind: 'derived-quota',
        });
      }
    }
  }

  const seenSet = new Set(localState.seenIds);
  const enriched: EnrichedInboxItem[] = items.map((item) => {
    const snoozeUntil = localState.snoozedUntilMs[item.id] ?? null;
    const isSnoozed = snoozeUntil !== null && snoozeUntil > nowMs;
    return {
      ...item,
      isSeen: seenSet.has(item.id),
      isSnoozed,
      snoozedUntilMs: isSnoozed ? snoozeUntil : null,
    };
  });

  // Active (unseen + unsnoozed) items first, then severity high->low, then newest/oldest predictable order
  return enriched.sort((a, b) => {
    const aActive = !a.isSeen && !a.isSnoozed ? 1 : 0;
    const bActive = !b.isSeen && !b.isSnoozed ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    return a.ageMinutes - b.ageMinutes;
  });
}

export function countOpenInboxItems(items: readonly EnrichedInboxItem[]): number {
  return items.filter((item) => !item.isSeen && !item.isSnoozed).length;
}

export function getInboxItemCopy(
  item: NeedsMeItem,
  locale: Locale
): {title: string; detail: string} {
  return {
    title: locale === 'he' ? item.titleHe : item.titleEn,
    detail: locale === 'he' ? item.detailHe : item.detailEn,
  };
}

export const ALL_INBOX_CATEGORIES: readonly InboxCategory[] = [
  'permission',
  'question',
  'error',
  'stuck',
  'queue-empty',
  'stop-file',
  'mismatch',
  'quota',
  'failure',
];
