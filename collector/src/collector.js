// Agent Deck collector core — read-only, local-first, zero dependencies.
// Reads main/side lane queues (queue.json, queue-side.json), per-lane and
// global outbox/state/reports/STOP, and an optional status probe JSON,
// emits the normalized snapshot contract.
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const CONTRACT_VERSION = '1.0.0';
export const COLLECTOR_VERSION = '1.1.0';

export const LANES = ['main', 'side'];
const QUEUE_FILES = { main: 'queue.json', side: 'queue-side.json' };
const LANE_OUTBOX_FILES = { main: 'queue-outbox-main.json', side: 'queue-outbox-side.json' };
const LANE_CURRENT_OUTBOX_FILES = { main: 'outbox-main.json', side: 'outbox-side.json' };
const STOP_FILES = { main: ['STOP-main', 'STOP.main'], side: ['STOP-side', 'STOP.side'] };
const OUTBOX_FILES = [
  { file: 'outbox-main.json', lane: 'main', kind: 'current' },
  { file: 'outbox-side.json', lane: 'side', kind: 'current' },
  { file: 'outbox.json', lane: null, kind: 'current' },
  { file: 'queue-outbox-main.json', lane: 'main', kind: 'queue' },
  { file: 'queue-outbox-side.json', lane: 'side', kind: 'queue' },
  { file: 'queue-outbox.json', lane: null, kind: 'queue' },
];

const SECRET_PATTERNS = [
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(ghp_[A-Za-z0-9]{20,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\b(api[_-]?key|password|secret|token)\s*[:=]\s*\S+/gi,
];

export function classifyFailure(value) {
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

function reportFailureFromJson(raw, fileName) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const stateKind = classifyFailure(raw.state);
  const outcomeKind = classifyFailure(raw.outcome);
  const kind = stateKind ?? outcomeKind;
  if (!kind) return null;
  const fileNameLane = fileName.startsWith('main-') ? 'main' : fileName.startsWith('side-') ? 'side' : null;
  const baseId = fileName.replace(/^((main|side)-)/, '').replace(/\.(json|md)$/i, '');
  const cardId = String(raw.id ?? raw.card_id ?? baseId);
  const reasonRaw = stateKind ? raw.state : raw.outcome;
  return {
    id: cardId,
    cardId,
    title: redact(String(raw.title ?? cardId)),
    lane: laneOrNull(raw.lane) ?? fileNameLane,
    kind,
    reason: String(reasonRaw ?? kind),
    source: 'report',
    occurredAt: raw.updated_at ?? raw.finished_at ?? raw.started_at ?? null,
    project: raw.project ?? (typeof raw.directory === 'string' ? basename(raw.directory) : null),
    reportFile: fileName,
  };
}

function outboxFailureEntries(raw, spec) {
  if (!raw || typeof raw !== 'object') return [];
  const entries = [];
  const lane = laneOrNull(raw.lane) ?? spec.lane;
  const push = (entry) => {
    if (!entry.kind) return;
    entries.push({
      id: entry.cardId,
      cardId: entry.cardId,
      title: redact(String(entry.title || entry.cardId)),
      lane: laneOrNull(entry.lane) ?? lane,
      kind: entry.kind,
      reason: String(entry.reason),
      source: 'outbox',
      occurredAt: entry.occurredAt ?? raw.updated_at ?? raw.updatedAt ?? null,
      project: entry.project ?? (typeof raw.directory === 'string' ? basename(raw.directory) : null),
      reportFile: spec.file,
    });
  };
  if (spec.kind === 'current') {
    const kind = classifyFailure(raw.state) ?? classifyFailure(raw.outcome) ?? classifyFailure(raw.error);
    if (kind) {
      const cardId = String(raw.id ?? raw.card_id ?? spec.file);
      push({
        cardId,
        title: raw.title ?? cardId,
        kind,
        reason: classifyFailure(raw.state) ? raw.state : classifyFailure(raw.outcome) ? raw.outcome : raw.error,
        occurredAt: raw.finished_at ?? raw.updated_at ?? raw.started_at ?? null,
      });
    }
  } else {
    const queueKind = classifyFailure(raw.state) ?? classifyFailure(raw.outcome);
    if (queueKind) {
      const queueId = String(raw.id ?? raw.queue_id ?? spec.file);
      push({ cardId: queueId, title: raw.title ?? queueId, kind: queueKind, reason: raw.state ?? raw.outcome });
    }
    const results = Array.isArray(raw.results) ? raw.results : [];
    for (const item of results) {
      if (!item || typeof item !== 'object') continue;
      const kind = classifyFailure(item.state) ?? classifyFailure(item.outcome) ?? classifyFailure(item.error);
      if (!kind) continue;
      const cardId = String(item.id ?? item.card_id ?? item.cardId ?? item.title ?? '');
      if (!cardId) continue;
      push({
        cardId,
        title: item.title ?? cardId,
        kind,
        reason: classifyFailure(item.state) ? item.state : classifyFailure(item.outcome) ? item.outcome : item.error,
        occurredAt: item.finished_at ?? item.updated_at ?? item.updatedAt ?? null,
      });
    }
  }
  return entries;
}

async function collectFailures(queueDir, reportFiles) {
  const byId = new Map();
  const keep = (entry) => {
    if (!entry || !entry.id) return;
    const existing = byId.get(entry.id);
    if (!existing) {
      byId.set(entry.id, entry);
      return;
    }
    const existingScore = (existing.source === 'report' ? 2 : 1) + (existing.lane ? 1 : 0);
    const nextScore = (entry.source === 'report' ? 2 : 1) + (entry.lane ? 1 : 0);
    if (nextScore > existingScore) byId.set(entry.id, entry);
    else if (nextScore === existingScore && String(entry.occurredAt ?? '') > String(existing.occurredAt ?? '')) {
      byId.set(entry.id, entry);
    }
  };
  for (const name of reportFiles.filter((f) => f.endsWith('.json'))) {
    const raw = await readJson(join(queueDir, 'reports', name));
    keep(reportFailureFromJson(raw, name));
  }
  for (const spec of OUTBOX_FILES) {
    const raw = await readJson(join(queueDir, spec.file));
    for (const entry of outboxFailureEntries(raw, spec)) keep(entry);
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(b.occurredAt ?? '').localeCompare(String(a.occurredAt ?? ''))
  );
}

export function redact(text) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function cardIdFromResult(entry) {
  if (typeof entry === 'string') return entry;
  if (entry && typeof entry === 'object') {
    return String(entry.cardId ?? entry.card_id ?? entry.id ?? '');
  }
  return '';
}

// Merge read-only queue-outbox.json state for real two-lane bridge queues
// whose queue.json cards carry no status field. The active card comes from the
// lane current-outbox id when present, falling back to the first pending card.
export function applyOutboxStatuses(cards, outbox, currentOutbox = null) {
  const results = Array.isArray(outbox?.results) ? outbox.results : [];
  const resultIds = results.map(cardIdFromResult).filter(Boolean);
  const hasRealIds = resultIds.some((id) => cards.some((c) => String(c.id ?? '') === id));
  const doneIds = hasRealIds ? new Set(resultIds) : new Set();
  const positionalDone = hasRealIds ? 0 : results.length;
  const runningId =
    currentOutbox && typeof currentOutbox === 'object'
      ? String(currentOutbox.id ?? currentOutbox.card_id ?? '')
      : '';
  const isDone = (card, index) =>
    Boolean(card.status) || doneIds.has(String(card.id ?? '')) || index < positionalDone;
  const hasRunningId =
    Boolean(runningId) &&
    cards.some((card, index) => String(card.id ?? '') === runningId && !isDone(card, index));
  let runningAssigned = false;
  return cards.map((card, index) => {
    if (card.status) return card;
    if (doneIds.has(String(card.id ?? '')) || index < positionalDone) {
      return { ...card, status: 'done' };
    }
    if (outbox?.state === 'running') {
      const cardId = String(card.id ?? '');
      if (hasRunningId) {
        if (cardId === runningId && !runningAssigned) {
          runningAssigned = true;
          return { ...card, status: 'running' };
        }
        return { ...card, status: 'waiting' };
      }
      if (!runningAssigned) {
        runningAssigned = true;
        return { ...card, status: 'running' };
      }
    }
    return { ...card, status: 'waiting' };
  });
}

function modelLabel(model) {
  if (model && typeof model === 'object') {
    return [model.providerID, model.id].filter(Boolean).join('/') || null;
  }
  return typeof model === 'string' ? model : null;
}

function toIso(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && value) return value;
  return null;
}

function redactSwitchField(value) {
  if (typeof value !== 'string') return null;
  return redact(value);
}

// Maps a raw modelSwitches (or legacy modelHistory) array into sanitized
// switch events. Absent/non-array -> null (unknown source; never fabricated).
function normalizeModelSwitches(raw) {
  const candidate = raw && typeof raw === 'object'
    ? (raw.modelSwitches ?? raw.modelHistory)
    : null;
  if (!Array.isArray(candidate)) return null;
  const switches = [];
  for (const entry of candidate) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const atSource = entry.at ?? entry.time ?? null;
    switches.push({
      at: redactSwitchField(atSource),
      from: redactSwitchField(entry.from),
      to: redactSwitchField(entry.to),
    });
  }
  return switches;
}

function normalizeSession(raw, active) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.parentId !== undefined || raw.contextPercent !== undefined) return raw;
  const tokens = raw.tokens ?? {};
  const cache = tokens.cache ?? {};
  const activeType = active?.[raw.id]?.type;
  const isBusy = activeType === 'running' || activeType === 'retry';
  return {
    id: String(raw.id ?? ''),
    parentId: raw.parentId ?? null,
    title: raw.title ? redact(String(raw.title)) : null,
    project: raw.project ?? (raw.location?.directory ? basename(raw.location.directory) : null),
    agent: raw.agent ?? null,
    model: modelLabel(raw.model),
    modelVariant: raw.model && typeof raw.model === 'object' ? (raw.model.variant ?? null) : null,
    status: isBusy ? 'busy' : 'idle',
    startedAt: toIso(raw.time?.created ?? raw.startedAt),
    lastActivity: toIso(raw.time?.updated ?? raw.lastActivityAt),
    contextPercent: raw.contextPercent ?? null,
    tokens: {
      input: tokens.input ?? null,
      output: tokens.output ?? null,
      reasoning: tokens.reasoning ?? null,
      cacheRead: cache.read ?? tokens.cacheRead ?? null,
      cacheWrite: cache.write ?? tokens.cacheWrite ?? null,
    },
    tokensTotal: (Number(tokens.input) || 0) + (Number(tokens.output) || 0) + (Number(tokens.reasoning) || 0),
    costUsd: typeof raw.cost === 'number' ? raw.cost : (raw.costUsd ?? null),
    lastTool: null,
    lastToolCall: null,
    modelSwitches: normalizeModelSwitches(raw),
  };
}

function extractSessions(status) {
  const sessions = status?.sessions;
  if (Array.isArray(sessions)) return sessions;
  if (sessions && Array.isArray(sessions.data)) return sessions.data;
  return [];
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

export function deriveAlerts({ cards, counts, stopPresent, stop = null, silentMinutes = 20, now = Date.now() }) {
  const alerts = [];
  const globalStop = stop ? Boolean(stop.global) : Boolean(stopPresent);
  if (globalStop) {
    alerts.push({ id: 'stop-present', severity: 'warning', kind: 'stop', lane: null, message: 'STOP file present — queue paused', since: null });
  }
  if (stop?.lanes) {
    for (const lane of LANES) {
      if (stop.lanes[lane]?.present) {
        alerts.push({ id: `stop-present-${lane}`, severity: 'warning', kind: 'stop', lane, message: `STOP file present for lane ${lane} — lane paused`, since: null });
      }
    }
  }
  if (counts.waiting === 0 && counts.running === 0 && counts.parked === 0) {
    alerts.push({ id: 'queue-empty', severity: 'info', kind: 'queue-empty', message: 'Queue is empty — agent has no work', since: null });
  }
  for (const card of cards) {
    if (card.status === 'parked') {
      alerts.push({ id: `needs-decision-${card.id}`, severity: 'warning', kind: 'needs-decision', cardId: card.id, lane: card.lane ?? null, message: `Needs decision: ${card.title}`, since: card.updatedAt ?? null });
    }
    if (card.status === 'done' && card.verified !== true) {
      alerts.push({ id: `unverified-${card.id}`, severity: 'warning', kind: 'unverified-done', cardId: card.id, lane: card.lane ?? null, message: `Done claimed without verification: ${card.title}`, since: card.updatedAt ?? null });
    }
    if (card.status === 'running' && card.lastActivityAt) {
      const silentMs = now - Date.parse(card.lastActivityAt);
      if (Number.isFinite(silentMs) && silentMs > silentMinutes * 60_000) {
        alerts.push({ id: `silent-${card.id}`, severity: 'critical', kind: 'silent-card', cardId: card.id, lane: card.lane ?? null, message: `Silent ${Math.floor(silentMs / 60_000)}m: ${card.title}`, since: card.lastActivityAt });
      }
    }
  }
  return alerts;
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

function normalizeCard(card, lane) {
  return {
    ...card,
    lane,
    title: redact(String(card.title ?? card.id ?? 'Untitled card')),
    prompt: card.prompt ? redact(String(card.prompt)) : card.prompt,
    report: card.report ? redact(String(card.report)) : null,
    project: card.project ?? (typeof card.directory === 'string' ? basename(card.directory) : null),
    model: modelLabel(card.model),
    modelSwitches: normalizeModelSwitches(card),
    budget: card.budget ?? (
      card.token_budget != null || card.timeout_minutes != null
        ? { maxMinutes: card.timeout_minutes ?? null, maxTokens: card.token_budget ?? null }
        : null
    ),
  };
}

function summarizeOutbox(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    lane: raw.lane ?? null,
    queueId: raw.queue_id ?? raw.queueId ?? null,
    id: raw.id ?? null,
    state: raw.state ?? null,
    updatedAt: raw.updated_at ?? raw.updatedAt ?? null,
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

async function readLane(queueDir, lane) {
  const queue = (await readJson(join(queueDir, QUEUE_FILES[lane]))) ?? { cards: [] };
  const laneOutbox = await readJson(join(queueDir, LANE_OUTBOX_FILES[lane]));
  const globalOutbox = await readJson(join(queueDir, 'queue-outbox.json'));
  const outbox = laneOutbox ?? (lane === 'main' ? globalOutbox : null);
  const currentOutbox = await readJson(join(queueDir, LANE_CURRENT_OUTBOX_FILES[lane]))
    ?? (lane === 'main' ? await readJson(join(queueDir, 'outbox.json')) : null);
  const state = await readJson(join(queueDir, `state-${lane}.json`));
  const rawCards = Array.isArray(queue.cards) ? queue.cards : [];
  const cards = applyOutboxStatuses(rawCards, outbox, currentOutbox).map((card) => normalizeCard(card, lane));
  return {
    cards,
    meta: {
      lane,
      queueId: queue.queue_id ?? null,
      cardCount: cards.length,
      outbox: summarizeOutbox(outbox),
      currentOutbox: summarizeOutbox(currentOutbox),
      state: summarizeState(state),
    },
  };
}

async function detectStop(queueDir, lane) {
  for (const file of STOP_FILES[lane] ?? []) {
    if (await exists(join(queueDir, file))) return { present: true, source: file };
  }
  return { present: false, source: null };
}

export async function collectSnapshot({ queueDir, statusFile = null, silentMinutes = 20, now = new Date() } = {}) {
  const laneResults = await Promise.all(LANES.map((lane) => readLane(queueDir, lane)));
  const cards = laneResults.flatMap((result) => result.cards);
  const stopGlobal = await exists(join(queueDir, 'STOP'));
  const stopLanes = {};
  for (const lane of LANES) stopLanes[lane] = await detectStop(queueDir, lane);
  const stopPresent = stopGlobal || LANES.some((lane) => stopLanes[lane].present);
  const stop = { global: stopGlobal, lanes: stopLanes };
  const status = statusFile ? await readJson(statusFile) : null;
  let reportFiles = [];
  try {
    reportFiles = (await readdir(join(queueDir, 'reports'))).filter((name) => name.endsWith('.md') || name.endsWith('.json'));
  } catch {
    reportFiles = [];
  }
  const reportCounts = { total: reportFiles.length, main: 0, side: 0, unlabeled: 0 };
  for (const name of reportFiles) {
    if (name.startsWith('main-')) reportCounts.main += 1;
    else if (name.startsWith('side-')) reportCounts.side += 1;
    else reportCounts.unlabeled += 1;
  }
  const globalOutbox = await readJson(join(queueDir, 'queue-outbox.json'));
  const globalCurrentOutbox = await readJson(join(queueDir, 'outbox.json'));
  const lanes = {};
  LANES.forEach((lane, index) => {
    lanes[lane] = {
      ...laneResults[index].meta,
      counts: deriveCounts(laneResults[index].cards),
      reports: reportFiles.filter((name) => name.startsWith(`${lane}-`)).length,
      stop: stopLanes[lane],
    };
  });
  const failures = await collectFailures(queueDir, reportFiles);
  const counts = deriveCounts(cards);
  const active = status?.active?.data && typeof status.active.data === 'object' ? status.active.data : null;
  const sessions = extractSessions(status).map((session) => normalizeSession(session, active)).filter(Boolean);
  return {
    contractVersion: CONTRACT_VERSION,
    collectorVersion: COLLECTOR_VERSION,
    sampledAt: now.toISOString(),
    stale: false,
    host: {
      queueDir,
      stopPresent,
      stop,
      opencodeVersion: status?.info?.version ?? null,
      status: status ?? null,
      reportCount: reportFiles.length,
      reports: reportCounts,
      outbox: summarizeOutbox(globalOutbox),
      currentOutbox: summarizeOutbox(globalCurrentOutbox),
      lanes,
    },
    queue: { counts, cards, stopPresent, stop },
    failures,
    sessions,
    alerts: deriveAlerts({ cards, counts, stopPresent, stop, silentMinutes, now: now.getTime() }),
    totals: deriveTotals(cards),
  };
}
