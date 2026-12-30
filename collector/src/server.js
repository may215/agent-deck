// Agent Deck collector server — binds 127.0.0.1 by default, read-only.
// GET /health, /version, /api/snapshot, /api/stream (SSE).
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { collectSnapshot, normalizeLanes, normalizeRemoteHosts, COLLECTOR_VERSION, CONTRACT_VERSION } from './collector.js';

const host = process.env.AGENT_DECK_HOST ?? '127.0.0.1';
const port = Number(process.env.AGENT_DECK_PORT ?? 4311);
const queueDir = process.env.AGENT_DECK_QUEUE_DIR ?? process.cwd();
const statusFile = process.env.AGENT_DECK_STATUS_FILE ?? null;
const token = process.env.AGENT_DECK_TOKEN ?? null;
const pollMs = Number(process.env.AGENT_DECK_POLL_MS ?? 5000);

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
let lastSignature = '';

function snapshotSignature(snap) {
  const { sampledAt: _sampledAt, ...stable } = snap;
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

setInterval(async () => {
  if (clients.size === 0) return;
  const snap = await snapshot();
  const signature = snapshotSignature(snap);
  if (signature === lastSignature) return; // incremental: no change, no event
  lastSignature = signature;
  const json = JSON.stringify(snap);
  for (const res of clients) res.write(`event: snapshot\ndata: ${json}\n\n`);
}, pollMs).unref();

const server = createServer(async (req, res) => {
  const send = (code, body) => {
    res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };
  if (req.url === '/health') return send(200, { status: 'ok', version: COLLECTOR_VERSION, contractVersion: CONTRACT_VERSION });
  if (req.url === '/version') return send(200, { collector: COLLECTOR_VERSION, contract: CONTRACT_VERSION });
  if (!authorized(req)) return send(401, { error: 'unauthorized' });
  if (req.url === '/api/snapshot') return send(200, await snapshot());
  if (req.url === '/api/stream') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    const snap = await snapshot();
    const json = JSON.stringify(snap);
    const wasEmpty = clients.size === 0;
    res.write(`event: snapshot\ndata: ${json}\n\n`);
    clients.add(res);
    if (wasEmpty) lastSignature = snapshotSignature(snap);
    req.on('close', () => clients.delete(res));
    return;
  }
  return send(404, { error: 'not found' });
});

server.listen(port, host, () => {
  console.log(`Agent Deck collector ${COLLECTOR_VERSION} on http://${host}:${port} queue=${queueDir} lanes=${lanes.map((lane) => lane.name).join(',')} remote=${remoteHosts.length > 0 ? remoteHosts.map((h) => h.id).join(',') : 'none'} read-only`);
});
