// Operator card controls for the Agent Deck bridge: manual start ("run now")
// and waiting-queue priority set from the deck. Zero dependencies.
//
// Files in the bridge directory (fixed safe basenames):
//   card-control.json          -> { version, updatedAt, controls: { [cardId]: control } }
//   card-control-history.jsonl -> append-only redacted audit log
//   locks/card-controls.lock   -> short atomic lock guarding store writes
//
// Flow for manual start:
//   1. requestCardControl({ action: 'start' }) acquires the exclusive card
//      claim as `deck-operator` (so another runner cannot grab the card) and
//      records a pending control + audit event.
//   2. The lane runner sees the pending control, adopts the operator claim
//      (adoptCardClaim), consumes the control, records `manual_start_consumed`
//      and starts the card ahead of other pending cards.
// Priority controls only change pending order (higher priority first, then
// request time) and are consumed when the runner starts the card.

import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { acquireCardClaim, redactClaimText, DEFAULT_CARD_CLAIMS_CONFIG } from './card-claims.mjs';

export const CARD_CONTROLS_FILE = 'card-control.json';
export const CARD_CONTROL_AUDIT_FILE = 'card-control-history.jsonl';
export const CARD_CONTROL_LOCK_FILE = 'locks/card-controls.lock';
export const CARD_CONTROL_MAX_BYTES = 1024 * 1024;
export const CARD_CONTROL_AUDIT_MAX_BYTES = 2 * 1024 * 1024;
export const OPERATOR_AGENT = 'deck-operator';
export const CARD_CONTROL_ACTIONS = Object.freeze(['start', 'priority']);
export const CARD_CONTROL_RESULTS = Object.freeze(['requested', 'denied', 'started', 'consumed']);

export const DEFAULT_CARD_CONTROLS_CONFIG = Object.freeze({
  enabled: true,
  maxAudit: 2000,
  priorityStep: 5,
  minPriority: 1,
  maxPriority: 100,
});

const LOCK_STALE_MS = 5000;

function boolEnv(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return null;
}

export function normalizeCardControlsConfig(raw, env = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let enabled = src.enabled !== undefined ? src.enabled !== false : DEFAULT_CARD_CONTROLS_CONFIG.enabled;
  const envEnabled = boolEnv(env?.AGENT_DECK_CARD_CONTROLS) ?? boolEnv(env?.AGENT_DECK_CONTROL);
  if (envEnabled !== null) enabled = envEnabled;
  return { enabled, maxAudit: DEFAULT_CARD_CONTROLS_CONFIG.maxAudit, priorityStep: DEFAULT_CARD_CONTROLS_CONFIG.priorityStep, minPriority: 1, maxPriority: 100 };
}

function cleanId(value, max = 120) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  return v;
}

function safeLane(value) {
  const v = cleanId(value, 40);
  if (!v || !/^[a-z0-9][a-z0-9_-]{0,39}$/.test(v)) return null;
  return v;
}

function toMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return Date.parse(value);
  return Date.now();
}

function safeIso(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return new Date(Date.parse(value)).toISOString();
  return null;
}

function clampPriority(value, cfg) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(cfg.maxPriority, Math.max(cfg.minPriority, Math.floor(n)));
}

function controlsPath(dir) { return join(dir, CARD_CONTROLS_FILE); }
function auditPath(dir) { return join(dir, CARD_CONTROL_AUDIT_FILE); }
function lockPath(dir) { return join(dir, CARD_CONTROL_LOCK_FILE); }

function readSafeJsonPath(path, maxBytes = CARD_CONTROL_MAX_BYTES) {
  try {
    const info = lstatSync(path);
    if (!info || info.isSymbolicLink() || !info.isFile() || info.size > maxBytes) return null;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now().toString(36)}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  renameSync(tmp, path);
}

function withControlsLock(dir, fn) {
  if (typeof dir !== 'string' || !dir.trim()) return { ok: false, busy: true };
  const lp = lockPath(dir);
  mkdirSync(dirname(lp), { recursive: true });
  let created = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = openSync(lp, 'wx');
      try {
        writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
      } finally {
        closeSync(fd);
      }
      created = true;
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') return { ok: false, busy: true };
      let stale = false;
      try { stale = Date.now() - statSync(lp).mtimeMs > LOCK_STALE_MS; } catch { stale = true; }
      if (stale) {
        try { unlinkSync(lp); } catch {}
        continue;
      }
      return { ok: false, busy: true };
    }
  }
  if (!created) return { ok: false, busy: true };
  try {
    return { ok: true, value: fn() };
  } finally {
    try { unlinkSync(lp); } catch {}
  }
}

function sanitizeControl(raw, cardIdKey) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cardId = cleanId(raw.cardId ?? cardIdKey, 120);
  const lane = safeLane(raw.lane);
  const action = raw.action === 'start' || raw.action === 'priority' ? raw.action : null;
  const requestedAt = safeIso(raw.requestedAt);
  if (!cardId || !lane || !action || !requestedAt) return null;
  const priority = action === 'priority'
    ? Math.min(100, Math.max(1, Number.isFinite(Number(raw.priority)) ? Math.floor(Number(raw.priority)) : 10))
    : null;
  const state = raw.state === 'started' ? 'started' : 'pending';
  return {
    cardId,
    lane,
    action,
    priority,
    state,
    requestedAt,
    actor: redactClaimText(raw.actor, 60) || 'operator',
    reason: redactClaimText(raw.reason, 200),
    startedAt: safeIso(raw.startedAt),
  };
}

function sanitizeAudit(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cardId = cleanId(raw.cardId, 120);
  const action = raw.action === 'start' || raw.action === 'priority' ? raw.action : null;
  const result = ['requested', 'denied', 'started', 'consumed'].includes(raw.result) ? raw.result : null;
  const at = safeIso(raw.at);
  if (!cardId || !action || !result || !at) return null;
  return {
    at,
    cardId,
    lane: safeLane(raw.lane),
    action,
    result,
    priority: Number.isFinite(Number(raw.priority)) ? Math.min(100, Math.max(1, Math.floor(Number(raw.priority)))) : null,
    actor: redactClaimText(raw.actor, 60),
    reason: redactClaimText(raw.reason, 200),
    detail: redactClaimText(raw.detail, 200),
  };
}

function readStore(dir) {
  const raw = readSafeJsonPath(controlsPath(dir));
  const store = { version: 1, updatedAt: null, controls: {} };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return store;
  store.updatedAt = safeIso(raw.updatedAt);
  const controlsRaw = raw.controls && typeof raw.controls === 'object' && !Array.isArray(raw.controls) ? raw.controls : {};
  for (const [key, value] of Object.entries(controlsRaw)) {
    const control = sanitizeControl(value, key);
    if (control) store.controls[control.cardId] = control;
  }
  return store;
}

function writeStore(dir, store, nowMs) {
  const controls = {};
  for (const [key, value] of Object.entries(store.controls)) {
    const control = sanitizeControl(value, key);
    if (control) controls[control.cardId] = control;
  }
  writeJsonAtomic(controlsPath(dir), {
    version: 1,
    updatedAt: new Date(nowMs).toISOString(),
    controls,
  });
}

function appendAuditUnlocked(dir, rawEvent, cfg) {
  if (!cfg.enabled) return null;
  const event = sanitizeAudit(rawEvent);
  if (!event) return null;
  mkdirSync(dir, { recursive: true });
  const p = auditPath(dir);
  appendFileSync(p, JSON.stringify(event) + '\n');
  let lines = [];
  try { lines = readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()); } catch {}
  let size = 0;
  try { size = statSync(p).size; } catch {}
  if (size > CARD_CONTROL_AUDIT_MAX_BYTES || lines.length > cfg.maxAudit) {
    const kept = lines.slice(-cfg.maxAudit);
    const tmp = `${p}.tmp-${process.pid}`;
    writeFileSync(tmp, kept.length ? kept.join('\n') + '\n' : '');
    renameSync(tmp, p);
  }
  return event;
}

export function readCardControls(dir, { now = Date.now(), config = DEFAULT_CARD_CONTROLS_CONFIG } = {}) {
  const cfg = normalizeCardControlsConfig(config, {});
  if (!cfg.enabled) return { controls: [], byCard: new Map(), audit: [] };
  const store = readStore(dir);
  const controls = Object.values(store.controls).sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  const audit = [];
  try {
    const p = auditPath(dir);
    const info = lstatSync(p);
    if (info && info.isFile() && !info.isSymbolicLink() && info.size <= CARD_CONTROL_AUDIT_MAX_BYTES) {
      for (const line of readFileSync(p, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const ev = sanitizeAudit(JSON.parse(line));
          if (ev) audit.push(ev);
        } catch {}
      }
    }
  } catch {}
  return {
    controls,
    byCard: new Map(controls.map((c) => [c.cardId, c])),
    audit: audit.slice(-cfg.maxAudit),
  };
}

function recordAudit(dir, event, cfg) {
  const res = withControlsLock(dir, () => appendAuditUnlocked(dir, event, cfg));
  return res.ok ? res.value : null;
}

export function requestCardControl(dir, {
  cardId,
  lane = 'main',
  action = 'start',
  priority = null,
  actor = 'operator',
  reason = null,
  now = Date.now(),
  config = DEFAULT_CARD_CONTROLS_CONFIG,
  claimsConfig = DEFAULT_CARD_CLAIMS_CONFIG,
} = {}) {
  const cfg = normalizeCardControlsConfig(config, {});
  if (!cfg.enabled) return { ok: false, reason: 'controls_disabled' };
  const id = cleanId(cardId, 120);
  const safeLaneName = safeLane(lane);
  if (!id || !safeLaneName) return { ok: false, reason: 'invalid_card' };
  if (!CARD_CONTROL_ACTIONS.includes(action)) return { ok: false, reason: 'invalid_action' };
  const nowMs = toMs(now);
  const nowIso = new Date(nowMs).toISOString();
  const cleanActor = redactClaimText(actor, 60) || 'operator';
  const cleanReason = redactClaimText(reason, 200);

  const existing = readStore(dir).controls[id] ?? null;

  if (action === 'start') {
    if (existing && existing.action === 'start' && existing.state === 'pending' && existing.lane === safeLaneName) {
      return { ok: true, duplicate: true, control: existing, audit: null };
    }
    const claimRes = acquireCardClaim(dir, {
      cardId: id,
      lane: safeLaneName,
      agent: OPERATOR_AGENT,
      pid: 0,
      sessionId: null,
      now: nowMs,
      config: claimsConfig,
    });
    if (!claimRes.ok) {
      const audit = recordAudit(dir, {
        at: nowMs, cardId: id, lane: safeLaneName, action, result: 'denied',
        actor: cleanActor, reason: cleanReason,
        detail: `claim:${claimRes.reason}${claimRes.holder ? `:${claimRes.holder.agent}@${claimRes.holder.lane}` : ''}`,
      }, cfg);
      return { ok: false, reason: claimRes.reason || 'claim_denied', holder: claimRes.holder ?? null, audit };
    }
    const res = withControlsLock(dir, () => {
      const store = readStore(dir);
      const cur = store.controls[id] ?? null;
      if (cur && cur.action === 'start' && cur.state === 'pending' && cur.lane === safeLaneName) {
        return { ok: true, duplicate: true, control: cur, audit: null };
      }
      const control = {
        cardId: id,
        lane: safeLaneName,
        action: 'start',
        priority: null,
        state: 'pending',
        requestedAt: nowIso,
        actor: cleanActor,
        reason: cleanReason,
        startedAt: null,
      };
      store.controls[id] = control;
      writeStore(dir, store, nowMs);
      const audit = appendAuditUnlocked(dir, {
        at: nowMs, cardId: id, lane: safeLaneName, action, result: 'requested',
        actor: cleanActor, reason: cleanReason, detail: 'manual_start',
      }, cfg);
      return { ok: true, control, audit };
    });
    if (!res.ok) return { ok: false, reason: 'control_busy' };
    return res.value;
  }

  // Priority: raises the card in the waiting queue without claiming it.
  const res = withControlsLock(dir, () => {
    const store = readStore(dir);
    const cur = store.controls[id] ?? null;
    if (cur && cur.action === 'start' && cur.state === 'pending' && cur.lane === safeLaneName) {
      return { ok: true, unchanged: true, control: cur, audit: null };
    }
    let level = clampPriority(priority, cfg);
    if (level === null) {
      level = cur && cur.action === 'priority' && cur.lane === safeLaneName
        ? Math.min(cfg.maxPriority, (cur.priority ?? 10) + cfg.priorityStep)
        : 10;
    }
    const control = {
      cardId: id,
      lane: safeLaneName,
      action: 'priority',
      priority: level,
      state: 'pending',
      requestedAt: nowIso,
      actor: cleanActor,
      reason: cleanReason,
      startedAt: null,
    };
    store.controls[id] = control;
    writeStore(dir, store, nowMs);
    const audit = appendAuditUnlocked(dir, {
      at: nowMs, cardId: id, lane: safeLaneName, action, result: 'requested',
      priority: level, actor: cleanActor, reason: cleanReason, detail: 'priority_set',
    }, cfg);
    return { ok: true, control, audit };
  });
  if (!res.ok) return { ok: false, reason: 'control_busy' };
  return res.value;
}

// Removes a pending control after the runner started the card (or when it is
// stale) and appends the matching audit event. `actor` is the runner identity.
export function consumeCardControl(dir, {
  cardId,
  lane = null,
  actor = 'bridge',
  result = 'started',
  detail = null,
  now = Date.now(),
  config = DEFAULT_CARD_CONTROLS_CONFIG,
} = {}) {
  const cfg = normalizeCardControlsConfig(config, {});
  if (!cfg.enabled) return { ok: false, reason: 'controls_disabled', control: null };
  const id = cleanId(cardId, 120);
  if (!id) return { ok: false, reason: 'invalid_card', control: null };
  const nowMs = toMs(now);
  const res = withControlsLock(dir, () => {
    const store = readStore(dir);
    const control = store.controls[id] ?? null;
    if (!control) return { ok: true, removed: false, control: null, audit: null };
    if (lane && control.lane !== lane) return { ok: false, reason: 'lane_mismatch', removed: false, control, audit: null };
    delete store.controls[id];
    writeStore(dir, store, nowMs);
    const audit = appendAuditUnlocked(dir, {
      at: nowMs,
      cardId: id,
      lane: control.lane,
      action: control.action,
      result: result === 'consumed' ? 'consumed' : 'started',
      priority: control.priority,
      actor: redactClaimText(actor, 60) || 'bridge',
      reason: control.reason,
      detail: detail || (control.action === 'start' ? 'manual_start_consumed' : 'priority_consumed'),
    }, cfg);
    return { ok: true, removed: true, control, audit };
  });
  return res.ok ? res.value : { ok: false, reason: 'control_busy', control: null, audit: null };
}

export function clearCardControl(dir, { cardId, lane = null, now = Date.now(), config = DEFAULT_CARD_CONTROLS_CONFIG } = {}) {
  return consumeCardControl(dir, { cardId, lane, actor: 'bridge', result: 'consumed', detail: 'stale_control_cleared', now, config });
}

export function hasPendingStart(control) {
  return Boolean(control && control.action === 'start' && control.state === 'pending');
}

export function controlRank(control) {
  if (!control) return 0;
  if (control.action === 'start') return 1000;
  if (control.action === 'priority') return 100 + (control.priority ?? 10);
  return 0;
}

// True when the audit artifact exists (kept for quick diagnostics/tests).
export function cardControlsFileExists(dir) {
  return existsSync(controlsPath(dir));
}
