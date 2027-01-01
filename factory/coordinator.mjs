// Software Factory — live coordinator + worker HTTP API (zero dependencies).
//
// The Mac is the single control plane / state writer. Workers on Hetzner and
// Dell poll outbound over loopback SSH tunnel / Tailscale, claim a job with an
// exclusive lease, heartbeat, complete with a verification receipt, or report a
// failure. No worker opens an inbound port. Tokens live only in env/files and
// are never written to state, snapshots or logs.

import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FactoryError,
  FACTORY_VERSION,
  createFactory,
  isWorkerEligible,
  redact,
} from './core.mjs';
import { errorEnvelope } from './operations.mjs';

export const COORDINATOR_VERSION = '1.0.0';
export const FLEET_SNAPSHOT_VERSION = 1;
export const MAX_BODY_BYTES = 64 * 1024;

export const DEFAULT_FLEET_MACHINES = Object.freeze([
  {
    id: 'hetzner-worker',
    kind: 'vps',
    roles: ['worker', 'builder', 'scout', 'grepper'],
    isolation: 'user',
    isolationVerified: true,
    notes: 'Approved by Meir 2027-01-01. Dedicated unprivileged OS user deck-worker, systemd hardened, own work dir only; no docker socket, no prod env/keys, outbound via loopback SSH tunnel only.',
  },
  {
    id: 'dell-worker',
    kind: 'linux',
    roles: ['worker', 'builder', 'scout', 'grepper'],
    isolation: 'container',
    isolationVerified: true,
    notes: 'Approved by Meir 2027-01-01. Dedicated Docker container, read-only rootfs, all caps dropped, no host docker socket/keys mounted; outbound to Mac Tailscale IP only.',
  },
]);

const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MIN_TOKEN_LEN = 16;

function atomicWriteJson(file, value) {
  const dir = dirname(file);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

function iso(ms) {
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

export function validateMachineId(machineId) {
  return typeof machineId === 'string' && SAFE_ID_RE.test(machineId);
}

/** Bind only loopback or Tailscale addresses; never 0.0.0.0, LAN or public. */
export function isAllowedBindHost(host) {
  const h = String(host ?? '').trim().toLowerCase();
  if (h === '127.0.0.1' || h === 'localhost' || h === '::1' || h === '[::1]') return true;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (m) {
    const octets = m.slice(1).map(Number);
    if (octets.some((n) => n > 255)) return false;
    return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
  }
  return h.startsWith('fd7a:115c:a1e0:');
}

export function normalizeTokens(input) {
  const map = new Map();
  if (input instanceof Map) {
    for (const [id, token] of input.entries()) if (validateMachineId(id) && typeof token === 'string' && token.length >= MIN_TOKEN_LEN) map.set(id, token);
    return map;
  }
  if (!input || typeof input !== 'object') return map;
  const src = input.workers ?? input.tokens ?? input;
  for (const [id, token] of Object.entries(src)) {
    if (!validateMachineId(id)) continue;
    if (typeof token === 'string' && token.length >= MIN_TOKEN_LEN && token.length <= 512) map.set(id, token);
  }
  return map;
}

export function loadTokensFromEnv(env = process.env) {
  const file = env.AGENT_DECK_FACTORY_TOKENS_FILE;
  if (typeof file === 'string' && file.trim()) {
    return normalizeTokens(JSON.parse(readFileSync(file.trim(), 'utf8')));
  }
  const inline = env.AGENT_DECK_FACTORY_TOKENS;
  if (typeof inline === 'string' && inline.trim()) {
    return normalizeTokens(JSON.parse(inline));
  }
  return new Map();
}

function tokenDigest(token) {
  return createHash('sha256').update(String(token)).digest();
}

function tokenMatches(presented, expected) {
  if (typeof presented !== 'string' || typeof expected !== 'string') return false;
  return timingSafeEqual(tokenDigest(presented), tokenDigest(expected));
}

function bearer(req) {
  const h = req.headers.authorization;
  if (typeof h !== 'string') return null;
  const m = /^Bearer\s+(.+)$/i.exec(h.trim());
  return m ? m[1] : null;
}

function sendJson(res, status, value) {
  if (res.headersSent) return;
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function readJsonBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new FactoryError('body_too_large', 'request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (size === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return reject(new FactoryError('invalid_json', 'JSON object required'));
        resolve(parsed);
      } catch {
        reject(new FactoryError('invalid_json', 'invalid JSON body'));
      }
    });
    req.on('error', () => reject(new FactoryError('invalid_request', 'request failed')));
  });
}

export function createCoordinator(options = {}) {
  const clock = typeof options.now === 'function' ? options.now : () => Date.now();
  const leaseMs = Number.isFinite(options.leaseMs) ? Math.max(1000, options.leaseMs) : 10000;
  const offlineMs = Number.isFinite(options.offlineMs) ? Math.max(1000, options.offlineMs) : 5000;
  const stateFile = options.stateFile ?? null;
  const snapshotFile = options.snapshotFile ?? null;
  const factory = createFactory({
    machines: options.machines ?? DEFAULT_FLEET_MACHINES,
    now: clock,
    leaseMs,
    stateFile,
  });
  const workerState = new Map(); // machineId -> {lastSeenAt, lastHeartbeatAt, lastClaimAt, lastProgress, lastError}
  let lastSweepAt = null;

  function machineIds() {
    return new Set(factory.machines().map((m) => m.id));
  }

  function assertKnownMachine(machineId) {
    if (!validateMachineId(machineId) || !machineIds().has(machineId)) {
      throw new FactoryError('unknown_machine', `unknown machine: ${typeof machineId === 'string' ? machineId.slice(0, 64) : ''}`);
    }
  }

  function touch(machineId, patch = {}) {
    const prev = workerState.get(machineId) ?? {};
    const next = { ...prev };
    for (const [key, value] of Object.entries(patch)) {
      if (value !== undefined) next[key] = value;
    }
    workerState.set(machineId, next);
  }

  function buildSnapshot(at = clock()) {
    const snap = factory.snapshot(at);
    const leasesByJob = new Map(snap.leases.map((l) => [l.jobId, l]));
    const activeByMachine = new Map();
    for (const lease of snap.leases) activeByMachine.set(lease.holder, lease);

    const jobs = snap.jobs.map((j) => {
      const lease = leasesByJob.get(j.id) ?? null;
      const machineId = lease?.holder ?? j.lastMachineId ?? null;
      const startedAt = lease?.claimedAt ?? j.lastClaimedAt ?? null;
      const heartbeatAt = lease?.heartbeatAt ?? null;
      return {
        id: j.id,
        title: typeof j.payload?.title === 'string' ? redact(j.payload.title).slice(0, 120) : j.id,
        project: j.project,
        lane: j.lane,
        role: j.role,
        route: machineId ?? j.route ?? 'auto',
        routeRequested: j.route ?? 'auto',
        machineId,
        status: j.status,
        attempts: j.attempts,
        maxAttempts: j.maxAttempts,
        tokenBudget: j.tokenBudget,
        timeBudgetMs: j.timeBudgetMs,
        queuedAt: iso(j.createdAt),
        startedAt: iso(startedAt),
        heartbeatAt: iso(heartbeatAt),
        heartbeatAgeSec: heartbeatAt != null ? Math.max(0, Math.round((at - heartbeatAt) / 1000)) : null,
        leaseExpiresAt: iso(lease?.expiresAt),
        timeoutAt: lease ? iso(lease.claimedAt + j.timeBudgetMs) : null,
        finishedAt: iso(j.finishedAt),
        parkedReason: j.parkedReason ?? null,
        lastFailureReason: j.lastFailureReason ?? null,
        proofVerified: j.proof?.verified === true,
        proof: j.proof ? {
          command: j.proof.command,
          exitCode: j.proof.exitCode,
          verified: j.proof.verified,
          evidenceCount: j.proof.evidence?.length ?? 0,
          at: iso(j.proof.at),
        } : null,
        usage: j.usage ?? { tokens: 0, ms: 0, providerId: null },
        pendingLease: lease ? { fence: lease.fence, attempt: lease.attempt } : null,
      };
    });

    const machines = snap.machines.map((m) => {
      const ws = workerState.get(m.id) ?? null;
      const active = activeByMachine.get(m.id) ?? null;
      const recentAudit = [...snap.audit].reverse().find((a) => a.machineId === m.id && Number.isFinite(a.at));
      const lastSeenMs = ws?.lastSeenAt ?? recentAudit?.at ?? null;
      const ageMs = lastSeenMs != null ? Math.max(0, at - lastSeenMs) : null;
      const status = active ? 'active' : lastSeenMs == null ? 'never_seen' : ageMs <= offlineMs ? 'online' : 'offline';
      return {
        id: m.id,
        kind: m.kind,
        route: m.id,
        roles: m.roles,
        isolation: m.isolation,
        isolationVerified: m.isolationVerified === true,
        eligible: isWorkerEligible(m),
        enabled: m.enabled !== false,
        status,
        online: status === 'active' || status === 'online',
        currentJobId: active?.jobId ?? null,
        lastSeenAt: iso(lastSeenMs),
        lastHeartbeatAt: iso(ws?.lastHeartbeatAt ?? lastSeenMs),
        heartbeatAgeSec: ageMs == null ? null : Math.max(0, Math.round(ageMs / 1000)),
        lastProgress: ws?.lastProgress ?? null,
        lastError: ws?.lastError ?? null,
        doneJobs: jobs.filter((j) => j.machineId === m.id && j.status === 'done').length,
        notes: m.notes ?? '',
      };
    });

    return {
      fleetVersion: FLEET_SNAPSHOT_VERSION,
      coordinatorVersion: COORDINATOR_VERSION,
      factoryVersion: FACTORY_VERSION,
      generatedAt: iso(at),
      offlineMs,
      leaseMs,
      lastSweepAt: iso(lastSweepAt),
      counts: {
        jobs: jobs.length,
        queued: jobs.filter((j) => j.status === 'queued').length,
        running: jobs.filter((j) => j.status === 'running').length,
        done: jobs.filter((j) => j.status === 'done').length,
        parked: jobs.filter((j) => j.status === 'parked').length,
        onlineMachines: machines.filter((m) => m.online).length,
        activeMachines: machines.filter((m) => m.status === 'active').length,
      },
      machines,
      jobs: jobs.sort((a, b) => String(b.queuedAt ?? '').localeCompare(String(a.queuedAt ?? '')) || a.id.localeCompare(b.id)),
      recentAudit: snap.audit.slice(-30).map((a) => ({
        at: iso(a.at),
        type: a.type,
        jobId: a.jobId ?? null,
        machineId: a.machineId ?? null,
        attempt: a.attempt ?? null,
        reason: a.reason ?? null,
        code: a.code ?? null,
      })),
      usageToday: snap.usageToday,
    };
  }

  function writeSnapshot(at = clock()) {
    const snapshot = buildSnapshot(at);
    if (snapshotFile) atomicWriteJson(snapshotFile, snapshot);
    return snapshot;
  }

  function sweep(at = clock()) {
    const swept = factory.sweep(at);
    lastSweepAt = at;
    writeSnapshot(at);
    return swept;
  }

  function enqueueJob(rawJob) {
    const job = factory.enqueue(rawJob);
    writeSnapshot();
    return job;
  }

  function claimFor(machineId, at = clock()) {
    assertKnownMachine(machineId);
    touch(machineId, { lastSeenAt: at, lastError: null });
    factory.sweep(at);
    lastSweepAt = at;
    const result = factory.claim(machineId, at);
    if (result.ok) {
      touch(machineId, { lastClaimAt: at, lastHeartbeatAt: at, lastProgress: 'claimed' });
    }
    writeSnapshot(at);
    return result;
  }

  function heartbeatFor(machineId, body = {}, at = clock()) {
    assertKnownMachine(machineId);
    touch(machineId, {
      lastSeenAt: at,
      lastHeartbeatAt: at,
      lastProgress: typeof body.progress === 'string' ? redact(body.progress).slice(0, 80) : undefined,
    });
    if (!body.jobId) {
      writeSnapshot(at);
      return { ok: true, idle: true };
    }
    // Expire hard timeouts before accepting a heartbeat for a job that is over budget.
    const swept = factory.sweep(at);
    if (swept.length > 0) lastSweepAt = at;
    const result = factory.heartbeat(machineId, String(body.jobId), body.leaseToken, at);
    if (!result.ok) touch(machineId, { lastError: result.code });
    writeSnapshot(at);
    return result;
  }

  function completeFor(machineId, body = {}, at = clock()) {
    assertKnownMachine(machineId);
    touch(machineId, { lastSeenAt: at, lastHeartbeatAt: at });
    const swept = factory.sweep(at);
    if (swept.length > 0) lastSweepAt = at;
    const result = factory.complete(machineId, String(body.jobId ?? ''), body.leaseToken, body.proof, body.usage ?? {}, at);
    if (!result.ok) touch(machineId, { lastError: result.code });
    else touch(machineId, { lastProgress: result.status ?? 'completed', lastError: null });
    writeSnapshot(at);
    return result;
  }

  function failFor(machineId, body = {}, at = clock()) {
    assertKnownMachine(machineId);
    touch(machineId, { lastSeenAt: at, lastHeartbeatAt: at });
    factory.sweep(at);
    const result = factory.fail(machineId, String(body.jobId ?? ''), body.leaseToken, body.reason, at);
    if (result.ok) touch(machineId, { lastProgress: result.status === 'queued' ? 'requeued' : 'parked', lastError: null });
    else touch(machineId, { lastError: result.code });
    writeSnapshot(at);
    return result;
  }

  function snapshot(at = clock()) {
    return buildSnapshot(at);
  }

  return {
    factory,
    machineIds,
    enqueueJob,
    claimFor,
    heartbeatFor,
    completeFor,
    failFor,
    sweep,
    snapshot,
    writeSnapshot,
    stateFile,
    snapshotFile,
    leaseMs,
    offlineMs,
  };
}

export function createRequestHandler({ coordinator, tokens, now = () => Date.now() }) {
  if (!coordinator) throw new FactoryError('invalid_coordinator', 'coordinator required');
  const tokenMap = normalizeTokens(tokens);
  const anyTokenOk = (presented) => {
    for (const expected of tokenMap.values()) if (tokenMatches(presented, expected)) return true;
    return false;
  };
  const workerTokenOk = (machineId, presented) => tokenMap.has(machineId) && tokenMatches(presented, tokenMap.get(machineId));

  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const pathname = url.pathname;
    const method = req.method ?? 'GET';
    try {
      if (pathname === '/health') {
        if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed' } });
        return sendJson(res, 200, { status: 'ok', version: COORDINATOR_VERSION, now: iso(now()) });
      }
      if (pathname === '/version') {
        if (method !== 'GET' && method !== 'HEAD') return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed' } });
        return sendJson(res, 200, { coordinatorVersion: COORDINATOR_VERSION, factoryVersion: FACTORY_VERSION, fleetVersion: FLEET_SNAPSHOT_VERSION });
      }
      if (!pathname.startsWith('/api/')) return sendJson(res, 404, { ok: false, error: { code: 'not_found' } });

      const presented = bearer(req);
      if (pathname === '/api/fleet') {
        if (method !== 'GET') return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed' } });
        if (!anyTokenOk(presented)) return sendJson(res, 401, { ok: false, error: { code: 'unauthorized' } });
        return sendJson(res, 200, coordinator.snapshot(now()));
      }

      const workerRoutes = new Set([
        '/api/worker/claim',
        '/api/worker/heartbeat',
        '/api/worker/complete',
        '/api/worker/fail',
      ]);
      if (!workerRoutes.has(pathname)) return sendJson(res, 404, { ok: false, error: { code: 'not_found' } });
      if (method !== 'POST') return sendJson(res, 405, { ok: false, error: { code: 'method_not_allowed' } });

      const body = await readJsonBody(req);
      const machineId = typeof body.machineId === 'string' ? body.machineId : '';
      if (!validateMachineId(machineId)) return sendJson(res, 400, { ok: false, error: { code: 'invalid_machine_id' } });
      if (!workerTokenOk(machineId, presented)) return sendJson(res, 401, { ok: false, error: { code: 'unauthorized' } });

      const at = now();
      let result;
      if (pathname === '/api/worker/claim') result = coordinator.claimFor(machineId, at);
      else if (pathname === '/api/worker/heartbeat') result = coordinator.heartbeatFor(machineId, body, at);
      else if (pathname === '/api/worker/complete') result = coordinator.completeFor(machineId, body, at);
      else result = coordinator.failFor(machineId, body, at);
      return sendJson(res, 200, result);
    } catch (error) {
      // Redacted error envelope; never log or echo request bodies/tokens.
      return sendJson(res, 400, errorEnvelope(error));
    }
  };
}

/** Validate a machine route helper for callers that build jobs. */
export function normalizeJobRoute(route, knownMachineIds) {
  if (route == null || route === '' || route === 'auto') return 'auto';
  if (!validateMachineId(route)) throw new FactoryError('invalid_job', 'route must be auto or a safe machine id');
  if (knownMachineIds && !knownMachineIds.has(route)) throw new FactoryError('unknown_route', `unknown route: ${route}`);
  return route;
}

export async function startCoordinatorServer({
  coordinator,
  tokens,
  hosts = ['127.0.0.1'],
  port = 4320,
  now = () => Date.now(),
}) {
  const list = Array.isArray(hosts) ? hosts : [hosts];
  if (list.length === 0) throw new FactoryError('invalid_host', 'at least one bind host required');
  for (const host of list) {
    if (!isAllowedBindHost(host)) throw new FactoryError('invalid_host', `bind host not allowed: ${host}`);
  }
  const tokenMap = normalizeTokens(tokens);
  if (tokenMap.size === 0) throw new FactoryError('missing_tokens', 'worker tokens are required');
  const handler = createRequestHandler({ coordinator, tokens: tokenMap, now });
  const servers = [];
  try {
    for (const host of list) {
      const server = createServer((req, res) => { handler(req, res).catch(() => sendJson(res, 500, { ok: false, error: { code: 'internal_error' } })); });
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host === 'localhost' ? '127.0.0.1' : host, () => resolve());
      });
      servers.push(server);
    }
  } catch (error) {
    await Promise.all(servers.map((s) => new Promise((resolve) => s.close(() => resolve()))));
    throw error;
  }
  const addresses = servers.map((s) => {
    const a = s.address();
    return { host: typeof a === 'object' && a ? a.address : '127.0.0.1', port: typeof a === 'object' && a ? a.port : port };
  });
  return {
    servers,
    addresses,
    async close() {
      await Promise.all(servers.map((s) => new Promise((resolve) => s.close(() => resolve()))));
    },
  };
}

function envInt(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

export async function mainCli() {
  const stateFile = process.env.AGENT_DECK_FACTORY_STATE || join(homedir(), '.local', 'state', 'agent-deck-factory', 'factory-state.json');
  const snapshotFile = process.env.AGENT_DECK_FACTORY_SNAPSHOT || join(dirname(stateFile), 'factory-snapshot.json');
  const tokens = loadTokensFromEnv(process.env);
  if (tokens.size === 0) {
    console.error('Missing worker tokens: set AGENT_DECK_FACTORY_TOKENS_FILE (mode 600) or AGENT_DECK_FACTORY_TOKENS.');
    process.exit(1);
  }
  const hosts = (process.env.AGENT_DECK_FACTORY_HOSTS || '127.0.0.1').split(',').map((h) => h.trim()).filter(Boolean);
  const port = envInt('AGENT_DECK_FACTORY_PORT', 4320, 1, 65535);
  const coordinator = createCoordinator({
    stateFile,
    snapshotFile,
    leaseMs: envInt('AGENT_DECK_FACTORY_LEASE_MS', 10000, 1000, 3600000),
    offlineMs: envInt('AGENT_DECK_FACTORY_OFFLINE_MS', 5000, 1000, 3600000),
  });
  const server = await startCoordinatorServer({ coordinator, tokens, hosts, port });
  coordinator.writeSnapshot();
  const sweepMs = envInt('AGENT_DECK_FACTORY_SWEEP_MS', 1000, 250, 60000);
  const timer = setInterval(() => {
    try {
      coordinator.sweep();
    } catch {
      // keep the control plane alive; next tick retries
    }
  }, sweepMs);
  timer.unref();
  console.log(`Agent Deck factory coordinator ${COORDINATOR_VERSION} on ${server.addresses.map((a) => `${a.host}:${a.port}`).join(',')} machines=${coordinator.machineIds().size} state=${stateFile}`);
  const shutdown = async () => {
    clearInterval(timer);
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (isMain) {
  mainCli().catch((error) => {
    console.error(`coordinator failed: ${redact(error?.message || 'startup error')}`);
    process.exit(1);
  });
}
