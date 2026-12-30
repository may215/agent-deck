// Agent Deck collector-lite HTTP server — zero dependencies, env-only config.
// Loopback or Tailscale bind only; optional Bearer token for /api/*; Shabbat
// guard answers 503 / SSE `paused` while guarded (process stays alive).
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
  collectSnapshot,
  normalizeProjects,
  COLLECTOR_LITE_VERSION,
} from './collector.js';
import {
  evaluateGuard,
  normalizeHolidays,
  parseGuardFlag,
} from './guard.js';

export const VERSION = COLLECTOR_LITE_VERSION;
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 4312;
export const DEFAULT_POLL_MS = 5000;
export const MAX_SSE_CLIENTS = 32;

const TS_NET_HOST_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.ts\.net$/;

const HOST_NAME_RE = /^[a-z0-9]([a-z0-9.-]{0,251}[a-z0-9])?$/i;

function cleanHost(host) {
  if (typeof host !== 'string') return '';
  let out = host.trim().toLowerCase();
  if (out.startsWith('[') && out.endsWith(']')) out = out.slice(1, -1);
  return out;
}

export function isLoopbackHost(host) {
  const h = cleanHost(host);
  return h === '127.0.0.1' || h === 'localhost' || h === '::1';
}

export function isTailscaleHost(host) {
  const h = cleanHost(host);
  if (!h || h.includes('%')) return false;
  if (h.startsWith('fd7a:115c:a1e0:')) return true;
  const parts = h.split('.');
  if (parts.length !== 4) return false;
  if (!parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return false;
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

export function isAllowedBindHost(host) {
  return isLoopbackHost(host) || isTailscaleHost(host);
}

function parseHostHeader(hostHeader) {
  if (typeof hostHeader !== 'string') return null;
  const raw = hostHeader.trim().toLowerCase();
  if (!raw) return null;
  if (raw.startsWith('[')) {
    const end = raw.indexOf(']');
    if (end < 0) return null;
    const host = raw.slice(1, end);
    const rest = raw.slice(end + 1);
    if (rest) {
      if (!/^:\d{1,5}$/.test(rest)) return null;
      const port = Number(rest.slice(1));
      if (port > 65535) return null;
    }
    return host || null;
  }
  const colons = (raw.match(/:/g) || []).length;
  if (colons === 1) {
    const [host, portText] = raw.split(':');
    if (!/^\d{1,5}$/.test(portText)) return null;
    if (Number(portText) > 65535) return null;
    return host || null;
  }
  if (colons > 1) return raw; // unbracketed IPv6 literal (no port)
  return raw;
}

// DNS-rebinding protection: loopback names are always accepted; a Tailscale
// bind additionally accepts its canonical Tailscale IP and *.ts.net names.
export function isAllowedHostHeader(hostHeader, bindHost) {
  const host = parseHostHeader(hostHeader);
  if (!host) return false;
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
  if (!isTailscaleHost(bindHost)) return false;
  const bind = cleanHost(bindHost);
  if (host === bind) return true;
  return TS_NET_HOST_RE.test(host);
}

function parseInteger(value, fallback, min, max, error) {
  if (value === undefined || value === null || value === '') return { ok: true, value: fallback };
  const text = typeof value === 'number' ? String(value) : typeof value === 'string' ? value.trim() : '';
  if (!/^\d+$/.test(text)) return { ok: false, error };
  const num = Number(text);
  if (!Number.isSafeInteger(num) || num < min || num > max) return { ok: false, error };
  return { ok: true, value: num };
}

function parseSilentMinutes(value) {
  if (value === undefined || value === null || value === '') return 20;
  if (!/^\d+$/.test(String(value).trim())) return 20;
  const num = Number(String(value).trim());
  return Number.isSafeInteger(num) && num >= 0 && num <= 10080 ? num : 20;
}

export function normalizeConfig(raw = {}) {
  const dataDir = typeof raw.dataDir === 'string' && raw.dataDir.trim() ? raw.dataDir : null;
  if (!dataDir) return { ok: false, error: 'missing AGENT_DECK_DATA_DIR' };

  const host = raw.host === undefined || raw.host === null || raw.host === ''
    ? DEFAULT_HOST
    : String(raw.host).trim();
  if (!isAllowedBindHost(host)) {
    return { ok: false, error: 'invalid AGENT_DECK_HOST: only loopback or Tailscale allowed' };
  }

  const token = typeof raw.token === 'string' && raw.token.length > 0 ? raw.token : undefined;
  if (isTailscaleHost(host) && !token) {
    return { ok: false, error: 'Tailscale bind requires AGENT_DECK_TOKEN' };
  }

  const port = parseInteger(raw.port, DEFAULT_PORT, 0, 65535, 'invalid AGENT_DECK_PORT');
  if (!port.ok) return port;
  const pollMs = parseInteger(raw.pollMs, DEFAULT_POLL_MS, 10, 3600000, 'invalid AGENT_DECK_POLL_MS');
  if (!pollMs.ok) return pollMs;

  let guardEnabled = true;
  if (raw.guardEnabled !== undefined) {
    if (typeof raw.guardEnabled !== 'boolean') return { ok: false, error: 'invalid AGENT_DECK_SHABBAT_GUARD' };
    guardEnabled = raw.guardEnabled;
  }

  return {
    ok: true,
    config: {
      dataDir,
      host,
      port: port.value,
      pollMs: pollMs.value,
      token,
      projects: normalizeProjects(raw.projects),
      guardEnabled,
      holidays: normalizeHolidays(raw.holidays),
      silentMinutes: parseSilentMinutes(raw.silentMinutes),
    },
  };
}

export function loadConfig(env = process.env) {
  const guard = parseGuardFlag(env.AGENT_DECK_SHABBAT_GUARD);
  if (!guard.ok) return { ok: false, error: 'invalid AGENT_DECK_SHABBAT_GUARD' };
  return normalizeConfig({
    dataDir: env.AGENT_DECK_DATA_DIR,
    host: env.AGENT_DECK_HOST,
    port: env.AGENT_DECK_PORT,
    pollMs: env.AGENT_DECK_POLL_MS,
    token: env.AGENT_DECK_TOKEN,
    projects: normalizeProjects(env.AGENT_DECK_PROJECTS),
    guardEnabled: guard.enabled,
    holidays: normalizeHolidays(env.AGENT_DECK_HOLIDAYS),
    silentMinutes: parseSilentMinutes(env.AGENT_DECK_SILENT_MINUTES),
  });
}

function nowFnOf(now) {
  if (typeof now === 'function') {
    return () => {
      const value = now();
      if (value instanceof Date && Number.isFinite(value.getTime())) return value;
      if (typeof value === 'number' && Number.isFinite(value)) return new Date(value);
      return new Date();
    };
  }
  if (now instanceof Date && Number.isFinite(now.getTime())) {
    const fixed = now.getTime();
    return () => new Date(fixed);
  }
  if (typeof now === 'number' && Number.isFinite(now)) {
    return () => new Date(now);
  }
  return () => new Date();
}

function sendJson(res, status, body) {
  if (res.headersSent) return;
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

function tokenMatches(authHeader, token) {
  if (!token) return true;
  if (typeof authHeader !== 'string') return false;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const given = createHash('sha256').update(match[1]).digest();
  const expected = createHash('sha256').update(token).digest();
  return timingSafeEqual(given, expected);
}

function stableStringify(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export function snapshotSignature(snapshot) {
  const strip = (value, depth = 0) => {
    if (value === null || typeof value !== 'object') return value;
    if (depth > 12) return null;
    if (Array.isArray(value)) return value.map((item) => strip(item, depth + 1));
    const out = {};
    for (const key of Object.keys(value)) {
      if (key === 'sampledAt' || key === 'heartbeat') continue;
      out[key] = strip(value[key], depth + 1);
    }
    return out;
  };
  return stableStringify(strip(snapshot));
}

export function createCollectorServer({ config, now, collect } = {}) {
  const normalized = normalizeConfig(config && typeof config === 'object' ? config : {});
  if (!normalized.ok) throw new Error(normalized.error);
  const cfg = normalized.config;
  const nowFn = nowFnOf(now);
  const collectFn = typeof collect === 'function'
    ? collect
    : () => collectSnapshot({
      dataDir: cfg.dataDir,
      projects: cfg.projects,
      silentMinutes: cfg.silentMinutes,
      now: nowFn(),
      guardEnabled: cfg.guardEnabled,
      holidays: cfg.holidays,
      token: cfg.token,
      extraSecrets: cfg.token ? [cfg.token] : [],
    });

  const startedAt = nowFn().getTime();
  let lastHeartbeatAt = new Date(startedAt).toISOString();
  let lastCollectionAt = null;
  let lastSnapshot = null;
  let lastSignature = null;
  const sseClients = new Set();
  let timer = null;
  let closed = false;
  let ticking = false;
  let collectQueue = Promise.resolve();

  // All collection runs and post-collect state updates are serialized through
  // one promise chain so lastSignature/lastSnapshot never interleave.
  const enqueueCollect = (job) => {
    const run = collectQueue.then(job, job);
    collectQueue = run.then(() => {}, () => {});
    return run;
  };

  const currentGuard = () => evaluateGuard({
    now: nowFn(),
    enabled: cfg.guardEnabled,
    holidays: cfg.holidays,
  });

  const dropClient = (res) => {
    sseClients.delete(res);
    try {
      if (typeof res.destroy === 'function') res.destroy();
    } catch {
      // ignore
    }
    try {
      res.end();
    } catch {
      // ignore
    }
  };

  const writeClient = (res, chunk) => {
    try {
      const ok = res.write(chunk);
      if (ok === false) {
        dropClient(res);
        return false;
      }
      return true;
    } catch {
      dropClient(res);
      return false;
    }
  };

  const broadcast = (chunk) => {
    for (const res of [...sseClients]) writeClient(res, chunk);
  };

  const endPausedClients = (guard, current) => {
    if (sseClients.size === 0) return;
    const payload = JSON.stringify({
      error: 'paused',
      reason: guard.reason,
      guard,
      sampledAt: current.toISOString(),
    });
    for (const res of [...sseClients]) {
      const kept = writeClient(res, `event: paused\ndata: ${payload}\n\n`);
      if (kept && sseClients.has(res)) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.delete(res);
    }
  };

  const tick = async () => {
    if (closed || ticking) return;
    const current = nowFn();
    lastHeartbeatAt = current.toISOString();
    const guard = evaluateGuard({ now: current, enabled: cfg.guardEnabled, holidays: cfg.holidays });
    if (guard.paused) {
      endPausedClients(guard, current);
      return;
    }
    if (sseClients.size === 0) return;
    ticking = true;
    try {
      await enqueueCollect(async () => {
        const snapshot = await collectFn();
        lastCollectionAt = nowFn().toISOString();
        const signature = snapshotSignature(snapshot);
        if (signature !== lastSignature) {
          lastSignature = signature;
          lastSnapshot = snapshot;
          broadcast(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
        } else {
          broadcast(': keepalive\n\n');
        }
      });
    } catch {
      // never log paths/tokens; keep previous snapshot and heartbeat going
    } finally {
      ticking = false;
    }
  };

  async function handleRequest(req, res) {
    if (closed) return;
    const method = req.method || 'GET';
    let pathname = '/';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = '/';
    }

    if (!isAllowedHostHeader(req.headers.host, cfg.host)) {
      sendJson(res, 403, { error: 'invalid host' });
      return;
    }

    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (pathname === '/api/stream' && method === 'HEAD') {
      sendJson(res, 405, { error: 'method not allowed' });
      return;
    }

    if (pathname === '/health') {
      const current = nowFn();
      lastHeartbeatAt = current.toISOString();
      const guard = currentGuard();
      sendJson(res, 200, {
        status: guard.paused ? 'paused' : 'ok',
        heartbeatAt: lastHeartbeatAt,
        lastCollectionAt,
        uptimeSec: Math.max(0, Math.floor((current.getTime() - startedAt) / 1000)),
        guard,
        version: VERSION,
      });
      return;
    }

    if (pathname === '/version') {
      sendJson(res, 200, { name: 'agent-deck-collector-lite', version: VERSION });
      return;
    }

    if (pathname === '/api/snapshot' || pathname === '/api/stream') {
      if (!tokenMatches(req.headers.authorization, cfg.token)) {
        sendJson(res, 401, { error: 'unauthorized' });
        return;
      }
      const current = nowFn();
      lastHeartbeatAt = current.toISOString();
      const guard = evaluateGuard({ now: current, enabled: cfg.guardEnabled, holidays: cfg.holidays });
      if (guard.paused) {
        sendJson(res, 503, { error: 'paused', reason: guard.reason, guard });
        return;
      }

      if (pathname === '/api/snapshot') {
        let snapshot;
        try {
          snapshot = await enqueueCollect(async () => {
            const collected = await collectFn();
            lastCollectionAt = nowFn().toISOString();
            const signature = snapshotSignature(collected);
            if (signature !== lastSignature) {
              lastSignature = signature;
              lastSnapshot = collected;
              broadcast(`event: snapshot\ndata: ${JSON.stringify(collected)}\n\n`);
            } else {
              lastSnapshot = collected;
            }
            return collected;
          });
        } catch {
          sendJson(res, 500, { error: 'collection failed' });
          return;
        }
        sendJson(res, 200, snapshot);
        return;
      }

      // /api/stream (SSE)
      if (sseClients.size >= MAX_SSE_CLIENTS) {
        sendJson(res, 503, { error: 'too many streams' });
        return;
      }
      let streamResult;
      try {
        streamResult = await enqueueCollect(async () => {
          const collected = await collectFn();
          lastCollectionAt = nowFn().toISOString();
          const collectedSignature = snapshotSignature(collected);
          const payload = `event: snapshot\ndata: ${JSON.stringify(collected)}\n\n`;
          // A newly connecting client refreshes the snapshot: if existing
          // clients are connected and the snapshot changed since lastSignature,
          // broadcast to them before adding this client so nobody misses it.
          if (sseClients.size > 0 && collectedSignature !== lastSignature) {
            broadcast(payload);
          }
          lastSignature = collectedSignature;
          lastSnapshot = collected;
          return { snapshot: collected, payload };
        });
      } catch {
        sendJson(res, 500, { error: 'collection failed' });
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write(streamResult.payload);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    sendJson(res, 404, { error: 'not found' });
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch(() => {
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
      else {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
    });
  });

  function listen() {
    return new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off('listening', onListening);
        reject(err);
      };
      const onListening = () => {
        server.off('error', onError);
        if (!closed) {
          timer = setInterval(() => {
            tick().catch(() => {});
          }, cfg.pollMs);
          if (typeof timer.unref === 'function') timer.unref();
        }
        const address = server.address();
        const actualPort = address && typeof address === 'object' ? address.port : cfg.port;
        resolve({ host: cfg.host, port: actualPort });
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(cfg.port, cfg.host);
    });
  }

  function close() {
    closed = true;
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    for (const res of [...sseClients]) {
      try {
        res.end();
      } catch {
        // ignore
      }
    }
    sseClients.clear();
    return new Promise((resolve) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close(() => resolve());
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    });
  }

  return {
    server,
    listen,
    close,
    config: cfg,
    getState: () => ({ lastHeartbeatAt, lastCollectionAt, lastSnapshot, sseClients: sseClients.size }),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const loaded = loadConfig(process.env);
  if (!loaded.ok) {
    console.error(`collector-lite config error: ${loaded.error}`);
    process.exit(1);
  }
  let instance;
  try {
    instance = createCollectorServer({ config: loaded.config });
  } catch (err) {
    const message = err && typeof err.message === 'string' ? err.message : 'invalid configuration';
    console.error(`collector-lite config error: ${/^[a-z0-9_ ]+$/i.test(message) ? message : 'invalid configuration'}`);
    process.exit(1);
  }
  instance.listen().then(({ host, port }) => {
    const shownHost = host.includes(':') ? `[${host}]` : host;
    console.log(`collector-lite listening on http://${shownHost}:${port}`);
  }).catch((err) => {
    const code = err && typeof err.code === 'string' && /^[A-Z0-9_]+$/.test(err.code) ? err.code : 'listen error';
    console.error(`collector-lite failed to start: ${code}`);
    process.exit(1);
  });
  const shutdown = () => {
    instance.close().finally(() => process.exit(0));
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
