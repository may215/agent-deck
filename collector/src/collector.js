// Agent Deck collector core — read-only, local-first, zero dependencies.
// Reads configured lane queues (default main/side, 1..N lanes), per-lane and
// global outbox/state/reports/STOP, and an optional status probe JSON,
// emits the normalized snapshot contract.
import { readFile, readdir, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  redact,
  normalizeRemoteHosts,
  normalizeRemoteTimeout,
  collectRemoteHosts,
} from './remoteHosts.js';

export { redact, normalizeRemoteHosts };

export const CONTRACT_VERSION = '1.0.0';
export const COLLECTOR_VERSION = '1.1.0';

export const LANES = Object.freeze(['main', 'side']);

// Lane config semantics mirror bridge/queue-runner.mjs so the runner and the
// collector agree on lane names, derived defaults and legacy files.
export const DEFAULT_LANES = Object.freeze([
  Object.freeze({
    name: 'main',
    queueFiles: Object.freeze(['queue-main.json', 'queue.json']),
    inboxFiles: Object.freeze(['inbox-main.json', 'inbox.json']),
    outbox: 'outbox-main.json',
    mirrorOutbox: Object.freeze(['outbox.json']),
    queueOutbox: 'queue-outbox-main.json',
    mirrorQueueOutbox: Object.freeze(['queue-outbox.json']),
    state: 'state-main.json',
    legacyState: 'bridge-state.json',
    stop: 'STOP-main',
  }),
  Object.freeze({
    name: 'side',
    queueFiles: Object.freeze(['queue-side.json']),
    inboxFiles: Object.freeze(['inbox-side.json']),
    outbox: 'outbox-side.json',
    mirrorOutbox: Object.freeze([]),
    queueOutbox: 'queue-outbox-side.json',
    mirrorQueueOutbox: Object.freeze([]),
    state: 'state-side.json',
    legacyState: null,
    stop: 'STOP-side',
  }),
]);

const LANE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,30}$/;

function safeBasename(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 200) return null;
  if (v.includes('/') || v.includes('\\') || v.includes('..') || v.includes('\0')) return null;
  if (/^[A-Za-z]:/.test(v)) return null;
  return v;
}

function safeBasenameList(value, fallback) {
  if (!Array.isArray(value)) return [...fallback];
  const out = [];
  for (const item of value) {
    const safe = safeBasename(item);
    if (safe && !out.includes(safe)) out.push(safe);
  }
  return out.length > 0 ? out : [...fallback];
}

function derivedLane(name) {
  return {
    name,
    queueFiles: [`queue-${name}.json`],
    inboxFiles: [`inbox-${name}.json`],
    outbox: `outbox-${name}.json`,
    mirrorOutbox: [],
    queueOutbox: `queue-outbox-${name}.json`,
    mirrorQueueOutbox: [],
    state: `state-${name}.json`,
    legacyState: null,
    stop: `STOP-${name}`,
  };
}

function copyLane(lane) {
  return {
    ...lane,
    queueFiles: [...lane.queueFiles],
    inboxFiles: [...lane.inboxFiles],
    mirrorOutbox: [...lane.mirrorOutbox],
    mirrorQueueOutbox: [...lane.mirrorQueueOutbox],
  };
}

const LANE_FILE_FIELDS = [
  'queueFiles',
  'inboxFiles',
  'outbox',
  'mirrorOutbox',
  'queueOutbox',
  'mirrorQueueOutbox',
  'state',
  'legacyState',
  'stop',
];

function laneFileNames(lane) {
  const names = new Set();
  for (const field of LANE_FILE_FIELDS) {
    const value = lane[field];
    if (Array.isArray(value)) {
      for (const name of value) if (typeof name === 'string' && name) names.add(name);
    } else if (typeof value === 'string' && value) {
      names.add(value);
    }
  }
  return names;
}

// Two lanes must never share queue/inbox/outbox/state/STOP files. Any field
// whose file is claimed by another lane falls back to the lane's derived
// defaults until every lane owns a disjoint file set.
function resolveLaneFileCollisions(lanes) {
  const baseFor = (name) => {
    const base = DEFAULT_LANES.find((lane) => lane.name === name);
    return base ? copyLane(base) : derivedLane(name);
  };
  const result = lanes.map(copyLane);
  for (let pass = 0; pass < 5; pass += 1) {
    const counts = new Map();
    for (const lane of result) {
      for (const name of laneFileNames(lane)) counts.set(name, (counts.get(name) || 0) + 1);
    }
    let changed = false;
    for (const lane of result) {
      const base = baseFor(lane.name);
      for (const field of LANE_FILE_FIELDS) {
        const value = lane[field];
        const names = Array.isArray(value) ? value : typeof value === 'string' ? [value] : [];
        if (!names.some((name) => (counts.get(name) || 0) > 1)) continue;
        const fallback = base[field];
        if (JSON.stringify(value) === JSON.stringify(fallback)) continue;
        lane[field] = Array.isArray(fallback) ? [...fallback] : fallback;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return result;
}

// Accepts the lane config array (names or objects with safe file overrides),
// a config object carrying `lanes`, or a single lane object. Invalid names
// are dropped, duplicates keep the first entry, unsafe file overrides fall
// back to derived defaults and zero valid lanes fall back to main/side.
export function normalizeLanes(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object' && Array.isArray(raw.lanes)) list = raw.lanes;
  else if (raw && typeof raw === 'object' && typeof raw.name === 'string') list = [raw];

  const out = [];
  const seen = new Set();
  for (const entry of list) {
    const src = typeof entry === 'string' ? {} : entry && typeof entry === 'object' && !Array.isArray(entry) ? entry : null;
    if (!src) continue;
    const name = typeof entry === 'string' ? entry : entry.name;
    if (typeof name !== 'string' || !LANE_NAME_RE.test(name)) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    const base = DEFAULT_LANES.find((lane) => lane.name === name)
      ? copyLane(DEFAULT_LANES.find((lane) => lane.name === name))
      : derivedLane(name);
    out.push({
      name,
      queueFiles: safeBasenameList(src.queueFiles, base.queueFiles),
      inboxFiles: safeBasenameList(src.inboxFiles, base.inboxFiles),
      outbox: safeBasename(src.outbox) ?? base.outbox,
      mirrorOutbox: safeBasenameList(src.mirrorOutbox, base.mirrorOutbox),
      queueOutbox: safeBasename(src.queueOutbox) ?? base.queueOutbox,
      mirrorQueueOutbox: safeBasenameList(src.mirrorQueueOutbox, base.mirrorQueueOutbox),
      state: safeBasename(src.state) ?? base.state,
      legacyState: src.legacyState === null ? null : safeBasename(src.legacyState) ?? base.legacyState,
      stop: safeBasename(src.stop) ?? base.stop,
    });
  }
  return resolveLaneFileCollisions(out.length > 0 ? out : DEFAULT_LANES.map(copyLane));
}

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

function laneNamesOf(lanes) {
  if (!Array.isArray(lanes)) return [...LANES];
  return lanes
    .map((lane) => (typeof lane === 'string' ? lane : lane && typeof lane === 'object' ? lane.name : null))
    .filter((name) => typeof name === 'string');
}

// Accepts a lane value only when it is one of the configured lanes; unknown
// values (including main/side when not configured) become null, never coerced.
export function laneOrNull(value, lanes = LANES) {
  if (typeof value !== 'string') return null;
  return laneNamesOf(lanes).includes(value) ? value : null;
}

function entryLane(rawLane, fallback, laneNames) {
  if (rawLane !== undefined && rawLane !== null && rawLane !== '') {
    return laneOrNull(rawLane, laneNames);
  }
  return laneOrNull(fallback, laneNames);
}

// Project identity: a card/session directory string always wins (basename);
// raw.project is only used when no directory is present, so raw.project can
// never spoof another project.
function projectFromDirectory(directory, fallbackProject) {
  if (typeof directory === 'string' && directory.trim()) return basename(directory);
  return fallbackProject ?? null;
}

function laneFromFileName(fileName, laneNames) {
  const byLength = [...laneNames].sort((a, b) => b.length - a.length);
  for (const lane of byLength) {
    if (fileName.startsWith(`${lane}-`)) return lane;
  }
  return null;
}

function reportFailureFromJson(raw, fileName, laneNames) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const stateKind = classifyFailure(raw.state);
  const outcomeKind = classifyFailure(raw.outcome);
  const kind = stateKind ?? outcomeKind;
  if (!kind) return null;
  const fileNameLane = laneFromFileName(fileName, laneNames);
  const withoutExt = fileName.replace(/\.(json|md)$/i, '');
  const baseId = fileNameLane && withoutExt.startsWith(`${fileNameLane}-`)
    ? withoutExt.slice(fileNameLane.length + 1)
    : withoutExt;
  const cardId = String(raw.id ?? raw.card_id ?? baseId);
  const reasonRaw = stateKind ? raw.state : raw.outcome;
  return {
    id: cardId,
    cardId,
    title: redact(String(raw.title ?? cardId)),
    lane: entryLane(raw.lane, fileNameLane, laneNames),
    kind,
    reason: String(reasonRaw ?? kind),
    source: 'report',
    occurredAt: raw.updated_at ?? raw.finished_at ?? raw.started_at ?? null,
    project: projectFromDirectory(raw.directory, raw.project),
    reportFile: fileName,
  };
}

function outboxFailureEntries(raw, spec, laneNames) {
  if (!raw || typeof raw !== 'object') return [];
  const entries = [];
  const lane = entryLane(raw.lane, spec.lane, laneNames);
  const push = (entry) => {
    if (!entry.kind) return;
    entries.push({
      id: entry.cardId,
      cardId: entry.cardId,
      title: redact(String(entry.title || entry.cardId)),
      lane: entryLane(entry.lane, lane, laneNames),
      kind: entry.kind,
      reason: String(entry.reason),
      source: 'outbox',
      occurredAt: entry.occurredAt ?? raw.updated_at ?? raw.updatedAt ?? null,
      project: projectFromDirectory(raw.directory, entry.project ?? raw.project),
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

function buildOutboxSpecs(laneDefs) {
  const specs = [];
  const seen = new Set();
  const add = (file, lane, kind) => {
    const key = `${kind}:${file}`;
    if (seen.has(key)) return;
    seen.add(key);
    specs.push({ file, lane, kind });
  };
  for (const lane of laneDefs) {
    add(lane.outbox, lane.name, 'current');
    for (const file of lane.mirrorOutbox) add(file, null, 'current');
  }
  for (const lane of laneDefs) {
    add(lane.queueOutbox, lane.name, 'queue');
    for (const file of lane.mirrorQueueOutbox) add(file, null, 'queue');
  }
  return specs;
}

async function collectFailures(queueDir, reportFiles, laneDefs, laneNames) {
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
    keep(reportFailureFromJson(raw, name, laneNames));
  }
  for (const spec of buildOutboxSpecs(laneDefs)) {
    const raw = await readJson(join(queueDir, spec.file));
    for (const entry of outboxFailureEntries(raw, spec, laneNames)) keep(entry);
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(b.occurredAt ?? '').localeCompare(String(a.occurredAt ?? ''))
  );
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
    project: projectFromDirectory(raw.location?.directory, raw.project),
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
    for (const lane of Object.keys(stop.lanes)) {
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

function normalizeCard(card, lane, laneNames) {
  const rawLane = card && typeof card === 'object' ? card.lane : undefined;
  const resolvedLane = rawLane !== undefined && rawLane !== null && rawLane !== ''
    ? laneOrNull(rawLane, laneNames)
    : lane;
  return {
    ...card,
    lane: resolvedLane,
    title: redact(String(card.title ?? card.id ?? 'Untitled card')),
    prompt: card.prompt ? redact(String(card.prompt)) : card.prompt,
    report: card.report ? redact(String(card.report)) : null,
    project: projectFromDirectory(card.directory, card.project),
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

async function readFirstJson(queueDir, files) {
  for (const file of files) {
    const raw = await readJson(join(queueDir, file));
    if (raw != null) return raw;
  }
  return null;
}

async function readLaneQueue(queueDir, lane) {
  const files = [];
  for (const name of lane.queueFiles) {
    const path = join(queueDir, name);
    let info;
    try {
      info = await stat(path);
    } catch {
      continue;
    }
    const queue = await readJson(path);
    if (!queue || typeof queue !== 'object') continue;
    files.push({ name, mtime: info.mtimeMs ?? 0, queue });
  }
  if (files.length === 0) return { queueId: null, cards: [] };
  const withId = files.filter((f) => typeof f.queue.queue_id === 'string' && f.queue.queue_id);
  withId.sort((a, b) => b.mtime - a.mtime);
  const queueId = withId[0]?.queue?.queue_id ?? null;
  const cards = [];
  const seen = new Set();
  for (const f of files) {
    for (const card of Array.isArray(f.queue.cards) ? f.queue.cards : []) {
      const id = card && typeof card.id === 'string' ? card.id : null;
      if (id) {
        if (seen.has(id)) continue;
        seen.add(id);
      }
      cards.push(card);
    }
  }
  return { queueId, cards };
}

async function readLane(queueDir, lane, laneNames) {
  const { queueId, cards: rawCards } = await readLaneQueue(queueDir, lane);
  const outbox = await readFirstJson(queueDir, [lane.queueOutbox, ...lane.mirrorQueueOutbox]);
  const currentOutbox = await readFirstJson(queueDir, [lane.outbox, ...lane.mirrorOutbox]);
  let state = await readJson(join(queueDir, lane.state));
  if (state == null && lane.legacyState && lane.legacyState !== lane.state) {
    state = await readJson(join(queueDir, lane.legacyState));
  }
  const cards = applyOutboxStatuses(rawCards, outbox, currentOutbox).map((card) => normalizeCard(card, lane.name, laneNames));
  return {
    cards,
    meta: {
      lane: lane.name,
      queueId,
      cardCount: cards.length,
      outbox: summarizeOutbox(outbox),
      currentOutbox: summarizeOutbox(currentOutbox),
      state: summarizeState(state),
    },
  };
}

function stopFilesFor(lane) {
  const files = [lane.stop];
  if (lane.stop === `STOP-${lane.name}`) {
    if (lane.name === 'main') files.push('STOP.main');
    else if (lane.name === 'side') files.push('STOP.side');
  }
  return [...new Set(files)];
}

async function detectStop(queueDir, lane) {
  for (const file of stopFilesFor(lane)) {
    if (await exists(join(queueDir, file))) return { present: true, source: file };
  }
  return { present: false, source: null };
}

export async function collectSnapshot({ queueDir, statusFile = null, silentMinutes = 20, now = new Date(), lanes = undefined, remoteHosts = undefined, remoteTimeoutMs = undefined } = {}) {
  const laneDefs = normalizeLanes(lanes);
  const laneNames = laneDefs.map((lane) => lane.name);
  const laneResults = await Promise.all(laneDefs.map((lane) => readLane(queueDir, lane, laneNames)));
  const cards = laneResults.flatMap((result) => result.cards);
  const stopGlobal = await exists(join(queueDir, 'STOP'));
  const stopLanes = {};
  for (const lane of laneDefs) stopLanes[lane.name] = await detectStop(queueDir, lane);
  const stopPresent = stopGlobal || laneDefs.some((lane) => stopLanes[lane.name].present);
  const stop = { global: stopGlobal, lanes: stopLanes };
  const status = statusFile ? await readJson(statusFile) : null;
  let reportFiles = [];
  try {
    reportFiles = (await readdir(join(queueDir, 'reports'))).filter((name) => name.endsWith('.md') || name.endsWith('.json'));
  } catch {
    reportFiles = [];
  }
  const reportCounts = { total: reportFiles.length, unlabeled: 0 };
  for (const name of laneNames) reportCounts[name] = 0;
  const reportLaneByName = new Map();
  for (const name of reportFiles) {
    const lane = laneFromFileName(name, laneNames);
    reportLaneByName.set(name, lane);
    if (lane) reportCounts[lane] += 1;
    else reportCounts.unlabeled += 1;
  }
  const globalOutbox = await readJson(join(queueDir, 'queue-outbox.json'));
  const globalCurrentOutbox = await readJson(join(queueDir, 'outbox.json'));
  const laneMeta = {};
  laneDefs.forEach((lane, index) => {
    laneMeta[lane.name] = {
      ...laneResults[index].meta,
      counts: deriveCounts(laneResults[index].cards),
      reports: reportFiles.filter((name) => reportLaneByName.get(name) === lane.name).length,
      stop: stopLanes[lane.name],
    };
  });
  const failures = await collectFailures(queueDir, reportFiles, laneDefs, laneNames);
  const counts = deriveCounts(cards);
  const active = status?.active?.data && typeof status.active.data === 'object' ? status.active.data : null;
  const sessions = extractSessions(status).map((session) => normalizeSession(session, active)).filter(Boolean);
  const snapshot = {
    contractVersion: CONTRACT_VERSION,
    collectorVersion: COLLECTOR_VERSION,
    sampledAt: now.toISOString(),
    stale: false,
    lanes: laneMeta,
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
      lanes: laneMeta,
    },
    queue: { counts, cards, stopPresent, stop },
    failures,
    sessions,
    alerts: deriveAlerts({ cards, counts, stopPresent, stop, silentMinutes, now: now.getTime() }),
    totals: deriveTotals(cards),
  };

  // Opt-in remote host pull: no valid `remoteHosts` config => zero network
  // calls and the snapshot shape is unchanged (no `hosts`, no `remoteSkipped`).
  const remoteHostDefs = normalizeRemoteHosts(remoteHosts);
  if (remoteHostDefs.length === 0) return snapshot;

  const remoteResults = await collectRemoteHosts({
    hosts: remoteHostDefs,
    timeoutMs: normalizeRemoteTimeout(remoteTimeoutMs),
    nowMs: now.getTime(),
  });
  const mergedCards = [...cards];
  const seenCardIds = new Set(cards.map((card) => String(card.id ?? '')));
  const mergedSessions = [...sessions];
  const seenSessionIds = new Set(sessions.map((session) => String(session.id ?? '')));
  const hosts = [];
  let remoteSkipped = 0;
  for (const result of remoteResults) {
    let hostSkipped = 0;
    for (const card of result.cards) {
      if (seenCardIds.has(card.id)) {
        remoteSkipped += 1;
        hostSkipped += 1;
        continue;
      }
      seenCardIds.add(card.id);
      mergedCards.push(card);
    }
    for (const session of result.sessions) {
      if (seenSessionIds.has(session.id)) {
        remoteSkipped += 1;
        hostSkipped += 1;
        continue;
      }
      seenSessionIds.add(session.id);
      mergedSessions.push(session);
    }
    hosts.push({ ...result.host, skipped: hostSkipped });
  }
  const mergedCounts = deriveCounts(mergedCards);
  return {
    ...snapshot,
    queue: { ...snapshot.queue, counts: mergedCounts, cards: mergedCards },
    sessions: mergedSessions,
    alerts: deriveAlerts({ cards: mergedCards, counts: mergedCounts, stopPresent, stop, silentMinutes, now: now.getTime() }),
    totals: deriveTotals(mergedCards),
    hosts,
    remoteSkipped,
  };
}
