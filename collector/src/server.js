// Agent Deck collector server — binds 127.0.0.1 by default, read-only.
// GET /health, /version, /api/snapshot, /api/stream (SSE).
import { createServer } from 'node:http';
import { collectSnapshot, COLLECTOR_VERSION, CONTRACT_VERSION } from './collector.js';

const host = process.env.AGENT_DECK_HOST ?? '127.0.0.1';
const port = Number(process.env.AGENT_DECK_PORT ?? 4311);
const queueDir = process.env.AGENT_DECK_QUEUE_DIR ?? process.cwd();
const statusFile = process.env.AGENT_DECK_STATUS_FILE ?? null;
const token = process.env.AGENT_DECK_TOKEN ?? null;
const pollMs = Number(process.env.AGENT_DECK_POLL_MS ?? 5000);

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
  return JSON.stringify(stable);
}

async function snapshot() {
  return collectSnapshot({ queueDir, statusFile });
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
  console.log(`Agent Deck collector ${COLLECTOR_VERSION} on http://${host}:${port} queue=${queueDir} read-only`);
});
