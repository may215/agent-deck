// Agent Deck collector core — read-only, local-first, zero dependencies.
// Reads configured lane queues (default main/side, 1..N lanes), per-lane and
// global outbox/state/reports/STOP, and an optional status probe JSON,
// emits the normalized snapshot contract.
import { lstat, readFile, readdir, stat } from 'node:fs/promises';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import {
  redact,
  normalizeRemoteHosts,
  normalizeRemoteTimeout,
  collectRemoteHosts,
} from './remoteHosts.js';

export { redact, normalizeRemoteHosts };

export const CONTRACT_VERSION = '1.0.0';
export const COLLECTOR_VERSION = '1.7.0';

// Bridge progress artifacts read by the collector (fixed safe basenames in
// queueDir/bridge dir). Same shape/limits as bridge/progress-events.mjs.
export const PROGRESS_EVENTS_FILE = 'progress-events.jsonl';
export const PROGRESS_HEARTBEAT_FILE = 'progress-heartbeat.json';
export const PROGRESS_EVENTS_MAX_BYTES = 2 * 1024 * 1024;
export const PROGRESS_EVENTS_MAX = 500;
export const PROGRESS_EVENT_TYPES = Object.freeze([
  'card_started',
  'card_done',
  'card_failed',
  'card_stuck',
  'queue_empty',
  'stop',
  'disconnect',
]);
const PROGRESS_EVENT_LINE_MAX = 16384;
const PROGRESS_HEARTBEAT_MAX_BYTES = 64 * 1024;

// Card claims + history artifacts written by the bridge (fixed safe basenames).
export const CARD_CLAIMS_FILE = 'card-claims.json';
export const CARD_HISTORY_FILE = 'card-history.jsonl';
export const CARD_CLAIMS_MAX_BYTES = 2 * 1024 * 1024;
export const CARD_HISTORY_MAX_EVENTS = 2000;
export const CARD_HISTORY_PER_CARD = 100;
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
const CARD_HISTORY_TYPE_SET = new Set(CARD_HISTORY_TYPES);

// Operator card controls + audit artifacts written by the deck/bridge.
export const CARD_CONTROLS_FILE = 'card-control.json';
export const CARD_CONTROL_AUDIT_FILE = 'card-control-history.jsonl';
export const CARD_CONTROLS_MAX_BYTES = 1024 * 1024;
export const CARD_CONTROL_AUDIT_MAX_EVENTS = 2000;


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

// --- Failure triage artifacts (Card 11 bridge, read-only) ------------------
// The collector reads two fixed safe basenames from the queue/bridge dir
// (`failure-audit.jsonl`, `needs-me.json`) plus optional `triage` /
// `triage_state` blocks already present on report/outbox JSON. Absent or
// disabled triage artifacts leave legacy failure entries byte-for-byte
// identical (no additive fields are attached when nothing is known).
const TRIAGE_AUDIT_FILE = 'failure-audit.jsonl';
const TRIAGE_NEEDS_ME_FILE = 'needs-me.json';
const TRIAGE_MAX_BYTES = 2 * 1024 * 1024;
const TRIAGE_CLASSES = new Set(['budget', 'transient', 'error', 'decision']);
const TRIAGE_STATUSES = new Set(['retrying', 'requeued', 'requeued-split', 'parked', 'stopped', 'archived']);
const TRIAGE_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const TRIAGE_DONE_RE = /^(done|succeeded|completed|ok)$/;

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function triageInt(value, { min = 1, max = 100 } = {}) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  const i = Math.floor(n);
  if (i < min || i > max) return null;
  return i;
}

function shortTriageText(value, max = 200) {
  if (typeof value !== 'string') return null;
  const out = redact(value).replace(/\s+/g, ' ').trim();
  if (!out) return null;
  return out.slice(0, max);
}

function isoOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && value.trim() && Number.isFinite(Date.parse(value))) return value.trim();
  return null;
}

function triageId(value) {
  return typeof value === 'string' && TRIAGE_ID_RE.test(value) ? value : null;
}

function validTriageClass(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return TRIAGE_CLASSES.has(v) ? v : null;
}

function triageStatus(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  return TRIAGE_STATUSES.has(v) ? v : null;
}

function resolutionFromStatus(status) {
  if (status === 'retrying') return 'retrying';
  if (status === 'requeued-split') return 'split';
  if (status === 'requeued') return 'requeued';
  if (status === 'parked') return 'parked';
  if (status === 'archived') return 'archived';
  return null;
}

function resolutionFromEvent(event) {
  if (event === 'retried') return 'retrying';
  if (event === 'split') return 'split';
  if (event === 'split-child') return 'requeued';
  if (event === 'parked') return 'parked';
  if (event === 'archived') return 'archived';
  return null;
}

// Classification -> additive FailureKind value while preserving existing
// classifyFailure kinds for entries without a classification.
function kindFromClassification(classification, legacyKind) {
  if (classification === 'budget') return 'budget';
  if (classification === 'decision') return 'decision';
  if (classification === 'error') return 'error';
  if (classification === 'transient') return 'failed';
  return legacyKind ?? null;
}

function normalizeTriageEvidence(raw) {
  if (!isPlainObject(raw)) return null;
  const errors = (Array.isArray(raw.errors) ? raw.errors : [])
    .filter((e) => typeof e === 'string' && e.trim())
    .slice(0, 3)
    .map((e) => shortTriageText(e, 200))
    .filter(Boolean);
  return {
    classification: validTriageClass(raw.classification),
    attempts: triageInt(raw.attempts ?? raw.attempt),
    maxAttempts: triageInt(raw.max_attempts ?? raw.maxAttempts),
    errors,
    lastError: raw.last_error != null
      ? shortTriageText(String(raw.last_error), 200)
      : (raw.lastError != null ? shortTriageText(String(raw.lastError), 200) : null),
    lastState: raw.last_state != null
      ? shortTriageText(String(raw.last_state), 80)
      : (raw.lastState != null ? shortTriageText(String(raw.lastState), 80) : null),
    sourceCardId: triageId(raw.source_card_id ?? raw.sourceCardId),
    auditRef: raw.audit_ref != null
      ? shortTriageText(String(raw.audit_ref), 200)
      : (raw.auditRef != null ? shortTriageText(String(raw.auditRef), 200) : null),
    nextAttemptAt: isoOrNull(raw.next_attempt_at ?? raw.nextAttemptAt),
    ...extractTimeoutEvidence(raw),
  };
}

// Additive timeout evidence fields (only present when the bridge actually
// reported a timeout; legacy entries keep their exact field set).
function extractTimeoutEvidence(raw) {
  if (!isPlainObject(raw)) return {};
  const out = {};
  const timeoutReason = raw.timeoutReason ?? raw.timeout_reason;
  if (typeof timeoutReason === 'string' && timeoutReason.trim()) {
    out.timeoutReason = shortTriageText(timeoutReason, 40);
  }
  const elapsed = triageInt(raw.elapsedMs ?? raw.elapsed_ms, { min: 0, max: 7 * 24 * 60 * 60 * 1000 });
  if (elapsed !== null) out.elapsedMs = elapsed;
  const limit = triageInt(raw.limitMs ?? raw.limit_ms, { min: 0, max: 7 * 24 * 60 * 60 * 1000 });
  if (limit !== null) out.limitMs = limit;
  const startedAt = isoOrNull(raw.startedAt ?? raw.started_at);
  if (startedAt) out.startedAt = startedAt;
  const endedAt = isoOrNull(raw.endedAt ?? raw.ended_at);
  if (endedAt) out.endedAt = endedAt;
  const lastProgressAt = isoOrNull(raw.lastProgressAt ?? raw.last_progress_at);
  if (lastProgressAt) out.lastProgressAt = lastProgressAt;
  const lastProgressKind = raw.lastProgressKind ?? raw.last_progress_kind;
  if (typeof lastProgressKind === 'string' && lastProgressKind.trim()) {
    out.lastProgressKind = shortTriageText(lastProgressKind, 40);
  }
  const changed = raw.changedSincePrevious ?? raw.changed_since_previous;
  if (typeof changed === 'string' && changed.trim()) {
    out.changedSincePrevious = shortTriageText(changed, 300);
  }
  const prevRaw = raw.previousAttempt ?? raw.previous_attempt;
  const prev = isPlainObject(prevRaw) ? prevRaw : null;
  if (prev) {
    out.previousAttempt = {};
    const pAttempt = triageInt(prev.attempt, { min: 1, max: 100 });
    if (pAttempt !== null) out.previousAttempt.attempt = pAttempt;
    const pElapsed = triageInt(prev.elapsedMs ?? prev.elapsed_ms, { min: 0, max: 7 * 24 * 60 * 60 * 1000 });
    if (pElapsed !== null) out.previousAttempt.elapsedMs = pElapsed;
    const pLimit = triageInt(prev.limitMs ?? prev.limit_ms, { min: 0, max: 7 * 24 * 60 * 60 * 1000 });
    if (pLimit !== null) out.previousAttempt.limitMs = pLimit;
    if (typeof prev.reason === 'string' && prev.reason.trim()) {
      out.previousAttempt.reason = shortTriageText(prev.reason, 40);
    }
    const pStarted = prev.startedAt ?? prev.started_at;
    if (typeof pStarted === 'string' && isoOrNull(pStarted)) {
      out.previousAttempt.startedAt = isoOrNull(pStarted);
    }
    const pEnded = prev.endedAt ?? prev.ended_at;
    if (typeof pEnded === 'string' && isoOrNull(pEnded)) {
      out.previousAttempt.endedAt = isoOrNull(pEnded);
    }
    const pKind = prev.lastProgressKind ?? prev.last_progress_kind;
    if (typeof pKind === 'string' && pKind.trim()) {
      out.previousAttempt.lastProgressKind = shortTriageText(pKind, 40);
    }
    if (Object.keys(out.previousAttempt).length === 0) delete out.previousAttempt;
  }
  return out;
}

// Extracts the additive `triage` block (and/or `triage_state`) from a report
// or outbox JSON object. Malformed blocks return null (treated as absent).
function extractTriageBlock(raw) {
  if (!isPlainObject(raw)) return null;
  const t = isPlainObject(raw.triage) ? raw.triage : null;
  const ts = typeof raw.triage_state === 'string' ? raw.triage_state : null;
  if (!t && !ts) return null;
  const status = triageStatus(t?.status) ?? triageStatus(ts);
  const classification = validTriageClass(t?.classification);
  if (!status && !classification) return null;
  const evidence = normalizeTriageEvidence(t?.evidence);
  const children = [];
  if (Array.isArray(t?.children)) {
    for (const child of t.children) {
      const id = triageId(child);
      if (id && !children.includes(id)) children.push(id);
      if (children.length >= 20) break;
    }
  }
  return {
    classification,
    status,
    resolution: resolutionFromStatus(status),
    attempt: triageInt(t?.attempt),
    maxAttempts: triageInt(t?.max_attempts ?? t?.maxAttempts),
    nextAttemptAt: isoOrNull(t?.next_attempt_at ?? t?.nextAttemptAt),
    sourceCardId: triageId(t?.source_card_id ?? t?.sourceCardId) ?? evidence?.sourceCardId ?? null,
    children,
    evidence,
    reason: t?.reason != null ? shortTriageText(String(t.reason), 200) : null,
    auditRef: t?.audit_ref != null
      ? shortTriageText(String(t.audit_ref), 200)
      : (t?.auditRef != null ? shortTriageText(String(t.auditRef), 200) : null),
    resolvedByCardId: triageId(t?.resolved_by_card_id ?? t?.resolvedByCardId),
  };
}

// Reads a fixed safe basename artifact without following symlinks; missing,
// non-regular, oversized (>2 MiB) or unreadable files yield null.
async function safeReadArtifactText(path, maxBytes) {
  try {
    const info = await lstat(path);
    if (!info || info.isSymbolicLink() || !info.isFile()) return null;
    if (info.size > maxBytes) return null;
    return await readFile(path, 'utf8');
  } catch {
    return null;
  }
}

function reportBaseParts(fileName, laneNames) {
  const fileNameLane = laneFromFileName(fileName, laneNames);
  const withoutExt = fileName.replace(/\.(json|md)$/i, '');
  const baseId = fileNameLane && withoutExt.startsWith(`${fileNameLane}-`)
    ? withoutExt.slice(fileNameLane.length + 1)
    : withoutExt;
  return { fileNameLane, baseId };
}

// Builds one legacy failure candidate from a report JSON plus its optional
// triage block. Returns null when the report is neither a legacy failure nor
// triage-marked.
function buildReportCandidate(raw, fileName, laneNames) {
  if (!isPlainObject(raw)) return null;
  const stateKind = classifyFailure(raw.state);
  const outcomeKind = classifyFailure(raw.outcome);
  const legacyKind = stateKind ?? outcomeKind;
  const block = extractTriageBlock(raw);
  if (!legacyKind && !(block && block.classification)) return null;
  let kind = legacyKind;
  if (block && block.classification) kind = kindFromClassification(block.classification, legacyKind);
  const { fileNameLane, baseId } = reportBaseParts(fileName, laneNames);
  const cardId = String(raw.id ?? raw.card_id ?? baseId);
  let reason;
  if (legacyKind) {
    reason = String(stateKind ? raw.state : raw.outcome);
  } else {
    reason = shortTriageText(
      block?.reason ?? raw.triage_state ?? raw.state ?? raw.outcome ?? block?.classification ?? kind,
      300
    ) ?? String(kind);
  }
  return {
    entry: {
      id: cardId,
      cardId,
      title: redact(String(raw.title ?? cardId)),
      lane: entryLane(raw.lane, fileNameLane, laneNames),
      kind,
      reason,
      source: 'report',
      occurredAt: raw.updated_at ?? raw.finished_at ?? raw.started_at ?? null,
      project: projectFromDirectory(raw.directory, raw.project),
      reportFile: fileName,
    },
    block,
  };
}

function buildOutboxCandidates(raw, spec, laneNames) {
  const candidates = [];
  const doneIds = [];
  if (!isPlainObject(raw)) return { candidates, doneIds };
  const lane = entryLane(raw.lane, spec.lane, laneNames);
  const push = (entry, block) => {
    if (!entry.kind) return;
    candidates.push({
      entry: {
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
      },
      block,
    });
  };
  if (spec.kind === 'current') {
    const stateKind = classifyFailure(raw.state);
    const outcomeKind = classifyFailure(raw.outcome);
    const errorKind = classifyFailure(raw.error);
    const legacyKind = stateKind ?? outcomeKind ?? errorKind;
    const block = extractTriageBlock(raw);
    let kind = legacyKind;
    if (block && block.classification) kind = kindFromClassification(block.classification, legacyKind);
    if (kind && (legacyKind || (block && block.classification))) {
      const cardId = String(raw.id ?? raw.card_id ?? spec.file);
      const reason = legacyKind
        ? (stateKind ? raw.state : outcomeKind ? raw.outcome : raw.error)
        : (shortTriageText(
          block?.reason ?? raw.triage_state ?? raw.state ?? raw.outcome ?? raw.error ?? block?.classification ?? kind,
          300
        ) ?? String(kind));
      push({
        cardId,
        title: raw.title ?? cardId,
        kind,
        reason,
        occurredAt: raw.finished_at ?? raw.updated_at ?? raw.started_at ?? null,
      }, block);
    } else if (!legacyKind) {
      const st = typeof raw.state === 'string' ? raw.state.trim().toLowerCase() : '';
      const oc = typeof raw.outcome === 'string' ? raw.outcome.trim().toLowerCase() : '';
      if (TRIAGE_DONE_RE.test(st) || TRIAGE_DONE_RE.test(oc)) doneIds.push(String(raw.id ?? raw.card_id ?? spec.file));
    }
  } else {
    const queueKind = classifyFailure(raw.state) ?? classifyFailure(raw.outcome);
    if (queueKind) {
      const queueId = String(raw.id ?? raw.queue_id ?? spec.file);
      push({ cardId: queueId, title: raw.title ?? queueId, kind: queueKind, reason: raw.state ?? raw.outcome }, null);
    }
    const results = Array.isArray(raw.results) ? raw.results : [];
    for (const item of results) {
      if (!isPlainObject(item)) continue;
      const stateKind = classifyFailure(item.state);
      const outcomeKind = classifyFailure(item.outcome);
      const errorKind = classifyFailure(item.error);
      const legacyKind = stateKind ?? outcomeKind ?? errorKind;
      const block = extractTriageBlock(item);
      let kind = legacyKind;
      if (block && block.classification) kind = kindFromClassification(block.classification, legacyKind);
      if (!kind || (!legacyKind && !(block && block.classification))) continue;
      const cardId = String(item.id ?? item.card_id ?? item.cardId ?? item.title ?? '');
      if (!cardId) continue;
      const reason = legacyKind
        ? (stateKind ? item.state : outcomeKind ? item.outcome : item.error)
        : (shortTriageText(
          block?.reason ?? item.triage_state ?? item.state ?? item.outcome ?? item.error ?? block?.classification ?? kind,
          300
        ) ?? String(kind));
      push({
        cardId,
        title: item.title ?? cardId,
        kind,
        reason,
        occurredAt: item.finished_at ?? item.updated_at ?? item.updatedAt ?? null,
      }, block);
    }
  }
  return { candidates, doneIds };
}

async function readTriageAudit(queueDir, laneNames) {
  const byCard = new Map();
  const childrenBySource = new Map();
  const text = await safeReadArtifactText(join(queueDir, TRIAGE_AUDIT_FILE), TRIAGE_MAX_BYTES);
  if (text == null) return { byCard, childrenBySource };
  const perCard = new Map();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isPlainObject(parsed)) continue;
    const cardId = triageId(parsed.card_id);
    if (!cardId) continue;
    const event = typeof parsed.event === 'string' && parsed.event.trim()
      ? shortTriageText(parsed.event, 60)
      : null;
    if (!event) continue;
    const status = triageStatus(parsed.status);
    const evidence = normalizeTriageEvidence(parsed.evidence);
    const sourceVersion = parsed.source_version === 'previous' || parsed.source_version === 'current'
      ? parsed.source_version
      : null;
    const legacy = parsed.legacy === true || sourceVersion === 'previous';
    const entry = {
      at: isoOrNull(parsed.at),
      event,
      status,
      classification: validTriageClass(parsed.classification),
      attempt: triageInt(parsed.attempt, { min: 0 }),
      sourceCardId: triageId(parsed.source_card_id),
      lane: laneOrNull(typeof parsed.lane === 'string' ? parsed.lane : null, laneNames),
      reason: parsed.reason != null ? shortTriageText(String(parsed.reason), 200) : null,
      evidence,
      auditRef: parsed.ref != null
        ? shortTriageText(String(parsed.ref), 200)
        : (parsed.audit_ref != null
          ? shortTriageText(String(parsed.audit_ref), 200)
          : (evidence?.auditRef ?? null)),
      resolution: resolutionFromStatus(status) ?? resolutionFromEvent(event),
      resolvedByCardId: triageId(parsed.resolved_by_card_id ?? parsed.resolvedByCardId),
      sourceVersion,
      legacy,
      children: Array.isArray(parsed.children)
        ? parsed.children.map(triageId).filter(Boolean).slice(0, 20)
        : [],
    };
    if (!perCard.has(cardId)) perCard.set(cardId, []);
    perCard.get(cardId).push(entry);
    if (event === 'split-child' && entry.sourceCardId && entry.sourceCardId !== cardId) {
      if (!childrenBySource.has(entry.sourceCardId)) childrenBySource.set(entry.sourceCardId, new Set());
      childrenBySource.get(entry.sourceCardId).add(cardId);
    }
    for (const childId of entry.children) {
      if (childId && childId !== cardId) {
        if (!childrenBySource.has(cardId)) childrenBySource.set(cardId, new Set());
        childrenBySource.get(cardId).add(childId);
      }
    }
  }
  for (const [cardId, events] of perCard) {
    events.sort((a, b) => String(a.at ?? '').localeCompare(String(b.at ?? '')));
    const last = events[events.length - 1];
    const pick = (field) => {
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const v = events[i][field];
        if (v !== null && v !== undefined) return v;
      }
      return null;
    };
    const pickEvidence = (field) => {
      for (let i = events.length - 1; i >= 0; i -= 1) {
        const v = events[i].evidence?.[field];
        if (v !== null && v !== undefined) return v;
      }
      return null;
    };
    const resolution = pick('resolution');
    const children = Array.from(childrenBySource.get(cardId) ?? []).slice(0, 20);
    let evidence = null;
    for (let i = events.length - 1; i >= 0; i -= 1) {
      if (events[i].evidence) {
        evidence = events[i].evidence;
        break;
      }
    }
    byCard.set(cardId, {
      hasTriage: true,
      classification: pick('classification'),
      resolution,
      attempt: pick('attempt') ?? pickEvidence('attempts'),
      maxAttempts: pickEvidence('maxAttempts'),
      nextAttemptAt: resolution === 'retrying' ? pickEvidence('nextAttemptAt') : null,
      sourceCardId: pick('sourceCardId'),
      children,
      evidence,
      reason: pick('reason'),
      lane: pick('lane'),
      title: null,
      occurredAt: last.at ?? null,
      auditRef: pick('auditRef'),
      resolvedByCardId: pick('resolvedByCardId'),
      sourceVersion: pick('sourceVersion'),
      legacy: events.some((e) => e.legacy === true),
      sourceKind: 'audit',
      reportFile: TRIAGE_AUDIT_FILE,
      project: null,
      auditCount: events.length + children.length,
      lastEvent: last.event,
      lastAt: last.at ?? null,
    });
  }
  // Split children whose parent has no own audit line still surface the
  // parent as a split failure.
  for (const [sourceId, childSet] of childrenBySource) {
    if (byCard.has(sourceId)) continue;
    const childIds = Array.from(childSet).slice(0, 20);
    const events = perCard.get(childIds[0]) ?? [];
    const last = events[events.length - 1] ?? null;
    byCard.set(sourceId, {
      hasTriage: true,
      classification: 'budget',
      resolution: 'split',
      attempt: last?.attempt ?? null,
      maxAttempts: null,
      nextAttemptAt: null,
      sourceCardId: sourceId,
      children: childIds,
      evidence: last?.evidence ?? null,
      reason: 'budget-split',
      lane: last?.lane ?? null,
      title: null,
      occurredAt: last?.at ?? null,
      auditRef: last?.auditRef ?? null,
      sourceKind: 'audit',
      reportFile: TRIAGE_AUDIT_FILE,
      project: null,
      auditCount: childIds.length,
      lastEvent: 'split-child',
      lastAt: last?.at ?? null,
    });
  }
  return { byCard, childrenBySource };
}

async function readTriageNeedsMe(queueDir, laneNames) {
  const out = new Map();
  const text = await safeReadArtifactText(join(queueDir, TRIAGE_NEEDS_ME_FILE), TRIAGE_MAX_BYTES);
  if (text == null) return out;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return out;
  }
  if (!isPlainObject(parsed) || !Array.isArray(parsed.items)) return out;
  for (const item of parsed.items) {
    if (!isPlainObject(item)) continue;
    const id = triageId(item.id) ?? triageId(item.card_id);
    if (!id) continue;
    if (item.status !== undefined && item.status !== null && String(item.status).trim().toLowerCase() !== 'parked') continue;
    const evidence = normalizeTriageEvidence(item.evidence);
    const classification = validTriageClass(item.classification) ?? evidence?.classification ?? 'error';
    const lane = laneOrNull(typeof item.lane === 'string' ? item.lane : null, laneNames);
    const rawEvidence = isPlainObject(item.evidence) ? item.evidence : null;
    const sourceCardId = triageId(item.source_card_id) ?? evidence?.sourceCardId ?? triageId(rawEvidence?.source_card_id) ?? null;
    const entry = {
      hasTriage: true,
      classification,
      resolution: 'parked',
      attempt: evidence?.attempts ?? triageInt(item.attempts),
      maxAttempts: evidence?.maxAttempts ?? triageInt(item.max_attempts ?? item.maxAttempts),
      nextAttemptAt: evidence?.nextAttemptAt ?? null,
      sourceCardId: sourceCardId ?? null,
      children: [],
      evidence,
      reason: item.reason != null ? shortTriageText(String(item.reason), 200) : classification,
      lane,
      title: item.title != null ? shortTriageText(String(item.title), 200) : id,
      occurredAt: isoOrNull(item.parked_at ?? item.updated_at ?? item.updatedAt),
      auditRef: item.audit_ref != null
        ? shortTriageText(String(item.audit_ref), 200)
        : (evidence?.auditRef ?? null),
      sourceKind: 'needs-me',
      reportFile: TRIAGE_NEEDS_ME_FILE,
      project: null,
    };
    const existing = out.get(id);
    if (!existing || String(entry.occurredAt ?? '') >= String(existing.occurredAt ?? '')) out.set(id, entry);
  }
  return out;
}

function triageFromBlock(block, entry) {
  return {
    hasTriage: true,
    classification: block.classification ?? null,
    resolution: block.resolution ?? null,
    attempt: block.attempt ?? null,
    maxAttempts: block.maxAttempts ?? null,
    nextAttemptAt: block.nextAttemptAt ?? null,
    sourceCardId: block.sourceCardId ?? null,
    children: Array.isArray(block.children) ? [...block.children] : [],
    evidence: block.evidence ?? null,
    reason: block.reason ?? null,
    lane: entry.lane ?? null,
    title: entry.title ?? null,
    occurredAt: entry.occurredAt ?? null,
    auditRef: block.auditRef ?? block.evidence?.auditRef ?? null,
    sourceKind: entry.source ?? 'report',
    reportFile: entry.reportFile ?? null,
    project: entry.project ?? null,
  };
}

const TRIAGE_PATCH_FIELDS = [
  'classification', 'resolution', 'attempt', 'maxAttempts', 'nextAttemptAt',
  'sourceCardId', 'evidence', 'reason', 'lane', 'title', 'occurredAt',
  'auditRef', 'sourceKind', 'reportFile', 'project', 'resolvedByCardId',
  'sourceVersion',
];

function mergeTriageEntry(existing, patch) {
  if (!existing) {
    return {
      ...patch,
      children: Array.isArray(patch.children) ? [...patch.children] : [],
      auditCount: patch.auditCount ?? 0,
      lastEvent: patch.lastEvent ?? null,
      lastAt: patch.lastAt ?? null,
    };
  }
  const out = { ...existing, children: Array.isArray(existing.children) ? [...existing.children] : [] };
  for (const field of TRIAGE_PATCH_FIELDS) {
    const v = patch[field];
    if (v !== null && v !== undefined) out[field] = v;
  }
  if (Array.isArray(patch.children) && patch.children.length > 0) {
    const merged = new Set([...out.children, ...patch.children]);
    out.children = Array.from(merged).slice(0, 20);
  }
  if (patch.legacy === true) out.legacy = true;
  if (patch.auditCount !== undefined && patch.auditCount !== null) {
    out.auditCount = existing.auditCount ?? patch.auditCount;
  }
  out.lastEvent = existing.lastEvent ?? patch.lastEvent ?? null;
  out.lastAt = existing.lastAt ?? patch.lastAt ?? null;
  return out;
}

function buildShortEvidence(tri) {
  const ev = isPlainObject(tri.evidence) ? tri.evidence : {};
  const classification = tri.classification ?? ev.classification ?? null;
  const attempts = tri.attempt ?? ev.attempts ?? null;
  const maxAttempts = tri.maxAttempts ?? ev.maxAttempts ?? null;
  const errors = Array.isArray(ev.errors)
    ? ev.errors.slice(0, 3).map((e) => shortTriageText(e, 200)).filter(Boolean)
    : [];
  const fallbackError = tri.reason ?? (errors.length > 0 ? errors[errors.length - 1] : null);
  const lastError = ev.lastError
    ? shortTriageText(ev.lastError, 200)
    : (fallbackError ? shortTriageText(fallbackError, 200) : null);
  return {
    classification,
    attempts,
    maxAttempts,
    errors,
    lastError,
    lastState: ev.lastState ? shortTriageText(ev.lastState, 80) : null,
    reason: tri.reason ? shortTriageText(tri.reason, 200) : null,
    auditRef: tri.auditRef ? shortTriageText(tri.auditRef, 200) : (ev.auditRef ?? null),
    nextAttemptAt: tri.nextAttemptAt ?? null,
    ...extractTimeoutEvidence(ev),
  };
}

function applyTriageToEntry(entry, tri) {
  const out = { ...entry };
  if (tri.classification) {
    const mapped = kindFromClassification(tri.classification, out.kind);
    if (mapped) out.kind = mapped;
  }
  out.classification = tri.classification ?? null;
  out.resolution = tri.resolution ?? null;
  out.attempt = tri.attempt ?? tri.evidence?.attempts ?? null;
  out.maxAttempts = tri.maxAttempts ?? tri.evidence?.maxAttempts ?? null;
  out.nextAttemptAt = tri.nextAttemptAt ?? null;
  out.sourceCardId = tri.sourceCardId ?? null;
  out.children = Array.isArray(tri.children) ? [...tri.children] : [];
  out.evidence = buildShortEvidence(tri);
  out.auditEvents = {
    count: tri.auditCount ?? 0,
    lastEvent: tri.lastEvent ?? null,
    lastAt: tri.lastAt ?? null,
  };
  // Legacy-triage lineage fields are additive: only present when known, so
  // existing triage entries keep their exact field set.
  if (tri.resolvedByCardId) out.resolvedByCardId = tri.resolvedByCardId;
  if (tri.sourceVersion) out.sourceVersion = tri.sourceVersion;
  if (tri.legacy === true) out.legacy = true;
  return out;
}

function buildTriageOnlyEntry(id, tri) {
  const kind = kindFromClassification(tri.classification, null) ?? 'error';
  const reason = shortTriageText(
    tri.reason ?? tri.evidence?.lastError ?? tri.classification ?? tri.resolution ?? 'failure',
    300
  ) ?? 'failure';
  const source = tri.sourceKind === 'needs-me' ? 'needs-me' : 'audit';
  const reportFile = tri.reportFile ?? (source === 'needs-me' ? TRIAGE_NEEDS_ME_FILE : TRIAGE_AUDIT_FILE);
  const entry = {
    id,
    cardId: id,
    title: shortTriageText(tri.title, 200) ?? id,
    lane: tri.lane ?? null,
    kind,
    reason,
    source,
    occurredAt: tri.occurredAt ?? tri.lastAt ?? null,
    project: tri.project ?? null,
    reportFile,
  };
  return applyTriageToEntry(entry, tri);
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
  const audit = await readTriageAudit(queueDir, laneNames);
  const needsMe = await readTriageNeedsMe(queueDir, laneNames);
  const doneIds = new Set();
  const chosen = new Map();
  const candidateScore = (entry) => (entry.source === 'report' ? 2 : 1) + (entry.lane ? 1 : 0);
  const keepCandidate = (entry, block) => {
    if (!entry || !entry.id) return;
    const existing = chosen.get(entry.id);
    if (!existing) {
      chosen.set(entry.id, { entry, block: block ?? null });
      return;
    }
    const existingScore = candidateScore(existing.entry);
    const nextScore = candidateScore(entry);
    const newer = String(entry.occurredAt ?? '') > String(existing.entry.occurredAt ?? '');
    if (nextScore > existingScore || (nextScore === existingScore && newer)) {
      chosen.set(entry.id, { entry, block: block ?? existing.block ?? null });
    } else if (block && !existing.block) {
      existing.block = block;
    }
  };
  for (const name of reportFiles.filter((f) => f.endsWith('.json'))) {
    const raw = await readJson(join(queueDir, 'reports', name));
    if (!isPlainObject(raw)) continue;
    const { baseId } = reportBaseParts(name, laneNames);
    if (!classifyFailure(raw.state) && !classifyFailure(raw.outcome)) {
      const st = typeof raw.state === 'string' ? raw.state.trim().toLowerCase() : '';
      const oc = typeof raw.outcome === 'string' ? raw.outcome.trim().toLowerCase() : '';
      if (TRIAGE_DONE_RE.test(st) || TRIAGE_DONE_RE.test(oc)) {
        doneIds.add(String(raw.id ?? raw.card_id ?? baseId));
      }
    }
    const candidate = buildReportCandidate(raw, name, laneNames);
    if (candidate) keepCandidate(candidate.entry, candidate.block);
  }
  for (const spec of buildOutboxSpecs(laneDefs)) {
    const raw = await readJson(join(queueDir, spec.file));
    const built = buildOutboxCandidates(raw, spec, laneNames);
    for (const id of built.doneIds) doneIds.add(id);
    for (const candidate of built.candidates) keepCandidate(candidate.entry, candidate.block);
  }

  // Triage index precedence: audit events -> needs-me parked -> current
  // report/outbox triage block (the live runner state wins for resolution).
  const triageMap = new Map();
  for (const [id, tri] of audit.byCard) triageMap.set(id, tri);
  for (const [id, item] of needsMe) {
    triageMap.set(id, mergeTriageEntry(triageMap.get(id), item));
  }
  for (const [id, picked] of chosen) {
    if (!picked.block) continue;
    const patch = triageFromBlock(picked.block, picked.entry);
    triageMap.set(id, mergeTriageEntry(triageMap.get(id), patch));
  }

  const finalByKey = new Map();
  const addFinal = (entry) => {
    if (!entry || !entry.id) return;
    const key = `${entry.id}|${entry.resolution ?? 'none'}`;
    const existing = finalByKey.get(key);
    if (!existing) {
      finalByKey.set(key, entry);
      return;
    }
    const score = (e) => (e.source === 'report' ? 2 : e.source === 'outbox' ? 1 : 0) + (e.lane ? 1 : 0);
    const existingScore = score(existing);
    const nextScore = score(entry);
    if (nextScore > existingScore
      || (nextScore === existingScore && String(entry.occurredAt ?? '') > String(existing.occurredAt ?? ''))) {
      finalByKey.set(key, entry);
    }
  };
  for (const [id, picked] of chosen) {
    const tri = triageMap.get(id);
    addFinal(tri ? applyTriageToEntry(picked.entry, tri) : picked.entry);
  }
  for (const [id, tri] of triageMap) {
    if (chosen.has(id)) continue;
    if (tri.sourceKind === 'audit' && doneIds.has(id)) continue;
    if (!tri.classification && !tri.resolution) continue;
    addFinal(buildTriageOnlyEntry(id, tri));
  }
  // Meir's 30.12 decision: previous-version archived failures are deleted from
  // the failures column (audit keeps the resolved_by link). Current-version
  // archived entries stay visible with the archived state; open retrying/split
  // /parked failures remain.
  return Array.from(finalByKey.values())
    .filter((entry) => !(entry.resolution === 'archived' && entry.legacy === true))
    .sort((a, b) =>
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
  const currentOutboxRunning =
    currentOutbox && typeof currentOutbox === 'object' && currentOutbox.state === 'running';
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
    const cardId = String(card.id ?? '');
    // The current outbox is the authoritative running card even after the
    // batch summary (queue-outbox.json) was marked done. Without this check a
    // live run whose summary already completed is misreported as waiting.
    if (currentOutboxRunning && hasRunningId && cardId === runningId && !runningAssigned) {
      runningAssigned = true;
      return { ...card, status: 'running' };
    }
    if (outbox?.state === 'running') {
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

export function deriveAlerts({ cards, counts, stopPresent, stop = null, silentMinutes = 20, waitingMinutes = 10, now = Date.now() }) {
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
    const explicitlyUnverified =
      card.verified === false ||
      (card.verification &&
        typeof card.verification === 'object' &&
        card.verification.status === 'unverified');
    if (card.status === 'done' && explicitlyUnverified) {
      alerts.push({ id: `unverified-${card.id}`, severity: 'warning', kind: 'unverified-done', cardId: card.id, lane: card.lane ?? null, message: `Done claimed without verification: ${card.title}`, since: card.updatedAt ?? null });
    }
    if (card.status === 'running' && card.lastActivityAt) {
      const silentMs = now - Date.parse(card.lastActivityAt);
      if (Number.isFinite(silentMs) && silentMs > silentMinutes * 60_000) {
        alerts.push({ id: `silent-${card.id}`, severity: 'critical', kind: 'silent-card', cardId: card.id, lane: card.lane ?? null, message: `Silent ${Math.floor(silentMs / 60_000)}m: ${card.title}`, since: card.lastActivityAt });
      }
    }
    if (card.status === 'waiting') {
      const sinceMs = card.waitingSince ? Date.parse(card.waitingSince) : NaN;
      const waitedMs = Number.isFinite(sinceMs)
        ? Math.max(0, now - sinceMs)
        : (Number.isFinite(card.waitingWaitedMs) ? card.waitingWaitedMs : NaN);
      const thresholdMs = Math.max(0, Number(waitingMinutes) * 60_000);
      if (card.waitingAlert === true || (Number.isFinite(waitedMs) && waitedMs >= thresholdMs)) {
        const mins = Math.max(1, Math.floor(waitedMs / 60_000) || Math.round(waitedMs / 60_000));
        const reason = card.waitingReason || 'waiting_without_run';
        const by = card.waitingBlockedBy;
        const holder = by && (by.lane || by.card_id)
          ? ` held_by ${by.lane ?? '?'}/${by.card_id ?? '?'}`
          : '';
        alerts.push({
          id: `waiting-stuck-${card.id}`,
          severity: 'warning',
          kind: 'waiting-stuck',
          cardId: card.id,
          lane: card.lane ?? null,
          message: `Waiting ${mins}m without a run: ${card.title} (${reason}${holder})`,
          since: card.waitingSince ?? null,
          reason,
          waitedMinutes: mins,
        });
      }
    }
  }
  return alerts;
}

function sanitizeWaitingEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
  if (!id) return null;
  const sinceMs = typeof raw.since === 'string' ? Date.parse(raw.since) : NaN;
  const reason = typeof raw.reason === 'string' && raw.reason ? redact(raw.reason).slice(0, 120) : null;
  const by = raw.blocked_by && typeof raw.blocked_by === 'object' && !Array.isArray(raw.blocked_by)
    ? {
        lane: typeof raw.blocked_by.lane === 'string' ? raw.blocked_by.lane : null,
        card_id: typeof raw.blocked_by.card_id === 'string' ? raw.blocked_by.card_id : null,
      }
    : null;
  const waitedMs = typeof raw.waited_ms === 'number' && Number.isFinite(raw.waited_ms) && raw.waited_ms >= 0
    ? raw.waited_ms
    : null;
  return {
    id,
    reason,
    since: Number.isFinite(sinceMs) ? new Date(sinceMs).toISOString() : null,
    blockedBy: by,
    alert: raw.alert === true,
    waitedMs,
  };
}

function collectWaitingEntries(outbox, waitingFile) {
  const byId = new Map();
  for (const list of [waitingFile?.waiting, outbox?.waiting]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const entry = sanitizeWaitingEntry(raw);
      if (entry && !byId.has(entry.id)) byId.set(entry.id, entry);
    }
  }
  return byId;
}

function cardTokensAll(card) {
  if (typeof card?.tokens === 'number') return Number.isFinite(card.tokens) ? card.tokens : 0;
  if (card?.tokens && typeof card.tokens === 'object') {
    return (
      (Number(card.tokens.input) || 0) +
      (Number(card.tokens.output) || 0) +
      (Number(card.tokens.reasoning) || 0) +
      (Number(card.tokens.cacheRead) || 0) +
      (Number(card.tokens.cacheWrite) || 0)
    );
  }
  return 0;
}

export function deriveTotals(cards) {
  const totals = { tokensToday: 0, costTodayUsd: 0, completedToday: 0 };
  for (const card of cards) {
    totals.tokensToday += cardTokensAll(card);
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
  const summary = sanitizeCardSummary(card.summary);
  const receiptsRaw = card.verificationReceipts ?? card.verification_receipts
    ?? summary?.verification?.receipts;
  const receiptList = (Array.isArray(receiptsRaw) ? receiptsRaw : []).map(sanitizeReceipt).filter(Boolean);
  const warningsRaw = card.watchdogWarnings ?? card.watchdog_warnings ?? summary?.watchdog?.warnings;
  const overlapsRaw = card.overlapWarnings ?? card.overlap_warnings ?? summary?.overlaps;
  const next = {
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
  if (summary) {
    next.summary = summary;
    next.summaryCompact = summary.compact || null;
  }
  if (receiptList.length > 0) next.verificationReceipts = receiptList;
  if (Array.isArray(warningsRaw)) {
    next.watchdogWarnings = warningsRaw.map(sanitizeWatchdogWarning).filter(Boolean).slice(0, 20);
  }
  if (Array.isArray(overlapsRaw)) {
    next.overlapWarnings = overlapsRaw.map(sanitizeOverlapWarning).filter(Boolean).slice(0, 100);
  }
  if (typeof card.workdir === 'string' && card.workdir.trim()) next.workdir = redact(card.workdir);
  return next;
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

// Attaches heartbeat/timeout/attempt metadata from the lane state retries map
// and the current outbox to each card. Additive and null-safe: absent data
// leaves the legacy card shape per field (no fabricated values).
export function applyNeedsMeToCards(cards, needsMeMap) {
  if (!(needsMeMap instanceof Map) || needsMeMap.size === 0) return cards;
  return (Array.isArray(cards) ? cards : []).map((card) => {
    if (!isPlainObject(card)) return card;
    const item = needsMeMap.get(String(card.id ?? ''));
    if (!item) return card;
    const next = { ...card };
    if (item.reason) next.needsMeReason = shortTriageText(item.reason, 200);
    if (item.classification) next.needsMeClassification = item.classification;
    if (item.evidence?.timeoutReason) next.timeoutReason = item.evidence.timeoutReason;
    if (item.evidence?.elapsedMs !== undefined && item.evidence?.elapsedMs !== null) {
      next.timeoutElapsedMs = item.evidence.elapsedMs;
    }
    if (item.evidence?.limitMs !== undefined && item.evidence?.limitMs !== null) {
      next.timeoutLimitMs = item.evidence.limitMs;
    }
    if (next.attempt === null || next.attempt === undefined) {
      const attempt = triageInt(item.attempt ?? item.evidence?.attempts, { min: 1, max: 100 });
      if (attempt !== null) next.attempt = attempt;
    }
    if (next.maxAttempts === null || next.maxAttempts === undefined) {
      const maxAttempts = triageInt(item.maxAttempts ?? item.evidence?.maxAttempts, { min: 1, max: 10 });
      if (maxAttempts !== null) next.maxAttempts = maxAttempts;
    }
    return next;
  });
}

export function applyCardRuntimeMeta(cards, { currentOutbox = null, state = null, now = new Date() } = {}) {
  const nowMs = now instanceof Date ? now.getTime() : Date.parse(now);
  const effectiveNow = Number.isFinite(nowMs) ? nowMs : Date.now();
  const retries = isPlainObject(state?.retries) ? state.retries : {};
  const currentId = isPlainObject(currentOutbox)
    ? String(currentOutbox.id ?? currentOutbox.card_id ?? '')
    : '';
  const live = isPlainObject(currentOutbox) && currentOutbox.state === 'running' ? currentOutbox : null;
  return (Array.isArray(cards) ? cards : []).map((card) => {
    if (!isPlainObject(card)) return card;
    const id = String(card.id ?? '');
    const retry = isPlainObject(retries[id]) ? retries[id] : null;
    const next = { ...card };
    if (live && currentId && currentId === id) {
      const startedAt = isoOrNull(live.started_at ?? live.startedAt);
      if (startedAt) {
        next.startedAt = startedAt;
        const startMs = Date.parse(startedAt);
        if (Number.isFinite(startMs) && effectiveNow >= startMs) {
          next.elapsedMinutes = Math.round(((effectiveNow - startMs) / 60000) * 10) / 10;
        }
      }
      const heartbeatAt = isoOrNull(live.heartbeat_at ?? live.heartbeatAt ?? live.updated_at ?? live.updatedAt);
      if (heartbeatAt) next.heartbeatAt = heartbeatAt;
      const lastProgressAt = isoOrNull(live.last_progress_at ?? live.lastProgressAt);
      if (lastProgressAt) next.lastProgressAt = lastProgressAt;
      if (typeof live.last_progress_kind === 'string' && live.last_progress_kind.trim()) {
        next.lastProgressKind = shortTriageText(live.last_progress_kind, 40);
      }
      if (!next.lastActivityAt && (lastProgressAt || heartbeatAt)) {
        next.lastActivityAt = lastProgressAt ?? heartbeatAt;
      }
      if (!next.tokens && isPlainObject(live.tokens)) next.tokens = live.tokens;
      const attempt = triageInt(live.attempt, { min: 1, max: 100 });
      if (attempt !== null) next.attempt = attempt;
      const maxAttempts = triageInt(live.max_attempts ?? live.maxAttempts, { min: 1, max: 10 });
      if (maxAttempts !== null) next.maxAttempts = maxAttempts;
      const timeoutMinutes = finiteOrNull(live.timeout_minutes ?? live.timeoutMinutes);
      if (timeoutMinutes !== null && timeoutMinutes > 0) {
        next.budget = { ...(isPlainObject(next.budget) ? next.budget : {}), maxMinutes: timeoutMinutes };
      }
      const timeoutReason = typeof live.timeout_reason === 'string' && live.timeout_reason.trim()
        ? shortTriageText(live.timeout_reason, 40)
        : (isPlainObject(live.timeout) && typeof live.timeout.reason === 'string'
          ? shortTriageText(live.timeout.reason, 40)
          : null);
      if (timeoutReason) next.timeoutReason = timeoutReason;
      const liveSummary = sanitizeCardSummary(live.summary);
      if (liveSummary) {
        next.summary = liveSummary;
        next.summaryCompact = liveSummary.compact || null;
        if (liveSummary.verification.receipts.length > 0) {
          next.verificationReceipts = liveSummary.verification.receipts;
        }
        if (liveSummary.overlaps.length > 0) next.overlapWarnings = liveSummary.overlaps;
        if (liveSummary.watchdog.warnings.length > 0) {
          next.watchdogWarnings = liveSummary.watchdog.warnings;
        }
      }
      if (Array.isArray(live.overlap_warnings) && live.overlap_warnings.length > 0) {
        next.overlapWarnings = live.overlap_warnings.map(sanitizeOverlapWarning).filter(Boolean);
      }
      if (Array.isArray(live.watchdog_warnings) && live.watchdog_warnings.length > 0) {
        next.watchdogWarnings = live.watchdog_warnings.map(sanitizeWatchdogWarning).filter(Boolean);
      }
      if (typeof live.workdir === 'string' && live.workdir.trim()) next.workdir = redact(live.workdir);
    }
    if (retry) {
      if (next.attempt === null || next.attempt === undefined) {
        const attempt = triageInt(retry.attempt, { min: 1, max: 100 });
        if (attempt !== null) next.attempt = attempt;
      }
      if (next.maxAttempts === null || next.maxAttempts === undefined) {
        const maxAttempts = triageInt(retry.max_attempts, { min: 1, max: 10 });
        if (maxAttempts !== null) next.maxAttempts = maxAttempts;
      }
      const notBefore = isoOrNull(retry.not_before);
      if (notBefore) next.retryNotBefore = notBefore;
      if (typeof retry.timeout_reason === 'string' && retry.timeout_reason.trim()) {
        next.timeoutReason = shortTriageText(retry.timeout_reason, 40);
      }
      const elapsed = triageInt(retry.elapsed_ms, { min: 0, max: 7 * 24 * 60 * 60 * 1000 });
      if (elapsed !== null) next.timeoutElapsedMs = elapsed;
      const limit = triageInt(retry.limit_ms, { min: 0, max: 7 * 24 * 60 * 60 * 1000 });
      if (limit !== null) next.timeoutLimitMs = limit;
      if (typeof retry.changed_since_previous === 'string' && retry.changed_since_previous.trim()) {
        next.changedSincePrevious = shortTriageText(retry.changed_since_previous, 300);
      }
    }
    if (next.status === 'waiting' && next.waitingSince) {
      const sinceMs = Date.parse(next.waitingSince);
      if (Number.isFinite(sinceMs) && effectiveNow >= sinceMs) {
        next.waitingElapsedMinutes = Math.round(((effectiveNow - sinceMs) / 60000) * 10) / 10;
      }
    }
    return next;
  });
}

async function readLane(queueDir, lane, laneNames, claimArtifacts = null, historyArtifacts = null, now = new Date()) {
  const { queueId, cards: rawCards } = await readLaneQueue(queueDir, lane);
  const outbox = await readFirstJson(queueDir, [lane.queueOutbox, ...lane.mirrorQueueOutbox]);
  const currentOutbox = await readFirstJson(queueDir, [lane.outbox, ...lane.mirrorOutbox]);
  let state = await readJson(join(queueDir, lane.state));
  if (state == null && lane.legacyState && lane.legacyState !== lane.state) {
    state = await readJson(join(queueDir, lane.legacyState));
  }
  const waitingFile = await readJson(join(queueDir, `waiting-${lane.name}.json`));
  const waitingById = collectWaitingEntries(outbox, waitingFile);
  const statusCards = applyOutboxStatuses(rawCards, outbox, currentOutbox);
  const cards = statusCards.map((card) => {
    const normalized = normalizeCard(card, lane.name, laneNames);
    const id = String(normalized.id ?? '');
    const withClaim = {
      ...normalized,
      claim: claimArtifacts?.byCard?.get(id) ?? null,
      history: historyArtifacts?.byCard?.get(id) ?? [],
    };
    if (withClaim.status !== 'waiting') return withClaim;
    const w = waitingById.get(String(withClaim.id ?? ''));
    if (!w) return withClaim;
    return {
      ...withClaim,
      waitingReason: w.reason,
      waitingSince: w.since,
      waitingBlockedBy: w.blockedBy,
      waitingAlert: w.alert,
      waitingWaitedMs: w.waitedMs,
    };
  });
  return {
    cards: applyCardRuntimeMeta(cards, { currentOutbox, state, now }),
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

// --- Real report ingestion (read-only) -------------------------------------
// Reads reports/*.json from the queue directory, deduplicates re-exported
// copies of the same report, extracts only verifiable evidence from the
// report text, and enriches queue cards, history, daily metrics and heatmap.
// No values are invented: absent data stays null/empty.
const DAY_MS = 24 * 60 * 60 * 1000;
const REPORT_TEXT_MAX = 5000;
const HISTORY_SESSION_LIMIT = 80;
const HEATMAP_SLOT_LABELS = ['00–04', '04–08', '08–12', '12–16', '16–20', '20–24'];
const REPORT_PASS_RE = /\bPASS\b|\bpassed\b|exit\s*0|עבר(?:ה|ו)? בהצלחה|הכל ירוק|ירוק(?:ה|ים)?|0\s*כשל|0\s*failed|0\s*errors|(?:בדיקות|טסטים|tests?)[^\n]{0,80}\d+\s*\/\s*\d+/i;
const REPORT_PROGRESS_RE = /מריץ (?:כעת|כרגע)|ממתין לתוצא(?:ה|ות)/;

function finiteOrNull(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function shortReportText(value, max) {
  const out = String(value ?? '').replace(/\s+/g, ' ').trim();
  if (!out) return '';
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

function normalizeReportTokens(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { input: raw, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cache = raw.cache && typeof raw.cache === 'object' ? raw.cache : {};
  const input = finiteOrNull(raw.input);
  const output = finiteOrNull(raw.output);
  const reasoning = finiteOrNull(raw.reasoning);
  const cacheRead = finiteOrNull(cache.read ?? raw.cacheRead);
  const cacheWrite = finiteOrNull(cache.write ?? raw.cacheWrite);
  if (input === null && output === null && reasoning === null && cacheRead === null && cacheWrite === null) {
    return null;
  }
  return {
    input: input ?? 0,
    output: output ?? 0,
    reasoning: reasoning ?? 0,
    cacheRead: cacheRead ?? 0,
    cacheWrite: cacheWrite ?? 0,
  };
}

function tokensAll(tokens) {
  if (!tokens || typeof tokens !== 'object') return 0;
  return (
    (Number(tokens.input) || 0) +
    (Number(tokens.output) || 0) +
    (Number(tokens.reasoning) || 0) +
    (Number(tokens.cacheRead) || 0) +
    (Number(tokens.cacheWrite) || 0)
  );
}

function tokensActive(tokens) {
  if (!tokens || typeof tokens !== 'object') return 0;
  return (Number(tokens.input) || 0) + (Number(tokens.output) || 0) + (Number(tokens.reasoning) || 0);
}

function reportDurationMinutes(report) {
  if (!report?.startedAt || !report?.finishedAt) return null;
  const start = Date.parse(report.startedAt);
  const end = Date.parse(report.finishedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round(((end - start) / 60000) * 10) / 10;
}

function hasVerificationContradiction(verification) {
  return Boolean(
    verification &&
      verification.testsPassed !== null &&
      verification.testsPassed !== undefined &&
      verification.testsTotal !== null &&
      verification.testsTotal !== undefined &&
      verification.testsPassed < verification.testsTotal
  );
}

function summaryText(value, max = 200) {
  if (typeof value !== 'string') return null;
  const clean = redact(value).replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(0, max - 3)) + '...';
}

function summaryInt(value, max = 1_000_000_000) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return Math.min(Math.floor(value), max);
}

function sanitizeReceipt(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const command = summaryText(raw.command, 160);
  if (!command) return null;
  const kind = ['test', 'lint', 'typecheck', 'build', 'check'].includes(raw.kind) ? raw.kind : 'check';
  return {
    kind,
    command,
    ok: raw.ok === true,
    exitCode: typeof raw.exit_code === 'number' && Number.isFinite(raw.exit_code) ? raw.exit_code : null,
    passed: summaryInt(raw.passed),
    failed: summaryInt(raw.failed),
    total: summaryInt(raw.total),
  };
}

function sanitizeOverlapWarning(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const path = summaryText(raw.path, 300);
  const withCard = summaryText(raw.with_card ?? raw.withCard, 80);
  if (!path || !withCard) return null;
  return {
    path,
    withCard,
    withLane: summaryText(raw.with_lane ?? raw.withLane, 40),
    withWorkdir: summaryText(raw.with_workdir ?? raw.withWorkdir, 300),
    withBranch: summaryText(raw.with_branch ?? raw.withBranch, 120),
  };
}

function sanitizeWatchdogWarning(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const code = summaryText(raw.code, 40);
  if (!code) return null;
  const out = {
    code,
    message: summaryText(raw.message, 240) || '',
    at: summaryText(raw.at, 40),
  };
  for (const key of ['observed', 'threshold', 'observed_ms', 'threshold_ms']) {
    const n = summaryInt(raw[key]);
    if (n !== null) out[key] = n;
  }
  const signature = summaryText(raw.signature, 200);
  if (signature) out.signature = signature;
  return out;
}

export function sanitizeCardSummary(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const gitRaw = raw.git && typeof raw.git === 'object' && !Array.isArray(raw.git) ? raw.git : {};
  const commits = (Array.isArray(gitRaw.commits) ? gitRaw.commits : [])
    .map((c) => ({
      sha: summaryText(c?.sha, 16),
      subject: summaryText(c?.subject, 160) || '',
    }))
    .filter((c) => c.sha)
    .slice(0, 20);
  const uncommitted = (Array.isArray(gitRaw.uncommitted) ? gitRaw.uncommitted : [])
    .map((line) => summaryText(line, 300))
    .filter(Boolean)
    .slice(0, 50);
  const changedFiles = (Array.isArray(gitRaw.changed_files) ? gitRaw.changed_files : [])
    .map((f) => {
      const path = summaryText(typeof f === 'string' ? f : f?.path, 300);
      if (!path) return null;
      return {
        path,
        status: summaryText(f?.status, 20) || 'modified',
        additions: summaryInt(f?.additions) ?? 0,
        deletions: summaryInt(f?.deletions) ?? 0,
      };
    })
    .filter(Boolean)
    .slice(0, 50);
  const verificationRaw = raw.verification && typeof raw.verification === 'object' ? raw.verification : {};
  const receipts = (Array.isArray(verificationRaw.receipts) ? verificationRaw.receipts : [])
    .map(sanitizeReceipt)
    .filter(Boolean);
  const status = ['verified', 'failed', 'unverified'].includes(verificationRaw.status)
    ? verificationRaw.status
    : 'unverified';
  const verification = {
    status,
    ok: verificationRaw.ok === true,
    verified: verificationRaw.verified === true,
    receiptsCount: summaryInt(verificationRaw.receipts_count ?? verificationRaw.receiptsCount) ?? receipts.length,
    passedReceipts: summaryInt(verificationRaw.passed_receipts ?? verificationRaw.passedReceipts) ?? 0,
    failedReceipts: summaryInt(verificationRaw.failed_receipts ?? verificationRaw.failedReceipts) ?? 0,
    passed: summaryInt(verificationRaw.passed),
    failed: summaryInt(verificationRaw.failed),
    total: summaryInt(verificationRaw.total),
    evidence: summaryText(verificationRaw.evidence, 240),
    receipts,
  };
  const overlaps = (Array.isArray(raw.overlaps) ? raw.overlaps : [])
    .map(sanitizeOverlapWarning)
    .filter(Boolean)
    .slice(0, 100);
  const watchdogRaw = raw.watchdog && typeof raw.watchdog === 'object' ? raw.watchdog : {};
  const warnings = (Array.isArray(watchdogRaw.warnings) ? watchdogRaw.warnings : [])
    .map(sanitizeWatchdogWarning)
    .filter(Boolean)
    .slice(0, 20);
  const worktreeRaw = raw.worktree && typeof raw.worktree === 'object' ? raw.worktree : null;
  return {
    version: 1,
    cardId: summaryText(raw.card_id ?? raw.cardId, 80),
    state: summaryText(raw.state, 40),
    compact: summaryText(raw.compact, 500) || '',
    git: {
      available: gitRaw.available === true,
      repoRoot: summaryText(gitRaw.repo_root ?? gitRaw.repoRoot, 400),
      branch: summaryText(gitRaw.branch, 120),
      head: summaryText(gitRaw.head, 16),
      base: summaryText(gitRaw.base, 16),
      commits,
      uncommitted,
      uncommittedCount: summaryInt(gitRaw.uncommitted_count ?? gitRaw.uncommittedCount) ?? uncommitted.length,
      changedFiles,
      additions: summaryInt(gitRaw.additions) ?? 0,
      deletions: summaryInt(gitRaw.deletions) ?? 0,
    },
    verification,
    overlaps,
    watchdog: { warnings },
    worktree: worktreeRaw
      ? {
          path: summaryText(worktreeRaw.path, 400),
          branch: summaryText(worktreeRaw.branch, 120),
          baseSha: summaryText(worktreeRaw.base_sha ?? worktreeRaw.baseSha, 24),
          created: worktreeRaw.created === true,
          cleanup: worktreeRaw.cleanup && typeof worktreeRaw.cleanup === 'object'
            ? {
                ok: worktreeRaw.cleanup.ok === true,
                removed: worktreeRaw.cleanup.removed === true,
                reason: summaryText(worktreeRaw.cleanup.reason, 60),
              }
            : null,
        }
      : null,
    verifiedDone: raw.verified_done === true || raw.verifiedDone === true,
  };
}

function structuredVerification(raw) {
  const summary = raw?.summary && typeof raw.summary === 'object' && !Array.isArray(raw.summary)
    ? raw.summary
    : null;
  const rawReceipts = Array.isArray(summary?.verification?.receipts)
    ? summary.verification.receipts
    : Array.isArray(raw?.verification_receipts)
      ? raw.verification_receipts
      : Array.isArray(raw?.verification?.receipts)
        ? raw.verification.receipts
        : null;
  if (summary || rawReceipts) {
    const safeSummary = summary ? sanitizeCardSummary(summary) : null;
    const receipts = (rawReceipts || []).map(sanitizeReceipt).filter(Boolean);
    const verification = safeSummary?.verification
      ?? (receipts.length > 0 ? { ...sanitizeCardSummary({ verification: { status: receipts.every((r) => r.ok) ? 'verified' : 'failed', receipts } }).verification } : null);
    if (!verification) return null;
    return { summary: safeSummary, verification, receipts };
  }
  return null;
}

function extractReportVerification(raw, reportText) {
  const state = typeof raw?.state === 'string' ? raw.state.trim().toLowerCase() : '';
  const outcome = typeof raw?.outcome === 'string' ? raw.outcome.trim().toLowerCase() : '';
  const doneClaim = state === 'done' || outcome === 'succeeded' || outcome === 'completed';
  if (!doneClaim) {
    return { status: 'unverified', claimed: null, evidence: null, testsPassed: null, testsTotal: null };
  }
  // Structured verification receipts from the bridge are authoritative proof
  // of verified-done; agent prose is never trusted when structured data exists.
  const structured = structuredVerification(raw);
  if (structured) {
    const v = structured.verification;
    const allOk = v.status === 'verified' && v.verified !== false && v.failedReceipts === 0
      && !(typeof v.failed === 'number' && v.failed > 0)
      && !(typeof v.passed === 'number' && typeof v.total === 'number' && v.passed < v.total)
      && v.receipts.every((r) => r.ok === true);
    if (allOk && v.receipts.length > 0) {
      return {
        status: 'verified',
        claimed: 'done',
        evidence: v.evidence || summaryText(`${v.receipts[v.receipts.length - 1].command} passed`, 240),
        testsPassed: v.passed,
        testsTotal: v.total,
      };
    }
    return {
      status: 'unverified',
      claimed: 'done',
      evidence: v.evidence || (v.receipts.length > 0 ? 'verification receipt failed' : null),
      testsPassed: v.passed,
      testsTotal: v.total,
    };
  }
  const text = String(reportText ?? '');
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  let evidenceLine = null;
  for (const line of lines) {
    if (REPORT_PASS_RE.test(line)) {
      evidenceLine = line;
      break;
    }
  }
  const progressing = REPORT_PROGRESS_RE.test(text);
  let testsPassed = null;
  let testsTotal = null;
  if (evidenceLine) {
    const ratio = evidenceLine.match(/(\d[\d,]*)\s*\/\s*(\d[\d,]*)/);
    if (ratio) {
      testsPassed = Number(ratio[1].replace(/,/g, ''));
      testsTotal = Number(ratio[2].replace(/,/g, ''));
    } else {
      const count = evidenceLine.match(/(\d[\d,]*)\s*(?:PASS|passed)\b/i);
      if (count) {
        const n = Number(count[1].replace(/,/g, ''));
        testsPassed = n;
        testsTotal = n;
      }
    }
  }
  const contradiction = testsPassed !== null && testsTotal !== null && testsPassed < testsTotal;
  let verified = Boolean(evidenceLine) && !progressing && !contradiction;
  if (raw?.verified === false) verified = false;
  if (raw?.verified === true && evidenceLine && !progressing) verified = true;
  return {
    status: verified ? 'verified' : 'unverified',
    claimed: 'done',
    evidence: evidenceLine ? redact(shortReportText(evidenceLine, 240)) : null,
    testsPassed,
    testsTotal,
  };
}

function parseReportSummary(raw, fileName, laneNames) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim()
    ? raw.id.trim()
    : fileName.replace(/\.json$/, '');
  const rawText = Array.isArray(raw.last_texts)
    ? raw.last_texts.filter((part) => typeof part === 'string').join('\n\n')
    : typeof raw.summary === 'string'
      ? raw.summary
      : '';
  const verification = extractReportVerification(raw, rawText);
  const tokens = normalizeReportTokens(raw.tokens);
  const startedAt = toIso(raw.started_at ?? raw.startedAt);
  const finishedAt = toIso(raw.finished_at ?? raw.finishedAt ?? raw.updated_at ?? raw.updatedAt);
  const git = raw.git && typeof raw.git === 'object' ? raw.git : null;
  const structured = structuredVerification(raw);
  const summary = structured?.summary ?? null;
  return {
    id,
    title: redact(String(raw.title ?? id)),
    fileName,
    state: typeof raw.state === 'string' ? raw.state : null,
    outcome: typeof raw.outcome === 'string' ? raw.outcome : null,
    lane: laneOrNull(raw.lane, laneNames) ?? laneFromFileName(fileName, laneNames),
    project: projectFromDirectory(raw.directory, null),
    sessionId: typeof raw.session_id === 'string'
      ? raw.session_id
      : typeof raw.sessionId === 'string'
        ? raw.sessionId
        : null,
    workdir: typeof raw.workdir === 'string' ? redact(String(raw.workdir)) : null,
    startedAt,
    finishedAt,
    tokens,
    tokensAll: tokensAll(tokens),
    tokensActive: tokensActive(tokens),
    costUsd: finiteOrNull(raw.costUsd ?? raw.cost),
    verification,
    summary,
    reportText: rawText ? redact(shortReportText(rawText, REPORT_TEXT_MAX)) : '',
    git: git
      ? {
          branch: typeof git.branch === 'string' ? git.branch : null,
          changedFiles: Array.isArray(git.changed_files)
            ? git.changed_files.filter((part) => typeof part === 'string').slice(0, 30)
            : [],
          diffStat: typeof git.diff_stat === 'string' ? redact(shortReportText(git.diff_stat, 200)) : null,
        }
      : null,
  };
}

async function readReportSummaries(queueDir, reportFiles, laneNames) {
  const byId = new Map();
  const score = (report) => (report.lane ? 2 : 0) + (report.reportText ? 1 : 0);
  for (const name of reportFiles) {
    if (!name.endsWith('.json')) continue;
    const raw = await readJson(join(queueDir, 'reports', name));
    const parsed = parseReportSummary(raw, name, laneNames);
    if (!parsed) continue;
    const existing = byId.get(parsed.id);
    if (!existing || score(parsed) > score(existing)) {
      byId.set(parsed.id, parsed);
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    String(b.finishedAt ?? '').localeCompare(String(a.finishedAt ?? ''))
  );
}

function enrichCardsWithReports(cards, reports, sessions, now) {
  const reportById = new Map(reports.map((report) => [report.id, report]));
  const sessionById = new Map(sessions.map((session) => [String(session.id ?? ''), session]));
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  return cards.map((card) => {
    const report = reportById.get(String(card.id ?? ''));
    if (!report) {
      // A live running card without a finished report may still have a real
      // busy OpenCode session. Match only by exact title (and project when both
      // carry one) so model/tokens/agent are never guessed for another card.
      if (card.status !== 'running') return card;
      const matches = sessions.filter(
        (session) =>
          session &&
          session.status === 'busy' &&
          typeof session.title === 'string' &&
          session.title === card.title &&
          (!card.project || !session.project || session.project === card.project)
      );
      matches.sort((a, b) => String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')));
      const liveSession = matches[0];
      if (!liveSession || !liveSession.id) return card;
      const next = { ...card };
      if (!next.agent && liveSession.agent) next.agent = liveSession.agent;
      if (!next.model && liveSession.model) next.model = liveSession.model;
      if (liveSession.tokens && (liveSession.tokensTotal ?? 0) > 0) next.tokens = liveSession.tokens;
      if (next.costUsd === null || next.costUsd === undefined) {
        if (typeof liveSession.costUsd === 'number') next.costUsd = liveSession.costUsd;
      }
      if (!next.startedAt && liveSession.startedAt) next.startedAt = liveSession.startedAt;
      if (liveSession.lastActivity) next.lastActivityAt = liveSession.lastActivity;
      if (next.elapsedMinutes === null || next.elapsedMinutes === undefined) {
        const start = Date.parse(next.startedAt ?? '');
        if (Number.isFinite(start) && nowMs >= start) {
          next.elapsedMinutes = Math.round(((nowMs - start) / 60000) * 10) / 10;
        }
      }
      next.sessionId = liveSession.id;
      return next;
    }
    if (card.status !== 'done' && card.status !== 'running') return card;
    const session = report.sessionId ? sessionById.get(String(report.sessionId)) : null;
    const next = { ...card };
    if (report.tokens) next.tokens = report.tokens;
    const resolvedCost = report.costUsd ?? finiteOrNull(session?.costUsd);
    if (resolvedCost !== null) next.costUsd = resolvedCost;
    if (!next.startedAt && report.startedAt) next.startedAt = report.startedAt;
    if (report.finishedAt) next.lastActivityAt = report.finishedAt;
    const elapsed = reportDurationMinutes(report);
    if ((next.elapsedMinutes === null || next.elapsedMinutes === undefined) && elapsed !== null) {
      next.elapsedMinutes = elapsed;
    }
    if (report.reportText) next.report = report.reportText;
    next.verification = report.verification;
    if (report.summary) {
      next.summary = report.summary;
      next.summaryCompact = report.summary.compact || null;
      next.verificationReceipts = report.summary.verification.receipts;
      next.overlapWarnings = report.summary.overlaps;
      next.watchdogWarnings = report.summary.watchdog.warnings;
      if (report.summary.worktree) next.worktree = report.summary.worktree;
    }
    if (report.workdir) next.workdir = report.workdir;
    if (report.sessionId) next.sessionId = report.sessionId;
    next.reportFile = report.fileName;
    next.reportState = report.state;
    next.reportOutcome = report.outcome;
    next.reportFinishedAt = report.finishedAt;
    if (!next.agent && session?.agent) next.agent = session.agent;
    return next;
  });
}

function reportIsDone(report) {
  const state = String(report.state ?? '').toLowerCase();
  const outcome = String(report.outcome ?? '').toLowerCase();
  return state === 'done' || outcome === 'succeeded' || outcome === 'completed';
}

function reportVerificationBucket(report) {
  if (!reportIsDone(report)) return 'none';
  const verification = report.verification;
  if (!verification) return 'unverified';
  if (hasVerificationContradiction(verification)) return 'mismatch';
  if (verification.status === 'verified' && verification.evidence) return 'verified';
  if (verification.claimed && !verification.evidence) return 'mismatch';
  return 'unverified';
}

function buildDailySeries(reports, now) {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Array.from({ length: 7 }, (_, index) =>
    new Date(todayUtc - (6 - index) * DAY_MS).toISOString().slice(0, 10)
  );
  const byDay = new Map(
    days.map((date) => [
      date,
      {
        date,
        tokens: 0,
        costUsd: 0,
        done: 0,
        verified: 0,
        unverified: 0,
        mismatch: 0,
        needsDecision: 0,
        cycleSum: 0,
        cycleCount: 0,
      },
    ])
  );
  for (const report of reports) {
    const date = String(report.finishedAt ?? '').slice(0, 10);
    const entry = byDay.get(date);
    if (!entry) continue;
    entry.tokens += report.tokensAll ?? 0;
    if (typeof report.costUsd === 'number' && Number.isFinite(report.costUsd)) {
      entry.costUsd += report.costUsd;
    }
    if (reportIsDone(report)) {
      entry.done += 1;
      const bucket = reportVerificationBucket(report);
      if (bucket === 'verified') entry.verified += 1;
      else if (bucket === 'mismatch') entry.mismatch += 1;
      else entry.unverified += 1;
      const duration = reportDurationMinutes(report);
      if (duration !== null) {
        entry.cycleSum += duration;
        entry.cycleCount += 1;
      }
    }
  }
  const daily = days.map((date) => {
    const entry = byDay.get(date);
    return {
      date: entry.date,
      tokens: entry.tokens,
      costUsd: Math.round(entry.costUsd * 100) / 100,
      done: entry.done,
      verified: entry.verified,
      unverified: entry.unverified,
      mismatch: entry.mismatch,
      needsDecision: entry.needsDecision,
      avgCycleMinutes: entry.cycleCount > 0
        ? Math.round((entry.cycleSum / entry.cycleCount) * 10) / 10
        : null,
    };
  });
  const tokens = daily.reduce((sum, day) => sum + day.tokens, 0);
  const costUsd = Math.round(daily.reduce((sum, day) => sum + day.costUsd, 0) * 100) / 100;
  return { daily, sevenDays: { tokens, costUsd, daily } };
}

function buildPreviousPeriod(reports, now) {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startCurrent = new Date(todayUtc - 6 * DAY_MS).toISOString().slice(0, 10);
  const startPrev = new Date(todayUtc - 13 * DAY_MS).toISOString().slice(0, 10);
  const endPrev = new Date(todayUtc - 7 * DAY_MS).toISOString().slice(0, 10);
  const prev = reports.filter((report) => {
    const day = String(report.finishedAt ?? '').slice(0, 10);
    return day >= startPrev && day <= endPrev;
  });
  if (prev.length === 0) return undefined;
  const durations = prev
    .map(reportDurationMinutes)
    .filter((value) => typeof value === 'number' && Number.isFinite(value));
  const donePrev = prev.filter(reportIsDone);
  const verifiedPrev = donePrev.filter((report) => reportVerificationBucket(report) === 'verified');
  return {
    prev7dTokens: prev.reduce((sum, report) => sum + (report.tokensAll ?? 0), 0),
    prev7dCostUsd: Math.round(prev.reduce((sum, report) => sum + (Number(report.costUsd) || 0), 0) * 100) / 100,
    prev7dDone: donePrev.length,
    prevAvgCycleMin: durations.length > 0
      ? Math.round((durations.reduce((a, b) => a + b, 0) / durations.length) * 10) / 10
      : 0,
    prevAvgWaitMin: 0,
    prevVerificationRatePct: donePrev.length > 0
      ? Math.round((verifiedPrev.length / donePrev.length) * 100)
      : 0,
    startCurrent,
  };
}

function buildActivityHeatmap(reports, now) {
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const dates = Array.from({ length: 7 }, (_, index) =>
    new Date(todayUtc - (6 - index) * DAY_MS).toISOString().slice(0, 10)
  );
  const cells = [];
  const byKey = new Map();
  dates.forEach((date, dayIndex) => {
    HEATMAP_SLOT_LABELS.forEach((slotLabel, slotIndex) => {
      const cell = {
        dayIndex,
        dayDate: date,
        slotIndex,
        slotLabel,
        actionsCount: 0,
        tokensCount: 0,
      };
      cells.push(cell);
      byKey.set(`${date}|${slotIndex}`, cell);
    });
  });
  for (const report of reports) {
    const finished = String(report.finishedAt ?? '');
    const date = finished.slice(0, 10);
    const hour = new Date(finished).getUTCHours();
    if (!Number.isFinite(hour) || hour < 0 || hour > 23) continue;
    const cell = byKey.get(`${date}|${Math.floor(hour / 4)}`);
    if (!cell) continue;
    cell.actionsCount += 1;
    cell.tokensCount += report.tokensAll ?? 0;
  }
  return cells;
}

function buildSankeyFlows(cards) {
  const map = new Map();
  for (const card of cards) {
    const agent = typeof card.agent === 'string' && card.agent.trim() ? card.agent.trim() : 'unknown';
    const tool = 'opencode';
    let outcome = 'active';
    if (card.status === 'done') {
      if (card.verification?.status === 'verified') outcome = 'verified';
      else if (card.verification) outcome = 'mismatch';
    } else if (card.status === 'parked') {
      outcome = 'error';
    }
    const key = `${agent}|${tool}|${outcome}`;
    const entry = map.get(key) ?? { agent, tool, outcome, count: 0, tokens: 0 };
    entry.count += 1;
    entry.tokens += cardTokensAll(card);
    map.set(key, entry);
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count || b.tokens - a.tokens);
}

function buildSnapshotHistory(cards, now) {
  const doneWithReports = cards
    .filter((card) => card.status === 'done' && card.reportFinishedAt)
    .sort((a, b) => String(a.reportFinishedAt).localeCompare(String(b.reportFinishedAt)));
  let doneToday = 0;
  let tokensToday = 0;
  let costUsdToday = 0;
  let mismatchCount = 0;
  const entries = doneWithReports.map((card) => {
    doneToday += 1;
    tokensToday += cardTokensAll(card);
    costUsdToday += Number(card.costUsd) || 0;
    if (reportVerificationBucket({ state: 'done', verification: card.verification }) === 'mismatch') {
      mismatchCount += 1;
    }
    return {
      id: `report-${card.id}-${card.reportFinishedAt}`,
      capturedAt: card.reportFinishedAt,
      doneToday,
      totalToday: cards.length,
      tokensToday,
      costUsdToday: Math.round(costUsdToday * 100) / 100,
      mismatchCount,
      activeCards: cards.filter((item) => item.status === 'running').length,
    };
  });
  const doneCards = cards.filter((card) => card.status === 'done');
  const current = {
    id: `current-${now.toISOString()}`,
    capturedAt: now.toISOString(),
    doneToday: doneCards.length,
    totalToday: cards.length,
    tokensToday: cards.reduce((sum, card) => sum + cardTokensAll(card), 0),
    costUsdToday: Math.round(cards.reduce((sum, card) => sum + (Number(card.costUsd) || 0), 0) * 100) / 100,
    mismatchCount: doneCards.filter((card) =>
      reportVerificationBucket({ state: 'done', verification: card.verification }) === 'mismatch'
    ).length,
    activeCards: cards.filter((card) => card.status === 'running').length,
  };
  const last = entries[entries.length - 1];
  if (last && last.capturedAt === current.capturedAt) entries[entries.length - 1] = current;
  else entries.push(current);
  return entries;
}

function buildHistoricalSessions(reports, cards, sessions, now) {
  const cardById = new Map(cards.map((card) => [String(card.id ?? ''), card]));
  const sessionById = new Map(sessions.map((session) => [String(session.id ?? ''), session]));
  return reports.slice(0, HISTORY_SESSION_LIMIT).map((report) => {
    const card = cardById.get(report.id);
    const session = report.sessionId ? sessionById.get(report.sessionId) : null;
    const state = String(report.state ?? '').toLowerCase();
    const bucket = reportVerificationBucket(report);
    const outcome = !reportIsDone(report)
      ? 'error'
      : bucket === 'verified'
        ? 'verified'
        : bucket === 'mismatch'
          ? 'mismatch'
          : 'unverified';
    const duration = reportDurationMinutes(report) ?? 0;
    const tokensTotal = report.tokensActive ?? 0;
    const startedAt = report.startedAt ?? report.finishedAt ?? now.toISOString();
    const replayEvents = [];
    if (report.startedAt) {
      replayEvents.push({
        offsetMin: 0,
        time: report.startedAt.slice(11, 16),
        kind: 'start',
        labelEn: 'Session started',
        labelHe: 'הסשן החל',
        tool: null,
        contextPct: null,
        tokensCumulative: 0,
      });
    }
    if (report.finishedAt) {
      const endKind = outcome === 'error' ? 'error' : outcome === 'verified' ? 'verify' : 'finish';
      replayEvents.push({
        offsetMin: duration,
        time: report.finishedAt.slice(11, 16),
        kind: endKind,
        labelEn:
          outcome === 'verified'
            ? 'Report verified with test evidence'
            : outcome === 'mismatch'
              ? 'Report finished with contradicting test evidence'
              : outcome === 'error'
                ? `Report ended with state ${report.state ?? 'error'}`
                : 'Report finished without test evidence',
        labelHe:
          outcome === 'verified'
            ? 'הדוח אומת עם ראיות בדיקה'
            : outcome === 'mismatch'
              ? 'הדוח הסתיים עם ראיות בדיקה סותרות'
              : outcome === 'error'
                ? `הדוח הסתיים במצב ${report.state ?? 'error'}`
                : 'הדוח הסתיים ללא ראיות בדיקה',
        tool: null,
        contextPct: null,
        tokensCumulative: tokensTotal,
      });
    }
    return {
      id: report.id,
      title: report.title,
      project: report.project ?? card?.project ?? session?.project ?? null,
      agent: card?.agent ?? session?.agent ?? null,
      model: card?.model ?? session?.model ?? null,
      startedAt,
      durationMinutes: duration,
      waitMinutes: null,
      cycleMinutes: duration,
      contextPeakPct: null,
      compactions: null,
      tokensTotal,
      costUsd: report.costUsd ?? finiteOrNull(session?.costUsd),
      outcome,
      toolCallsCount: null,
      replayEvents,
      modelSwitches: null,
    };
  });
}

function buildRealAnalytics({ cards, reports, sessions, now }) {
  const daily = buildDailySeries(reports, now);
  return {
    sevenDays: daily.sevenDays,
    previousPeriod: buildPreviousPeriod(reports, now),
    activityHeatmap: buildActivityHeatmap(reports, now),
    sankeyFlows: buildSankeyFlows(cards),
    snapshotHistory: buildSnapshotHistory(cards, now),
    historicalSessions: buildHistoricalSessions(reports, cards, sessions, now),
  };
}

// ---- Bridge progress events + heartbeat (read-only, safe) -----------------
// Fixed safe basename read: symlinks/non-regular files are never followed and
// missing/empty/oversized files yield null/[].
function readSafeFixedFileSync(dir, fileName, maxBytes) {
  if (typeof dir !== 'string' || !dir.trim()) return null;
  const p = join(dir, fileName);
  let info;
  try {
    info = lstatSync(p);
  } catch {
    return null;
  }
  if (!info || info.isSymbolicLink() || !info.isFile()) return null;
  if (info.size <= 0 || info.size > maxBytes) return null;
  try {
    return readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

function progressText(value, max = 200) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return null;
  const clean = redact(String(value))
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(0, max - 3)) + '...';
}

function progressSafeId(value, max = 120) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return null;
  const clean = progressText(value, max);
  if (!clean) return null;
  const id = clean.replace(/[^A-Za-z0-9._:@-]/g, '_').replace(/\.{2,}/g, '_');
  return id || null;
}

function progressNonNegInt(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.floor(n);
}

function progressIso(value) {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const ms = typeof value === 'number' ? value : Date.parse(value);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function progressBlockedBy(raw) {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' || typeof raw === 'number') {
    const cardId = progressSafeId(raw, 120);
    return cardId ? { lane: null, cardId } : null;
  }
  if (!isPlainObject(raw)) return null;
  const lane = progressSafeId(raw.lane ?? raw.laneName ?? null, 64);
  const cardId = progressSafeId(raw.cardId ?? raw.card_id ?? null, 120);
  if (!lane && !cardId) return null;
  return { lane, cardId };
}

function normalizeProgressEvent(raw) {
  if (!isPlainObject(raw)) return null;
  const type = typeof raw.type === 'string' ? raw.type.trim() : '';
  if (!PROGRESS_EVENT_TYPES.includes(type)) return null;
  const seqRaw = Number(raw.seq);
  const seq = Number.isSafeInteger(seqRaw) && seqRaw > 0 ? seqRaw : null;
  if (seq === null) return null;
  const id = progressSafeId(raw.id, 80) ?? `evt_${seq}`;
  return {
    id,
    seq,
    type,
    at: progressIso(raw.at),
    lane: progressSafeId(raw.lane, 64),
    cardId: progressSafeId(raw.cardId, 120),
    state: progressText(raw.state, 80),
    reason: progressText(raw.reason, 200),
    classification: progressText(raw.classification, 40),
    resolution: progressText(raw.resolution, 40),
    waitedMs: progressNonNegInt(raw.waitedMs),
    blockedBy: progressBlockedBy(raw.blockedBy),
    scope: progressText(raw.scope, 60),
    project: progressText(raw.project, 120),
  };
}

// Reads the bridge's fixed safe `progress-events.jsonl` from `queueDir`:
// 2 MiB cap, symlink/non-regular not followed, malformed lines skipped, all
// text redacted, deduped by id, ordered by seq, capped to the newest 500.
// Returns `{events, latestSeq}`; `sinceSeq` keeps only seq > sinceSeq and
// `limit` keeps the newest `limit` of those.
export function readProgressEvents(queueDir, options = {}) {
  const empty = { events: [], latestSeq: 0 };
  const text = readSafeFixedFileSync(queueDir, PROGRESS_EVENTS_FILE, PROGRESS_EVENTS_MAX_BYTES);
  if (text === null) return empty;
  const byId = new Map();
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.length > PROGRESS_EVENT_LINE_MAX) continue;
    let parsed = null;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const event = normalizeProgressEvent(parsed);
    if (!event || byId.has(event.id)) continue;
    byId.set(event.id, event);
  }
  const all = [...byId.values()].sort((a, b) => a.seq - b.seq).slice(-PROGRESS_EVENTS_MAX);
  const latestSeq = all.length ? all[all.length - 1].seq : 0;
  const sinceRaw = Number(options.sinceSeq);
  const since = Number.isFinite(sinceRaw) && sinceRaw > 0 ? Math.floor(sinceRaw) : 0;
  let events = since > 0 ? all.filter((event) => event.seq > since) : all;
  const limitRaw = Number(options.limit);
  if (Number.isFinite(limitRaw) && limitRaw > 0) {
    const limit = Math.floor(limitRaw);
    if (events.length > limit) events = events.slice(-limit);
  }
  return { events, latestSeq };
}

// Reads the bridge's fixed safe `progress-heartbeat.json` and returns
// `{at, ageSec, alive, intervalMs, lanes}` or null when missing/malformed/
// oversized/symlink. `alive` is false once the age exceeds
// max(2 * intervalMs, 30s).
export function readBridgeHeartbeat(queueDir, { now = new Date() } = {}) {
  const text = readSafeFixedFileSync(queueDir, PROGRESS_HEARTBEAT_FILE, PROGRESS_HEARTBEAT_MAX_BYTES);
  if (text === null) return null;
  let raw = null;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isPlainObject(raw)) return null;
  const at = progressIso(raw.at);
  const intervalRaw = Number(raw.intervalMs);
  if (!at || !Number.isFinite(intervalRaw) || intervalRaw <= 0) return null;
  const intervalMs = Math.floor(intervalRaw);
  const atMs = Date.parse(at);
  const nowDate = now instanceof Date ? now : new Date(now);
  const nowMs = nowDate.getTime();
  const ageMs = Math.max(0, nowMs - atMs);
  const maxAgeMs = Math.max(2 * intervalMs, 30000);
  const lanes = [];
  for (const entry of Array.isArray(raw.lanes) ? raw.lanes : []) {
    const name = progressSafeId(entry, 64);
    if (name && !lanes.includes(name)) lanes.push(name);
  }
  return {
    at,
    ageSec: Math.max(0, Math.round(ageMs / 1000)),
    alive: ageMs <= maxAgeMs,
    intervalMs,
    lanes,
  };
}

// ---- Card claims + history (read-only, safe) ------------------------------
function claimText(value, max = 120) {
  if (value === null || value === undefined || typeof value === 'object') return null;
  const clean = redact(String(value))
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return null;
  return clean.length > max ? clean.slice(0, max) : clean;
}

function claimIso(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string' && Number.isFinite(Date.parse(value))) {
    return new Date(Date.parse(value)).toISOString();
  }
  return null;
}

function claimInt(value, min = 0) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min) return null;
  return Math.floor(n);
}

function sanitizeClaimHolder(raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const pid = claimInt(src.pid, 1);
  return {
    agent: claimText(src.agent, 60) || 'agent',
    lane: claimText(src.lane, 40) || 'main',
    pid,
    sessionId: claimText(src.sessionId, 120),
  };
}

function sanitizeClaimListener(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const holder = sanitizeClaimHolder(raw);
  const firstSeenAt = claimIso(raw.firstSeenAt);
  const lastSeenAt = claimIso(raw.lastSeenAt);
  if (!firstSeenAt || !lastSeenAt) return null;
  const attempts = claimInt(raw.attempts, 1) ?? 1;
  return {
    agent: holder.agent,
    lane: holder.lane,
    pid: holder.pid,
    sessionId: holder.sessionId,
    firstSeenAt,
    lastSeenAt,
    attempts,
  };
}

export function readCardClaims(queueDir, { now = new Date(), maxBytes = CARD_CLAIMS_MAX_BYTES } = {}) {
  const empty = { claims: [], byCard: new Map() };
  const text = readSafeFixedFileSync(queueDir, CARD_CLAIMS_FILE, maxBytes);
  if (!text) return empty;
  let raw;
  try { raw = JSON.parse(text); } catch { return empty; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return empty;
  const entries = raw.claims && typeof raw.claims === 'object' && !Array.isArray(raw.claims)
    ? Object.entries(raw.claims)
    : Array.isArray(raw.claims) ? raw.claims.map((c) => [c?.cardId, c]) : [];
  const nowMsRaw = now instanceof Date ? now.getTime() : typeof now === 'number' ? now : Date.parse(now);
  const nowMs = Number.isFinite(nowMsRaw) ? nowMsRaw : Date.now();
  const byCard = new Map();
  for (const [key, value] of entries) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const cardId = claimText(value.cardId ?? key, 120);
    if (!cardId) continue;
    const holder = sanitizeClaimHolder(value.holder);
    const claimedAt = claimIso(value.claimedAt);
    const heartbeatAt = claimIso(value.heartbeatAt ?? value.claimedAt);
    const expiresAt = claimIso(value.expiresAt);
    if (!claimedAt || !heartbeatAt || !expiresAt) continue;
    const expiresMs = Date.parse(expiresAt);
    const active = expiresMs > nowMs;
    const listeners = Array.isArray(value.listeners)
      ? value.listeners.map(sanitizeClaimListener).filter(Boolean).slice(0, 10)
      : [];
    byCard.set(cardId, {
      cardId,
      lane: holder.lane,
      holder,
      state: active ? 'active' : 'expired',
      claimedAt,
      heartbeatAt,
      expiresAt,
      ageMs: Math.max(0, nowMs - Date.parse(claimedAt)),
      leaseRemainingMs: active ? Math.max(0, expiresMs - nowMs) : 0,
      renewals: claimInt(value.renewals, 0) ?? 0,
      listeners,
    });
  }
  const claims = [...byCard.values()].sort((a, b) => String(a.claimedAt).localeCompare(String(b.claimedAt)));
  return { claims, byCard };
}

export function readCardHistory(queueDir, {
  maxBytes = CARD_CLAIMS_MAX_BYTES,
  maxEvents = CARD_HISTORY_MAX_EVENTS,
  perCard = CARD_HISTORY_PER_CARD,
} = {}) {
  const empty = { events: [], byCard: new Map() };
  const text = readSafeFixedFileSync(queueDir, CARD_HISTORY_FILE, maxBytes);
  if (!text) return empty;
  const lines = text.split('\n').filter((line) => line.trim());
  const events = [];
  for (const line of lines.slice(-Math.max(1, maxEvents))) {
    let raw;
    try { raw = JSON.parse(line); } catch { continue; }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    if (!CARD_HISTORY_TYPE_SET.has(raw.type)) continue;
    const cardId = claimText(raw.cardId, 120);
    if (!cardId) continue;
    const holderRaw = raw.holder && typeof raw.holder === 'object' && !Array.isArray(raw.holder)
      ? sanitizeClaimHolder(raw.holder)
      : null;
    events.push({
      at: claimIso(raw.at),
      cardId,
      lane: claimText(raw.lane, 40) || holderRaw?.lane || 'main',
      type: raw.type,
      actor: claimText(raw.actor, 60),
      holder: holderRaw,
      from: claimText(raw.from, 80),
      to: claimText(raw.to, 80),
      detail: claimText(raw.detail, 200),
    });
  }
  const byCard = new Map();
  for (const evt of events) {
    const list = byCard.get(evt.cardId) || [];
    list.push(evt);
    byCard.set(evt.cardId, list);
  }
  for (const [id, list] of byCard.entries()) {
    if (list.length > perCard) byCard.set(id, list.slice(-perCard));
  }
  return { events, byCard };
}

const CARD_CONTROL_ACTIONS_SET = new Set(['start', 'priority']);
const CARD_CONTROL_RESULTS_SET = new Set(['requested', 'denied', 'started', 'consumed']);
const SAFE_CONTROL_LANE_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function sanitizeControlLane(value) {
  const lane = claimText(value, 40);
  return lane && SAFE_CONTROL_LANE_RE.test(lane) ? lane : null;
}

function sanitizeCardControl(raw, key = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cardId = claimText(raw.cardId ?? key, 120);
  const lane = sanitizeControlLane(raw.lane);
  const action = CARD_CONTROL_ACTIONS_SET.has(raw.action) ? raw.action : null;
  const requestedAt = claimIso(raw.requestedAt);
  if (!cardId || !lane || !action || !requestedAt) return null;
  const priority = action === 'priority'
    ? Math.min(100, Math.max(1, claimInt(raw.priority, 1) ?? 10))
    : null;
  return {
    cardId,
    lane,
    action,
    priority,
    state: raw.state === 'started' ? 'started' : 'pending',
    requestedAt,
    actor: claimText(raw.actor, 60) || 'operator',
    reason: claimText(raw.reason, 200),
    startedAt: claimIso(raw.startedAt),
  };
}

function sanitizeControlAudit(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cardId = claimText(raw.cardId, 120);
  const action = CARD_CONTROL_ACTIONS_SET.has(raw.action) ? raw.action : null;
  const result = CARD_CONTROL_RESULTS_SET.has(raw.result) ? raw.result : null;
  const at = claimIso(raw.at);
  if (!cardId || !action || !result || !at) return null;
  return {
    at,
    cardId,
    lane: sanitizeControlLane(raw.lane),
    action,
    result,
    priority: claimInt(raw.priority, 1) !== null ? Math.min(100, Math.max(1, claimInt(raw.priority, 1))) : null,
    actor: claimText(raw.actor, 60),
    reason: claimText(raw.reason, 200),
    detail: claimText(raw.detail, 200),
  };
}

export function readCardControls(queueDir, {
  maxBytes = CARD_CONTROLS_MAX_BYTES,
  maxAuditBytes = CARD_CONTROLS_MAX_BYTES,
  maxEvents = CARD_CONTROL_AUDIT_MAX_EVENTS,
} = {}) {
  const empty = { controls: [], byCard: new Map(), audit: [] };
  const text = readSafeFixedFileSync(queueDir, CARD_CONTROLS_FILE, maxBytes);
  const byCard = new Map();
  if (text) {
    try {
      const raw = JSON.parse(text);
      const entries = raw && typeof raw === 'object' && !Array.isArray(raw)
        ? (raw.controls && typeof raw.controls === 'object' && !Array.isArray(raw.controls)
          ? Object.entries(raw.controls)
          : Array.isArray(raw.controls) ? raw.controls.map((c) => [c?.cardId, c]) : [])
        : [];
      for (const [key, value] of entries) {
        const ctrl = sanitizeCardControl(value, key);
        if (ctrl) byCard.set(ctrl.cardId, ctrl);
      }
    } catch {}
  }
  const audit = [];
  const auditText = readSafeFixedFileSync(queueDir, CARD_CONTROL_AUDIT_FILE, maxAuditBytes);
  if (auditText) {
    for (const line of auditText.split('\n').filter((l) => l.trim()).slice(-Math.max(1, maxEvents))) {
      try {
        const ev = sanitizeControlAudit(JSON.parse(line));
        if (ev) audit.push(ev);
      } catch {}
    }
  }
  const controls = [...byCard.values()].sort((a, b) => a.requestedAt.localeCompare(b.requestedAt));
  if (controls.length === 0 && audit.length === 0) return empty;
  return { controls, byCard, audit };
}

export const FACTORY_SNAPSHOT_MAX_BYTES = 1024 * 1024;

/**
 * Read the opt-in Software Factory public snapshot written by the coordinator.
 * Fixed path from env/option, symlink-safe, 1 MiB cap, allowlisted fields only,
 * all text redacted. Absent/invalid file yields null (no guessed state).
 */
export async function readFactorySnapshot(file) {
  if (typeof file !== 'string' || !file.trim()) return null;
  const text = await safeReadArtifactText(file, FACTORY_SNAPSHOT_MAX_BYTES);
  if (!text) return null;
  let raw;
  try { raw = JSON.parse(text); } catch { return null; }
  if (!isPlainObject(raw)) return null;
  const str = (v, max) => (typeof v === 'string' && v.length > 0 ? redact(v).slice(0, max) : null);
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
  const bool = (v) => v === true;
  const countsRaw = isPlainObject(raw.counts) ? raw.counts : {};
  const counts = {};
  for (const key of ['jobs', 'queued', 'running', 'done', 'parked', 'onlineMachines', 'activeMachines']) counts[key] = count(countsRaw[key]);
  const machines = Array.isArray(raw.machines) ? raw.machines.slice(0, 20).filter(isPlainObject).map((m) => ({
    id: str(m.id, 64) ?? 'unknown',
    kind: str(m.kind, 24),
    route: str(m.route, 64),
    isolation: str(m.isolation, 24),
    isolationVerified: bool(m.isolationVerified),
    eligible: bool(m.eligible),
    status: str(m.status, 24) ?? 'unknown',
    online: bool(m.online),
    currentJobId: str(m.currentJobId, 90),
    lastSeenAt: str(m.lastSeenAt, 40),
    lastHeartbeatAt: str(m.lastHeartbeatAt, 40),
    heartbeatAgeSec: num(m.heartbeatAgeSec),
    lastProgress: str(m.lastProgress, 80),
    lastError: str(m.lastError, 80),
    doneJobs: count(m.doneJobs),
  })) : [];
  const jobs = Array.isArray(raw.jobs) ? raw.jobs.slice(0, 200).filter(isPlainObject).map((j) => ({
    id: str(j.id, 90) ?? 'unknown',
    title: str(j.title, 120) ?? str(j.id, 90) ?? 'unknown',
    project: str(j.project, 64),
    lane: str(j.lane, 32),
    role: str(j.role, 32),
    route: str(j.route, 64) ?? 'auto',
    routeRequested: str(j.routeRequested, 64),
    machineId: str(j.machineId, 64),
    status: str(j.status, 24) ?? 'unknown',
    attempts: count(j.attempts),
    maxAttempts: count(j.maxAttempts),
    timeBudgetMs: num(j.timeBudgetMs),
    queuedAt: str(j.queuedAt, 40),
    startedAt: str(j.startedAt, 40),
    heartbeatAt: str(j.heartbeatAt, 40),
    heartbeatAgeSec: num(j.heartbeatAgeSec),
    finishedAt: str(j.finishedAt, 40),
    parkedReason: str(j.parkedReason, 120),
    lastFailureReason: str(j.lastFailureReason, 120),
    proofVerified: bool(j.proofVerified),
    proofCommand: isPlainObject(j.proof) ? str(j.proof.command, 120) : null,
    usage: isPlainObject(j.usage) ? { tokens: count(j.usage.tokens), ms: count(j.usage.ms) } : { tokens: 0, ms: 0 },
  })) : [];
  const recentAudit = Array.isArray(raw.recentAudit) ? raw.recentAudit.slice(-20).filter(isPlainObject).map((a) => ({
    at: str(a.at, 40),
    type: str(a.type, 40),
    jobId: str(a.jobId, 90),
    machineId: str(a.machineId, 64),
    attempt: num(a.attempt),
    reason: str(a.reason, 120),
    code: str(a.code, 60),
  })) : [];
  return {
    fleetVersion: count(raw.fleetVersion),
    coordinatorVersion: str(raw.coordinatorVersion, 24),
    generatedAt: str(raw.generatedAt, 40),
    counts,
    machines,
    jobs,
    recentAudit,
  };
}

export async function collectSnapshot({ queueDir, statusFile = null, silentMinutes = 20, now = new Date(), lanes = undefined, remoteHosts = undefined, remoteTimeoutMs = undefined, factorySnapshotFile = null } = {}) {
  const laneDefs = normalizeLanes(lanes);
  const laneNames = laneDefs.map((lane) => lane.name);
  const claimArtifacts = readCardClaims(queueDir, { now });
  const historyArtifacts = readCardHistory(queueDir);
  const controlArtifacts = readCardControls(queueDir);
  const laneResults = await Promise.all(laneDefs.map((lane) => readLane(queueDir, lane, laneNames, claimArtifacts, historyArtifacts, now)));
  const queueCards = laneResults.flatMap((result) => result.cards);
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
  const active = status?.active?.data && typeof status.active.data === 'object' ? status.active.data : null;
  const sessions = extractSessions(status).map((session) => normalizeSession(session, active)).filter(Boolean);
  const sessionById = new Map(sessions.map((session) => [String(session.id ?? ''), session]));
  const rawReports = await readReportSummaries(queueDir, reportFiles, laneNames);
  const reports = rawReports.map((report) => {
    const session = report.sessionId ? sessionById.get(String(report.sessionId)) : null;
    const cost = report.costUsd ?? finiteOrNull(session?.costUsd);
    return { ...report, costUsd: cost };
  });
  const needsMeMap = await readTriageNeedsMe(queueDir, laneNames);
  const cardsWithMeta = applyNeedsMeToCards(enrichCardsWithReports(queueCards, reports, sessions, now), needsMeMap).map((card) => {
    const ctrl = controlArtifacts.byCard.get(String(card.id ?? ''));
    if (!ctrl) return card;
    if (card.lane && ctrl.lane !== card.lane) return card;
    return { ...card, control: ctrl };
  });
  const cards = cardsWithMeta;
  const counts = deriveCounts(cards);
  const analytics = buildRealAnalytics({ cards, reports, sessions, now });
  const totals = { ...deriveTotals(cards), sevenDays: analytics.sevenDays };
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
      reportUniqueCount: reports.length,
      reports: reportCounts,
      outbox: summarizeOutbox(globalOutbox),
      currentOutbox: summarizeOutbox(globalCurrentOutbox),
      lanes: laneMeta,
    },
    queue: { counts, cards, stopPresent, stop },
    failures,
    sessions,
    alerts: deriveAlerts({ cards, counts, stopPresent, stop, silentMinutes, now: now.getTime() }),
    totals,
    historicalSessions: analytics.historicalSessions,
    snapshotHistory: analytics.snapshotHistory,
    previousPeriod: analytics.previousPeriod,
    activityHeatmap: analytics.activityHeatmap,
    sankeyFlows: analytics.sankeyFlows,
    progressEvents: readProgressEvents(queueDir).events,
    bridgeHeartbeat: readBridgeHeartbeat(queueDir, { now }),
    cardClaims: claimArtifacts.claims,
    cardHistory: historyArtifacts.events.slice(-200),
    cardControls: controlArtifacts.controls,
    cardControlHistory: controlArtifacts.audit.slice(-200),
  };

  // Opt-in factory fleet snapshot (Mac coordinator state). Off by default:
  // when no path is configured the snapshot shape stays unchanged.
  if (typeof factorySnapshotFile === 'string' && factorySnapshotFile.trim()) {
    snapshot.factory = await readFactorySnapshot(factorySnapshotFile);
  }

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
    totals: { ...deriveTotals(mergedCards), sevenDays: analytics.sevenDays },
    hosts,
    remoteSkipped,
  };
}
