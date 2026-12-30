// Agent Deck collector server — binds 127.0.0.1 by default, read-only.
// GET /health, /version, /api/snapshot, /api/stream (SSE), /api/events.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { collectSnapshot, normalizeLanes, normalizeRemoteHosts, readProgressEvents, COLLECTOR_VERSION, CONTRACT_VERSION } from './collector.js';

const host = process.env.AGENT_DECK_HOST ?? '127.0.0.1';
const port = Number(process.env.AGENT_DECK_PORT ?? 4311);
const queueDir = process.env.AGENT_DECK_QUEUE_DIR ?? process.cwd();
const statusFile = process.env.AGENT_DECK_STATUS_FILE ?? null;
const token = process.env.AGENT_DECK_TOKEN ?? null;
const pollMs = Number(process.env.AGENT_DECK_POLL_MS ?? 5000);

function envClampedInt(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

// Immediate progress push: watch the bridge event log at a short interval
// (default 250ms, 50..60000) only while SSE clients exist. SSE heartbeat
// (default 15000ms) keeps idle streams detectable.
const eventWatchMs = envClampedInt('AGENT_DECK_EVENT_WATCH_MS', 250, 50, 60000);
const sseHeartbeatMs = envClampedInt('AGENT_DECK_SSE_HEARTBEAT_MS', 15000, 50, 3600000);

// Optional lane configuration: AGENT_DECK_LANES (JSON array/object) or
// AGENT_DECK_LANES_FILE (path to a JSON file). Invalid config falls back to
// the default main/side lanes; raw config values are never logged.
function loadLaneConfig() {
  const inline = process.env.AGENT_DECK_LANES;
  if (typeof inline === 'string' && inline.trim()) {
    try {
      return JSON.parse(inline);
    } catch {
      return undefined;
    }
  }
  const file = process.env.AGENT_DECK_LANES_FILE;
  if (typeof file === 'string' && file.trim()) {
    try {
      return JSON.parse(readFileSync(file.trim(), 'utf8'));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

const lanes = normalizeLanes(loadLaneConfig());

// Optional remote host pull: AGENT_DECK_REMOTE_HOSTS is either an inline JSON
// array/object or a path to a JSON file. Off by default; invalid config means
// no remote pull. Raw config (may reference env var names) is never logged.
function loadRemoteHostsConfig() {
  const raw = process.env.AGENT_DECK_REMOTE_HOSTS;
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  const value = raw.trim();
  const pick = (parsed) => {
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object') {
      if (Array.isArray(parsed.remoteHosts)) return parsed.remoteHosts;
      if (Array.isArray(parsed.hosts)) return parsed.hosts;
    }
    return undefined;
  };
  if (value.startsWith('[') || value.startsWith('{')) {
    try {
      return pick(JSON.parse(value));
    } catch {
      return undefined;
    }
  }
  try {
    return pick(JSON.parse(readFileSync(value, 'utf8')));
  } catch {
    return undefined;
  }
}

const remoteHosts = normalizeRemoteHosts(loadRemoteHostsConfig());
const remoteTimeoutMs = (() => {
  const n = Number(process.env.AGENT_DECK_REMOTE_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 1500;
})();

if (host !== '127.0.0.1' && host !== 'localhost' && !token) {
  console.error('Refusing non-localhost bind without AGENT_DECK_TOKEN.');
  process.exit(1);
}

function authorized(req) {
  if (!token) return true;
  return req.headers.authorization === `Bearer ${token}`;
}

const clients = new Set();
const sentEventIds = new Map(); // res -> Set of progress event ids sent to this client
let lastSignature = '';
let lastObservedSeq = 0;
let watching = false;

function snapshotSignature(snap) {
  const { sampledAt: _sampledAt, ...stable } = snap;
  // Heartbeat age ticks every second even when nothing else changes; mask it
  // (but keep `alive`/`at`/`intervalMs`/`lanes`) so idle polls stay quiet.
  if (stable.bridgeHeartbeat && typeof stable.bridgeHeartbeat === 'object') {
    stable.bridgeHeartbeat = { ...stable.bridgeHeartbeat, ageSec: 0 };
  }
  // The live/current history point always carries the collection timestamp.
  // Mask only that timestamp so unchanged polls stay quiet on SSE while real
  // metric changes in the current point still change the signature.
  if (Array.isArray(stable.snapshotHistory) && stable.snapshotHistory.length > 0) {
    const last = stable.snapshotHistory[stable.snapshotHistory.length - 1];
    if (last && typeof last.id === 'string' && last.id.startsWith('current-')) {
      stable.snapshotHistory = [
        ...stable.snapshotHistory.slice(0, -1),
        { ...last, id: 'current', capturedAt: 'current' },
      ];
    }
  }
  return JSON.stringify(stable);
}

async function snapshot() {
  return collectSnapshot({
    queueDir,
    statusFile,
    lanes,
    remoteHosts: remoteHosts.length > 0 ? remoteHosts : undefined,
    remoteTimeoutMs,
  });
}

function writeTo(res, frame) {
  try {
    res.write(frame);
  } catch {}
}

function progressFrame(event) {
  return `event: progress\nid: ${event.id}\ndata: ${JSON.stringify({ event })}\n\n`;
}

async function broadcastSnapshot({ onlyIfChanged = true } = {}) {
  if (clients.size === 0) return;
  const snap = await snapshot();
  const signature = snapshotSignature(snap);
  if (onlyIfChanged && signature === lastSignature) return; // incremental: no change, no event
  lastSignature = signature;
  const json = JSON.stringify(snap);
  for (const res of clients) writeTo(res, `event: snapshot\ndata: ${json}\n\n`);
}

// Periodic snapshot poll (unchanged cadence; signature dedupe applies).
setInterval(() => {
  broadcastSnapshot().catch(() => {});
}, pollMs).unref();

// Short event watch: pushes new bridge progress events immediately while any
// SSE client is connected, followed by a fresh (deduped) snapshot.
setInterval(async () => {
  if (clients.size === 0 || watching) return;
  watching = true;
  try {
    const { events, latestSeq } = readProgressEvents(queueDir);
    const newEvents = events.filter((event) => event.seq > lastObservedSeq);
    if (latestSeq > lastObservedSeq) lastObservedSeq = latestSeq;
    if (newEvents.length === 0) return;
    for (const event of newEvents) {
      const frame = progressFrame(event);
      for (const res of clients) {
        const sent = sentEventIds.get(res);
        if (sent && sent.has(event.id)) continue; // never resend to the same client
        if (sent) sent.add(event.id);
        writeTo(res, frame);
      }
    }
    await broadcastSnapshot();
  } catch {
    // never crash the server on a transient read/write error
  } finally {
    watching = false;
  }
}, eventWatchMs).unref();

// SSE heartbeat: keeps idle streams observable without touching snapshots.
setInterval(() => {
  if (clients.size === 0) return;
  const frame = `: heartbeat ${new Date().toISOString()}\n\n`;
  for (const res of clients) writeTo(res, frame);
}, sseHeartbeatMs).unref();

// Accepts `evt_<seq>`, `<seq>`, or plain integer; returns a non-negative
// safe integer or null.
function parseSeq(value) {
  if (value === null || value === undefined) return null;
  const match = /^(?:evt_)?(\d+)$/.exec(String(value).trim());
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

const server = createServer(async (req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  const url = new URL(req.url ?? '/', 'http://localhost');
  const pathname = url.pathname;
  if (pathname === '/health') return send(200, { status: 'ok', version: COLLECTOR_VERSION, contractVersion: CONTRACT_VERSION });
  if (pathname === '/version') return send(200, { collector: COLLECTOR_VERSION, contract: CONTRACT_VERSION });
  if (!authorized(req)) return send(401, { error: 'unauthorized' });
  if (pathname === '/api/snapshot') return send(200, await snapshot());
  if (pathname === '/api/events') {
    if (req.method && req.method !== 'GET' && req.method !== 'HEAD') return send(405, { error: 'method not allowed' });
    const since = parseSeq(url.searchParams.get('since'));
    const result = readProgressEvents(queueDir, since !== null ? { sinceSeq: since } : {});
    return send(200, result);
  }
  if (pathname === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    // Reconnect: `Last-Event-ID` header wins over `?since=<seq>`.
    const headerSeq = parseSeq(req.headers['last-event-id']);
    const querySeq = parseSeq(url.searchParams.get('since'));
    const since = headerSeq !== null ? headerSeq : querySeq;
    const wasEmpty = clients.size === 0;
    const sent = new Set();
    sentEventIds.set(res, sent);
    const logBefore = readProgressEvents(queueDir);
    if (logBefore.latestSeq > lastObservedSeq) lastObservedSeq = logBefore.latestSeq;
    const snap = await snapshot();
    const json = JSON.stringify(snap);
    writeTo(res, `event: snapshot\ndata: ${json}\n\n`);
    clients.add(res);
    if (wasEmpty) lastSignature = snapshotSignature(snap);
    // Replay only events newer than the client's last seen seq, with ids.
    if (since !== null) {
      for (const event of logBefore.events) {
        if (event.seq <= since || sent.has(event.id)) continue;
        sent.add(event.id);
        writeTo(res, progressFrame(event));
      }
    }
    req.on('close', () => {
      clients.delete(res);
      sentEventIds.delete(res);
    });
    return;
  }
  return send(404, { error: 'not found' });
});

server.listen(port, host, () => {
  console.log(`Agent Deck collector ${COLLECTOR_VERSION} on http://${host}:${port} queue=${queueDir} lanes=${lanes.map((lane) => lane.name).join(',')} remote=${remoteHosts.length > 0 ? remoteHosts.map((h) => h.id).join(',') : 'none'} read-only`);
});
