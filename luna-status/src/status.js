// Luna status — read-only reader over the queue/bridge artifacts.
// Zero writes: only reads fixed safe basenames from the queue dir and reports/.
// All text is redacted; reports expose outcome, timestamps and test counts only.
import { readFileSync, readdirSync, lstatSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const LUNA_STATUS_VERSION = '1.0.0';
export const LANES = Object.freeze(['main', 'side']);

export const LANE_FILES = Object.freeze({
  main: {
    queue: ['queue-main.json', 'queue.json'],
    queueOutbox: ['queue-outbox-main.json', 'queue-outbox.json'],
    outbox: 'outbox-main.json',
    waiting: 'waiting-main.json',
    state: 'state-main.json',
    stop: 'STOP-main',
  },
  side: {
    queue: ['queue-side.json'],
    queueOutbox: ['queue-outbox-side.json'],
    outbox: 'outbox-side.json',
    waiting: 'waiting-side.json',
    state: 'state-side.json',
    stop: 'STOP-side',
  },
});

export const DEFAULT_THRESHOLDS = Object.freeze({
  heartbeatStallMs: 10 * 60 * 1000,
  idlePendingMs: 2 * 60 * 1000,
  reportStaleMs: 30 * 60 * 1000,
});

const MAX_JSON_BYTES = 2 * 1024 * 1024;
const REPORT_TEXT_MAX = 4000;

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

export function redact(text) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

function shortText(value, max) {
  const out = redact(String(value ?? '').replace(/\s+/g, ' ').trim());
  if (!out) return '';
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

function toMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const t = Date.parse(value);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

function toIso(ms) {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function readJsonSafe(file) {
  try {
    const st = lstatSync(file);
    if (!st.isFile() || st.isSymbolicLink()) return { data: null, mtimeMs: null, exists: false };
    if (st.size > MAX_JSON_BYTES) return { data: null, mtimeMs: st.mtimeMs, exists: true };
    const raw = readFileSync(file, 'utf8');
    return { data: JSON.parse(raw), mtimeMs: st.mtimeMs, exists: true };
  } catch {
    return { data: null, mtimeMs: null, exists: false };
  }
}

function firstExisting(queueDir, names) {
  for (const name of names) {
    const file = join(queueDir, name);
    if (existsSync(file)) return { name, ...readJsonSafe(file) };
  }
  return { name: null, data: null, mtimeMs: null, exists: false };
}

const REPORT_PASS_RE = /\bPASS\b|\bpassed\b|exit\s*0|עבר(?:ה|ו)? בהצלחה|הכל ירוק|ירוק(?:ה|ים)?|0\s*כשל|0\s*failed|0\s*errors|(?:בדיקות|טסטים|tests?)[^\n]{0,80}\d+\s*\/\s*\d+/i;
const REPORT_PROGRESS_RE = /מריץ (?:כעת|כרגע)|ממתין לתוצא(?:ה|ות)/;
const REPORT_RATIO_RE = /(\d[\d,]*)\s*\/\s*(\d[\d,]*)/;

export function extractVerification(raw, text) {
  const state = typeof raw?.state === 'string' ? raw.state.trim().toLowerCase() : '';
  const outcome = typeof raw?.outcome === 'string' ? raw.outcome.trim().toLowerCase() : '';
  const doneClaim = state === 'done' || outcome === 'succeeded' || outcome === 'completed';
  if (!doneClaim) return { status: 'unverified', testsPassed: null, testsTotal: null, evidence: null };
  const body = String(text ?? '');
  const lines = body.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let evidenceLine = null;
  for (const line of lines) {
    if (REPORT_PASS_RE.test(line)) { evidenceLine = line; break; }
  }
  const progressing = REPORT_PROGRESS_RE.test(body);
  let testsPassed = null;
  let testsTotal = null;
  if (evidenceLine) {
    const ratio = evidenceLine.match(REPORT_RATIO_RE);
    if (ratio) {
      testsPassed = Number(ratio[1].replace(/,/g, ''));
      testsTotal = Number(ratio[2].replace(/,/g, ''));
    } else {
      const count = evidenceLine.match(/(\d[\d,]*)\s*(?:PASS|passed|עברו)\b/i);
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
    testsPassed,
    testsTotal,
    evidence: evidenceLine ? shortText(evidenceLine, 240) : null,
  };
}

export function parseReport(raw, fileName) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : fileName.replace(/\.json$/, '');
  const laneRaw = typeof raw.lane === 'string' ? raw.lane.trim().toLowerCase() : '';
  const prefix = fileName.startsWith('main-') ? 'main' : fileName.startsWith('side-') ? 'side' : null;
  const lane = LANES.includes(laneRaw) ? laneRaw : prefix;
  const text = Array.isArray(raw.last_texts)
    ? raw.last_texts.filter((p) => typeof p === 'string').join('\n\n')
    : typeof raw.summary === 'string' ? raw.summary : '';
  const verification = extractVerification(raw, text);
  const startedMs = toMs(raw.started_at ?? raw.startedAt);
  const finishedMs = toMs(raw.finished_at ?? raw.finishedAt ?? raw.updated_at ?? raw.updatedAt);
  const state = typeof raw.state === 'string' ? raw.state.trim().toLowerCase() : null;
  const outcome = typeof raw.outcome === 'string' ? raw.outcome.trim().toLowerCase() : null;
  const tokens = raw.tokens && typeof raw.tokens === 'object' ? raw.tokens : {};
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const cache = tokens.cache && typeof tokens.cache === 'object' ? tokens.cache : {};
  return {
    id,
    title: shortText(raw.title ?? id, 160),
    lane,
    state,
    outcome,
    finished: state === 'done' || outcome === 'succeeded' || outcome === 'completed',
    startedAt: toIso(startedMs),
    finishedAt: toIso(finishedMs),
    startedMs,
    finishedMs,
    tokensTotal: num(tokens.input) + num(tokens.output) + num(tokens.reasoning) + num(cache.read ?? tokens.cacheRead) + num(cache.write ?? tokens.cacheWrite),
    testsPassed: verification.testsPassed,
    testsTotal: verification.testsTotal,
    verification: { status: verification.status, evidence: verification.evidence },
    fileName,
  };
}

export function readReports(queueDir) {
  const dir = join(queueDir, 'reports');
  let names = [];
  try {
    names = readdirSync(dir).filter((n) => n.endsWith('.json') && !n.startsWith('.'));
  } catch {
    return [];
  }
  const out = [];
  for (const fileName of names.slice(0, 2000)) {
    const { data, mtimeMs } = readJsonSafe(join(dir, fileName));
    if (!data) continue;
    const report = parseReport(data, fileName);
    if (!report) continue;
    if (report.finishedMs === null) report.finishedMs = mtimeMs;
    out.push(report);
  }
  out.sort((a, b) => (b.finishedMs ?? 0) - (a.finishedMs ?? 0));
  // The same card can have prefixed duplicate report files; keep the newest per id.
  const seen = new Set();
  const unique = [];
  for (const report of out) {
    const key = `${report.lane ?? 'none'}:${report.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(report);
  }
  return unique;
}

function publicReport(r, nowMs) {
  if (!r) return null;
  return {
    id: r.id,
    title: r.title,
    lane: r.lane,
    state: r.state,
    outcome: r.outcome,
    result: r.finished ? 'done' : (r.state === 'failed' || r.state === 'error' || r.state === 'timeout' ? 'failed' : r.state ?? 'unknown'),
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    ageSec: r.finishedMs !== null ? Math.max(0, Math.round((nowMs - r.finishedMs) / 1000)) : null,
    tests: { passed: r.testsPassed, total: r.testsTotal },
    verification: r.verification,
    tokensTotal: r.tokensTotal,
  };
}

function laneState({ stopped, running, lastResultFailed, pending, needsMe }) {
  if (running) return 'running';
  if (stopped) return 'stopped';
  if (lastResultFailed) return 'failed';
  if (pending > 0) return 'waiting';
  if (needsMe > 0) return 'needs-me';
  return 'done';
}

export function collectStatus({ queueDir, now = Date.now(), thresholds = {} } = {}) {
  const cfg = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const reports = readReports(queueDir);
  const needsMeData = readJsonSafe(join(queueDir, 'needs-me.json')).data;
  const needsMeItems = Array.isArray(needsMeData?.items) ? needsMeData.items : [];
  const globalStop = existsSync(join(queueDir, 'STOP'));

  const lanes = {};
  const allReasons = [];
  const heartbeat = { at: new Date(now).toISOString(), lanes: {} };
  let totalDone = 0;
  let totalPending = 0;
  let totalNeedsMe = 0;
  let totalFailed = 0;

  for (const laneName of LANES) {
    const def = LANE_FILES[laneName];
    const queue = firstExisting(queueDir, def.queue);
    const qo = firstExisting(queueDir, def.queueOutbox);
    const outbox = readJsonSafe(join(queueDir, def.outbox)).data;
    const waitingFile = readJsonSafe(join(queueDir, def.waiting)).data;
    const stateFile = readJsonSafe(join(queueDir, def.state));
    const laneStop = existsSync(join(queueDir, def.stop));
    const stopped = globalStop || laneStop;

    const cards = Array.isArray(queue.data?.cards) ? queue.data.cards : [];
    const total = cards.length;
    const results = Array.isArray(qo.data?.results) ? qo.data.results : [];
    const doneIds = new Set(
      results.filter((r) => r && r.state === 'done' && (r.outcome === undefined || r.outcome === null || r.outcome === 'succeeded' || r.outcome === 'completed')).map((r) => r.id),
    );
    const done = doneIds.size;

    const isRunning = outbox && outbox.state === 'running' && typeof outbox.id === 'string' && outbox.id.trim() !== '';
    const runningId = isRunning ? outbox.id.trim() : null;
    const runningActive = runningId && !doneIds.has(runningId);
    const pending = Math.max(0, total - done - (runningActive ? 1 : 0));

    const lastResult = results.length ? results[results.length - 1] : null;
    const lastResultFailed = Boolean(lastResult && (lastResult.state === 'failed' || lastResult.state === 'error' || lastResult.state === 'timeout' || (lastResult.state === 'done' && lastResult.outcome && lastResult.outcome !== 'succeeded' && lastResult.outcome !== 'completed')));
    const failed = results.filter((r) => r && (r.state === 'failed' || r.state === 'error' || r.state === 'timeout' || (r.state === 'done' && r.outcome && r.outcome !== 'succeeded' && r.outcome !== 'completed'))).length;
    const needsMe = needsMeItems.filter((it) => it && it.lane === laneName).length;
    const waiting = Array.isArray(waitingFile?.waiting) ? waitingFile.waiting.length : 0;

    const laneReports = reports.filter((r) => r.lane === laneName);
    const lastReport = laneReports[0] ?? null;

    const startedMs = isRunning ? toMs(outbox.started_at ?? outbox.startedAt) : null;
    const outboxUpdatedMs = toMs(outbox?.updated_at ?? outbox?.updatedAt);
    const waitingUpdatedMs = toMs(waitingFile?.updated_at ?? waitingFile?.updatedAt);
    const lastReportMs = lastReport?.finishedMs ?? null;

    const candidates = [];
    if (isRunning) {
      // A running card's heartbeat is its outbox updated_at (runner writes it).
      if (outboxUpdatedMs !== null) candidates.push({ ms: outboxUpdatedMs, source: `outbox-${laneName}` });
    } else {
      if (waitingUpdatedMs !== null) candidates.push({ ms: waitingUpdatedMs, source: `waiting-${laneName}` });
      if (outboxUpdatedMs !== null) candidates.push({ ms: outboxUpdatedMs, source: `outbox-${laneName}` });
      if (lastReportMs !== null) candidates.push({ ms: lastReportMs, source: 'report' });
    }
    candidates.sort((a, b) => b.ms - a.ms);
    const hb = candidates[0] ?? null;
    const hbMs = hb ? hb.ms : null;
    const hbAgeSec = hbMs !== null ? Math.max(0, Math.round((now - hbMs) / 1000)) : null;

    const reasons = [];
    if (isRunning && hbMs !== null && now - hbMs > cfg.heartbeatStallMs) {
      const age = Math.max(0, Math.round((now - hbMs) / 1000));
      reasons.push({
        code: 'no_heartbeat',
        reason: `no heartbeat for ${age}s (limit ${Math.round(cfg.heartbeatStallMs / 1000)}s)`,
        since: toIso(hbMs),
        ageSec: age,
      });
    }
    if (!isRunning && !stopped && pending > 0 && hbMs !== null && now - hbMs > cfg.idlePendingMs) {
      const age = Math.max(0, Math.round((now - hbMs) / 1000));
      reasons.push({
        code: 'idle_with_pending',
        reason: `lane free with ${pending} pending cards for ${age}s (limit ${Math.round(cfg.idlePendingMs / 1000)}s)`,
        since: toIso(hbMs),
        ageSec: age,
      });
    }
    if (isRunning || (!stopped && pending > 0)) {
      const baseMs = lastReportMs ?? (isRunning ? startedMs : hbMs);
      if (baseMs !== null && now - baseMs > cfg.reportStaleMs) {
        const age = Math.max(0, Math.round((now - baseMs) / 1000));
        reasons.push({
          code: 'report_stale',
          reason: lastReport
            ? `last report is ${age}s old (limit ${Math.round(cfg.reportStaleMs / 1000)}s)`
            : `no report for lane for ${age}s (limit ${Math.round(cfg.reportStaleMs / 1000)}s)`,
          since: toIso(baseMs),
          ageSec: age,
        });
      }
    }

    const state = laneState({ stopped, running: Boolean(isRunning), lastResultFailed, pending, needsMe });
    const runningCard = isRunning
      ? {
          id: runningId,
          title: shortText(outbox.title ?? runningId, 160),
          startedAt: toIso(startedMs),
          heartbeatAt: toIso(outboxUpdatedMs),
          elapsedSec: startedMs !== null ? Math.max(0, Math.round((now - startedMs) / 1000)) : null,
          heartbeatAgeSec: outboxUpdatedMs !== null ? Math.max(0, Math.round((now - outboxUpdatedMs) / 1000)) : null,
        }
      : null;

    for (const r of reasons) allReasons.push({ lane: laneName, ...r });

    lanes[laneName] = {
      lane: laneName,
      state,
      stopped,
      runningCard,
      startedAt: runningCard ? runningCard.startedAt : null,
      lastHeartbeatAt: toIso(hbMs),
      lastHeartbeatSource: hb?.source ?? null,
      heartbeatAgeSec: hbAgeSec,
      counts: {
        total,
        done,
        pending,
        running: isRunning ? 1 : 0,
        waiting,
        failed,
        needsMe,
        stopped: stopped ? 1 : 0,
      },
      lastReport: publicReport(lastReport, now),
      stuck: { stuck: reasons.length > 0, reasons },
      files: { queue: queue.name, queueOutbox: qo.name, state: stateFile.name ? def.state : null },
    };
    heartbeat.lanes[laneName] = {
      at: toIso(hbMs),
      ageSec: hbAgeSec,
      source: hb?.source ?? null,
    };
    totalDone += done;
    totalPending += pending;
    totalNeedsMe += needsMe;
    totalFailed += failed;
  }

  const events = reports.slice(0, 10).map((r) => ({
    lane: r.lane,
    type: r.finished ? 'card_done' : 'card_failed',
    cardId: r.id,
    at: r.finishedAt,
    outcome: r.outcome ?? r.state ?? null,
  }));

  return {
    ok: true,
    service: 'luna-status',
    version: LUNA_STATUS_VERSION,
    readOnly: true,
    generatedAt: new Date(now).toISOString(),
    heartbeat,
    overall: {
      stuck: allReasons.length > 0,
      stuckCount: allReasons.length,
      stuckReasons: allReasons,
      counts: { done: totalDone, pending: totalPending, failed: totalFailed, needsMe: totalNeedsMe },
      thresholds: cfg,
    },
    lanes,
    events,
  };
}

export function collectReports({ queueDir, limit = 10, now = Date.now() } = {}) {
  const reports = readReports(queueDir);
  const lanes = {};
  for (const laneName of LANES) {
    const r = reports.find((rep) => rep.lane === laneName) ?? null;
    lanes[laneName] = publicReport(r, now);
  }
  const safeLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 50) : 10;
  return {
    ok: true,
    service: 'luna-status',
    version: LUNA_STATUS_VERSION,
    readOnly: true,
    generatedAt: new Date(now).toISOString(),
    total: reports.length,
    lanes,
    reports: reports.slice(0, safeLimit).map((r) => publicReport(r, now)),
  };
}
