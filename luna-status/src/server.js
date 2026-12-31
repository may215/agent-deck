// Luna status HTTP server — read-only, zero dependencies, fail-closed auth.
// GET only: /health, /version, /api/status, /api/reports (aliases /status, /reports).
// Binds ONLY to a Tailscale 100.64.0.0/10 address by default (or explicit
// loopback for local tests). Never 0.0.0.0/public, never Tailscale Funnel.
import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync, lstatSync } from 'node:fs';
import { networkInterfaces, homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  LUNA_STATUS_VERSION,
  DEFAULT_THRESHOLDS,
  collectStatus,
  collectReports,
} from './status.js';

export const VERSION = LUNA_STATUS_VERSION;
export const SERVICE_NAME = 'luna-status';

export function isTailscaleAddress(host) {
  if (typeof host !== 'string') return false;
  const h = host.trim();
  if (h.startsWith('fd7a:115c:a1e0:')) return true;
  const parts = h.split('.');
  if (parts.length !== 4 || !parts.every((p) => /^\d{1,3}$/.test(p))) return false;
  const nums = parts.map(Number);
  if (nums.some((n) => n < 0 || n > 255)) return false;
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

export function isLoopbackAddress(host) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}

export function isAllowedBindAddress(host) {
  return isLoopbackAddress(host) || isTailscaleAddress(host);
}

export function detectTailnetAddress() {
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      if (isTailscaleAddress(a.address)) return a.address;
    }
  }
  return null;
}

export function readTokenFile(tokenFile) {
  try {
    const st = lstatSync(tokenFile);
    if (st.isSymbolicLink() || !st.isFile()) return { ok: false, error: 'token_file_not_regular' };
    if ((st.mode & 0o077) !== 0) return { ok: false, error: 'token_file_permissions_too_open' };
    const token = readFileSync(tokenFile, 'utf8').trim();
    if (token.length < 24) return { ok: false, error: 'token_too_short' };
    return { ok: true, token };
  } catch {
    return { ok: false, error: 'token_file_missing_or_unreadable' };
  }
}

function digest(value) {
  return createHash('sha256').update(String(value), 'utf8').digest();
}

export function tokenMatches(authorizationHeader, expectedToken) {
  if (typeof authorizationHeader !== 'string') return false;
  const m = authorizationHeader.match(/^Bearer\s+(\S+)$/);
  if (!m) return false;
  const given = digest(m[1]);
  const expected = digest(expectedToken);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function parseMsEnv(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  if (!/^\d+$/.test(String(value).trim())) return fallback;
  const n = Number(String(value).trim());
  if (!Number.isSafeInteger(n) || n < min || n > max) return fallback;
  return n;
}

export function loadConfig(env = process.env) {
  const queueDir = env.LUNA_STATUS_QUEUE_DIR || join(homedir(), '.config/luna-opencode');
  const tokenFile = env.LUNA_STATUS_TOKEN_FILE || join(homedir(), '.config/luna-status/token');
  const explicitHost = typeof env.LUNA_STATUS_HOST === 'string' && env.LUNA_STATUS_HOST.trim()
    ? env.LUNA_STATUS_HOST.trim()
    : null;
  const host = explicitHost || detectTailnetAddress();
  if (!host) return { ok: false, error: 'no_tailnet_address' };
  if (!isAllowedBindAddress(host)) return { ok: false, error: 'bind_address_not_tailnet_or_loopback' };
  const portRaw = env.LUNA_STATUS_PORT === undefined || env.LUNA_STATUS_PORT === '' ? '8766' : String(env.LUNA_STATUS_PORT).trim();
  if (!/^\d+$/.test(portRaw)) return { ok: false, error: 'invalid_port' };
  const port = Number(portRaw);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) return { ok: false, error: 'invalid_port' };
  const thresholds = {
    heartbeatStallMs: parseMsEnv(env.LUNA_STATUS_HEARTBEAT_STALL_MS, DEFAULT_THRESHOLDS.heartbeatStallMs, 1000, 24 * 3600 * 1000),
    idlePendingMs: parseMsEnv(env.LUNA_STATUS_IDLE_PENDING_MS, DEFAULT_THRESHOLDS.idlePendingMs, 1000, 24 * 3600 * 1000),
    reportStaleMs: parseMsEnv(env.LUNA_STATUS_REPORT_STALE_MS, DEFAULT_THRESHOLDS.reportStaleMs, 1000, 7 * 24 * 3600 * 1000),
  };
  return { ok: true, config: { queueDir, tokenFile, host, port, thresholds } };
}

export function createLunaStatusServer(options = {}) {
  const env = options.env ?? process.env;
  const loaded = options.config
    ? { ok: true, config: { thresholds: DEFAULT_THRESHOLDS, ...options.config } }
    : loadConfig(env);
  if (!loaded.ok) throw new Error(loaded.error);
  const config = loaded.config;
  const tokenFile = config.tokenFile;
  let tokenState = readTokenFile(tokenFile);
  const getToken = () => {
    if (!tokenState.ok) tokenState = readTokenFile(tokenFile);
    return tokenState;
  };
  if (options.failFast !== false && !tokenState.ok) throw new Error(tokenState.error);
  const nowFn = typeof options.now === 'function' ? options.now : Date.now;
  const startedAt = Date.now();

  const send = (res, status, obj, extraHeaders = {}) => {
    const body = JSON.stringify(obj);
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders,
    });
    res.end(body);
  };

  const server = createServer((req, res) => {
    try {
      const auth = getToken();
      if (!auth.ok || !tokenMatches(req.headers.authorization, auth.token)) {
        return send(res, 401, { ok: false, error: 'unauthorized' }, { 'www-authenticate': 'Bearer realm="luna-status"' });
      }
      if (req.method !== 'GET') {
        return send(res, 405, { ok: false, error: 'method_not_allowed', readOnly: true, allow: ['GET'] }, { allow: 'GET' });
      }
      const url = new URL(req.url, 'http://luna-status.local');
      const pathName = url.pathname.replace(/\/+$/, '') || '/';
      const now = nowFn();
      if (pathName === '/health') {
        return send(res, 200, {
          ok: true,
          service: SERVICE_NAME,
          version: VERSION,
          readOnly: true,
          now: new Date(now).toISOString(),
          uptimeSec: Math.max(0, Math.round((Date.now() - startedAt) / 1000)),
        });
      }
      if (pathName === '/version') {
        return send(res, 200, { ok: true, name: SERVICE_NAME, version: VERSION, readOnly: true });
      }
      if (pathName === '/api/status' || pathName === '/status') {
        return send(res, 200, collectStatus({ queueDir: config.queueDir, now, thresholds: config.thresholds }));
      }
      if (pathName === '/api/reports' || pathName === '/reports') {
        const limitRaw = url.searchParams.get('limit');
        const limit = limitRaw !== null && /^\d+$/.test(limitRaw) ? Number(limitRaw) : 10;
        return send(res, 200, collectReports({ queueDir: config.queueDir, limit, now }));
      }
      return send(res, 404, { ok: false, error: 'not_found', readOnly: true });
    } catch {
      return send(res, 500, { ok: false, error: 'internal_error' });
    }
  });

  return {
    server,
    config,
    start() {
      return new Promise((resolve, reject) => {
        server.once('error', (err) => reject(new Error(typeof err?.code === 'string' ? err.code : 'listen_error')));
        server.listen(config.port, config.host, () => {
          const addr = server.address();
          const port = typeof addr === 'object' && addr ? addr.port : config.port;
          resolve({ host: config.host, port });
        });
      });
    },
    close() {
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  try {
    const loaded = loadConfig(process.env);
    if (!loaded.ok) throw new Error(loaded.error);
    const instance = createLunaStatusServer({ config: loaded.config });
    instance.start().then(({ host, port }) => {
      console.log(`${SERVICE_NAME} v${VERSION} listening on http://${host}:${port} (read-only, token auth)`);
    }).catch((err) => {
      console.error(`${SERVICE_NAME} failed to start: ${err.message}`);
      process.exit(1);
    });
    const shutdown = () => instance.close().then(() => process.exit(0));
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  } catch (err) {
    console.error(`${SERVICE_NAME} refused to start: ${err.message}`);
    process.exit(1);
  }
}
