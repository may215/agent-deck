import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, readFileSync, chmodSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createLunaStatusServer,
  loadConfig,
  readTokenFile,
  isAllowedBindAddress,
  tokenMatches,
  VERSION,
} from '../src/server.js';
import { collectStatus, collectReports, extractVerification, redact, LUNA_STATUS_VERSION } from '../src/status.js';

const TOKEN = 'test-token-0123456789abcdef0123456789abcdef';
const NOW = Date.parse('2026-12-31T16:00:00.000Z');
const iso = (offsetMs) => new Date(NOW + offsetMs).toISOString();

function makeFixture({ now = NOW } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'luna-status-test-'));
  const queueDir = join(dir, 'queue');
  const opsDir = join(dir, 'ops');
  mkdirSync(join(queueDir, 'reports'), { recursive: true });
  mkdirSync(opsDir, { recursive: true });
  const tokenFile = join(opsDir, 'token');
  writeFileSync(tokenFile, `${TOKEN}\n`);
  chmodSync(tokenFile, 0o600);

  const cards = Array.from({ length: 5 }, (_, i) => ({ id: `c${i + 1}`, title: `Card ${i + 1}` }));
  writeFileSync(join(queueDir, 'queue.json'), JSON.stringify({ queue_id: 'q-main', cards }));
  writeFileSync(join(queueDir, 'queue-side.json'), JSON.stringify({ queue_id: 'q-side', cards }));
  writeFileSync(join(queueDir, 'queue-outbox-main.json'), JSON.stringify({
    lane: 'main',
    updated_at: iso(-5_000),
    state: 'running',
    results: [
      { id: 'c1', state: 'done', outcome: 'succeeded' },
      { id: 'c2', state: 'done', outcome: 'succeeded' },
    ],
  }));
  writeFileSync(join(queueDir, 'queue-outbox-side.json'), JSON.stringify({
    lane: 'side',
    updated_at: iso(-5_000),
    state: 'running',
    results: [
      { id: 'c1', state: 'done', outcome: 'succeeded' },
      { id: 'c2', state: 'done', outcome: 'succeeded' },
      { id: 'c3', state: 'done', outcome: 'succeeded' },
    ],
  }));
  writeFileSync(join(queueDir, 'outbox-main.json'), JSON.stringify({
    id: 'c3', title: 'Card 3', lane: 'main', state: 'running',
    started_at: iso(-60_000), updated_at: iso(-10_000), outcome: null,
  }));
  writeFileSync(join(queueDir, 'outbox-side.json'), JSON.stringify({
    id: 'c4', title: 'Card 4', lane: 'side', state: 'running',
    started_at: iso(-30_000), updated_at: iso(-8_000), outcome: null,
  }));
  writeFileSync(join(queueDir, 'waiting-main.json'), JSON.stringify({ lane: 'main', updated_at: iso(-60_000), waiting: [] }));
  writeFileSync(join(queueDir, 'waiting-side.json'), JSON.stringify({ lane: 'side', updated_at: iso(-7_000), waiting: [] }));
  writeFileSync(join(queueDir, 'state-main.json'), JSON.stringify({ lane: 'main', processed: ['old'], rejected: [] }));
  writeFileSync(join(queueDir, 'state-side.json'), JSON.stringify({ lane: 'side', processed: ['old'], rejected: [] }));
  writeFileSync(join(queueDir, 'needs-me.json'), JSON.stringify({ updated_at: iso(-90_000), items: [{ id: 'n1', lane: 'main', status: 'parked' }] }));

  writeFileSync(join(queueDir, 'reports', 'main-main-c2-20261231.json'), JSON.stringify({
    id: 'main-c2', title: 'Card 2', lane: 'main', state: 'done', outcome: 'succeeded',
    started_at: iso(-240_000), finished_at: iso(-120_000),
    last_texts: ['- npm test — 12/12 עברו\nALL PASS'],
  }));
  writeFileSync(join(queueDir, 'reports', 'side-side-c3-20261231.json'), JSON.stringify({
    id: 'side-c3', title: 'Card 3', lane: 'side', state: 'done', outcome: 'succeeded',
    started_at: iso(-200_000), finished_at: iso(-60_000),
    last_texts: ['טסטים: 15/15 עברו, Bearer abcdef1234567890 token=supersecretvalue123'],
  }));
  return { dir, queueDir, tokenFile, cards };
}

async function withServer(fixture, opts = {}, fn) {
  const instance = createLunaStatusServer({
    config: {
      queueDir: fixture.queueDir,
      tokenFile: fixture.tokenFile,
      host: '127.0.0.1',
      port: 0,
      thresholds: { heartbeatStallMs: 600_000, idlePendingMs: 120_000, reportStaleMs: 1_800_000 },
      ...(opts.config || {}),
    },
    now: opts.now ?? (() => NOW),
  });
  const { port } = await instance.start();
  const base = `http://127.0.0.1:${port}`;
  try {
    await fn(base);
  } finally {
    await instance.close();
    rmSync(fixture.dir, { recursive: true, force: true });
  }
}

test('no token => 401 on every route (fail-closed)', async () => {
  const fx = makeFixture();
  await withServer(fx, {}, async (base) => {
    for (const path of ['/api/status', '/api/reports', '/health', '/version', '/status', '/reports', '/unknown', '/']) {
      const res = await fetch(base + path);
      assert.equal(res.status, 401, path);
      const body = await res.json();
      assert.equal(body.ok, false);
    }
  });
});

test('wrong token => 401', async () => {
  const fx = makeFixture();
  await withServer(fx, {}, async (base) => {
    for (const auth of ['Bearer wrong-token', `Basic ${TOKEN}`, TOKEN, 'Bearer ']) {
      const res = await fetch(base + '/api/status', { headers: { authorization: auth } });
      assert.equal(res.status, 401, auth);
    }
  });
});

test('valid token returns counts for both lanes, running card, heartbeat and timestamps', async () => {
  const fx = makeFixture();
  await withServer(fx, {}, async (base) => {
    const res = await fetch(base + '/api/status', { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.readOnly, true);
    assert.equal(body.version, VERSION);
    assert.deepEqual(Object.keys(body.lanes), ['main', 'side']);
    assert.equal(body.lanes.main.state, 'running');
    assert.equal(body.lanes.main.runningCard.id, 'c3');
    assert.equal(body.lanes.main.runningCard.startedAt, iso(-60_000));
    assert.equal(body.lanes.main.runningCard.heartbeatAt, iso(-10_000));
    assert.deepEqual(body.lanes.main.counts, { total: 5, done: 2, pending: 2, running: 1, waiting: 0, failed: 0, needsMe: 1, stopped: 0 });
    assert.equal(body.lanes.side.state, 'running');
    assert.equal(body.lanes.side.runningCard.id, 'c4');
    assert.deepEqual(body.lanes.side.counts, { total: 5, done: 3, pending: 1, running: 1, waiting: 0, failed: 0, needsMe: 0, stopped: 0 });
    assert.equal(body.generatedAt, new Date(NOW).toISOString());
    assert.equal(body.heartbeat.lanes.main.at, iso(-10_000));
    assert.equal(body.overall.stuck, false);
    assert.deepEqual(body.lanes.main.stuck, { stuck: false, reasons: [] });
  });
});

test('no write routes: non-GET rejected with 405 and queue dir untouched', async () => {
  const fx = makeFixture();
  const before = readdirSync(fx.queueDir).sort().join(',');
  await withServer(fx, {}, async (base) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']) {
      const res = await fetch(base + '/api/status', { method, headers: { authorization: `Bearer ${TOKEN}` } });
      assert.equal(res.status, 405, method);
      assert.equal(res.headers.get('allow'), 'GET');
    }
    const noAuth = await fetch(base + '/api/status', { method: 'POST' });
    assert.equal(noAuth.status, 401);
    assert.equal(readdirSync(fx.queueDir).sort().join(','), before);
    assert.equal(readdirSync(join(fx.queueDir, 'reports')).length, 2);
  });
});

test('fake stuck: running card with stale heartbeat => no_heartbeat with reason and since', async () => {
  const fx = makeFixture();
  // outbox-main heartbeat 20 minutes before NOW (limit 10 min)
  writeFileSync(join(fx.queueDir, 'outbox-main.json'), JSON.stringify({
    id: 'c3', title: 'Card 3', lane: 'main', state: 'running',
    started_at: iso(-30 * 60_000), updated_at: iso(-20 * 60_000), outcome: null,
  }));
  await withServer(fx, {}, async (base) => {
    const body = await (await fetch(base + '/api/status', { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    assert.equal(body.overall.stuck, true);
    assert.equal(body.lanes.main.stuck.stuck, true);
    const codes = body.lanes.main.stuck.reasons.map((r) => r.code);
    assert.ok(codes.includes('no_heartbeat'));
    const r = body.lanes.main.stuck.reasons.find((x) => x.code === 'no_heartbeat');
    assert.equal(r.since, iso(-20 * 60_000));
    assert.equal(r.ageSec, 1200);
    assert.match(r.reason, /no heartbeat/i);
    assert.equal(body.lanes.side.stuck.stuck, false);
  });
});

test('fake stuck: idle lane with pending cards and stale report flagged with reasons', async () => {
  const fx = makeFixture();
  writeFileSync(join(fx.queueDir, 'outbox-main.json'), JSON.stringify({
    id: 'c2', state: 'done', outcome: 'succeeded', updated_at: iso(-30 * 60_000),
  }));
  writeFileSync(join(fx.queueDir, 'waiting-main.json'), JSON.stringify({ lane: 'main', updated_at: iso(-30 * 60_000), waiting: [] }));
  writeFileSync(join(fx.queueDir, 'queue-outbox-main.json'), JSON.stringify({
    lane: 'main', updated_at: iso(-30 * 60_000), state: 'done',
    results: [{ id: 'c1', state: 'done', outcome: 'succeeded' }],
  }));
  writeFileSync(join(fx.queueDir, 'reports', 'main-main-c2-20261231.json'), JSON.stringify({
    id: 'main-c2', state: 'done', outcome: 'succeeded', finished_at: iso(-45 * 60_000), last_texts: ['PASS'],
  }));
  await withServer(fx, {}, async (base) => {
    const body = await (await fetch(base + '/api/status', { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    const lane = body.lanes.main;
    assert.equal(lane.state, 'waiting');
    assert.equal(lane.counts.pending, 4);
    const codes = lane.stuck.reasons.map((r) => r.code);
    assert.ok(codes.includes('idle_with_pending'));
    assert.ok(codes.includes('report_stale'));
    const idle = lane.stuck.reasons.find((r) => r.code === 'idle_with_pending');
    assert.ok(idle.since);
    assert.match(idle.reason, /4 pending/);
    const stale = lane.stuck.reasons.find((r) => r.code === 'report_stale');
    assert.equal(stale.since, iso(-45 * 60_000));
    assert.ok(body.overall.stuckReasons.some((r) => r.lane === 'main' && r.code === 'idle_with_pending'));
  });
});

test('last report per lane returned with outcome and test counts, redacted', async () => {
  const fx = makeFixture();
  await withServer(fx, {}, async (base) => {
    const res = await fetch(base + '/api/reports?limit=5', { headers: { authorization: `Bearer ${TOKEN}` } });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.lanes.main.id, 'main-c2');
    assert.equal(body.lanes.main.result, 'done');
    assert.deepEqual(body.lanes.main.tests, { passed: 12, total: 12 });
    assert.equal(body.lanes.side.id, 'side-c3');
    assert.deepEqual(body.lanes.side.tests, { passed: 15, total: 15 });
    assert.equal(body.lanes.side.finishedAt, iso(-60_000));
    assert.equal(body.reports.length, 2);
    assert.ok(!JSON.stringify(body).includes('supersecretvalue123'));
    assert.ok(!JSON.stringify(body).includes('abcdef1234567890'));
    assert.ok(body.lanes.main.verification.evidence);
  });
});

test('health and version expose service version', async () => {
  const fx = makeFixture();
  await withServer(fx, {}, async (base) => {
    const h = await (await fetch(base + '/health', { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    assert.equal(h.ok, true);
    assert.equal(h.version, LUNA_STATUS_VERSION);
    assert.equal(h.readOnly, true);
    const v = await (await fetch(base + '/version', { headers: { authorization: `Bearer ${TOKEN}` } })).json();
    assert.equal(v.version, LUNA_STATUS_VERSION);
    assert.equal(LUNA_STATUS_VERSION, '1.0.0');
  });
});

test('bind validation: tailnet/loopback only, never 0.0.0.0 or public', () => {
  assert.equal(isAllowedBindAddress('100.64.109.116'), true);
  assert.equal(isAllowedBindAddress('100.100.1.2'), true);
  assert.equal(isAllowedBindAddress('127.0.0.1'), true);
  assert.equal(isAllowedBindAddress('0.0.0.0'), false);
  assert.equal(isAllowedBindAddress('::'), false);
  assert.equal(isAllowedBindAddress('8.8.8.8'), false);
  assert.equal(isAllowedBindAddress('192.168.1.5'), false);
  assert.equal(isAllowedBindAddress('100.200.0.1'), false);
  const bad = loadConfig({ LUNA_STATUS_HOST: '0.0.0.0' });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'bind_address_not_tailnet_or_loopback');
  const good = loadConfig({ LUNA_STATUS_HOST: '100.64.109.116', LUNA_STATUS_PORT: '8766' });
  assert.equal(good.ok, true);
  assert.equal(good.config.host, '100.64.109.116');
  const noTailnetEnv = { ...process.env };
  delete noTailnetEnv.LUNA_STATUS_HOST;
  // explicit loopback is allowed for local tests
  assert.equal(loadConfig({ LUNA_STATUS_HOST: '127.0.0.1', LUNA_STATUS_PORT: '0' }).ok, true);
});

test('token file must be protected 600, regular, and long enough (fail-closed)', () => {
  const fx = makeFixture();
  try {
    assert.equal(readTokenFile(fx.tokenFile).ok, true);
    chmodSync(fx.tokenFile, 0o644);
    assert.equal(readTokenFile(fx.tokenFile).error, 'token_file_permissions_too_open');
    chmodSync(fx.tokenFile, 0o600);
    writeFileSync(fx.tokenFile, 'short\n');
    assert.equal(readTokenFile(fx.tokenFile).error, 'token_too_short');
    assert.equal(readTokenFile(join(fx.dir, 'missing-token')).ok, false);
    chmodSync(fx.tokenFile, 0o644);
    assert.throws(() => createLunaStatusServer({
      config: { queueDir: fx.queueDir, tokenFile: fx.tokenFile, host: '127.0.0.1', port: 0 },
    }), /token_file_permissions_too_open/);
    assert.equal(tokenMatches(`Bearer ${TOKEN}`, TOKEN), true);
    assert.equal(tokenMatches(`Bearer ${TOKEN}x`, TOKEN), false);
    assert.equal(tokenMatches(undefined, TOKEN), false);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
});

test('redaction and verification evidence extraction', () => {
  assert.ok(!redact('Bearer abcdef123456 and sk-1234567890abcdefghij').includes('abcdef123456'));
  assert.ok(!redact('sk-1234567890abcdefghij').includes('sk-1234'));
  const v = extractVerification({ state: 'done', outcome: 'succeeded' }, 'npm test — 7/9 passed');
  assert.equal(v.testsPassed, 7);
  assert.equal(v.testsTotal, 9);
  assert.equal(v.status, 'unverified');
  const ok = extractVerification({ state: 'done', outcome: 'succeeded' }, 'בדיקות: 14/14 עברו');
  assert.equal(ok.status, 'verified');
  assert.equal(ok.testsPassed, 14);
  const failed = collectStatus({ queueDir: '/nonexistent-dir', now: NOW });
  assert.equal(failed.overall.stuck, false);
  assert.equal(collectReports({ queueDir: '/nonexistent-dir', now: NOW }).total, 0);
});
