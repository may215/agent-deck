// Project isolation regression tests for the collector: directory basename wins
// over raw.project (cards, sessions, reports, outbox), only configured lane
// queues are read, unknown-prefix reports stay unlabeled, remote host same-id
// cards never shadow local cards and keep hostId, secrets are redacted across
// local and remote sources. Temp dirs and local loopback stubs only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot, normalizeLanes } from '../src/collector.js';

const now = new Date('2026-12-30T09:00:05.000Z');
const FAKE_KEY = 'sk-' + 'test1234567890abcdef';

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
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise((resolve) => {
      if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
      server.close(() => resolve());
    }),
  };
}
function sendJson(res, code, body) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(typeof body === 'string' ? body : JSON.stringify(body));
}
async function makeDir(prefix = 'agent-deck-iso-') {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  return { dir, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

test('isolation: directory basename wins over spoofed raw.project for cards, sessions, reports and outbox', async () => {
  const q = await makeDir();
  try {
    await writeFile(join(q.dir, 'queue-main.json'), JSON.stringify({
      queue_id: 'q-iso',
      cards: [
        { id: 'card-dir', title: 'With dir', directory: '/tmp/real-project', project: 'spoofed-other' },
        { id: 'card-raw', title: 'No dir', project: 'raw-project' },
        { id: 'card-none', title: 'No dir no project' },
      ],
    }));
    await mkdir(join(q.dir, 'reports'), { recursive: true });
    await writeFile(join(q.dir, 'reports', 'main-rep-1.json'), JSON.stringify({
      id: 'rep-1', title: 'Report fail', lane: 'main', state: 'failed',
      directory: '/tmp/report-real', project: 'spoofed-report', updated_at: '2026-12-30T08:00:00.000Z',
    }));
    await writeFile(join(q.dir, 'outbox-main.json'), JSON.stringify({
      id: 'out-1', title: 'Outbox fail', lane: 'main', state: 'error',
      directory: '/tmp/outbox-real', project: 'spoofed-outbox', updated_at: '2026-12-30T08:10:00.000Z',
    }));
    const statusFile = join(q.dir, 'status.json');
    await writeFile(statusFile, JSON.stringify({
      active: { data: {} },
      sessions: {
        data: [
          { id: 'ses-dir', title: 'With dir', location: { directory: '/tmp/sess-real' }, project: 'spoofed-sess' },
          { id: 'ses-raw', title: 'No dir', project: 'sess-raw-project' },
          { id: 'ses-none', title: 'No dir no project' },
        ],
        cursor: null,
      },
    }));

    const snap = await collectSnapshot({ queueDir: q.dir, statusFile, now });
    const byId = Object.fromEntries(snap.queue.cards.map((c) => [c.id, c]));
    assert.equal(byId['card-dir'].project, 'real-project');
    assert.equal(byId['card-raw'].project, 'raw-project');
    assert.equal(byId['card-none'].project, null);

    const sessions = Object.fromEntries(snap.sessions.map((s) => [s.id, s]));
    assert.equal(sessions['ses-dir'].project, 'sess-real');
    assert.equal(sessions['ses-raw'].project, 'sess-raw-project');
    assert.equal(sessions['ses-none'].project, null);

    const failures = Object.fromEntries(snap.failures.map((f) => [f.id, f]));
    assert.equal(failures['rep-1'].project, 'report-real');
    assert.equal(failures['out-1'].project, 'outbox-real');
    const serialized = JSON.stringify({ cards: snap.queue.cards, sessions: snap.sessions, failures: snap.failures });
    assert.equal(serialized.includes('spoofed-other'), false);
    assert.equal(serialized.includes('spoofed-sess'), false);
    assert.equal(serialized.includes('spoofed-report'), false);
    assert.equal(serialized.includes('spoofed-outbox'), false);
  } finally {
    await q.cleanup();
  }
});

test('isolation: only configured lane queue files are read; unknown-prefix reports stay unlabeled', async () => {
  const q = await makeDir();
  try {
    await writeFile(join(q.dir, 'queue-main.json'), JSON.stringify({
      queue_id: 'q-main',
      cards: [{ id: 'main-1', title: 'Main card', directory: '/tmp/proj-a' }],
    }));
    await writeFile(join(q.dir, 'queue-side.json'), JSON.stringify({
      queue_id: 'q-side',
      cards: [{ id: 'side-1', title: 'Side card', directory: '/tmp/proj-b' }],
    }));
    // Arbitrary not-configured queue file must never be discovered/read.
    await writeFile(join(q.dir, 'queue-rogue.json'), JSON.stringify({
      queue_id: 'q-rogue',
      cards: [{ id: 'rogue-1', title: 'Rogue card', directory: '/tmp/rogue-proj' }],
    }));
    await writeFile(join(q.dir, 'queue-qa.json'), JSON.stringify({
      queue_id: 'q-qa',
      cards: [{ id: 'qa-1', title: 'Unconfigured lane card', directory: '/tmp/qa-proj' }],
    }));
    await mkdir(join(q.dir, 'reports'), { recursive: true });
    await writeFile(join(q.dir, 'reports', 'main-known.json'), '{}');
    await writeFile(join(q.dir, 'reports', 'rogue-unknown.json'), '{}');
    await writeFile(join(q.dir, 'reports', 'random-name.json'), '{}');

    const snap = await collectSnapshot({ queueDir: q.dir, now });
    assert.deepEqual(snap.queue.cards.map((c) => c.id).sort(), ['main-1', 'side-1']);
    assert.equal(JSON.stringify(snap).includes('rogue-1'), false);
    assert.equal(JSON.stringify(snap).includes('qa-1'), false);
    assert.deepEqual(Object.keys(snap.lanes).sort(), ['main', 'side']);
    assert.equal(snap.host.reports.main, 1);
    assert.equal(snap.host.reports.side, 0);
    assert.equal(snap.host.reports.unlabeled, 2);
    assert.equal(snap.host.lanes.main.reports, 1);
    assert.equal(snap.host.lanes.side.reports, 0);

    // Configured custom lane reads only its own file; others stay invisible.
    const custom = normalizeLanes([{ name: 'qa' }, { name: 'ops' }]);
    const snap2 = await collectSnapshot({ queueDir: q.dir, now, lanes: custom });
    assert.deepEqual(snap2.queue.cards.map((c) => c.id), ['qa-1']);
    assert.equal(snap2.host.lanes.ops.counts.totalToday, 0);
    assert.deepEqual(Object.keys(snap2.host.lanes).sort(), ['ops', 'qa']);
  } finally {
    await q.cleanup();
  }
});

test('isolation: remote host with same card/session id never shadows local; remote keeps hostId and project', async () => {
  const remoteSnapshot = {
    contractVersion: '1.0.0',
    sampledAt: '2026-12-30T09:00:00.000Z',
    host: { opencodeVersion: '2.4.4' },
    queue: {
      counts: { waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 2 },
      cards: [
        { id: 'shared-card', title: 'Remote spoof', status: 'running', project: 'remote-proj', lane: 'main' },
        { id: 'remote-only', title: 'Remote only', status: 'waiting', project: 'remote-proj', lane: 'ops' },
      ],
    },
    sessions: [
      { id: 'shared-session', title: 'Remote session spoof', parentId: null, contextPercent: 1, project: 'remote-proj' },
      { id: 'remote-session', title: 'Remote only session', parentId: null, contextPercent: 2, project: 'remote-proj' },
    ],
  };
  const stub = await startStub((req, res) => sendJson(res, 200, remoteSnapshot));
  const q = await makeDir();
  try {
    await writeFile(join(q.dir, 'queue-main.json'), JSON.stringify({
      queue_id: 'q-local',
      cards: [{ id: 'shared-card', title: 'Local card', status: 'waiting', directory: '/tmp/local-proj', lane: 'main' }],
    }));
    const statusFile = join(q.dir, 'status.json');
    await writeFile(statusFile, JSON.stringify({
      active: { data: {} },
      sessions: { data: [{ id: 'shared-session', title: 'Local session', location: { directory: '/tmp/local-proj' } }], cursor: null },
    }));
    const snap = await collectSnapshot({
      queueDir: q.dir,
      statusFile,
      now,
      remoteHosts: [{ id: 'vps-1', endpointUrl: stub.url }],
    });
    const cardIds = snap.queue.cards.map((c) => c.id);
    assert.deepEqual(cardIds.sort(), ['remote-only', 'shared-card']);
    const sharedCard = snap.queue.cards.find((c) => c.id === 'shared-card');
    assert.equal(sharedCard.title, 'Local card');
    assert.equal(sharedCard.project, 'local-proj');
    assert.equal(sharedCard.hostId, undefined);
    const remoteCard = snap.queue.cards.find((c) => c.id === 'remote-only');
    assert.equal(remoteCard.hostId, 'vps-1');
    assert.equal(remoteCard.project, 'remote-proj');
    assert.equal(remoteCard.lane, 'ops');

    const sessionIds = snap.sessions.map((s) => s.id);
    assert.deepEqual(sessionIds.sort(), ['remote-session', 'shared-session']);
    const sharedSession = snap.sessions.find((s) => s.id === 'shared-session');
    assert.equal(sharedSession.title, 'Local session');
    assert.equal(sharedSession.project, 'local-proj');
    assert.equal(sharedSession.hostId, undefined);
    const remoteSession = snap.sessions.find((s) => s.id === 'remote-session');
    assert.equal(remoteSession.hostId, 'vps-1');
    assert.equal(remoteSession.project, 'remote-proj');

    assert.equal(snap.remoteSkipped, 2);
    assert.equal(snap.hosts.length, 1);
    assert.equal(snap.hosts[0].id, 'vps-1');
    assert.equal(snap.hosts[0].skipped, 2);
    // No project bleed: local project only on local entries, remote project only on remote entries.
    const localProjCards = snap.queue.cards.filter((c) => c.project === 'local-proj').map((c) => c.id);
    assert.deepEqual(localProjCards, ['shared-card']);
  } finally {
    await stub.close();
    await q.cleanup();
  }
});

test('isolation: secrets are redacted across local and remote sources', async () => {
  const remoteSnapshot = {
    contractVersion: '1.0.0',
    sampledAt: '2026-12-30T09:00:00.000Z',
    host: { opencodeVersion: '2.4.4' },
    queue: {
      counts: { waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1 },
      cards: [{
        id: 'remote-secret',
        title: `Remote ${FAKE_KEY}`,
        prompt: 'password: remotesupersecret',
        report: 'token: remotetoken123',
        status: 'waiting',
        hostId: 'spoofed-host',
      }],
    },
    sessions: [{ id: 'remote-ses', title: `Session ${FAKE_KEY}`, parentId: null, contextPercent: 1 }],
  };
  const stub = await startStub((req, res) => sendJson(res, 200, remoteSnapshot));
  const q = await makeDir();
  try {
    await writeFile(join(q.dir, 'queue-main.json'), JSON.stringify({
      queue_id: 'q-secret',
      cards: [{
        id: 'local-secret',
        title: `Local ${FAKE_KEY}`,
        prompt: 'authorization: Bearer localsupersecrettoken',
        directory: '/tmp/local-proj',
      }],
    }));
    await mkdir(join(q.dir, 'reports'), { recursive: true });
    await writeFile(join(q.dir, 'reports', 'main-local-fail.json'), JSON.stringify({
      id: 'local-fail', title: `Failed ${FAKE_KEY}`, state: 'failed',
      error: 'api_key=localreportsecret', directory: '/tmp/local-proj',
    }));
    const snap = await collectSnapshot({
      queueDir: q.dir,
      now,
      remoteHosts: [{ id: 'vps-1', endpointUrl: stub.url }],
    });
    const serialized = JSON.stringify(snap);
    for (const secret of [FAKE_KEY, 'localsupersecrettoken', 'localreportsecret', 'remotesupersecret', 'remotetoken123']) {
      assert.equal(serialized.includes(secret), false, `secret leaked: ${secret}`);
    }
    assert.ok(serialized.includes('[redacted]'));
    // Remote-supplied hostId is overridden by the configured host id.
    const remoteCard = snap.queue.cards.find((c) => c.id === 'remote-secret');
    assert.equal(remoteCard.hostId, 'vps-1');
    const localCard = snap.queue.cards.find((c) => c.id === 'local-secret');
    assert.equal(localCard.project, 'local-proj');
  } finally {
    await stub.close();
    await q.cleanup();
  }
});
