// Optional task dispatcher for the Agent Deck bridge (zero dependencies,
// Node.js 20+). OFF BY DEFAULT: when `dispatcher.enabled` is false or absent
// this module performs no filesystem reads or writes at all.
//
// When enabled, pending cards from one source queue file (safe basename inside
// the bridge directory, default `dispatch-queue.json`) are routed into the
// first queue file of a configured lane:
//   - explicit `card.lane` when it names a configured lane (never guessed), else
//   - `dispatcher.projectLanes[<basename of resolved card.directory>]`.
// Raw `card.project` is never trusted for routing or identity. Only cards that
// pass the runner's validateCard() (id, directory in allowedDirectories,
// prompt length) are moved; the card object is appended unchanged. Writes are
// atomic (temp file + rename). Existing card ids in any lane queue (or already
// dispatched in this run) are skipped so repeated runs are idempotent.
// Global STOP or target-lane STOP leaves cards in the source file. The
// returned summary contains ids and reasons only, never prompt text.
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { normalizeLanes, validateCard } from './queue-runner.mjs';

export const DEFAULT_DISPATCHER_CONFIG = Object.freeze({
  enabled: false,
  sourceFile: 'dispatch-queue.json',
  projectLanes: Object.freeze({}),
});

const LANE_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,30}$/;
const CARD_ID_RE = /^[a-z0-9][a-z0-9-]{0,80}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const DEFAULT_MAX_PROMPT_CHARS = 20000;

function safeBasename(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (!v || v.length > 200) return null;
  if (v.includes('/') || v.includes('\\') || v.includes('..') || v.includes('\0')) return null;
  if (/^[A-Za-z]:/.test(v)) return null;
  return v;
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
    renameSync(tmp, path);
  } catch (err) {
    try { unlinkSync(tmp); } catch {}
    throw err;
  }
}

// Normalizes the `dispatcher` config block. `enabled` defaults to false and is
// only true when explicitly enabled (config `enabled: true` or env
// AGENT_DECK_BRIDGE_DISPATCHER_ENABLED=1/true). `sourceFile` must be a safe
// basename; unsafe values fall back to `dispatch-queue.json`. `projectLanes`
// maps a project (directory basename) to a lane name; invalid entries dropped.
export function normalizeDispatcherConfig(raw, env = {}) {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  let enabled = obj.enabled === true;
  const envVal = env ? env.AGENT_DECK_BRIDGE_DISPATCHER_ENABLED : undefined;
  if (envVal !== undefined && envVal !== null && envVal !== '') {
    const v = String(envVal).trim().toLowerCase();
    if (v === '1' || v === 'true') enabled = true;
    else if (v === '0' || v === 'false') enabled = false;
  }
  const sourceFile = safeBasename(obj.sourceFile) ?? DEFAULT_DISPATCHER_CONFIG.sourceFile;
  const projectLanes = {};
  if (obj.projectLanes && typeof obj.projectLanes === 'object' && !Array.isArray(obj.projectLanes)) {
    for (const [key, value] of Object.entries(obj.projectLanes)) {
      const project = typeof key === 'string' ? key.trim() : '';
      if (!project || project.length > 200) continue;
      if (UNSAFE_KEYS.has(project)) continue;
      if (project.includes('/') || project.includes('\\') || project.includes('..') || project.includes('\0')) continue;
      if (typeof value !== 'string' || !LANE_NAME_RE.test(value)) continue;
      projectLanes[project] = value;
    }
  }
  return { enabled, sourceFile, projectLanes };
}

// Accepts either a full bridge config object (reads `.dispatcher`) or a raw
// dispatcher block, and applies the optional environment override.
export function loadDispatcherConfig(rawConfig, env = process.env) {
  const raw = rawConfig && typeof rawConfig === 'object' && !Array.isArray(rawConfig) && 'dispatcher' in rawConfig
    ? rawConfig.dispatcher
    : rawConfig;
  return normalizeDispatcherConfig(raw, env);
}

function emptySummary(enabled) {
  return { enabled, dispatched: [], skipped: [], counts: { total: 0, dispatched: 0, skipped: 0 } };
}

// Stable, non-leaking id for summaries: only matches the card id grammar, so
// arbitrary prompt/title text can never be echoed through the summary.
function summaryId(card) {
  return card && typeof card.id === 'string' && CARD_ID_RE.test(card.id) ? card.id : null;
}

// Routes pending cards from the source queue into configured lane queues.
// Returns { enabled, dispatched: [ids], skipped: [{id, reason}], counts } with
// no prompt text. When disabled this is a pure no-op with zero fs access.
export function dispatchPending({ config, now } = {}) {
  const d = normalizeDispatcherConfig(config?.dispatcher, {});
  if (!d.enabled) return emptySummary(false);
  const dir = typeof config?.dir === 'string' && config.dir ? config.dir : null;
  if (!dir) return emptySummary(true);
  void now;

  const lanes = normalizeLanes(config?.lanes);
  const laneByName = new Map(lanes.map((l) => [l.name, l]));
  const summary = emptySummary(true);
  const sourcePath = join(dir, d.sourceFile);
  if (!existsSync(sourcePath)) return summary;
  const source = readJsonFile(sourcePath);
  if (!source || typeof source !== 'object' || Array.isArray(source)) return summary;
  if (!Array.isArray(source.cards)) return summary;
  const cards = source.cards;

  const maxPrompt = Number(config?.maxCardPromptChars);
  const validationConfig = {
    ...config,
    allowedDirectories: (Array.isArray(config?.allowedDirectories) ? config.allowedDirectories : [])
      .filter((x) => typeof x === 'string' && x.trim())
      .map((x) => resolve(x)),
    maxCardPromptChars: Number.isFinite(maxPrompt) && maxPrompt > 0 ? maxPrompt : DEFAULT_MAX_PROMPT_CHARS,
  };

  // Ids already present in any configured lane queue file (never duplicate).
  const existingIds = new Set();
  for (const lane of lanes) {
    for (const name of lane.queueFiles) {
      const q = readJsonFile(join(dir, name));
      for (const c of Array.isArray(q?.cards) ? q.cards : []) {
        if (c && typeof c.id === 'string' && c.id) existingIds.add(c.id);
      }
    }
  }

  const globalStop = existsSync(join(dir, 'STOP'));
  const dispatchedIndexes = new Set();
  const targetQueues = new Map();
  const skip = (id, reason) => { summary.skipped.push({ id, reason }); };

  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i];
    const id = summaryId(card);
    if (globalStop) { skip(id, 'stopped'); continue; }
    if (!card || typeof card !== 'object' || Array.isArray(card)) { skip(id, 'invalid_card'); continue; }

    const v = validateCard(card, validationConfig);
    if (!v.ok) {
      skip(id, v.reason === 'directory_not_allowed' ? 'directory_not_allowed' : 'invalid_card');
      continue;
    }

    // Target lane: explicit configured lane wins; otherwise projectLanes by
    // resolved directory basename. Raw card.project is never consulted.
    let targetLane = null;
    const explicit = typeof card.lane === 'string' && card.lane.trim() ? card.lane.trim() : null;
    if (explicit !== null) {
      if (!laneByName.has(explicit)) { skip(id, 'unknown_lane'); continue; }
      targetLane = laneByName.get(explicit);
    } else {
      const project = basename(resolve(card.directory));
      const mapped = Object.prototype.hasOwnProperty.call(d.projectLanes, project) ? d.projectLanes[project] : null;
      if (!mapped) { skip(id, 'no_lane_mapping'); continue; }
      if (!laneByName.has(mapped)) { skip(id, 'unknown_lane'); continue; }
      targetLane = laneByName.get(mapped);
    }

    const targetPath = join(dir, targetLane.queueFiles[0]);
    if (targetPath === sourcePath) { skip(id, 'target_is_source'); continue; }
    if (existingIds.has(card.id)) { skip(id, 'duplicate_id'); continue; }
    if (existsSync(join(dir, targetLane.stop))) { skip(id, 'stopped'); continue; }

    let entry = targetQueues.get(targetLane.name);
    if (!entry || entry.path !== targetPath) {
      const existing = readJsonFile(targetPath);
      const queue = existing && typeof existing === 'object' && !Array.isArray(existing)
        ? existing
        : { queue_id: null, cards: [] };
      if (!Array.isArray(queue.cards)) queue.cards = [];
      entry = { path: targetPath, queue };
      targetQueues.set(targetLane.name, entry);
    }
    entry.queue.cards.push(card);
    writeJsonAtomic(targetPath, entry.queue);
    existingIds.add(card.id);
    dispatchedIndexes.add(i);
    summary.dispatched.push(id);
  }

  if (dispatchedIndexes.size > 0) {
    const remaining = cards.filter((_, i) => !dispatchedIndexes.has(i));
    writeJsonAtomic(sourcePath, { ...source, cards: remaining });
  }
  summary.counts = {
    total: cards.length,
    dispatched: summary.dispatched.length,
    skipped: summary.skipped.length,
  };
  return summary;
}
