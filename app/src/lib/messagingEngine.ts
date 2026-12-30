import type {
  DeckSettings,
  MessagingChannelId,
  MessagingEventKey,
} from '../config/settingsStore.ts';
import {redactSensitiveText} from './multiAdapterHosts.ts';

export interface MessagingEventInput {
  id: string;
  eventKey: MessagingEventKey;
  dedupeKey: string;
  title: string;
  body: string;
  timestampMs: number;
}

export interface MessagingDispatchRecord {
  channelId: MessagingChannelId;
  dedupeKey: string;
  sentAtMs: number;
}

export interface ChannelDispatchDecision {
  channelId: MessagingChannelId;
  status: 'send-instant' | 'queue-digest' | 'suppressed';
  reason:
    | 'routed'
    | 'channel-disabled'
    | 'event-unsubscribed'
    | 'quiet-hours'
    | 'shabbat-pause'
    | 'deduped'
    | 'cooldown';
  sanitizedPayload: {
    channel: MessagingChannelId;
    target: string;
    eventKey: MessagingEventKey;
    title: string;
    body: string;
  } | null;
}

function parseMinutesOfDay(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return ((h % 24) + 24) % 24 * 60 + Math.max(0, Math.min(59, m));
}

/**
 * Evaluates whether timeHHMM falls inside [startHHMM, endHHMM), supporting overnight wraps (e.g. 22:00 -> 07:00).
 */
export function isWithinQuietHours(
  timeHHMM: string,
  startHHMM: string,
  endHHMM: string
): boolean {
  const current = parseMinutesOfDay(timeHHMM);
  const start = parseMinutesOfDay(startHHMM);
  const end = parseMinutesOfDay(endHHMM);
  if (start === end) return false;
  if (start < end) {
    return current >= start && current < end;
  }
  // Overnight wrap (e.g. 22:00 to 07:00)
  return current >= start || current < end;
}

export function evaluateMessagingDispatch(
  event: MessagingEventInput,
  settings: DeckSettings,
  recentDispatches: readonly MessagingDispatchRecord[],
  context: {
    localTimeHHMM: string;
    isShabbatOrHoliday?: boolean;
  }
): ChannelDispatchDecision[] {
  const channelIds = Object.keys(settings.messaging.channels) as MessagingChannelId[];

  return channelIds.map((channelId) => {
    const channel = settings.messaging.channels[channelId];
    if (!channel.enabled) {
      return {channelId, status: 'suppressed', reason: 'channel-disabled', sanitizedPayload: null};
    }

    if (!channel.events[event.eventKey]) {
      return {channelId, status: 'suppressed', reason: 'event-unsubscribed', sanitizedPayload: null};
    }

    if (settings.alerts.shabbatHolidayPause && context.isShabbatOrHoliday) {
      return {channelId, status: 'suppressed', reason: 'shabbat-pause', sanitizedPayload: null};
    }

    if (
      settings.alerts.quietHoursEnabled &&
      isWithinQuietHours(
        context.localTimeHHMM,
        settings.alerts.quietHoursStart,
        settings.alerts.quietHoursEnd
      )
    ) {
      return {channelId, status: 'suppressed', reason: 'quiet-hours', sanitizedPayload: null};
    }

    // Dedupe same dedupeKey within channel.dedupeMinutes
    const dedupeWindowMs = Math.max(0, channel.dedupeMinutes) * 60_000;
    const recentSameKey = recentDispatches.find(
      (rec) =>
        rec.channelId === channelId &&
        rec.dedupeKey === event.dedupeKey &&
        event.timestampMs - rec.sentAtMs < dedupeWindowMs
    );
    if (recentSameKey) {
      return {channelId, status: 'suppressed', reason: 'deduped', sanitizedPayload: null};
    }

    // Cooldown across any message on same channel
    const cooldownWindowMs = Math.max(0, channel.cooldownMinutes) * 60_000;
    const recentSameChannel = recentDispatches.find(
      (rec) =>
        rec.channelId === channelId && event.timestampMs - rec.sentAtMs < cooldownWindowMs
    );
    if (recentSameChannel) {
      return {channelId, status: 'suppressed', reason: 'cooldown', sanitizedPayload: null};
    }

    // Guarantee zero secret leakage in payload or target label
    const sanitizedPayload = {
      channel: channelId,
      target: redactSensitiveText(channel.targetLabel),
      eventKey: event.eventKey,
      title: redactSensitiveText(event.title),
      body: redactSensitiveText(event.body),
    };

    return {
      channelId,
      status: channel.deliveryMode === 'digest' ? 'queue-digest' : 'send-instant',
      reason: 'routed',
      sanitizedPayload,
    };
  });
}
