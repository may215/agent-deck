import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function listenOnFreePort(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve((server.address() as net.AddressInfo).port);
    });
  });
}

function reserveFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as net.AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });
}

function makeSnapshot(cardCount: number, sampledAt: string) {
  return {
    contractVersion: '1.0.0',
    collectorVersion: '1.1.0',
    sampledAt,
    stale: false,
    host: { queueDir: '/q', stopPresent: false, reportCount: cardCount },
    queue: {
      counts: {
        waiting: cardCount,
        running: 1,
        parked: 0,
        doneToday: 7,
        totalToday: cardCount + 1,
      },
      cards: Array.from({ length: cardCount }, (_, i) => ({
        id: `card-${i + 1}`,
        title: `Card ${i + 1}`,
        status: 'waiting',
        project: 'proj',
      })),
    },
    sessions: [],
    alerts: [],
    totals: {
      tokensToday: 123,
      costTodayUsd: 1.5,
      completedToday: 7,
      costPerCompletedCardUsd: 0.21,
    },
  };
}

test('proxy serves last good snapshot as stale during outage and recovers automatically when collector returns', async () => {
  let upstreamMode: 'fail' | 'ok1' | 'ok2' = 'fail';
  const snap1 = makeSnapshot(3, '2026-12-30T18:00:00.000Z');
  const snap2 = makeSnapshot(5, '2026-12-30T18:01:00.000Z');
  const upstream = http.createServer((req, res) => {
    if (upstreamMode === 'fail') {
      res.writeHead(503, { 'content-type': 'application/json' });
      res.end('{"error":"collector restarting"}');
      return;
    }
    if (req.url === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"status":"ok","version":"1.1.0","contractVersion":"1.0.0"}');
      return;
    }
    if (req.url === '/api/snapshot') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(upstreamMode === 'ok1' ? snap1 : snap2));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"error":"not found"}');
  });
  const upstreamPort = await listenOnFreePort(upstream);
  const appPort = await reserveFreePort();
  const child = spawn(
    process.execPath,
    [path.join(APP_ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server.ts'],
    {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(appPort),
        AGENT_DECK_COLLECTOR_URL: `http://127.0.0.1:${upstreamPort}`,
        AGENT_DECK_UPSTREAM_TIMEOUT_MS: '500',
        AGENT_DECK_UPSTREAM_RETRIES: '1',
        AGENT_DECK_UPSTREAM_RETRY_DELAY_MS: '20',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  let logs = '';
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`app did not start: ${logs}`)), 6000);
    const onData = (chunk: Buffer) => {
      logs += String(chunk);
      if (logs.includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`app exited early code=${code}: ${logs}`));
    });
  });
  const base = `http://127.0.0.1:${appPort}`;
  try {
    await ready;

    // No cached snapshot yet: honest 502 with retryable hint (never fabricated data).
    const cold = await fetch(`${base}/api/snapshot`);
    assert.equal(cold.status, 502);
    const coldBody = (await cold.json()) as Record<string, unknown>;
    assert.equal(coldBody.error, 'collector unreachable');
    assert.equal(coldBody.retryable, true);
    const coldHealth = await fetch(`${base}/api/collector-health`);
    assert.equal(coldHealth.status, 502);
    const coldHealthBody = (await coldHealth.json()) as Record<string, unknown>;
    assert.equal(coldHealthBody.status, 'unreachable');

    // Collector healthy: real snapshot cached and served as fresh.
    upstreamMode = 'ok1';
    const fresh = await fetch(`${base}/api/snapshot`);
    assert.equal(fresh.status, 200);
    assert.equal(fresh.headers.get('x-collector-stale'), 'false');
    const freshBody = (await fresh.json()) as any;
    assert.equal(freshBody.stale, false);
    assert.equal(freshBody.queue.counts.waiting, 3);
    assert.equal(freshBody.queue.counts.running, 1);
    assert.equal(freshBody.queue.cards.length, 3);
    assert.equal(freshBody.totals.tokensToday, 123);
    assert.equal(freshBody.sampledAt, snap1.sampledAt);
    const okHealth = await fetch(`${base}/api/collector-health`);
    assert.equal(okHealth.status, 200);

    // Collector outage: proxy returns 200 stale cached snapshot instead of 502.
    upstreamMode = 'fail';
    const stale = await fetch(`${base}/api/snapshot`);
    assert.equal(stale.status, 200, 'outage must not surface a 502 to the deck');
    assert.equal(stale.headers.get('x-collector-stale'), 'true');
    const staleBody = (await stale.json()) as any;
    assert.equal(staleBody.stale, true);
    assert.equal(staleBody.staleReason, 'collector unreachable');
    assert.equal(staleBody.queue.counts.waiting, 3);
    assert.equal(staleBody.queue.cards.length, 3);
    assert.equal(staleBody.totals.tokensToday, 123);
    assert.equal(staleBody.sampledAt, snap1.sampledAt);
    const downHealth = await fetch(`${base}/api/collector-health`);
    assert.equal(downHealth.status, 502);
    const downHealthBody = (await downHealth.json()) as Record<string, unknown>;
    assert.equal(downHealthBody.cachedSnapshotAvailable, true);

    // Collector returns: next request automatically recovers to fresh data.
    upstreamMode = 'ok2';
    const recovered = await fetch(`${base}/api/snapshot`);
    assert.equal(recovered.status, 200);
    assert.equal(recovered.headers.get('x-collector-stale'), 'false');
    const recoveredBody = (await recovered.json()) as any;
    assert.equal(recoveredBody.stale, false);
    assert.equal(recoveredBody.queue.counts.waiting, 5);
    assert.equal(recoveredBody.queue.cards.length, 5);
    assert.equal(recoveredBody.sampledAt, snap2.sampledAt);
    assert.equal((await fetch(`${base}/api/collector-health`)).status, 200);
  } finally {
    child.kill('SIGTERM');
    await exited;
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});
