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

test('server proxies /api/stream as SSE from the collector and streams multiple events', async () => {
  const upstream = http.createServer((req, res) => {
    if (req.url !== '/api/stream') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{"error":"not found"}');
      return;
    }
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      connection: 'keep-alive',
    });
    res.write('event: snapshot\ndata: {"seq":1}\n\n');
    const timer = setTimeout(() => {
      if (!res.writableEnded) res.write('event: snapshot\ndata: {"seq":2}\n\n');
    }, 80);
    res.on('close', () => clearTimeout(timer));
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
  const controller = new AbortController();
  try {
    await ready;
    const res = await fetch(`http://127.0.0.1:${appPort}/api/stream`, {
      headers: { Accept: 'text/event-stream' },
      signal: controller.signal,
    });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.ok(res.body, 'SSE response must have a streaming body');
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let body = '';
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && !body.includes('{"seq":2}')) {
      const { done, value } = await reader.read();
      if (done) break;
      body += decoder.decode(value, { stream: true });
    }
    assert.match(body, /event: snapshot/);
    assert.match(body, /"seq":1/);
    assert.match(body, /"seq":2/);
    controller.abort();
    await reader.cancel().catch(() => {});
  } finally {
    controller.abort();
    child.kill('SIGTERM');
    await exited;
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});
