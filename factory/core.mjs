// Software Factory — first safe slice (offline core, zero dependencies).
//
// Pure coordination primitives for a multi-machine card factory:
//   - machine registry with isolation gate (no work before verified isolation)
//   - queue + exclusive claim with lease, fencing token and heartbeat
//   - lease expiry sweep (machine crash -> requeue, max attempts -> park)
//   - proof-gate: a card is "done" only with a valid verification receipt
//   - token / time / daily budgets
//   - model routing by role, quality and cost (fallback chain)
//
// Nothing here opens a socket, calls a server, reads env secrets or writes
// outside the optional stateFile path. Tokens are stored only as SHA-256 hashes.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const FACTORY_VERSION = 1;

export class FactoryError extends Error {
  constructor(code, message) {
    super(message || code);
    this.name = 'FactoryError';
    this.code = code;
  }
}

// ---------- secret hygiene ----------

const SECRET_KEY_RE =
  /^(?:api[_-]?key|secret|client[_-]?secret|password|passwd|token|access[_-]?token|refresh[_-]?token|auth[_-]?token|bearer|authorization|cookie|private[_-]?key|credentials?|env)$/i;

const SECRET_VALUE_RES = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{12,}/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
];

/** Return the dotted path of the first secret-looking key or value, or null. */
export function findSecret(value, path = '$', depth = 0) {
  if (depth > 12) return null;
  if (typeof value === 'string') {
    return SECRET_VALUE_RES.some((re) => re.test(value)) ? path : null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = findSecret(value[i], `${path}[${i}]`, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if (SECRET_KEY_RE.test(key)) return `${path}.${key}`;
      const hit = findSecret(child, `${path}.${key}`, depth + 1);
      if (hit) return hit;
    }
  }
  return null;
}

export function assertNoSecrets(value, label = 'value') {
  const hit = findSecret(value);
  if (hit) throw new FactoryError('secret_not_allowed', `${label}: forbidden secret field or value at ${hit}`);
  return value;
}

export function redact(text) {
  let out = String(text ?? '');
  for (const re of SECRET_VALUE_RES) out = out.replace(new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'), '[redacted]');
  return out;
}

function sha256(text) {
  return createHash('sha256').update(String(text)).digest('hex');
}

// ---------- machine registry ----------

export const MACHINE_KINDS = new Set(['mac', 'linux', 'vps', 'cloudflare', 'other']);
export const ISOLATION_LEVELS = new Set(['none', 'worktree', 'user', 'container', 'vm']);
const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function validateMachine(machine) {
  assertNoSecrets(machine, 'machine');
  if (!machine || typeof machine !== 'object') throw new FactoryError('invalid_machine', 'machine must be an object');
  if (!SAFE_ID_RE.test(String(machine.id ?? ''))) throw new FactoryError('invalid_machine', 'machine id must be a safe lowercase id');
  if (!MACHINE_KINDS.has(machine.kind)) throw new FactoryError('invalid_machine', `unknown machine kind: ${machine.kind}`);
  if (!Array.isArray(machine.roles) || machine.roles.length === 0) throw new FactoryError('invalid_machine', 'machine roles required');
  if (!machine.roles.every((r) => typeof r === 'string' && SAFE_ID_RE.test(r))) throw new FactoryError('invalid_machine', 'machine roles must be safe ids');
  const isolation = machine.isolation ?? 'none';
  if (!ISOLATION_LEVELS.has(isolation)) throw new FactoryError('invalid_machine', `unknown isolation level: ${isolation}`);
  const gpuVramGb = machine.gpuVramGb ?? 0;
  if (typeof gpuVramGb !== 'number' || gpuVramGb < 0) throw new FactoryError('invalid_machine', 'gpuVramGb must be a non-negative number');
  return {
    id: machine.id,
    kind: machine.kind,
    roles: [...new Set(machine.roles)],
    isolation,
    isolationVerified: machine.isolationVerified === true,
    gpuVramGb,
    notes: typeof machine.notes === 'string' ? redact(machine.notes).slice(0, 200) : '',
    enabled: machine.enabled !== false,
  };
}

/** A machine may take worker jobs only if a human verified its isolation. */
export function isWorkerEligible(machine) {
  return (
    machine.enabled === true &&
    machine.roles.includes('worker') &&
    machine.isolationVerified === true &&
    machine.isolation !== 'none'
  );
}

// ---------- proof gate ----------

const VERIFY_COMMAND_RE =
  /\b(?:node\s+--test|npm\s+(?:test|run\s+(?:test|lint|typecheck|build|check))|pnpm\s+(?:test|run\s+(?:test|lint|typecheck|build|check))|yarn\s+(?:test|lint|typecheck|build|check)|bun\s+test|pytest|python3?\s+-m\s+pytest|npx\s+(?:tsc|eslint|vitest|jest)|tsc|eslint|vitest|jest|make\s+(?:test|check|lint)|go\s+test|cargo\s+test|godot\s+--headless)\b/i;

const SHA256_RE = /^[a-f0-9]{64}$/;

function safeRelativePath(p) {
  if (typeof p !== 'string' || p.length === 0 || p.length > 300) return false;
  if (p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p)) return false;
  const parts = p.split(/[\\/]+/);
  return parts.every((seg) => seg !== '' && seg !== '.' && seg !== '..');
}

/**
 * Validate a verification receipt. Done is proven only by this receipt,
 * never by an agent's own summary claim.
 * Returns { ok: true } or { ok: false, code, reason }.
 */
export function verifyProof(proof, ctx) {
  const reject = (code, reason) => ({ ok: false, code, reason });
  if (!proof || typeof proof !== 'object') return reject('proof_missing', 'no verification receipt');
  if (proof.selfReported === true) return reject('proof_self_reported', 'self-reported done is not proof');
  if (findSecret(proof)) return reject('proof_contains_secret', 'receipt contains a secret-like field');
  if (proof.jobId !== ctx.jobId) return reject('proof_job_mismatch', 'receipt belongs to another card');
  if (proof.machineId !== ctx.machineId) return reject('proof_machine_mismatch', 'receipt from another machine');
  if (typeof proof.leaseToken !== 'string' || sha256(proof.leaseToken) !== ctx.leaseTokenHash) {
    return reject('proof_lease_mismatch', 'receipt was not produced under the active lease');
  }
  if (typeof proof.command !== 'string' || !VERIFY_COMMAND_RE.test(proof.command.trim())) {
    return reject('proof_not_verification', 'command is not a recognized verification command');
  }
  if (proof.exitCode !== 0) return reject('proof_nonzero_exit', 'verification command failed');
  if (!Number.isFinite(proof.startedAt) || !Number.isFinite(proof.finishedAt)) {
    return reject('proof_bad_times', 'receipt timestamps missing');
  }
  if (proof.finishedAt < proof.startedAt) return reject('proof_bad_times', 'finished before started');
  if (proof.finishedAt > ctx.now + 60000) return reject('proof_future', 'receipt finished in the future');
  if (!Array.isArray(proof.evidence) || proof.evidence.length === 0) {
    return reject('proof_no_evidence', 'receipt has no evidence hashes');
  }
  for (const ev of proof.evidence) {
    if (!ev || !safeRelativePath(ev.path) || typeof ev.sha256 !== 'string' || !SHA256_RE.test(ev.sha256)) {
      return reject('proof_bad_evidence', 'evidence must be a safe relative path with a sha256');
    }
  }
  if (proof.testCounts != null) {
    const { pass, fail } = proof.testCounts;
    if (!Number.isInteger(pass) || !Number.isInteger(fail) || pass < 0 || fail < 0) {
      return reject('proof_bad_counts', 'test counts must be non-negative integers');
    }
    if (fail !== 0 || pass === 0) return reject('proof_tests_failed', 'tests failed or none ran');
  }
  return { ok: true };
}

// ---------- model routing ----------

export const ROLES = new Set(['orchestrator', 'builder', 'advisor', 'auditor', 'qa', 'scout', 'grepper']);

export function validateProvider(provider) {
  assertNoSecrets(provider, 'provider');
  if (!provider || typeof provider !== 'object') throw new FactoryError('invalid_provider', 'provider must be an object');
  for (const key of ['id', 'model']) {
    if (typeof provider[key] !== 'string' || provider[key].length === 0) throw new FactoryError('invalid_provider', `${key} required`);
  }
  const tier = provider.tier;
  if (!['free', 'cheap', 'premium'].includes(tier)) throw new FactoryError('invalid_provider', `unknown tier: ${tier}`);
  const quality = provider.quality;
  if (!Number.isFinite(quality) || quality < 1 || quality > 5) throw new FactoryError('invalid_provider', 'quality must be 1..5');
  const costPer1kTokens = provider.costPer1kTokens ?? 0;
  if (!Number.isFinite(costPer1kTokens) || costPer1kTokens < 0) throw new FactoryError('invalid_provider', 'cost must be >= 0');
  if (!Array.isArray(provider.roles) || !provider.roles.every((r) => ROLES.has(r))) {
    throw new FactoryError('invalid_provider', 'provider roles must be known roles');
  }
  return {
    id: provider.id,
    model: provider.model,
    tier,
    quality,
    costPer1kTokens,
    roles: [...new Set(provider.roles)],
    enabled: provider.enabled !== false,
    dailyTokenQuota: Number.isFinite(provider.dailyTokenQuota) ? provider.dailyTokenQuota : null,
    maxContext: Number.isFinite(provider.maxContext) ? provider.maxContext : null,
  };
}

// Minimum quality per role; free tiers are never allowed for high-trust roles
// unless Meir explicitly configures a free provider with that role (rules:
// main/builder/advisor/auditor/qa = Alibaba paid; scout/grepper = free).
export const ROLE_POLICY = Object.freeze({
  orchestrator: { minQuality: 4, allowFree: false },
  builder: { minQuality: 4, allowFree: false },
  advisor: { minQuality: 4, allowFree: false },
  auditor: { minQuality: 4, allowFree: false },
  qa: { minQuality: 4, allowFree: false },
  scout: { minQuality: 2, allowFree: true },
  grepper: { minQuality: 2, allowFree: true },
});

export function routeModel(providers, request, ctx = {}) {
  const { role, estTokens = 4000, budgetRemainingTokens = null, usedByProvider = {} } = request || {};
  if (!ROLES.has(role)) throw new FactoryError('invalid_role', `unknown role: ${role}`);
  const policy = ROLE_POLICY[role];
  const minQuality = Math.max(policy.minQuality, Number.isFinite(request.minQuality) ? request.minQuality : 0);
  const all = providers.map(validateProvider).filter((p) => p.enabled && p.roles.includes(role));

  const eligible = all.filter((p) => {
    if (p.quality < minQuality) return false;
    if (!policy.allowFree && p.tier === 'free') return false;
    if (p.maxContext != null && estTokens > p.maxContext) return false;
    if (p.dailyTokenQuota != null && (usedByProvider[p.id] ?? 0) + estTokens > p.dailyTokenQuota) return false;
    if (budgetRemainingTokens != null) {
      const costTokens = p.tier === 'free' ? 0 : Math.ceil((estTokens / 1000) * Math.max(p.costPer1kTokens, 0.0001) * 1000);
      if (costTokens > budgetRemainingTokens) return false;
    }
    return true;
  });

  // Cheap-first for exploration roles, quality-first for trusted roles.
  const rank = (p) => {
    const tierScore = p.tier === 'free' ? 0 : p.tier === 'cheap' ? 1 : 2;
    if (policy.allowFree) return [tierScore, -p.quality, p.costPer1kTokens, p.id];
    return [-p.quality, p.costPer1kTokens, p.tier === 'free' ? 1 : 0, p.id];
  };
  const cmp = (a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) {
      if (ra[i] < rb[i]) return -1;
      if (ra[i] > rb[i]) return 1;
    }
    return 0;
  };
  eligible.sort(cmp);
  if (eligible.length === 0) return { ok: false, code: 'no_route', role, reason: 'no enabled provider meets policy, quota and budget' };
  const pick = eligible[0];
  const fallbacks = eligible.slice(1).map((p) => ({ providerId: p.id, model: p.model, tier: p.tier }));
  const estCost = pick.tier === 'free' ? 0 : Number(((estTokens / 1000) * pick.costPer1kTokens).toFixed(4));
  return {
    ok: true,
    providerId: pick.id,
    model: pick.model,
    tier: pick.tier,
    role,
    estTokens,
    estCost,
    reason: policy.allowFree ? 'free_first_for_exploration' : 'quality_first_for_trusted_role',
    fallbacks,
    decidedAt: ctx.now ?? null,
  };
}

// ---------- factory coordinator ----------

export const JOB_STATUSES = new Set(['queued', 'running', 'done', 'parked', 'cancelled', 'rejected']);
const SAFE_JOB_RE = /^[a-z0-9][a-z0-9._-]{0,80}$/;

function dayKey(now) {
  return new Date(now).toISOString().slice(0, 10);
}

function atomicWriteJson(file, value) {
  const dir = dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

export function createFactory(options = {}) {
  const leaseMs = Number.isFinite(options.leaseMs) ? options.leaseMs : 30000;
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const stateFile = options.stateFile ?? null;
  const dailyBudgets = options.dailyBudgets ?? {}; // { tokensByProject?, tokensGlobal?, msGlobal? }
  const maxAudit = 1000;

  const freshState = () => ({
    version: FACTORY_VERSION,
    fenceSeq: 0,
    machines: {},
    jobs: {},
    leases: {}, // jobId -> { holder, tokenHash, fence, claimedAt, expiresAt, heartbeatAt, attempt }
    audit: [],
    usageByDay: {}, // day -> { tokens, ms, byProject: { p: { tokens, ms } }, byProvider: {} }
    proofByJob: {},
  });

  function loadPersisted(file) {
    if (!file || !existsSync(file)) return null;
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || parsed.version !== FACTORY_VERSION) return null;
      if (!parsed.machines || typeof parsed.machines !== 'object' || !parsed.jobs || typeof parsed.jobs !== 'object') return null;
      if (!parsed.leases || typeof parsed.leases !== 'object' || !Array.isArray(parsed.audit)) return null;
      if (!parsed.usageByDay || typeof parsed.usageByDay !== 'object' || !parsed.proofByJob || typeof parsed.proofByJob !== 'object') return null;
      if (!Number.isFinite(parsed.fenceSeq)) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  const state = loadPersisted(stateFile) ?? freshState();
  const seenMachineIds = new Set();
  for (const raw of options.machines ?? []) {
    const m = validateMachine(raw);
    if (seenMachineIds.has(m.id)) throw new FactoryError('duplicate_machine', `duplicate machine id: ${m.id}`);
    seenMachineIds.add(m.id);
    state.machines[m.id] = m;
  }

  function audit(type, detail) {
    state.audit.push({ at: clock(), type, ...detail });
    if (state.audit.length > maxAudit) state.audit.splice(0, state.audit.length - maxAudit);
  }

  function persist() {
    if (stateFile) atomicWriteJson(stateFile, state);
  }

  function todayUsage(now) {
    const day = dayKey(now);
    if (!state.usageByDay[day]) state.usageByDay[day] = { tokens: 0, ms: 0, byProject: {}, byProvider: {} };
    return state.usageByDay[day];
  }

  function machine(id) {
    const m = state.machines[id];
    if (!m) throw new FactoryError('unknown_machine', `unknown machine: ${id}`);
    return m;
  }

  function enqueue(rawJob) {
    assertNoSecrets(rawJob, 'job');
    const now = clock();
    const job = {
      id: rawJob.id,
      project: rawJob.project,
      lane: rawJob.lane ?? 'main',
      role: rawJob.role ?? 'builder',
      taskClass: rawJob.taskClass ?? 'implement',
      priority: Number.isFinite(rawJob.priority) ? rawJob.priority : 0,
      tokenBudget: rawJob.tokenBudget,
      timeBudgetMs: rawJob.timeBudgetMs,
      maxAttempts: Number.isFinite(rawJob.maxAttempts) ? rawJob.maxAttempts : 2,
      route: rawJob.route ?? 'auto',
      createdAt: now,
      payload: rawJob.payload ?? null,
    };
    if (!SAFE_JOB_RE.test(String(job.id ?? ''))) throw new FactoryError('invalid_job', 'job id must be a safe id');
    if (typeof job.route !== 'string' || (job.route !== 'auto' && !SAFE_ID_RE.test(job.route))) {
      throw new FactoryError('invalid_job', 'route must be auto or a safe machine id');
    }
    if (!SAFE_ID_RE.test(String(job.project ?? ''))) throw new FactoryError('invalid_job', 'project must be a safe id');
    if (!ROLES.has(job.role)) throw new FactoryError('invalid_job', `unknown role: ${job.role}`);
    if (!Number.isFinite(job.tokenBudget) || job.tokenBudget <= 0) throw new FactoryError('invalid_job', 'tokenBudget must be > 0');
    if (!Number.isFinite(job.timeBudgetMs) || job.timeBudgetMs <= 0) throw new FactoryError('invalid_job', 'timeBudgetMs must be > 0');
    if (!Number.isInteger(job.maxAttempts) || job.maxAttempts < 1 || job.maxAttempts > 5) {
      throw new FactoryError('invalid_job', 'maxAttempts must be 1..5');
    }
    if (state.jobs[job.id]) throw new FactoryError('duplicate_job', `job already exists: ${job.id}`);
    state.jobs[job.id] = {
      ...job,
      status: 'queued',
      attempts: 0,
      leaseTokenHash: null,
      leaseHolder: null,
      lastMachineId: null,
      lastClaimedAt: null,
      finishedAt: null,
      lastFailureReason: null,
      leasesExpired: 0,
      usage: { tokens: 0, ms: 0, providerId: null },
      parkedReason: null,
      proof: null,
    };
    audit('job_enqueued', { jobId: job.id, project: job.project });
    persist();
    return publicJob(job.id);
  }

  function publicJob(id) {
    const j = state.jobs[id];
    if (!j) return null;
    const { leaseTokenHash, ...rest } = j;
    return { ...rest, leaseTokenHash: leaseTokenHash ? '[hashed]' : null };
  }

  function dailyBudgetAllows(job, now) {
    const usage = todayUsage(now);
    const proj = usage.byProject[job.project] ?? { tokens: 0, ms: 0 };
    if (Number.isFinite(dailyBudgets.tokensGlobal) && usage.tokens >= dailyBudgets.tokensGlobal) return false;
    if (Number.isFinite(dailyBudgets.tokensByProject?.[job.project]) && proj.tokens >= dailyBudgets.tokensByProject[job.project]) return false;
    if (Number.isFinite(dailyBudgets.msGlobal) && usage.ms >= dailyBudgets.msGlobal) return false;
    return true;
  }

  /**
   * Claim the next eligible queued job for a machine.
   * Rules: worker isolation verified; one active job per project at a time;
   * daily budget; priority desc then FIFO. Returns { ok: true, job, leaseToken,
   * lease } or { ok: false, code }.
   */
  function claim(machineId, at = clock()) {
    const m = machine(machineId);
    if (!isWorkerEligible(m)) return { ok: false, code: 'machine_not_eligible' };
    const activeProjects = new Set(Object.values(state.leases).map((l) => state.jobs[l.jobId]?.project).filter(Boolean));
    const activeJobs = new Set(Object.keys(state.leases));
    const candidates = Object.values(state.jobs)
      .filter((j) => j.status === 'queued' && !activeJobs.has(j.id) && !activeProjects.has(j.project))
      .filter((j) => !j.route || j.route === 'auto' || j.route === m.id)
      .filter((j) => m.roles.includes(j.role) || m.roles.includes(j.taskClass))
      .filter((j) => dailyBudgetAllows(j, at))
      .sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    if (candidates.length === 0) return { ok: false, code: 'no_eligible_job' };
    const job = candidates[0];
    state.fenceSeq += 1;
    const token = randomBytes(24).toString('hex');
    const lease = {
      jobId: job.id,
      holder: m.id,
      tokenHash: sha256(token),
      fence: state.fenceSeq,
      claimedAt: at,
      heartbeatAt: at,
      expiresAt: at + leaseMs,
      attempt: job.attempts + 1,
    };
    job.status = 'running';
    job.attempts = lease.attempt;
    job.leaseTokenHash = lease.tokenHash;
    job.leaseHolder = m.id;
    job.lastMachineId = m.id;
    job.lastClaimedAt = at;
    state.leases[job.id] = lease;
    audit('job_claimed', { jobId: job.id, machineId: m.id, fence: lease.fence, attempt: lease.attempt });
    persist();
    return {
      ok: true,
      job: publicJob(job.id),
      leaseToken: token,
      lease: { fence: lease.fence, holder: lease.holder, expiresAt: lease.expiresAt, attempt: lease.attempt },
    };
  }

  function activeLease(jobId, machineId, leaseToken) {
    const lease = state.leases[jobId];
    if (!lease) return { ok: false, code: 'no_active_lease' };
    if (lease.holder !== machineId) return { ok: false, code: 'not_lease_holder' };
    if (typeof leaseToken !== 'string' || sha256(leaseToken) !== lease.tokenHash) return { ok: false, code: 'bad_lease_token' };
    return { ok: true, lease };
  }

  function heartbeat(machineId, jobId, leaseToken, at = clock()) {
    const check = activeLease(jobId, machineId, leaseToken);
    if (!check.ok) return check;
    if (at > check.lease.expiresAt) {
      state.leases[jobId];
      audit('heartbeat_expired', { jobId, machineId });
      persist();
      return { ok: false, code: 'lease_expired' };
    }
    check.lease.heartbeatAt = at;
    check.lease.expiresAt = at + leaseMs;
    audit('heartbeat', { jobId, machineId, fence: check.lease.fence });
    persist();
    return { ok: true, lease: { fence: check.lease.fence, holder: check.lease.holder, expiresAt: check.lease.expiresAt, attempt: check.lease.attempt } };
  }

  /**
   * Expire leases whose holder stopped heartbeating (machine crash/offline).
   * Returns list of { jobId, action: 'requeued' | 'parked' }.
   */
  function sweep(at = clock()) {
    const results = [];
    for (const [jobId, lease] of Object.entries(state.leases)) {
      const job = state.jobs[jobId];
      const leaseExpired = at > lease.expiresAt;
      const timedOut = !leaseExpired && at - lease.claimedAt > job.timeBudgetMs;
      if (!leaseExpired && !timedOut) continue;
      delete state.leases[jobId];
      job.leaseTokenHash = null;
      job.leaseHolder = null;
      job.leasesExpired += 1;
      job.lastMachineId = lease.holder;
      job.lastFailureReason = timedOut ? 'timeout' : 'lease_expired';
      const kind = timedOut ? 'timeout' : 'lease_expired';
      const suffix = timedOut ? 'timeout' : 'lease_expired';
      if (job.attempts < job.maxAttempts) {
        job.status = 'queued';
        job.parkedReason = null;
        job.finishedAt = null;
        audit(`${suffix}_requeued`, { jobId, machineId: lease.holder, attempt: lease.attempt });
        results.push(timedOut
          ? { jobId, action: 'requeued', attempt: lease.attempt, reason: kind }
          : { jobId, action: 'requeued', attempt: lease.attempt });
      } else {
        job.status = 'parked';
        job.parkedReason = `${suffix}_max_attempts`;
        job.finishedAt = at;
        audit(`${suffix}_parked`, { jobId, machineId: lease.holder, attempt: lease.attempt });
        results.push(timedOut
          ? { jobId, action: 'parked', attempt: lease.attempt, reason: kind }
          : { jobId, action: 'parked', attempt: lease.attempt });
      }
    }
    if (results.length > 0) persist();
    return results;
  }

  /**
   * Worker-reported failure (verification failed / worker timeout / crash).
   * Releases the lease and returns the job to the queue while attempts remain,
   * otherwise parks it with a reason. No infinite retry loop.
   */
  function fail(machineId, jobId, leaseToken, reason = 'worker_failed', at = clock()) {
    const check = activeLease(jobId, machineId, leaseToken);
    if (!check.ok) return check;
    if (at > check.lease.expiresAt) return { ok: false, code: 'lease_expired' };
    const job = state.jobs[jobId];
    const safeReason = redact(reason).slice(0, 120) || 'worker_failed';
    delete state.leases[jobId];
    job.leaseTokenHash = null;
    job.leaseHolder = null;
    job.lastMachineId = machineId;
    job.lastFailureReason = safeReason;
    if (job.attempts < job.maxAttempts) {
      job.status = 'queued';
      job.parkedReason = null;
      job.finishedAt = null;
      audit('job_failed_requeued', { jobId, machineId, reason: safeReason, attempt: job.attempts });
      persist();
      return { ok: true, status: 'queued', reason: safeReason, attempts: job.attempts, maxAttempts: job.maxAttempts };
    }
    job.status = 'parked';
    job.parkedReason = `failure_max_attempts:${safeReason}`;
    job.finishedAt = at;
    audit('job_failed_parked', { jobId, machineId, reason: safeReason, attempt: job.attempts });
    persist();
    return { ok: true, status: 'parked', reason: safeReason, attempts: job.attempts, maxAttempts: job.maxAttempts };
  }

  /**
   * Report completion with a verification receipt. Done is set ONLY if the
   * proof gate passes and usage is within the job token/time budgets (and
   * daily budget); otherwise the job is parked or stays running.
   */
  function complete(machineId, jobId, leaseToken, proof, usage = {}, at = clock()) {
    const check = activeLease(jobId, machineId, leaseToken);
    if (!check.ok) return check;
    const job = state.jobs[jobId];
    if (at > check.lease.expiresAt) return { ok: false, code: 'lease_expired' };
    const proofCheck = verifyProof(proof, {
      jobId,
      machineId,
      leaseTokenHash: check.lease.tokenHash,
      now: at,
    });
    if (!proofCheck.ok) {
      audit('proof_rejected', { jobId, machineId, code: proofCheck.code });
      persist();
      return { ok: false, code: 'proof_rejected', proofCode: proofCheck.code, reason: proofCheck.reason };
    }
    const tokens = Number.isFinite(usage.tokens) ? usage.tokens : 0;
    const ms = Number.isFinite(usage.ms) ? usage.ms : 0;
    const providerId = typeof usage.providerId === 'string' ? usage.providerId : null;

    // Account usage even when it exceeds budget.
    const day = todayUsage(at);
    day.tokens += tokens;
    day.ms += ms;
    day.byProject[job.project] ??= { tokens: 0, ms: 0 };
    day.byProject[job.project].tokens += tokens;
    day.byProject[job.project].ms += ms;
    if (providerId) day.byProvider[providerId] = (day.byProvider[providerId] ?? 0) + tokens;
    job.usage = { tokens, ms, providerId };
    state.proofByJob[jobId] = proof;

    const overJob = tokens > job.tokenBudget || ms > job.timeBudgetMs;
    const proj = day.byProject[job.project];
    const overDaily =
      (Number.isFinite(dailyBudgets.tokensByProject?.[job.project]) && proj.tokens > dailyBudgets.tokensByProject[job.project]) ||
      (Number.isFinite(dailyBudgets.tokensGlobal) && day.tokens > dailyBudgets.tokensGlobal) ||
      (Number.isFinite(dailyBudgets.msGlobal) && day.ms > dailyBudgets.msGlobal);

    delete state.leases[jobId];
    job.leaseTokenHash = null;
    job.leaseHolder = null;
    job.lastMachineId = machineId;
    job.proof = {
      command: proof.command,
      exitCode: proof.exitCode,
      verified: true,
      evidence: proof.evidence.map((e) => ({ path: e.path, sha256: e.sha256 })),
      at,
    };
    if (overJob || overDaily) {
      job.status = 'parked';
      job.parkedReason = overJob ? 'budget_exceeded' : 'daily_budget_exceeded';
      job.finishedAt = at;
      audit('job_parked_budget', { jobId, machineId, tokens, ms, reason: job.parkedReason });
      persist();
      return { ok: true, status: 'parked', parkedReason: job.parkedReason, job: publicJob(jobId) };
    }
    job.status = 'done';
    job.parkedReason = null;
    job.finishedAt = at;
    audit('job_done', { jobId, machineId, tokens, ms, providerId });
    persist();
    return { ok: true, status: 'done', job: publicJob(jobId) };
  }

  function getJob(id) {
    return publicJob(id);
  }

  function snapshot(at = clock()) {
    // sweep is explicit; snapshot never mutates.
    const counts = { queued: 0, running: 0, done: 0, parked: 0, cancelled: 0, rejected: 0 };
    for (const j of Object.values(state.jobs)) counts[j.status] = (counts[j.status] ?? 0) + 1;
    return {
      version: FACTORY_VERSION,
      at,
      counts,
      jobs: Object.values(state.jobs).map((j) => publicJob(j.id)),
      leases: Object.values(state.leases).map((l) => ({ ...l, tokenHash: '[hashed]' })),
      machines: Object.values(state.machines),
      usageToday: todayUsage(at),
      audit: state.audit.slice(-50),
    };
  }

  return {
    enqueue,
    claim,
    heartbeat,
    sweep,
    fail,
    complete,
    getJob,
    snapshot,
    usageToday: (at = clock()) => todayUsage(at),
    machines: () => Object.values(state.machines),
  };
}

// ---------- reference catalog (no secrets — provider ids only) ----------

export const REFERENCE_PROVIDERS = Object.freeze([
  { id: 'alibaba', model: 'deepseek-v4.1-flash-1214', tier: 'premium', quality: 5, costPer1kTokens: 0.5, roles: ['orchestrator', 'builder', 'advisor', 'auditor', 'qa', 'scout', 'grepper'], maxContext: 100000 },
  { id: 'opencode-free', model: 'hy4-flash-free', tier: 'free', quality: 3, costPer1kTokens: 0, roles: ['scout', 'grepper'], dailyTokenQuota: 500000 },
  { id: 'opencode-free-2', model: 'mimo-v2.6-flash-free', tier: 'free', quality: 3, costPer1kTokens: 0, roles: ['scout', 'grepper'], dailyTokenQuota: 500000 },
  { id: 'local-mac', model: 'qwen3-8b', tier: 'free', quality: 2, costPer1kTokens: 0, roles: ['scout', 'grepper'] },
]);
