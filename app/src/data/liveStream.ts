import type {AgentDeckSnapshot, ProgressEvent} from '../types/snapshot.ts';
import {
  MAX_PROGRESS_EVENTS,
  applyCollectorSnapshot,
  isCollectorSnapshot,
  mapProgressEvent,
} from '../lib/collectorAdapter.ts';
import {reconcileSnapshotTotals} from '../lib/tokensAnalytics.ts';
import {MOCK_SNAPSHOT} from './mockSnapshot.ts';

// Pure, environment-safe helpers for the live collector SSE stream (Card 19).
// No DOM/EventSource access lives here so the module is safe in SSR/tests.

export const STREAM_REFRESH_GRACE_MS = 1500;
export const POLL_FALLBACK_MS = 5000;

export type SseMessage =
  | {kind: 'event'; event: string; data: string; id: string | null}
  | {kind: 'comment'; comment: string};

export interface SseParser {
  /** Feeds a text chunk and returns all complete SSE messages parsed so far. */
  push(chunk: string): SseMessage[];
  /** Flushes any pending trailing line/event at end of stream. */
  flush(): SseMessage[];
  reset(): void;
}

// Incremental SSE parser: understands `event:`, `data:` (multi-line), `id:`,
// comment lines (`: heartbeat ...`) and `\r\n` / `\n` / `\r` line endings.
// Comments are surfaced as comment messages (never as fake events).
export function createSseParser(): SseParser {
  let buffer = '';
  let eventName = '';
  let dataLines: string[] = [];
  let eventId: string | null = null;
  let sawField = false;

  const flushEvent = (out: SseMessage[]) => {
    if (dataLines.length > 0) {
      out.push({
        kind: 'event',
        event: eventName || 'message',
        data: dataLines.join('\n'),
        id: eventId,
      });
    }
    eventName = '';
    dataLines = [];
    eventId = null;
    sawField = false;
  };

  const processLine = (line: string, out: SseMessage[]) => {
    if (line === '') {
      flushEvent(out);
      return;
    }
    if (line.startsWith(':')) {
      out.push({kind: 'comment', comment: line.slice(1).trim()});
      return;
    }
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') {
      eventName = value;
      sawField = true;
    } else if (field === 'data') {
      dataLines.push(value);
      sawField = true;
    } else if (field === 'id') {
      eventId = value;
      sawField = true;
    }
    // Unknown fields are ignored per SSE spec.
  };

  return {
    push(chunk: string): SseMessage[] {
      if (!chunk) return [];
      buffer += chunk;
      const out: SseMessage[] = [];
      for (;;) {
        const match = /[\r\n]/.exec(buffer);
        if (!match) break;
        const idx = match.index;
        let consume = 1;
        if (buffer[idx] === '\r') {
          if (idx === buffer.length - 1) break; // may be followed by \n in next chunk
          if (buffer[idx + 1] === '\n') consume = 2;
        }
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + consume);
        processLine(line, out);
      }
      return out;
    },
    flush(): SseMessage[] {
      const out: SseMessage[] = [];
      if (buffer.length > 0) {
        const line = buffer.replace(/[\r\n]+$/, '');
        buffer = '';
        processLine(line, out);
      }
      if (sawField || dataLines.length > 0) flushEvent(out);
      return out;
    },
    reset() {
      buffer = '';
      eventName = '';
      dataLines = [];
      eventId = null;
      sawField = false;
    },
  };
}

export function parseSse(text: string): SseMessage[] {
  const parser = createSseParser();
  return [...parser.push(text), ...parser.flush()];
}

function parseJsonSafe(data: string): unknown {
  try {
    return JSON.parse(data) as unknown;
  } catch {
    return null;
  }
}

// `event: progress` carries `data: {"event": {...}}`; accepts either wrapper or
// a bare event object. Unknown types / malformed JSON map to null and are ignored.
export function parseProgressMessage(message: SseMessage): ProgressEvent | null {
  if (message.kind !== 'event' || message.event !== 'progress') return null;
  const parsed = parseJsonSafe(message.data);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const wrapped = parsed as Record<string, unknown>;
  const raw = 'event' in wrapped && wrapped.event && typeof wrapped.event === 'object'
    ? wrapped.event
    : parsed;
  return mapProgressEvent(raw);
}

// Heartbeat detection: comment frames (`: heartbeat <at>`) and `event: heartbeat`.
// Heartbeats only ever update liveness metadata, never the progress event log.
export function parseHeartbeatMessage(message: SseMessage): string | null {
  if (message.kind === 'comment') {
    const match = /^heartbeat\b\s*(.*)$/i.exec(message.comment.trim());
    if (!match) return null;
    const at = match[1].trim();
    return at ? at : 'heartbeat';
  }
  if (message.kind === 'event' && message.event === 'heartbeat') {
    const data = message.data.trim();
    if (!data) return 'heartbeat';
    const parsed = parseJsonSafe(data);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const at = (parsed as Record<string, unknown>).at;
      if (typeof at === 'string' && at.trim()) return at;
    }
    return data;
  }
  return null;
}

export function isHelloMessage(message: SseMessage): boolean {
  return message.kind === 'event' && message.event === 'hello';
}

// Parses a collector snapshot payload (SSE `event: snapshot` data or /api/snapshot
// JSON) and returns a fully mapped + reconciled UI snapshot, or null when malformed.
export function applyStreamSnapshotPayload(
  payload: unknown,
  baseSnapshot?: AgentDeckSnapshot
): AgentDeckSnapshot | null {
  const remote = typeof payload === 'string' ? parseJsonSafe(payload) : payload;
  if (!remote || typeof remote !== 'object' || Array.isArray(remote)) return null;
  if (!isCollectorSnapshot(remote)) return null;
  const base = baseSnapshot ? structuredClone(baseSnapshot) : structuredClone(MOCK_SNAPSHOT);
  return reconcileSnapshotTotals(applyCollectorSnapshot(base, remote));
}

// Appends incoming events to existing ones, deduping by event id while preserving
// order (first occurrence wins) and keeping only the newest `maxEvents`.
export function mergeProgressEvents(
  existing: readonly ProgressEvent[],
  incoming: readonly ProgressEvent[],
  maxEvents: number = MAX_PROGRESS_EVENTS
): ProgressEvent[] {
  const seen = new Set<string>();
  const merged: ProgressEvent[] = [];
  for (const event of [...existing, ...incoming]) {
    if (!event || typeof event.id !== 'string' || !event.id || seen.has(event.id)) continue;
    seen.add(event.id);
    merged.push(event);
  }
  const cap = Number.isFinite(maxEvents) && maxEvents > 0 ? Math.floor(maxEvents) : MAX_PROGRESS_EVENTS;
  return merged.length > cap ? merged.slice(-cap) : merged;
}

export function latestProgressSeq(events: readonly ProgressEvent[]): number {
  let max = 0;
  for (const event of events) {
    if (event && Number.isSafeInteger(event.seq) && event.seq > max) max = event.seq;
  }
  return max;
}

// Builds `/api/stream` (optionally `?since=<lastSeq>`) for initial connect and resync.
export function buildStreamUrl(
  baseUrl: string = '/api/stream',
  lastSeq?: number | null
): string {
  const trimmed = baseUrl.replace(/\/+$/, '');
  const seq = Number(lastSeq);
  if (Number.isFinite(seq) && seq > 0) {
    const sep = trimmed.includes('?') ? '&' : '?';
    return `${trimmed}${sep}since=${Math.floor(seq)}`;
  }
  return trimmed;
}

export type LiveStreamPhase =
  | 'idle'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'closed'
  | 'unsupported';

export interface LiveStreamState {
  phase: LiveStreamPhase;
  events: ProgressEvent[];
  lastSeq: number;
  lastHeartbeatAt: string | null;
  // True after a new progress event until the matching snapshot (or an
  // immediate refresh) arrives, so App knows when to refetch.
  snapshotRefreshDue: boolean;
}

export function createInitialLiveStreamState(): LiveStreamState {
  return {
    phase: 'idle',
    events: [],
    lastSeq: 0,
    lastHeartbeatAt: null,
    snapshotRefreshDue: false,
  };
}

export type LiveStreamAction =
  | {type: 'connect'}
  | {type: 'open'}
  | {type: 'error'}
  | {type: 'close'}
  | {type: 'heartbeat'; at?: string | null}
  | {type: 'progress'; payload: unknown}
  | {type: 'snapshot'; events?: readonly ProgressEvent[]}
  | {type: 'refresh-requested'}
  | {type: 'seed'; events: readonly ProgressEvent[]};

// Pure reducer for the live stream: open (initial or native reconnect) flags a
// snapshot resync, progress events append deduped by id, snapshot clears the
// resync flag and merges its own event log, heartbeats never create events.
export function reduceLiveStream(state: LiveStreamState, action: LiveStreamAction): LiveStreamState {
  switch (action.type) {
    case 'connect':
      return {...state, phase: 'connecting'};
    case 'open':
      return {...state, phase: 'live', snapshotRefreshDue: true};
    case 'error':
      return {...state, phase: 'reconnecting'};
    case 'close':
      return {...state, phase: 'closed'};
    case 'heartbeat': {
      if (!action.at) return state;
      return {...state, lastHeartbeatAt: action.at};
    }
    case 'progress': {
      const event = mapProgressEvent(action.payload);
      if (!event) return state;
      if (state.events.some((existing) => existing.id === event.id)) return state;
      const events = mergeProgressEvents(state.events, [event]);
      return {
        ...state,
        events,
        lastSeq: Math.max(state.lastSeq, event.seq, latestProgressSeq(events)),
        snapshotRefreshDue: true,
      };
    }
    case 'snapshot': {
      const incoming = action.events ? mergeProgressEvents([], action.events) : [];
      const events = incoming.length > 0 ? mergeProgressEvents(state.events, incoming) : state.events;
      return {
        ...state,
        phase: state.phase === 'reconnecting' || state.phase === 'connecting' ? 'live' : state.phase,
        events,
        lastSeq: Math.max(state.lastSeq, latestProgressSeq(events)),
        snapshotRefreshDue: false,
      };
    }
    case 'refresh-requested':
      return state.snapshotRefreshDue ? {...state, snapshotRefreshDue: false} : state;
    case 'seed': {
      const events = mergeProgressEvents(state.events, action.events);
      return {
        ...state,
        events,
        lastSeq: Math.max(state.lastSeq, latestProgressSeq(events)),
      };
    }
    default:
      return state;
  }
}
