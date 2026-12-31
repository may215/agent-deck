// Automatic failure triage engine for the Agent Deck bridge (zero dependencies,
// Node.js 20+). Classifies a failed card result into exactly one of
// `budget` | `transient` | `error` | `decision` and applies a deterministic
// policy:
//   - budget    -> split into smaller child cards (or park when floors hit)
//   - transient -> retry after a wait, up to maxAttempts, then park
//   - decision  -> park in needs-me.json (never retried, never split)
//   - error     -> park in needs-me.json with evidence (safe default)
// All parked items and audit entries pass through the runner's redaction and
// truncation helpers; prompts and secrets are never stored or logged.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { redactSecrets, short } from './queue-runner.mjs';
import { sanitizeAttemptSnapshot } from './card-timeout.mjs';

export const FAILURE_CLASSES = Object.freeze(['budget', 'transient', 'error', 'decision']);
export const FAILURE_AUDIT_FILE = 'failure-audit.jsonl';
export const NEEDS_ME_FILE = 'needs-me.json';

export const DEFAULT_FAILURE_TRIAGE_CONFIG = Object.freeze({
  enabled: true,
  maxAttempts: 2,
  retryDelayMs: 60000,
  minChildBudget: 50000,
  maxSplitDepth: 2,
  splitCount: 2,
  observedInputFloor: true,
});

const CARD_ID_RE = /^[a-z0-9][a-z0-9-]{2,60}$/;
const AUDIT_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const MAX_CHILD_ID_TOTAL = 60;
const MAX_AUDIT_LINE_CHARS = 4000;
const MAX_AUDIT_BYTES = 2 * 1024 * 1024;
const MAX_RETRIES = 500;
const MAX_NEEDS_ME_ITEMS = 200;
const MAX_EVIDENCE_ERRORS = 5;
const DEFAULT_MAX_ERROR_CHARS = 500;
const DEFAULT_MAX_TITLE_CHARS = 200;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function positiveInt(value, fallback, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const i = Math.floor(n);
  if (i < min) return fallback;
  return Math.min(i, max);
}

function nonNegativeInt(value, fallback, { max = Number.MAX_SAFE_INTEGER } = {}) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(Math.floor(n), max);
}

// Normalizes the `failureTriage` config block and applies the optional
// AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED=0/1 environment override.
export function normalizeFailureTriageConfig(raw, env = {}) {
  const obj = isPlainObject(raw) ? raw : {};
  let enabled = obj.enabled === undefined ? DEFAULT_FAILURE_TRIAGE_CONFIG.enabled : obj.enabled === true;
  const envVal = env ? env.AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED : undefined;
  if (envVal !== undefined && envVal !== null && envVal !== '') {
    const v = String(envVal).trim().toLowerCase();
    if (v === '1' || v === 'true') enabled = true;
    else if (v === '0' || v === 'false') enabled = false;
  }
  const envMax = env ? env.AGENT_DECK_BRIDGE_MAX_ATTEMPTS : undefined;
  const maxRaw = envMax !== undefined && envMax !== null && envMax !== '' ? envMax : obj.maxAttempts;
  const envDelay = env ? env.AGENT_DECK_BRIDGE_RETRY_DELAY_MS : undefined;
  const delayRaw = envDelay !== undefined && envDelay !== null && envDelay !== '' ? envDelay : obj.retryDelayMs;
  return {
    enabled,
    maxAttempts: positiveInt(maxRaw, DEFAULT_FAILURE_TRIAGE_CONFIG.maxAttempts, { min: 1, max: 10 }),
    retryDelayMs: nonNegativeInt(delayRaw, DEFAULT_FAILURE_TRIAGE_CONFIG.retryDelayMs, { max: 3600000 }),
    minChildBudget: positiveInt(obj.minChildBudget, DEFAULT_FAILURE_TRIAGE_CONFIG.minChildBudget, { min: 1 }),
    maxSplitDepth: nonNegativeInt(obj.maxSplitDepth, DEFAULT_FAILURE_TRIAGE_CONFIG.maxSplitDepth, { max: 5 }),
    splitCount: positiveInt(obj.splitCount, DEFAULT_FAILURE_TRIAGE_CONFIG.splitCount, { min: 2, max: 4 }),
    observedInputFloor: obj.observedInputFloor === undefined ? true : obj.observedInputFloor === true,
  };
}

function triageBlockOf(config) {
  if (!isPlainObject(config)) return normalizeFailureTriageConfig(undefined, {});
  if (isPlainObject(config.failureTriage)) return normalizeFailureTriageConfig(config.failureTriage, {});
  return normalizeFailureTriageConfig(config, {});
}

// Maps a finished/failed card result to exactly one classification. Unknown,
// missing or ambiguous input defaults to `error` (never guessed as budget or
// decision).
export function classifyCardFailure(result) {
  if (!isPlainObject(result)) return 'error';
  const state = typeof result.state === 'string' ? result.state.trim().toLowerCase() : '';
  const limitReason = typeof result.limit_reason === 'string' ? result.limit_reason.trim().toLowerCase() : '';
  const failureClass = typeof result.failure_class === 'string' ? result.failure_class.trim().toLowerCase() : '';
  const errorText = (typeof result.error === 'string' ? result.error : '').toLowerCase();
  const outcome = typeof result.outcome === 'string' ? result.outcome.trim().toLowerCase() : '';

  if (
    failureClass === 'decision' ||
    state === 'needs-decision' ||
    state === 'decision-required' ||
    /\b(needs-decision|decision-required)\b/.test(errorText)
  ) {
    return 'decision';
  }
  if (
    state === 'token-budget-exceeded' ||
    limitReason === 'card-token-budget' ||
    /budget/.test(state) ||
    /budget/.test(limitReason) ||
    /(token-budget-exceeded|card-token-budget|quota[_-]?budget|budget[_-]?exceeded)/.test(errorText)
  ) {
    return 'budget';
  }
  if (
    state === 'timeout' ||
    state === 'timed-out' ||
    outcome === 'timeout' ||
    /\b(?:timeout|timed[\s-]?out|etimedout|econnreset|econnrefused|econnaborted|epipe|enotfound|eai_again|socket hang up|network|fetch failed|overloaded|too many requests|rate[\s_-]?limit(?:ed)?|session create returned no id|429|500|502|503|504)\b/.test(errorText)
  ) {
    return 'transient';
  }
  return 'error';
}

function splitBaseId(sourceId, suffixLength) {
  if (typeof sourceId !== 'string' || !CARD_ID_RE.test(sourceId)) return null;
  const maxBase = MAX_CHILD_ID_TOTAL - suffixLength;
  if (maxBase < 1) return null;
  let base = sourceId.slice(0, maxBase).replace(/-+$/, '');
  if (!base) return null;
  return base;
}

// Deterministically splits a budget-class card into `splitCount` smaller child
// cards. Returns `{ok: false, reason}` when a floor/depth limit would be hit
// (the caller parks the card with evidence instead of splitting).
export function splitBudgetCard(card, config = {}, options = {}) {
  const t = triageBlockOf(config);
  const maxPromptChars = positiveInt(
    config?.maxCardPromptChars ?? options.maxCardPromptChars,
    20000,
    { min: 100 }
  );
  const maxTitleChars = positiveInt(
    config?.filters?.maxTitleChars ?? options.maxTitleChars,
    DEFAULT_MAX_TITLE_CHARS,
    { min: 40 }
  );
  const defaultBudget = positiveInt(config?.defaultCardTokenBudget, 250000, { min: 1 });
  if (!isPlainObject(card) || typeof card.id !== 'string' || !CARD_ID_RE.test(card.id)) {
    return { ok: false, reason: 'invalid_card_id', children: [] };
  }
  const depthRaw = Number(card.split_depth);
  const depth = Number.isFinite(depthRaw) && depthRaw >= 0 ? Math.floor(depthRaw) : 0;
  if (depth >= t.maxSplitDepth) {
    return { ok: false, reason: 'max_split_depth', split_depth: depth, max_split_depth: t.maxSplitDepth, children: [] };
  }
  const requested = Number(card.token_budget);
  const parentBudget = Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : defaultBudget;
  const half = Math.floor(parentBudget / 2);
  if (!Number.isFinite(half) || half < t.minChildBudget) {
    return { ok: false, reason: 'min_child_budget', parent_budget: parentBudget, child_budget: half, min_child_budget: t.minChildBudget, children: [] };
  }
  const childBudget = Math.max(t.minChildBudget, half);
  const observedRaw = Number(options.observedInputTokens);
  const observedInputTokens = Number.isFinite(observedRaw) && observedRaw > 0 ? Math.floor(observedRaw) : 0;
  if (t.observedInputFloor && observedInputTokens > 0 && childBudget <= observedInputTokens) {
    return {
      ok: false,
      reason: 'child_budget_below_observed_input',
      parent_budget: parentBudget,
      child_budget: childBudget,
      observed_input_tokens: observedInputTokens,
      children: [],
    };
  }
  const count = t.splitCount;
  const base = splitBaseId(card.id, String(`-s${count}`).length);
  if (!base) return { ok: false, reason: 'invalid_card_id', children: [] };
  const parentTitle = typeof card.title === 'string' && card.title.trim() ? card.title : card.id;
  const parentPrompt = typeof card.prompt === 'string' ? card.prompt : '';
  if (!parentPrompt) return { ok: false, reason: 'invalid_prompt', children: [] };
  const children = [];
  for (let i = 1; i <= count; i += 1) {
    const id = `${base}-s${i}`;
    if (!CARD_ID_RE.test(id) || id.length > MAX_CHILD_ID_TOTAL) {
      return { ok: false, reason: 'invalid_card_id', children: [] };
    }
    const note = `\n\n[split part ${i}/${count} of ${card.id}; budget ${childBudget} tokens]`;
    if (note.length >= maxPromptChars) return { ok: false, reason: 'invalid_prompt', children: [] };
    const prompt = parentPrompt.slice(0, maxPromptChars - note.length) + note;
    const title = short(`${parentTitle} (part ${i}/${count})`, maxTitleChars);
    children.push({
      ...card,
      id,
      title,
      prompt,
      token_budget: childBudget,
      split_of: card.id,
      parent_id: card.id,
      split_depth: depth + 1,
      split_part: i,
      split_count: count,
    });
  }
  return {
    ok: true,
    source_card_id: card.id,
    parent_budget: parentBudget,
    child_budget: childBudget,
    split_depth: depth + 1,
    children,
  };
}

export function observedInputTokensFromResult(result) {
  if (!isPlainObject(result)) return 0;
  const candidates = [
    result?.tokens?.input,
    result?.tokens?.cumulative_input,
    result?.input_tokens,
    result?.cumulative_input_tokens,
    result?.usage?.input_tokens,
  ];
  for (const c of candidates) {
    const n = Number(c);
    if (Number.isFinite(n) && n > 0) return Math.floor(n);
  }
  return 0;
}

function sanitizeEvidence(raw, filters = {}) {
  const maxErrorChars = positiveInt(filters.maxErrorChars, DEFAULT_MAX_ERROR_CHARS, { min: 40 });
  const src = isPlainObject(raw) ? raw : {};
  const errors = (Array.isArray(src.errors) ? src.errors : [])
    .filter((e) => typeof e === 'string' && e.trim())
    .slice(0, MAX_EVIDENCE_ERRORS)
    .map((e) => short(e, maxErrorChars));
  const out = {
    classification: FAILURE_CLASSES.includes(src.classification) ? src.classification : 'error',
    attempts: positiveInt(src.attempts, 1, { min: 1, max: 100 }),
    max_attempts: positiveInt(src.max_attempts, 2, { min: 1, max: 10 }),
    errors,
    last_error: short(src.last_error ?? errors[errors.length - 1] ?? '', maxErrorChars),
    last_state: short(src.last_state ?? 'failed', 80),
    source_card_id: typeof src.source_card_id === 'string' && AUDIT_ID_RE.test(src.source_card_id) ? src.source_card_id : null,
    audit_ref: short(src.audit_ref ?? '', 200),
  };
  if (typeof src.last_failed_at === 'string') out.last_failed_at = short(src.last_failed_at, 40);
  if (typeof src.next_attempt_at === 'string') out.next_attempt_at = short(src.next_attempt_at, 40);
  if (Number.isFinite(Number(src.observed_input_tokens)) && Number(src.observed_input_tokens) > 0) {
    out.observed_input_tokens = Math.floor(Number(src.observed_input_tokens));
  }
  if (Number.isFinite(Number(src.child_budget)) && Number(src.child_budget) > 0) {
    out.child_budget = Math.floor(Number(src.child_budget));
  }
  // Timeout watchdog evidence (additive; only present when reported).
  if (typeof src.timeout_reason === 'string' && src.timeout_reason.trim()) {
    out.timeout_reason = short(src.timeout_reason, 40);
  }
  for (const key of ['elapsed_ms', 'limit_ms', 'total_limit_ms', 'stall_timeout_ms']) {
    const n = Number(src[key]);
    if (Number.isFinite(n) && n >= 0) out[key] = Math.floor(n);
  }
  for (const key of ['started_at', 'ended_at', 'last_progress_at', 'last_progress_kind']) {
    if (typeof src[key] === 'string' && src[key].trim()) out[key] = short(src[key], 60);
  }
  const prev = sanitizeAttemptSnapshot(src.previous_attempt);
  if (prev) out.previous_attempt = prev;
  if (typeof src.changed_since_previous === 'string' && src.changed_since_previous.trim()) {
    out.changed_since_previous = short(src.changed_since_previous, 300);
  } else if (isPlainObject(src.changed_since_previous) && typeof src.changed_since_previous.summary === 'string') {
    out.changed_since_previous = short(src.changed_since_previous.summary, 300);
  }
  return out;
}

function sanitizeAuditEntry(entry, filters = {}) {
  const maxErrorChars = positiveInt(filters.maxErrorChars, DEFAULT_MAX_ERROR_CHARS, { min: 40 });
  const src = isPlainObject(entry) ? entry : {};
  const at = typeof src.at === 'string' && Number.isFinite(Date.parse(src.at)) ? src.at : new Date().toISOString();
  const out = {
    at,
    event: short(src.event ?? 'event', 60),
    lane: typeof src.lane === 'string' && src.lane ? short(src.lane, 40) : null,
    card_id: typeof src.card_id === 'string' && AUDIT_ID_RE.test(src.card_id) ? src.card_id : null,
    source_card_id: typeof src.source_card_id === 'string' && AUDIT_ID_RE.test(src.source_card_id) ? src.source_card_id : null,
    classification: FAILURE_CLASSES.includes(src.classification) ? src.classification : null,
    attempt: Number.isFinite(Number(src.attempt)) && Number(src.attempt) >= 0 ? Math.floor(Number(src.attempt)) : null,
    status: src.status != null ? short(src.status, 60) : null,
    reason: src.reason != null ? short(src.reason, maxErrorChars) : null,
  };
  if (src.ref) out.ref = short(src.ref, 200);
  if (src.evidence && typeof src.evidence === 'object') out.evidence = sanitizeEvidence(src.evidence, filters);
  // Legacy-triage lineage fields (Card 14): resolving card link, split children
  // list and source version marker. Only emitted when supplied, so existing
  // runtime audit lines keep their exact shape.
  if (typeof src.resolved_by_card_id === 'string' && AUDIT_ID_RE.test(src.resolved_by_card_id)) {
    out.resolved_by_card_id = src.resolved_by_card_id;
  }
  if (Array.isArray(src.resolved_by_card_ids)) {
    const ids = src.resolved_by_card_ids
      .filter((id) => typeof id === 'string' && AUDIT_ID_RE.test(id))
      .slice(0, 10);
    if (ids.length > 0) out.resolved_by_card_ids = ids;
  }
  if (Array.isArray(src.children)) {
    const ids = src.children
      .filter((id) => typeof id === 'string' && AUDIT_ID_RE.test(id))
      .slice(0, 20);
    if (ids.length > 0) out.children = ids;
  }
  if (src.source_version === 'previous' || src.source_version === 'current') {
    out.source_version = src.source_version;
  }
  if (src.legacy === true) out.legacy = true;
  if (typeof src.retry_card_id === 'string' && AUDIT_ID_RE.test(src.retry_card_id)) {
    out.retry_card_id = src.retry_card_id;
  }
  return out;
}

export function auditRef(lane, cardId, event, at) {
  return short(`${lane ?? 'lane'}:${cardId ?? 'card'}:${event ?? 'event'}:${at ?? ''}`, 200);
}

function auditPath(bridgeDir) {
  return join(bridgeDir, FAILURE_AUDIT_FILE);
}

// Appends one sanitized JSON line to failure-audit.jsonl (append-only, capped
// line size, secrets redacted). Returns the sanitized entry or null when the
// bridge directory is invalid.
export function recordFailureAudit(bridgeDir, entry, options = {}) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return null;
  const sanitized = sanitizeAuditEntry(entry, options.filters || {});
  let line = redactSecrets(JSON.stringify(sanitized));
  if (line.length > MAX_AUDIT_LINE_CHARS) {
    const slim = { ...sanitized, reason: sanitized.reason ? short(sanitized.reason, 200) : null };
    if (slim.evidence) slim.evidence = { ...slim.evidence, errors: slim.evidence.errors.slice(0, 2) };
    line = redactSecrets(JSON.stringify(slim));
    if (line.length > MAX_AUDIT_LINE_CHARS) {
      const minimal = { ...slim };
      delete minimal.evidence;
      minimal.reason = minimal.reason ? short(minimal.reason, 80) : null;
      line = redactSecrets(JSON.stringify(minimal));
    }
  }
  try {
    const p = auditPath(bridgeDir);
    mkdirSync(dirname(p), { recursive: true });
    appendFileSync(p, line.slice(0, Math.max(200, MAX_AUDIT_LINE_CHARS)) + '\n');
  } catch {
    return null;
  }
  return sanitized;
}

// Reads failure-audit.jsonl safely (missing/malformed/oversized -> no data) and
// returns entries for a card id or its source lineage (source + children and
// retries that link to it via source_card_id).
export function readFailureAudit({ bridgeDir, cardId } = {}) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return [];
  const p = auditPath(bridgeDir);
  let text = '';
  try {
    if (!existsSync(p)) return [];
    const st = statSync(p);
    if (!st || !st.isFile() || st.size > MAX_AUDIT_BYTES) return [];
    text = readFileSync(p, 'utf8');
  } catch {
    return [];
  }
  const entries = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    try {
      const parsed = JSON.parse(line);
      if (isPlainObject(parsed)) entries.push(parsed);
    } catch {}
  }
  if (typeof cardId !== 'string' || !cardId) return entries;
  const ids = new Set([cardId]);
  for (const e of entries) {
    if (e.card_id === cardId || e.source_card_id === cardId) {
      if (typeof e.card_id === 'string' && AUDIT_ID_RE.test(e.card_id)) ids.add(e.card_id);
      if (typeof e.source_card_id === 'string' && AUDIT_ID_RE.test(e.source_card_id)) ids.add(e.source_card_id);
    }
  }
  return entries.filter((e) => ids.has(e.card_id) || ids.has(e.source_card_id));
}

export const getFailureAudit = readFailureAudit;

function needsMePath(bridgeDir) {
  return join(bridgeDir, NEEDS_ME_FILE);
}

function writeJsonAtomic(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  renameSync(tmp, path);
}

// Safely loads needs-me.json. Missing/malformed input yields `{items: []}`;
// invalid entries and duplicate ids are dropped.
export function loadNeedsMe(bridgeDir) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return { items: [] };
  const p = needsMePath(bridgeDir);
  let raw = null;
  try {
    if (!existsSync(p)) return { items: [] };
    const st = statSync(p);
    if (!st || !st.isFile() || st.size > MAX_AUDIT_BYTES) return { items: [] };
    raw = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return { items: [] };
  }
  if (!isPlainObject(raw) || !Array.isArray(raw.items)) return { items: [] };
  const items = [];
  const seen = new Set();
  for (const item of raw.items) {
    if (!isPlainObject(item)) continue;
    const id = typeof item.id === 'string' && AUDIT_ID_RE.test(item.id) ? item.id : null;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    items.push(item);
  }
  const out = { items };
  if (typeof raw.updated_at === 'string') out.updated_at = raw.updated_at;
  return out;
}

// Writes/updates one parked item in needs-me.json (deduped by card id, atomic,
// redacted/truncated, never includes the prompt).
export function parkCard({
  bridgeDir,
  lane,
  card,
  classification = 'error',
  evidence = {},
  reason = null,
  filters = {},
  now = null,
  audit_ref = null,
} = {}) {
  if (typeof bridgeDir !== 'string' || !bridgeDir.trim()) return null;
  const maxTitleChars = positiveInt(filters.maxTitleChars, DEFAULT_MAX_TITLE_CHARS, { min: 40 });
  const at = typeof now === 'string' && Number.isFinite(Date.parse(now))
    ? now
    : new Date(typeof now === 'number' ? now : Date.now()).toISOString();
  const cls = FAILURE_CLASSES.includes(classification) ? classification : 'error';
  const rawId = isPlainObject(card) && typeof card.id === 'string' ? card.id : 'invalid-card';
  const id = AUDIT_ID_RE.test(rawId) ? rawId : 'invalid-card';
  const safeEvidence = sanitizeEvidence({ ...evidence, classification: cls, audit_ref: audit_ref ?? evidence?.audit_ref ?? '' }, filters);
  const item = {
    id,
    card_id: id,
    lane: typeof lane === 'string' && lane ? short(lane, 40) : null,
    title: short(isPlainObject(card) && card.title != null ? card.title : id, maxTitleChars),
    classification: cls,
    status: 'parked',
    reason: short(reason ?? cls, 200),
    source_card_id: safeEvidence.source_card_id || id,
    evidence: safeEvidence,
    parked_at: at,
    updated_at: at,
  };
  if (audit_ref) item.audit_ref = short(audit_ref, 200);
  const existing = loadNeedsMe(bridgeDir).items.filter((it) => it.id !== id);
  existing.push(item);
  const items = existing.slice(-MAX_NEEDS_ME_ITEMS);
  writeJsonAtomic(needsMePath(bridgeDir), { items, updated_at: at });
  return item;
}

// Sanitizes the lane state `retries` map (malformed/oversized entries ignored).
export function sanitizeRetryState(raw) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw)) {
    if (count >= MAX_RETRIES) break;
    if (typeof key !== 'string' || !CARD_ID_RE.test(key) || !isPlainObject(value)) continue;
    const attempt = Number(value.attempt);
    if (!Number.isFinite(attempt) || attempt < 1 || attempt > 100) continue;
    const notBefore = typeof value.not_before === 'string' && Number.isFinite(Date.parse(value.not_before))
      ? value.not_before
      : null;
    const source = typeof value.source_card_id === 'string' && CARD_ID_RE.test(value.source_card_id)
      ? value.source_card_id
      : key;
    const entry = {
      attempt: Math.floor(attempt),
      not_before: notBefore,
      source_card_id: source,
      classification: FAILURE_CLASSES.includes(value.classification) ? value.classification : 'transient',
    };
    if (Number.isFinite(Number(value.max_attempts)) && Number(value.max_attempts) >= 1) {
      entry.max_attempts = Math.min(Math.floor(Number(value.max_attempts)), 10);
    }
    if (typeof value.updated_at === 'string' && Number.isFinite(Date.parse(value.updated_at))) {
      entry.updated_at = value.updated_at;
    }
    // Additive timeout/attempt metadata (kept only when valid, bounded).
    if (typeof value.timeout_reason === 'string' && value.timeout_reason.trim()) {
      entry.timeout_reason = short(value.timeout_reason, 40);
    }
    for (const numKey of ['elapsed_ms', 'limit_ms', 'total_limit_ms', 'stall_timeout_ms']) {
      const n = Number(value[numKey]);
      if (Number.isFinite(n) && n >= 0) entry[numKey] = Math.floor(n);
    }
    for (const strKey of ['started_at', 'ended_at', 'last_progress_at', 'last_progress_kind', 'changed_since_previous']) {
      if (typeof value[strKey] === 'string' && value[strKey].trim()) {
        entry[strKey] = short(value[strKey], strKey === 'changed_since_previous' ? 300 : 60);
      }
    }
    const prevAttempt = sanitizeAttemptSnapshot(value.previous_attempt ?? value.last_attempt);
    if (prevAttempt) entry.previous_attempt = prevAttempt;
    out[key] = entry;
    count += 1;
  }
  return out;
}

function rootSourceId(card, retryEntry = null) {
  if (retryEntry && typeof retryEntry.source_card_id === 'string' && CARD_ID_RE.test(retryEntry.source_card_id)) {
    return retryEntry.source_card_id;
  }
  if (!isPlainObject(card)) return null;
  let id = typeof card.id === 'string' ? card.id : null;
  if (!id) return null;
  let current = card;
  for (let i = 0; i < 10; i += 1) {
    const parent = typeof current.split_of === 'string'
      ? current.split_of
      : typeof current.parent_id === 'string' ? current.parent_id : null;
    if (!parent || parent === current.id || !CARD_ID_RE.test(parent)) break;
    id = parent;
    current = { id: parent };
  }
  return id;
}

function existingQueueIds(queueFile) {
  const ids = new Set();
  try {
    if (!queueFile || !existsSync(queueFile)) return ids;
    const q = JSON.parse(readFileSync(queueFile, 'utf8'));
    for (const c of Array.isArray(q?.cards) ? q.cards : []) {
      if (c && typeof c.id === 'string') ids.add(c.id);
    }
  } catch {}
  return ids;
}

function appendChildrenToQueue(queueFile, children) {
  if (!queueFile || !Array.isArray(children) || children.length === 0) return { added: [], skipped: [] };
  let queue = null;
  try {
    if (existsSync(queueFile)) queue = JSON.parse(readFileSync(queueFile, 'utf8'));
  } catch {
    queue = null;
  }
  if (!isPlainObject(queue)) queue = {};
  if (!Array.isArray(queue.cards)) queue.cards = [];
  const existing = new Set();
  for (const c of queue.cards) if (c && typeof c.id === 'string') existing.add(c.id);
  const added = [];
  const skipped = [];
  for (const child of children) {
    if (!child || typeof child.id !== 'string' || existing.has(child.id)) {
      if (child && typeof child.id === 'string') skipped.push(child.id);
      continue;
    }
    existing.add(child.id);
    queue.cards.push(child);
    added.push(child.id);
  }
  if (added.length > 0) writeJsonAtomic(queueFile, queue);
  return { added, skipped };
}

// Main triage decision + side effects for one failed card result.
// Mutates `state.retries` (caller persists it) and writes audit/needs-me/queue
// artifacts. Returns `{classification, action, state, triage, ...}` where
// action is `retry` | `split` | `park` | `noop`.
export function triageFailure({
  card,
  result,
  lane,
  bridgeDir,
  config = {},
  state = null,
  queueFile = null,
  filters = {},
  now: nowInput = Date.now(),
  stopped = false,
} = {}) {
  const t = triageBlockOf(config);
  const laneName = typeof lane === 'string' ? lane : lane?.name ?? null;
  const classification = classifyCardFailure(result);
  if (!t.enabled) {
    return { classification: null, action: 'noop', state: result?.state ?? null, triage: null };
  }
  if (stopped) {
    return { classification, action: 'noop', state: result?.state ?? null, triage: { classification, status: 'stopped' }, stopped: true };
  }
  const maxErrorChars = positiveInt(filters.maxErrorChars, DEFAULT_MAX_ERROR_CHARS, { min: 40 });
  const nowMs = typeof nowInput === 'number' ? nowInput : Date.parse(nowInput);
  const ms = Number.isFinite(nowMs) ? nowMs : Date.now();
  const at = new Date(ms).toISOString();
  const retries = isPlainObject(state) ? (isPlainObject(state.retries) ? state.retries : (state.retries = {})) : null;
  const retryEntry = retries && isPlainObject(retries[card?.id]) ? retries[card.id] : null;
  const attemptRaw = retryEntry ? Number(retryEntry.attempt) : 1;
  const attempt = Number.isFinite(attemptRaw) && attemptRaw >= 1 ? Math.floor(attemptRaw) : 1;
  const maxAttempts = t.maxAttempts;
  const sourceId = rootSourceId(card, retryEntry) || (typeof card?.id === 'string' ? card.id : null);
  const lastError = short(
    result?.error ?? (result?.state ? `state=${result.state}` : `classification=${classification}`),
    maxErrorChars
  );
  const timeoutInfo = isPlainObject(result?.timeout) ? result.timeout : null;
  const currentAttempt = timeoutInfo ? sanitizeAttemptSnapshot({
    attempt,
    started_at: timeoutInfo.started_at,
    ended_at: timeoutInfo.ended_at,
    elapsed_ms: timeoutInfo.elapsed_ms,
    limit_ms: timeoutInfo.limit_ms,
    total_limit_ms: timeoutInfo.total_limit_ms ?? timeoutInfo.limit_ms,
    stall_timeout_ms: timeoutInfo.stall_timeout_ms,
    reason: timeoutInfo.reason,
    last_progress_at: timeoutInfo.last_progress_at,
    last_progress_kind: timeoutInfo.last_progress_kind,
    state: 'timeout',
    error: lastError,
  }) : null;
  const timeoutEvidence = () => {
    if (!timeoutInfo) return {};
    const since = timeoutInfo.since_previous;
    return {
      timeout_reason: typeof timeoutInfo.reason === 'string' ? timeoutInfo.reason : 'timeout',
      elapsed_ms: timeoutInfo.elapsed_ms,
      limit_ms: timeoutInfo.limit_ms,
      total_limit_ms: timeoutInfo.total_limit_ms,
      stall_timeout_ms: timeoutInfo.stall_timeout_ms,
      started_at: timeoutInfo.started_at,
      ended_at: timeoutInfo.ended_at,
      last_progress_at: timeoutInfo.last_progress_at,
      last_progress_kind: timeoutInfo.last_progress_kind,
      previous_attempt: timeoutInfo.previous_attempt ?? retryEntry?.previous_attempt ?? null,
      changed_since_previous: isPlainObject(since)
        ? since.summary
        : (typeof since === 'string' ? since : retryEntry?.changed_since_previous ?? null),
    };
  };
  const baseEvidence = (ref) => sanitizeEvidence({
    classification,
    attempts: attempt,
    max_attempts: maxAttempts,
    errors: [lastError],
    last_error: lastError,
    last_state: result?.state ?? 'failed',
    source_card_id: sourceId,
    audit_ref: ref,
    last_failed_at: at,
    ...timeoutEvidence(),
  }, filters);

  // Transient before max attempts: schedule a delayed retry, same card stays
  // pending and is not run before not_before.
  if (classification === 'transient' && attempt < maxAttempts) {
    const retryDelayMs = t.retryDelayMs;
    const notBefore = new Date(ms + retryDelayMs).toISOString();
    if (retries) {
      const retryEntryOut = {
        attempt: attempt + 1,
        max_attempts: maxAttempts,
        not_before: notBefore,
        source_card_id: sourceId,
        classification: 'transient',
        updated_at: at,
      };
      if (timeoutInfo) {
        retryEntryOut.timeout_reason = typeof timeoutInfo.reason === 'string' ? timeoutInfo.reason : 'timeout';
        for (const numKey of ['elapsed_ms', 'limit_ms', 'total_limit_ms', 'stall_timeout_ms']) {
          const n = Number(timeoutInfo[numKey]);
          if (Number.isFinite(n) && n >= 0) retryEntryOut[numKey] = Math.floor(n);
        }
        for (const strKey of ['started_at', 'ended_at', 'last_progress_at', 'last_progress_kind']) {
          if (typeof timeoutInfo[strKey] === 'string' && timeoutInfo[strKey].trim()) {
            retryEntryOut[strKey] = short(timeoutInfo[strKey], 60);
          }
        }
        if (currentAttempt) retryEntryOut.previous_attempt = currentAttempt;
        if (isPlainObject(timeoutInfo.since_previous) && typeof timeoutInfo.since_previous.summary === 'string') {
          retryEntryOut.changed_since_previous = short(timeoutInfo.since_previous.summary, 300);
        }
      }
      retries[card.id] = retryEntryOut;
    }
    const ref = auditRef(laneName, card.id, 'retried', at);
    const evidence = { ...baseEvidence(ref), next_attempt_at: notBefore };
    recordFailureAudit(bridgeDir, {
      at,
      event: 'retried',
      lane: laneName,
      card_id: card.id,
      source_card_id: sourceId,
      classification,
      attempt: attempt + 1,
      status: 'retrying',
      reason: lastError,
      ref,
      evidence,
    }, { filters });
    return {
      classification,
      action: 'retry',
      state: 'retrying',
      retry: { attempt: attempt + 1, not_before: notBefore },
      triage: {
        classification: 'transient',
        status: 'retrying',
        attempt: attempt + 1,
        max_attempts: maxAttempts,
        next_attempt_at: notBefore,
        source_card_id: sourceId,
        audit_ref: ref,
        ...(timeoutInfo ? {
          timeout: {
            reason: typeof timeoutInfo.reason === 'string' ? timeoutInfo.reason : 'timeout',
            elapsed_ms: Number.isFinite(Number(timeoutInfo.elapsed_ms)) ? Math.floor(Number(timeoutInfo.elapsed_ms)) : null,
            limit_ms: Number.isFinite(Number(timeoutInfo.limit_ms)) ? Math.floor(Number(timeoutInfo.limit_ms)) : null,
            previous_attempt: currentAttempt,
            changed_since_previous: isPlainObject(timeoutInfo.since_previous)
              ? timeoutInfo.since_previous.summary
              : (timeoutInfo.since_previous ?? null),
          },
        } : {}),
      },
    };
  }

  // Budget: split deterministically, or park with evidence when floors hit.
  let splitInfo = null;
  if (classification === 'budget') {
    const observedInputTokens = t.observedInputFloor ? observedInputTokensFromResult(result) : 0;
    splitInfo = splitBudgetCard(card, config, { filters, observedInputTokens });
    if (splitInfo.ok) {
      const appended = appendChildrenToQueue(queueFile, splitInfo.children);
      const childIds = splitInfo.children.map((c) => c.id);
      const ref = auditRef(laneName, card.id, 'split', at);
      recordFailureAudit(bridgeDir, {
        at,
        event: 'split',
        lane: laneName,
        card_id: card.id,
        source_card_id: sourceId,
        classification: 'budget',
        attempt,
        status: 'requeued-split',
        reason: 'budget-split',
        ref,
      }, { filters });
      for (const child of splitInfo.children) {
        recordFailureAudit(bridgeDir, {
          at,
          event: 'split-child',
          lane: laneName,
          card_id: child.id,
          source_card_id: sourceId,
          classification: 'budget',
          attempt,
          status: 'requeued',
          reason: `split-child budget=${splitInfo.child_budget}`,
          ref: auditRef(laneName, child.id, 'split-child', at),
        }, { filters });
      }
      if (retries && retries[card.id]) delete retries[card.id];
      return {
        classification,
        action: 'split',
        state: 'requeued-split',
        children: splitInfo.children,
        appended: appended.added,
        triage: {
          classification: 'budget',
          status: 'requeued-split',
          attempt,
          max_attempts: maxAttempts,
          source_card_id: sourceId,
          children: childIds,
          child_budget: splitInfo.child_budget,
          split_depth: splitInfo.split_depth,
          audit_ref: ref,
        },
      };
    }
  }

  // Park (decision, error, transient at maxAttempts, budget floor/depth).
  let reason;
  if (classification === 'decision') {
    const stateText = typeof result?.state === 'string' ? result.state.toLowerCase() : '';
    const errorText = typeof result?.error === 'string' ? result.error.toLowerCase() : '';
    if (/needs-decision/.test(stateText) || /needs-decision/.test(errorText)) reason = 'needs-decision';
    else if (/decision-required/.test(stateText) || /decision-required/.test(errorText)) reason = 'decision-required';
    else reason = stateText && /decision/.test(stateText) ? short(result.state, 80) : 'decision-required';
  } else if (classification === 'transient') {
    reason = 'max-attempts';
  } else if (classification === 'budget') {
    reason = splitInfo?.reason || 'budget-split-blocked';
  } else {
    reason = 'error';
  }
  const ref = auditRef(laneName, card.id, 'parked', at);
  const evidence = baseEvidence(ref);
  if (classification === 'budget' && splitInfo && !splitInfo.ok) {
    if (splitInfo.observed_input_tokens) evidence.observed_input_tokens = splitInfo.observed_input_tokens;
    if (splitInfo.child_budget) evidence.child_budget = splitInfo.child_budget;
  }
  recordFailureAudit(bridgeDir, {
    at,
    event: 'parked',
    lane: laneName,
    card_id: card.id,
    source_card_id: sourceId,
    classification,
    attempt,
    status: 'parked',
    reason,
    ref,
    evidence,
  }, { filters });
  const item = parkCard({
    bridgeDir,
    lane: laneName,
    card,
    classification,
    reason,
    evidence,
    filters,
    now: at,
    audit_ref: ref,
  });
  if (retries && retries[card.id]) delete retries[card.id];
  return {
    classification,
    action: 'park',
    state: 'parked',
    evidence,
    item,
    triage: {
      classification,
      status: 'parked',
      attempt,
      max_attempts: maxAttempts,
      source_card_id: sourceId,
      reason,
      evidence,
      audit_ref: ref,
    },
  };
}
