// Agent Deck factory worker — zero-dependency, outbound-only, safe synthetic tasks.
//
// Runs on isolated Hetzner (dedicated user) and Dell (Docker container) workers.
// It polls the Mac coordinator, claims one job with an exclusive lease, sends
// heartbeats while working, executes a non-sensitive synthetic job with a real
// `node --test` verification receipt, and completes through the proof gate.
// On task failure/timeout it reports to the coordinator, which returns the job
// to the queue while attempts remain (or parks it after max attempts).

import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WORKER_VERSION = '1.0.0';
const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

function sleep(ms, signal) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolvePromise, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolvePromise();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function isAllowedCoordinatorUrl(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    if (url.username || url.password) return false;
    const h = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    if (h === '127.0.0.1' || h === 'localhost' || h === '::1') return true;
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
    if (m) {
      const o = m.slice(1).map(Number);
      if (o.some((n) => n > 255)) return false;
      return o[0] === 100 && o[1] >= 64 && o[1] <= 127;
    }
    return h.endsWith('.ts.net') || h.startsWith('fd7a:115c:a1e0:');
  } catch {
    return false;
  }
}

export function workerConfigFromEnv(env = process.env) {
  const coordinatorUrl = String(env.AGENT_DECK_COORDINATOR_URL ?? '').trim().replace(/\/+$/, '');
  const workerId = String(env.AGENT_DECK_WORKER_ID ?? '').trim();
  const token = String(env.AGENT_DECK_WORKER_TOKEN ?? '');
  if (!isAllowedCoordinatorUrl(coordinatorUrl)) throw new Error('invalid_coordinator_url: loopback or Tailscale only, no credentials');
  if (!SAFE_ID_RE.test(workerId)) throw new Error('invalid_worker_id');
  if (token.length < 16) throw new Error('missing_worker_token');
  const int = (name, fallback, min, max) => {
    const n = Number(env[name]);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.floor(n))) : fallback;
  };
  return {
    coordinatorUrl,
    workerId,
    token,
    pollMs: int('AGENT_DECK_WORKER_POLL_MS', 1000, 100, 60000),
    heartbeatMs: int('AGENT_DECK_WORKER_HEARTBEAT_MS', 1500, 250, 60000),
    maxRunMs: int('AGENT_DECK_WORKER_MAX_RUN_MS', 30000, 500, 600000),
  };
}

async function postJson(config, path, body, timeoutMs = 5000) {
  try {
    const response = await fetch(`${config.coordinatorUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${config.token}` },
      body: JSON.stringify({ machineId: config.workerId, ...body }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let json = null;
    try { json = await response.json(); } catch {}
    if (!response.ok) return { ok: false, code: json?.error?.code || `http_${response.status}` };
    return json && typeof json === 'object' ? json : { ok: false, code: 'bad_response' };
  } catch {
    return { ok: false, code: 'coordinator_unreachable' };
  }
}

export function syntheticDigest(seed, iterations) {
  let h = String(seed);
  for (let i = 0; i < iterations; i++) h = createHash('sha256').update(h).digest('hex');
  return h;
}

function normalizeSyntheticPayload(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const rawIterations = Number(p.iterations);
  const iterations = Number.isFinite(rawIterations) ? Math.min(50000, Math.max(100, Math.floor(rawIterations))) : 2000;
  const seed = typeof p.seed === 'string' && /^[a-zA-Z0-9._-]{1,64}$/.test(p.seed) ? p.seed : 'agent-deck';
  const delayMs = Number.isFinite(Number(p.delayMs)) ? Math.min(10000, Math.max(0, Math.floor(Number(p.delayMs)))) : 0;
  const slowFirstAttemptMs = Number.isFinite(Number(p.slowFirstAttemptMs)) ? Math.min(30000, Math.max(0, Math.floor(Number(p.slowFirstAttemptMs)))) : 0;
  return {
    title: typeof p.title === 'string' ? p.title.slice(0, 80) : 'synthetic sha-chain',
    iterations,
    seed,
    delayMs,
    slowFirstAttemptMs,
    failFirstAttempt: p.failFirstAttempt === true,
  };
}

function testSource({ iterations, seed, expected, failFirstAttempt, delayMs }) {
  const expectedValue = failFirstAttempt ? '0'.repeat(64) : expected;
  return `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport {createHash} from 'node:crypto';\nconst ITERATIONS = ${iterations};\nconst SEED = ${JSON.stringify(seed)};\nconst EXPECTED = ${JSON.stringify(expectedValue)};\nconst DELAY_MS = ${delayMs};\nlet value = SEED;\nfor (let i = 0; i < ITERATIONS; i++) value = createHash('sha256').update(value).digest('hex');\ntest('synthetic sha-chain matches expected digest', async () => {\n  if (DELAY_MS > 0) await new Promise((r) => setTimeout(r, DELAY_MS));\n  assert.equal(value, EXPECTED);\n});\n`;
}

function runTest(workDir, timeoutMs, signal) {
  return new Promise((resolvePromise) => {
    execFile(process.execPath, ['--test', '--test-reporter=tap', 'task.test.mjs'], {
      cwd: workDir,
      timeout: timeoutMs,
      signal,
      maxBuffer: 1024 * 1024,
      env: { PATH: process.env.PATH ?? '/usr/local/bin:/usr/bin:/bin', HOME: workDir, TMPDIR: workDir },
    }, (error, stdout, stderr) => {
      const code = typeof error?.code === 'number' ? error.code : error ? 1 : 0;
      const output = `${stdout ?? ''}\n${stderr ?? ''}`;
      const passMatch = /^# pass (\d+)/m.exec(output);
      const failMatch = /^# fail (\d+)/m.exec(output);
      resolvePromise({
        exitCode: code,
        killed: Boolean(error?.killed),
        pass: passMatch ? Number(passMatch[1]) : 0,
        fail: failMatch ? Number(failMatch[1]) : 0,
        parsed: Boolean(passMatch && failMatch),
      });
    });
  });
}

/**
 * Run one claimed job. Returns {action, ...}; never includes the lease token
 * in returned metadata or logs.
 */
export async function executeJob(config, job, leaseToken, deps = {}) {
  const attempt = Number.isFinite(job.attempt) ? job.attempt : Number.isFinite(job.attempts) ? job.attempts : 1;
  const payload = normalizeSyntheticPayload(job.payload);
  const startedAt = Date.now();
  const jobBudgetMs = Math.min(Number.isFinite(job.timeBudgetMs) ? job.timeBudgetMs : config.maxRunMs, config.maxRunMs);
  const controller = new AbortController();
  let leaseLost = false;
  let timedOut = false;
  let hbTimer = null;
  let stopped = false;
  const abort = () => { try { controller.abort(); } catch {} };

  const heartbeatOnce = async () => {
    if (stopped) return;
    const hb = await postJson(config, '/api/worker/heartbeat', { jobId: job.id, leaseToken, progress: 'running' }, 4000);
    if (stopped) return;
    if (!hb.ok) {
      leaseLost = true;
      abort();
      return;
    }
    hbTimer = setTimeout(heartbeatOnce, config.heartbeatMs);
  };
  hbTimer = setTimeout(heartbeatOnce, config.heartbeatMs);

  const deadlineTimer = setTimeout(() => {
    timedOut = true;
    abort();
  }, Math.max(1, jobBudgetMs - 150));
  deadlineTimer.unref?.();

  const fail = async (reason) => {
    if (leaseLost) return { action: 'lease_lost' };
    const res = await postJson(config, '/api/worker/fail', { jobId: job.id, leaseToken, reason });
    return { action: res.ok ? (res.status === 'queued' ? 'requeued' : 'parked') : 'fail_rejected', code: res.code ?? null, reason };
  };

  const workDir = mkdtempSync(join(tmpdir(), 'agent-deck-job-'));
  try {
    const slowMs = attempt === 1 ? payload.slowFirstAttemptMs : 0;
    if (slowMs > 0) {
      await sleep(slowMs, controller.signal);
    }
    if (controller.signal.aborted) {
      if (leaseLost) return { action: 'lease_lost' };
      if (timedOut) return await fail('worker_timeout');
      return { action: 'aborted' };
    }

    const expected = syntheticDigest(payload.seed, payload.iterations);
    const source = testSource({
      iterations: payload.iterations,
      seed: payload.seed,
      expected,
      failFirstAttempt: attempt === 1 && payload.failFirstAttempt,
      delayMs: payload.delayMs,
    });
    writeFileSync(join(workDir, 'task.test.mjs'), source);

    const testTimeout = Math.max(200, jobBudgetMs - (Date.now() - startedAt) - 100);
    const result = await runTest(workDir, testTimeout, controller.signal);
    if (controller.signal.aborted) {
      if (leaseLost) return { action: 'lease_lost' };
      if (timedOut || result.killed) return await fail('worker_timeout');
      return { action: 'aborted' };
    }
    if (result.exitCode !== 0 || result.fail > 0 || result.pass === 0 || !result.parsed) {
      return await fail(`verification_failed:exit_${result.exitCode}`);
    }

    const finishedAt = Date.now();
    const evidenceDir = join(workDir, 'evidence');
    if (!existsSync(evidenceDir)) mkdirSync(evidenceDir, { recursive: true });
    const evidenceFile = join(evidenceDir, 'result.json');
    const artifact = {
      jobId: job.id,
      machineId: config.workerId,
      attempt,
      kind: 'synthetic-sha-chain',
      iterations: payload.iterations,
      digest: expected,
      testCounts: { pass: result.pass, fail: result.fail },
      durationMs: finishedAt - startedAt,
    };
    writeFileSync(evidenceFile, JSON.stringify(artifact, null, 2) + '\n');
    const sha256 = createHash('sha256').update(JSON.stringify(artifact, null, 2) + '\n').digest('hex');
    const proof = {
      jobId: job.id,
      machineId: config.workerId,
      leaseToken,
      command: 'node --test task.test.mjs',
      exitCode: 0,
      startedAt,
      finishedAt,
      evidence: [{ path: 'evidence/result.json', sha256 }],
      testCounts: { pass: result.pass, fail: result.fail },
    };
    const completed = await postJson(config, '/api/worker/complete', {
      jobId: job.id,
      leaseToken,
      proof,
      usage: { tokens: 0, ms: finishedAt - startedAt, providerId: null },
    });
    if (completed.ok) return { action: 'done', status: completed.status, attempts: attempt, durationMs: finishedAt - startedAt };
    if (['no_active_lease', 'bad_lease_token', 'not_lease_holder', 'lease_expired'].includes(completed.code)) return { action: 'lease_lost', code: completed.code };
    return await fail(`complete_rejected:${completed.code || 'unknown'}`);
  } catch (error) {
    if (leaseLost) return { action: 'lease_lost' };
    if (timedOut || controller.signal.aborted) return await fail('worker_timeout');
    return await fail('worker_error');
  } finally {
    stopped = true;
    clearTimeout(hbTimer);
    clearTimeout(deadlineTimer);
    try { rmSync(workDir, { recursive: true, force: true }); } catch {}
  }
}

export async function claimOnce(config) {
  return postJson(config, '/api/worker/claim', {}, 6000);
}

export async function runWorker(config, { signal, log = console.log, deps = {} } = {}) {
  let lastIdle = false;
  let lastError = null;
  while (!signal?.aborted) {
    const claim = await claimOnce(config);
    if (signal?.aborted) break;
    if (claim.ok && claim.job) {
      lastIdle = false;
      lastError = null;
      log(`[worker ${config.workerId}] claimed ${claim.job.id} attempt=${claim.job.attempts}/${claim.job.maxAttempts} route=${claim.job.route}`);
      const result = await executeJob(config, claim.job, claim.leaseToken, deps);
      log(`[worker ${config.workerId}] job ${claim.job.id} -> ${result.action}${result.status ? ` (${result.status})` : ''}${result.attempts ? ` attempt=${result.attempts}` : ''}${result.code ? ` code=${result.code}` : ''}`);
      continue;
    }
    if (!claim.ok && claim.code !== 'no_eligible_job') {
      if (lastError !== claim.code) log(`[worker ${config.workerId}] claim error: ${claim.code}`);
      lastError = claim.code;
      await sleep(Math.min(5000, config.pollMs * 2), signal).catch(() => {});
      continue;
    }
    if (!lastIdle) log(`[worker ${config.workerId}] online, waiting for jobs`);
    lastIdle = true;
    await sleep(config.pollMs, signal).catch(() => {});
  }
}

export async function mainCli() {
  let config;
  try {
    config = workerConfigFromEnv(process.env);
  } catch (error) {
    console.error(`[worker] config error: ${error.message}`);
    process.exit(1);
  }
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  console.log(`[worker ${config.workerId}] ${WORKER_VERSION} starting; coordinator=${new URL(config.coordinatorUrl).host}`);
  await runWorker(config, { signal: controller.signal });
  console.log(`[worker ${config.workerId}] stopped`);
}

const isMain = process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
if (isMain) {
  mainCli().catch((error) => {
    console.error(`[worker] fatal: ${error?.message || 'unknown'}`);
    process.exit(1);
  });
}
