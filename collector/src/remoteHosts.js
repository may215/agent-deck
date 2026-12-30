// Agent Deck collector — opt-in read-only remote host pull.
// Off unless a valid `remoteHosts` config is supplied. Only allowlisted
// endpoints are fetched (localhost, loopback, 100.64.0.0/10 tailnet, *.ts.net),
// never with embedded credentials, never following redirects. Tokens are read
// from the env var named by `tokenEnv` only and never stored in the snapshot.
export const REMOTE_TIMEOUT_MS = 1500;
export const REMOTE_MAX_ERROR_LEN = 200;

const SECRET_PATTERNS = [
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(ghp_[A-Za-z0-9]{20,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}\b/g,
  /\b(api[_-]?key|password|secret|token)\s*[:=]\s*\S+/gi,
  /\bBearer\s+[A-Za-z0-9._~+/-]{6,}=*/g,
  /(\bhttps?:\/\/)[^/\s:@]+:[^/\s@]+@/gi,
];

export function redact(text) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

export function redactRemoteError(text, maxLen = REMOTE_MAX_ERROR_LEN) {
  if (typeof text !== 'string') return '';
  let out = redact(text).replace(/\s+/g, ' ').trim();
  if (out.length > maxLen) out = out.slice(0, maxLen);
  return out;
}

const HOST_ID_RE = /^[a-z0-9][a-z0-9_-]{0,30}$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const TRANSPORT_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;
const KINDS = new Set(['mac', 'vps', 'ci']);
const TS_NET_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*\.ts\.net$/;
const CGNAT_RE = /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d{1,3}\.\d{1,3}$/;

function cleanName(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 80) return null;
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;
  return redact(trimmed);
}

function safeEndpointLabel(endpointUrl) {
  let url;
  try {
    url = new URL(endpointUrl);
  } catch {
    return 'invalid-url';
  }
  const host = url.host || '';
  if (!host) return 'invalid-url';
  const path = url.pathname && url.pathname !== '/' ? url.pathname.replace(/\/+$/, '') : '';
  const label = `${url.protocol}//${host}${path}`;
  return redactRemoteError(label, 200);
}

// Validates and normalizes the optional `remoteHosts` array. Invalid entries
// (bad id, bad name, missing endpoint) are dropped; duplicate ids keep the
// first entry. No token value is ever read or stored here — only the env var
// name (`tokenEnv`) is kept.
export function normalizeRemoteHosts(raw) {
  let list = [];
  if (Array.isArray(raw)) list = raw;
  else if (raw && typeof raw === 'object' && Array.isArray(raw.remoteHosts)) list = raw.remoteHosts;
  else if (raw && typeof raw === 'object' && Array.isArray(raw.hosts)) list = raw.hosts;

  const out = [];
  const seen = new Set();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const id = typeof entry.id === 'string' ? entry.id.trim() : '';
    if (!HOST_ID_RE.test(id) || seen.has(id)) continue;
    let name = id;
    if (entry.name !== undefined && entry.name !== null) {
      const cleaned = cleanName(entry.name);
      if (!cleaned) continue;
      name = cleaned;
    }
    const endpointUrl = typeof entry.endpointUrl === 'string' ? entry.endpointUrl.trim() : '';
    if (!endpointUrl || endpointUrl.length > 2048) continue;
    const tokenEnv = typeof entry.tokenEnv === 'string' && ENV_NAME_RE.test(entry.tokenEnv.trim())
      ? entry.tokenEnv.trim()
      : null;
    const kind = typeof entry.kind === 'string' && KINDS.has(entry.kind) ? entry.kind : 'vps';
    const transport = typeof entry.transport === 'string' && TRANSPORT_RE.test(entry.transport)
      ? entry.transport
      : 'remote-tailscale';
    seen.add(id);
    out.push({ id, name, endpointUrl, tokenEnv, kind, transport });
  }
  return out;
}

// Returns the parsed URL when the endpoint is safe to fetch, else null.
// Allowed: http(s) only, no embedded credentials, hostname is localhost,
// 127.0.0.1, ::1, 100.64.0.0/10 or *.ts.net.
export function isAllowedEndpoint(endpointUrl) {
  if (typeof endpointUrl !== 'string' || !endpointUrl.trim()) return null;
  let url;
  try {
    url = new URL(endpointUrl.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  const bare = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
  if (!bare) return null;
  if (bare === 'localhost' || bare === '127.0.0.1' || bare === '::1') return url;
  if (CGNAT_RE.test(bare)) {
    const parts = bare.split('.').map((p) => Number(p));
    if (parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) return url;
    return null;
  }
  if (TS_NET_RE.test(bare)) return url;
  return null;
}

function remoteCounts(data) {
  const cards = Array.isArray(data?.queue?.cards) ? data.queue.cards : [];
  const counts = { waiting: 0, running: 0, parked: 0, done: 0 };
  let statused = 0;
  for (const card of cards) {
    if (!card || typeof card !== 'object') continue;
    if (card.status === 'waiting') { counts.waiting += 1; statused += 1; }
    else if (card.status === 'running') { counts.running += 1; statused += 1; }
    else if (card.status === 'parked') { counts.parked += 1; statused += 1; }
    else if (card.status === 'done') { counts.done += 1; statused += 1; }
  }
  if (statused === 0) {
    const q = data?.queue?.counts;
    if (q && typeof q === 'object') {
      counts.waiting = Number(q.waiting) || 0;
      counts.running = Number(q.running) || 0;
      counts.parked = Number(q.parked) || 0;
      counts.done = Number(q.doneToday ?? q.done) || 0;
    }
  }
  return counts;
}

function heartbeatAgeSec(data, nowMs) {
  const sampled = typeof data?.sampledAt === 'string' ? Date.parse(data.sampledAt) : NaN;
  if (!Number.isFinite(sampled) || !Number.isFinite(nowMs)) return 0;
  return Math.max(0, Math.round((nowMs - sampled) / 1000));
}

function remoteCard(raw, hostId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = raw.id === undefined || raw.id === null ? '' : String(raw.id);
  if (!id) return null;
  const card = { ...raw, id, hostId };
  if (raw.title !== undefined && raw.title !== null) card.title = redact(String(raw.title));
  if (typeof raw.prompt === 'string') card.prompt = redact(raw.prompt);
  if (typeof raw.report === 'string') card.report = redact(raw.report);
  return card;
}

function remoteSession(raw, hostId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const id = raw.id === undefined || raw.id === null ? '' : String(raw.id);
  if (!id) return null;
  const session = { ...raw, id, hostId };
  if (typeof raw.title === 'string') session.title = redact(raw.title);
  return session;
}

function baseHost(host, endpointLabel, tokenConfigured) {
  return {
    id: host.id,
    name: host.name,
    kind: host.kind,
    transport: host.transport,
    endpointLabel,
    reachable: false,
    stale: true,
    opencodeVersion: null,
    lastHeartbeatAgeSec: null,
    tokenConfigured,
    queueWaiting: 0,
    queueRunning: 0,
    queueParked: 0,
    queueDone: 0,
  };
}

async function pullHost(host, { timeoutMs, fetchImpl, nowMs }) {
  const label = safeEndpointLabel(host.endpointUrl);
  const tokenValue = host.tokenEnv ? process.env[host.tokenEnv] : undefined;
  const tokenConfigured = typeof tokenValue === 'string' && tokenValue.length > 0;
  const entry = baseHost(host, label, tokenConfigured);
  const fail = (code, detail) => ({
    host: { ...entry, error: code, errorDetail: redactRemoteError(detail || code) },
    cards: [],
    sessions: [],
  });

  const allowed = isAllowedEndpoint(host.endpointUrl);
  if (!allowed) return fail('unsafe-endpoint', 'unsafe-endpoint');

  let target;
  try {
    target = new URL(allowed.href);
    target.pathname = `${target.pathname.replace(/\/+$/, '')}/api/snapshot`;
    target.search = '';
    target.hash = '';
  } catch {
    return fail('unsafe-endpoint', 'unsafe-endpoint');
  }

  const headers = { accept: 'application/json' };
  if (tokenConfigured) headers.authorization = `Bearer ${tokenValue}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  let res;
  try {
    res = await fetchImpl(target.href, {
      method: 'GET',
      headers,
      signal: controller.signal,
      redirect: 'error',
    });
  } catch (err) {
    clearTimeout(timer);
    if (controller.signal.aborted || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
      return fail('timeout', 'timeout');
    }
    return fail('unreachable', err?.message || 'unreachable');
  }
  if (!res || !res.ok) {
    clearTimeout(timer);
    const status = res && Number.isFinite(res.status) ? res.status : 0;
    return fail(`http-${status}`, `http-${status}`);
  }
  let data;
  try {
    const text = await res.text();
    data = JSON.parse(text);
  } catch (err) {
    clearTimeout(timer);
    if (controller.signal.aborted || err?.name === 'AbortError') return fail('timeout', 'timeout');
    return fail('invalid-json', err?.message || 'invalid-json');
  }
  clearTimeout(timer);
  const queue = data && typeof data === 'object' && !Array.isArray(data) ? data.queue : null;
  if (!queue || typeof queue !== 'object' || !Array.isArray(queue.cards)) {
    return fail('missing-queue', 'missing-queue');
  }
  const counts = remoteCounts(data);
  const version = typeof data.host?.opencodeVersion === 'string'
    ? data.host.opencodeVersion
    : (typeof data.opencodeVersion === 'string' ? data.opencodeVersion : null);
  const okHost = {
    ...entry,
    reachable: true,
    stale: false,
    opencodeVersion: version,
    lastHeartbeatAgeSec: heartbeatAgeSec(data, nowMs),
    queueWaiting: counts.waiting,
    queueRunning: counts.running,
    queueParked: counts.parked,
    queueDone: counts.done,
  };
  const cards = queue.cards.map((card) => remoteCard(card, host.id)).filter(Boolean);
  const sessionsRaw = Array.isArray(data.sessions) ? data.sessions : [];
  const sessions = sessionsRaw.map((session) => remoteSession(session, host.id)).filter(Boolean);
  return { host: okHost, cards, sessions };
}

// Pulls every normalized host in parallel. Returns one result per host:
// { host: HostNodeSummary-compatible entry, cards, sessions }. Never throws.
export async function collectRemoteHosts({ hosts = [], timeoutMs = REMOTE_TIMEOUT_MS, fetchImpl = globalThis.fetch, nowMs = Date.now() } = {}) {
  const list = Array.isArray(hosts) ? hosts : [];
  const limit = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0 ? Number(timeoutMs) : REMOTE_TIMEOUT_MS;
  return Promise.all(list.map((host) => pullHost(host, { timeoutMs: limit, fetchImpl, nowMs })));
}

export function normalizeRemoteTimeout(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : REMOTE_TIMEOUT_MS;
}
