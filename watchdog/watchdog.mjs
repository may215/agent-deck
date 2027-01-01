// Agent Deck self-healing watchdog.
// Detects and automatically repairs: stuck cards, idle runner with pending
// work, runner/collector/app down, stale locks, empty queue and failures.
// Zero dependencies, Node 20+ ESM. Respects Shabbat / chag via services/guard.
// All automatic actions are written to a bounded redacted audit log and to
// an automatic-actions report (JSON + Hebrew Markdown).

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isAllowed as defaultIsAllowed } from '../services/guard.mjs';

export const WATCHDOG_VERSION = '1.0.0';

export const DEFAULT_LANES = Object.freeze([
  {
    name: 'main',
    queueFiles: ['queue-main.json', 'queue.json'],
    inboxFiles: ['inbox-main.json', 'inbox.json'],
    state: 'state-main.json',
    legacyState: 'bridge-state.json',
    outbox: 'outbox-main.json',
    outboxMirrors: ['outbox.json'],
    waiting: 'waiting-main.json',
    stop: 'STOP-main',
    lock: 'lane-main.lock',
  },
  {
    name: 'side',
    queueFiles: ['queue-side.json'],
    inboxFiles: ['inbox-side.json'],
    state: 'state-side.json',
    legacyState: null,
    outbox: 'outbox-side.json',
    outboxMirrors: [],
    waiting: 'waiting-side.json',
    stop: 'STOP-side',
    lock: 'lane-side.lock',
  },
]);

export const RUNNING_STATES = Object.freeze(['creating-session', 'sending-prompt', 'running']);
export const RETRYABLE_FAILURE_STATES = Object.freeze(['failed', 'timeout']);
export const ESCALATE_FAILURE_STATES = Object.freeze(['token-budget-exceeded', 'rejected']);

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  restGuard: true,
  queueDir: path.join(os.homedir(), '.config', 'luna-opencode'),
  stateDir: null,
  lanes: DEFAULT_LANES,
  collectorUrl: 'http://127.0.0.1:4311/health',
  appUrl: 'http://127.0.0.1:4321/health',
  collectorLabel: 'com.meir.agent-deck-collector',
  appLabel: 'com.meir.agent-deck-app',
  runnerMatch: 'luna-opencode-bridge.mjs',
  runnerScript: path.join(os.homedir(), 'Desktop', 'luna-opencode-bridge.mjs'),
  runnerLog: path.join(os.homedir(), 'Library', 'Logs', 'luna-opencode-bridge.log'),
  restartRunnerCmd: null,
  restartCollectorCmd: null,
  restartAppCmd: null,
  workSourceFile: null,
  stuckThresholdMs: 120000,
  idleWithPendingMs: 120000,
  runnerRestartCooldownMs: 180000,
  serviceRestartCooldownMs: 180000,
  maxRestartsPerHour: 3,
  failureLookbackMs: 6 * 60 * 60 * 1000,
  maxFailureRetries: 2,
  repeatedFailureThreshold: 2,
  refillBatch: 2,
  workRequestCooldownMs: 30 * 60 * 1000,
  clearStaleStopMs: 0,
  maxAuditEvents: 2000,
  maxAuditBytes: 1024 * 1024,
  maxReadBytes: 2 * 1024 * 1024,
  logMaxBytes: 512 * 1024,
  probeTimeoutMs: 1500,
  loopIntervalMs: 60000,
});

const STATE_VERSION = 1;
const MAX_REPORT_ACTIONS = 60;
const MAX_RECENT_ACTIONS = 25;
const MAX_NEEDS_HUMAN = 25;

// ---------------------------------------------------------------------------
// Redaction / safe IO helpers
// ---------------------------------------------------------------------------

export function redactSecrets(value, max = 600) {
  let s = String(value ?? '');
  s = s.replace(/\b(Basic|Bearer)\s+[A-Za-z0-9._~+/-]+=*/gi, '$1 [REDACTED]');
  s = s.replace(/(password|passwd|token|secret|authorization|api[_-]?key)(\s*[:=]\s*)[^\s"',;}]+/gi, '$1$2[REDACTED]');
  s = s.replace(/\b[a-f0-9]{32,}\b/gi, '[REDACTED]');
  s = s.replace(/\s+/g, ' ').trim();
  return s.slice(0, max);
}

function safeLstat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

export function safeReadText(file, maxBytes = 2 * 1024 * 1024) {
  const st = safeLstat(file);
  if (!st || !st.isFile() || st.isSymbolicLink() || st.size > maxBytes) return null;
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

export function safeReadJson(file, maxBytes = 2 * 1024 * 1024) {
  const text = safeReadText(file, maxBytes);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function writeJsonAtomic(file, obj, { dryRun = false } = {}) {
  if (dryRun) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return true;
}

function safeUnlink(file) {
  try {
    fs.unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

function parseTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const t = Date.parse(value);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

function fileMtimeMs(file) {
  const st = safeLstat(file);
  return st && st.isFile() ? st.mtimeMs : null;
}

function sha1Short(text) {
  return createHash('sha1').update(String(text ?? '')).digest('hex').slice(0, 12);
}

function cleanError(err) {
  return redactSecrets(err?.message || err, 300);
}

function boolEnv(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return null;
}

function numValue(value, fallback, { min = 0 } = {}) {
  const n = Number(value);
  return Number.isFinite(n) && n >= min ? n : fallback;
}

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

export function loadConfig(env = process.env, overrides = {}) {
  const home = env.HOME || os.homedir();
  const queueDir = env.AGENT_DECK_WATCHDOG_QUEUE_DIR || env.LUNA_OC_DIR || path.join(home, '.config', 'luna-opencode');
  const stateDir = env.AGENT_DECK_WATCHDOG_STATE_DIR || path.join(queueDir, 'watchdog');
  const cfg = {
    ...DEFAULT_CONFIG,
    queueDir,
    stateDir,
    lanes: DEFAULT_LANES,
    runnerScript: path.join(home, 'Desktop', 'luna-opencode-bridge.mjs'),
    runnerLog: path.join(home, 'Library', 'Logs', 'luna-opencode-bridge.log'),
    workSourceFile: path.join(stateDir, 'work-source.json'),
  };
  if (boolEnv(env.AGENT_DECK_WATCHDOG_DISABLED) === true) cfg.enabled = false;
  if (boolEnv(env.AGENT_DECK_WATCHDOG_NO_REST) === true) cfg.restGuard = false;
  if (env.AGENT_DECK_WATCHDOG_RUNNER_MATCH) cfg.runnerMatch = env.AGENT_DECK_WATCHDOG_RUNNER_MATCH;
  if (env.AGENT_DECK_WATCHDOG_RUNNER_SCRIPT) cfg.runnerScript = env.AGENT_DECK_WATCHDOG_RUNNER_SCRIPT;
  if (env.AGENT_DECK_WATCHDOG_RUNNER_LOG) cfg.runnerLog = env.AGENT_DECK_WATCHDOG_RUNNER_LOG;
  if (env.AGENT_DECK_WATCHDOG_COLLECTOR_URL) cfg.collectorUrl = env.AGENT_DECK_WATCHDOG_COLLECTOR_URL;
  if (env.AGENT_DECK_WATCHDOG_APP_URL) cfg.appUrl = env.AGENT_DECK_WATCHDOG_APP_URL;
  if (env.AGENT_DECK_WATCHDOG_COLLECTOR_LABEL) cfg.collectorLabel = env.AGENT_DECK_WATCHDOG_COLLECTOR_LABEL;
  if (env.AGENT_DECK_WATCHDOG_APP_LABEL) cfg.appLabel = env.AGENT_DECK_WATCHDOG_APP_LABEL;
  if (env.AGENT_DECK_WATCHDOG_RESTART_RUNNER_CMD) cfg.restartRunnerCmd = env.AGENT_DECK_WATCHDOG_RESTART_RUNNER_CMD;
  if (env.AGENT_DECK_WATCHDOG_RESTART_COLLECTOR_CMD) cfg.restartCollectorCmd = env.AGENT_DECK_WATCHDOG_RESTART_COLLECTOR_CMD;
  if (env.AGENT_DECK_WATCHDOG_RESTART_APP_CMD) cfg.restartAppCmd = env.AGENT_DECK_WATCHDOG_RESTART_APP_CMD;
  if (env.AGENT_DECK_WATCHDOG_WORK_SOURCE) cfg.workSourceFile = env.AGENT_DECK_WATCHDOG_WORK_SOURCE;
  for (const [envKey, cfgKey] of [
    ['AGENT_DECK_WATCHDOG_STUCK_MS', 'stuckThresholdMs'],
    ['AGENT_DECK_WATCHDOG_IDLE_MS', 'idleWithPendingMs'],
    ['AGENT_DECK_WATCHDOG_COOLDOWN_MS', 'runnerRestartCooldownMs'],
    ['AGENT_DECK_WATCHDOG_SERVICE_COOLDOWN_MS', 'serviceRestartCooldownMs'],
    ['AGENT_DECK_WATCHDOG_MAX_RESTARTS', 'maxRestartsPerHour'],
    ['AGENT_DECK_WATCHDOG_FAILURE_LOOKBACK_MS', 'failureLookbackMs'],
    ['AGENT_DECK_WATCHDOG_MAX_FAILURE_RETRIES', 'maxFailureRetries'],
    ['AGENT_DECK_WATCHDOG_FAILURE_REPEAT', 'repeatedFailureThreshold'],
    ['AGENT_DECK_WATCHDOG_REFILL_BATCH', 'refillBatch'],
    ['AGENT_DECK_WATCHDOG_WORK_REQUEST_COOLDOWN_MS', 'workRequestCooldownMs'],
    ['AGENT_DECK_WATCHDOG_CLEAR_STOP_MS', 'clearStaleStopMs'],
    ['AGENT_DECK_WATCHDOG_LOOP_MS', 'loopIntervalMs'],
  ]) {
    if (env[envKey] !== undefined) cfg[cfgKey] = numValue(env[envKey], cfg[cfgKey], { min: 0 });
  }
  const merged = { ...cfg, ...overrides };
  if (!Array.isArray(merged.lanes) || merged.lanes.length === 0) merged.lanes = DEFAULT_LANES;
  if (!merged.stateDir) merged.stateDir = path.join(merged.queueDir, 'watchdog');
  if (!merged.workSourceFile) merged.workSourceFile = path.join(merged.stateDir, 'work-source.json');
  if (overrides.queueDir && !overrides.stateDir && !env.AGENT_DECK_WATCHDOG_STATE_DIR && !overrides.workSourceFile) {
    merged.stateDir = path.join(overrides.queueDir, 'watchdog');
    if (!overrides.workSourceFile) merged.workSourceFile = path.join(merged.stateDir, 'work-source.json');
  }
  return merged;
}

// ---------------------------------------------------------------------------
// Default system wrappers (overridable in runWatchdogOnce for tests)
// ---------------------------------------------------------------------------

export function parsePsOutput(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(.+)$/);
    if (!m) continue;
    out.push({ pid: Number(m[1]), command: m[2].trim() });
  }
  return out;
}

export function defaultListProcesses() {
  try {
    const res = spawnSync('ps', ['-ax', '-o', 'pid=,command='], {
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) return [];
    return parsePsOutput(res.stdout);
  } catch {
    return [];
  }
}

export function findRunnerPids(processes, match, selfPid = process.pid) {
  if (!match) return [];
  return (processes || [])
    .filter((p) => p && p.pid !== selfPid && typeof p.command === 'string' && p.command.includes(match))
    .filter((p) => !/agent-deck-watchdog|watchdog\.mjs/.test(p.command))
    .map((p) => p.pid);
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

export async function defaultProbe(url, timeoutMs = 1500) {
  try {
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      await res.body?.cancel?.();
    } catch {
      // already consumed
    }
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

function runShellCommand(cmd, timeoutMs = 15000) {
  const res = spawnSync(process.env.SHELL || '/bin/zsh', ['-c', cmd], {
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
  });
  return res.status === 0
    ? { ok: true, detail: redactSecrets((res.stdout || '').trim() || 'ok', 200) }
    : { ok: false, detail: redactSecrets((res.stderr || res.stdout || `exit ${res.status}`).trim(), 300) };
}

export async function defaultRestartRunner({ cfg, pids }) {
  if (cfg.restartRunnerCmd) return runShellCommand(cfg.restartRunnerCmd);
  const killed = [];
  for (const pid of pids || []) {
    try {
      process.kill(pid, 'SIGTERM');
      killed.push(pid);
    } catch {
      // already gone
    }
  }
  const deadline = Date.now() + 2500;
  while (killed.some((pid) => isPidAlive(pid)) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100));
  }
  for (const pid of killed) {
    if (isPidAlive(pid)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {
        // gone
      }
    }
  }
  if (!cfg.runnerScript || !fs.existsSync(cfg.runnerScript)) {
    return { ok: false, detail: `runner script missing: ${redactSecrets(cfg.runnerScript, 160)}` };
  }
  try {
    fs.mkdirSync(path.dirname(cfg.runnerLog), { recursive: true });
    const fd = fs.openSync(cfg.runnerLog, 'a');
    try {
      const child = spawn(process.execPath, [cfg.runnerScript], {
        cwd: path.dirname(cfg.runnerScript),
        env: process.env,
        detached: true,
        stdio: ['ignore', fd, fd],
      });
      child.unref();
      return { ok: true, detail: `restarted runner pid=${child.pid}${killed.length ? ` (stopped ${killed.join(',')})` : ''}` };
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return { ok: false, detail: cleanError(err) };
  }
}

export async function defaultRestartService(service, cfg) {
  const cmd = service === 'collector' ? cfg.restartCollectorCmd : cfg.restartAppCmd;
  if (cmd) return runShellCommand(cmd);
  const label = service === 'collector' ? cfg.collectorLabel : cfg.appLabel;
  const uid = typeof process.getuid === 'function' ? process.getuid() : 501;
  const res = spawnSync('launchctl', ['kickstart', '-k', `gui/${uid}/${label}`], {
    encoding: 'utf8',
    timeout: 10000,
  });
  if (res.status === 0) return { ok: true, detail: `kickstarted ${label}` };
  return { ok: false, detail: redactSecrets((res.stderr || res.stdout || `exit ${res.status}`).trim(), 300) };
}

// ---------------------------------------------------------------------------
// Watchdog lock (single instance)
// ---------------------------------------------------------------------------

export function acquireWatchdogLock(stateDir, { pid = process.pid, nowMs = Date.now(), alive = isPidAlive } = {}) {
  fs.mkdirSync(stateDir, { recursive: true });
  const lockPath = path.join(stateDir, 'watchdog.lock');
  const create = () => {
    const fd = fs.openSync(lockPath, 'wx');
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid, startedAt: new Date(nowMs).toISOString() }));
    } finally {
      fs.closeSync(fd);
    }
  };
  try {
    create();
    return { acquired: true, lockPath, existingPid: null };
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  const cur = safeReadJson(lockPath, 4096);
  const existingPid = Number.isInteger(cur?.pid) ? cur.pid : null;
  if (existingPid && alive(existingPid)) {
    return { acquired: false, lockPath, existingPid };
  }
  safeUnlink(lockPath);
  try {
    create();
    return { acquired: true, lockPath, existingPid };
  } catch (err) {
    if (err.code === 'EEXIST') {
      const again = safeReadJson(lockPath, 4096);
      return { acquired: false, lockPath, existingPid: Number.isInteger(again?.pid) ? again.pid : null };
    }
    throw err;
  }
}

export function releaseWatchdogLock(lockPath, pid = process.pid) {
  const cur = safeReadJson(lockPath, 4096);
  if (cur && cur.pid === pid) safeUnlink(lockPath);
}

// ---------------------------------------------------------------------------
// State / audit / log
// ---------------------------------------------------------------------------

function emptyState() {
  return {
    version: STATE_VERSION,
    updatedAt: null,
    lastRunAt: null,
    restarts: {},
    firstSeen: {},
    failureRetries: {},
    handledFailures: {},
    lastWorkRequestAt: null,
    lastRun: null,
  };
}

export function normalizeState(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return base;
  const state = {
    ...base,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
    lastRunAt: typeof raw.lastRunAt === 'string' ? raw.lastRunAt : null,
    firstSeen: raw.firstSeen && typeof raw.firstSeen === 'object' && !Array.isArray(raw.firstSeen) ? { ...raw.firstSeen } : {},
    failureRetries: raw.failureRetries && typeof raw.failureRetries === 'object' && !Array.isArray(raw.failureRetries) ? { ...raw.failureRetries } : {},
    handledFailures: raw.handledFailures && typeof raw.handledFailures === 'object' && !Array.isArray(raw.handledFailures) ? { ...raw.handledFailures } : {},
    lastWorkRequestAt: typeof raw.lastWorkRequestAt === 'number' ? raw.lastWorkRequestAt : null,
    lastRun: raw.lastRun && typeof raw.lastRun === 'object' && !Array.isArray(raw.lastRun) ? raw.lastRun : null,
  };
  if (raw.restarts && typeof raw.restarts === 'object' && !Array.isArray(raw.restarts)) {
    for (const [key, arr] of Object.entries(raw.restarts)) {
      if (!Array.isArray(arr)) continue;
      state.restarts[key] = arr.filter((t) => typeof t === 'number' && Number.isFinite(t)).slice(-50);
    }
  }
  // bound maps
  const boundMap = (obj, max) => {
    const keys = Object.keys(obj);
    if (keys.length <= max) return obj;
    const keep = keys.slice(-max);
    const out = {};
    for (const k of keep) out[k] = obj[k];
    return out;
  };
  state.failureRetries = boundMap(state.failureRetries, 300);
  state.handledFailures = boundMap(state.handledFailures, 500);
  state.firstSeen = boundMap(state.firstSeen, 100);
  return state;
}

export function appendAudit(stateDir, entry, cfg, { dryRun = false } = {}) {
  if (dryRun) return;
  const auditFile = path.join(stateDir, 'watchdog-audit.jsonl');
  fs.mkdirSync(stateDir, { recursive: true });
  const st = safeLstat(auditFile);
  if (st && st.isFile() && st.size > cfg.maxAuditBytes) {
    try {
      fs.renameSync(auditFile, `${auditFile}.1`);
    } catch {
      // ignore rotation failure
    }
  }
  const clean = {
    at: new Date(entry.atMs || Date.now()).toISOString(),
    kind: String(entry.kind || 'unknown').slice(0, 60),
    action: String(entry.action || 'unknown').slice(0, 60),
    result: String(entry.result || 'ok').slice(0, 20),
    lane: entry.lane ? String(entry.lane).slice(0, 40) : null,
    target: entry.target ? redactSecrets(entry.target, 120) : null,
    detail: redactSecrets(entry.detail, 300),
  };
  fs.appendFileSync(auditFile, JSON.stringify(clean) + '\n');
  // Bound by line count.
  const text = safeReadText(auditFile, cfg.maxAuditBytes * 2);
  if (text) {
    const lines = text.split('\n').filter(Boolean);
    if (lines.length > cfg.maxAuditEvents) {
      const keep = lines.slice(-Math.floor(cfg.maxAuditEvents * 0.75));
      const tmp = `${auditFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, keep.join('\n') + '\n');
      fs.renameSync(tmp, auditFile);
    }
  }
}

export function readRecentAudit(stateDir, limit = 25) {
  const text = safeReadText(path.join(stateDir, 'watchdog-audit.jsonl'), 4 * 1024 * 1024);
  if (!text) return { total: 0, recent: [] };
  const lines = text.split('\n').filter(Boolean);
  const recent = [];
  for (const line of lines.slice(-limit)) {
    try {
      recent.push(JSON.parse(line));
    } catch {
      // skip malformed
    }
  }
  return { total: lines.length, recent };
}

function appendLog(stateDir, message, maxBytes) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    const file = path.join(stateDir, 'watchdog.log');
    const st = safeLstat(file);
    if (st && st.isFile() && st.size > maxBytes) {
      try {
        fs.renameSync(file, `${file}.1`);
      } catch {
        // ignore
      }
    }
    fs.appendFileSync(file, `${new Date().toISOString()} ${redactSecrets(message, 500)}\n`);
  } catch {
    // logging must never crash the watchdog
  }
}

// ---------------------------------------------------------------------------
// Artifact readers
// ---------------------------------------------------------------------------

function laneQueuePath(queueDir, lane) {
  for (const name of lane.queueFiles || []) {
    if (fs.existsSync(path.join(queueDir, name))) return path.join(queueDir, name);
  }
  const first = (lane.queueFiles || [])[0];
  return first ? path.join(queueDir, first) : null;
}

function readLaneInbox(queueDir, lane) {
  for (const name of lane.inboxFiles || []) {
    const card = safeReadJson(path.join(queueDir, name));
    if (card && typeof card === 'object' && !Array.isArray(card)) return card;
  }
  return null;
}

export function readLanes(queueDir, cfg) {
  const lanes = [];
  for (const lane of cfg.lanes) {
    const queuePath = laneQueuePath(queueDir, lane);
    const queue = queuePath ? safeReadJson(queuePath, cfg.maxReadBytes) : null;
    const cards = Array.isArray(queue?.cards) ? queue.cards.filter((c) => c && typeof c.id === 'string' && c.id) : [];
    const stateRaw = safeReadJson(path.join(queueDir, lane.state), cfg.maxReadBytes)
      || (lane.legacyState ? safeReadJson(path.join(queueDir, lane.legacyState), cfg.maxReadBytes) : null)
      || {};
    const processed = Array.isArray(stateRaw.processed) ? stateRaw.processed.filter((x) => typeof x === 'string') : [];
    const processedSet = new Set(processed);
    const outbox = safeReadJson(path.join(queueDir, lane.outbox), cfg.maxReadBytes)
      || (lane.outboxMirrors || []).map((f) => safeReadJson(path.join(queueDir, f), cfg.maxReadBytes)).find(Boolean)
      || null;
    const waiting = safeReadJson(path.join(queueDir, lane.waiting), 256 * 1024);
    const lockPath = path.join(queueDir, lane.lock);
    const lock = safeReadJson(lockPath, 64 * 1024);
    const inbox = readLaneInbox(queueDir, lane);
    const pendingQueue = cards.filter((c) => !processedSet.has(c.id));
    const inboxPending = inbox && typeof inbox.id === 'string' && !processedSet.has(inbox.id) ? inbox : null;
    const pendingCards = pendingQueue.length > 0 ? pendingQueue : (inboxPending ? [inboxPending] : []);
    const stopPath = path.join(queueDir, lane.stop);
    const stopMtime = fileMtimeMs(stopPath);
    lanes.push({
      name: lane.name,
      cfg: lane,
      queuePath,
      queue,
      cards,
      processed,
      processedSet,
      outbox,
      waiting: Array.isArray(waiting?.waiting) ? waiting.waiting : [],
      lockPath,
      lock,
      lockMtime: fileMtimeMs(lockPath),
      pendingCards,
      stopPath,
      stopMtime,
      running: Boolean(outbox && RUNNING_STATES.includes(outbox.state)),
    });
  }
  return lanes;
}

function outboxHeartbeatMs(lane) {
  const t = parseTime(lane.outbox?.updated_at);
  if (t !== null) return t;
  return fileMtimeMs(path.dirname(lane.lockPath) ? path.join(path.dirname(lane.lockPath), path.basename(lane.cfg.outbox)) : lane.lockPath) || lane.lockMtime;
}

function scanRecentReports(queueDir, cfg, nowMs) {
  const dir = path.join(queueDir, 'reports');
  let names;
  try {
    names = fs.readdirSync(dir).filter((n) => n.endsWith('.json'));
  } catch {
    return [];
  }
  const entries = [];
  for (const name of names) {
    const file = path.join(dir, name);
    const st = safeLstat(file);
    if (!st || !st.isFile() || st.isSymbolicLink() || st.size > cfg.maxReadBytes) continue;
    if (nowMs - st.mtimeMs > cfg.failureLookbackMs) continue;
    entries.push({ name, file, mtimeMs: st.mtimeMs });
  }
  entries.sort((a, b) => b.mtimeMs - a.mtimeMs);
  const reports = [];
  const seen = new Set();
  for (const ent of entries.slice(0, 200)) {
    const j = safeReadJson(ent.file, cfg.maxReadBytes);
    if (!j || typeof j !== 'object') continue;
    const id = typeof j.id === 'string' && j.id
      ? j.id
      : ent.name.replace(/\.json$/, '').replace(/^(main|side)-/, '');
    const lane = typeof j.lane === 'string' && j.lane ? j.lane : (ent.name.startsWith('side-') ? 'side' : 'main');
    const state = typeof j.state === 'string' ? j.state : 'unknown';
    const errorText = j.error || j.reason || (Array.isArray(j.last_texts) ? j.last_texts.join(' ') : '');
    const redactedError = redactSecrets(errorText, 300);
    const reportSig = `${state}|${j.finished_at || j.updated_at || ''}|${sha1Short(redactedError)}`;
    const dedupeKey = `${lane}:${id}:${reportSig}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    reports.push({
      lane,
      id,
      title: typeof j.title === 'string' ? j.title : id,
      state,
      error: redactedError,
      finishedAt: parseTime(j.finished_at || j.updated_at) || ent.mtimeMs,
      mtimeMs: ent.mtimeMs,
      reportSig,
    });
  }
  return reports;
}

function countNeedsMe(queueDir, cfg) {
  const raw = safeReadJson(path.join(queueDir, 'needs-me.json'), cfg.maxReadBytes);
  const items = Array.isArray(raw?.items) ? raw.items : [];
  return items
    .filter((it) => it && typeof it === 'object' && it.status === 'parked')
    .slice(0, MAX_NEEDS_HUMAN)
    .map((it) => ({
      id: redactSecrets(it.card_id || it.id || 'unknown', 100),
      lane: it.lane || null,
      classification: it.classification || null,
      reason: redactSecrets(it.reason || it.status || '', 160),
    }));
}

function lockOwnerIsRunner(lock, runnerPids, processes) {
  const pid = Number(lock?.pid);
  if (!Number.isInteger(pid) || pid <= 0) return { alive: false, pid: null };
  if (runnerPids.includes(pid)) return { alive: true, pid };
  if (!isPidAlive(pid)) return { alive: false, pid };
  const proc = (processes || []).find((p) => p.pid === pid);
  if (proc && String(proc.command).includes('.mjs') === false && !runnerPids.includes(pid)) {
    return { alive: false, pid };
  }
  return { alive: Boolean(proc) || isPidAlive(pid), pid };
}

// ---------------------------------------------------------------------------
// Queue refill / work request
// ---------------------------------------------------------------------------

function validWorkCard(card) {
  return Boolean(
    card
    && typeof card === 'object'
    && !Array.isArray(card)
    && typeof card.id === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,80}$/.test(card.id)
    && typeof card.title === 'string' && card.title.trim()
    && typeof card.prompt === 'string' && card.prompt.trim()
    && typeof card.directory === 'string' && card.directory.trim()
  );
}

function splitWorkSource(source, laneNames) {
  if (Array.isArray(source)) return { kind: 'lanes', lanes: { [laneNames[0] || 'main']: source } };
  if (!source || typeof source !== 'object') return null;
  if (Array.isArray(source.cards)) return { kind: 'cards', cards: source };
  if (source.lanes && typeof source.lanes === 'object' && !Array.isArray(source.lanes)) {
    return { kind: 'lanes', lanes: source.lanes };
  }
  const lanes = {};
  let found = false;
  for (const name of laneNames) {
    if (Array.isArray(source[name])) {
      lanes[name] = source[name];
      found = true;
    }
  }
  if (!found) return null;
  return { kind: 'rootLanes', root: source, lanes };
}

function refillQueues({ queueDir, cfg, lanes, state, nowMs, dryRun }) {
  const source = safeReadJson(cfg.workSourceFile, cfg.maxReadBytes);
  const picked = {};
  const acceptedIds = [];
  if (source !== null) {
    const shaped = splitWorkSource(source, cfg.lanes.map((l) => l.name));
    if (shaped) {
      for (const lane of lanes) {
        const list = shaped.kind === 'cards'
          ? (shaped.cards || []).filter((c) => c && (c.lane || 'main') === lane.name)
          : (shaped.lanes?.[lane.name] || []);
        if (!Array.isArray(list) || list.length === 0) continue;
        const chosen = [];
        for (const card of list) {
          if (chosen.length >= cfg.refillBatch) break;
          if (!validWorkCard(card)) continue;
          if (lane.cards.some((c) => c.id === card.id) || lane.processedSet.has(card.id)) continue;
          chosen.push(card);
        }
        if (chosen.length > 0) picked[lane.name] = chosen;
      }
    }
  }
  // Apply picks per lane (atomic queue write, source shrink).
  const sourceMutated = source !== null;
  for (const lane of lanes) {
    const chosen = picked[lane.name];
    if (!chosen || chosen.length === 0) continue;
    if (!lane.queuePath) continue;
    const queue = lane.queue && typeof lane.queue === 'object' ? { ...lane.queue } : {};
    if (!queue.queueId) queue.queueId = `watchdog-${new Date(nowMs).toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}`;
    const cards = Array.isArray(queue.cards) ? [...queue.cards] : [];
    for (const card of chosen) {
      const copy = { ...card };
      delete copy.lane;
      cards.push(copy);
      acceptedIds.push(`${lane.name}:${card.id}`);
    }
    queue.cards = cards;
    if (!dryRun) writeJsonAtomic(lane.queuePath, queue);
    // remove from source representation
    if (source !== null && typeof source === 'object') {
      if (Array.isArray(source)) {
        for (const card of chosen) {
          const i = source.findIndex((c) => c && c.id === card.id);
          if (i >= 0) source.splice(i, 1);
        }
      } else if (Array.isArray(source.cards)) {
        for (const card of chosen) {
          const i = source.cards.findIndex((c) => c && c.id === card.id && (c.lane || 'main') === lane.name);
          if (i >= 0) source.cards.splice(i, 1);
        }
      } else if (source.lanes && typeof source.lanes === 'object') {
        for (const card of chosen) {
          const arr = source.lanes[lane.name];
          if (!Array.isArray(arr)) continue;
          const i = arr.findIndex((c) => c && c.id === card.id);
          if (i >= 0) arr.splice(i, 1);
        }
      } else {
        const arr = source[lane.name];
        if (Array.isArray(arr)) {
          for (const card of chosen) {
            const i = arr.findIndex((c) => c && c.id === card.id);
            if (i >= 0) arr.splice(i, 1);
          }
        }
      }
    }
  }
  if (acceptedIds.length > 0 && sourceMutated && !dryRun) {
    writeJsonAtomic(cfg.workSourceFile, source);
  }
  return acceptedIds;
}

function writeWorkRequest({ cfg, lanes, state, nowMs, dryRun }) {
  const last = state.lastWorkRequestAt;
  if (last && nowMs - last < cfg.workRequestCooldownMs) {
    return { requested: false, reason: 'cooldown' };
  }
  const file = path.join(cfg.stateDir, 'work-request.json');
  const payload = {
    at: new Date(nowMs).toISOString(),
    reason: 'empty_queue',
    ready: true,
    lanes: lanes.map((l) => l.name),
    pending: 0,
    source: path.basename(cfg.workSourceFile || 'work-source.json'),
  };
  if (!dryRun) {
    writeJsonAtomic(file, payload);
    state.lastWorkRequestAt = nowMs;
  }
  return { requested: true, reason: 'requested' };
}

// ---------------------------------------------------------------------------
// Failure recovery helpers
// ---------------------------------------------------------------------------

function requeueCard(queueDir, lane, cardId, cfg, dryRun) {
  const file = path.join(queueDir, lane.cfg.state);
  const state = safeReadJson(file, cfg.maxReadBytes) || {};
  const processed = Array.isArray(state.processed) ? state.processed : [];
  const next = processed.filter((id) => id !== cardId);
  if (next.length === processed.length) return false;
  if (!dryRun) {
    state.processed = next;
    writeJsonAtomic(file, state);
  }
  return true;
}

function escalateNeedsMe(queueDir, report, cfg, nowMs, dryRun) {
  const file = path.join(queueDir, 'needs-me.json');
  const raw = safeReadJson(file, cfg.maxReadBytes);
  const data = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : { items: [] };
  const items = Array.isArray(data.items) ? data.items : [];
  const reason = report.state === 'token-budget-exceeded' ? 'watchdog_budget_exceeded' : 'watchdog_failure_retries_exhausted';
  const existing = items.find((it) => it && (it.card_id === report.id || it.id === report.id) && it.reason === reason);
  if (existing) return false;
  const classification = report.state === 'token-budget-exceeded' ? 'budget' : (report.state === 'timeout' ? 'transient' : 'error');
  items.push({
    id: report.id,
    card_id: report.id,
    lane: report.lane,
    title: redactSecrets(report.title, 160),
    classification,
    status: 'parked',
    reason,
    source_card_id: report.id,
    at: new Date(nowMs).toISOString(),
    evidence: {
      last_state: report.state,
      error: redactSecrets(report.error, 240),
      watchdog: true,
    },
  });
  data.items = items.slice(-500);
  if (!dryRun) writeJsonAtomic(file, data);
  return true;
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const KIND_LABELS_HE = Object.freeze({
  runner_down: 'runner למטה',
  runner_hung: 'runner תקוע',
  stuck_card: 'כרטיס תקוע',
  collector_down: 'collector למטה',
  app_down: 'אפליקציה למטה',
  stale_lock: 'נעילה ישנה',
  idle_with_pending: 'אין עבודה (ממתין)',
  empty_queue: 'תור ריק',
  failures: 'כשלים',
  stop_present: 'STOP פעיל',
});

function buildMarkdownReport(report) {
  const health = report.health || {};
  const lines = [];
  lines.push('# דוח פעולות אוטומטיות — Agent Deck Watchdog');
  lines.push('');
  lines.push(`- עודכן: ${report.generatedAt || '—'}`);
  lines.push(`- מצב שירותים: runner=${health.runner ? 'תקין' : 'למטה'} · collector=${health.collector ? 'תקין' : 'למטה'} · app=${health.app ? 'תקין' : 'למטה'}`);
  const q = report.queues || {};
  lines.push(`- תורים: ${Object.entries(q).map(([name, v]) => `${name}: ממתין ${v.pending ?? 0}, מצב ${v.outboxState || '—'}`).join(' · ') || '—'}`);
  const c = report.counts || {};
  lines.push(`- סיבוב אחרון: זוהו ${c.incidents || 0} תקלות, בוצעו ${c.actions || 0} פעולות (הצליחו ${c.ok || 0}, נכשלו ${c.failed || 0}, דולגו ${c.skipped || 0})`);
  lines.push('');
  lines.push('## פעולות אוטומטיות אחרונות');
  const recent = report.recentActions || [];
  if (recent.length === 0) lines.push('- אין עדיין פעולות אוטומטיות.');
  for (const a of recent.slice(-15)) {
    const label = KIND_LABELS_HE[a.kind] || a.kind;
    lines.push(`- ${a.at || '—'} · ${label} → ${a.action} (${a.result})${a.target ? ` · ${a.target}` : ''}${a.detail ? ` · ${a.detail}` : ''}`);
  }
  lines.push('');
  lines.push('## דורש אדם');
  const needs = report.needsHuman || [];
  if (needs.length === 0) lines.push('- אין.');
  for (const n of needs.slice(0, 15)) {
    lines.push(`- ${n.kind || 'parked'} · ${n.id || n.target || '—'}${n.reason ? ` · ${n.reason}` : ''}${n.lane ? ` (${n.lane})` : ''}`);
  }
  lines.push('');
  lines.push('## סיכום מצטבר');
  const by = report.byAction || {};
  const entries = Object.entries(by);
  if (entries.length === 0) lines.push('- אין.');
  else lines.push(entries.map(([k, v]) => `${k}=${v}`).join(' · '));
  return lines.join('\n') + '\n';
}

function writeReports(cfg, report, { dryRun }) {
  if (dryRun) return;
  const json = path.join(cfg.stateDir, 'watchdog-report.json');
  const md = path.join(cfg.stateDir, 'watchdog-report.md');
  writeJsonAtomic(json, report);
  const tmp = `${md}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, buildMarkdownReport(report));
  fs.renameSync(tmp, md);
}

// ---------------------------------------------------------------------------
// Main tick
// ---------------------------------------------------------------------------

export async function runWatchdogOnce(options = {}) {
  const env = options.env || process.env;
  const cfg = loadConfig(env, options.config || {});
  const now = options.now || (() => Date.now());
  const nowMs = now();
  const date = new Date(nowMs);
  const dryRun = Boolean(options.dryRun ?? cfg.dryRun ?? false);
  const allowed = options.allowed ? options.allowed(date) : (cfg.restGuard ? defaultIsAllowed(date) : true);
  if (!allowed) {
    return { version: WATCHDOG_VERSION, skipped: 'rest', incidents: [], actions: [], needsHuman: [] };
  }
  if (cfg.enabled === false) {
    return { version: WATCHDOG_VERSION, skipped: 'disabled', incidents: [], actions: [], needsHuman: [] };
  }

  const queueDir = cfg.queueDir;
  const stateDir = cfg.stateDir;
  const listProcesses = options.listProcesses || defaultListProcesses;
  const probe = options.probe || ((url) => defaultProbe(url, cfg.probeTimeoutMs));
  const restartRunnerFn = options.restartRunner || defaultRestartRunner;
  const restartServiceFn = options.restartService || defaultRestartService;

  const stateFile = path.join(stateDir, 'watchdog-state.json');
  const state = normalizeState(safeReadJson(stateFile, 1024 * 1024));
  const lanes = readLanes(queueDir, cfg);
  const processes = listProcesses() || [];
  const runnerPids = findRunnerPids(processes, cfg.runnerMatch, process.pid);
  const runnerAlive = runnerPids.length > 0;

  const incidents = [];
  const actions = [];
  const needsHuman = [];
  const maxHourMs = 60 * 60 * 1000;

  const audit = (entry) => appendAudit(stateDir, { ...entry, atMs: nowMs }, cfg, { dryRun });
  const addIncident = (kind, { lane = null, target = null, detail = '' } = {}) => {
    incidents.push({ kind, lane, target, detail: redactSecrets(detail, 300) });
  };
  const addAction = (kind, action, { lane = null, target = null, result = 'ok', detail = '', auditIt = true } = {}) => {
    const safeDetail = redactSecrets(detail, 300);
    const entry = {
      at: new Date(nowMs).toISOString(),
      atMs: nowMs,
      kind,
      action,
      lane,
      target: target ? redactSecrets(target, 120) : null,
      result,
      detail: safeDetail,
    };
    actions.push({
      at: entry.at,
      kind,
      action,
      lane,
      target: entry.target,
      result,
      detail: safeDetail,
    });
    if (auditIt && result !== 'planned') audit(entry);
    return entry;
  };
  const canRestart = (key, cooldownMs) => {
    const arr = (state.restarts[key] || []).filter((t) => typeof t === 'number' && nowMs - t < maxHourMs);
    state.restarts[key] = arr;
    const last = arr.length ? arr[arr.length - 1] : null;
    if (last && nowMs - last < cooldownMs) return { ok: false, reason: 'cooldown' };
    if (arr.length >= cfg.maxRestartsPerHour) return { ok: false, reason: 'max_restarts_per_hour' };
    return { ok: true };
  };
  const recordRestart = (key) => {
    if (dryRun) return;
    const arr = (state.restarts[key] || []).filter((t) => nowMs - t < maxHourMs);
    arr.push(nowMs);
    state.restarts[key] = arr.slice(-20);
  };

  const globalStopPath = path.join(queueDir, 'STOP');
  const globalStopMtime = fileMtimeMs(globalStopPath);
  const globalStop = globalStopMtime !== null;
  const anyRunning = lanes.some((l) => l.running);
  const anyPending = lanes.some((l) => l.pendingCards.length > 0);

  // ---- Health probes (collector + app) ------------------------------------
  const health = { runner: runnerAlive, collector: false, app: false };
  if (options.skipHealth) {
    health.collector = true;
    health.app = true;
  } else {
    const [collectorOk, appOk] = await Promise.all([probe(cfg.collectorUrl), probe(cfg.appUrl)]);
    health.collector = Boolean(collectorOk);
    health.app = Boolean(appOk);
  }
  for (const service of ['collector', 'app']) {
    if (health[service]) continue;
    addIncident(`${service}_down`, { target: service, detail: `${service} health probe failed` });
    needsHuman.push({ kind: `${service}_down`, id: service, reason: 'health probe failed' });
    const check = canRestart(service, cfg.serviceRestartCooldownMs);
    if (!check.ok) {
      addAction(`${service}_down`, `restart_${service}`, { target: service, result: 'skipped', detail: check.reason, auditIt: false });
      continue;
    }
    if (dryRun) {
      addAction(`${service}_down`, `restart_${service}`, { target: service, result: 'planned', detail: 'would restart service', auditIt: false });
      continue;
    }
    recordRestart(service);
    let res;
    try {
      res = await restartServiceFn(service, cfg);
    } catch (err) {
      res = { ok: false, detail: cleanError(err) };
    }
    addAction(`${service}_down`, `restart_${service}`, {
      target: service,
      result: res?.ok ? 'ok' : 'failed',
      detail: res?.detail || (res?.ok ? 'restarted' : 'restart failed'),
    });
  }

  // ---- STOP files ---------------------------------------------------------
  if (globalStop) {
    addIncident('stop_present', { target: 'STOP', detail: 'global STOP file present' });
    needsHuman.push({ kind: 'stop_present', id: 'STOP', reason: 'global STOP pauses both lanes' });
    if (cfg.clearStaleStopMs > 0 && nowMs - globalStopMtime >= cfg.clearStaleStopMs) {
      if (!dryRun) safeUnlink(globalStopPath);
      addAction('stop_present', 'clear_stale_stop', { target: 'STOP', result: dryRun ? 'planned' : 'ok', detail: 'stale global STOP cleared', auditIt: !dryRun });
    }
  }
  for (const lane of lanes) {
    if (lane.stopMtime === null) continue;
    addIncident('stop_present', { lane: lane.name, target: lane.cfg.stop, detail: 'lane STOP file present' });
    needsHuman.push({ kind: 'stop_present', id: lane.cfg.stop, lane: lane.name, reason: 'lane STOP pauses lane' });
    if (cfg.clearStaleStopMs > 0 && nowMs - lane.stopMtime >= cfg.clearStaleStopMs) {
      if (!dryRun) safeUnlink(lane.stopPath);
      addAction('stop_present', 'clear_stale_stop', { lane: lane.name, target: lane.cfg.stop, result: dryRun ? 'planned' : 'ok', detail: 'stale lane STOP cleared', auditIt: !dryRun });
    }
  }

  // ---- Stale locks --------------------------------------------------------
  const lockFiles = [];
  for (const lane of lanes) {
    if (lane.lockMtime !== null) lockFiles.push({ file: lane.lockPath, lock: lane.lock, lane: lane.name, kind: 'lane lock' });
  }
  const locksDir = path.join(queueDir, 'locks');
  try {
    for (const name of fs.readdirSync(locksDir)) {
      if (!name.startsWith('dir-') || !name.endsWith('.lock')) continue;
      const file = path.join(locksDir, name);
      const lock = safeReadJson(file, 64 * 1024);
      if (lock) lockFiles.push({ file, lock, lane: lock.lane || null, kind: 'directory lock' });
    }
  } catch {
    // no locks dir
  }
  for (const lf of lockFiles) {
    const owner = lockOwnerIsRunner(lf.lock, runnerPids, processes);
    const rawPid = Number(lf.lock?.pid);
    // A live runner-owned lane lock is expected while a card runs.
    if (owner.alive && (runnerPids.includes(rawPid) || lf.lock?.pid === undefined)) continue;
    if (owner.alive && !runnerPids.includes(rawPid)) {
      // Unknown live process owns the lock (e.g. pid reuse): only treat as stale
      // when the process table shows it is not the runner.
      const proc = processes.find((p) => p.pid === rawPid);
      if (!proc || String(proc.command).includes(cfg.runnerMatch)) continue;
    }
    if (owner.alive) {
      // alive but pid reused by unrelated process (or orphan runner without heartbeat)
      if (runnerAlive && lf.kind === 'lane lock') continue;
    }
    if (!dryRun) safeUnlink(lf.file);
    addIncident('stale_lock', { lane: lf.lane, target: lf.kind, detail: `stale ${lf.kind} pid=${lf.lock?.pid ?? 'unknown'}` });
    addAction('stale_lock', 'remove_stale_lock', {
      lane: lf.lane,
      target: lf.kind,
      result: dryRun ? 'planned' : 'ok',
      detail: `removed stale ${lf.kind} (pid=${lf.lock?.pid ?? 'unknown'})`,
      auditIt: !dryRun,
    });
    // Clean in-memory lane lock so idle detection can act in this same tick.
    if (lf.kind === 'lane lock') {
      const lane = lanes.find((l) => l.name === lf.lane);
      if (lane) {
        lane.lock = null;
        lane.lockMtime = null;
      }
    }
  }

  // ---- Runner down / stuck card / idle with pending ------------------------
  const staleRunning = [];
  for (const lane of lanes) {
    if (!lane.running) continue;
    const hb = outboxHeartbeatMs(lane);
    if (hb !== null && nowMs - hb > cfg.stuckThresholdMs) {
      staleRunning.push({ lane: lane.name, cardId: lane.outbox?.id || 'unknown', ageMs: nowMs - hb });
    }
  }
  let runnerActionTaken = false;
  if (!runnerAlive) {
    addIncident('runner_down', { target: cfg.runnerMatch, detail: 'no runner process matches' });
    needsHuman.push({ kind: 'runner_down', id: 'runner', reason: 'runner process not running' });
    if (globalStop) {
      addAction('runner_down', 'restart_runner', { target: 'runner', result: 'skipped', detail: 'global STOP present', auditIt: false });
      runnerActionTaken = true;
    } else {
      const check = canRestart('runner', cfg.runnerRestartCooldownMs);
      if (!check.ok) {
        addAction('runner_down', 'restart_runner', { target: 'runner', result: 'skipped', detail: check.reason, auditIt: false });
      } else if (dryRun) {
        addAction('runner_down', 'restart_runner', { target: 'runner', result: 'planned', detail: 'would restart runner', auditIt: false });
      } else {
        recordRestart('runner');
        let res;
        try {
          res = await restartRunnerFn({ cfg, pids: runnerPids });
        } catch (err) {
          res = { ok: false, detail: cleanError(err) };
        }
        addAction('runner_down', 'restart_runner', {
          target: 'runner',
          result: res?.ok ? 'ok' : 'failed',
          detail: res?.detail || (res?.ok ? 'restarted runner' : 'runner restart failed'),
        });
      }
      runnerActionTaken = true;
    }
  }
  if (!runnerActionTaken && staleRunning.length > 0) {
    for (const s of staleRunning) {
      addIncident('stuck_card', { lane: s.lane, target: s.cardId, detail: `no heartbeat for ${Math.round(s.ageMs / 1000)}s` });
      needsHuman.push({ kind: 'stuck_card', id: s.cardId, lane: s.lane, reason: `stale heartbeat ${Math.round(s.ageMs / 1000)}s` });
    }
    if (globalStop) {
      addAction('stuck_card', 'restart_runner', { target: staleRunning.map((s) => s.cardId).join(','), result: 'skipped', detail: 'global STOP present', auditIt: false });
    } else {
      const check = canRestart('runner', cfg.runnerRestartCooldownMs);
      if (!check.ok) {
        addAction('stuck_card', 'restart_runner', { target: staleRunning[0].cardId, result: 'skipped', detail: check.reason, auditIt: false });
      } else if (dryRun) {
        addAction('stuck_card', 'restart_runner', { target: staleRunning[0].cardId, result: 'planned', detail: 'would restart hung runner', auditIt: false });
      } else {
        recordRestart('runner');
        let res;
        try {
          res = await restartRunnerFn({ cfg, pids: runnerPids });
        } catch (err) {
          res = { ok: false, detail: cleanError(err) };
        }
        addAction('stuck_card', 'restart_runner', {
          lane: staleRunning[0].lane,
          target: staleRunning.map((s) => s.cardId).join(','),
          result: res?.ok ? 'ok' : 'failed',
          detail: res?.detail || (res?.ok ? 'restarted hung runner' : 'runner restart failed'),
        });
      }
      runnerActionTaken = true;
    }
  }

  // Idle with pending cards (runner alive, nothing running, pending unprocessed,
  // no live holder in waiting list) sustained past threshold.
  const idleKeys = new Set();
  if (runnerAlive && !anyRunning && !globalStop) {
    for (const lane of lanes) {
      if (lane.stopMtime !== null) continue;
      if (lane.pendingCards.length === 0) continue;
      if (lane.lockMtime !== null) continue;
      const hasLiveWait = lane.waiting.some((w) => w && w.blocked_by && Number.isInteger(w.blocked_by?.pid) && isPidAlive(w.blocked_by.pid));
      if (hasLiveWait) continue;
      // If all pending cards are in waiting with a directory/lane holder, the
      // runner is actively reporting them; don't restart it.
      const waitingIds = new Set(lane.waiting.map((w) => w && w.id).filter(Boolean));
      const allWaiting = lane.waiting.length > 0 && lane.pendingCards.every((c) => waitingIds.has(c.id));
      if (allWaiting) {
        const holderPid = Number(lane.waiting[0]?.blocked_by?.pid ?? 0);
        if (!holderPid || isPidAlive(holderPid) || runnerAlive) continue;
      }
      const key = `idle:${lane.name}`;
      idleKeys.add(key);
      if (typeof state.firstSeen[key] !== 'number') state.firstSeen[key] = nowMs;
      const since = state.firstSeen[key];
      if (nowMs - since < cfg.idleWithPendingMs) continue;
      addIncident('idle_with_pending', { lane: lane.name, target: `${lane.pendingCards.length} pending`, detail: `runner idle with pending for ${Math.round((nowMs - since) / 1000)}s` });
      needsHuman.push({ kind: 'idle_with_pending', id: `idle-${lane.name}`, lane: lane.name, reason: 'runner idle while work is pending' });
      if (runnerActionTaken) continue;
      const check = canRestart('runner', cfg.runnerRestartCooldownMs);
      if (!check.ok) {
        addAction('idle_with_pending', 'kick_idle_runner', { lane: lane.name, target: 'runner', result: 'skipped', detail: check.reason, auditIt: false });
      } else if (dryRun) {
        addAction('idle_with_pending', 'kick_idle_runner', { lane: lane.name, target: 'runner', result: 'planned', detail: 'would restart idle runner', auditIt: false });
      } else {
        recordRestart('runner');
        let res;
        try {
          res = await restartRunnerFn({ cfg, pids: runnerPids });
        } catch (err) {
          res = { ok: false, detail: cleanError(err) };
        }
        addAction('idle_with_pending', 'kick_idle_runner', {
          lane: lane.name,
          target: 'runner',
          result: res?.ok ? 'ok' : 'failed',
          detail: res?.detail || (res?.ok ? 'restarted idle runner' : 'runner restart failed'),
        });
      }
      runnerActionTaken = true;
    }
  }
  for (const key of Object.keys(state.firstSeen)) {
    if (key.startsWith('idle:') && !idleKeys.has(key)) delete state.firstSeen[key];
  }

  // ---- Empty queue --------------------------------------------------------
  const lanesStopped = globalStop || lanes.every((l) => l.stopMtime !== null);
  if (!anyPending && !anyRunning && lanes.length > 0 && !lanesStopped) {
    addIncident('empty_queue', { target: 'queues', detail: 'no pending or running cards' });
    const refilled = refillQueues({ queueDir, cfg, lanes, state, nowMs, dryRun });
    if (refilled.length > 0) {
      addAction('empty_queue', 'refill_queue', {
        target: refilled.slice(0, 6).join(','),
        result: dryRun ? 'planned' : 'ok',
        detail: `refilled ${refilled.length} card(s) from work source`,
        auditIt: !dryRun,
      });
    } else {
      const req = writeWorkRequest({ cfg, lanes, state, nowMs, dryRun });
      needsHuman.push({ kind: 'empty_queue', id: 'work-request', reason: 'queue empty and no work source available' });
      if (req.requested) {
        addAction('empty_queue', 'request_work', {
          target: 'work-source',
          result: dryRun ? 'planned' : 'ok',
          detail: 'queue empty — wrote work request for human/backlog',
          auditIt: !dryRun,
        });
      } else {
        addAction('empty_queue', 'request_work', { target: 'work-source', result: 'skipped', detail: req.reason, auditIt: false });
      }
    }
  }

  // ---- Failures -----------------------------------------------------------
  const reports = scanRecentReports(queueDir, cfg, nowMs);
  const laneByName = new Map(lanes.map((l) => [l.name, l]));
  for (const rep of reports) {
    if (!RETRYABLE_FAILURE_STATES.includes(rep.state) && !ESCALATE_FAILURE_STATES.includes(rep.state)) continue;
    const lane = laneByName.get(rep.lane);
    if (!lane) continue;
    // Only cards that still exist in a lane queue and are marked processed
    // (i.e. the runner already finished them with a failure).
    if (!lane.cards.some((c) => c.id === rep.id)) continue;
    if (!lane.processedSet.has(rep.id)) continue;
    const key = `${rep.lane}:${rep.id}`;
    if (state.handledFailures[key] === rep.reportSig) continue;
    const entry = state.failureRetries[key] && typeof state.failureRetries[key] === 'object'
      ? state.failureRetries[key]
      : { count: 0, signatures: {}, lastAt: null };
    const sig = sha1Short(`${rep.state}|${rep.error}`);
    const sameSigCount = (Number(entry.signatures?.[sig]) || 0) + 1;
    const shouldEscalate = !RETRYABLE_FAILURE_STATES.includes(rep.state)
      || entry.count >= cfg.maxFailureRetries
      || sameSigCount >= cfg.repeatedFailureThreshold;
    addIncident('failures', { lane: rep.lane, target: rep.id, detail: `${rep.state}: ${rep.error}` });
    if (shouldEscalate) {
      if (!dryRun) {
        escalateNeedsMe(queueDir, rep, cfg, nowMs, dryRun);
        state.handledFailures[key] = rep.reportSig;
        entry.lastAt = nowMs;
        entry.escalatedAt = nowMs;
        entry.lastState = rep.state;
        state.failureRetries[key] = entry;
      }
      needsHuman.push({ kind: 'failures', id: rep.id, lane: rep.lane, reason: `${rep.state} — escalated${rep.error ? ` (${rep.error.slice(0, 120)})` : ''}` });
      addAction('failures', 'escalate_failure', {
        lane: rep.lane,
        target: rep.id,
        result: dryRun ? 'planned' : 'ok',
        detail: `${rep.state} escalated after ${entry.count} retry(ies)${rep.error ? `: ${rep.error}` : ''}`,
        auditIt: !dryRun,
      });
    } else {
      const requeued = requeueCard(queueDir, lane, rep.id, cfg, dryRun);
      const nextCount = (Number(entry.count) || 0) + 1;
      if (!dryRun) {
        lane.processedSet.delete(rep.id);
        state.handledFailures[key] = rep.reportSig;
        entry.count = nextCount;
        entry.signatures = { ...(entry.signatures || {}), [sig]: sameSigCount };
        entry.lastAt = nowMs;
        entry.lastState = rep.state;
        state.failureRetries[key] = entry;
      }
      addAction('failures', 'requeue_failure', {
        lane: rep.lane,
        target: rep.id,
        result: dryRun ? 'planned' : (requeued ? 'ok' : 'failed'),
        detail: `${rep.state} retry ${nextCount}/${cfg.maxFailureRetries}${rep.error ? `: ${rep.error}` : ''}`,
        auditIt: !dryRun,
      });
    }
  }

  // Parked items in needs-me are reported, never auto-retried (human decision).
  for (const item of countNeedsMe(queueDir, cfg)) {
    if (!needsHuman.some((n) => n.id === item.id)) {
      needsHuman.push({ kind: 'needs_me', id: item.id, lane: item.lane, reason: item.reason || item.classification || 'parked' });
    }
  }

  // ---- Queue/health snapshot for report -----------------------------------
  const queueSummary = {};
  for (const lane of lanes) {
    queueSummary[lane.name] = {
      cards: lane.cards.length,
      processed: lane.processed.length,
      pending: lane.pendingCards.length,
      outboxId: lane.outbox?.id || null,
      outboxState: lane.outbox?.state || null,
      running: lane.running,
      stopped: lane.stopMtime !== null,
      waiting: lane.waiting.length,
    };
  }

  const counts = { incidents: incidents.length, actions: actions.length, ok: 0, failed: 0, skipped: 0, planned: 0 };
  for (const a of actions) {
    if (a.result === 'ok') counts.ok += 1;
    else if (a.result === 'failed') counts.failed += 1;
    else if (a.result === 'skipped') counts.skipped += 1;
    else if (a.result === 'planned') counts.planned += 1;
  }

  const prevReport = dryRun ? null : safeReadJson(path.join(stateDir, 'watchdog-report.json'), 2 * 1024 * 1024);
  const byAction = { ...(prevReport?.byAction || {}) };
  for (const a of actions) {
    if (a.result === 'ok' || a.result === 'failed' || a.result === 'planned') {
      const key = `${a.action}:${a.result}`;
      byAction[key] = (Number(byAction[key]) || 0) + 1;
    }
  }
  const prevRecent = Array.isArray(prevReport?.recentActions) ? prevReport.recentActions : [];
  const newRecent = actions
    .filter((a) => a.result === 'ok' || a.result === 'failed' || a.result === 'planned')
    .map((a) => ({ at: a.at, kind: a.kind, action: a.action, target: a.target, lane: a.lane, result: a.result, detail: a.detail }));
  const recentActions = [...prevRecent, ...newRecent].slice(-MAX_REPORT_ACTIONS);
  const auditInfo = dryRun ? { total: 0 } : readRecentAudit(stateDir, MAX_RECENT_ACTIONS);
  const report = {
    version: WATCHDOG_VERSION,
    generatedAt: new Date(nowMs).toISOString(),
    lastRunAt: new Date(nowMs).toISOString(),
    health,
    runnerPids,
    queues: queueSummary,
    counts,
    byAction,
    incidents: incidents.slice(0, MAX_REPORT_ACTIONS),
    actions: actions.slice(0, MAX_REPORT_ACTIONS),
    recentActions,
    needsHuman: needsHuman.slice(0, MAX_NEEDS_HUMAN),
    auditEventsTotal: auditInfo.total,
  };

  if (!dryRun) {
    state.updatedAt = new Date(nowMs).toISOString();
    state.lastRunAt = state.updatedAt;
    state.lastRun = { incidents: incidents.length, actions: actions.length, counts, health, queues: queueSummary };
    writeJsonAtomic(stateFile, state);
    writeReports(cfg, report, { dryRun });
  }

  return {
    version: WATCHDOG_VERSION,
    skipped: null,
    dryRun,
    health,
    queues: queueSummary,
    incidents,
    actions,
    needsHuman,
    counts,
    report,
  };
}

// ---------------------------------------------------------------------------
// CLI helpers
// ---------------------------------------------------------------------------

export function formatStatus(stateDir) {
  const state = normalizeState(safeReadJson(path.join(stateDir, 'watchdog-state.json'), 1024 * 1024));
  const report = safeReadJson(path.join(stateDir, 'watchdog-report.json'), 2 * 1024 * 1024);
  if (!report) return 'אין עדיין דוח watchdog (טרם רץ סיבוב).';
  const h = report.health || {};
  const c = report.counts || {};
  const lines = [
    `watchdog ${report.version || WATCHDOG_VERSION} · סיבוב ${report.lastRunAt || state.lastRunAt || '—'}`,
    `שירותים: runner=${h.runner ? 'ok' : 'down'} collector=${h.collector ? 'ok' : 'down'} app=${h.app ? 'ok' : 'down'}`,
    `תורים: ${Object.entries(report.queues || {}).map(([n, q]) => `${n} ממתין=${q.pending} מצב=${q.outboxState || '—'}`).join(' · ') || '—'}`,
    `סיבוב אחרון: ${c.incidents || 0} תקלות · ${c.actions || 0} פעולות (ok=${c.ok || 0} failed=${c.failed || 0} skipped=${c.skipped || 0})`,
    `פעולות מצטברות: ${Object.entries(report.byAction || {}).map(([k, v]) => `${k}=${v}`).join(' · ') || 'אין'}`,
    `דורש אדם: ${(report.needsHuman || []).length} · אירועי audit: ${report.auditEventsTotal ?? '—'}`,
  ];
  const last = (report.recentActions || []).slice(-3);
  for (const a of last) lines.push(`- ${a.at} ${a.action} ${a.result} ${a.target || ''} ${a.detail || ''}`.trim());
  return lines.join('\n');
}

export function formatReportSummary(stateDir) {
  const report = safeReadJson(path.join(stateDir, 'watchdog-report.json'), 2 * 1024 * 1024);
  if (!report) return 'אין עדיין דוח פעולות אוטומטיות.';
  const c = report.counts || {};
  const lines = [
    `דוח פעולות אוטומטיות — ${report.lastRunAt || report.generatedAt || '—'}`,
    `תקלות=${c.incidents || 0} פעולות=${c.actions || 0} ok=${c.ok || 0} failed=${c.failed || 0} skipped=${c.skipped || 0}`,
    `מצטבר: ${Object.entries(report.byAction || {}).map(([k, v]) => `${k}=${v}`).join(' · ') || 'אין'}`,
  ];
  const recent = (report.recentActions || []).slice(-8);
  for (const a of recent) lines.push(`- ${a.at} ${a.kind} → ${a.action} (${a.result}) ${a.target || ''} ${a.detail || ''}`.trim());
  const needs = (report.needsHuman || []).slice(0, 6);
  if (needs.length) {
    lines.push(`דורש אדם (${report.needsHuman.length}):`);
    for (const n of needs) lines.push(`- ${n.kind} ${n.id} ${n.reason ? '· ' + n.reason : ''}`.slice(0, 180));
  }
  return lines.slice(0, 20).join('\n');
}

function printHelp() {
  return [
    'Agent Deck self-healing watchdog',
    '',
    'Usage:',
    '  node watchdog/watchdog.mjs            one watchdog tick (silent when healthy)',
    '  node watchdog/watchdog.mjs --dry-run  read-only tick, one JSON line, no actions/writes',
    '  node watchdog/watchdog.mjs --status   last run summary',
    '  node watchdog/watchdog.mjs --report   automatic actions report summary',
    '  node watchdog/watchdog.mjs --loop [ms] continuous loop (default 60000 ms)',
    '  node watchdog/watchdog.mjs --version  print version',
    '  node watchdog/watchdog.mjs --help',
    '',
    'Env: AGENT_DECK_WATCHDOG_QUEUE_DIR, AGENT_DECK_WATCHDOG_STATE_DIR,',
    '     AGENT_DECK_WATCHDOG_RESTART_RUNNER_CMD, AGENT_DECK_WATCHDOG_RESTART_COLLECTOR_CMD,',
    '     AGENT_DECK_WATCHDOG_RESTART_APP_CMD, AGENT_DECK_WATCHDOG_WORK_SOURCE,',
    '     AGENT_DECK_WATCHDOG_DISABLED=1, AGENT_DECK_WATCHDOG_NO_REST=1',
  ].join('\n');
}

async function main(argv) {
  const args = argv.slice(2);
  if (args.includes('--version')) {
    console.log(WATCHDOG_VERSION);
    return 0;
  }
  if (args.includes('--help') || args.includes('-h')) {
    console.log(printHelp());
    return 0;
  }
  const env = process.env;
  const cfg = loadConfig(env, {});
  if (args.includes('--status')) {
    console.log(formatStatus(cfg.stateDir));
    return 0;
  }
  if (args.includes('--report')) {
    console.log(formatReportSummary(cfg.stateDir));
    return 0;
  }
  if (args.includes('--dry-run')) {
    const result = await runWatchdogOnce({ env, dryRun: true });
    console.log(JSON.stringify({
      version: result.version,
      skipped: result.skipped,
      health: result.health,
      queues: result.queues,
      counts: result.counts,
      incidents: result.incidents,
      actions: result.actions,
      needsHuman: result.needsHuman,
    }));
    return 0;
  }
  if (args.includes('--loop')) {
    const i = args.indexOf('--loop');
    const interval = numValue(args[i + 1], cfg.loopIntervalMs, { min: 1000 }) || 60000;
    let stopping = false;
    process.on('SIGTERM', () => { stopping = true; });
    process.on('SIGINT', () => { stopping = true; });
    while (!stopping) {
      try {
        const result = await tickWithLock(cfg);
        if (result && result.actions) {
          for (const a of result.actions) {
            if (a.result === 'ok' || a.result === 'failed') {
              console.log(`${a.at} ${a.kind} -> ${a.action} (${a.result}) ${a.target || ''}`.trim());
            }
          }
        }
      } catch (err) {
        appendLog(cfg.stateDir, `tick error: ${cleanError(err)}`, cfg.logMaxBytes);
      }
      await new Promise((r) => setTimeout(r, interval));
    }
    return 0;
  }
  const result = await tickWithLock(cfg);
  if (result?.skipped) return 0;
  for (const a of result.actions || []) {
    if (a.result === 'ok' || a.result === 'failed') {
      console.log(`${a.at} ${a.kind} -> ${a.action} (${a.result}) ${a.target || ''} ${a.detail || ''}`.trim());
    }
  }
  return 0;
}

async function tickWithLock(cfg) {
  const lock = acquireWatchdogLock(cfg.stateDir);
  if (!lock.acquired) return { skipped: `locked:${lock.existingPid ?? 'unknown'}`, actions: [] };
  try {
    return await runWatchdogOnce({ env: process.env });
  } catch (err) {
    appendLog(cfg.stateDir, `tick failed: ${cleanError(err)}`, cfg.logMaxBytes);
    throw err;
  } finally {
    releaseWatchdogLock(lock.lockPath);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv).then((code) => {
    process.exitCode = code;
  }).catch((err) => {
    try {
      const cfg = loadConfig(process.env, {});
      appendLog(cfg.stateDir, `fatal: ${cleanError(err)}`, cfg.logMaxBytes);
    } catch {
      // ignore
    }
    console.error(`watchdog fatal: ${cleanError(err)}`);
    process.exitCode = 1;
  });
}
