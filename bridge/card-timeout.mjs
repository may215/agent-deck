// Card timeout watchdog helpers for the Agent Deck bridge (zero dependencies,
// Node.js 20+). Every card has a total time budget (`timeout_minutes`) and a
// per-card heartbeat: start time, last heartbeat/update and last progress
// (tokens/context, session event or workspace file change). Exceeding the
// total budget — even while heartbeating — or making no progress past the
// configured stall limit is an explicit `timeout` failure, never a silent hang.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_TIMEOUT_WATCHDOG_CONFIG = Object.freeze({
  enabled: true,
  stallTimeoutMs: 10 * 60 * 1000,
});

const MIN_STALL_MS = 50;
const MAX_STALL_MS = 24 * 60 * 60 * 1000;
const MAX_FINGERPRINT_ENTRIES = 200;
const MAX_FINGERPRINT_CHARS = 4000;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function positiveMs(value, fallback, { min = MIN_STALL_MS, max = MAX_STALL_MS } = {}) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) return fallback;
  return Math.min(Math.floor(n), max);
}

// Normalizes the `timeoutWatchdog` config block and applies the optional
// AGENT_DECK_BRIDGE_TIMEOUT_WATCHDOG=0/1 and
// AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS environment overrides.
export function normalizeTimeoutWatchdogConfig(raw, env = {}) {
  const obj = isPlainObject(raw) ? raw : {};
  let enabled = obj.enabled === undefined ? DEFAULT_TIMEOUT_WATCHDOG_CONFIG.enabled : obj.enabled === true;
  const flag = env ? env.AGENT_DECK_BRIDGE_TIMEOUT_WATCHDOG : undefined;
  if (flag !== undefined && flag !== null && flag !== '') {
    const v = String(flag).trim().toLowerCase();
    if (v === '1' || v === 'true') enabled = true;
    else if (v === '0' || v === 'false') enabled = false;
  }
  const envStall = env ? env.AGENT_DECK_BRIDGE_STALL_TIMEOUT_MS : undefined;
  const stallRaw = envStall !== undefined && envStall !== null && envStall !== ''
    ? envStall
    : obj.stallTimeoutMs;
  return {
    enabled,
    stallTimeoutMs: positiveMs(stallRaw, DEFAULT_TIMEOUT_WATCHDOG_CONFIG.stallTimeoutMs),
  };
}

// Per-card time budget in minutes: `timeout_minutes` clamped to the runner's
// min/max bounds; malformed values fall back to the default budget.
export function cardTimeoutMinutes(card, config = {}) {
  const min = Number(config.minTimeoutMinutes) > 0 ? Number(config.minTimeoutMinutes) : 1;
  const maxRaw = Number(config.maxTimeoutMinutes) > 0 ? Number(config.maxTimeoutMinutes) : 120;
  const max = Math.max(min, maxRaw);
  const fallbackRaw = Number(config.defaultTimeoutMinutes);
  const fallback = Number.isFinite(fallbackRaw) && fallbackRaw > 0 ? fallbackRaw : 30;
  const raw = card && card.timeout_minutes !== undefined && card.timeout_minutes !== null
    ? Number(card.timeout_minutes)
    : fallback;
  const value = Number.isFinite(raw) && raw > 0 ? raw : fallback;
  return Math.min(Math.max(value, min), max);
}

export function cardTimeoutMs(card, config = {}) {
  return Math.round(cardTimeoutMinutes(card, config) * 60 * 1000);
}

// Builds the comparable progress signature for one poll: token usage,
// context size, session event timestamp/outcome and workspace fingerprint.
export function buildProgressSignature({ info = null, usage = null, fileFingerprint = null } = {}) {
  const tok = isPlainObject(info?.tokens) ? info.tokens : {};
  const cache = isPlainObject(tok.cache) ? tok.cache : {};
  const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const tokens = [
    num(tok.input),
    num(tok.output),
    num(tok.reasoning),
    num(cache.read),
    num(cache.write),
    num(usage?.cumulativeInput),
  ].join(':');
  const context = String(num(info?.context_tokens ?? info?.contextTokens ?? usage?.contextTokens));
  const eventSource = isPlainObject(info)
    ? (info.time?.updated ?? info.updated_at ?? info.updatedAt ?? info.outcome ?? '')
    : '';
  const event = String(eventSource ?? '');
  const file = fileFingerprint === null || fileFingerprint === undefined ? '' : String(fileFingerprint);
  return { tokens, context, event, file };
}

// Returns the progress kind when the signature changed since the last poll.
// Token/context growth is reported first, then session events, then files.
export function detectProgress(prev, next) {
  if (!prev) return { changed: true, kind: 'start' };
  if (!next) return { changed: false, kind: null };
  if (next.tokens !== prev.tokens || next.context !== prev.context) {
    return { changed: true, kind: 'tokens' };
  }
  if (next.event !== prev.event) return { changed: true, kind: 'event' };
  if (next.file !== prev.file) return { changed: true, kind: 'file' };
  return { changed: false, kind: null };
}

// Lightweight workspace fingerprint: `git status --porcelain` for git
// repositories, otherwise a bounded stat walk (size + mtime) of the card
// directory. Failure returns null so progress detection never breaks a run.
export function workspaceFingerprint(directory) {
  if (typeof directory !== 'string' || !directory) return null;
  try {
    if (existsSync(join(directory, '.git'))) {
      const out = execFileSync('git', ['-C', directory, 'status', '--porcelain'], {
        timeout: 2000,
        stdio: ['ignore', 'pipe', 'ignore'],
      }).toString();
      return `git:${out.trim().slice(0, MAX_FINGERPRINT_CHARS)}`;
    }
  } catch {}
  try {
    const parts = [];
    const walk = (dir, depth) => {
      if (parts.length >= MAX_FINGERPRINT_ENTRIES || depth > 3) return;
      let entries = [];
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (parts.length >= MAX_FINGERPRINT_ENTRIES) break;
        if (!entry || entry.name === '.git' || entry.name === 'node_modules') continue;
        const full = join(dir, entry.name);
        try {
          const st = statSync(full);
          parts.push(`${entry.name}:${st.size}:${Math.floor(st.mtimeMs)}`);
          if (entry.isDirectory()) walk(full, depth + 1);
        } catch {}
      }
    };
    walk(directory, 0);
    parts.sort();
    return parts.join('|').slice(0, MAX_FINGERPRINT_CHARS);
  } catch {
    return null;
  }
}

// Evaluates the two timeout conditions. Total budget wins over stall (an
// active session that heartbeats forever still fails at its time budget).
export function evaluateTimeout({
  now,
  startedAtMs,
  lastProgressAtMs,
  lastProgressKind = 'start',
  timeoutMs,
  stallTimeoutMs = 0,
} = {}) {
  const nowMs = Number(now);
  const startMs = Number(startedAtMs);
  const progressMs = Number(lastProgressAtMs);
  const elapsedMs = Number.isFinite(nowMs) && Number.isFinite(startMs)
    ? Math.max(0, nowMs - startMs)
    : 0;
  const sinceProgressMs = Number.isFinite(nowMs) && Number.isFinite(progressMs)
    ? Math.max(0, nowMs - progressMs)
    : 0;
  const totalMs = Number(timeoutMs);
  const stallMs = Number(stallTimeoutMs);
  const totalExceeded = Number.isFinite(totalMs) && totalMs > 0 && elapsedMs >= totalMs;
  const stallExceeded = Number.isFinite(stallMs) && stallMs > 0 && sinceProgressMs >= stallMs;
  if (totalExceeded) {
    return {
      timedOut: true,
      reason: 'total-budget',
      elapsedMs,
      limitMs: totalMs,
      totalLimitMs: Number.isFinite(totalMs) ? totalMs : null,
      stallTimeoutMs: Number.isFinite(stallMs) && stallMs > 0 ? stallMs : null,
      sinceProgressMs,
      lastProgressKind,
    };
  }
  if (stallExceeded) {
    return {
      timedOut: true,
      reason: 'stall',
      elapsedMs,
      limitMs: stallMs,
      totalLimitMs: Number.isFinite(totalMs) && totalMs > 0 ? totalMs : null,
      stallTimeoutMs: stallMs,
      sinceProgressMs,
      lastProgressKind,
    };
  }
  return {
    timedOut: false,
    reason: null,
    elapsedMs,
    limitMs: Number.isFinite(totalMs) && totalMs > 0 ? totalMs : null,
    totalLimitMs: Number.isFinite(totalMs) && totalMs > 0 ? totalMs : null,
    stallTimeoutMs: Number.isFinite(stallMs) && stallMs > 0 ? stallMs : null,
    sinceProgressMs,
    lastProgressKind,
  };
}

// Keeps only whitelisted, bounded attempt evidence fields.
export function sanitizeAttemptSnapshot(raw) {
  if (!isPlainObject(raw)) return null;
  const out = {};
  const intOrNull = (v, min = 0) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min) return null;
    return Math.floor(n);
  };
  const strOrNull = (v, max = 80) => {
    if (v === null || v === undefined || typeof v === 'object') return null;
    const s = String(v).replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
    return s || null;
  };
  const attempt = intOrNull(raw.attempt, 1);
  if (attempt !== null) out.attempt = attempt;
  const elapsed = intOrNull(raw.elapsed_ms);
  if (elapsed !== null) out.elapsed_ms = elapsed;
  const limit = intOrNull(raw.limit_ms);
  if (limit !== null) out.limit_ms = limit;
  const totalLimit = intOrNull(raw.total_limit_ms);
  if (totalLimit !== null) out.total_limit_ms = totalLimit;
  const stall = intOrNull(raw.stall_timeout_ms);
  if (stall !== null) out.stall_timeout_ms = stall;
  for (const key of ['started_at', 'ended_at', 'last_progress_at', 'last_progress_kind', 'reason', 'state', 'error']) {
    const v = strOrNull(raw[key], key === 'error' ? 200 : 60);
    if (v !== null) out[key] = v;
  }
  return Object.keys(out).length > 0 ? out : null;
}

export const attemptSnapshot = sanitizeAttemptSnapshot;

// Describes what changed between the previous attempt and the current one so
// a retried card reports real evidence instead of a silent loop.
export function describeAttemptChange(previous, current) {
  const prev = sanitizeAttemptSnapshot(previous);
  const cur = sanitizeAttemptSnapshot(current);
  if (!prev) {
    return { changed: null, summary: 'first attempt', previous: null, fields: {} };
  }
  const fields = {};
  const compare = ['reason', 'limit_ms', 'last_progress_kind', 'state'];
  for (const key of compare) {
    if ((prev[key] ?? null) !== (cur[key] ?? null)) {
      fields[key] = { from: prev[key] ?? null, to: cur[key] ?? null };
    }
  }
  const parts = [];
  if (fields.reason) parts.push(`reason ${fields.reason.from ?? 'none'} -> ${fields.reason.to ?? 'none'}`);
  if ((prev.elapsed_ms ?? null) !== (cur.elapsed_ms ?? null)) {
    const delta = (cur.elapsed_ms ?? 0) - (prev.elapsed_ms ?? 0);
    parts.push(`elapsed_ms ${prev.elapsed_ms ?? 0} -> ${cur.elapsed_ms ?? 0} (${delta >= 0 ? '+' : ''}${delta})`);
    fields.elapsed_ms = { from: prev.elapsed_ms ?? null, to: cur.elapsed_ms ?? null, delta };
  }
  if (fields.limit_ms) parts.push(`limit_ms ${fields.limit_ms.from ?? 'none'} -> ${fields.limit_ms.to ?? 'none'}`);
  if (fields.last_progress_kind) {
    parts.push(`last_progress ${fields.last_progress_kind.from ?? 'none'} -> ${fields.last_progress_kind.to ?? 'none'}`);
  }
  if (fields.state) parts.push(`state ${fields.state.from ?? 'none'} -> ${fields.state.to ?? 'none'}`);
  return {
    changed: parts.length > 0,
    summary: parts.length > 0 ? parts.join('; ') : 'no change from previous attempt',
    previous: prev,
    fields,
  };
}
