// Immediate progress events + heartbeat for the Agent Deck bridge (zero
// dependencies, Node.js 20+). The runner appends one sanitized JSON line per
// transition to the fixed safe `progress-events.jsonl` file in the bridge
// directory (append-only, compacted to the newest `maxEvents` entries via
// atomic temp + rename) and writes an atomic `progress-heartbeat.json`
// (`{at, pid, intervalMs, lanes}`) on start and every `heartbeatMs`.
//
// Every event has the same camelCase shape with unused fields null:
//   {id, seq, type, at, lane, cardId, state, reason, classification,
//    resolution, waitedMs, blockedBy, scope, project}
// `id` is `evt_<seq>` and `seq` is strictly monotonic (recovered by scanning
// the existing log on every append). Prompts, tokens, passwords and other
// secrets never reach this file: all text passes through redaction/truncation
// and only whitelisted fields are kept.
//
// When disabled (`enabled: false` or AGENT_DECK_BRIDGE_PROGRESS_EVENTS=0) no
// event or heartbeat file is ever created or written (legacy behavior).
import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';

export const PROGRESS_EVENTS_FILE = 'progress-events.jsonl';
export const PROGRESS_HEARTBEAT_FILE = 'progress-heartbeat.json';

export const PROGRESS_EVENT_TYPES = Object.freeze([
  'card_started',
  'card_done',
  'card_failed',
  'card_stuck',
  'queue_empty',
  'stop',
  'disconnect',
]);

export const DEFAULT_PROGRESS_EVENTS_CONFIG = Object.freeze({
  enabled: true,
  heartbeatMs: 15000,
  maxEvents: 500,
});

const MAX_EVENT_LOG_BYTES = 2 * 1024 * 1024;
const MAX_EVENT_LINE_CHARS = 16384;
const MAX_HEARTBEAT_BYTES = 64 * 1024;
const MIN_HEARTBEAT_MS = 50;
const MAX_HEARTBEAT_MS = 3600000;
const MAX_EVENTS_LIMIT = 10000;

const SECRET_PATTERNS = [
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(api[_-]?key|password|passwd|secret|token|authorization)\s*[:=]\s*["']?[^\s"',;]+/gi,
];

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function redactEventSecrets(value) {
  if (typeof value !== 'string') return value;
  let out = value;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

function shortText(value, max = 200) {
  const clean = redactEventSecrets(String(value ?? ''))
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(0, max - 3)) + '...';
}

function safeText(value, max = 200) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return null;
  const out = shortText(value, max);
  return out || null;
}

// Ids (lane/card/scope) keep only safe characters and never contain `..`.
function safeId(value, max = 120) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return null;
  const out = shortText(value, max)
    .replace(/[^A-Za-z0-9._:@-]/g, '_')
    .replace(/\.{2,}/g, '_');
  return out || null;
}

function nonNegInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function positiveInt(value, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.floor(n);
  if (i < min) return fallback;
  return Math.min(i, max);
}

function normalizeAt(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function normalizeBlockedBy(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const cardId = safeId(raw);
    return cardId ? { lane: null, cardId } : null;
  }
  if (!isPlainObject(raw)) return null;
  const lane = safeId(raw.lane ?? raw.laneName ?? null, 64);
  const cardId = safeId(raw.cardId ?? raw.card_id ?? null);
  if (!lane && !cardId) return null;
  return { lane, cardId };
}

// Normalizes the `progressEvents` config block and applies the optional
// AGENT_DECK_BRIDGE_PROGRESS_EVENTS=0/1 and AGENT_DECK_BRIDGE_HEARTBEAT_MS
// environment overrides.
export function normalizeProgressEventsConfig(raw, env = {}) {
  const obj = isPlainObject(raw) ? raw : {};
  let enabled = obj.enabled === undefined ? DEFAULT_PROGRESS_EVENTS_CONFIG.enabled : obj.enabled === true;
  const envFlag = env ? env.AGENT_DECK_BRIDGE_PROGRESS_EVENTS : undefined;
  if (envFlag !== undefined && envFlag !== null && envFlag !== '') {
    const v = String(envFlag).trim().toLowerCase();
    if (v === '1' || v === 'true') enabled = true;
    else if (v === '0' || v === 'false') enabled = false;
  }
  const envHeartbeat = env ? env.AGENT_DECK_BRIDGE_HEARTBEAT_MS : undefined;
  const hbRaw = envHeartbeat !== undefined && envHeartbeat !== null && envHeartbeat !== ''
    ? envHeartbeat
    : obj.heartbeatMs;
  return {
    enabled,
    heartbeatMs: positiveInt(hbRaw, DEFAULT_PROGRESS_EVENTS_CONFIG.heartbeatMs, { min: MIN_HEARTBEAT_MS, max: MAX_HEARTBEAT_MS }),
    maxEvents: positiveInt(obj.maxEvents, DEFAULT_PROGRESS_EVENTS_CONFIG.maxEvents, { min: 1, max: MAX_EVENTS_LIMIT }),
  };
}

function eventsPath(bridgeDir) {
  return join(bridgeDir, PROGRESS_EVENTS_FILE);
}

function heartbeatPath(bridgeDir) {
  return join(bridgeDir, PROGRESS_HEARTBEAT_FILE);
}

// lstat-based existence check: symlinks are reported as non-regular and never
// followed.
function lstatSafe(path) {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

function normalizeEvent(raw, { requireSeq = true } = {}) {
  if (!isPlainObject(raw)) return null;
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!PROGRESS_EVENT_TYPES.includes(type)) return null;
  const seqRaw = Number(raw.seq);
  const seq = Number.isSafeInteger(seqRaw) && seqRaw > 0 ? seqRaw : null;
  if (requireSeq && seq === null) return null;
  const event = {
    id: seq !== null ? `evt_${seq}` : safeId(raw.id, 80),
    seq,
    type,
    at: normalizeAt(raw.at),
    lane: safeId(raw.lane, 64),
    cardId: safeId(raw.cardId),
    state: safeText(raw.state, 80),
    reason: safeText(raw.reason, 200),
    classification: safeText(raw.classification, 40),
    resolution: safeText(raw.resolution, 40),
    waitedMs: nonNegInt(raw.waitedMs),
    blockedBy: normalizeBlockedBy(raw.blockedBy),
    scope: safeText(raw.scope, 60),
    project: safeText(raw.project, 120),
  };
  if (!event.id) return null;
  const dedupeKey = safeText(raw.dedupeKey, 160);
  if (dedupeKey) event.dedupeKey = dedupeKey;
  return event;
}

function parseLogEvents(bridgeDir) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return [];
  const p = eventsPath(bridgeDir);
  const st = lstatSafe(p);
  if (!st || !st.isFile()) return [];
  if (st.size <= 0 || st.size > MAX_EVENT_LOG_BYTES) return [];
  let text = '';
  try {
    text = readFileSync(p, 'utf8');
  } catch {
    return [];
  }
  const byId = new Map();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.length > MAX_EVENT_LINE_CHARS) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const event = normalizeEvent(parsed);
    if (!event) continue;
    if (byId.has(event.id)) continue;
    byId.set(event.id, event);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
}

function compactLog(p, events, maxEvents) {
  const kept = events.slice(-maxEvents);
  const tmp = `${p}.tmp`;
  try {
    unlinkSync(tmp);
  } catch {}
  const body = kept.map((e) => JSON.stringify(e)).join('\n') + (kept.length ? '\n' : '');
  writeFileSync(tmp, body);
  renameSync(tmp, p);
}

// Appends one sanitized event immediately (appendFileSync) to the fixed safe
// `progress-events.jsonl` in `bridgeDir`. Returns the stored event, or null
// when disabled, invalid, or the target is unsafe (symlink/non-regular/
// oversized). A duplicate `dedupeKey` returns the already stored event without
// appending. The log is compacted atomically to the newest `maxEvents` lines.
export function appendProgressEvent(bridgeDir, input, config = {}) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return null;
  const cfg = normalizeProgressEventsConfig(config, {});
  if (!cfg.enabled) return null;
  if (!isPlainObject(input)) return null;
  const type = typeof input.type === 'string' ? input.type.trim() : '';
  if (!PROGRESS_EVENT_TYPES.includes(type)) return null;
  const p = eventsPath(bridgeDir);
  const existingStat = lstatSafe(p);
  if (existingStat && !existingStat.isFile()) return null;
  if (existingStat && existingStat.size > MAX_EVENT_LOG_BYTES) return null;
  const existing = parseLogEvents(bridgeDir);
  const dedupeKey = safeText(input.dedupeKey, 160);
  if (dedupeKey) {
    const dup = existing.find((e) => e.dedupeKey === dedupeKey);
    if (dup) return dup;
  }
  const latestSeq = existing.length ? existing[existing.length - 1].seq : 0;
  const seq = latestSeq + 1;
  const event = normalizeEvent({
    ...input,
    type,
    seq,
    at: normalizeAt(input.at) ?? new Date().toISOString(),
  });
  if (!event) return null;
  try {
    mkdirSync(dirname(p), { recursive: true });
    const st = lstatSafe(p);
    if (st && !st.isFile()) return null;
    if (st && st.size > MAX_EVENT_LOG_BYTES) return null;
    appendFileSync(p, JSON.stringify(event) + '\n');
  } catch {
    return null;
  }
  const all = [...existing, event];
  if (all.length > cfg.maxEvents) {
    try {
      compactLog(p, all, cfg.maxEvents);
    } catch {}
  }
  return event;
}

// Replay helper: returns `{events, latestSeq}` ordered by seq, skipping
// malformed lines and deduping by id. `sinceSeq` returns only events with
// seq > sinceSeq; `limit` keeps the newest `limit` of those events.
export function readProgressEvents(options = {}) {
  const dir = options.dir ?? options.bridgeDir;
  if (typeof dir !== 'string' || !dir.trim()) return { events: [], latestSeq: 0 };
  const all = parseLogEvents(dir);
  const latestSeq = all.length ? all[all.length - 1].seq : 0;
  const sinceRaw = Number(options.sinceSeq);
  const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;
  let events = since > 0 ? all.filter((e) => e.seq > since) : all;
  const limitRaw = Number(options.limit);
  if (Number.isFinite(limitRaw) && limitRaw > 0) {
    const limit = Math.floor(limitRaw);
    if (events.length > limit) events = events.slice(-limit);
  }
  return { events, latestSeq };
}

// Atomically writes `progress-heartbeat.json` (`{at, pid, intervalMs, lanes}`)
// via temp + rename. Disabled or unsafe target (symlink/non-regular) is a
// no-op returning null.
export function writeProgressHeartbeat(bridgeDir, options = {}, config = {}) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return null;
  const cfg = normalizeProgressEventsConfig(config, {});
  if (!cfg.enabled) return null;
  const p = heartbeatPath(bridgeDir);
  const st = lstatSafe(p);
  if (st && !st.isFile()) return null;
  const lanes = [];
  for (const raw of Array.isArray(options.lanes) ? options.lanes : []) {
    const name = safeId(raw, 64);
    if (name && !lanes.includes(name)) lanes.push(name);
  }
  const pidRaw = Number(options.pid);
  const pid = Number.isSafeInteger(pidRaw) && pidRaw > 0 ? pidRaw : process.pid;
  const beat = {
    at: normalizeAt(options.at) ?? new Date().toISOString(),
    pid,
    intervalMs: positiveInt(options.intervalMs, cfg.heartbeatMs, { min: 1, max: MAX_HEARTBEAT_MS }),
    lanes,
  };
  const tmp = `${p}.tmp`;
  try {
    mkdirSync(dirname(p), { recursive: true });
    try {
      unlinkSync(tmp);
    } catch {}
    writeFileSync(tmp, JSON.stringify(beat, null, 2) + '\n');
    renameSync(tmp, p);
  } catch {
    return null;
  }
  return beat;
}

// Reads progress-heartbeat.json safely. Missing, malformed, oversized or
// symlink/non-regular files return null.
export function readProgressHeartbeat(bridgeDir) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return null;
  const p = heartbeatPath(bridgeDir);
  const st = lstatSafe(p);
  if (!st || !st.isFile()) return null;
  if (st.size <= 0 || st.size > MAX_HEARTBEAT_BYTES) return null;
  let raw = null;
  try {
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return null;
  }
  if (!isPlainObject(raw)) return null;
  const at = normalizeAt(raw.at);
  const pidRaw = Number(raw.pid);
  const intervalRaw = Number(raw.intervalMs);
  if (!at || !Number.isSafeInteger(pidRaw) || pidRaw <= 0) return null;
  if (!Number.isFinite(intervalRaw) || intervalRaw <= 0) return null;
  const lanes = [];
  for (const l of Array.isArray(raw.lanes) ? raw.lanes : []) {
    const name = safeId(l, 64);
    if (name && !lanes.includes(name)) lanes.push(name);
  }
  return { at, pid: pidRaw, intervalMs: Math.floor(intervalRaw), lanes };
}

// Writes the heartbeat immediately and then every `heartbeatMs` (unref'd so it
// never keeps the process alive). Returns null when disabled; otherwise
// `{intervalMs, writeNow, stop}` where stop() clears the interval.
export function startProgressHeartbeat(options = {}) {
  const { dir, config = {}, lanes = [], pid = process.pid } = options;
  const cfg = normalizeProgressEventsConfig(config, {});
  if (!cfg.enabled || typeof dir !== 'string' || !dir.trim()) return null;
  const write = () => writeProgressHeartbeat(dir, { pid, intervalMs: cfg.heartbeatMs, lanes }, cfg);
  write();
  const timer = setInterval(write, cfg.heartbeatMs);
  if (typeof timer.unref === 'function') timer.unref();
  return {
    intervalMs: cfg.heartbeatMs,
    writeNow: write,
    stop() {
      clearInterval(timer);
    },
  };
}
export const PROGRESS_EVENTS_MAX_BYTES = MAX_EVENT_LOG_BYTES;
