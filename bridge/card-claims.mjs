// Exclusive card claim / lease mechanism for the Agent Deck bridge.
// Zero dependencies, Node 20+ ESM. Inspired by common lease-and-holder
// patterns (claim + holder + watcher + append-only history); implemented
// from scratch for Agent Deck's fixed safe bridge artifacts.
//
// Artifacts (fixed safe basenames in the bridge directory):
//   card-claims.json    -> { version, updatedAt, claims: { [cardId]: claim } }
//   card-history.jsonl  -> append-only card history, one JSON object per line
//   locks/card-claims.lock -> short atomic lock guarding read-modify-write
//
// A claim can be held by exactly one holder at a time. A second claimant is
// denied and registered as a listener on the active claim. Leases expire and
// are swept by the watcher (sweepExpiredClaims), which records claim_expired
// in the card history. Tokens are stored only as SHA-256 hashes.
import {
  appendFileSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash, randomBytes } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';

export const CARD_CLAIMS_FILE = 'card-claims.json';
export const CARD_HISTORY_FILE = 'card-history.jsonl';
export const CARD_CLAIMS_LOCK_FILE = 'locks/card-claims.lock';
export const CARD_HISTORY_MAX_BYTES = 2 * 1024 * 1024;

export const DEFAULT_CARD_CLAIMS_CONFIG = Object.freeze({
  enabled: true,
  leaseMs: 120000,
  maxHistory: 2000,
});

export const CARD_HISTORY_TYPES = Object.freeze([
  'claim_acquired',
  'claim_denied',
  'claim_released',
  'claim_expired',
  'started',
  'done',
  'failed',
  'parked',
  'retrying',
  'requeued',
  'rejected',
  'waiting',
  'stopped',
]);

const HISTORY_TYPE_SET = new Set(CARD_HISTORY_TYPES);
const DENIED_HISTORY_INTERVAL_MS = 30000;
const LOCK_STALE_MS = 5000;
const MAX_LISTENERS = 10;

function positiveNumber(value, fallback, { min = 1, max = 3600000 } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function boolEnv(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return null;
}

export function normalizeCardClaimsConfig(raw, env = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let enabled = src.enabled !== undefined ? src.enabled !== false : DEFAULT_CARD_CLAIMS_CONFIG.enabled;
  const envEnabled = boolEnv(env?.AGENT_DECK_BRIDGE_CARD_CLAIMS);
  if (envEnabled !== null) enabled = envEnabled;
  const leaseRaw = env?.AGENT_DECK_BRIDGE_CLAIM_LEASE_MS !== undefined && env.AGENT_DECK_BRIDGE_CLAIM_LEASE_MS !== ''
    ? env.AGENT_DECK_BRIDGE_CLAIM_LEASE_MS
    : src.leaseMs;
  const historyRaw = env?.AGENT_DECK_BRIDGE_CLAIM_HISTORY_MAX !== undefined && env.AGENT_DECK_BRIDGE_CLAIM_HISTORY_MAX !== ''
    ? env.AGENT_DECK_BRIDGE_CLAIM_HISTORY_MAX
    : src.maxHistory;
  return {
    enabled,
    leaseMs: positiveNumber(leaseRaw, DEFAULT_CARD_CLAIMS_CONFIG.leaseMs, { min: 5000, max: 3600000 }),
    maxHistory: positiveNumber(historyRaw, DEFAULT_CARD_CLAIMS_CONFIG.maxHistory, { min: 1, max: 10000 }),
  };
}

export function redactClaimText(value, max = 200) {
  if (value === null || value === undefined) return null;
  let text = String(value)
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, '[redacted]')
    .replace(/gh[pousr]_[A-Za-z0-9]{8,}/g, '[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+=*/gi, 'Bearer [redacted]')
    .replace(/(password|token|secret|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[redacted]')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (text.length > max) text = text.slice(0, max);
  return text;
}

function cleanId(value, max = 120) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > max) return null;
  if (/[\u0000-\u001f\u007f]/.test(v)) return null;
  return v;
}

function safeIso(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return new Date(Date.parse(value)).toISOString();
  return null;
}

function toMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) return Date.parse(value);
  return Date.now();
}

function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function tokenHash(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

function claimsPath(dir) {
  return join(dir, CARD_CLAIMS_FILE);
}
function historyPath(dir) {
  return join(dir, CARD_HISTORY_FILE);
}
function lockPath(dir) {
  return join(dir, CARD_CLAIMS_LOCK_FILE);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function readSafeJsonPath(path) {
  try {
    const info = lstatSync(path);
    if (!info || info.isSymbolicLink() || !info.isFile()) return null;
    if (info.size > 2 * 1024 * 1024) return null;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// Short-lived atomic lock around claim store mutations. Cross-process safe via
// O_EXCL create; stale locks (dead pid or older than 5s) are reclaimed once.
function withClaimsLock(dir, fn) {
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
      try {
        const st = statSync(lp);
        stale = Date.now() - st.mtimeMs > LOCK_STALE_MS;
      } catch {
        stale = true;
      }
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

function sanitizeHolder(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const pid = Number.isInteger(src.pid) && src.pid > 0 ? src.pid : null;
  return {
    agent: redactClaimText(src.agent, 60) || 'agent',
    lane: cleanId(src.lane, 40) || 'main',
    pid,
    sessionId: cleanId(src.sessionId, 120),
  };
}

function sanitizeListener(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const holder = sanitizeHolder(raw);
  const firstSeenAt = safeIso(raw.firstSeenAt);
  const lastSeenAt = safeIso(raw.lastSeenAt);
  if (!firstSeenAt || !lastSeenAt) return null;
  const attempts = Number.isFinite(Number(raw.attempts)) && Number(raw.attempts) > 0 ? Math.floor(Number(raw.attempts)) : 1;
  return {
    ...holder,
    firstSeenAt,
    lastSeenAt,
    attempts,
    lastDeniedAt: safeIso(raw.lastDeniedAt),
  };
}

function sanitizeStoredClaim(raw, key) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cardId = cleanId(raw.cardId ?? key, 120);
  if (!cardId) return null;
  const claimedAt = safeIso(raw.claimedAt);
  const heartbeatAt = safeIso(raw.heartbeatAt ?? raw.claimedAt);
  const expiresAt = safeIso(raw.expiresAt);
  if (!claimedAt || !heartbeatAt || !expiresAt) return null;
  const listeners = Array.isArray(raw.listeners)
    ? raw.listeners.map(sanitizeListener).filter(Boolean).slice(0, MAX_LISTENERS)
    : [];
  return {
    cardId,
    holder: sanitizeHolder(raw.holder),
    tokenHash: typeof raw.tokenHash === 'string' && /^[a-f0-9]{64}$/.test(raw.tokenHash) ? raw.tokenHash : '',
    claimedAt,
    heartbeatAt,
    expiresAt,
    renewals: Number.isFinite(Number(raw.renewals)) && Number(raw.renewals) >= 0 ? Math.floor(Number(raw.renewals)) : 0,
    listeners,
  };
}

function readClaimsStore(dir) {
  const raw = readSafeJsonPath(claimsPath(dir));
  const store = { version: 1, updatedAt: safeIso(raw?.updatedAt), claims: {} };
  const claimsRaw = raw && typeof raw === 'object' && raw.claims && typeof raw.claims === 'object' ? raw.claims : {};
  for (const [key, value] of Object.entries(claimsRaw)) {
    const claim = sanitizeStoredClaim(value, key);
    if (claim) store.claims[claim.cardId] = claim;
  }
  return store;
}

function writeClaimsStore(dir, store) {
  const p = claimsPath(dir);
  mkdirSync(dirname(p), { recursive: true });
  const payload = { version: 1, updatedAt: new Date().toISOString(), claims: store.claims };
  const tmp = `${p}.tmp-${process.pid}`;
  writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n');
  renameSync(tmp, p);
}

export function publicCardClaim(raw, nowMs = Date.now()) {
  const claim = sanitizeStoredClaim(raw);
  if (!claim) return null;
  const expiresMs = Date.parse(claim.expiresAt);
  const claimedMs = Date.parse(claim.claimedAt);
  const active = expiresMs > nowMs;
  return {
    cardId: claim.cardId,
    lane: claim.holder.lane,
    holder: { ...claim.holder },
    state: active ? 'active' : 'expired',
    claimedAt: claim.claimedAt,
    heartbeatAt: claim.heartbeatAt,
    expiresAt: claim.expiresAt,
    ageMs: Math.max(0, nowMs - claimedMs),
    leaseRemainingMs: active ? expiresMs - nowMs : 0,
    renewals: claim.renewals,
    listeners: claim.listeners.map((l) => ({
      agent: l.agent,
      lane: l.lane,
      pid: l.pid,
      sessionId: l.sessionId,
      firstSeenAt: l.firstSeenAt,
      lastSeenAt: l.lastSeenAt,
      attempts: l.attempts,
    })),
  };
}

function sanitizeHistoryEvent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!HISTORY_TYPE_SET.has(raw.type)) return null;
  const at = safeIso(raw.at ?? Date.now()) || new Date().toISOString();
  const cardId = cleanId(raw.cardId, 120);
  if (!cardId) return null;
  const holderRaw = raw.holder && typeof raw.holder === 'object' ? raw.holder : null;
  const holder = holderRaw ? sanitizeHolder(holderRaw) : null;
  return {
    at,
    cardId,
    lane: cleanId(raw.lane, 40) || holder?.lane || 'main',
    type: raw.type,
    actor: redactClaimText(raw.actor, 60),
    holder,
    from: redactClaimText(raw.from, 80),
    to: redactClaimText(raw.to, 80),
    detail: redactClaimText(raw.detail, 200),
  };
}

// Append one history event. Internal variant assumes the claims lock is held.
function appendHistoryUnlocked(dir, rawEvent, config) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return null;
  const event = sanitizeHistoryEvent(rawEvent);
  if (!event) return null;
  mkdirSync(dir, { recursive: true });
  const p = historyPath(dir);
  const line = JSON.stringify(event) + '\n';
  appendFileSync(p, line);
  let size = 0;
  try { size = statSync(p).size; } catch {}
  if (size > CARD_HISTORY_MAX_BYTES) {
    let lines = [];
    try { lines = readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()); } catch {}
    const kept = lines.slice(-cfg.maxHistory);
    const tmp = `${p}.tmp-${process.pid}`;
    writeFileSync(tmp, kept.length ? kept.join('\n') + '\n' : '');
    renameSync(tmp, p);
  } else {
    // Enforce the configured per-file event cap (keep the newest events).
    let lines = [];
    try { lines = readFileSync(p, 'utf8').split('\n').filter((l) => l.trim()); } catch {}
    if (lines.length > cfg.maxHistory) {
      const kept = lines.slice(-cfg.maxHistory);
      const tmp = `${p}.tmp-${process.pid}`;
      writeFileSync(tmp, kept.join('\n') + '\n');
      renameSync(tmp, p);
    }
  }
  return event;
}

export function appendCardHistory(dir, event, config = DEFAULT_CARD_CLAIMS_CONFIG) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return null;
  const res = withClaimsLock(dir, () => appendHistoryUnlocked(dir, event, cfg));
  return res.ok ? res.value : null;
}

// Sweep expired leases inside an already-locked store. Records claim_expired.
function sweepExpiredUnlocked(dir, store, nowMs, config) {
  const expired = [];
  const remaining = {};
  for (const [cardId, claim] of Object.entries(store.claims)) {
    const expiresMs = Date.parse(claim.expiresAt);
    if (Number.isFinite(expiresMs) && expiresMs <= nowMs) {
      expired.push(claim);
      appendHistoryUnlocked(dir, {
        at: new Date(nowMs).toISOString(),
        cardId,
        lane: claim.holder.lane,
        type: 'claim_expired',
        actor: 'watcher',
        holder: claim.holder,
        detail: 'lease_expired',
      }, config);
    } else {
      remaining[cardId] = claim;
    }
  }
  store.claims = remaining;
  return expired;
}

export function sweepExpiredClaims(dir, { now = Date.now(), config = DEFAULT_CARD_CLAIMS_CONFIG } = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return { ok: true, expired: [], active: 0 };
  const nowMs = toMs(now);
  const res = withClaimsLock(dir, () => {
    const store = readClaimsStore(dir);
    const expired = sweepExpiredUnlocked(dir, store, nowMs, cfg);
    if (expired.length > 0) writeClaimsStore(dir, store);
    return {
      expired: expired.map((c) => publicCardClaim(c, nowMs)).filter(Boolean),
      active: Object.keys(store.claims).length,
    };
  });
  return res.ok ? { ok: true, ...res.value } : { ok: false, busy: true, expired: [], active: 0 };
}

export function readCardClaims(dir, { now = Date.now(), config = DEFAULT_CARD_CLAIMS_CONFIG } = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return [];
  const nowMs = toMs(now);
  const store = readClaimsStore(dir);
  return Object.values(store.claims)
    .map((c) => publicCardClaim(c, nowMs))
    .filter(Boolean)
    .sort((a, b) => String(a.claimedAt).localeCompare(String(b.claimedAt)));
}

export function acquireCardClaim(dir, {
  cardId,
  lane = 'main',
  agent = 'agent',
  pid = process.pid,
  sessionId = null,
  now = Date.now(),
  config = DEFAULT_CARD_CLAIMS_CONFIG,
} = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  const id = cleanId(cardId, 120);
  if (!cfg.enabled) return { ok: true, disabled: true, token: null, claim: null };
  if (!id) return { ok: false, reason: 'invalid_card_id', holder: null, claim: null };
  const nowMs = toMs(now);
  const holder = sanitizeHolder({ agent, lane, pid, sessionId });
  const res = withClaimsLock(dir, () => {
    const store = readClaimsStore(dir);
    const expired = sweepExpiredUnlocked(dir, store, nowMs, cfg);
    const existing = store.claims[id];
    if (existing) {
      const ls = existing.listeners;
      const idx = ls.findIndex((l) => l.agent === holder.agent && l.lane === holder.lane && l.pid === holder.pid);
      const nowIso = new Date(nowMs).toISOString();
      let shouldRecordDenied = false;
      if (idx >= 0) {
        const prev = ls[idx];
        const lastDeniedMs = prev.lastDeniedAt ? Date.parse(prev.lastDeniedAt) : 0;
        shouldRecordDenied = !Number.isFinite(lastDeniedMs) || nowMs - lastDeniedMs >= DENIED_HISTORY_INTERVAL_MS;
        ls[idx] = {
          ...prev,
          lastSeenAt: nowIso,
          attempts: prev.attempts + 1,
          lastDeniedAt: shouldRecordDenied ? nowIso : prev.lastDeniedAt,
        };
      } else if (ls.length < MAX_LISTENERS) {
        shouldRecordDenied = true;
        ls.push({
          ...holder,
          firstSeenAt: nowIso,
          lastSeenAt: nowIso,
          attempts: 1,
          lastDeniedAt: nowIso,
        });
      }
      existing.listeners = ls;
      store.claims[id] = existing;
      writeClaimsStore(dir, store);
      if (shouldRecordDenied) {
        appendHistoryUnlocked(dir, {
          at: nowIso,
          cardId: id,
          lane: holder.lane,
          type: 'claim_denied',
          actor: holder.agent,
          holder: existing.holder,
          from: null,
          to: null,
          detail: `already_held_by:${existing.holder.agent}@${existing.holder.lane}`,
        }, cfg);
      }
      return {
        ok: false,
        reason: 'already_claimed',
        holder: existing.holder,
        claim: publicCardClaim(existing, nowMs),
      };
    }
    const token = randomBytes(16).toString('hex');
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + cfg.leaseMs).toISOString();
    const claim = {
      cardId: id,
      holder,
      tokenHash: tokenHash(token),
      claimedAt: nowIso,
      heartbeatAt: nowIso,
      expiresAt: expiresIso,
      renewals: 0,
      listeners: [],
    };
    store.claims[id] = claim;
    writeClaimsStore(dir, store);
    appendHistoryUnlocked(dir, {
      at: nowIso,
      cardId: id,
      lane: holder.lane,
      type: 'claim_acquired',
      actor: holder.agent,
      holder,
      from: null,
      to: holder.lane,
      detail: `lease_ms:${cfg.leaseMs}`,
    }, cfg);
    return { ok: true, token, claim: publicCardClaim(claim, nowMs) };
  });
  return res.ok ? res.value : { ok: false, reason: 'claim_busy', holder: null, claim: null };
}

// Transfers an operator-held claim (created by the deck manual-start flow)
// to the runner that is about to start the card. Only succeeds for a live
// claim held by `fromAgent`; rotates the lease token and records history.
export function adoptCardClaim(dir, {
  cardId,
  fromAgent = 'deck-operator',
  agent = 'bridge',
  lane = 'main',
  pid = process.pid,
  sessionId = null,
  now = Date.now(),
  config = DEFAULT_CARD_CLAIMS_CONFIG,
} = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return { ok: true, disabled: true, token: null, claim: null };
  const id = cleanId(cardId, 120);
  if (!id) return { ok: false, reason: 'invalid_card_id', holder: null, claim: null };
  const holder = sanitizeHolder({ agent, lane, pid, sessionId });
  const nowMs = toMs(now);
  const res = withClaimsLock(dir, () => {
    const store = readClaimsStore(dir);
    const claim = store.claims[id];
    if (!claim) return { ok: false, reason: 'no_claim', holder: null, claim: null };
    const nowIso = new Date(nowMs).toISOString();
    if (Date.parse(claim.expiresAt) <= nowMs) {
      delete store.claims[id];
      writeClaimsStore(dir, store);
      appendHistoryUnlocked(dir, {
        at: nowIso, cardId: id, lane: claim.holder.lane, type: 'claim_expired',
        actor: 'watcher', holder: claim.holder, detail: 'lease_expired',
      }, cfg);
      return { ok: false, reason: 'lease_expired', holder: claim.holder, claim: null };
    }
    if (claim.holder?.agent !== fromAgent) {
      return { ok: false, reason: 'not_holder', holder: claim.holder, claim: publicCardClaim(claim, nowMs) };
    }
    const token = randomBytes(16).toString('hex');
    const previous = claim.holder;
    claim.holder = holder;
    claim.tokenHash = tokenHash(token);
    claim.heartbeatAt = nowIso;
    claim.expiresAt = new Date(nowMs + cfg.leaseMs).toISOString();
    claim.renewals = 0;
    claim.listeners = [];
    store.claims[id] = claim;
    writeClaimsStore(dir, store);
    appendHistoryUnlocked(dir, {
      at: nowIso, cardId: id, lane: holder.lane, type: 'claim_acquired',
      actor: holder.agent, holder, from: previous.lane, to: holder.lane,
      detail: 'manual_start_handoff',
    }, cfg);
    return { ok: true, token, claim: publicCardClaim(claim, nowMs) };
  });
  return res.ok ? res.value : { ok: false, reason: 'claim_busy', holder: null, claim: null };
}

export function renewCardClaim(dir, {
  cardId,
  token,
  now = Date.now(),
  config = DEFAULT_CARD_CLAIMS_CONFIG,
} = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return { ok: true, disabled: true, claim: null };
  const id = cleanId(cardId, 120);
  if (!id || typeof token !== 'string' || !token) return { ok: false, reason: 'not_holder' };
  const nowMs = toMs(now);
  const hash = tokenHash(token);
  const res = withClaimsLock(dir, () => {
    const store = readClaimsStore(dir);
    const claim = store.claims[id];
    if (!claim || !claim.tokenHash || claim.tokenHash !== hash) {
      return { ok: false, reason: 'not_holder', claim: null };
    }
    const nowIso = new Date(nowMs).toISOString();
    if (Date.parse(claim.expiresAt) <= nowMs) {
      delete store.claims[id];
      writeClaimsStore(dir, store);
      appendHistoryUnlocked(dir, {
        at: nowIso,
        cardId: id,
        lane: claim.holder.lane,
        type: 'claim_expired',
        actor: 'watcher',
        holder: claim.holder,
        detail: 'lease_expired',
      }, cfg);
      return { ok: false, reason: 'lease_expired', holder: claim.holder, claim: null };
    }
    claim.heartbeatAt = nowIso;
    claim.expiresAt = new Date(nowMs + cfg.leaseMs).toISOString();
    claim.renewals += 1;
    store.claims[id] = claim;
    writeClaimsStore(dir, store);
    return { ok: true, claim: publicCardClaim(claim, nowMs) };
  });
  return res.ok ? res.value : { ok: false, reason: 'claim_busy', claim: null };
}

export function updateClaimSession(dir, {
  cardId,
  token,
  sessionId,
  now = Date.now(),
  config = DEFAULT_CARD_CLAIMS_CONFIG,
} = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return { ok: true, disabled: true };
  const id = cleanId(cardId, 120);
  const sid = cleanId(sessionId, 120);
  if (!id || !sid || typeof token !== 'string' || !token) return { ok: false, reason: 'invalid' };
  const hash = tokenHash(token);
  const nowMs = toMs(now);
  const res = withClaimsLock(dir, () => {
    const store = readClaimsStore(dir);
    const claim = store.claims[id];
    if (!claim || !claim.tokenHash || claim.tokenHash !== hash) return { ok: false, reason: 'not_holder' };
    if (Date.parse(claim.expiresAt) <= nowMs) return { ok: false, reason: 'lease_expired' };
    claim.holder.sessionId = sid;
    store.claims[id] = claim;
    writeClaimsStore(dir, store);
    return { ok: true, claim: publicCardClaim(claim, nowMs) };
  });
  return res.ok ? res.value : { ok: false, reason: 'claim_busy' };
}

export function releaseCardClaim(dir, {
  cardId,
  token,
  reason = 'released',
  now = Date.now(),
  config = DEFAULT_CARD_CLAIMS_CONFIG,
} = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return { ok: true, disabled: true };
  const id = cleanId(cardId, 120);
  if (!id || typeof token !== 'string' || !token) return { ok: false, reason: 'not_holder' };
  const nowMs = toMs(now);
  const hash = tokenHash(token);
  const res = withClaimsLock(dir, () => {
    const store = readClaimsStore(dir);
    const claim = store.claims[id];
    if (!claim || !claim.tokenHash || claim.tokenHash !== hash) {
      return { ok: false, reason: 'not_holder' };
    }
    delete store.claims[id];
    writeClaimsStore(dir, store);
    appendHistoryUnlocked(dir, {
      at: new Date(nowMs).toISOString(),
      cardId: id,
      lane: claim.holder.lane,
      type: 'claim_released',
      actor: claim.holder.agent,
      holder: claim.holder,
      from: claim.holder.lane,
      to: 'released',
      detail: redactClaimText(reason, 120),
    }, cfg);
    return { ok: true, released: publicCardClaim(claim, nowMs) };
  });
  return res.ok ? res.value : { ok: false, reason: 'claim_busy' };
}

export function getCardClaim(dir, cardId, { now = Date.now(), config = DEFAULT_CARD_CLAIMS_CONFIG } = {}) {
  const id = cleanId(cardId, 120);
  if (!id) return null;
  const claims = readCardClaims(dir, { now, config });
  return claims.find((c) => c.cardId === id) ?? null;
}

export function readCardHistory(dir, { cardId = null, config = DEFAULT_CARD_CLAIMS_CONFIG, limit = 500 } = {}) {
  const cfg = normalizeCardClaimsConfig(config, {});
  if (!cfg.enabled) return [];
  const p = historyPath(dir);
  try {
    const info = lstatSync(p);
    if (!info || info.isSymbolicLink() || !info.isFile()) return [];
    if (info.size <= 0 || info.size > CARD_HISTORY_MAX_BYTES) return [];
  } catch {
    return [];
  }
  let lines = [];
  try {
    lines = readFileSync(p, 'utf8').split('\n').filter((l) => l.trim());
  } catch {
    return [];
  }
  const cap = Math.min(Math.max(1, Number(limit) || 500), cfg.maxHistory);
  const events = [];
  for (const line of lines.slice(-cap)) {
    let parsed;
    try { parsed = JSON.parse(line); } catch { continue; }
    const evt = sanitizeHistoryEvent(parsed);
    if (!evt) continue;
    if (cardId && evt.cardId !== cardId) continue;
    events.push(evt);
  }
  return events;
}
