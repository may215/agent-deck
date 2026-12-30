import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot, redact, normalizeRemoteHosts } from '../src/collector.js';
import {
  isAllowedEndpoint,
  redactRemoteError,
  collectRemoteHosts,
  REMOTE_MAX_ERROR_LEN,
} from '../src/remoteHosts.js';

const now = new Date('2026-12-30T09:00:05.000Z');

async function startStub(handler) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers });
    handler(req, res);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  return {
    port,
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function sendJson(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}

async function makeQueueDir({ cards = [{ id: 'local-1', title: 'Local card', status: 'waiting' }], sessions = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-remote-'));
  await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards }));
  let statusFile = null;
  if (sessions) {
    statusFile = join(dir, 'status.json');
    await writeFile(statusFile, JSON.stringify({ active: { data: {} }, sessions }));
  }
  return { dir, statusFile, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

async function freePort() {
  return new Promise((resolve, reject) => {
    const probe = createNetServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

const remoteSnapshot = {
  contractVersion: '1.0.0',
  sampledAt: '2026-12-30T09:00:00.000Z',
  host: { opencodeVersion: '1.2.3' },
  queue: {
    counts: { waiting: 1, running: 1, parked: 0, doneToday: 0, totalToday: 2 },
    cards: [
      { id: 'rem-1', title: 'Remote waiting', status: 'waiting', project: 'proj-a', lane: 'ops', tokens: 10 },
      { id: 'rem-2', title: 'Remote running', status: 'running', project: 'proj-a', lane: 'ops', tokens: 20 },
    ],
  },
  sessions: [{ id: 's-rem-1', title: 'Remote session', parentId: null, contextPercent: 3 }],
};

test('off by default: zero network calls and snapshot shape unchanged', async () => {
  const q = await makeQueueDir();
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    throw new Error('should not fetch');
  };
  try {
    const baseline = await collectSnapshot({ queueDir: q.dir, now });
    const withInvalid = await collectSnapshot({ queueDir: q.dir, now, remoteHosts: [{ id: 'BAD ID', endpointUrl: 'http://example.com' }, 'nope', null] });
    assert.equal(calls, 0);
    assert.equal('hosts' in baseline, false);
    assert.equal('remoteSkipped' in baseline, false);
    assert.equal('hosts' in withInvalid, false);
    assert.equal('remoteSkipped' in withInvalid, false);
    assert.deepEqual(Object.keys(withInvalid), Object.keys(baseline));
    assert.deepEqual(withInvalid.queue.cards.map((c) => c.id), ['local-1']);
  } finally {
    globalThis.fetch = realFetch;
    await q.cleanup();
  }
});

test('happy path: sends Bearer token from tokenEnv and merges remote cards, sessions and host entry', async () => {
  const stub = await startStub((req, res) => sendJson(res, 200, remoteSnapshot));
  const q = await makeQueueDir({
    sessions: [{ id: 's-local', title: 'Local session', parentId: null, contextPercent: 9 }],
  });
  process.env.DECK_TEST_TOKEN = 'tok-secret-abc123'; // gitleaks:allow
  try {
    const snap = await collectSnapshot({
      queueDir: q.dir,
      statusFile: q.statusFile,
      now,
      remoteHosts: [
        { id: 'vps1', name: 'VPS One', endpointUrl: `${stub.url}/`, tokenEnv: 'DECK_TEST_TOKEN' },
      ],
    });
    assert.equal(stub.requests.length, 1);
    assert.equal(stub.requests[0].method, 'GET');
    assert.equal(stub.requests[0].url, '/api/snapshot');
    assert.equal(stub.requests[0].headers.authorization, 'Bearer tok-secret-abc123');

    assert.equal(snap.hosts.length, 1);
    const host = snap.hosts[0];
    assert.equal(host.id, 'vps1');
    assert.equal(host.name, 'VPS One');
    assert.equal(host.kind, 'vps');
    assert.equal(host.transport, 'remote-tailscale');
    assert.equal(host.endpointLabel, stub.url);
    assert.equal(host.reachable, true);
    assert.equal(host.stale, false);
    assert.equal(host.opencodeVersion, '1.2.3');
    assert.equal(host.lastHeartbeatAgeSec, 5);
    assert.equal(host.tokenConfigured, true);
    assert.equal(host.queueWaiting, 1);
    assert.equal(host.queueRunning, 1);
    assert.equal(host.queueParked, 0);
    assert.equal(host.queueDone, 0);
    assert.equal(host.skipped, 0);

    assert.deepEqual(snap.queue.cards.map((c) => c.id), ['local-1', 'rem-1', 'rem-2']);
    const rem1 = snap.queue.cards.find((c) => c.id === 'rem-1');
    assert.equal(rem1.hostId, 'vps1');
    assert.equal(rem1.project, 'proj-a');
    assert.equal(rem1.lane, 'ops');
    assert.equal(snap.queue.cards.find((c) => c.id === 'local-1').hostId, undefined);

    assert.deepEqual(snap.sessions.map((s) => s.id), ['s-local', 's-rem-1']);
    assert.equal(snap.sessions.find((s) => s.id === 's-rem-1').hostId, 'vps1');

    assert.equal(snap.queue.counts.totalToday, 3);
    assert.equal(snap.queue.counts.waiting, 2);
    assert.equal(snap.queue.counts.running, 1);
    assert.equal(snap.remoteSkipped, 0);
    assert.ok(!JSON.stringify(snap).includes('tok-secret-abc123'));
  } finally {
    delete process.env.DECK_TEST_TOKEN;
    await stub.close();
    await q.cleanup();
  }
});

test('remote counts fall back to remote queue.counts and tokenEnv missing => no auth header', async () => {
  const body = {
    sampledAt: '2026-12-30T09:00:05.000Z',
    queue: {
      counts: { waiting: 2, running: 0, parked: 1, doneToday: 4 },
      cards: [{ id: 'r1', title: 'no status' }],
    },
    sessions: [],
  };
  const stub = await startStub((req, res) => sendJson(res, 200, body));
  const q = await makeQueueDir();
  try {
    const snap = await collectSnapshot({
      queueDir: q.dir,
      now,
      remoteHosts: [{ id: 'h2', name: 'H2', endpointUrl: stub.url, tokenEnv: 'DECK_UNSET_TOKEN_XYZ', kind: 'mac' }],
    });
    assert.equal(stub.requests[0].headers.authorization, undefined);
    const host = snap.hosts[0];
    assert.equal(host.kind, 'mac');
    assert.equal(host.tokenConfigured, false);
    assert.equal(host.opencodeVersion, null);
    assert.equal(host.queueWaiting, 2);
    assert.equal(host.queueParked, 1);
    assert.equal(host.queueDone, 4);
    assert.equal(host.lastHeartbeatAgeSec, 0);
  } finally {
    await stub.close();
    await q.cleanup();
  }
});

test('unsafe endpoints and credentials URLs are never fetched and reported unreachable', async () => {
  const stub = await startStub((req, res) => sendJson(res, 200, remoteSnapshot));
  const q = await makeQueueDir();
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async (...args) => {
    fetchCalls += 1;
    return realFetch(...args);
  };
  try {
    const snap = await collectSnapshot({
      queueDir: q.dir,
      now,
      remoteHosts: [
        { id: 'pub', name: 'Public', endpointUrl: 'http://example.com' },
        { id: 'ftp', name: 'Ftp', endpointUrl: `ftp://127.0.0.1:${stub.port}` },
        { id: 'creds', name: 'Creds', endpointUrl: `http://user:supersecret@127.0.0.1:${stub.port}` },
        { id: 'at', name: 'At', endpointUrl: `http://127.0.0.1@evil.com:${stub.port}` },
      ],
    });
    assert.equal(fetchCalls, 0);
    assert.equal(stub.requests.length, 0);
    assert.equal(snap.hosts.length, 4);
    for (const host of snap.hosts) {
      assert.equal(host.reachable, false);
      assert.equal(host.stale, true);
      assert.equal(host.error, 'unsafe-endpoint');
      assert.equal(host.queueWaiting, 0);
    }
    const json = JSON.stringify(snap);
    assert.ok(!json.includes('supersecret'));
    assert.equal(snap.hosts.find((h) => h.id === 'creds').endpointLabel, `http://127.0.0.1:${stub.port}`);
    assert.deepEqual(snap.queue.cards.map((c) => c.id), ['local-1']);
  } finally {
    globalThis.fetch = realFetch;
    await stub.close();
    await q.cleanup();
  }
});

test('isAllowedEndpoint allowlist: loopback, CGNAT 100.64/10, *.ts.net only', () => {
  const ok = [
    'http://localhost:4311',
    'http://127.0.0.1:4311/base',
    'https://[::1]:4311',
    'http://100.64.0.1:4311',
    'http://100.100.10.20:4311',
    'http://100.127.255.254',
    'https://deck.tail1234.ts.net',
    'https://a-b.c.ts.net:443/x',
  ];
  for (const url of ok) assert.ok(isAllowedEndpoint(url), `${url} should be allowed`);
  const bad = [
    'http://example.com',
    'https://127.0.0.1.evil.com',
    'http://localhost.evil.com',
    'http://100.63.255.255',
    'http://100.128.0.1',
    'http://8.8.8.8',
    'https://ts.net',
    'https://evilts.net',
    'https://evil.com/.ts.net',
    'ftp://127.0.0.1',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'http://user:pass@127.0.0.1:4311',
    'http://user@127.0.0.1:4311',
    'not a url',
    '',
    null,
  ];
  for (const url of bad) assert.equal(isAllowedEndpoint(url), null, `${url} should be rejected`);
});

test('error isolation: timeout, unreachable, 500, invalid JSON, missing queue keep local snapshot intact', async () => {
  const stub = await startStub((req, res) => {
    if (req.url === '/err500/api/snapshot') return sendJson(res, 500, { error: 'boom' });
    if (req.url === '/badjson/api/snapshot') return sendJson(res, 200, 'not-json{');
    if (req.url === '/noqueue/api/snapshot') return sendJson(res, 200, { cards: [] });
    if (req.url === '/slow/api/snapshot') return; // never responds -> timeout
    return sendJson(res, 404, {});
  });
  const deadPort = await freePort();
  const q = await makeQueueDir();
  try {
    const snap = await collectSnapshot({
      queueDir: q.dir,
      now,
      remoteTimeoutMs: 120,
      remoteHosts: [
        { id: 'h500', endpointUrl: `${stub.url}/err500` },
        { id: 'hjson', endpointUrl: `${stub.url}/badjson` },
        { id: 'hnoq', endpointUrl: `${stub.url}/noqueue` },
        { id: 'hslow', endpointUrl: `${stub.url}/slow` },
        { id: 'hdown', endpointUrl: `http://127.0.0.1:${deadPort}` },
      ],
    });
    assert.equal(snap.queue.cards.length, 1);
    assert.equal(snap.queue.cards[0].id, 'local-1');
    assert.equal(snap.queue.counts.totalToday, 1);
    assert.equal(snap.queue.counts.waiting, 1);
    assert.equal(snap.remoteSkipped, 0);
    const byId = Object.fromEntries(snap.hosts.map((h) => [h.id, h]));
    assert.equal(byId.h500.error, 'http-500');
    assert.equal(byId.hjson.error, 'invalid-json');
    assert.equal(byId.hnoq.error, 'missing-queue');
    assert.equal(byId.hslow.error, 'timeout');
    assert.ok(['unreachable', 'timeout'].includes(byId.hdown.error));
    for (const host of snap.hosts) {
      assert.equal(host.reachable, false);
      assert.equal(host.stale, true);
      assert.equal(typeof host.errorDetail, 'string');
      assert.ok(host.errorDetail.length <= REMOTE_MAX_ERROR_LEN);
    }
  } finally {
    await stub.close();
    await q.cleanup();
  }
});

test('secrets in URL query and error strings are redacted and error length is capped', async () => {
  const stub = await startStub((req, res) => sendJson(res, 500, { error: 'api_key=supersecretvalue' }));
  const q = await makeQueueDir();
  try {
    const snap = await collectSnapshot({
      queueDir: q.dir,
      now,
      remoteHosts: [
        { id: 'sec', name: 'Sec', endpointUrl: `${stub.url}/?api_key=supersecretvalue` },
      ],
    });
    const json = JSON.stringify(snap);
    assert.ok(!json.includes('supersecretvalue'));
    const host = snap.hosts[0];
    assert.equal(host.endpointLabel, stub.url);
    assert.equal(host.error, 'http-500');
    assert.ok(!host.endpointLabel.includes('api_key'));
    assert.equal(stub.requests[0].url, '/api/snapshot');

    // redactRemoteError unit: secrets removed + length capped
    assert.equal(redact('token: abc123'), '[redacted]');
    assert.ok(!redact('Authorization: Bearer abcdefgh12345678').includes('abcdefgh12345678'));
    assert.ok(!redact('https://user:pass@host/x').includes('pass'));
    const long = redactRemoteError(`${'x'.repeat(500)} token: supersecretvalue sk-abcdefghijklmnopqrstuvwx`);
    assert.ok(long.length <= REMOTE_MAX_ERROR_LEN);
    assert.ok(!long.includes('supersecretvalue'));
    assert.ok(!long.includes('sk-abcdefghijklmnopqrstuvwx'));

    // fetch error message carrying secrets is redacted in the host entry
    const hosts = normalizeRemoteHosts([{ id: 'injected', endpointUrl: `http://127.0.0.1:${stub.port}` }]);
    const results = await collectRemoteHosts({
      hosts,
      timeoutMs: 200,
      fetchImpl: async () => {
        throw new Error('request failed token: supersecretvalue Bearer abcdefgh12345678 api_key=supersecretvalue');
      },
    });
    assert.equal(results[0].host.error, 'unreachable');
    assert.ok(!JSON.stringify(results).includes('supersecretvalue'));
    assert.ok(!JSON.stringify(results).includes('abcdefgh12345678'));
    assert.ok(results[0].host.errorDetail.length <= REMOTE_MAX_ERROR_LEN);
  } finally {
    await stub.close();
    await q.cleanup();
  }
});

test('id collision: remote card/session with existing local id is skipped and counted, local wins', async () => {
  const stub = await startStub((req, res) =>
    sendJson(res, 200, {
      sampledAt: '2026-12-30T09:00:05.000Z',
      queue: {
        cards: [
          { id: 'dup', title: 'Remote overwrite attempt', status: 'done' },
          { id: 'r-new', title: 'Remote new card', status: 'done' },
        ],
      },
      sessions: [
        { id: 's-dup', title: 'Remote session overwrite', parentId: null, contextPercent: 2 },
        { id: 's-new', title: 'Remote new session', parentId: null, contextPercent: 3 },
      ],
    })
  );
  const q = await makeQueueDir({
    cards: [{ id: 'dup', title: 'Local dup', status: 'waiting' }],
    sessions: [{ id: 's-dup', title: 'Local session', parentId: null, contextPercent: 1 }],
  });
  try {
    const snap = await collectSnapshot({
      queueDir: q.dir,
      statusFile: q.statusFile,
      now,
      remoteHosts: [{ id: 'h1', name: 'Host One', endpointUrl: stub.url }],
    });
    const dups = snap.queue.cards.filter((c) => c.id === 'dup');
    assert.equal(dups.length, 1);
    assert.equal(dups[0].title, 'Local dup');
    assert.equal(dups[0].hostId, undefined);
    const rnew = snap.queue.cards.find((c) => c.id === 'r-new');
    assert.equal(rnew.hostId, 'h1');

    const sdups = snap.sessions.filter((s) => s.id === 's-dup');
    assert.equal(sdups.length, 1);
    assert.equal(sdups[0].title, 'Local session');
    assert.equal(sdups[0].hostId, undefined);
    assert.equal(snap.sessions.find((s) => s.id === 's-new').hostId, 'h1');

    assert.equal(snap.remoteSkipped, 2);
    assert.equal(snap.hosts[0].skipped, 2);
    assert.equal(snap.hosts[0].reachable, true);
    assert.equal(snap.queue.counts.totalToday, 2);
  } finally {
    await stub.close();
    await q.cleanup();
  }
});

async function spawnCollector(dir, envExtra = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [fileURLToPath(new URL('../src/server.js', import.meta.url))], {
    env: {
      ...process.env,
      AGENT_DECK_PORT: String(port),
      AGENT_DECK_QUEUE_DIR: dir,
      AGENT_DECK_POLL_MS: '5000',
      AGENT_DECK_LANES: '',
      AGENT_DECK_LANES_FILE: '',
      AGENT_DECK_REMOTE_HOSTS: '',
      AGENT_DECK_REMOTE_TIMEOUT_MS: '',
      ...envExtra,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = new Promise((resolve) => child.once('exit', resolve));
  await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`collector did not start: ${output}`)), 4000);
    child.stdout.on('data', (chunk) => {
      output += String(chunk);
      if (output.includes('Agent Deck collector')) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`collector exited early code=${code}: ${output}`));
    });
  });
  return {
    port,
    stop: async () => {
      child.kill('SIGTERM');
      await exited;
    },
  };
}

test('server env AGENT_DECK_REMOTE_HOSTS (inline JSON and file path): pulls remote, invalid means off', async () => {
  const stub = await startStub((req, res) => sendJson(res, 200, remoteSnapshot));
  const q = await makeQueueDir();
  try {
    const hostsFile = join(q.dir, 'remoteHosts.json');
    await writeFile(
      hostsFile,
      JSON.stringify([{ id: 'vps9', name: 'VPS Nine', endpointUrl: stub.url, tokenEnv: 'DECK_SRV_TOKEN' }])
    );

    const inline = await spawnCollector(q.dir, {
      AGENT_DECK_REMOTE_HOSTS: JSON.stringify([{ id: 'vps8', name: 'VPS Eight', endpointUrl: stub.url, tokenEnv: 'DECK_SRV_TOKEN' }]),
      DECK_SRV_TOKEN: 'tok-srv-999',
      AGENT_DECK_REMOTE_TIMEOUT_MS: '800',
    });
    try {
      const res = await fetch(`http://127.0.0.1:${inline.port}/api/snapshot`);
      assert.equal(res.status, 200);
      const snap = await res.json();
      assert.equal(snap.hosts.length, 1);
      assert.equal(snap.hosts[0].id, 'vps8');
      assert.equal(snap.hosts[0].reachable, true);
      assert.equal(snap.hosts[0].tokenConfigured, true);
      assert.ok(snap.queue.cards.some((c) => c.id === 'rem-1' && c.hostId === 'vps8'));
      assert.equal(stub.requests[0].headers.authorization, 'Bearer tok-srv-999');
      assert.ok(!JSON.stringify(snap).includes('tok-srv-999'));
    } finally {
      await inline.stop();
    }

    const fromFile = await spawnCollector(q.dir, {
      AGENT_DECK_REMOTE_HOSTS: hostsFile,
      AGENT_DECK_REMOTE_TIMEOUT_MS: '800',
    });
    try {
      const res = await fetch(`http://127.0.0.1:${fromFile.port}/api/snapshot`);
      const snap = await res.json();
      assert.equal(snap.hosts.length, 1);
      assert.equal(snap.hosts[0].id, 'vps9');
      assert.equal(snap.hosts[0].reachable, true);
      assert.equal(snap.hosts[0].tokenConfigured, false);
      assert.ok(snap.queue.cards.some((c) => c.id === 'rem-2' && c.hostId === 'vps9'));
    } finally {
      await fromFile.stop();
    }

    const invalid = await spawnCollector(q.dir, { AGENT_DECK_REMOTE_HOSTS: '{not-json' });
    try {
      const res = await fetch(`http://127.0.0.1:${invalid.port}/api/snapshot`);
      const snap = await res.json();
      assert.equal('hosts' in snap, false);
      assert.equal('remoteSkipped' in snap, false);
      assert.deepEqual(snap.queue.cards.map((c) => c.id), ['local-1']);
    } finally {
      await invalid.stop();
    }
  } finally {
    await stub.close();
    await q.cleanup();
  }
});
