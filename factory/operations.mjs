// Software Factory — operating layer on top of the offline core.
//
// Adds the remaining factory capabilities as real, persisted, tested code:
//   - decision inbox (open questions that need a human decision, gated by id)
//   - company brain (persistent, searchable lessons / decisions / playbooks)
//   - observability snapshot (queue, lanes, hosts, verification, errors, usage)
//   - structured error envelopes for consistent failure handling
//
// Zero dependencies, no network, no secrets. All text is redacted and any
// secret-looking key/value is rejected before it reaches state or disk.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { FactoryError, assertNoSecrets, findSecret, redact } from './core.mjs';

export const OPERATIONS_VERSION = 1;

const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,80}$/;
const SAFE_TAG_RE = /^[a-z0-9][a-z0-9._-]{0,40}$/;
const DECISION_KINDS = new Set(['approval', 'choice', 'budget', 'blocker', 'question']);
const BRAIN_KINDS = new Set(['decision', 'lesson', 'playbook', 'architecture', 'fact']);

function shortText(value, max, field) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new FactoryError('invalid_input', `${field} must be a non-empty string`);
  }
  return redact(value.trim()).slice(0, max);
}

function optionalText(value, max, field) {
  if (value == null || value === '') return '';
  if (typeof value !== 'string') throw new FactoryError('invalid_input', `${field} must be a string`);
  return redact(value.trim()).slice(0, max);
}

function atomicWriteJson(file, value) {
  const dir = dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

function readJsonFile(file, fallback) {
  if (!file || !existsSync(file)) return fallback;
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback;
    return parsed;
  } catch {
    return fallback;
  }
}

export function errorEnvelope(error) {
  if (error instanceof FactoryError) {
    return { ok: false, error: { code: error.code, message: redact(error.message) } };
  }
  return {
    ok: false,
    error: { code: 'internal_error', message: redact(error?.message || 'unexpected error') },
  };
}

export function safeRun(fn) {
  try {
    return { ok: true, value: fn() };
  } catch (error) {
    return errorEnvelope(error);
  }
}

/** Persistent decision inbox: every open question for a human, one place. */
export function createDecisionInbox(options = {}) {
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const file = options.file ?? null;
  const maxEntries = Number.isFinite(options.maxEntries) ? Math.max(10, options.maxEntries) : 500;
  const loaded = readJsonFile(file, null);
  const state = loaded && Array.isArray(loaded.decisions) && Number.isInteger(loaded.seq)
    ? loaded
    : { version: OPERATIONS_VERSION, seq: 0, decisions: [] };

  function persist() {
    if (file) atomicWriteJson(file, state);
  }

  function publicDecision(d) {
    return { ...d };
  }

  function request(raw = {}) {
    assertNoSecrets(raw, 'decision');
    if (findSecret(raw)) throw new FactoryError('secret_not_allowed', 'decision contains a secret-like value');
    const project = String(raw.project ?? '');
    if (!SAFE_ID_RE.test(project)) throw new FactoryError('invalid_decision', 'project must be a safe id');
    const lane = raw.lane == null ? 'main' : String(raw.lane);
    if (!SAFE_TAG_RE.test(lane)) throw new FactoryError('invalid_decision', 'lane must be a safe id');
    const kind = raw.kind ?? 'question';
    if (!DECISION_KINDS.has(kind)) throw new FactoryError('invalid_decision', `unknown decision kind: ${kind}`);
    const title = shortText(raw.title, 200, 'title');
    const question = shortText(raw.question, 2000, 'question');
    let optionsList = [];
    if (raw.options != null) {
      if (!Array.isArray(raw.options) || raw.options.length > 12) {
        throw new FactoryError('invalid_decision', 'options must be an array of up to 12 strings');
      }
      optionsList = raw.options.map((o) => shortText(o, 120, 'option'));
    }
    const jobId = raw.jobId == null ? null : String(raw.jobId);
    if (jobId !== null && !SAFE_ID_RE.test(jobId)) throw new FactoryError('invalid_decision', 'jobId must be a safe id');
    const requestedBy = raw.requestedBy == null ? 'agent' : shortText(String(raw.requestedBy), 60, 'requestedBy');
    const dedupeKey = raw.dedupeKey == null ? null : shortText(String(raw.dedupeKey), 120, 'dedupeKey');

    if (dedupeKey) {
      const existing = state.decisions.find((d) => d.status === 'open' && d.dedupeKey === dedupeKey);
      if (existing) return { ...publicDecision(existing), duplicate: true };
    }
    state.seq += 1;
    const decision = {
      id: `dec_${state.seq}`,
      project,
      lane,
      jobId,
      kind,
      title,
      question,
      options: optionsList,
      requestedBy,
      dedupeKey,
      status: 'open',
      createdAt: clock(),
      resolvedAt: null,
      resolution: null,
      note: '',
      resolvedBy: null,
    };
    state.decisions.push(decision);
    // Keep every open decision, trim the oldest resolved entries.
    const open = state.decisions.filter((d) => d.status === 'open');
    const resolved = state.decisions.filter((d) => d.status !== 'open');
    const keepResolved = Math.max(0, maxEntries - open.length);
    state.decisions = [...open, ...resolved.slice(-keepResolved)];
    persist();
    return publicDecision(decision);
  }

  function resolve(id, raw = {}) {
    assertNoSecrets(raw, 'resolution');
    const decision = state.decisions.find((d) => d.id === id);
    if (!decision) throw new FactoryError('unknown_decision', `unknown decision: ${id}`);
    if (decision.status !== 'open') throw new FactoryError('already_resolved', `decision already resolved: ${id}`);
    const resolution = shortText(raw.resolution ?? raw.decision, 500, 'resolution');
    decision.status = 'resolved';
    decision.resolution = resolution;
    decision.note = optionalText(raw.note, 2000, 'note');
    decision.resolvedBy = raw.resolvedBy == null ? 'meir' : shortText(String(raw.resolvedBy), 60, 'resolvedBy');
    decision.resolvedAt = clock();
    persist();
    return publicDecision(decision);
  }

  function get(id) {
    const d = state.decisions.find((x) => x.id === id);
    return d ? publicDecision(d) : null;
  }

  function list(filter = {}) {
    const status = filter.status ?? 'open';
    const limit = Number.isFinite(filter.limit) ? Math.max(1, Math.min(200, filter.limit)) : 50;
    return state.decisions
      .filter((d) => status === 'all' || d.status === status)
      .filter((d) => !filter.project || d.project === filter.project)
      .filter((d) => !filter.lane || d.lane === filter.lane)
      .slice(-limit)
      .reverse()
      .map(publicDecision);
  }

  function snapshot() {
    const open = state.decisions.filter((d) => d.status === 'open');
    const resolved = state.decisions.filter((d) => d.status === 'resolved');
    return {
      total: state.decisions.length,
      open: open.length,
      resolved: resolved.length,
      byProject: open.reduce((acc, d) => {
        acc[d.project] = (acc[d.project] ?? 0) + 1;
        return acc;
      }, {}),
      openIds: open.map((d) => d.id),
    };
  }

  return { request, resolve, get, list, snapshot };
}

/** Persistent company brain: searchable decisions, lessons and playbooks. */
export function createCompanyBrain(options = {}) {
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const file = options.file ?? null;
  const maxEntries = Number.isFinite(options.maxEntries) ? Math.max(10, options.maxEntries) : 1000;
  const loaded = readJsonFile(file, null);
  const state = loaded && Array.isArray(loaded.entries) && Number.isInteger(loaded.seq)
    ? loaded
    : { version: OPERATIONS_VERSION, seq: 0, entries: [] };

  function persist() {
    if (file) atomicWriteJson(file, state);
  }

  function publicEntry(e) {
    return { ...e, tags: [...e.tags] };
  }

  function remember(raw = {}) {
    assertNoSecrets(raw, 'memory');
    if (findSecret(raw)) throw new FactoryError('secret_not_allowed', 'memory contains a secret-like value');
    const kind = raw.kind ?? 'lesson';
    if (!BRAIN_KINDS.has(kind)) throw new FactoryError('invalid_memory', `unknown memory kind: ${kind}`);
    const title = shortText(raw.title, 200, 'title');
    const body = shortText(raw.body, 4000, 'body');
    let project = null;
    if (raw.project != null) {
      project = String(raw.project);
      if (!SAFE_ID_RE.test(project)) throw new FactoryError('invalid_memory', 'project must be a safe id');
    }
    let tags = [];
    if (raw.tags != null) {
      if (!Array.isArray(raw.tags) || raw.tags.length > 20) {
        throw new FactoryError('invalid_memory', 'tags must be an array of up to 20 ids');
      }
      tags = [...new Set(raw.tags.map((t) => String(t).toLowerCase()))];
      if (!tags.every((t) => SAFE_TAG_RE.test(t))) throw new FactoryError('invalid_memory', 'tags must be safe ids');
    }
    const source = raw.source == null ? null : optionalText(String(raw.source), 200, 'source');
    const fingerprint = createHash('sha256').update(`${kind}\n${title}\n${body}`).digest('hex');
    const existing = state.entries.find((e) => e.fingerprint === fingerprint);
    if (existing) return { ...publicEntry(existing), duplicate: true };

    state.seq += 1;
    const entry = {
      id: `mem_${state.seq}`,
      kind,
      project,
      title,
      body,
      tags,
      source,
      fingerprint,
      at: clock(),
    };
    state.entries.push(entry);
    if (state.entries.length > maxEntries) state.entries = state.entries.slice(-maxEntries);
    persist();
    return publicEntry(entry);
  }

  function tokenize(query) {
    return String(query ?? '')
      .toLowerCase()
      .split(/[\s,.;:!?(){}[\]"']+/)
      .filter((t) => t.length >= 2);
  }

  function recall(query, filter = {}) {
    if (typeof query !== 'string' || query.trim().length === 0) {
      throw new FactoryError('invalid_query', 'query must be a non-empty string');
    }
    const q = tokenize(query);
    const limit = Number.isFinite(filter.limit) ? Math.max(1, Math.min(100, filter.limit)) : 10;
    const pool = state.entries
      .filter((e) => !filter.kind || e.kind === filter.kind)
      .filter((e) => !filter.project || e.project === filter.project)
      .filter((e) => !filter.tag || e.tags.includes(String(filter.tag).toLowerCase()));
    const scored = [];
    for (const e of pool) {
      const title = e.title.toLowerCase();
      const body = e.body.toLowerCase();
      const tags = e.tags.join(' ');
      let score = 0;
      for (const t of q) {
        if (title.includes(t)) score += 3;
        if (tags.includes(t)) score += 2;
        if (body.includes(t)) score += 1;
      }
      if (score > 0) scored.push({ ...publicEntry(e), score });
    }
    scored.sort((a, b) => b.score - a.score || b.at - a.at || a.id.localeCompare(b.id));
    return scored.slice(0, limit);
  }

  function list(filter = {}) {
    const limit = Number.isFinite(filter.limit) ? Math.max(1, Math.min(500, filter.limit)) : 100;
    return state.entries
      .filter((e) => !filter.kind || e.kind === filter.kind)
      .filter((e) => !filter.project || e.project === filter.project)
      .filter((e) => !filter.tag || e.tags.includes(String(filter.tag).toLowerCase()))
      .slice(-limit)
      .reverse()
      .map(publicEntry);
  }

  function get(id) {
    const e = state.entries.find((x) => x.id === id);
    return e ? publicEntry(e) : null;
  }

  function snapshot() {
    const byKind = {};
    for (const e of state.entries) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
    return {
      total: state.entries.length,
      byKind,
      lastAt: state.entries.length ? state.entries[state.entries.length - 1].at : null,
    };
  }

  return { remember, recall, list, get, snapshot };
}

/**
 * Read-only observability for the whole factory: queue, lanes, hosts, proof
 * verification, error counters, token usage and inbox/brain summaries.
 */
export function observe({ factory, inbox = null, brain = null, now = Date.now(), heartbeatGraceMs = 120_000 } = {}) {
  if (!factory || typeof factory.snapshot !== 'function') {
    throw new FactoryError('invalid_factory', 'factory with snapshot() is required');
  }
  const snap = factory.snapshot(now);
  const jobs = snap.jobs ?? [];
  const machines = snap.machines ?? [];
  const leases = snap.leases ?? [];
  const audit = snap.audit ?? [];
  const activeHolders = new Set(leases.map((l) => l.holder));

  const byLane = {};
  for (const lane of ['main', 'side']) byLane[lane] = { total: 0, queued: 0, running: 0, done: 0, parked: 0 };
  for (const j of jobs) {
    const lane = byLane[j.lane] ?? (byLane[j.lane] = { total: 0, queued: 0, running: 0, done: 0, parked: 0 });
    lane.total += 1;
    if (lane[j.status] != null) lane[j.status] += 1;
  }

  const hosts = machines.map((m) => {
    const activity = audit
      .filter((a) => a.machineId === m.id)
      .reduce((max, a) => Math.max(max, a.at ?? 0), 0);
    const lease = leases.filter((l) => l.holder === m.id).map((l) => l.heartbeatAt ?? l.claimedAt ?? 0);
    const lastSeenAt = Math.max(activity, ...lease, 0) || null;
    const online = activeHolders.has(m.id) || (lastSeenAt != null && now - lastSeenAt <= heartbeatGraceMs);
    return {
      id: m.id,
      kind: m.kind,
      isolation: m.isolation,
      eligible: m.enabled === true && m.roles?.includes('worker') && m.isolationVerified === true && m.isolation !== 'none',
      activeJobs: leases.filter((l) => l.holder === m.id).length,
      lastSeenAt,
      status: activeHolders.has(m.id) ? 'active' : online ? 'online' : lastSeenAt == null ? 'never_seen' : 'offline',
      gpuVramGb: m.gpuVramGb ?? 0,
    };
  });

  const done = jobs.filter((j) => j.status === 'done');
  const finished = jobs.filter((j) => j.status === 'done' || j.status === 'parked');
  const verifiedDone = done.filter((j) => j.proof?.verified === true);
  const errorCounts = {};
  for (const a of audit) {
    if (['proof_rejected', 'heartbeat_expired', 'lease_expired_requeued', 'lease_expired_parked', 'job_parked_budget'].includes(a.type)) {
      errorCounts[a.type] = (errorCounts[a.type] ?? 0) + 1;
    }
  }

  const byHost = {};
  for (const a of audit) {
    if (!a.machineId) continue;
    if (a.type === 'job_claimed') byHost[a.machineId] = { claimed: (byHost[a.machineId]?.claimed ?? 0) + 1, done: byHost[a.machineId]?.done ?? 0 };
    if (a.type === 'job_done') {
      byHost[a.machineId] ??= { claimed: 0, done: 0 };
      byHost[a.machineId].done += 1;
    }
  }

  const usage = snap.usageToday ?? { tokens: 0, ms: 0, byProject: {}, byProvider: {} };
  return {
    version: OPERATIONS_VERSION,
    generatedAt: now,
    queue: {
      counts: snap.counts,
      depth: (snap.counts?.queued ?? 0) + (snap.counts?.running ?? 0),
      byLane,
    },
    verification: {
      verifiedDone: verifiedDone.length,
      unverifiedDone: done.length - verifiedDone.length,
      proofRejected: errorCounts.proof_rejected ?? 0,
      mismatch: done.length - verifiedDone.length,
    },
    reliability: {
      successRate: finished.length ? Number((done.length / finished.length).toFixed(3)) : null,
      errors: errorCounts,
      totalErrors: Object.values(errorCounts).reduce((a, b) => a + b, 0),
    },
    usage: {
      tokensToday: usage.tokens ?? 0,
      msToday: usage.ms ?? 0,
      byProject: usage.byProject ?? {},
      byProvider: usage.byProvider ?? {},
    },
    hosts,
    byHost,
    distribution: {
      activeHosts: hosts.filter((h) => h.status === 'active').length,
      onlineHosts: hosts.filter((h) => h.status === 'active' || h.status === 'online').length,
      eligibleHosts: hosts.filter((h) => h.eligible).length,
      activeLanes: Object.entries(byLane).filter(([, v]) => v.running > 0).map(([k]) => k),
    },
    decisions: inbox ? inbox.snapshot() : { total: 0, open: 0, resolved: 0, byProject: {}, openIds: [] },
    brain: brain ? brain.snapshot() : { total: 0, byKind: {}, lastAt: null },
  };
}

export { FactoryError };
