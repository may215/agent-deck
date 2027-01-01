// Software Factory — experiment lane allocation (first slice, offline).
//
// Meir's principle: every idea or experiment enters work in a lane
// immediately, even a tiny one. The allocator supports 100 lanes (not 1-2):
//   - two protected priority lanes: Meshiv and optiflow, with reserved slots
//     that experiment lanes can never consume;
//   - up to 98 experiment lanes, auto-created when a small experiment is
//     submitted without a lane (or registered explicitly up to the limit);
//   - queue per lane with protected-first, lane priority, job priority, FIFO;
//   - exclusive claim with a fencing lease token (stored only as SHA-256);
//   - hard timeout: a claimed experiment never runs past its deadline, even
//     with heartbeats; expiry requeues or parks after max attempts;
//   - verification gate: done only from a real verification receipt (reuses
//     core.verifyProof); self-report, wrong lease, bad evidence and runs
//     longer than the experiment timeout are rejected;
//   - measurement: per-lane and protected-lane counts, wait/cycle/execution
//     timing, throughput, token/time usage, timeout and rejection counters.
//
// Zero dependencies, no network, no secrets. State is optional and written
// atomically; raw lease tokens are never stored or logged.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import {
  FactoryError,
  assertNoSecrets,
  findSecret,
  isWorkerEligible,
  redact,
  validateMachine,
  verifyProof,
} from './core.mjs';

export const LANE_ALLOCATOR_VERSION = 1;
export const MAX_LANES = 100;
export const LANE_PRIORITY_MAX = 100;
export const DEFAULT_TIMEOUT_MS = 5 * 60_000;
export const MAX_TIMEOUT_MS = 24 * 60 * 60_000;
export const DEFAULT_MAX_CONCURRENT = 6;

// Protected priority lanes. They are seeded on startup, cannot be removed or
// downgraded, always outrank experiment lanes and hold reserved slots.
export const PROTECTED_LANE_DEFS = Object.freeze([
  Object.freeze({
    id: 'meshiv',
    title: 'Meshiv',
    protected: true,
    priority: 1000,
    reservedSlots: 1,
    maxConcurrent: 2,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    source: 'protected',
  }),
  Object.freeze({
    id: 'optiflow',
    title: 'OptiFlow',
    protected: true,
    priority: 1000,
    reservedSlots: 1,
    maxConcurrent: 2,
    defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
    source: 'protected',
  }),
]);

const PROTECTED_IDS = new Set(PROTECTED_LANE_DEFS.map((l) => l.id));
const RESERVED_TOTAL = PROTECTED_LANE_DEFS.reduce((sum, l) => sum + l.reservedSlots, 0);

const SAFE_LANE_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SAFE_JOB_RE = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const SAFE_PROJECT_RE = /^[a-z0-9][a-z0-9._-]{0,47}$/;
const MAX_AUDIT = 1000;

function hasOwn(obj, key) {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex');
}

function round3(value) {
  return Math.round(value * 1000) / 1000;
}

function shortText(value, max, field, code = 'invalid_lane') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new FactoryError(code, `${field} must be a non-empty string`);
  }
  return redact(value.trim()).slice(0, max);
}

function atomicWriteJson(file, value) {
  const dir = dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

function loadState(file) {
  if (!file || !existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (parsed.version !== LANE_ALLOCATOR_VERSION) return null;
    for (const key of ['lanes', 'jobs', 'leases', 'metrics']) {
      if (!parsed[key] || typeof parsed[key] !== 'object' || Array.isArray(parsed[key])) return null;
    }
    if (!Array.isArray(parsed.audit)) return null;
    if (findSecret(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function emptyMetrics() {
  return { proofRejected: 0, timeouts: 0, requeues: 0, claims: 0, completed: 0 };
}

export function validateLaneRequest(raw, { maxLanes = MAX_LANES } = {}) {
  assertNoSecrets(raw, 'lane');
  if (!raw || typeof raw !== 'object') throw new FactoryError('invalid_lane', 'lane must be an object');
  const id = String(raw.id ?? '');
  if (!SAFE_LANE_RE.test(id)) throw new FactoryError('invalid_lane', 'lane id must be a safe lowercase id');
  if (PROTECTED_IDS.has(id)) {
    const def = PROTECTED_LANE_DEFS.find((l) => l.id === id);
    return { ...def };
  }
  const priority = raw.priority == null ? 0 : raw.priority;
  if (!Number.isInteger(priority) || priority < 0 || priority > LANE_PRIORITY_MAX) {
    throw new FactoryError('invalid_lane', `lane priority must be an integer 0..${LANE_PRIORITY_MAX}`);
  }
  const maxConcurrent = raw.maxConcurrent == null ? 1 : raw.maxConcurrent;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1 || maxConcurrent > 10) {
    throw new FactoryError('invalid_lane', 'lane maxConcurrent must be an integer 1..10');
  }
  const defaultTimeoutMs = raw.defaultTimeoutMs == null ? DEFAULT_TIMEOUT_MS : raw.defaultTimeoutMs;
  if (!Number.isFinite(defaultTimeoutMs) || defaultTimeoutMs <= 0 || defaultTimeoutMs > MAX_TIMEOUT_MS) {
    throw new FactoryError('invalid_lane', 'defaultTimeoutMs must be > 0 and <= 24h');
  }
  return {
    id,
    title: raw.title == null ? id : shortText(raw.title, 120, 'title'),
    protected: false,
    priority,
    reservedSlots: 0,
    maxConcurrent,
    defaultTimeoutMs,
    source: 'experiment',
    maxLanes,
  };
}

/**
 * Create an offline experiment lane allocator.
 *
 * Options:
 *   now          deterministic clock (default Date.now)
 *   machines     machines for claim eligibility (same validation as core)
 *   stateFile    optional JSON state path (atomic writes; raw tokens never stored)
 *   maxLanes     total lanes including the 2 protected ones (default 100, 3..500)
 *   maxConcurrent total concurrent claims (default 6; must exceed reserved slots)
 *   throughputWindowMs measurement window (default 1 hour)
 */
export function createLaneAllocator(options = {}) {
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const stateFile = options.stateFile ?? null;
  const maxLanes = options.maxLanes ?? MAX_LANES;
  if (!Number.isInteger(maxLanes) || maxLanes < PROTECTED_LANE_DEFS.length + 1 || maxLanes > 500) {
    throw new FactoryError('invalid_config', 'maxLanes must be an integer 3..500');
  }
  const maxConcurrent = options.maxConcurrent ?? DEFAULT_MAX_CONCURRENT;
  if (!Number.isInteger(maxConcurrent) || maxConcurrent <= RESERVED_TOTAL || maxConcurrent > 200) {
    throw new FactoryError('invalid_config', `maxConcurrent must be an integer ${RESERVED_TOTAL + 1}..200`);
  }
  const experimentCap = maxConcurrent - RESERVED_TOTAL;
  const throughputWindowMs =
    Number.isFinite(options.throughputWindowMs) && options.throughputWindowMs > 0
      ? options.throughputWindowMs
      : 3_600_000;

  const machines = {};
  for (const raw of options.machines ?? []) {
    const machine = validateMachine(raw);
    if (hasOwn(machines, machine.id)) throw new FactoryError('duplicate_machine', `duplicate machine id: ${machine.id}`);
    machines[machine.id] = machine;
  }

  let state = loadState(stateFile);
  if (!state) {
    state = {
      version: LANE_ALLOCATOR_VERSION,
      fenceSeq: 0,
      lanes: {},
      jobs: {},
      leases: {},
      metrics: emptyMetrics(),
      audit: [],
    };
  }
  state.version = LANE_ALLOCATOR_VERSION;
  state.metrics = { ...emptyMetrics(), ...state.metrics };
  if (!Number.isInteger(state.fenceSeq) || state.fenceSeq < 0) state.fenceSeq = 0;

  // Protected lanes are always present and always carry the protected config.
  for (const def of PROTECTED_LANE_DEFS) {
    const existing = hasOwn(state.lanes, def.id) ? state.lanes[def.id] : null;
    state.lanes[def.id] = { ...def, createdAt: existing?.createdAt ?? clock() };
  }

  function audit(type, detail) {
    state.audit.push({ at: clock(), type, ...detail });
    if (state.audit.length > MAX_AUDIT) state.audit.splice(0, state.audit.length - MAX_AUDIT);
  }

  function persist() {
    if (stateFile) atomicWriteJson(stateFile, state);
  }

  function publicLane(id) {
    const lane = state.lanes[id];
    if (!lane) return null;
    return { ...lane };
  }

  function publicJob(id) {
    const job = state.jobs[id];
    if (!job) return null;
    return {
      ...job,
      usage: { ...job.usage },
      proof: job.proof
        ? { ...job.proof, evidence: job.proof.evidence.map((e) => ({ ...e })) }
        : null,
    };
  }

  function ensureLane(input) {
    const raw = typeof input === 'string' ? { id: input } : input;
    if (!raw || typeof raw !== 'object') throw new FactoryError('invalid_lane', 'lane must be an object');
    assertNoSecrets(raw, 'lane');
    const id = String(raw.id ?? '');
    if (!SAFE_LANE_RE.test(id)) throw new FactoryError('invalid_lane', 'lane id must be a safe lowercase id');
    if (hasOwn(state.lanes, id)) return publicLane(id) ?? publicLaneForProtected(id);
    if (PROTECTED_IDS.has(id)) return publicLaneForProtected(id);
    if (Object.keys(state.lanes).length >= maxLanes) {
      throw new FactoryError('lane_limit_reached', `lane limit reached (${maxLanes}); protected lanes stay reserved`);
    }
    const validated = validateLaneRequest(raw, { maxLanes });
    const lane = { ...validated, createdAt: clock(), protected: false, reservedSlots: 0 };
    delete lane.maxLanes;
    state.lanes[id] = lane;
    audit('lane_created', { lane: id, priority: lane.priority, maxConcurrent: lane.maxConcurrent });
    persist();
    return publicLane(id);
  }

  function publicLaneForProtected(id) {
    return publicLane(id);
  }

  /**
   * Submit an idea/experiment. It enters a lane immediately, even when tiny:
   * only id + project are required. Without an explicit lane, Meshiv and
   * optiflow projects route to their protected lanes and every other project
   * gets an auto-created `exp-<project>` experiment lane.
   */
  function submit(raw) {
    assertNoSecrets(raw, 'experiment');
    if (!raw || typeof raw !== 'object') throw new FactoryError('invalid_experiment', 'experiment must be an object');
    const id = String(raw.id ?? '');
    if (!SAFE_JOB_RE.test(id)) throw new FactoryError('invalid_experiment', 'experiment id must be a safe id');
    if (hasOwn(state.jobs, id)) throw new FactoryError('duplicate_experiment', `experiment already exists: ${id}`);
    const project = String(raw.project ?? '');
    if (!SAFE_PROJECT_RE.test(project)) {
      throw new FactoryError('invalid_experiment', 'project must be a safe lowercase id (max 47 chars)');
    }
    const titleSrc = raw.title ?? raw.idea ?? id;
    if (typeof titleSrc !== 'string' || titleSrc.trim().length === 0) {
      throw new FactoryError('invalid_experiment', 'title must be a non-empty string');
    }
    const title = redact(titleSrc.trim()).slice(0, 200);

    let laneId;
    if (raw.lane != null) {
      laneId = String(raw.lane);
      if (!SAFE_LANE_RE.test(laneId)) throw new FactoryError('invalid_experiment', 'lane must be a safe id');
      if (!hasOwn(state.lanes, laneId)) ensureLane(laneId);
    } else if (PROTECTED_IDS.has(project)) {
      laneId = project;
    } else {
      laneId = `exp-${project}`;
      if (!hasOwn(state.lanes, laneId)) ensureLane(laneId);
    }
    const lane = state.lanes[laneId];

    const timeoutMs = raw.timeoutMs == null ? lane.defaultTimeoutMs : raw.timeoutMs;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMEOUT_MS) {
      throw new FactoryError('invalid_experiment', 'timeoutMs must be > 0 and <= 24h');
    }
    const maxAttempts = raw.maxAttempts == null ? 2 : raw.maxAttempts;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) {
      throw new FactoryError('invalid_experiment', 'maxAttempts must be an integer 1..5');
    }
    const priority = raw.priority == null ? 0 : raw.priority;
    if (!Number.isInteger(priority) || priority < -100 || priority > 100) {
      throw new FactoryError('invalid_experiment', 'priority must be an integer -100..100');
    }

    const now = clock();
    state.jobs[id] = {
      id,
      project,
      lane: laneId,
      protected: lane.protected === true,
      title,
      priority,
      timeoutMs,
      maxAttempts,
      status: 'queued',
      attempts: 0,
      claimCount: 0,
      timeouts: 0,
      proofRejections: 0,
      createdAt: now,
      firstClaimedAt: null,
      lastClaimedAt: null,
      deadlineAt: null,
      completedAt: null,
      parkedAt: null,
      parkedReason: null,
      usage: { tokens: 0, ms: 0 },
      proof: null,
    };
    audit('experiment_submitted', { jobId: id, lane: laneId, project, protected: lane.protected === true });
    persist();
    return publicJob(id);
  }

  function machine(id) {
    if (!hasOwn(machines, id)) throw new FactoryError('unknown_machine', `unknown machine: ${id}`);
    return machines[id];
  }

  function eligible(predicate, now) {
    const sorted = Object.values(state.jobs)
      .filter((j) => j.status === 'queued' && j.createdAt <= now)
      .filter((j) => predicate(j, state.lanes[j.lane]))
      .sort((a, b) => {
        const laneA = state.lanes[a.lane];
        const laneB = state.lanes[b.lane];
        return (
          (laneB?.priority ?? 0) - (laneA?.priority ?? 0) ||
          (b.priority ?? 0) - (a.priority ?? 0) ||
          (a.createdAt ?? 0) - (b.createdAt ?? 0) ||
          a.id.localeCompare(b.id)
        );
      });
    return sorted;
  }

  /**
   * Atomically claim the next eligible experiment for an isolated worker.
   * Rules: worker isolation verified; total capacity; protected lanes first;
   * experiment lanes may only use maxConcurrent - reservedSlots slots (the
   * reserved slots always stay available for Meshiv and optiflow); one active
   * experiment per project; per-lane maxConcurrent.
   */
  function claim(machineId, at = clock()) {
    const worker = machine(machineId);
    if (!isWorkerEligible(worker)) return { ok: false, code: 'machine_not_eligible' };
    const leases = Object.values(state.leases);
    if (leases.length >= maxConcurrent) return { ok: false, code: 'capacity_full' };

    const activeProjects = new Set(leases.map((l) => state.jobs[l.jobId]?.project).filter(Boolean));
    const activeByLane = {};
    let activeExperiment = 0;
    for (const lease of leases) {
      const job = state.jobs[lease.jobId];
      if (!job) continue;
      activeByLane[job.lane] = (activeByLane[job.lane] ?? 0) + 1;
      if (state.lanes[job.lane]?.protected !== true) activeExperiment += 1;
    }
    const experimentRoom = activeExperiment < experimentCap;

    const candidates = eligible((job, lane) => {
      if (!lane) return false;
      if (activeProjects.has(job.project)) return false;
      if ((activeByLane[job.lane] ?? 0) >= lane.maxConcurrent) return false;
      if (lane.protected !== true && !experimentRoom) return false;
      return true;
    }, at);
    if (candidates.length === 0) return { ok: false, code: 'no_eligible_job' };

    const job = candidates[0];
    const lane = state.lanes[job.lane];
    state.fenceSeq += 1;
    const token = randomBytes(24).toString('hex');
    const lease = {
      jobId: job.id,
      lane: job.lane,
      holder: worker.id,
      tokenHash: sha256(token),
      fence: state.fenceSeq,
      claimedAt: at,
      deadlineAt: at + job.timeoutMs,
      timeoutMs: job.timeoutMs,
      lastHeartbeatAt: at,
      attempt: job.attempts + 1,
    };
    state.leases[job.id] = lease;
    job.status = 'running';
    job.attempts = lease.attempt;
    job.claimCount = (job.claimCount ?? 0) + 1;
    if (job.firstClaimedAt == null) job.firstClaimedAt = at;
    job.lastClaimedAt = at;
    job.deadlineAt = lease.deadlineAt;
    job.parkedReason = null;
    state.metrics.claims += 1;
    audit('experiment_claimed', {
      jobId: job.id,
      lane: job.lane,
      machineId: worker.id,
      protected: lane.protected === true,
      fence: lease.fence,
      attempt: lease.attempt,
    });
    persist();
    return {
      ok: true,
      job: publicJob(job.id),
      leaseToken: token,
      lease: {
        fence: lease.fence,
        holder: worker.id,
        lane: job.lane,
        protected: lane.protected === true,
        claimedAt: lease.claimedAt,
        deadlineAt: lease.deadlineAt,
        timeoutMs: lease.timeoutMs,
        remainingMs: lease.deadlineAt - at,
        attempt: lease.attempt,
      },
    };
  }

  function activeLease(jobId, machineId, leaseToken) {
    const lease = hasOwn(state.leases, jobId) ? state.leases[jobId] : null;
    if (!lease) return { ok: false, code: 'no_active_lease' };
    if (lease.holder !== machineId) return { ok: false, code: 'not_lease_holder' };
    if (typeof leaseToken !== 'string' || sha256(leaseToken) !== lease.tokenHash) {
      return { ok: false, code: 'bad_lease_token' };
    }
    return { ok: true, lease };
  }

  /**
   * Record worker liveness. Heartbeats never extend the deadline: an
   * experiment timeout is a hard total budget from claim time.
   */
  function heartbeat(machineId, jobId, leaseToken, at = clock()) {
    const check = activeLease(jobId, machineId, leaseToken);
    if (!check.ok) return check;
    if (at > check.lease.deadlineAt) {
      audit('heartbeat_expired', { jobId, lane: check.lease.lane, machineId });
      persist();
      return { ok: false, code: 'lease_expired' };
    }
    check.lease.lastHeartbeatAt = at;
    audit('heartbeat', { jobId, lane: check.lease.lane, machineId, fence: check.lease.fence });
    persist();
    return {
      ok: true,
      lease: {
        fence: check.lease.fence,
        holder: check.lease.holder,
        deadlineAt: check.lease.deadlineAt,
        remainingMs: check.lease.deadlineAt - at,
        attempt: check.lease.attempt,
      },
    };
  }

  /**
   * Expire experiments past their hard timeout. Requeue when attempts remain,
   * otherwise park with `timeout_max_attempts`. Returns timeout events.
   */
  function sweep(at = clock()) {
    const results = [];
    for (const [jobId, lease] of Object.entries(state.leases)) {
      if (at <= lease.deadlineAt) continue;
      const job = state.jobs[jobId];
      delete state.leases[jobId];
      if (!job) continue;
      job.deadlineAt = null;
      job.timeouts = (job.timeouts ?? 0) + 1;
      state.metrics.timeouts += 1;
      if (job.attempts < job.maxAttempts) {
        job.status = 'queued';
        job.parkedReason = null;
        state.metrics.requeues += 1;
        audit('timeout_requeued', {
          jobId,
          lane: job.lane,
          machineId: lease.holder,
          attempt: lease.attempt,
          overdueMs: at - lease.deadlineAt,
        });
        results.push({ jobId, lane: job.lane, action: 'requeued', attempt: lease.attempt, reason: 'timeout' });
      } else {
        job.status = 'parked';
        job.parkedReason = 'timeout_max_attempts';
        job.parkedAt = at;
        audit('timeout_parked', {
          jobId,
          lane: job.lane,
          machineId: lease.holder,
          attempt: lease.attempt,
          overdueMs: at - lease.deadlineAt,
        });
        results.push({
          jobId,
          lane: job.lane,
          action: 'parked',
          attempt: lease.attempt,
          reason: 'timeout_max_attempts',
        });
      }
    }
    if (results.length > 0) persist();
    return results;
  }

  /**
   * Report completion. Done is set only when the lease is active, within the
   * hard deadline, and the verification receipt passes core.verifyProof and
   * its verified run did not exceed the experiment timeout.
   */
  function complete(machineId, jobId, leaseToken, proof, usage = {}, at = clock()) {
    const check = activeLease(jobId, machineId, leaseToken);
    if (!check.ok) return check;
    const job = state.jobs[jobId];
    if (!job) return { ok: false, code: 'no_active_lease' };
    if (at > check.lease.deadlineAt) return { ok: false, code: 'lease_expired' };

    const reject = (proofCode, reason) => {
      job.proofRejections = (job.proofRejections ?? 0) + 1;
      state.metrics.proofRejected += 1;
      audit('proof_rejected', { jobId, lane: job.lane, machineId, code: proofCode });
      persist();
      return { ok: false, code: 'proof_rejected', proofCode, reason };
    };

    const proofCheck = verifyProof(proof, {
      jobId,
      machineId,
      leaseTokenHash: check.lease.tokenHash,
      now: at,
    });
    if (!proofCheck.ok) return reject(proofCheck.code, proofCheck.reason);
    if (proof.finishedAt - proof.startedAt > job.timeoutMs) {
      return reject('proof_timeout', 'verification run exceeded experiment timeout');
    }

    const tokens = Number.isFinite(usage.tokens) && usage.tokens >= 0 ? usage.tokens : 0;
    const ms =
      Number.isFinite(usage.ms) && usage.ms >= 0 ? usage.ms : Math.max(0, at - check.lease.claimedAt);

    delete state.leases[jobId];
    job.deadlineAt = null;
    job.usage = { tokens, ms };
    job.proof = {
      command: proof.command,
      exitCode: proof.exitCode,
      verified: true,
      evidence: proof.evidence.map((e) => ({ path: e.path, sha256: e.sha256 })),
      at,
    };
    job.completedAt = at;
    job.parkedReason = null;
    job.status = 'done';
    state.metrics.completed += 1;
    audit('experiment_done', {
      jobId,
      lane: job.lane,
      machineId,
      protected: job.protected === true,
      tokens,
      ms,
      attempt: check.lease.attempt,
    });
    persist();
    return { ok: true, status: 'done', job: publicJob(jobId) };
  }

  function getJob(id) {
    return hasOwn(state.jobs, id) ? publicJob(id) : null;
  }

  function getLane(id) {
    return hasOwn(state.lanes, id) ? publicLane(id) : null;
  }

  function listLanes() {
    return Object.values(state.lanes)
      .map((l) => ({ ...l }))
      .sort(
        (a, b) =>
          Number(b.protected) - Number(a.protected) ||
          b.priority - a.priority ||
          (a.createdAt ?? 0) - (b.createdAt ?? 0) ||
          a.id.localeCompare(b.id),
      );
  }

  function listJobs(filter = {}) {
    const limit = Number.isFinite(filter.limit) ? Math.max(1, Math.min(500, filter.limit)) : 200;
    return Object.values(state.jobs)
      .filter((j) => !filter.lane || j.lane === filter.lane)
      .filter((j) => !filter.status || j.status === filter.status)
      .filter((j) => !filter.project || j.project === filter.project)
      .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || a.id.localeCompare(b.id))
      .slice(-limit)
      .map((j) => publicJob(j.id));
  }

  function percentile(sorted, p) {
    if (sorted.length === 0) return null;
    const idx = Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1));
    return sorted[idx];
  }

  /**
   * Read-only measurement for Agent Deck: protected lanes vs experiments,
   * verification, timeouts, latency (queue wait, cycle, execution), throughput
   * in the measurement window, and token/time usage per lane.
   */
  function measure(at = clock()) {
    const allLanes = Object.values(state.lanes);
    const allJobs = Object.values(state.jobs);
    const leases = Object.values(state.leases);

    const byLane = {};
    for (const lane of allLanes) {
      byLane[lane.id] = {
        id: lane.id,
        title: lane.title,
        protected: lane.protected === true,
        priority: lane.priority,
        reservedSlots: lane.reservedSlots ?? 0,
        maxConcurrent: lane.maxConcurrent,
        submitted: 0,
        queued: 0,
        running: 0,
        done: 0,
        parked: 0,
        claims: 0,
        requeues: 0,
        timeouts: 0,
        proofRejected: 0,
        tokens: 0,
        ms: 0,
        avgWaitMs: null,
        avgCycleMs: null,
      };
    }

    const waitSamples = [];
    const cycleSamples = [];
    const execSamples = [];
    let tokens = 0;
    let ms = 0;
    let doneInWindow = 0;
    const windowStart = at - throughputWindowMs;
    const parkedByReason = {};
    let counts = { queued: 0, running: 0, done: 0, parked: 0 };

    for (const job of allJobs) {
      const lane = byLane[job.lane];
      if (!lane) continue;
      lane.submitted += 1;
      if (counts[job.status] != null) counts[job.status] += 1;
      if (job.status === 'done') lane.done += 1;
      else if (job.status === 'parked') lane.parked += 1;
      else if (job.status === 'running') lane.running += 1;
      else lane.queued += 1;
      lane.claims += job.claimCount ?? 0;
      lane.timeouts += job.timeouts ?? 0;
      lane.proofRejected += job.proofRejections ?? 0;
      const jobTokens = job.usage?.tokens ?? 0;
      const jobMs = job.usage?.ms ?? 0;
      lane.tokens += jobTokens;
      lane.ms += jobMs;
      tokens += jobTokens;
      ms += jobMs;

      if (job.firstClaimedAt != null) {
        const wait = Math.max(0, job.firstClaimedAt - job.createdAt);
        waitSamples.push(wait);
        lane._waitSum = (lane._waitSum ?? 0) + wait;
        lane._waitCount = (lane._waitCount ?? 0) + 1;
      }
      if (job.status === 'done' && job.completedAt != null) {
        const cycle = Math.max(0, job.completedAt - job.createdAt);
        cycleSamples.push(cycle);
        lane._cycleSum = (lane._cycleSum ?? 0) + cycle;
        lane._cycleCount = (lane._cycleCount ?? 0) + 1;
        if (job.lastClaimedAt != null) execSamples.push(Math.max(0, job.completedAt - job.lastClaimedAt));
        if (job.completedAt > windowStart && job.completedAt <= at) doneInWindow += 1;
      }
      if (job.status === 'parked') {
        const reason = job.parkedReason ?? 'unknown';
        parkedByReason[reason] = (parkedByReason[reason] ?? 0) + 1;
      }
    }

    const finalizeAvg = (lane) => {
      lane.avgWaitMs = lane._waitCount ? Math.round(lane._waitSum / lane._waitCount) : null;
      lane.avgCycleMs = lane._cycleCount ? Math.round(lane._cycleSum / lane._cycleCount) : null;
      delete lane._waitSum;
      delete lane._waitCount;
      delete lane._cycleSum;
      delete lane._cycleCount;
      return lane;
    };
    for (const lane of Object.values(byLane)) finalizeAvg(lane);

    const countLanes = allLanes.length;
    const protectedCount = allLanes.filter((l) => l.protected === true).length;
    const done = counts.done;
    const parked = counts.parked;
    const finished = done + parked;
    const verifiedDone = allJobs.filter((j) => j.status === 'done' && j.proof?.verified === true).length;

    let protectedActive = 0;
    for (const lease of leases) {
      const job = state.jobs[lease.jobId];
      if (job?.protected === true) protectedActive += 1;
    }
    const active = leases.length;

    return {
      version: LANE_ALLOCATOR_VERSION,
      generatedAt: at,
      lanes: {
        total: countLanes,
        protected: protectedCount,
        experiments: countLanes - protectedCount,
        limit: maxLanes,
      },
      queue: {
        submitted: allJobs.length,
        queued: counts.queued,
        running: counts.running,
        done,
        parked,
        depth: counts.queued + counts.running,
      },
      verification: {
        verifiedDone,
        unverifiedDone: done - verifiedDone,
        proofRejected: state.metrics.proofRejected,
      },
      reliability: {
        successRate: finished ? round3(done / finished) : null,
        timeouts: state.metrics.timeouts,
        requeues: state.metrics.requeues,
        parkedByReason,
      },
      timing: {
        avgWaitMs: waitSamples.length
          ? Math.round(waitSamples.reduce((a, b) => a + b, 0) / waitSamples.length)
          : null,
        maxWaitMs: waitSamples.length ? Math.max(...waitSamples) : null,
        avgCycleMs: cycleSamples.length
          ? Math.round(cycleSamples.reduce((a, b) => a + b, 0) / cycleSamples.length)
          : null,
        p95CycleMs: percentile([...cycleSamples].sort((a, b) => a - b), 0.95),
        maxCycleMs: cycleSamples.length ? Math.max(...cycleSamples) : null,
        avgExecutionMs: execSamples.length
          ? Math.round(execSamples.reduce((a, b) => a + b, 0) / execSamples.length)
          : null,
      },
      throughput: {
        windowMs: throughputWindowMs,
        doneInWindow,
        perHour: round3((doneInWindow * 3_600_000) / throughputWindowMs),
      },
      usage: { tokens, ms },
      slots: {
        total: maxConcurrent,
        active,
        protectedActive,
        experimentActive: active - protectedActive,
        reservedTotal: RESERVED_TOTAL,
        experimentCap,
        free: maxConcurrent - active,
      },
      protectedLanes: Object.fromEntries(
        PROTECTED_LANE_DEFS.map((def) => [def.id, byLane[def.id]]),
      ),
      byLane,
    };
  }

  function snapshot(at = clock()) {
    return {
      version: LANE_ALLOCATOR_VERSION,
      at,
      lanes: listLanes(),
      jobs: Object.values(state.jobs).map((j) => publicJob(j.id)),
      leases: Object.values(state.leases).map((l) => ({
        jobId: l.jobId,
        lane: l.lane,
        holder: l.holder,
        fence: l.fence,
        claimedAt: l.claimedAt,
        deadlineAt: l.deadlineAt,
        timeoutMs: l.timeoutMs,
        lastHeartbeatAt: l.lastHeartbeatAt,
        attempt: l.attempt,
        tokenHash: '[hashed]',
      })),
      metrics: { ...state.metrics },
      audit: state.audit.slice(-50),
    };
  }

  return {
    ensureLane,
    registerLane: ensureLane,
    submit,
    enqueue: submit,
    claim,
    heartbeat,
    sweep,
    complete,
    getJob,
    getLane,
    listLanes,
    listJobs,
    measure,
    snapshot,
    machines: () => Object.values(machines).map((m) => ({ ...m })),
  };
}
