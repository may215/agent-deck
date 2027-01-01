#!/usr/bin/env node
// Generic multi-lane OpenCode queue runner (zero dependencies, Node 20+).
// Configuration comes from an optional JSON file plus environment overrides;
// no personal paths, hostnames, tokens or secrets are stored in this file.
//
// Lanes: configurable 1..N lanes (`lanes` in the JSON config); absent/invalid
// lanes fall back to the legacy `main` / `side` pair with exact legacy files.
// Each lane has its own queue, inbox, outbox, state, STOP file and lock. A
// global STOP file stops all configured lanes; a lane STOP stops only that
// lane. A card whose directory is already in use waits and is reported; an
// unauthorized directory is rejected and reported, never silently dropped.
// STOP files are never deleted.
//
// Token discipline: cumulative card token budget is independent from the
// session context ceiling (max 100K tokens). Console output and reports pass
// through token-saving filters (redaction, truncation, text caps).
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dispatchPending, normalizeDispatcherConfig } from './dispatcher.mjs';
import {
  DEFAULT_FAILURE_TRIAGE_CONFIG,
  normalizeFailureTriageConfig,
  sanitizeRetryState,
  triageFailure,
} from './failure-triage.mjs';
import {
  DEFAULT_CARD_CLAIMS_CONFIG,
  acquireCardClaim,
  adoptCardClaim,
  appendCardHistory,
  normalizeCardClaimsConfig,
  releaseCardClaim,
  renewCardClaim,
  sweepExpiredClaims,
  updateClaimSession,
} from './card-claims.mjs';
import {
  DEFAULT_CARD_CONTROLS_CONFIG,
  OPERATOR_AGENT,
  clearCardControl,
  consumeCardControl,
  controlRank,
  hasPendingStart,
  normalizeCardControlsConfig,
  readCardControls,
} from './card-controls.mjs';
import {
  DEFAULT_PROGRESS_EVENTS_CONFIG,
  appendProgressEvent,
  normalizeProgressEventsConfig,
  startProgressHeartbeat,
} from './progress-events.mjs';
import {
  DEFAULT_TIMEOUT_WATCHDOG_CONFIG,
  attemptSnapshot,
  buildProgressSignature,
  cardTimeoutMinutes,
  describeAttemptChange,
  detectProgress,
  evaluateTimeout,
  normalizeTimeoutWatchdogConfig,
  sanitizeAttemptSnapshot,
  workspaceFingerprint,
} from './card-timeout.mjs';
import {
  cleanupWorktree,
  collectGitTruth,
  findRepoRoot,
  getHead,
  prepareWorktree,
} from './git-worktree.mjs';
import {
  extractVerificationReceipts,
  summarizeVerificationReceipts,
} from './verification-receipts.mjs';
import {
  DEFAULT_WARN_WATCHDOG_CONFIG,
  evaluateWarnWatchdog,
  normalizeWarnWatchdogConfig,
} from './warn-watchdog.mjs';
import {
  activeWorkKey,
  computeActiveOverlaps,
  overlapWarningKeys,
  registerOrUpdateActiveWork,
  removeActiveWork,
} from './card-work-overlap.mjs';
import {
  buildCardSummary,
  sanitizeCardSummary,
  sanitizeOverlapWarnings,
  sanitizeReceipts,
  sanitizeWatchdogWarnings,
} from './card-summary.mjs';

export const MAX_SESSION_CONTEXT_TOKENS = 100000;
export const DEFAULT_CARD_TOKEN_BUDGET = 250000;
export const DEFAULT_WAITING_ALERT_MS = 10 * 60 * 1000;

export const DEFAULT_FILTERS = Object.freeze({
  maxLogChars: 300,
  maxErrorChars: 500,
  maxTitleChars: 200,
  maxReportTexts: 2,
  maxReportTextChars: 1200,
  maxReportTotalChars: 2000,
  maxDiffStatChars: 2000,
  maxChangedFiles: 50,
});

export const DEFAULT_WORKTREE_ISOLATION_CONFIG = Object.freeze({
  enabled: false,
  dir: 'worktrees',
  baseRef: 'HEAD',
  cleanupOnFinish: false,
});

export function normalizeWorktreeIsolationConfig(raw = {}, env = {}, bridgeDir = null) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const bool = (value, fallback) => {
    if (value === undefined || value === null || value === '') return fallback;
    if (typeof value === 'boolean') return value;
    const v = String(value).trim().toLowerCase();
    if (['1', 'true', 'on', 'yes'].includes(v)) return true;
    if (['0', 'false', 'off', 'no'].includes(v)) return false;
    return fallback;
  };
  const enabled = bool(env.AGENT_DECK_BRIDGE_WORKTREES, bool(src.enabled, false));
  const cleanupOnFinish = bool(
    env.AGENT_DECK_BRIDGE_WORKTREE_CLEANUP,
    bool(src.cleanupOnFinish, false)
  );
  const baseRefRaw = typeof src.baseRef === 'string' ? src.baseRef.trim() : '';
  const baseRef = /^[A-Za-z0-9._/-]{1,120}$/.test(baseRefRaw) && !baseRefRaw.includes('..')
    ? baseRefRaw
    : 'HEAD';
  const dirRaw = typeof src.dir === 'string' && src.dir.trim() ? src.dir.trim() : 'worktrees';
  const dir = bridgeDir ? resolve(bridgeDir, expandHome(dirRaw)) : expandHome(dirRaw);
  return { enabled, dir, baseRef, cleanupOnFinish };
}

export const DEFAULT_CONFIG = Object.freeze({
  opencodeBaseUrl: 'http://127.0.0.1:4096',
  passwordFile: 'password',
  allowedDirectories: [],
  pollMs: 5000,
  cardPollMs: 10000,
  sessionContextCeiling: MAX_SESSION_CONTEXT_TOKENS,
  defaultCardTokenBudget: DEFAULT_CARD_TOKEN_BUDGET,
  maxCardPromptChars: 20000,
  defaultTimeoutMinutes: 30,
  minTimeoutMinutes: 1,
  maxTimeoutMinutes: 120,
  waitingAlertMs: DEFAULT_WAITING_ALERT_MS,
  filters: DEFAULT_FILTERS,
  dispatcher: Object.freeze({
    enabled: false,
    sourceFile: 'dispatch-queue.json',
    projectLanes: Object.freeze({}),
  }),
  failureTriage: DEFAULT_FAILURE_TRIAGE_CONFIG,
  progressEvents: DEFAULT_PROGRESS_EVENTS_CONFIG,
  cardClaims: DEFAULT_CARD_CLAIMS_CONFIG,
  cardControls: DEFAULT_CARD_CONTROLS_CONFIG,
  timeoutWatchdog: DEFAULT_TIMEOUT_WATCHDOG_CONFIG,
  warnWatchdog: DEFAULT_WARN_WATCHDOG_CONFIG,
  worktreeIsolation: DEFAULT_WORKTREE_ISOLATION_CONFIG,
});

export const LANES = Object.freeze({
  main: Object.freeze({
    name: 'main',
    queueFiles: ['queue-main.json', 'queue.json'],
    inboxFiles: ['inbox-main.json', 'inbox.json'],
    outbox: 'outbox-main.json',
    mirrorOutbox: ['outbox.json'],
    queueOutbox: 'queue-outbox-main.json',
    mirrorQueueOutbox: ['queue-outbox.json'],
    state: 'state-main.json',
    legacyState: 'bridge-state.json',
    stop: 'STOP-main',
  }),
  side: Object.freeze({
    name: 'side',
    queueFiles: ['queue-side.json'],
    inboxFiles: ['inbox-side.json'],
    outbox: 'outbox-side.json',
    mirrorOutbox: [],
    queueOutbox: 'queue-outbox-side.json',
    mirrorQueueOutbox: [],
    state: 'state-side.json',
    legacyState: null,
    stop: 'STOP-side',
  }),
});

export const DEFAULT_LANES = Object.freeze([LANES.main, LANES.side]);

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
  const baseFor = (name) => (LANES[name] ? copyLane(LANES[name]) : derivedLane(name));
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

// Accepts the config `lanes` array (or a config object carrying `lanes`) and
// returns normalized lane definitions. Invalid names are ignored, duplicates
// are dropped (first wins), unsafe file overrides fall back to derived
// defaults and zero valid lanes fall back to the legacy main/side pair.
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
    const base = LANES[name] ? copyLane(LANES[name]) : derivedLane(name);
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

const SECRET_PATTERNS = [
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi,
  /\b(api[_-]?key|password|passwd|secret|token|authorization)\s*[:=]\s*["']?[^\s"',;]+/gi,
];

export function redactSecrets(value) {
  if (typeof value !== 'string') return value;
  let out = value;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

export function short(value, max = 200) {
  const clean = redactSecrets(String(value ?? '')).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(0, max - 3)) + '...';
}

export function filterTexts(texts, filters = DEFAULT_FILTERS) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  const out = [];
  let total = 0;
  const list = Array.isArray(texts) ? texts : [];
  for (const raw of list) {
    if (out.length >= f.maxReportTexts) break;
    if (typeof raw !== 'string') continue;
    const clean = redactSecrets(raw).trim();
    if (!clean || out.includes(clean)) continue;
    const remaining = f.maxReportTotalChars - total;
    if (remaining <= 0) break;
    const piece = clean.slice(0, Math.min(f.maxReportTextChars, remaining));
    if (!piece) break;
    out.push(piece);
    total += piece.length;
  }
  return out;
}

export function extractTexts(messages, filters = DEFAULT_FILTERS) {
  const texts = [];
  const list = messages?.data ?? messages ?? [];
  for (const m of Array.isArray(list) ? list : []) {
    const parts = m?.parts ?? m?.content ?? [];
    for (const p of Array.isArray(parts) ? parts : []) {
      if (p?.type && p.type !== 'text') continue; // skip reasoning/tool parts
      if (typeof p?.text === 'string' && p.text.trim()) texts.push(p.text.trim());
    }
  }
  return filterTexts(texts, filters);
}

export function filterTokens(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const num = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const out = {
    input: num(raw.input),
    output: num(raw.output),
    reasoning: num(raw.reasoning),
  };
  if (raw.cache && typeof raw.cache === 'object') {
    out.cache = { read: num(raw.cache.read), write: num(raw.cache.write) };
  }
  if (raw.context !== undefined) out.context = num(raw.context);
  return out;
}

export function readTokenUsage(info) {
  const tok = info?.tokens && typeof info.tokens === 'object' ? info.tokens : {};
  const toNum = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
  const cumulative = toNum(tok.input ?? info?.cumulative_input_tokens ?? info?.cumulativeInputTokens);
  const context = toNum(
    info?.context_tokens ?? info?.contextTokens ?? tok.context ?? info?.context?.tokens ?? info?.context?.used
  );
  return { cumulativeInput: cumulative ?? 0, contextTokens: context };
}

// Keeps the two limits independent:
// - session context ceiling: context tokens in one session (hard max 100K)
// - card token budget: cumulative input tokens across the whole card (no 100K cap)
export function evaluateLimits({
  cumulativeInputTokens = 0,
  contextTokens = null,
  cardTokenBudget = DEFAULT_CARD_TOKEN_BUDGET,
  sessionContextCeiling = MAX_SESSION_CONTEXT_TOKENS,
} = {}) {
  const cumulative = Number(cumulativeInputTokens) || 0;
  const context = contextTokens === null || contextTokens === undefined ? null : Number(contextTokens);
  if (context !== null && Number.isFinite(context) && context > sessionContextCeiling) {
    return { exceeded: 'context', state: 'context-ceiling-exceeded', limit: sessionContextCeiling };
  }
  if (cumulative > cardTokenBudget) {
    return { exceeded: 'budget', state: 'token-budget-exceeded', limit: cardTokenBudget };
  }
  return { exceeded: null, state: null, limit: null };
}

export function sanitizeGitState(raw, filters = DEFAULT_FILTERS) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  if (!raw || typeof raw !== 'object') return { branch: '', changed_files: [], diff_stat: '' };
  if (raw.error) return { error: short(raw.error, f.maxErrorChars) };
  return {
    branch: short(raw.branch ?? '', 120),
    changed_files: Array.isArray(raw.changed_files)
      ? raw.changed_files.slice(0, f.maxChangedFiles).map((line) => short(line, 300))
      : [],
    diff_stat: short(raw.diff_stat ?? '', f.maxDiffStatChars),
  };
}

export function sanitizeReport(report, filters = DEFAULT_FILTERS) {
  const f = { ...DEFAULT_FILTERS, ...filters };
  const out = { ...report };
  if (typeof out.title === 'string') out.title = short(out.title, f.maxTitleChars);
  if (typeof out.error === 'string') out.error = short(out.error, f.maxErrorChars);
  if (out.tokens !== undefined) out.tokens = filterTokens(out.tokens);
  if (Array.isArray(out.last_texts)) out.last_texts = filterTexts(out.last_texts, f);
  if (out.git !== undefined) out.git = sanitizeGitState(out.git, f);
  if (out.verification_receipts !== undefined) out.verification_receipts = sanitizeReceipts(out.verification_receipts);
  if (out.overlap_warnings !== undefined) out.overlap_warnings = sanitizeOverlapWarnings(out.overlap_warnings);
  if (out.watchdog_warnings !== undefined) out.watchdog_warnings = sanitizeWatchdogWarnings(out.watchdog_warnings);
  if (out.summary !== undefined) out.summary = sanitizeCardSummary(out.summary, f);
  return out;
}

function expandHome(value) {
  if (typeof value !== 'string') return value;
  if (value === '~') return homedir();
  if (value.startsWith('~/')) return join(homedir(), value.slice(2));
  return value;
}

// Resolves relative/`..` segments and, when the path exists, the real path
// (symlinks resolved). Used for allowed directories, card validation and
// project identity so a symlink can never escape allowedDirectories.
function resolvedPath(value) {
  const resolved = resolve(expandHome(value));
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function projectFromDirectory(directory) {
  if (typeof directory !== 'string' || !directory.trim()) return null;
  return basename(resolvedPath(directory));
}

function readJsonFile(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function positiveNumber(value, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.max(n, min), max);
}

function nonNegativeNumber(value, fallback) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return n;
}

export function loadConfig(env = process.env, argv = process.argv) {
  const configArgIndex = argv.indexOf('--config');
  const configPath =
    env.AGENT_DECK_BRIDGE_CONFIG ||
    (configArgIndex >= 0 ? argv[configArgIndex + 1] : null) ||
    (argv.find((a) => a.startsWith('--config='))?.slice('--config='.length)) ||
    null;
  const fileRaw = configPath ? readJsonFile(configPath) : null;
  const raw = fileRaw && typeof fileRaw === 'object' && !Array.isArray(fileRaw) ? fileRaw : {};
  const rawFilters = raw.filters && typeof raw.filters === 'object' ? raw.filters : {};

  const pick = (envKey, rawValue, fallback) => {
    if (env[envKey] !== undefined && env[envKey] !== '') return env[envKey];
    if (rawValue !== undefined && rawValue !== null) return rawValue;
    return fallback;
  };

  const dir = resolve(expandHome(pick('AGENT_DECK_BRIDGE_DIR', raw.bridgeDir, join(homedir(), '.config', 'agent-deck-bridge'))));
  const base = String(pick('AGENT_DECK_BRIDGE_BASE', raw.opencodeBaseUrl, DEFAULT_CONFIG.opencodeBaseUrl)).replace(/\/+$/, '');
  const passwordRaw = expandHome(pick('AGENT_DECK_BRIDGE_PASSWORD_FILE', raw.passwordFile, DEFAULT_CONFIG.passwordFile));
  const passwordFile = resolve(dir, passwordRaw);

  const allowedEnv = env.AGENT_DECK_BRIDGE_ALLOWED_DIRS;
  const allowedRaw = allowedEnv !== undefined && allowedEnv !== ''
    ? allowedEnv.split(',')
    : Array.isArray(raw.allowedDirectories)
      ? raw.allowedDirectories
      : [];
  const allowedDirectories = [...new Set(allowedRaw
    .map((d) => (typeof d === 'string' ? d.trim() : ''))
    .filter(Boolean)
    .map((d) => resolvedPath(d)))];

  const pollMs = positiveNumber(pick('AGENT_DECK_BRIDGE_POLL_MS', raw.pollMs, DEFAULT_CONFIG.pollMs), DEFAULT_CONFIG.pollMs, { min: 20 });
  const cardPollMs = positiveNumber(pick('AGENT_DECK_BRIDGE_CARD_POLL_MS', raw.cardPollMs, DEFAULT_CONFIG.cardPollMs), DEFAULT_CONFIG.cardPollMs, { min: 20 });
  const idleGraceMs = nonNegativeNumber(
    pick('AGENT_DECK_BRIDGE_IDLE_GRACE_MS', raw.idleGraceMs, Math.min(20000, cardPollMs * 2)),
    Math.min(20000, cardPollMs * 2)
  );
  const sessionContextCeiling = positiveNumber(
    pick('AGENT_DECK_BRIDGE_SESSION_CONTEXT_CEILING', raw.sessionContextCeiling, MAX_SESSION_CONTEXT_TOKENS),
    MAX_SESSION_CONTEXT_TOKENS,
    { min: 1, max: MAX_SESSION_CONTEXT_TOKENS }
  );
  const defaultCardTokenBudget = positiveNumber(
    pick('AGENT_DECK_BRIDGE_DEFAULT_CARD_TOKEN_BUDGET', raw.defaultCardTokenBudget, DEFAULT_CARD_TOKEN_BUDGET),
    DEFAULT_CARD_TOKEN_BUDGET,
    { min: 1 }
  );
  const filters = {
    maxLogChars: positiveNumber(pick('AGENT_DECK_BRIDGE_MAX_LOG_CHARS', rawFilters.maxLogChars, DEFAULT_FILTERS.maxLogChars), DEFAULT_FILTERS.maxLogChars, { min: 40 }),
    maxErrorChars: positiveNumber(pick('AGENT_DECK_BRIDGE_MAX_ERROR_CHARS', rawFilters.maxErrorChars, DEFAULT_FILTERS.maxErrorChars), DEFAULT_FILTERS.maxErrorChars, { min: 40 }),
    maxTitleChars: positiveNumber(rawFilters.maxTitleChars, DEFAULT_FILTERS.maxTitleChars, { min: 40 }),
    maxReportTexts: positiveNumber(rawFilters.maxReportTexts, DEFAULT_FILTERS.maxReportTexts, { min: 1 }),
    maxReportTextChars: positiveNumber(rawFilters.maxReportTextChars, DEFAULT_FILTERS.maxReportTextChars, { min: 100 }),
    maxReportTotalChars: positiveNumber(rawFilters.maxReportTotalChars, DEFAULT_FILTERS.maxReportTotalChars, { min: 100 }),
    maxDiffStatChars: positiveNumber(rawFilters.maxDiffStatChars, DEFAULT_FILTERS.maxDiffStatChars, { min: 100 }),
    maxChangedFiles: positiveNumber(rawFilters.maxChangedFiles, DEFAULT_FILTERS.maxChangedFiles, { min: 1 }),
  };

  return {
    configPath,
    dir,
    base,
    passwordFile,
    allowedDirectories,
    pollMs,
    cardPollMs,
    idleGraceMs,
    sessionContextCeiling,
    defaultCardTokenBudget,
    maxCardPromptChars: positiveNumber(pick('AGENT_DECK_BRIDGE_MAX_CARD_PROMPT_CHARS', raw.maxCardPromptChars, DEFAULT_CONFIG.maxCardPromptChars), DEFAULT_CONFIG.maxCardPromptChars, { min: 100 }),
    defaultTimeoutMinutes: positiveNumber(raw.defaultTimeoutMinutes, DEFAULT_CONFIG.defaultTimeoutMinutes, { min: 0.001, max: 120 }),
    minTimeoutMinutes: positiveNumber(raw.minTimeoutMinutes, DEFAULT_CONFIG.minTimeoutMinutes, { min: 0.001, max: 120 }),
    maxTimeoutMinutes: positiveNumber(raw.maxTimeoutMinutes, DEFAULT_CONFIG.maxTimeoutMinutes, { min: 0.001, max: 120 }),
    waitingAlertMs: positiveNumber(
      pick('AGENT_DECK_BRIDGE_WAITING_ALERT_MS', raw.waitingAlertMs, DEFAULT_CONFIG.waitingAlertMs),
      DEFAULT_CONFIG.waitingAlertMs,
      { min: 1 }
    ),
    filters,
    lanes: normalizeLanes(raw.lanes),
    dispatcher: normalizeDispatcherConfig(raw.dispatcher, env),
    failureTriage: normalizeFailureTriageConfig(raw.failureTriage, env),
    progressEvents: normalizeProgressEventsConfig(raw.progressEvents, env),
    cardClaims: normalizeCardClaimsConfig(raw.cardClaims, env),
    cardControls: normalizeCardControlsConfig(raw.cardControls, env),
    timeoutWatchdog: normalizeTimeoutWatchdogConfig(raw.timeoutWatchdog, env),
    warnWatchdog: normalizeWarnWatchdogConfig(raw.warnWatchdog, env),
    worktreeIsolation: normalizeWorktreeIsolationConfig(raw.worktreeIsolation, env, dir),
  };
}

let ACTIVE = null;
let AUTH = null;

function cfg() {
  if (!ACTIVE) ACTIVE = loadConfig();
  return ACTIVE;
}

function authHeader() {
  if (AUTH) return AUTH;
  const c = cfg();
  const password = readFileSync(c.passwordFile, 'utf8').trim();
  AUTH = 'Basic ' + Buffer.from(`opencode:${password}`).toString('base64');
  return AUTH;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

function log(lane, msg) {
  const c = cfg();
  const tag = lane ? `[${lane}] ` : '';
  console.log(`${new Date().toLocaleTimeString()} ${tag}${short(msg, c.filters.maxLogChars)}`);
}

// --- Immediate progress events (append-only, disabled = no-op) ------------
let BRIDGE_HEARTBEAT = null;

function emitProgressEvent(input) {
  const c = cfg();
  try {
    return appendProgressEvent(c.dir, input, c.progressEvents ?? {});
  } catch {
    return null;
  }
}

export function stopBridgeHeartbeat() {
  if (!BRIDGE_HEARTBEAT) return;
  try { BRIDGE_HEARTBEAT.stop(); } catch {}
  BRIDGE_HEARTBEAT = null;
}

// Records a manual/process disconnect event (SIGINT/SIGTERM handler or a
// caller/test helper): `{type: 'disconnect', reason, ...}` in the fixed safe
// progress-events.jsonl log. Disabled progress events are a no-op (null).
export function recordBridgeDisconnect(reason = 'shutdown', options = {}) {
  stopBridgeHeartbeat();
  const config = options.config ?? cfg();
  const progress = normalizeProgressEventsConfig(config?.progressEvents ?? {}, {});
  const dir = options.dir ?? config?.dir;
  try {
    return appendProgressEvent(dir, {
      type: 'disconnect',
      lane: options.lane ?? null,
      scope: options.scope ?? 'bridge',
      reason: String(reason ?? 'shutdown'),
    }, progress);
  } catch {
    return null;
  }
}

function writeJson(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  renameSync(tmp, path);
}

async function api(method, path, body) {
  const c = cfg();
  const res = await fetch(c.base + path, {
    method,
    headers: { authorization: authHeader(), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${short(text, 300)}`);
  return json;
}

function gitState(directory) {
  const c = cfg();
  try {
    const gitOpts = { timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'] };
    const status = execFileSync('git', ['-C', directory, 'status', '--porcelain'], gitOpts).toString().trim();
    const diff = execFileSync('git', ['-C', directory, 'diff', '--stat'], gitOpts).toString().trim();
    const branch = execFileSync('git', ['-C', directory, 'branch', '--show-current'], gitOpts).toString().trim();
    return sanitizeGitState({
      branch,
      changed_files: status ? status.split('\n').slice(0, c.filters.maxChangedFiles) : [],
      diff_stat: diff,
    }, c.filters);
  } catch (err) {
    return { error: short(err, c.filters.maxErrorChars) };
  }
}

export function validateCard(card, config = cfg()) {
  if (!card || typeof card !== 'object') return { ok: false, reason: 'invalid_card' };
  if (typeof card.id !== 'string' || !/^[a-z0-9][a-z0-9-]{2,60}$/.test(card.id)) return { ok: false, reason: 'invalid_id' };
  if (typeof card.directory !== 'string' || !card.directory) return { ok: false, reason: 'missing_directory' };
  const directory = resolvedPath(card.directory);
  const allowed = (Array.isArray(config.allowedDirectories) ? config.allowedDirectories : [])
    .filter((d) => typeof d === 'string' && d.trim())
    .map((d) => resolvedPath(d));
  if (!allowed.includes(directory)) {
    return { ok: false, reason: 'directory_not_allowed', error: `directory not allowed: ${short(card.directory, 200)}` };
  }
  if (typeof card.prompt !== 'string' || card.prompt.length === 0 || card.prompt.length > config.maxCardPromptChars) {
    return { ok: false, reason: 'invalid_prompt' };
  }
  return { ok: true };
}

export function validCard(card, config = cfg()) {
  return validateCard(card, config).ok;
}

const globalStopPath = () => join(cfg().dir, 'STOP');
const laneStopPath = (lane) => join(cfg().dir, lane.stop);
export function isGlobalStop() { return existsSync(globalStopPath()); }
export function isLaneStop(lane) { return existsSync(laneStopPath(lane)); }
export function isStopped(lane) { return isGlobalStop() || isLaneStop(lane); }

function laneOutboxPaths(lane) {
  const c = cfg();
  return [join(c.dir, lane.outbox), ...lane.mirrorOutbox.map((f) => join(c.dir, f))];
}
function writeLaneOutbox(lane, out) {
  const c = cfg();
  const payload = sanitizeReport({ ...out, lane: lane.name }, c.filters);
  for (const p of laneOutboxPaths(lane)) writeJson(p, payload);
}
function laneQueueOutboxPaths(lane) {
  return [join(cfg().dir, lane.queueOutbox), ...lane.mirrorQueueOutbox.map((f) => join(cfg().dir, f))];
}
function writeLaneQueueOutbox(lane, summary) {
  const c = cfg();
  const payload = sanitizeReport({ ...summary, lane: lane.name }, c.filters);
  for (const p of laneQueueOutboxPaths(lane)) writeJson(p, payload);
}
function reportPaths(lane, id) {
  const c = cfg();
  const safeId = /^[a-z0-9][a-z0-9-]{0,80}$/.test(id) ? id : 'invalid-card';
  const paths = [join(c.dir, 'reports', `${lane.name}-${safeId}.json`)];
  if (lane.name === 'main') paths.push(join(c.dir, 'reports', `${safeId}.json`));
  return paths;
}
function writeReport(lane, id, out) {
  const c = cfg();
  const payload = sanitizeReport({ ...out, lane: lane.name }, c.filters);
  for (const p of reportPaths(lane, id)) writeJson(p, payload);
}

// --- Card claims & history ------------------------------------------------
function claimConfig() { return normalizeCardClaimsConfig(cfg().cardClaims, {}); }
function recordCardEvent(lane, card, type, extra = {}) {
  const c = cfg();
  if (c.cardClaims && c.cardClaims.enabled === false) return null;
  const agent = card?.agent || 'agent';
  return appendCardHistory(c.dir, {
    at: now(),
    cardId: extra.cardId ?? card?.id,
    lane: lane.name,
    type,
    actor: extra.actor ?? agent,
    holder: extra.holder !== undefined ? extra.holder : {
      agent, lane: lane.name, pid: process.pid, sessionId: extra.sessionId ?? null,
    },
    from: extra.from ?? null,
    to: extra.to ?? null,
    detail: extra.detail ?? null,
  }, c.cardClaims);
}
function tryAcquireClaim(lane, card) {
  const c = cfg();
  return acquireCardClaim(c.dir, {
    cardId: card.id,
    lane: lane.name,
    agent: card.agent || 'agent',
    pid: process.pid,
    sessionId: null,
    now: Date.now(),
    config: c.cardClaims,
  });
}
function releaseClaimFor(card, claimRes, reason = 'finished') {
  if (!claimRes || !claimRes.ok || !claimRes.token) return;
  const c = cfg();
  try {
    releaseCardClaim(c.dir, { cardId: card.id, token: claimRes.token, reason, now: Date.now(), config: c.cardClaims });
  } catch {}
}
function claimWaitingHolder(claimRes, cardId = null) {
  const h = claimRes?.holder || {};
  return { lane: h.lane ?? null, card_id: cardId, agent: h.agent ?? null };
}
function claimWaitingReason(claimRes) {
  return claimRes?.reason === 'already_claimed' ? 'card_claimed' : (claimRes?.reason || 'card_claimed');
}

function sanitizeWaitingSince(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [id, since] of Object.entries(raw)) {
    if (typeof id !== 'string' || !id || id.length > 80) continue;
    const ms = typeof since === 'string' ? Date.parse(since) : NaN;
    if (Number.isFinite(ms)) out[id] = new Date(ms).toISOString();
  }
  return out;
}

function statePath(lane) { return join(cfg().dir, lane.state); }
function loadState(lane) {
  const c = cfg();
  const p = statePath(lane);
  if (!existsSync(p) && lane.legacyState) {
    const legacyPath = join(c.dir, lane.legacyState);
    if (existsSync(legacyPath)) {
      const legacy = readJsonFile(legacyPath) ?? { processed: [] };
      const migrated = {
        lane: lane.name,
        processed: Array.isArray(legacy?.processed) ? legacy.processed : [],
        rejected: Array.isArray(legacy?.rejected) ? legacy.rejected : [],
        retries: {},
      };
      writeJson(p, migrated);
      return migrated;
    }
  }
  const raw = readJsonFile(p);
  const state = raw && typeof raw === 'object' ? raw : {};
  state.lane = lane.name;
  if (!Array.isArray(state.processed)) state.processed = [];
  if (!Array.isArray(state.rejected)) state.rejected = [];
  state.retries = sanitizeRetryState(state.retries);
  state.waiting = sanitizeWaitingSince(state.waiting);
  return state;
}
function saveState(lane, state) { writeJson(statePath(lane), state); }

function readLaneQueue(lane) {
  const c = cfg();
  const files = [];
  for (const name of lane.queueFiles) {
    const p = join(c.dir, name);
    if (!existsSync(p)) continue;
    const q = readJsonFile(p);
    if (!q || typeof q !== 'object') continue;
    let mtime = 0;
    try { mtime = statSync(p).mtimeMs; } catch {}
    files.push({ name, mtime, queue: q });
  }
  if (files.length === 0) return null;
  const withId = files.filter((f) => typeof f.queue.queue_id === 'string' && f.queue.queue_id);
  withId.sort((a, b) => b.mtime - a.mtime);
  const queueId = withId[0]?.queue?.queue_id ?? null;
  const cards = [];
  const seen = new Set();
  for (const f of files) {
    const list = Array.isArray(f.queue.cards) ? f.queue.cards : [];
    for (const card of list) {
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

function readLaneInbox(lane) {
  const c = cfg();
  for (const name of lane.inboxFiles) {
    const p = join(c.dir, name);
    if (existsSync(p)) return readJsonFile(p);
  }
  return null;
}

// --- Locks ---------------------------------------------------------------
function pidAlive(pid) {
  if (!pid || typeof pid !== 'number') return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e?.code === 'EPERM'; }
}
function lockIsStale(cur, nowMs) {
  if (!cur || !pidAlive(cur.pid)) return true;
  const acquired = Date.parse(cur.acquired_at || '');
  return !Number.isFinite(acquired) || nowMs - acquired > 3 * 60 * 60 * 1000;
}
function acquireFileLock(lockPath, info, nowMs) {
  const c = cfg();
  mkdirSync(join(c.dir, 'locks'), { recursive: true });
  for (let attempt = 0; attempt < 2; attempt++) {
    const full = {
      ...info,
      pid: process.pid,
      acquired_at: new Date(nowMs).toISOString(),
      token: `${process.pid}-${nowMs}-${Math.random().toString(36).slice(2)}`,
    };
    try {
      writeFileSync(lockPath, JSON.stringify(full, null, 2) + '\n', { flag: 'wx' });
      return { ok: true, lockPath, info: full };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      const cur = readJsonFile(lockPath);
      if (attempt === 0 && lockIsStale(cur, nowMs)) {
        try { unlinkSync(lockPath); } catch {}
        continue;
      }
      return { ok: false, holder: cur || {} };
    }
  }
  return { ok: false, holder: {} };
}
function releaseFileLock(lock) {
  if (!lock?.ok) return;
  try {
    const cur = readJsonFile(lock.lockPath);
    if (!cur || cur.token === lock.info.token) unlinkSync(lock.lockPath);
  } catch {}
}
function dirLockPath(directory) {
  const c = cfg();
  const normalized = resolvedPath(directory);
  const hash = createHash('sha256').update(normalized).digest('hex').slice(0, 16);
  return join(c.dir, 'locks', `dir-${hash}.lock`);
}
function acquireLaneLock(lane, card) {
  const nowMs = Date.now();
  return acquireFileLock(join(cfg().dir, `lane-${lane.name}.lock`), {
    kind: 'lane', lane: lane.name, card_id: card.id, acquired_at: new Date(nowMs).toISOString(),
  }, nowMs);
}
function acquireDirLock(lane, card) {
  const nowMs = Date.now();
  return acquireFileLock(dirLockPath(card.directory), {
    kind: 'directory', directory: resolvedPath(card.directory), lane: lane.name, card_id: card.id,
  }, nowMs);
}

// Cards running in an isolated git worktree never modify the shared directory,
// so they do not take the directory lock (different lanes can run in parallel
// on the same repo, each in its own worktree; overlap warnings are advisory).
function cardUsesWorktree(card) {
  const c = cfg();
  const wt = normalizeWorktreeIsolationConfig(c.worktreeIsolation, {}, c.dir);
  return wt.enabled || card?.worktree === true || card?.worktree === 'true' || card?.isolate === true;
}

// --- Waiting / rejection reporting --------------------------------------
const waitingLogKeys = new Set();
const waitingAlertLogKeys = new Set();

// Progress-event transitions: `stop` and `queue_empty` are emitted once per
// transition (not every poll). STOP files are tracked by mtime/size so a
// restart with the same STOP file does not duplicate the event; a removed
// STOP re-arms the transition.
const stopTransitionKeys = new Set();
const emptyLaneKeys = new Set();

function stopFileStat(p) {
  try { return statSync(p); } catch { return null; }
}

function emitStopTransitions(lane) {
  const c = cfg();
  const gs = stopFileStat(globalStopPath());
  if (gs) {
    const stamp = `${gs.mtimeMs}:${gs.size}`;
    const seenKey = `global:${stamp}`;
    if (!stopTransitionKeys.has(seenKey)) {
      stopTransitionKeys.add(seenKey);
      emitProgressEvent({
        type: 'stop',
        scope: 'global',
        state: 'stopped',
        reason: 'global_stop',
        dedupeKey: `stop:global:${stamp}`,
      });
    }
  } else {
    for (const k of [...stopTransitionKeys]) if (k.startsWith('global:')) stopTransitionKeys.delete(k);
  }
  const ls = stopFileStat(laneStopPath(lane));
  if (ls) {
    const stamp = `${ls.mtimeMs}:${ls.size}`;
    const seenKey = `lane:${lane.name}:${stamp}`;
    if (!stopTransitionKeys.has(seenKey)) {
      stopTransitionKeys.add(seenKey);
      emitProgressEvent({
        type: 'stop',
        lane: lane.name,
        scope: 'lane',
        state: 'stopped',
        reason: 'lane_stop',
        dedupeKey: `stop:lane:${lane.name}:${stamp}`,
      });
    }
  } else {
    const prefix = `lane:${lane.name}:`;
    for (const k of [...stopTransitionKeys]) if (k.startsWith(prefix)) stopTransitionKeys.delete(k);
  }
  if (gs || ls) emptyLaneKeys.delete(lane.name);
  return !!(gs || ls);
}

function emitQueueEmpty(lane) {
  if (emptyLaneKeys.has(lane.name)) return null;
  emptyLaneKeys.add(lane.name);
  return emitProgressEvent({
    type: 'queue_empty',
    lane: lane.name,
    scope: 'lane',
    state: 'empty',
    reason: 'no_pending_work',
  });
}

function clearQueueEmpty(lane) {
  emptyLaneKeys.delete(lane.name);
}

function waitingAlertThresholdMs() {
  const v = Number(cfg().waitingAlertMs);
  return Number.isFinite(v) && v > 0 ? v : DEFAULT_WAITING_ALERT_MS;
}

function formatWait(ms) {
  const totalSec = Math.max(0, Math.round(Number(ms) / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  return `${Math.floor(totalSec / 60)}m`;
}

function writeWaiting(lane, waiting, alerts = []) {
  writeJson(join(cfg().dir, `waiting-${lane.name}.json`), {
    lane: lane.name,
    updated_at: now(),
    waiting,
    alerts: Array.isArray(alerts) ? alerts : [],
  });
}

function clearWaitingSince(state, id) {
  if (!state || !state.waiting || typeof state.waiting !== 'object') return false;
  if (!Object.prototype.hasOwnProperty.call(state.waiting, id)) return false;
  delete state.waiting[id];
  return true;
}

// A pending card that cannot start is tracked from its first waiting tick.
// Crossing `waitingAlertMs` (10 minutes by default) marks the entry with
// `alert: true` and the exact reason, and the runner recovers what it can
// (stale processed markers, overdue retry waits); a card blocked by a live
// lock keeps the alert with its holder and runs as soon as the lock frees.
function annotateWaiting(lane, state, card, entry, nowMs) {
  const id = cardIdentity(card);
  if (!state.waiting || typeof state.waiting !== 'object' || Array.isArray(state.waiting)) state.waiting = {};
  if (!state.waiting[id]) {
    state.waiting[id] = new Date(nowMs).toISOString();
    saveState(lane, state);
  }
  const since = state.waiting[id];
  const sinceMs = Date.parse(since);
  const waitedMs = Number.isFinite(sinceMs) ? Math.max(0, nowMs - sinceMs) : 0;
  entry.since = since;
  entry.waited_ms = waitedMs;
  if (waitedMs >= waitingAlertThresholdMs()) {
    const reason = entry.reason || 'waiting_without_run';
    entry.alert = true;
    entry.alert_reason = reason;
    entry.waited_minutes = Math.max(1, Math.floor(waitedMs / 60000));
    const key = `${lane.name}:${id}:${reason}:${since}`;
    if (!waitingAlertLogKeys.has(key)) {
      waitingAlertLogKeys.add(key);
      const holder = entry.blocked_by
        ? ` held_by=${entry.blocked_by.lane || '?'}/${entry.blocked_by.card_id || '?'}`
        : '';
      log(lane.name, `ALERT card ${id} waiting ${formatWait(waitedMs)} without a run (${reason})${holder}`);
      emitProgressEvent({
        type: 'card_stuck',
        lane: lane.name,
        cardId: id,
        state: 'waiting',
        reason,
        waitedMs,
        blockedBy: entry.blocked_by ?? null,
        project: card?.directory ? projectFromDirectory(card.directory) : null,
        dedupeKey: `stuck:${key}`,
      });
    }
  }
  return entry;
}

function waitingAlertOf(lane, entry) {
  if (!entry || entry.alert !== true) return null;
  return {
    id: entry.id,
    card_id: entry.id,
    lane: lane.name,
    reason: entry.alert_reason || entry.reason || 'waiting_without_run',
    since: entry.since ?? null,
    waited_ms: entry.waited_ms ?? 0,
    blocked_by: entry.blocked_by ?? null,
  };
}

function reportWaiting(lane, card, holder, reason) {
  const key = `${lane.name}:${card.id}:${holder?.lane || ''}:${holder?.card_id || ''}:${reason}`;
  if (!waitingLogKeys.has(key)) {
    waitingLogKeys.add(key);
    log(lane.name, `card ${card.id} waiting (${reason}) held_by=${holder?.lane || '?'}/${holder?.card_id || '?'}`);
    const h = holder && (holder.agent || holder.lane) ? {
      agent: holder.agent || 'agent',
      lane: holder.lane || lane.name,
      pid: holder.pid ?? null,
      sessionId: null,
    } : null;
    recordCardEvent(lane, card, 'waiting', {
      actor: holder?.agent || 'bridge',
      holder: h,
      to: 'waiting',
      detail: `${reason}:${holder?.lane || '?'}/${holder?.card_id || '?'}`,
    });
  }
  return {
    id: card.id,
    state: 'waiting',
    reason,
    blocked_by: { lane: holder?.lane ?? null, card_id: holder?.card_id ?? null },
  };
}

function cardIdentity(card) {
  if (card && typeof card.id === 'string' && card.id) return card.id;
  return 'invalid-' + createHash('sha256').update(JSON.stringify(card ?? null)).digest('hex').slice(0, 10);
}

function rejectCard(card, lane, state, reason, error) {
  const c = cfg();
  const rawId = cardIdentity(card);
  const reportId = /^[a-z0-9][a-z0-9-]{0,80}$/.test(rawId) ? rawId : 'invalid-card';
  const project = projectFromDirectory(card?.directory);
  if (rawId && !state.processed.includes(rawId)) {
    state.processed.push(rawId);
    state.rejected.push({ id: rawId, reason, at: now(), project });
    saveState(lane, state);
  }
  const out = {
    id: rawId,
    title: card?.title != null ? short(card.title, c.filters.maxTitleChars) : null,
    lane: lane.name,
    project,
    state: 'rejected',
    reason,
    error: error || (reason === 'directory_not_allowed'
      ? `directory not allowed: ${short(card?.directory, 200)}`
      : `invalid card: ${reason}`),
    updated_at: now(),
  };
  writeLaneOutbox(lane, out);
  writeReport(lane, reportId, out);
  log(lane.name, `card ${rawId} rejected (${reason})`);
  recordCardEvent(lane, card, 'rejected', { cardId: rawId, actor: 'bridge', holder: null, to: 'rejected', detail: reason });
  return out;
}

function rejectedOutcomeEvent(lane, out) {
  return {
    type: 'card_failed',
    lane: lane.name,
    cardId: out.id,
    state: 'rejected',
    reason: out.reason,
    resolution: 'rejected',
    project: out.project ?? null,
    dedupeKey: `rejected:${lane.name}:${out.id}:${out.reason}`,
  };
}

// --- Card execution -------------------------------------------------------
async function runCard(card, lane, claimRes = null, state = null) {
  const c = cfg();
  const timeoutMinutes = cardTimeoutMinutes(card, c);
  const timeoutMs = timeoutMinutes * 60 * 1000;
  const watchdog = normalizeTimeoutWatchdogConfig(c.timeoutWatchdog, {});
  const stallMs = watchdog.enabled ? watchdog.stallTimeoutMs : 0;
  const warnWatchdogCfg = normalizeWarnWatchdogConfig(c.warnWatchdog, {});
  const worktreeCfg = normalizeWorktreeIsolationConfig(c.worktreeIsolation, {}, c.dir);
  const triageCfg = normalizeFailureTriageConfig(c.failureTriage, {});
  const maxAttempts = triageCfg.maxAttempts;
  const retryEntry = state && state.retries && Object.prototype.hasOwnProperty.call(state.retries, card.id)
    ? state.retries[card.id]
    : null;
  const attemptRaw = retryEntry ? Number(retryEntry.attempt) : 1;
  const attempt = Number.isFinite(attemptRaw) && attemptRaw >= 1 ? Math.floor(attemptRaw) : 1;
  const previousAttempt = retryEntry ? sanitizeAttemptSnapshot(retryEntry.previous_attempt) : null;
  const requestedBudget = card.token_budget === undefined || card.token_budget === null
    ? c.defaultCardTokenBudget
    : Number(card.token_budget);
  const effectiveBudget = Number.isFinite(requestedBudget) && requestedBudget > 0
    ? requestedBudget
    : c.defaultCardTokenBudget;
  const out = {
    id: card.id,
    title: short(card.title, c.filters.maxTitleChars),
    lane: lane.name,
    directory: card.directory,
    project: projectFromDirectory(card.directory),
    state: 'creating-session',
    token_budget: effectiveBudget,
    session_context_ceiling: c.sessionContextCeiling,
    timeout_minutes: timeoutMinutes,
    timeout_ms: timeoutMs,
    stall_timeout_ms: stallMs || null,
    attempt,
    max_attempts: maxAttempts,
    updated_at: now(),
  };

  // Git worktree isolation (opt-in config or per-card `worktree: true`).
  // Safe creation refuses dirty existing paths; the card session runs inside
  // the isolated worktree while the original directory stays untouched.
  let workdir = card.directory;
  let repoRoot = null;
  let baseSha = null;
  let worktreeInfo = null;
  const wantWorktree = worktreeCfg.enabled || card.worktree === true || card.worktree === 'true' || card.isolate === true;
  try { repoRoot = findRepoRoot(workdir); } catch { repoRoot = null; }
  if (wantWorktree) {
    if (!repoRoot) {
      out.state = 'failed';
      out.error = 'worktree:not_git_repo';
      out.worktree_error = 'not_git_repo';
      out.updated_at = now();
      writeLaneOutbox(lane, out);
      writeReport(lane, card.id, out);
      log(lane.name, `card ${card.id} worktree failed: not_git_repo`);
      return out;
    }
    let wt;
    try {
      wt = prepareWorktree({
        repoDir: workdir,
        worktreesDir: worktreeCfg.dir,
        cardId: card.id,
        baseRef: card.base_ref || worktreeCfg.baseRef,
      });
    } catch (err) {
      wt = { ok: false, reason: 'worktree_error', error: short(err, c.filters.maxErrorChars) };
    }
    if (!wt.ok) {
      out.state = 'failed';
      out.error = `worktree:${wt.reason}`;
      out.worktree_error = wt.reason || 'worktree_error';
      out.worktree = {
        reason: wt.reason || 'worktree_error',
        path: wt.path ? short(wt.path, 300) : null,
        dirty: Array.isArray(wt.dirty) ? wt.dirty.slice(0, 20).map((line) => short(line, 200)) : [],
        error: wt.error ? short(wt.error, c.filters.maxErrorChars) : null,
      };
      out.updated_at = now();
      writeLaneOutbox(lane, out);
      writeReport(lane, card.id, out);
      log(lane.name, `card ${card.id} worktree failed: ${wt.reason}`);
      return out;
    }
    workdir = wt.path;
    repoRoot = wt.repoRoot;
    baseSha = wt.baseSha;
    worktreeInfo = {
      name: wt.name,
      path: wt.path,
      branch: wt.branch,
      base_sha: wt.baseSha,
      created: wt.created,
      cleanup: null,
    };
    out.workdir = workdir;
    out.worktree = { ...worktreeInfo };
    out.branch = wt.branch;
    out.base_sha = wt.baseSha;
  } else if (repoRoot) {
    try { baseSha = getHead(repoRoot); } catch { baseSha = null; }
  }

  const activeKey = activeWorkKey(card.id, lane.name);
  const declaredFiles = Array.isArray(card.files)
    ? card.files.filter((f) => typeof f === 'string' && f.trim())
    : [];
  const currentWorkFiles = () => {
    const files = new Set(declaredFiles);
    if (repoRoot) {
      try {
        const truth = collectGitTruth(workdir, baseSha, { maxFiles: c.filters.maxChangedFiles });
        for (const f of truth.changed_files || []) files.add(f.path);
      } catch {}
    }
    return [...files].sort();
  };
  let loggedOverlapKeys = new Set();
  const refreshOverlaps = (startedAtIso = null) => {
    if (!repoRoot) return [];
    const files = currentWorkFiles();
    try {
      registerOrUpdateActiveWork(c.dir, {
        key: activeKey,
        cardId: card.id,
        lane: lane.name,
        repoRoot,
        workdir,
        branch: worktreeInfo?.branch ?? null,
        baseSha,
        files,
        startedAt: startedAtIso || out.started_at || now(),
        now: now(),
      });
    } catch {}
    let overlaps = [];
    try {
      overlaps = computeActiveOverlaps(c.dir, { key: activeKey, repoRoot, workdir, files });
    } catch {
      overlaps = [];
    }
    for (const ov of overlaps) {
      const k = `${ov.with_card}|${ov.with_lane || ''}|${ov.path}`;
      if (!loggedOverlapKeys.has(k)) {
        loggedOverlapKeys.add(k);
        log(lane.name, `WARN card ${card.id} file overlap ${short(ov.path, 120)} with ${ov.with_lane || '?'}/${ov.with_card}`);
      }
    }
    loggedOverlapKeys = new Set(overlapWarningKeys(overlaps));
    return overlaps;
  };
  const initialOverlaps = refreshOverlaps(now());
  if (initialOverlaps.length > 0) out.overlap_warnings = initialOverlaps;
  writeLaneOutbox(lane, out);
  const sessionBody = { title: card.title, location: { directory: worktreeInfo ? workdir : card.directory } };
  if (card.agent) sessionBody.agent = card.agent;
  if (card.model) sessionBody.model = card.model;
  const created = await api('POST', '/api/session', sessionBody);
  const sessionId = created?.data?.id ?? created?.id;
  if (!sessionId) throw new Error('session create returned no id');
  out.session_id = sessionId;
  if (claimRes?.ok && claimRes.token) {
    updateClaimSession(c.dir, { cardId: card.id, token: claimRes.token, sessionId, now: Date.now(), config: c.cardClaims });
  }
  out.state = 'sending-prompt';
  out.updated_at = now();
  writeLaneOutbox(lane, out);

  await api('POST', `/api/session/${sessionId}/prompt`, { text: card.prompt });
  const start = Date.now();
  const startedIso = new Date(start).toISOString();
  out.state = 'running';
  out.started_at = startedIso;
  out.heartbeat_at = startedIso;
  out.last_progress_at = startedIso;
  out.last_progress_kind = 'start';
  out.elapsed_ms = 0;
  out.progress_events = 0;
  out.updated_at = startedIso;
  writeLaneOutbox(lane, out);
  log(lane.name, `card ${card.id} running`);

  let idleChecks = 0;
  let usage = { cumulativeInput: 0, contextTokens: null };
  let lastProgressAt = start;
  let lastProgressKind = 'start';
  let signature = null;
  let progressEvents = 0;
  let lastInfo = null;
  const warnedCodes = new Set();

  const stopTimedOutSession = async (verdict) => {
    let interrupted = false;
    try {
      await api('POST', `/api/session/${sessionId}/interrupt`, {});
      interrupted = true;
    } catch (err) {
      out.interrupt_error = short(err, c.filters.maxErrorChars);
    }
    const nowMs = Date.now();
    const currentAttempt = attemptSnapshot({
      attempt,
      started_at: startedIso,
      ended_at: new Date(nowMs).toISOString(),
      elapsed_ms: verdict.elapsedMs,
      limit_ms: verdict.limitMs,
      total_limit_ms: timeoutMs,
      stall_timeout_ms: stallMs || null,
      reason: verdict.reason,
      last_progress_at: out.last_progress_at,
      last_progress_kind: out.last_progress_kind,
      state: 'timeout',
      error: `timeout:${verdict.reason}`,
    });
    const since = describeAttemptChange(previousAttempt, currentAttempt);
    out.state = 'timeout';
    out.timeout_reason = verdict.reason;
    out.error = `timeout:${verdict.reason}`;
    out.interrupted = interrupted;
    out.elapsed_ms = verdict.elapsedMs;
    out.limit_ms = verdict.limitMs;
    out.updated_at = new Date(nowMs).toISOString();
    out.timeout = {
      ...currentAttempt,
      timeout_minutes: timeoutMinutes,
      since_progress_ms: verdict.sinceProgressMs,
      previous_attempt: previousAttempt,
      since_previous: since,
    };
    log(lane.name, `card ${card.id} timeout (${verdict.reason}) elapsed=${verdict.elapsedMs}ms limit=${verdict.limitMs}ms attempt=${attempt}/${maxAttempts}`);
  };

  while (true) {
    const pre = evaluateTimeout({
      now: Date.now(),
      startedAtMs: start,
      lastProgressAtMs: lastProgressAt,
      lastProgressKind,
      timeoutMs,
      stallTimeoutMs: stallMs,
    });
    if (pre.timedOut) {
      await stopTimedOutSession(pre);
      break;
    }
    await sleep(c.cardPollMs);
    let active = {};
    let info = null;
    try { active = (await api('GET', '/api/session/active'))?.data ?? {}; } catch {}
    try { info = (await api('GET', `/api/session/${sessionId}`))?.data ?? null; } catch {}
    const nowMs = Date.now();
    const isActive = Object.prototype.hasOwnProperty.call(active, sessionId);
    if (claimRes?.ok && claimRes.token) {
      const renewed = renewCardClaim(c.dir, { cardId: card.id, token: claimRes.token, now: Date.now(), config: c.cardClaims });
      if (!renewed.ok && !renewed.disabled) {
        try { await api('POST', `/api/session/${sessionId}/interrupt`, {}); } catch {}
        out.state = 'failed';
        out.error = `claim_lost:${renewed.reason || 'unknown'}`;
        break;
      }
    }
    out.updated_at = new Date(nowMs).toISOString();
    out.heartbeat_at = out.updated_at;
    out.elapsed_ms = Math.max(0, nowMs - start);
    out.outcome = info?.outcome ?? null;
    out.tokens = filterTokens(info?.tokens);
    usage = readTokenUsage(info);
    out.context_tokens = usage.contextTokens;
    lastInfo = info;

    // Heartbeat progress detection: tokens/context, session event or file.
    const fileFp = watchdog.enabled ? workspaceFingerprint(workdir) : null;
    const nextSig = buildProgressSignature({ info, usage, fileFingerprint: fileFp });
    if (!signature) {
      signature = nextSig;
    } else {
      const prog = detectProgress(signature, nextSig);
      if (prog.changed) {
        lastProgressAt = nowMs;
        lastProgressKind = prog.kind;
        signature = nextSig;
        progressEvents += 1;
        out.progress_events = progressEvents;
      }
    }
    out.last_progress_at = new Date(lastProgressAt).toISOString();
    out.last_progress_kind = lastProgressKind;

    // Warn-only watchdog: stall, repeated identical failures, high turns.
    // Thresholds NEVER abort the session; they only record/log warnings.
    if (warnWatchdogCfg.enabled) {
      let liveMessages = null;
      try {
        liveMessages = await api('GET', `/api/session/${sessionId}/message?limit=30&order=desc`);
      } catch {}
      const warnRes = evaluateWarnWatchdog({
        lastEventAt: lastProgressAt,
        now: nowMs,
        info,
        messages: liveMessages,
        config: warnWatchdogCfg,
      });
      out.watchdog_warnings = warnRes.warnings;
      out.turns = warnRes.turns;
      for (const w of warnRes.warnings) {
        if (!warnedCodes.has(w.code)) {
          warnedCodes.add(w.code);
          log(lane.name, `WARN card ${card.id} watchdog ${w.code}: ${short(w.message, 160)}`);
        }
      }
    }
    if (repoRoot) out.overlap_warnings = refreshOverlaps(startedIso);
    writeLaneOutbox(lane, out);

    if (isActive && isStopped(lane)) {
      try { await api('POST', `/api/session/${sessionId}/interrupt`, {}); } catch {}
      out.state = 'stopped';
      out.stop_reason = isGlobalStop() ? 'global-stop' : 'lane-stop';
      break;
    }
    const limit = evaluateLimits({
      cumulativeInputTokens: usage.cumulativeInput,
      contextTokens: usage.contextTokens,
      cardTokenBudget: effectiveBudget,
      sessionContextCeiling: c.sessionContextCeiling,
    });
    if (isActive && limit.exceeded) {
      try { await api('POST', `/api/session/${sessionId}/interrupt`, {}); } catch {}
      out.state = limit.state;
      out.limit_reason = limit.exceeded === 'context' ? 'session-context-ceiling' : 'card-token-budget';
      out.limit_value = limit.limit;
      break;
    }
    // Explicit timeout: total time budget (even while heartbeating) or no
    // progress past the stall limit. Never a silent hang.
    const verdict = evaluateTimeout({
      now: Date.now(),
      startedAtMs: start,
      lastProgressAtMs: lastProgressAt,
      lastProgressKind,
      timeoutMs,
      stallTimeoutMs: stallMs,
    });
    if (verdict.timedOut) {
      await stopTimedOutSession(verdict);
      break;
    }
    if (!isActive && Date.now() - start > c.idleGraceMs) {
      idleChecks += 1;
      if (idleChecks >= 2) break;
    } else idleChecks = 0;
  }
  let messages = null;
  try { messages = await api('GET', `/api/session/${sessionId}/message?limit=50&order=desc`); } catch {}
  if (out.state === 'running') out.state = 'done';
  out.finished_at = now();
  out.updated_at = now();
  out.last_texts = extractTexts(messages, c.filters);
  out.git = gitState(workdir);

  // Verification receipts parsed from actual tool output/exit codes.
  const receipts = extractVerificationReceipts(messages, { filters: c.filters, at: out.finished_at });
  const verification = summarizeVerificationReceipts(receipts);
  const finalWarn = warnWatchdogCfg.enabled
    ? evaluateWarnWatchdog({
        lastEventAt: lastProgressAt,
        now: Date.now(),
        info: lastInfo,
        messages,
        config: warnWatchdogCfg,
      })
    : { warnings: [], turns: out.turns ?? 0 };
  out.watchdog_warnings = finalWarn.warnings;
  out.turns = finalWarn.turns;
  const finalOverlaps = refreshOverlaps(startedIso);
  out.overlap_warnings = finalOverlaps;
  const gitTruth = collectGitTruth(workdir, baseSha, { maxFiles: c.filters.maxChangedFiles });
  if (worktreeInfo && worktreeCfg.cleanupOnFinish) {
    let cleaned;
    try {
      cleaned = cleanupWorktree({
        repoRoot,
        worktreePath: worktreeInfo.path,
        branch: worktreeInfo.branch,
        deleteBranch: false,
        force: false,
      });
    } catch (err) {
      cleaned = { ok: false, removed: false, reason: 'cleanup_error', error: short(err, c.filters.maxErrorChars) };
    }
    worktreeInfo.cleanup = cleaned;
    out.worktree = { ...worktreeInfo };
    if (!cleaned.ok) {
      log(lane.name, `WARN card ${card.id} worktree cleanup refused: ${cleaned.reason || 'error'}`);
    }
  }
  const summary = buildCardSummary({
    cardId: card.id,
    state: out.state,
    git: gitTruth,
    verificationReceipts: receipts,
    overlapWarnings: finalOverlaps,
    watchdogWarnings: out.watchdog_warnings,
    worktree: worktreeInfo,
    filters: c.filters,
  });
  out.verification_receipts = receipts;
  out.verification = verification;
  out.summary = summary;
  if (worktreeInfo) out.worktree = { ...worktreeInfo, cleanup: worktreeInfo.cleanup };
  if (repoRoot) {
    try { removeActiveWork(c.dir, activeKey); } catch {}
  }
  writeLaneOutbox(lane, out);
  writeReport(lane, card.id, out);
  const tok = out.tokens || {};
  log(lane.name, `card ${card.id} ${out.state} outcome=${out.outcome ?? 'null'} tokens_in=${tok.input ?? 0}/${effectiveBudget} ctx=${usage.contextTokens ?? 'n/a'}/${c.sessionContextCeiling} verification=${verification.status} overlaps=${finalOverlaps.length} watchdog=${(out.watchdog_warnings || []).length}`);
  return out;
}

function markProcessed(state, id) {
  if (!state.processed.includes(id)) state.processed.push(id);
}

function clearRetry(state, id) {
  if (state.retries && Object.prototype.hasOwnProperty.call(state.retries, id)) {
    delete state.retries[id];
    return true;
  }
  return false;
}

// Applies automatic failure triage to a finished/failed card result. Outbox
// state becomes retrying / requeued-split / parked; the card report keeps its
// legacy terminal `state` (backward compatible) and adds `triage` +
// `triage_state`. Disabled triage leaves legacy behavior untouched.
function applyFailureTriage(card, lane, state, out) {
  const c = cfg();
  const triageConfig = normalizeFailureTriageConfig(c.failureTriage, {});
  const isFailure = out.state !== 'done' && out.state !== 'stopped';
  if (!triageConfig.enabled || !isFailure) {
    const hadRetry = clearRetry(state, card.id);
    if (!state.processed.includes(card.id)) {
      markProcessed(state, card.id);
      saveState(lane, state);
    } else if (hadRetry) {
      saveState(lane, state);
    }
    return out;
  }
  if (isStopped(lane)) {
    if (clearRetry(state, card.id)) saveState(lane, state);
    return out;
  }
  let decision = null;
  try {
    decision = triageFailure({
      card,
      result: out,
      lane: lane.name,
      bridgeDir: c.dir,
      config: { ...c, failureTriage: triageConfig },
      state,
      queueFile: join(c.dir, lane.queueFiles[0]),
      filters: c.filters,
      now: Date.now(),
      stopped: false,
    });
  } catch (err) {
    log(lane.name, `card ${card.id} triage error: ${short(err, c.filters.maxErrorChars)}`);
  }
  if (!decision || decision.action === 'noop') {
    markProcessed(state, card.id);
    saveState(lane, state);
    return out;
  }
  if (decision.action === 'retry') {
    state.processed = state.processed.filter((id) => id !== card.id);
    saveState(lane, state);
    const outboxOut = { ...out, state: 'retrying', triage: decision.triage, updated_at: now() };
    const reportOut = { ...out, triage: decision.triage, triage_state: 'retrying' };
    writeLaneOutbox(lane, outboxOut);
    writeReport(lane, card.id, reportOut);
    log(lane.name, `card ${card.id} retrying attempt=${decision.triage.attempt}/${decision.triage.max_attempts} not_before=${decision.triage.next_attempt_at}`);
    return outboxOut;
  }
  const newState = decision.action === 'split' ? 'requeued-split' : 'parked';
  clearRetry(state, card.id);
  markProcessed(state, card.id);
  saveState(lane, state);
  const outboxOut = { ...out, state: newState, triage: decision.triage, updated_at: now() };
  const reportOut = { ...out, triage: decision.triage, triage_state: newState };
  writeLaneOutbox(lane, outboxOut);
  writeReport(lane, card.id, reportOut);
  if (decision.action === 'split') {
    log(lane.name, `card ${card.id} requeued-split children=${(decision.triage.children || []).join(',')}`);
  } else {
    log(lane.name, `card ${card.id} parked (${decision.classification}${decision.triage?.reason ? `: ${decision.triage.reason}` : ''})`);
  }
  return outboxOut;
}

// Builds the progress event input for a finished card: card_done for terminal
// `done`, card_failed for failed/timeout/limit states (with triage
// classification + resolution when present). Emitted by the caller after the
// lane outbox summary is updated so readers never see a stale `running` state.
function cardOutcomeEvent(card, lane, out, final) {
  if (!out || typeof out !== 'object') return null;
  const project = out.project ?? (card?.directory ? projectFromDirectory(card.directory) : null);
  if (out.state === 'done') {
    return {
      type: 'card_done',
      lane: lane.name,
      cardId: card.id,
      state: 'done',
      resolution: 'done',
      project,
    };
  }
  if (out.state === 'stopped') return null;
  const state = typeof out.state === 'string' && out.state ? out.state : 'failed';
  const triagedState = final && typeof final.state === 'string' ? final.state : null;
  const resolution = triagedState && triagedState !== state ? triagedState : 'failed';
  const classification = final?.triage?.classification ?? null;
  let reason = out.error ?? out.limit_reason ?? out.reason ?? null;
  if (!reason && state === 'timeout') reason = 'timeout';
  return {
    type: 'card_failed',
    lane: lane.name,
    cardId: card.id,
    state,
    reason,
    classification,
    resolution,
    project,
  };
}

async function runOne(card, lane, state, scope = 'queue', claimRes = null) {
  const c = cfg();
  emitProgressEvent({
    type: 'card_started',
    lane: lane.name,
    cardId: card.id,
    state: 'running',
    scope,
    project: projectFromDirectory(card.directory),
  });
  markProcessed(state, card.id);
  saveState(lane, state);
  recordCardEvent(lane, card, 'started', { detail: scope });
  let out;
  try {
    out = await runCard(card, lane, claimRes, state);
  } catch (err) {
    try { removeActiveWork(c.dir, activeWorkKey(card.id, lane.name)); } catch {}
    out = {
      id: card.id,
      title: card.title != null ? short(card.title, c.filters.maxTitleChars) : null,
      lane: lane.name,
      directory: card.directory,
      project: projectFromDirectory(card.directory),
      state: 'failed',
      error: short(err, c.filters.maxErrorChars),
      updated_at: now(),
    };
    writeLaneOutbox(lane, out);
    writeReport(lane, card.id, out);
    log(lane.name, `card ${card.id} failed: ${short(err, c.filters.maxErrorChars)}`);
  }
  const final = applyFailureTriage(card, lane, state, out);
  const finalState = final?.state ?? out.state;
  const histType = finalState === 'done' ? 'done'
    : finalState === 'parked' ? 'parked'
    : finalState === 'retrying' ? 'retrying'
    : finalState === 'requeued-split' ? 'requeued'
    : finalState === 'stopped' ? 'stopped'
    : 'failed';
  const detail = finalState === 'failed'
    ? short(out.error ?? out.limit_reason ?? out.reason ?? finalState, c.filters.maxErrorChars)
    : final?.triage?.reason ?? out.limit_reason ?? null;
  recordCardEvent(lane, card, histType, {
    sessionId: out.session_id ?? null,
    to: finalState,
    detail,
  });
  return { result: final, outcome: cardOutcomeEvent(card, lane, out, final) };
}

// A pending card with a transient retry entry is not run before `not_before`.
function retryWaitEntry(card, state) {
  if (!card || typeof card.id !== 'string') return null;
  const entry = state?.retries && Object.prototype.hasOwnProperty.call(state.retries, card.id)
    ? state.retries[card.id]
    : null;
  if (!entry || !entry.not_before) return null;
  const due = Date.parse(entry.not_before);
  if (Number.isFinite(due) && Date.now() < due) return entry;
  return null;
}

function readQueueSummary(lane, queueId) {
  const existing = readJsonFile(join(cfg().dir, lane.queueOutbox));
  if (existing && existing.queue_id === queueId && existing.lane === lane.name) {
    if (!Array.isArray(existing.results)) existing.results = [];
    if (!Array.isArray(existing.waiting)) existing.waiting = [];
    return existing;
  }
  return { lane: lane.name, queue_id: queueId, state: 'running', results: [], waiting: [], updated_at: now() };
}
function pushResult(summary, result) {
  const idx = summary.results.findIndex((r) => r.id === result.id);
  const item = { id: result.id, state: result.state, outcome: result.outcome ?? null };
  if (result.reason) item.reason = result.reason;
  if (idx >= 0) summary.results[idx] = item; else summary.results.push(item);
  summary.updated_at = now();
}

async function tickLane(lane, state) {
  const c = cfg();
  const queue = readLaneQueue(lane);
  const cards = Array.isArray(queue?.cards) ? queue.cards : [];
  emitStopTransitions(lane);
  try {
    sweepExpiredClaims(cfg().dir, { now: Date.now(), config: cfg().cardClaims });
  } catch (err) {
    log(lane.name, `claim sweep error: ${short(err, cfg().filters.maxErrorChars)}`);
  }

  if (queue && (queue.queueId || cards.length > 0)) {
    const summary = readQueueSummary(lane, queue.queueId ?? null);
    summary.waiting = [];
    summary.alerts = [];
    summary.updated_at = now();
    writeLaneQueueOutbox(lane, summary);

    const nowMs = Date.now();
    const resultIds = new Set((Array.isArray(summary.results) ? summary.results : []).map((r) => r && r.id));
    const reportExists = (id) => reportPaths(lane, id).some((p) => existsSync(p));
    const pending = cards.filter((c) => !state.processed.includes(cardIdentity(c)));
    const alerts = [];
    const pushAlert = (entry) => {
      const alert = waitingAlertOf(lane, entry);
      if (alert) alerts.push(alert);
      return alert;
    };

    // Auto-recovery 1: a card left in state.processed by a crash between
    // markProcessed and report write has no report and no result, so it would
    // otherwise appear as waiting forever. After the waiting threshold it is
    // un-marked, alerted with the reason, and run in this tick.
    const orphans = cards.filter((c) => {
      if (!c || typeof c.id !== 'string' || !c.id) return false;
      const id = cardIdentity(c);
      return state.processed.includes(id) && !resultIds.has(id) && !reportExists(c.id);
    });
    for (const card of orphans) {
      const id = cardIdentity(card);
      const entry = annotateWaiting(lane, state, card, {
        id: card.id, state: 'waiting', reason: 'processed_without_result',
      }, nowMs);
      if (entry.alert) {
        state.processed = state.processed.filter((x) => x !== id);
        clearWaitingSince(state, id);
        saveState(lane, state);
        pushAlert(entry);
        log(lane.name, `card ${id} recovered (processed_without_result) after ${formatWait(entry.waited_ms)}`);
        if (!pending.some((c) => cardIdentity(c) === id)) pending.unshift(card);
      } else {
        summary.waiting.push(entry);
      }
    }

    // Operator controls from the deck: manual start runs first, priority
    // controls order the remaining pending cards; same-lane controls only.
    // Controls are re-read before every card so a manual start/priority set
    // while another card is running is honored for the next card.
    const controlCfg = normalizeCardControlsConfig(c.cardControls, {});
    let controlByCard = new Map();
    const refreshControls = () => {
      const controlState = readCardControls(c.dir, { now: Date.now(), config: controlCfg });
      controlByCard = new Map();
      for (const [cid, ctrl] of controlState.byCard) {
        if (ctrl.lane === lane.name) controlByCard.set(cid, ctrl);
      }
    };
    refreshControls();
    const queueOrder = new Map(pending.map((c, idx) => [cardIdentity(c), idx]));

    while (pending.length > 0) {
      refreshControls();
      pending.sort((a, b) => {
        const ca = controlByCard.get(a.id) ?? null;
        const cb = controlByCard.get(b.id) ?? null;
        const rankDiff = controlRank(cb) - controlRank(ca);
        if (rankDiff !== 0) return rankDiff;
        if (ca && cb && ca.requestedAt !== cb.requestedAt) return ca.requestedAt.localeCompare(cb.requestedAt);
        return (queueOrder.get(cardIdentity(a)) ?? 0) - (queueOrder.get(cardIdentity(b)) ?? 0);
      });
      const card = pending.shift();
      const id = cardIdentity(card);
      const control = controlByCard.get(card.id) ?? null;
      const manualStart = hasPendingStart(control);
      if (isStopped(lane)) {
        summary.state = 'stopped';
        summary.updated_at = now();
        summary.alerts = alerts;
        writeLaneQueueOutbox(lane, summary);
        writeWaiting(lane, summary.waiting, alerts);
        return;
      }
      let waitRetry = manualStart ? null : retryWaitEntry(card, state);
      if (manualStart) clearRetry(state, card.id);
      if (waitRetry) {
        const entry = annotateWaiting(lane, state, card, {
          id: card.id,
          state: 'waiting',
          reason: 'retry_not_before',
          not_before: waitRetry.not_before,
          attempt: waitRetry.attempt,
        }, nowMs);
        if (entry.alert) {
          // Auto-recovery 2: a retry wait over the threshold is released so
          // the card runs now instead of waiting without a run past 10m.
          clearRetry(state, card.id);
          clearWaitingSince(state, id);
          saveState(lane, state);
          pushAlert(entry);
          log(lane.name, `card ${id} recovered (retry_not_before) after ${formatWait(entry.waited_ms)}`);
          waitRetry = null;
        } else {
          summary.waiting.push(entry);
          continue;
        }
      }
      const v = validateCard(card);
      if (!v.ok) {
        if (clearWaitingSince(state, id)) saveState(lane, state);
        const out = rejectCard(card, lane, state, v.reason, v.error);
        pushResult(summary, out);
        writeLaneQueueOutbox(lane, summary);
        emitProgressEvent(rejectedOutcomeEvent(lane, out));
        continue;
      }
      const laneLock = acquireLaneLock(lane, card);
      if (!laneLock.ok) {
        const entry = annotateWaiting(lane, state, card, reportWaiting(lane, card, laneLock.holder, 'lane_locked'), nowMs);
        pushAlert(entry);
        summary.waiting.push(entry);
        continue;
      }
      const dirLock = cardUsesWorktree(card) ? null : acquireDirLock(lane, card);
      if (dirLock && !dirLock.ok) {
        releaseFileLock(laneLock);
        const entry = annotateWaiting(lane, state, card, reportWaiting(lane, card, dirLock.holder, 'directory_locked'), nowMs);
        pushAlert(entry);
        summary.waiting.push(entry);
        continue;
      }
      let claimRes;
      if (manualStart) {
        const adopted = adoptCardClaim(c.dir, {
          cardId: card.id,
          fromAgent: OPERATOR_AGENT,
          agent: card.agent || 'agent',
          lane: lane.name,
          pid: process.pid,
          sessionId: null,
          now: Date.now(),
          config: c.cardClaims,
        });
        if (adopted.ok) claimRes = adopted;
        else if (adopted.reason === 'not_holder' || adopted.reason === 'no_claim' || adopted.reason === 'lease_expired') {
          claimRes = tryAcquireClaim(lane, card);
        } else {
          claimRes = adopted;
        }
      } else {
        claimRes = tryAcquireClaim(lane, card);
      }
      if (!claimRes.ok) {
        releaseFileLock(dirLock);
        releaseFileLock(laneLock);
        const entry = annotateWaiting(lane, state, card, reportWaiting(lane, card, claimWaitingHolder(claimRes, card.id), claimWaitingReason(claimRes)), nowMs);
        pushAlert(entry);
        summary.waiting.push(entry);
        continue;
      }
      if (clearWaitingSince(state, id)) saveState(lane, state);
      if (control) {
        try {
          consumeCardControl(c.dir, {
            cardId: card.id,
            lane: lane.name,
            actor: lane.name,
            result: 'started',
            detail: manualStart ? 'manual_start_consumed' : 'priority_consumed',
            now: Date.now(),
            config: controlCfg,
          });
          controlByCard.delete(card.id);
          if (manualStart) log(lane.name, `card ${card.id} manual start honored`);
        } catch {}
      }
      let result;
      let outcome = null;
      try {
        const ran = await runOne(card, lane, state, 'queue', claimRes);
        result = ran.result;
        outcome = ran.outcome;
      } finally {
        releaseClaimFor(card, claimRes, 'finished');
        releaseFileLock(dirLock);
        releaseFileLock(laneLock);
      }
      pushResult(summary, result);
      writeLaneQueueOutbox(lane, summary);
      if (outcome) emitProgressEvent(outcome);
    }

    // Clear controls for cards already processed or removed from the queue
    // (stale operator requests). Waiting/blocked controls persist.
    refreshControls();
    for (const [cid] of [...controlByCard.entries()]) {
      const inQueue = cards.some((c) => c && c.id === cid);
      const stillPending = inQueue && !state.processed.includes(cid);
      if (stillPending) continue;
      try { clearCardControl(c.dir, { cardId: cid, lane: lane.name, now: Date.now(), config: controlCfg }); } catch {}
      controlByCard.delete(cid);
    }

    const remaining = cards.filter((c) => !state.processed.includes(cardIdentity(c)));
    if (isStopped(lane)) summary.state = 'stopped';
    else if (remaining.length === 0) summary.state = 'done';
    else summary.state = 'running';
    summary.alerts = alerts;
    summary.updated_at = now();
    writeLaneQueueOutbox(lane, summary);
    writeWaiting(lane, summary.waiting, alerts);
    if (isStopped(lane)) clearQueueEmpty(lane);
    else if (remaining.length === 0) emitQueueEmpty(lane);
    else clearQueueEmpty(lane);
    return;
  }

  // No pending queue cards: clear stale waiting report and fall back to inbox.
  if (queue) writeWaiting(lane, []);
  const card = readLaneInbox(lane);
  if (isStopped(lane)) return;
  if (!card) { emitQueueEmpty(lane); return; }
  if (state.processed.includes(cardIdentity(card))) { emitQueueEmpty(lane); return; }
  if (retryWaitEntry(card, state)) { clearQueueEmpty(lane); return; }
  clearQueueEmpty(lane);
  const v = validateCard(card);
  if (!v.ok) {
    const out = rejectCard(card, lane, state, v.reason, v.error);
    emitProgressEvent(rejectedOutcomeEvent(lane, out));
    return;
  }
  const laneLock = acquireLaneLock(lane, card);
  if (!laneLock.ok) { reportWaiting(lane, card, laneLock.holder, 'lane_locked'); return; }
  const dirLock = cardUsesWorktree(card) ? null : acquireDirLock(lane, card);
  if (dirLock && !dirLock.ok) {
    releaseFileLock(laneLock);
    const w = reportWaiting(lane, card, dirLock.holder, 'directory_locked');
    writeWaiting(lane, [w]);
    const out = {
      id: card.id, title: short(card.title, cfg().filters.maxTitleChars), lane: lane.name,
      directory: card.directory, project: projectFromDirectory(card.directory),
      state: 'waiting', reason: 'directory_locked',
      blocked_by: w.blocked_by, updated_at: now(),
    };
    writeLaneOutbox(lane, out);
    return;
  }
  const inboxClaim = tryAcquireClaim(lane, card);
  if (!inboxClaim.ok) {
    releaseFileLock(dirLock);
    releaseFileLock(laneLock);
    const w = reportWaiting(lane, card, claimWaitingHolder(inboxClaim, card.id), claimWaitingReason(inboxClaim));
    writeWaiting(lane, [w]);
    const out = {
      id: card.id, title: short(card.title, cfg().filters.maxTitleChars), lane: lane.name,
      directory: card.directory, project: projectFromDirectory(card.directory),
      state: 'waiting', reason: claimWaitingReason(inboxClaim),
      blocked_by: w.blocked_by, updated_at: now(),
    };
    writeLaneOutbox(lane, out);
    return;
  }
  try {
    const ran = await runOne(card, lane, state, 'inbox', inboxClaim);
    if (ran.outcome) emitProgressEvent(ran.outcome);
  } finally {
    releaseClaimFor(card, inboxClaim, 'finished');
    releaseFileLock(dirLock);
    releaseFileLock(laneLock);
  }
}

// Optional dispatcher hook (off by default). When config.dispatcher.enabled is
// true, dispatchPending runs at most once per poll cycle across all lanes
// before lane queues are read; when disabled it is never called.
let dispatchChain = Promise.resolve();
let lastDispatchAt = 0;
function runDispatcherForCycle(config) {
  const d = config?.dispatcher;
  if (!d || d.enabled !== true) return Promise.resolve(null);
  const windowMs = Math.max(10, Math.floor((config.pollMs || 5000) / 2));
  const run = async () => {
    const nowMs = Date.now();
    if (nowMs - lastDispatchAt < windowMs) return null;
    lastDispatchAt = nowMs;
    try {
      const summary = await dispatchPending({ config });
      const dispatched = summary?.counts?.dispatched ?? 0;
      const skipped = summary?.counts?.skipped ?? 0;
      if (dispatched > 0 || skipped > 0) log(null, `dispatcher dispatched=${dispatched} skipped=${skipped}`);
      return summary;
    } catch (err) {
      log(null, `dispatcher error: ${short(err, config.filters.maxErrorChars)}`);
      return null;
    }
  };
  const p = dispatchChain.then(run, run);
  dispatchChain = p.catch(() => {});
  return p;
}

async function laneLoop(lane, config) {
  const state = loadState(lane);
  log(lane.name, `lane started (queue=${lane.queueFiles.join('|')})`);
  while (true) {
    try {
      await runDispatcherForCycle(config);
      await tickLane(lane, state);
    } catch (err) {
      log(lane.name, `lane tick error: ${short(err, config.filters.maxErrorChars)}`);
    }
    await sleep(config.pollMs);
  }
}

export function startBridge(config = loadConfig()) {
  const normalized = {
    ...config,
    lanes: normalizeLanes(config?.lanes),
    dispatcher: normalizeDispatcherConfig(config?.dispatcher, {}),
    failureTriage: normalizeFailureTriageConfig(config?.failureTriage, {}),
    progressEvents: normalizeProgressEventsConfig(config?.progressEvents, {}),
    cardClaims: normalizeCardClaimsConfig(config?.cardClaims, {}),
    timeoutWatchdog: normalizeTimeoutWatchdogConfig(config?.timeoutWatchdog, {}),
  };
  ACTIVE = normalized;
  AUTH = null;
  if (!existsSync(normalized.passwordFile)) {
    throw new Error('password file not found (set AGENT_DECK_BRIDGE_PASSWORD_FILE)');
  }
  mkdirSync(normalized.dir, { recursive: true });
  stopBridgeHeartbeat();
  BRIDGE_HEARTBEAT = startProgressHeartbeat({
    dir: normalized.dir,
    config: normalized.progressEvents,
    lanes: normalized.lanes.map((l) => l.name),
    pid: process.pid,
  });
  console.log(`Agent Deck queue runner (lanes: ${normalized.lanes.map((l) => l.name).join(', ')}) ready (Ctrl+C to stop)...`);
  return Promise.all(normalized.lanes.map((lane) => laneLoop(lane, normalized)));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const config = loadConfig();
  let shuttingDown = false;
  const shutdown = (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    recordBridgeDisconnect(`signal:${signal}`, { config });
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  startBridge(config).catch((err) => {
    console.error(`queue-runner failed: ${short(err, config.filters.maxErrorChars)}`);
    process.exitCode = 1;
  });
}
