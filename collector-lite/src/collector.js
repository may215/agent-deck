// Agent Deck collector-lite — standalone, read-only, zero-dependency collector.
// Reads one data root where each direct safe-name child directory is a project.
// Only fixed safe basenames are read; raw cards/status/report objects are never
// spread or passed through, all strings are redacted and ids are namespaced per
// project so two projects can never collide or shadow each other.
import { readFile, readdir, lstat, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { evaluateGuard, loadGuardConfig, normalizeHolidays } from './guard.js';

export const CONTRACT_VERSION = '1.0.0';
export const COLLECTOR_LITE_VERSION = '1.0.0';
export const MAX_JSON_BYTES = 2 * 1024 * 1024;
export const LANES = Object.freeze(['main', 'side']);

export const PROJECT_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,30}$/;

const SECRET_PATTERNS = [
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(github_pat_[A-Za-z0-9_]{10,})\b/g,
  /\b(gh[opusr]_[A-Za-z0-9]{10,})\b/g,
  /\b(AKIA[0-9A-Z]{16})\b/g,
  /\b(AIza[0-9A-Za-z_-]{20,})\b/g,
  /\b(glpat-[A-Za-z0-9_-]{10,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\b(tskey-[A-Za-z0-9_-]{10,})\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\b[A-Za-z0-9_-]*(?:api[_-]?key|password|passwd|secret|token)\s*[:=]\s*\S+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/-]{6,}=*/g,
  /(\bhttps?:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*/g,
];

const SECRET_KEY_RE = /secret|password|passwd|api[_-]?key|authorization|cookie|credential/i;
const SECRET_EXACT_RE = /^(token|bearer|(access|refresh|auth|id)[_-]?token)$/i;

function isSecretKey(key) {
  if (typeof key !== 'string') return true;
  if (SECRET_EXACT_RE.test(key)) return true;
  if (SECRET_KEY_RE.test(key)) return true;
  return ['__proto__', 'constructor', 'prototype'].includes(key);
}

function normalizeSecrets(extraSecrets, token) {
  const raw = [];
  if (typeof token === 'string' && token.length > 0) raw.push(token);
  if (Array.isArray(extraSecrets)) raw.push(...extraSecrets);
  else if (typeof extraSecrets === 'string') raw.push(extraSecrets);
  return raw.filter((s) => typeof s === 'string' && s.length > 0).sort((a, b) => b.length - a.length);
}

export function redact(text, extraSecrets = []) {
  if (typeof text !== 'string') return text;
  let out = text;
  const secrets = Array.isArray(extraSecrets) ? extraSecrets : [extraSecrets];
  for (const secret of [...secrets].filter((s) => typeof s === 'string' && s.length > 0).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join('[redacted]');
  }
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

function sanitizeString(value, secrets, max = 4000) {
  if (typeof value !== 'string') return null;
  const cleaned = redact(value, secrets).replace(/\u0000/g, '');
  return cleaned.length > max ? cleaned.slice(0, max) : cleaned;
}

function finiteNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return null;
}

function toIso(value, secrets) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const d = new Date(value);
    if (Number.isFinite(d.getTime())) return d.toISOString();
    return null;
  }
  if (typeof value === 'string' && value) {
    return sanitizeString(value, secrets, 64);
  }
  return null;
}

function deepSanitize(value, secrets, depth = 0) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return sanitizeString(value, secrets, 2000);
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'boolean') return value;
  if (depth >= 3) return null;
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => deepSanitize(item, secrets, depth + 1));
  }
  if (typeof value === 'object') {
    const out = {};
    const keys = Object.keys(value).slice(0, 50);
    for (const key of keys) {
      if (isSecretKey(key)) continue;
      out[key] = deepSanitize(value[key], secrets, depth + 1);
    }
    return out;
  }
  return null;
}

export function normalizeProjects(value) {
  let list = [];
  if (typeof value === 'string') list = value.split(',');
  else if (Array.isArray(value)) list = value;
  else return [];
  const out = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const name = item.trim();
    if (!PROJECT_NAME_RE.test(name)) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

function classifyFailure(value) {
  if (typeof value !== 'string') return null;
  const norm = value.trim().toLowerCase();
  if (!norm) return null;
  if (norm === 'done' || norm === 'succeeded' || norm === 'completed' || norm === 'ok') return null;
  if (norm.includes('budget') || norm.includes('quota')) return 'budget';
  if (norm.includes('error') || norm.includes('crash')) return 'error';
  if (norm.includes('fail') || norm.includes('timeout') || norm.includes('stop')
    || norm.includes('abort') || norm.includes('cancel') || norm.includes('reject')) return 'failed';
  return null;
}

function laneOrNull(value) {
  return value === 'main' || value === 'side' ? value : null;
}

function entryLane(rawLane, fallback) {
  if (rawLane !== undefined && rawLane !== null && rawLane !== '') return laneOrNull(rawLane);
  return laneOrNull(fallback);
}

function reportLaneFromFile(fileName) {
  if (fileName.startsWith('main-')) return 'main';
  if (fileName.startsWith('side-')) return 'side';
  return null;
}

function rawIdOf(value) {
  if (typeof value === 'string' && value.trim()) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function modelLabel(model, secrets) {
  if (model && typeof model === 'object' && !Array.isArray(model)) {
    const provider = typeof model.providerID === 'string' ? model.providerID : '';
    const id = typeof model.id === 'string' ? model.id : '';
    const label = [provider, id].filter(Boolean).join('/');
    return label ? sanitizeString(label, secrets, 160) : null;
  }
  if (typeof model === 'string' && model) return sanitizeString(model, secrets, 160);
  return null;
}

function modelVariantOf(model, secrets) {
  if (model && typeof model === 'object' && !Array.isArray(model) && typeof model.variant === 'string' && model.variant) {
    return sanitizeString(model.variant, secrets, 80);
  }
  return null;
}

function normalizeModelSwitches(raw, secrets) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw.modelSwitches ?? raw.modelHistory;
  if (!Array.isArray(candidate)) return null;
  const switches = [];
  for (const entry of candidate) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const atSource = entry.at ?? entry.time ?? null;
    const at = typeof atSource === 'number' && Number.isFinite(atSource)
      ? String(atSource)
      : typeof atSource === 'string' && atSource ? sanitizeString(atSource, secrets, 80) : null;
    const from = typeof entry.from === 'string' ? sanitizeString(entry.from, secrets, 120) : null;
    const to = typeof entry.to === 'string' ? sanitizeString(entry.to, secrets, 120) : null;
    switches.push({ at, from, to });
  }
  return switches;
}

function normalizeBudget(raw, secrets) {
  let budget = null;
  if (raw.budget && typeof raw.budget === 'object' && !Array.isArray(raw.budget)) {
    budget = {
      maxMinutes: finiteNumber(raw.budget.maxMinutes),
      maxTokens: finiteNumber(raw.budget.maxTokens),
    };
  } else if (raw.token_budget != null || raw.timeout_minutes != null) {
    budget = {
      maxMinutes: finiteNumber(raw.timeout_minutes),
      maxTokens: finiteNumber(raw.token_budget),
    };
  }
  return budget ? deepSanitize(budget, secrets) : null;
}

function summarizeOutbox(raw, secrets) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  return {
    lane: laneOrNull(raw.lane),
    queueId: sanitizeString(raw.queue_id ?? raw.queueId, secrets, 120) ?? null,
    id: rawIdOf(raw.id) ? sanitizeString(rawIdOf(raw.id), secrets, 120) : null,
    state: sanitizeString(raw.state, secrets, 40) ?? null,
    updatedAt: toIso(raw.updated_at ?? raw.updatedAt, secrets),
    results: Array.isArray(raw.results) ? raw.results.length : null,
    waiting: Array.isArray(raw.waiting) ? raw.waiting.length : null,
  };
}

function summarizeState(raw) {
  if (!raw || typeof raw !== 'object') return { processed: 0, rejected: 0 };
  return {
    processed: Array.isArray(raw.processed) ? raw.processed.length : 0,
    rejected: Array.isArray(raw.rejected) ? raw.rejected.length : 0,
  };
}

function cardIdFromResult(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    return String(entry.cardId ?? entry.card_id ?? entry.id ?? '');
  }
  return '';
}

// Outbox status mapping: queue-outbox results -> done; current outbox id -> running; else waiting.
export function applyOutboxStatuses(cards, outbox, currentOutbox = null) {
  const results = Array.isArray(outbox?.results) ? outbox.results : [];
  const doneIds = new Set(results.map(cardIdFromResult).filter(Boolean));
  const runningId = currentOutbox && typeof currentOutbox === 'object' && !Array.isArray(currentOutbox)
    ? String(currentOutbox.id ?? currentOutbox.card_id ?? '')
    : '';
  return cards.map((card) => {
    const rawId = card && typeof card === 'object' ? String(card.id ?? '') : '';
    const status = card && typeof card === 'object' && ['waiting', 'running', 'parked', 'done'].includes(card.status)
      ? card.status
      : doneIds.has(rawId)
        ? 'done'
        : runningId && rawId === runningId
          ? 'running'
          : 'waiting';
    return { raw: card, status };
  });
}

export function deriveCounts(cards) {
  const counts = { waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: cards.length };
  for (const card of cards) {
    if (card.status === 'waiting') counts.waiting += 1;
    else if (card.status === 'running') counts.running += 1;
    else if (card.status === 'parked') counts.parked += 1;
    else if (card.status === 'done') counts.doneToday += 1;
  }
  return counts;
}

export function deriveTotals(cards) {
  const totals = { tokensToday: 0, costTodayUsd: 0, completedToday: 0 };
  for (const card of cards) {
    totals.tokensToday += Number(card.tokens) || 0;
    totals.costTodayUsd += Number(card.costUsd) || 0;
    if (card.status === 'done') totals.completedToday += 1;
  }
  totals.costTodayUsd = Math.round(totals.costTodayUsd * 100) / 100;
  totals.costPerCompletedCardUsd = totals.completedToday > 0
    ? Math.round((totals.costTodayUsd / totals.completedToday) * 100) / 100
    : null;
  return totals;
}

async function lstatSafe(path) {
  try {
    return await lstat(path);
  } catch {
    return null;
  }
}

async function readRegularJson(filePath, baseReal, secrets) {
  const st = await lstatSafe(filePath);
  if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_JSON_BYTES) return null;
  const real = await realpath(filePath).catch(() => null);
  if (!real || !(real === baseReal || real.startsWith(baseReal + sep))) return null;
  try {
    const parsed = JSON.parse(await readFile(filePath, 'utf8'));
    return parsed;
  } catch {
    return null;
  }
}

async function hasRegularFile(filePath, baseReal) {
  const st = await lstatSafe(filePath);
  if (!st || !st.isFile() || st.isSymbolicLink()) return false;
  const real = await realpath(filePath).catch(() => null);
  return Boolean(real && real.startsWith(baseReal + sep));
}

async function safeSubdir(baseReal, name) {
  const path = join(baseReal, name);
  const st = await lstatSafe(path);
  if (!st || !st.isDirectory() || st.isSymbolicLink()) return null;
  const real = await realpath(path).catch(() => null);
  if (!real || real !== join(baseReal, name)) return null;
  return real;
}

async function readFirstJson(baseReal, files, secrets) {
  for (const file of files) {
    const raw = await readRegularJson(join(baseReal, file), baseReal, secrets);
    if (raw != null) return raw;
  }
  return null;
}

async function readFirstJsonNamed(baseReal, files, secrets) {
  for (const file of files) {
    const raw = await readRegularJson(join(baseReal, file), baseReal, secrets);
    if (raw != null) return { file, raw };
  }
  return { file: null, raw: null };
}

async function readLaneQueue(baseReal, lane, secrets) {
  const files = lane === 'main' ? ['queue-main.json', 'queue.json'] : ['queue-side.json'];
  const loaded = [];
  for (const file of files) {
    const path = join(baseReal, file);
    const st = await lstatSafe(path);
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > MAX_JSON_BYTES) continue;
    const raw = await readRegularJson(path, baseReal, secrets);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    loaded.push({ mtime: st.mtimeMs ?? 0, queue: raw });
  }
  if (loaded.length === 0) return { queueId: null, cards: [] };
  const withId = loaded.filter((f) => typeof f.queue.queue_id === 'string' && f.queue.queue_id);
  withId.sort((a, b) => b.mtime - a.mtime);
  const queueId = withId[0] ? sanitizeString(withId[0].queue.queue_id, secrets, 120) : null;
  const cards = [];
  const seen = new Set();
  for (const { queue } of loaded) {
    if (!Array.isArray(queue.cards)) continue;
    for (const card of queue.cards) {
      if (!card || typeof card !== 'object' || Array.isArray(card)) continue;
      const rawId = rawIdOf(card.id);
      if (!rawId) continue;
      if (seen.has(rawId)) continue;
      seen.add(rawId);
      cards.push({ rawId, card });
    }
  }
  return { queueId, cards };
}

async function detectStop(baseReal, files) {
  for (const file of files) {
    if (await hasRegularFile(join(baseReal, file), baseReal)) return { present: true, source: file };
  }
  return { present: false, source: null };
}

function normalizeRawCard(entry, lane, project, secrets, status) {
  const { rawId, card } = entry;
  const rawLane = card.lane !== undefined && card.lane !== null && card.lane !== '' ? laneOrNull(card.lane) : lane;
  const sourceId = sanitizeString(rawId, secrets, 120);
  const titleSource = typeof card.title === 'string' && card.title ? card.title : rawId;
  const tokens = Array.isArray(card.tokens) ? null : finiteNumber(card.tokens);
  return {
    id: `${project}:${sourceId}`,
    sourceId,
    project,
    lane: rawLane,
    title: sanitizeString(titleSource, secrets, 500) ?? '',
    prompt: typeof card.prompt === 'string' ? sanitizeString(card.prompt, secrets, 4000) : null,
    report: typeof card.report === 'string' ? sanitizeString(card.report, secrets, 1000) : null,
    status,
    model: modelLabel(card.model, secrets),
    modelVariant: modelVariantOf(card.model, secrets),
    modelSwitches: normalizeModelSwitches(card, secrets),
    budget: normalizeBudget(card, secrets),
    tokens,
    costUsd: finiteNumber(card.costUsd ?? card.cost),
    verified: card.verified === true ? true : card.verified === false ? false : null,
    updatedAt: toIso(card.updatedAt ?? card.updated_at, secrets),
    lastActivityAt: toIso(card.lastActivityAt ?? card.last_activity_at ?? card.updatedAt ?? card.updated_at, secrets),
    createdAt: toIso(card.createdAt ?? card.created_at ?? card.started_at, secrets),
    startedAt: toIso(card.startedAt, secrets),
    elapsedMinutes: finiteNumber(card.elapsedMinutes),
    currentStep: typeof card.currentStep === 'string' ? sanitizeString(card.currentStep, secrets, 300) : null,
    stopCondition: typeof card.stopCondition === 'string' ? sanitizeString(card.stopCondition, secrets, 500) : null,
    decisionPrompt: typeof card.decisionPrompt === 'string' ? sanitizeString(card.decisionPrompt, secrets, 2000) : null,
    sessionId: rawIdOf(card.sessionId) ? sanitizeString(rawIdOf(card.sessionId), secrets, 120) : null,
    priority: finiteNumber(card.priority),
    agent: typeof card.agent === 'string' ? sanitizeString(card.agent, secrets, 80) : null,
  };
}

function reportFailureFromJson(raw, fileName, project, secrets) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const stateKind = classifyFailure(raw.state);
  const outcomeKind = classifyFailure(raw.outcome);
  const kind = stateKind ?? outcomeKind;
  if (!kind) return null;
  const fileNameLane = reportLaneFromFile(fileName);
  const withoutExt = fileName.replace(/\.(json|md)$/i, '');
  const baseId = fileNameLane && withoutExt.startsWith(`${fileNameLane}-`)
    ? withoutExt.slice(fileNameLane.length + 1)
    : withoutExt;
  const cardIdRaw = rawIdOf(raw.id) ?? rawIdOf(raw.card_id) ?? baseId;
  const cardIdSafe = sanitizeString(cardIdRaw, secrets, 120) ?? '[redacted]';
  const lane = entryLane(raw.lane, fileNameLane);
  const reasonRaw = stateKind ? raw.state : raw.outcome;
  return {
    rawId: cardIdSafe,
    sourceId: cardIdSafe,
    project,
    title: sanitizeString(typeof raw.title === 'string' ? raw.title : cardIdSafe, secrets, 300) ?? cardIdSafe,
    lane,
    kind,
    reason: sanitizeString(String(reasonRaw ?? kind), secrets, 300) ?? kind,
    source: 'report',
    occurredAt: toIso(raw.updated_at ?? raw.finished_at ?? raw.started_at, secrets),
    reportFile: sanitizeString(fileName, secrets, 120),
  };
}

function outboxFailureEntries(raw, spec, project, laneNames, secrets) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  const entries = [];
  const push = (item, fallbackLane) => {
    if (!item.kind) return;
    const rawIdRaw = rawIdOf(item.cardId);
    if (!rawIdRaw) return;
    const rawId = sanitizeString(rawIdRaw, secrets, 120) ?? '[redacted]';
    entries.push({
      rawId,
      sourceId: rawId,
      project,
      title: sanitizeString(typeof item.title === 'string' ? item.title : rawId, secrets, 300) ?? rawId,
      lane: entryLane(item.lane, fallbackLane),
      kind: item.kind,
      reason: sanitizeString(String(item.reason ?? item.kind), secrets, 300) ?? item.kind,
      source: 'outbox',
      occurredAt: toIso(item.occurredAt ?? raw.updated_at ?? raw.updatedAt, secrets),
      reportFile: spec.file,
    });
  };
  const lane = entryLane(raw.lane, spec.lane);
  if (spec.kind === 'current') {
    const stateKind = classifyFailure(raw.state);
    const outcomeKind = classifyFailure(raw.outcome);
    const errorKind = classifyFailure(raw.error);
    const kind = stateKind ?? outcomeKind ?? errorKind;
    if (kind) {
      push({
        cardId: raw.id ?? raw.card_id ?? spec.file,
        title: raw.title,
        lane: raw.lane,
        kind,
        reason: stateKind ? raw.state : outcomeKind ? raw.outcome : raw.error,
        occurredAt: raw.finished_at ?? raw.updated_at ?? raw.started_at,
      }, spec.lane);
    }
  } else {
    const queueKind = classifyFailure(raw.state) ?? classifyFailure(raw.outcome);
    if (queueKind) {
      push({
        cardId: raw.id ?? raw.queue_id ?? spec.file,
        title: raw.title,
        lane: raw.lane,
        kind: queueKind,
        reason: classifyFailure(raw.state) ? raw.state : raw.outcome,
      }, spec.lane);
    }
    const results = Array.isArray(raw.results) ? raw.results : [];
    for (const item of results) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const stateKind = classifyFailure(item.state);
      const outcomeKind = classifyFailure(item.outcome);
      const errorKind = classifyFailure(item.error);
      const kind = stateKind ?? outcomeKind ?? errorKind;
      if (!kind) continue;
      const rawId = rawIdOf(item.id) ?? rawIdOf(item.card_id) ?? rawIdOf(item.cardId) ?? rawIdOf(item.title);
      if (!rawId) continue;
      push({
        cardId: rawId,
        title: item.title,
        lane: item.lane ?? lane,
        kind,
        reason: stateKind ? item.state : outcomeKind ? item.outcome : item.error,
        occurredAt: item.finished_at ?? item.updated_at ?? item.updatedAt,
      }, spec.lane);
    }
  }
  return entries;
}

function dedupeFailures(entries) {
  const byId = new Map();
  const keep = (entry) => {
    const existing = byId.get(entry.rawId);
    if (!existing) {
      byId.set(entry.rawId, entry);
      return;
    }
    const score = (e) => (e.source === 'report' ? 2 : 1) + (e.lane ? 1 : 0);
    const existingScore = score(existing);
    const nextScore = score(entry);
    if (nextScore > existingScore) byId.set(entry.rawId, entry);
    else if (nextScore === existingScore && String(entry.occurredAt ?? '') > String(existing.occurredAt ?? '')) {
      byId.set(entry.rawId, entry);
    }
  };
  for (const entry of entries) keep(entry);
  return [...byId.values()];
}

function finalizeFailure(entry, project) {
  const safeSourceId = sanitizeString(String(entry.sourceId ?? ''), [], 120) || '[redacted]';
  const nsId = `${project}:${safeSourceId}`;
  return {
    id: nsId,
    sourceId: safeSourceId,
    cardId: nsId,
    project,
    title: entry.title,
    lane: entry.lane,
    kind: entry.kind,
    reason: entry.reason,
    source: entry.source,
    occurredAt: entry.occurredAt,
    reportFile: entry.reportFile,
  };
}

async function readReports(baseReal, project, secrets) {
  const counts = { total: 0, main: 0, side: 0, unlabeled: 0 };
  const reportFailures = [];
  const reportsReal = await safeSubdir(baseReal, 'reports');
  if (!reportsReal) return { counts, reportFailures };
  let entries;
  try {
    entries = await readdir(reportsReal, { withFileTypes: true });
  } catch {
    return { counts, reportFailures };
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const ent of entries) {
    const name = ent.name;
    const isJson = name.endsWith('.json');
    const isMd = name.endsWith('.md');
    if (!isJson && !isMd) continue;
    const path = join(reportsReal, name);
    const st = await lstatSafe(path);
    if (!st || !st.isFile() || st.isSymbolicLink()) continue;
    const real = await realpath(path).catch(() => null);
    if (!real || !real.startsWith(reportsReal + sep)) continue;
    if (isJson && st.size > MAX_JSON_BYTES) continue;
    let parsedJson = null;
    if (isJson) {
      try {
        parsedJson = JSON.parse(await readFile(path, 'utf8'));
      } catch {
        continue; // malformed JSON report is skipped entirely
      }
      if (parsedJson === null || typeof parsedJson !== 'object') continue;
    }
    const lane = reportLaneFromFile(name);
    counts.total += 1;
    if (lane) counts[lane] += 1;
    else counts.unlabeled += 1;
    if (isJson) {
      const failure = reportFailureFromJson(parsedJson, name, project, secrets);
      if (failure) reportFailures.push(failure);
    }
  }
  return { counts, reportFailures };
}

function extractSessions(status) {
  const sessions = status && typeof status === 'object' ? status.sessions : null;
  if (Array.isArray(sessions)) return sessions;
  if (sessions && typeof sessions === 'object' && Array.isArray(sessions.data)) return sessions.data;
  return [];
}

function extractActive(status) {
  const active = status && typeof status === 'object' ? status.active : null;
  if (active && typeof active === 'object' && active.data && typeof active.data === 'object' && !Array.isArray(active.data)) {
    return active.data;
  }
  return null;
}

function normalizeSession(raw, active, project, secrets) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rawId = rawIdOf(raw.id);
  if (!rawId) return null;
  const sourceId = sanitizeString(rawId, secrets, 120);
  const tokensRaw = raw.tokens && typeof raw.tokens === 'object' && !Array.isArray(raw.tokens) ? raw.tokens : {};
  const cacheRaw = tokensRaw.cache && typeof tokensRaw.cache === 'object' && !Array.isArray(tokensRaw.cache) ? tokensRaw.cache : {};
  const activeType = active && active[rawId] && typeof active[rawId] === 'object' ? active[rawId].type : null;
  const isBusy = activeType === 'running' || activeType === 'retry';
  const input = finiteNumber(tokensRaw.input);
  const output = finiteNumber(tokensRaw.output);
  const reasoning = finiteNumber(tokensRaw.reasoning);
  const parentRaw = rawIdOf(raw.parentId);
  return {
    id: `${project}:${sourceId}`,
    sourceId,
    parentId: parentRaw ? `${project}:${sanitizeString(parentRaw, secrets, 120)}` : null,
    title: typeof raw.title === 'string' && raw.title ? sanitizeString(raw.title, secrets, 500) : null,
    project,
    agent: typeof raw.agent === 'string' && raw.agent ? sanitizeString(raw.agent, secrets, 80) : null,
    model: modelLabel(raw.model, secrets),
    modelVariant: modelVariantOf(raw.model, secrets),
    status: isBusy ? 'busy' : 'idle',
    startedAt: toIso(raw.time && typeof raw.time === 'object' ? raw.time.created : raw.startedAt, secrets),
    lastActivity: toIso(raw.time && typeof raw.time === 'object' ? raw.time.updated : raw.lastActivityAt, secrets),
    contextPercent: finiteNumber(raw.contextPercent),
    tokens: {
      input,
      output,
      reasoning,
      cacheRead: finiteNumber(cacheRaw.read ?? tokensRaw.cacheRead),
      cacheWrite: finiteNumber(cacheRaw.write ?? tokensRaw.cacheWrite),
    },
    tokensTotal: (input || 0) + (output || 0) + (reasoning || 0),
    costUsd: finiteNumber(raw.costUsd ?? raw.cost),
    lastTool: null,
    lastToolCall: null,
    modelSwitches: normalizeModelSwitches(raw, secrets),
  };
}

function deriveProjectAlerts({ cards, counts, stopGlobal, stopLanes, silentMinutes, nowMs, project }) {
  const alerts = [];
  if (stopGlobal) {
    alerts.push({
      id: `stop-present:${project}`,
      severity: 'warning',
      kind: 'stop',
      lane: null,
      project,
      message: 'STOP file present — queue paused',
      since: null,
    });
  }
  for (const lane of LANES) {
    if (stopLanes[lane] && stopLanes[lane].present) {
      alerts.push({
        id: `stop-present-${lane}:${project}`,
        severity: 'warning',
        kind: 'stop',
        lane,
        project,
        message: `STOP file present for lane ${lane} — lane paused`,
        since: null,
      });
    }
  }
  if (counts.waiting === 0 && counts.running === 0 && counts.parked === 0) {
    alerts.push({
      id: `queue-empty:${project}`,
      severity: 'info',
      kind: 'queue-empty',
      project,
      message: 'Queue is empty — agent has no work',
      since: null,
    });
  }
  for (const card of cards) {
    if (card.status === 'parked') {
      alerts.push({
        id: `needs-decision-${card.id}`,
        severity: 'warning',
        kind: 'needs-decision',
        cardId: card.id,
        lane: card.lane ?? null,
        project,
        message: `Needs decision: ${card.title}`,
        since: card.updatedAt ?? null,
      });
    }
    const explicitlyUnverified =
      card.verified === false ||
      (card.verification &&
        typeof card.verification === 'object' &&
        card.verification.status === 'unverified');
    if (card.status === 'done' && explicitlyUnverified) {
      alerts.push({
        id: `unverified-${card.id}`,
        severity: 'warning',
        kind: 'unverified-done',
        cardId: card.id,
        lane: card.lane ?? null,
        project,
        message: `Done claimed without verification: ${card.title}`,
        since: card.updatedAt ?? null,
      });
    }
    if (card.status === 'running' && card.lastActivityAt) {
      const silentMs = nowMs - Date.parse(card.lastActivityAt);
      if (Number.isFinite(silentMs) && silentMs > silentMinutes * 60_000) {
        alerts.push({
          id: `silent-${card.id}`,
          severity: 'critical',
          kind: 'silent-card',
          cardId: card.id,
          lane: card.lane ?? null,
          project,
          message: `Silent ${Math.floor(silentMs / 60_000)}m: ${card.title}`,
          since: card.lastActivityAt,
        });
      }
    }
  }
  return alerts;
}

async function readProject(projectPath, project, { secrets, silentMinutes, nowMs }) {
  const baseReal = await realpath(projectPath);

  const laneData = {};
  const projectCards = [];
  for (const lane of LANES) {
    const { queueId, cards: rawCards } = await readLaneQueue(baseReal, lane, secrets);
    const outboxFiles = lane === 'main' ? ['queue-outbox-main.json', 'queue-outbox.json'] : ['queue-outbox-side.json'];
    const currentFiles = lane === 'main' ? ['outbox-main.json', 'outbox.json'] : ['outbox-side.json'];
    const stateFiles = lane === 'main' ? ['state-main.json', 'bridge-state.json'] : ['state-side.json'];
    const stopFiles = lane === 'main' ? ['STOP-main', 'STOP.main'] : ['STOP-side', 'STOP.side'];
    const outbox = await readFirstJsonNamed(baseReal, outboxFiles, secrets);
    const current = await readFirstJsonNamed(baseReal, currentFiles, secrets);
    const stateRaw = await readFirstJson(baseReal, stateFiles, secrets);
    const stop = await detectStop(baseReal, stopFiles);
    const withStatus = applyOutboxStatuses(rawCards.map((r) => r.card), outbox.raw, current.raw);
    const cards = [];
    for (let i = 0; i < withStatus.length; i += 1) {
      const entry = rawCards[i];
      const normalized = normalizeRawCard(entry, lane, project, secrets, withStatus[i].status);
      cards.push(normalized);
    }
    laneData[lane] = {
      cards,
      queueId,
      outbox,
      current,
      stateRaw,
      stop,
    };
    projectCards.push(...cards);
  }

  const stopGlobal = await hasRegularFile(join(baseReal, 'STOP'), baseReal);
  const stopLanes = { main: laneData.main.stop, side: laneData.side.stop };
  const stop = { global: stopGlobal, lanes: stopLanes };

  const { counts: reportCounts, reportFailures } = await readReports(baseReal, project, secrets);

  const failureEntries = [...reportFailures];
  for (const lane of LANES) {
    const d = laneData[lane];
    if (d.current.raw != null) {
      for (const entry of outboxFailureEntries(d.current.raw, { file: d.current.file, lane, kind: 'current' }, project, LANES, secrets)) {
        failureEntries.push(entry);
      }
    }
    if (d.outbox.raw != null) {
      for (const entry of outboxFailureEntries(d.outbox.raw, { file: d.outbox.file, lane, kind: 'queue' }, project, LANES, secrets)) {
        failureEntries.push(entry);
      }
    }
  }
  const failures = dedupeFailures(failureEntries)
    .map((entry) => finalizeFailure(entry, project))
    .sort((a, b) => String(b.occurredAt ?? '').localeCompare(String(a.occurredAt ?? '')));

  const statusRaw = await readRegularJson(join(baseReal, 'status.json'), baseReal, secrets);
  const active = extractActive(statusRaw);
  const sessions = extractSessions(statusRaw)
    .map((session) => normalizeSession(session, active, project, secrets))
    .filter(Boolean);
  const rawVersion = statusRaw && typeof statusRaw === 'object' && statusRaw.info && typeof statusRaw.info === 'object'
    ? statusRaw.info.version
    : null;
  const opencodeVersion = typeof rawVersion === 'string' && /^[A-Za-z0-9._+-]{1,64}$/.test(rawVersion) ? rawVersion : null;

  const laneMeta = {};
  for (const lane of LANES) {
    const d = laneData[lane];
    laneMeta[lane] = {
      lane,
      queueId: d.queueId,
      cardCount: d.cards.length,
      outbox: summarizeOutbox(d.outbox.raw, secrets),
      currentOutbox: summarizeOutbox(d.current.raw, secrets),
      state: summarizeState(d.stateRaw),
      counts: deriveCounts(d.cards),
      reports: lane === 'main' ? reportCounts.main : reportCounts.side,
      stop: d.stop,
    };
  }
  const counts = deriveCounts(projectCards);
  const totals = deriveTotals(projectCards);
  const alerts = deriveProjectAlerts({
    cards: projectCards,
    counts,
    stopGlobal,
    stopLanes,
    silentMinutes,
    nowMs,
    project,
  });

  return {
    project,
    cards: projectCards,
    sessions,
    failures,
    counts,
    totals,
    reports: reportCounts,
    stop,
    opencodeVersion,
    lanes: laneMeta,
    alerts,
  };
}

async function discoverProjects(dataDir, allowlist, secrets) {
  const rootReal = await realpath(dataDir).catch(() => null);
  if (!rootReal) return { rootReal: null, names: [] };
  const rootStat = await lstatSafe(rootReal);
  if (!rootStat || !rootStat.isDirectory() || rootStat.isSymbolicLink()) return { rootReal: null, names: [] };
  let entries;
  try {
    entries = await readdir(rootReal, { withFileTypes: true });
  } catch {
    return { rootReal, names: [] };
  }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  const names = [];
  for (const ent of entries) {
    const name = ent.name;
    if (!PROJECT_NAME_RE.test(name)) continue;
    if (!ent.isDirectory() || ent.isSymbolicLink()) continue;
    if (allowlist.length > 0 && !allowlist.includes(name)) continue;
    const path = join(rootReal, name);
    const st = await lstatSafe(path);
    if (!st || !st.isDirectory() || st.isSymbolicLink()) continue;
    const real = await realpath(path).catch(() => null);
    if (!real || real !== join(rootReal, name)) continue;
    names.push(name);
  }
  return { rootReal, names };
}

function normalizeNow(now) {
  if (now instanceof Date && Number.isFinite(now.getTime())) return now;
  if (typeof now === 'number' && Number.isFinite(now)) return new Date(now);
  if (typeof now === 'function') {
    const value = now();
    if (value instanceof Date && Number.isFinite(value.getTime())) return value;
    if (typeof value === 'number' && Number.isFinite(value)) return new Date(value);
  }
  return new Date();
}

export async function collectSnapshot({
  dataDir = null,
  projects = undefined,
  silentMinutes = 20,
  now = new Date(),
  extraSecrets = [],
  env = process.env,
  guardEnabled = undefined,
  holidays = undefined,
  token = undefined,
} = {}) {
  const nowDate = normalizeNow(now);
  const nowIso = nowDate.toISOString();
  const nowMs = nowDate.getTime();
  const allowlist = normalizeProjects(projects);
  const silent = Number.isFinite(Number(silentMinutes)) && Number(silentMinutes) >= 0 ? Number(silentMinutes) : 20;
  const secrets = normalizeSecrets(
    [...(Array.isArray(extraSecrets) ? extraSecrets : []), token],
    env && typeof env === 'object' ? env.AGENT_DECK_TOKEN : undefined,
  );

  const guardCfg = loadGuardConfig(env && typeof env === 'object' ? env : {});
  const effectiveGuardEnabled = guardEnabled === undefined ? guardCfg.enabled : Boolean(guardEnabled);
  const effectiveHolidays = normalizeHolidays(holidays === undefined ? guardCfg.holidays : holidays);
  const guard = evaluateGuard({ now: nowDate, enabled: effectiveGuardEnabled, holidays: effectiveHolidays });

  const { rootReal, names } = typeof dataDir === 'string' && dataDir
    ? await discoverProjects(dataDir, allowlist, secrets)
    : { rootReal: null, names: [] };

  const projectResults = [];
  for (const name of names) {
    const result = await readProject(join(rootReal, name), name, { secrets, silentMinutes: silent, nowMs });
    projectResults.push(result);
  }

  const cards = projectResults.flatMap((p) => p.cards);
  const sessions = projectResults.flatMap((p) => p.sessions);
  const failures = projectResults
    .flatMap((p) => p.failures)
    .sort((a, b) => String(b.occurredAt ?? '').localeCompare(String(a.occurredAt ?? '')));
  const counts = deriveCounts(cards);
  const totals = deriveTotals(cards);

  const aggregateStopLanes = {};
  for (const lane of LANES) {
    const any = projectResults.some((p) => p.stop.lanes[lane].present);
    aggregateStopLanes[lane] = { present: any, source: null };
  }
  const stopGlobal = projectResults.some((p) => p.stop.global);
  const topStop = { global: stopGlobal, lanes: aggregateStopLanes };
  const stopPresent = stopGlobal || LANES.some((lane) => aggregateStopLanes[lane].present);

  const reportAggregate = { total: 0, main: 0, side: 0, unlabeled: 0 };
  for (const p of projectResults) {
    reportAggregate.total += p.reports.total;
    reportAggregate.main += p.reports.main;
    reportAggregate.side += p.reports.side;
    reportAggregate.unlabeled += p.reports.unlabeled;
  }
  const opencodeVersion = projectResults.map((p) => p.opencodeVersion).find((v) => v) ?? null;

  const aggregateLanes = {};
  for (const lane of LANES) {
    const laneCards = cards.filter((card) => card.lane === lane);
    aggregateLanes[lane] = {
      lane,
      queueId: null,
      cardCount: laneCards.length,
      outbox: null,
      currentOutbox: null,
      state: {
        processed: projectResults.reduce((sum, p) => sum + p.lanes[lane].state.processed, 0),
        rejected: projectResults.reduce((sum, p) => sum + p.lanes[lane].state.rejected, 0),
      },
      counts: deriveCounts(laneCards),
      reports: lane === 'main' ? reportAggregate.main : reportAggregate.side,
      stop: aggregateStopLanes[lane],
    };
  }

  const alerts = projectResults.flatMap((p) => p.alerts);
  if (projectResults.length === 0) {
    alerts.push({
      id: 'queue-empty',
      severity: 'info',
      kind: 'queue-empty',
      project: null,
      message: 'Queue is empty — agent has no work',
      since: null,
    });
  }

  const projectsOut = projectResults.map((p) => ({
    project: p.project,
    counts: p.counts,
    totals: p.totals,
    reports: p.reports,
    stop: p.stop,
    opencodeVersion: p.opencodeVersion,
    sessionCount: p.sessions.length,
    failureCount: p.failures.length,
    lanes: p.lanes,
    alerts: p.alerts,
  }));

  return {
    contractVersion: CONTRACT_VERSION,
    collectorVersion: COLLECTOR_LITE_VERSION,
    sampledAt: nowIso,
    stale: false,
    lanes: aggregateLanes,
    host: {
      queueDir: null,
      stopPresent,
      stop: topStop,
      opencodeVersion,
      status: { opencodeVersion },
      reportCount: reportAggregate.total,
      reports: reportAggregate,
      outbox: null,
      currentOutbox: null,
      lanes: aggregateLanes,
    },
    queue: { counts, cards, stopPresent, stop: topStop },
    failures,
    sessions,
    alerts,
    totals,
    projects: projectsOut,
    heartbeat: {
      heartbeatAt: nowIso,
      lastCollectionAt: nowIso,
      version: COLLECTOR_LITE_VERSION,
    },
    guard,
  };
}
