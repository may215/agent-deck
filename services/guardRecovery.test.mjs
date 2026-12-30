import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  acquireGuardLock,
  releaseGuardLock,
  probeHealth,
  createSupervisor,
} from './guard.mjs';

test('guard lock allows only one supervisor per service and reclaims stale locks', () => {
  const lockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-deck-guard-'));
  try {
    const first = acquireGuardLock('collector', { lockDir, pid: 111, alive: () => true });
    assert.equal(first.acquired, true);
    const second = acquireGuardLock('collector', { lockDir, pid: 222, alive: () => true });
    assert.equal(second.acquired, false);
    assert.equal(second.existingPid, 111);
    // Another service is independent.
    const app = acquireGuardLock('app', { lockDir, pid: 222, alive: () => true });
    assert.equal(app.acquired, true);
    releaseGuardLock('collector', { lockDir, pid: 111 });
    releaseGuardLock('app', { lockDir, pid: 222 });
    // Stale lock from a dead pid is reclaimed.
    fs.writeFileSync(path.join(lockDir, '.guard-collector.lock'), JSON.stringify({ pid: 999 }));
    const reclaimed = acquireGuardLock('collector', { lockDir, pid: 333, alive: () => false });
    assert.equal(reclaimed.acquired, true);
    releaseGuardLock('collector', { lockDir, pid: 333 });
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
});

test('probeHealth distinguishes healthy, failing and unreachable endpoints', async () => {
  let status = 200;
  const server = http.createServer((_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end('{"status":"ok"}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    assert.equal(await probeHealth(`http://127.0.0.1:${port}/health`), true);
    status = 503;
    assert.equal(await probeHealth(`http://127.0.0.1:${port}/health`), false);
    await new Promise((resolve) => server.close(resolve));
    assert.equal(await probeHealth(`http://127.0.0.1:${port}/health`, { timeoutMs: 300 }), false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

class FakeChild extends EventEmitter {
  constructor(pid) {
    super();
    this.pid = pid;
    this.exitCode = null;
    this.signalCode = null;
    this.kills = [];
  }
  kill(signal = 'SIGTERM') {
    this.kills.push(signal);
    this.signalCode = signal;
    this.emit('exit', null, signal);
  }
}

test('supervisor restarts an unhealthy child after the failure threshold', async () => {
  let healthy = false;
  let nextPid = 100;
  const spawned = [];
  const logs = [];
  const supervisor = createSupervisor({
    service: 'collector',
    startChild: () => {
      const child = new FakeChild(++nextPid);
      spawned.push(child);
      return child;
    },
    probe: async () => healthy,
    log: (msg) => logs.push(msg),
    healthFailThreshold: 2,
  });

  await supervisor.tick();
  assert.equal(spawned.length, 1, 'spawns a child when no healthy external instance exists');
  assert.equal(spawned[0].kills.length, 0);

  healthy = true;
  await supervisor.tick();
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].kills.length, 0);

  healthy = false;
  await supervisor.tick();
  assert.equal(spawned[0].kills.length, 0, 'one health failure is tolerated');
  await supervisor.tick();
  assert.deepEqual(spawned[0].kills, ['SIGTERM'], 'second failure restarts the child');
  await supervisor.tick();
  assert.equal(spawned.length, 2, 'replacement child starts after the unhealthy one exits');
  assert.ok(logs.some((line) => line.includes('service unhealthy — restarting')));
});

test('supervisor does not spawn duplicates against an external healthy instance', async () => {
  let healthy = true;
  let spawns = 0;
  const logs = [];
  const supervisor = createSupervisor({
    service: 'collector',
    startChild: () => {
      spawns += 1;
      return new FakeChild(200 + spawns);
    },
    probe: async () => healthy,
    log: (msg) => logs.push(msg),
  });
  await supervisor.tick();
  await supervisor.tick();
  assert.equal(spawns, 0, 'healthy external process must not trigger an EADDRINUSE spawn');
  assert.equal(
    logs.filter((line) => line.includes('external healthy instance detected')).length,
    1,
    'external detection is logged once, not every tick'
  );

  healthy = false;
  await supervisor.tick();
  assert.equal(spawns, 1, 'takes over supervision when the external process disappears');
});

test('supervisor pauses on Shabbat/chag and stops its child', async () => {
  let allowed = true;
  let pid = 300;
  const children = [];
  const supervisor = createSupervisor({
    service: 'app',
    startChild: () => {
      const child = new FakeChild(++pid);
      children.push(child);
      return child;
    },
    probe: async () => false,
    allowed: () => allowed,
  });
  await supervisor.tick();
  assert.equal(children.length, 1);
  allowed = false;
  await supervisor.tick();
  assert.deepEqual(children[0].kills, ['SIGTERM']);
  await supervisor.tick();
  assert.equal(children.length, 1, 'does not restart while paused');
});
