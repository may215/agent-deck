import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createServer as createNetServer } from 'node:net';
import { request as httpRequest } from 'node:http';
import {
  collectSnapshot,
  redact,
  normalizeProjects,
  applyOutboxStatuses,
  MAX_JSON_BYTES,
} from '../src/collector.js';
import {
  BUILTIN_HOLIDAYS,
  sunsetUtc,
  isShabbat,
  isChag,
  isAllowed,
  normalizeHolidays,
  parseGuardFlag,
  evaluateGuard,
} from '../src/guard.js';
import {
  createCollectorServer,
  loadConfig,
  normalizeConfig,
  isAllowedBindHost,
  isAllowedHostHeader,
  isLoopbackHost,
  isTailscaleHost,
  snapshotSignature,
  MAX_SSE_CLIENTS,
  DEFAULT_HOST,
  DEFAULT_PORT,
  VERSION,
} from '../src/server.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

const FIXED_NOW = new Date('2026-12-30T09:00:05.000Z'); // Wednesday, not Yom Tov

async function tempDir(t) {
  const dir = await mkdtemp(join(tmpdir(), 'collector-lite-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function writeAt(path, content) {
  await mkdir(dirname(path), { recursive: true });
  const payload = typeof content === 'string' ? content : JSON.stringify(content);
  await writeFile(path, payload);
}

async function writeProject(dataDir, name, files) {
  for (const [rel, content] of Object.entries(files)) {
    await writeAt(join(dataDir, name, rel), content);
  }
}

function baseOpts(extra = {}) {
  return { now: FIXED_NOW, env: {}, guardEnabled: false, ...extra };
}

async function openSse(url, headers = {}) {
  const controller = new AbortController();
  const res = await fetch(url, { headers, signal: controller.signal });
  const events = [];
  const comments = [];
  let ended = false;
  if (res.ok && res.body) {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const parseBlock = (block) => {
      let event = 'message';
      let data = null;
      let isComment = false;
      for (const line of block.split('\n')) {
        if (line.startsWith(':')) isComment = true;
        else if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) {
          const d = line.slice(5).trim();
          data = data === null ? d : `${data}\n${d}`;
        }
      }
      if (isComment && data === null) comments.push(block);
      else events.push({ event, data: data === null ? null : JSON.parse(data) });
    };
    (async () => {
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            ended = true;
            break;
          }
          buffer += decoder.decode(value, { stream: true });
          let idx;
          while ((idx = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            if (block.trim()) parseBlock(block);
          }
        }
      } catch (err) {
        if (err && err.name !== 'AbortError') throw err;
        ended = true;
      }
    })();
  }
  const waitFor = async (predicate, timeoutMs = 2500) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (predicate({ events, comments, ended, status: res.status })) return true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return predicate({ events, comments, ended, status: res.status });
  };
  return {
    res,
    events,
    comments,
    waitFor,
    isEnded: () => ended,
    close: () => controller.abort(),
  };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function rawHttpRequest(port, { method = 'GET', path = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d.toString(); });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Guard math
// ---------------------------------------------------------------------------

test('guard: built-in holidays exact 2026-2028 list; sunrise math and Shabbat boundaries', () => {
  assert.deepEqual([...BUILTIN_HOLIDAYS], [
    '2026-04-02', '2026-04-08', '2026-05-22',
    '2026-09-12', '2026-09-13', '2026-09-21', '2026-09-26', '2026-10-03',
    '2027-04-22', '2027-04-28', '2027-06-11',
    '2027-10-02', '2027-10-03', '2027-10-11', '2027-10-16', '2027-10-23',
    '2028-04-11', '2028-04-17', '2028-05-31',
    '2028-09-21', '2028-09-22', '2028-09-30', '2028-10-05', '2028-10-12',
  ]);

  const friday = [2027, 1, 1];
  const candle = Math.ceil(sunsetUtc(...friday) - 18 * 60000);
  assert.equal(isShabbat(new Date(candle - 1)), false);
  assert.equal(isShabbat(new Date(candle)), true);
  assert.equal(isShabbat(new Date(candle + 60000)), true);
  // Thursday before is allowed
  assert.equal(isShabbat(new Date(candle - 2 * 60000)), false);

  const saturday = [2027, 1, 2];
  const nightfall = Math.floor(sunsetUtc(...saturday) + 45 * 60000);
  assert.equal(isShabbat(new Date(nightfall)), true);
  assert.equal(isShabbat(new Date(nightfall + 1)), false);

  // Mid-week ordinary day is allowed
  assert.equal(isShabbat(FIXED_NOW), false);
  assert.equal(isAllowed(FIXED_NOW, BUILTIN_HOLIDAYS), true);
});

test('guard: Yom Tov boundaries, injected now, holiday override rules', () => {
  // 2026-04-02: starts sunset 2026-04-01 - 18m, ends sunset 2026-04-02 + 45m
  const start = Math.ceil(sunsetUtc(2026, 4, 1) - 18 * 60000);
  const end = Math.floor(sunsetUtc(2026, 4, 2) + 45 * 60000);
  assert.equal(isChag(new Date(start - 1)), false);
  assert.equal(isChag(new Date(start)), true);
  assert.equal(isChag(new Date(end)), true);
  assert.equal(isChag(new Date(end + 1)), false);
  assert.equal(evaluateGuard({ now: new Date(start), enabled: true }).reason, 'holiday');
  assert.equal(evaluateGuard({ now: new Date(start), enabled: true }).paused, true);
  assert.equal(evaluateGuard({ now: new Date(start - 1), enabled: true }).paused, false);

  // Override validity rules
  assert.deepEqual(normalizeHolidays('2027-01-01, nope, 2026-02-30, 2027-01-01'), ['2027-01-01']);
  assert.deepEqual(normalizeHolidays('bad, also-bad'), [...BUILTIN_HOLIDAYS]);
  assert.deepEqual(normalizeHolidays(''), [...BUILTIN_HOLIDAYS]);
  assert.deepEqual(normalizeHolidays(undefined), [...BUILTIN_HOLIDAYS]);

  // Custom holiday applies at its start; built-in does not know it.
  const customStart = Math.ceil(sunsetUtc(2026, 12, 30) - 18 * 60000);
  const atCustom = new Date(customStart + 60000);
  assert.equal(evaluateGuard({ now: atCustom, enabled: true }).paused, false);
  const withOverride = evaluateGuard({ now: atCustom, enabled: true, holidays: ['2026-12-31'] });
  assert.deepEqual(withOverride, { enabled: true, paused: true, reason: 'holiday' });

  // Guard off allows Friday night; invalid flag is rejected.
  const candle = Math.ceil(sunsetUtc(2027, 1, 1) - 18 * 60000);
  assert.equal(evaluateGuard({ now: new Date(candle), enabled: false }).paused, false);
  assert.deepEqual(parseGuardFlag('off'), { ok: true, enabled: false });
  assert.equal(parseGuardFlag(undefined).enabled, true);
  assert.equal(parseGuardFlag('maybe').ok, false);
});

// ---------------------------------------------------------------------------
// Collector: multi-project reconciliation + contract + redaction
// ---------------------------------------------------------------------------

test('collector: multi-project snapshot reconciles counts/totals, namespaces ids, aggregates lanes', async (t) => {
  const dataDir = await tempDir(t);
  await writeProject(dataDir, 'alpha', {
    'queue-main.json': {
      queue_id: 'q-alpha-main',
      cards: [
        {
          id: 'a1', title: 'Alpha waiting', lane: 'main', tokens: 100, costUsd: 1.5,
          model: { providerID: 'p', id: 'm1', variant: 'v1' },
          modelSwitches: [{ at: '2026-12-30T08:00:00Z', from: 'm0', to: 'm1' }],
          prompt: 'do work', updatedAt: '2026-12-30T08:50:00.000Z', directory: '/secret/abs/path',
          startedAt: '2026-12-30T08:05:00.000Z', elapsedMinutes: 12.5, currentStep: 'step 2',
          stopCondition: 'done when green', decisionPrompt: 'choose sk-abcdefghijklmnopqrstuvwx',
          sessionId: 'sess-1',
        },
        { id: 'a2', title: 'Alpha done', lane: 'main', tokens: 50, costUsd: 0.5, verified: true, updatedAt: '2026-12-30T08:40:00.000Z' },
        { id: 'a3', title: 'Alpha parked', lane: 'main', tokens: 10, costUsd: 0.1, status: 'parked' },
      ],
    },
    'queue-outbox-main.json': { queue_id: 'q-alpha-main', state: 'idle', results: ['a2'], updated_at: '2026-12-30T08:45:00.000Z' },
    'outbox-main.json': { id: 'a1', lane: 'main', state: 'running', updated_at: '2026-12-30T08:55:00.000Z', results: [], waiting: [] },
    'state-main.json': { processed: [1, 2, 3], rejected: [1] },
    'queue-side.json': {
      queue_id: 'q-alpha-side',
      cards: [{ id: 's1', title: 'Alpha side card', lane: 'side', tokens: 20, costUsd: 0.25 }],
    },
    'state-side.json': { processed: [1], rejected: [] },
    'reports/main-r1.json': { id: 'r-card', state: 'failed', title: 'Report fail main', updated_at: '2026-12-30T08:30:00.000Z' },
    'reports/side-r2.json': { id: 'r-card2', outcome: 'budget exceeded', title: 'Report budget side' },
    'reports/notes.md': '# report',
    'reports/main-broken.json': '{bad json',
    'reports/other.txt': 'ignored',
    'STOP-side': '',
    'status.json': {
      info: { version: '1.2.3', secretKey: 'should-not-leak' },
      sessions: {
        data: [
          {
            id: 'sess1', title: 'Session alpha', model: 'p/m2',
            tokens: { input: 10, output: 5, reasoning: 1, cache: { read: 2, write: 3 } },
            cost: 0.2, location: { directory: '/x/y' }, parentId: 'parent1',
          },
        ],
      },
      active: { data: { sess1: { type: 'running' } } },
    },
  });
  await writeProject(dataDir, 'beta', {
    'queue.json': {
      queue_id: 'q-beta-main',
      cards: [
        { id: 'a1', title: 'Beta card same raw id', lane: 'main', tokens: 7, costUsd: 0.25, project: 'alpha', directory: '/tmp/alpha', sessionId: 42, verified: false },
      ],
    },
    'queue-outbox.json': { state: 'idle', results: [{ id: 'a1', state: 'done' }] },
    'reports/side-b.md': 'side report',
    'reports/plain.json': { id: 'plain-card', state: 'error: crash', title: 'Beta plain report' },
    'STOP': '',
    'status.json': {
      sessions: [{ id: 'sess1', title: 'Beta sess', modelSwitches: [] }],
      active: { data: { sess1: { type: 'idle' } } },
    },
  });

  const snap = await collectSnapshot({ dataDir, ...baseOpts() });

  assert.equal(snap.contractVersion, '1.0.0');
  assert.equal(snap.sampledAt, FIXED_NOW.toISOString());
  assert.equal(snap.stale, false);
  assert.equal(snap.host.queueDir, null);
  assert.deepEqual(snap.host.status, { opencodeVersion: '1.2.3' });
  assert.equal(snap.host.opencodeVersion, '1.2.3');
  assert.equal(snap.heartbeat.heartbeatAt, FIXED_NOW.toISOString());
  assert.equal(snap.heartbeat.lastCollectionAt, FIXED_NOW.toISOString());
  assert.deepEqual(snap.guard, { enabled: false, paused: false, reason: null });
  assert.deepEqual(snap.projects.map((p) => p.project), ['alpha', 'beta']);
  assert.ok(!JSON.stringify(snap).includes(dataDir), 'snapshot must not contain the data root path');
  assert.ok(!JSON.stringify(snap).includes('/secret/abs/path'));
  assert.ok(!JSON.stringify(snap).includes('secretKey'));

  // Cards: namespaced, non-spread, spoofed project ignored
  const cardIds = snap.queue.cards.map((c) => c.id);
  assert.deepEqual(cardIds, ['alpha:a1', 'alpha:a2', 'alpha:a3', 'alpha:s1', 'beta:a1']);
  const a1 = snap.queue.cards.find((c) => c.id === 'alpha:a1');
  assert.equal(a1.sourceId, 'a1');
  assert.equal(a1.project, 'alpha');
  assert.equal(a1.status, 'running');
  assert.equal(a1.model, 'p/m1');
  assert.equal(a1.modelVariant, 'v1');
  assert.deepEqual(a1.modelSwitches, [{ at: '2026-12-30T08:00:00Z', from: 'm0', to: 'm1' }]);
  assert.equal(a1.prompt, 'do work');
  assert.equal('directory' in a1, false);
  // Card contract fields survive sanitized; secret in decisionPrompt is redacted
  assert.equal(a1.startedAt, '2026-12-30T08:05:00.000Z');
  assert.equal(a1.elapsedMinutes, 12.5);
  assert.equal(a1.currentStep, 'step 2');
  assert.equal(a1.stopCondition, 'done when green');
  assert.equal(a1.decisionPrompt, 'choose [redacted]');
  assert.equal(a1.sessionId, 'sess-1');
  assert.ok(a1.createdAt === null || typeof a1.createdAt === 'string');
  const a2 = snap.queue.cards.find((c) => c.id === 'alpha:a2');
  assert.equal(a2.status, 'done');
  assert.equal(a2.verified, true);
  const a3 = snap.queue.cards.find((c) => c.id === 'alpha:a3');
  assert.equal(a3.status, 'parked');
  const b1 = snap.queue.cards.find((c) => c.id === 'beta:a1');
  assert.equal(b1.sourceId, 'a1');
  assert.equal(b1.project, 'beta');
  assert.equal(b1.status, 'done');
  assert.equal('directory' in b1, false);
  assert.equal(b1.sessionId, '42');

  // Sessions
  assert.deepEqual(snap.sessions.map((s) => s.id), ['alpha:sess1', 'beta:sess1']);
  const alphaSess = snap.sessions.find((s) => s.id === 'alpha:sess1');
  assert.equal(alphaSess.sourceId, 'sess1');
  assert.equal(alphaSess.project, 'alpha');
  assert.equal(alphaSess.parentId, 'alpha:parent1');
  assert.equal(alphaSess.status, 'busy');
  assert.equal(alphaSess.model, 'p/m2');
  assert.deepEqual(alphaSess.tokens, { input: 10, output: 5, reasoning: 1, cacheRead: 2, cacheWrite: 3 });
  assert.equal(alphaSess.tokensTotal, 16);
  assert.equal(alphaSess.costUsd, 0.2);
  assert.equal(alphaSess.modelSwitches, null);
  const betaSess = snap.sessions.find((s) => s.id === 'beta:sess1');
  assert.equal(betaSess.status, 'idle');
  assert.deepEqual(betaSess.modelSwitches, []);

  // Failures (namespaced per project, report over outbox, malformed skipped)
  const failureIds = snap.failures.map((f) => f.id).sort();
  assert.deepEqual(failureIds, ['alpha:r-card', 'alpha:r-card2', 'beta:plain-card']);
  const f1 = snap.failures.find((f) => f.id === 'alpha:r-card');
  assert.equal(f1.project, 'alpha');
  assert.equal(f1.sourceId, 'r-card');
  assert.equal(f1.cardId, 'alpha:r-card');
  assert.equal(f1.kind, 'failed');
  assert.equal(f1.lane, 'main');
  assert.equal(f1.source, 'report');
  const f2 = snap.failures.find((f) => f.id === 'alpha:r-card2');
  assert.equal(f2.kind, 'budget');
  assert.equal(f2.lane, 'side');
  const f3 = snap.failures.find((f) => f.id === 'beta:plain-card');
  assert.equal(f3.project, 'beta');
  assert.equal(f3.lane, null);
  assert.equal(f3.kind, 'error');

  // Reports counted main/side/unlabeled per project and aggregate
  assert.deepEqual(snap.host.reports, { total: 5, main: 1, side: 2, unlabeled: 2 });
  assert.equal(snap.host.reportCount, 5);
  const alphaP = snap.projects.find((p) => p.project === 'alpha');
  const betaP = snap.projects.find((p) => p.project === 'beta');
  assert.deepEqual(alphaP.reports, { total: 3, main: 1, side: 1, unlabeled: 1 });
  assert.deepEqual(betaP.reports, { total: 2, main: 0, side: 1, unlabeled: 1 });

  // STOP alerts carry project; only stopped lane alerted
  const stopAlerts = snap.alerts.filter((a) => a.kind === 'stop');
  assert.ok(stopAlerts.some((a) => a.id === 'stop-present:beta' && a.project === 'beta' && a.lane === null));
  assert.ok(stopAlerts.some((a) => a.id === 'stop-present-side:alpha' && a.project === 'alpha' && a.lane === 'side'));
  assert.ok(!stopAlerts.some((a) => a.project === 'alpha' && a.lane === 'main'));
  assert.ok(!stopAlerts.some((a) => a.project === 'alpha' && a.lane === null));
  // Parked + unverified done alerts
  assert.ok(snap.alerts.some((a) => a.kind === 'needs-decision' && a.cardId === 'alpha:a3' && a.project === 'alpha'));
  assert.ok(snap.alerts.some((a) => a.kind === 'unverified-done' && a.cardId === 'beta:a1' && a.project === 'beta'));
  assert.ok(!snap.alerts.some((a) => a.kind === 'unverified-done' && a.cardId === 'alpha:a2'));
  // beta has only a done card -> project queue-empty; alpha still has active cards
  assert.ok(snap.alerts.some((a) => a.kind === 'queue-empty' && a.project === 'beta'));
  assert.ok(!snap.alerts.some((a) => a.kind === 'queue-empty' && a.project === 'alpha'));

  // top-level stop/lanes aggregation
  assert.equal(snap.queue.stopPresent, true);
  assert.equal(snap.host.stopPresent, true);
  assert.deepEqual(snap.queue.stop, {
    global: true,
    lanes: { main: { present: false, source: null }, side: { present: true, source: null } },
  });
  assert.deepEqual(snap.host.stop, snap.queue.stop);
  assert.equal(snap.lanes.main.queueId, null);
  assert.equal(snap.lanes.main.outbox, null);
  assert.equal(snap.lanes.main.currentOutbox, null);
  assert.equal(snap.lanes.main.cardCount, 4);
  assert.equal(snap.lanes.side.cardCount, 1);
  assert.deepEqual(snap.lanes.main.state, { processed: 3, rejected: 1 });
  assert.deepEqual(snap.lanes.side.state, { processed: 1, rejected: 0 });
  assert.equal(snap.lanes.main.reports, 1);
  assert.equal(snap.lanes.side.reports, 2);
  assert.equal(snap.lanes.main.stop.present, false);
  assert.equal(snap.lanes.side.stop.present, true);
  assert.deepEqual(snap.host.lanes, snap.lanes);

  // project lane detail preserved
  assert.equal(alphaP.lanes.main.queueId, 'q-alpha-main');
  assert.equal(alphaP.lanes.main.outbox.state, 'idle');
  assert.equal(alphaP.lanes.main.outbox.results, 1);
  assert.equal(alphaP.lanes.main.currentOutbox.id, 'a1');
  assert.equal(alphaP.lanes.main.currentOutbox.state, 'running');
  assert.deepEqual(alphaP.lanes.main.state, { processed: 3, rejected: 1 });
  assert.equal(betaP.lanes.main.queueId, 'q-beta-main');
  assert.equal(betaP.lanes.side.queueId, null);

  // Counts/totals reconcile
  const sumField = (field) => snap.projects.reduce((sum, p) => sum + p.counts[field], 0);
  for (const field of ['waiting', 'running', 'parked', 'doneToday', 'totalToday']) {
    assert.equal(sumField(field), snap.queue.counts[field], `counts.${field} reconcile`);
  }
  assert.deepEqual(snap.queue.counts, { waiting: 1, running: 1, parked: 1, doneToday: 2, totalToday: 5 });
  assert.equal(snap.projects.reduce((s, p) => s + p.totals.tokensToday, 0), snap.totals.tokensToday);
  assert.equal(snap.projects.reduce((s, p) => s + p.totals.costTodayUsd, 0).toFixed(2), snap.totals.costTodayUsd.toFixed(2));
  assert.equal(snap.totals.tokensToday, 187);
  assert.equal(snap.totals.costTodayUsd, 2.6);
  assert.equal(snap.totals.completedToday, 2);
  assert.equal(snap.totals.costPerCompletedCardUsd, 1.3);
});

// ---------------------------------------------------------------------------
// Collector: empty/malformed inputs, isolation, symlinks, allowlist, redaction
// ---------------------------------------------------------------------------

test('collector: nonexistent/empty root is zero-safe with queue-empty', async (t) => {
  const root = await tempDir(t);
  const missing = join(root, 'does-not-exist');
  const snap = await collectSnapshot({ dataDir: missing, ...baseOpts() });
  assert.equal(snap.projects.length, 0);
  assert.deepEqual(snap.queue.cards, []);
  assert.deepEqual(snap.queue.counts, { waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0 });
  assert.deepEqual(snap.totals, { tokensToday: 0, costTodayUsd: 0, completedToday: 0, costPerCompletedCardUsd: null });
  assert.equal(snap.host.queueDir, null);
  assert.equal(snap.alerts.length, 1);
  assert.equal(snap.alerts[0].kind, 'queue-empty');
  assert.equal(snap.alerts[0].project, null);
  assert.equal(snap.sampledAt, FIXED_NOW.toISOString());

  const emptyRoot = join(root, 'empty-root');
  await mkdir(emptyRoot);
  const snap2 = await collectSnapshot({ dataDir: emptyRoot, ...baseOpts() });
  assert.equal(snap2.projects.length, 0);
  assert.ok(snap2.alerts.some((a) => a.kind === 'queue-empty'));

  const emptyProject = join(root, 'with-empty-project');
  await mkdir(join(emptyProject, 'emptyproj'), { recursive: true });
  const snap3 = await collectSnapshot({ dataDir: emptyProject, ...baseOpts() });
  assert.deepEqual(snap3.projects.map((p) => p.project), ['emptyproj']);
  assert.ok(snap3.alerts.some((a) => a.kind === 'queue-empty' && a.project === 'emptyproj'));
});

test('collector: symlinks, project spoof, unsafe names, malformed/oversized JSON and allowlist are contained', async (t) => {
  const root = await tempDir(t);
  const dataDir = join(root, 'data');
  const outside = join(root, 'outside');
  await mkdir(outside, { recursive: true });
  await writeAt(join(outside, 'queue-main.json'), {
    queue_id: 'evil',
    cards: [{ id: 'evil1', title: 'Outside card' }],
  });
  await writeAt(join(outside, 'reports/main-evil.json'), { id: 'evil', state: 'failed' });

  // Valid project with symlinked files/dirs pointing outside
  await writeProject(dataDir, 'safe', {
    'queue-side.json': { queue_id: 'q-safe-side', cards: [{ id: 's1', title: 'Safe side', lane: 'side' }] },
    'queue.json': { queue_id: 'q-safe-main', cards: [{ id: 'm1', title: 'Safe main', lane: 'main', project: 'other' }] },
    'reports/main-ok.json': { id: 'ok', state: 'failed', title: 'ok report' },
    'reports/main-link.json': '',
  });
  await rm(join(dataDir, 'safe/reports/main-link.json'));
  await symlink(join(outside, 'reports/main-evil.json'), join(dataDir, 'safe/reports/main-link.json'));
  await symlink(join(outside, 'queue-main.json'), join(dataDir, 'safe/queue-main.json'));
  await symlink(outside, join(dataDir, 'linkproj'));

  // Oversized queue and malformed queue
  const big = 'x'.repeat(MAX_JSON_BYTES + 10);
  await writeAt(join(dataDir, 'big', 'queue-main.json'), `{"cards":[{"id":"big1","title":"${big}"}]}`);
  await writeAt(join(dataDir, 'badjson', 'queue-main.json'), '{not json');
  await writeAt(join(dataDir, 'badjson', 'status.json'), '{broken');
  await writeAt(join(dataDir, 'badjson', 'reports/main-x.json'), '{broken');

  // Unsafe project directory names
  await writeAt(join(dataDir, 'Bad Name', 'queue-main.json'), { cards: [{ id: 'x1' }] });
  await writeAt(join(dataDir, '.hidden', 'queue-main.json'), { cards: [{ id: 'x2' }] });
  await writeAt(join(dataDir, 'Upper', 'queue-main.json'), { cards: [{ id: 'x3' }] });

  const snap = await collectSnapshot({ dataDir, ...baseOpts() });
  assert.deepEqual(snap.projects.map((p) => p.project), ['badjson', 'big', 'safe']);
  // Symlinked outside content never appears
  assert.deepEqual(snap.queue.cards.map((c) => c.id), ['safe:m1', 'safe:s1']);
  assert.ok(!JSON.stringify(snap).includes('evil1'));
  assert.ok(!JSON.stringify(snap).includes('big1'));
  assert.equal(snap.projects.find((p) => p.project === 'safe').reports.total, 1);
  assert.equal(snap.projects.find((p) => p.project === 'safe').reports.main, 1);
  const safeMain = snap.queue.cards.find((c) => c.id === 'safe:m1');
  // Raw project spoof is overridden by directory name
  assert.equal(safeMain.project, 'safe');
  assert.equal(snap.projects.find((p) => p.project === 'safe').lanes.main.queueId, 'q-safe-main');
  assert.equal(snap.projects.find((p) => p.project === 'safe').lanes.side.queueId, 'q-safe-side');

  // Allowlist: invalid entries ignored, only valid existing project allowed
  const filtered = await collectSnapshot({ dataDir, ...baseOpts({ projects: ['safe', 'bad name', 'missing'] }) });
  assert.deepEqual(filtered.projects.map((p) => p.project), ['safe']);
  assert.deepEqual(filtered.queue.cards.map((c) => c.id), ['safe:m1', 'safe:s1']);
  const filteredString = await collectSnapshot({ dataDir, ...baseOpts({ projects: 'big, bad!' }) });
  assert.deepEqual(filteredString.projects.map((p) => p.project), ['big']);
  assert.deepEqual(normalizeProjects('a, b,../x,A,a'), ['a', 'b']);
  assert.deepEqual(normalizeProjects(null), []);
});

test('collector: secret redaction across all strings and secret-named keys dropped', async (t) => {
  const dataDir = await tempDir(t);
  const fakeSk = 'sk-abcdefghijklmnopqrstuvwx';
  const fakeGhp = 'ghp_abcdefghijklmnopqrstuvwxyz';
  const fakeGhO = 'gho_FAKE1234567890abcdef';
  const fakeGithubPat = 'github_pat_FAKE1234567890abcdef';
  const fakeAws = 'AKIAABCDEFGHIJKLMNOP'; // gitleaks:allow
  const fakeGoogle = 'AIzaSyFAKE1234567890abcdefghij';
  const fakeGitlab = 'glpat-FAKE1234567890abcd';
  const fakeTskey = 'tskey-auth-abcdefghijklmnop';
  const fakeToken = 'fake-token-value-0123456789';
  const fakeBearer = 'Bearer abcdefghijklmnop';
  const fakePem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEtruncatedfake';
  const fakeClientSecret = 'client_secret=clientsecretvalue123';
  const fakeXApiKey = 'x-api-key: xapikeyvalue123';
  const envToken = 'env-secret-token-xyz';
  await writeProject(dataDir, 'proj', {
    'queue-main.json': {
      cards: [
        {
          id: 'c1',
          title: `Fix ${fakeSk} leak`,
          prompt: `use ${fakeSk} and ${fakeToken}`,
          report: `report ${fakeBearer}`,
          apiKey: 'never-show-api-key',
          password: 'never-show-password',
          token: 'never-show-token-key',
          modelSwitches: [
            { at: '2026-12-30T08:00:00Z', from: `model-${fakeGhp}`, to: `model-${fakeTskey}` },
            'malformed-entry',
          ],
          lane: 'main',
          decisionPrompt: `token ${fakeGithubPat} ${fakeGhO} ${fakeAws} ${fakeGoogle} ${fakeGitlab}`,
        },
        {
          id: 'c2',
          title: `Keys ${fakeClientSecret}`,
          prompt: `${fakeXApiKey}\n${fakePem}`,
          lane: 'main',
        },
      ],
    },
    'reports/main-sec.json': {
      id: 'sec1', state: `failed: ${fakeSk}`, title: `Report ${fakeTskey}`, reason: `password=hunter2`,
    },
    // Secret-bearing card ids in reports and outboxes must not leak via failure ids
    'reports/main-id-report.json': {
      id: `report-sk-${'Z'.repeat(20)}`, state: 'failed', title: 'secret id report',
    },
    'reports/main-id-token.json': {
      id: `tokenid-${envToken}`, state: 'failed', title: 'token id report',
    },
    'queue-outbox-main.json': {
      results: [{ id: `outbox-github_pat_${'Y'.repeat(20)}`, state: 'failed', title: 'outbox secret id fail' }],
    },
    'status.json': {
      info: { version: '9.9.9', apiKey: 'never-show-version-key' },
      sessions: [
        {
          id: 's1', title: `Session ${fakeSk}`, modelSwitches: [{ at: `t-${fakeGhp}`, from: `f-${fakeSk}`, to: `t-${fakeToken}` }],
        },
      ],
    },
  });

  const snap = await collectSnapshot({ dataDir, ...baseOpts({ extraSecrets: [fakeToken], env: { AGENT_DECK_TOKEN: envToken } }) });
  const json = JSON.stringify(snap);
  for (const forbidden of [
    fakeSk, fakeGhp, fakeGhO, fakeGithubPat, fakeAws, fakeGoogle, fakeGitlab,
    fakeTskey, fakeToken, 'env-secret-token-xyz', 'never-show-api-key', 'never-show-password',
    'never-show-token-key', 'never-show-version-key', 'hunter2', 'abcdefghijklmnop',
    'MIIEtruncatedfake', 'clientsecretvalue123', 'xapikeyvalue123',
    'Z'.repeat(20), 'Y'.repeat(20),
  ]) {
    assert.ok(!json.includes(forbidden), `secret must not leak: ${forbidden}`);
  }
  // Failure ids stay namespaced and redacted
  const reportIdFailure = snap.failures.find((f) => f.title === 'secret id report');
  assert.ok(reportIdFailure.id.startsWith('proj:'));
  assert.ok(reportIdFailure.id.includes('[redacted]'));
  assert.equal(reportIdFailure.cardId, reportIdFailure.id);
  assert.equal(reportIdFailure.sourceId, reportIdFailure.id.slice('proj:'.length));
  const outboxIdFailure = snap.failures.find((f) => f.title === 'outbox secret id fail');
  assert.ok(outboxIdFailure.id.startsWith('proj:'));
  assert.ok(outboxIdFailure.id.includes('[redacted]'));
  assert.ok(!outboxIdFailure.id.includes('github_pat_'));
  const tokenIdFailure = snap.failures.find((f) => f.title === 'token id report');
  assert.ok(tokenIdFailure.id.startsWith('proj:'));
  assert.ok(tokenIdFailure.id.includes('[redacted]'));
  assert.ok(!tokenIdFailure.id.includes(envToken));
  // Additional pattern assertions on the raw cards
  const c1 = snap.queue.cards.find((c) => c.id === 'proj:c1');
  assert.ok(c1.decisionPrompt.includes('[redacted]'));
  const c2 = snap.queue.cards.find((c) => c.id === 'proj:c2');
  assert.ok(c2.title.includes('[redacted]'));
  assert.ok(!c2.prompt.includes('-----BEGIN'));
  assert.ok(c2.prompt.includes('[redacted]'));
  const card = snap.queue.cards[0];
  assert.ok(card.title.includes('[redacted]'));
  assert.ok(card.prompt.includes('[redacted]'));
  assert.equal('apiKey' in card, false);
  assert.equal('password' in card, false);
  assert.equal('token' in card, false);
  assert.equal(card.modelSwitches.length, 1);
  assert.ok(card.modelSwitches[0].from.includes('[redacted]'));
  const session = snap.sessions[0];
  assert.ok(session.title.includes('[redacted]'));
  assert.equal(session.modelSwitches.length, 1);
  assert.ok(session.modelSwitches[0].to.includes('[redacted]'));
  const failure = snap.failures.find((f) => f.sourceId === 'sec1');
  assert.ok(failure.reason.includes('[redacted]'));
  assert.equal(snap.host.status.opencodeVersion, '9.9.9');
  assert.ok(json.includes('[redacted]'));
  // redact helper direct
  assert.ok(!redact(`x ${fakeSk} ${fakeBearer}`, [fakeToken]).includes(fakeSk));
});

// ---------------------------------------------------------------------------
// Collector: outbox mapping, sessions variants, failures dedupe, STOP/alerts
// ---------------------------------------------------------------------------

test('collector: outbox status mapping and failure dedupe per project', async (t) => {
  const dataDir = await tempDir(t);
  await writeProject(dataDir, 'one', {
    'queue-main.json': {
      queue_id: 'q1',
      cards: [
        { id: 'done1', title: 'done by result', lane: 'main' },
        { id: 'run1', title: 'running by current', lane: 'main' },
        { id: 'wait1', title: 'waiting', lane: 'main' },
        { id: 'park1', title: 'parked raw', lane: 'main', status: 'parked' },
        { id: 'dup', title: 'dup card', lane: 'main' },
      ],
    },
    'queue-outbox-main.json': {
      state: 'idle',
      results: [
        { id: 'done1', state: 'done' },
        { id: 'dup', state: 'failed', title: 'outbox dup fail' },
      ],
      updated_at: '2026-12-30T08:00:00.000Z',
    },
    'outbox-main.json': { id: 'run1', state: 'running' },
    'reports/main-dup.json': { id: 'dup', state: 'error', title: 'report dup fail', updated_at: '2026-12-30T08:10:00.000Z' },
    'reports/main-only.json': { id: 'only', outcome: 'timeout', title: 'only report' },
  });
  await writeProject(dataDir, 'two', {
    'queue-main.json': { queue_id: 'q2', cards: [{ id: 'dup', title: 'other project dup' }] },
    'reports/main-dup.json': { id: 'dup', state: 'failed', title: 'other report dup' },
  });

  const snap = await collectSnapshot({ dataDir, ...baseOpts() });
  const statusOf = Object.fromEntries(snap.queue.cards.map((c) => [c.id, c.status]));
  assert.deepEqual(statusOf, {
    'one:done1': 'done',
    'one:run1': 'running',
    'one:wait1': 'waiting',
    'one:park1': 'parked',
    'one:dup': 'done',
    'two:dup': 'waiting',
  });
  // Duplicate raw id across report + outbox collapses to one failure per project (report wins)
  const oneDup = snap.failures.filter((f) => f.id === 'one:dup');
  assert.equal(oneDup.length, 1);
  assert.equal(oneDup[0].source, 'report');
  assert.equal(oneDup[0].kind, 'error');
  assert.equal(oneDup[0].title, 'report dup fail');
  // Same raw id in another project stays separate
  assert.equal(snap.failures.filter((f) => f.id === 'two:dup').length, 1);
  assert.ok(snap.failures.some((f) => f.id === 'one:only' && f.kind === 'failed'));

  // Direct helper behavior
  const mapped = applyOutboxStatuses(
    [{ id: 'x' }, { id: 'y' }, { id: 'z', status: 'parked' }],
    { results: ['x'] },
    { id: 'y' },
  );
  assert.deepEqual(mapped.map((m) => m.status), ['done', 'running', 'parked']);
});

test('collector: status sessions variants, silent/unverified/needs-decision alerts per project', async (t) => {
  const dataDir = await tempDir(t);
  const old = '2026-12-30T08:00:00.000Z'; // 60m before FIXED_NOW
  await writeProject(dataDir, 'p1', {
    'queue-main.json': {
      cards: [
        { id: 'c1', title: 'silent one', lane: 'main', status: 'running', lastActivityAt: old },
        { id: 'c2', title: 'unverified done', lane: 'main', status: 'done', verified: false },
        { id: 'c3', title: 'parked one', lane: 'main', status: 'parked' },
        { id: 'c4', title: 'default done', lane: 'main', status: 'done' },
      ],
    },
    'status.json': {
      sessions: {
        data: [
          { id: 's-busy', title: 'busy retry', tokens: { input: 1 }, model: { providerID: 'prov', id: 'mod' }, modelSwitches: [{ at: 't', from: 'a', to: 'b' }] },
          { id: 's-idle', title: 'idle one' },
          { id: 'no-id-parent', title: 'parent' },
        ],
      },
      active: { data: { 's-busy': { type: 'retry' } } },
    },
  });
  await writeProject(dataDir, 'p2', {
    'queue-main.json': { cards: [{ id: 'c1', title: 'silent two', lane: 'main', status: 'running', lastActivityAt: old }] },
    'STOP-main': '',
    'status.json': { sessions: [{ id: 's1', title: 'array session', modelSwitches: null }] },
  });

  const snap = await collectSnapshot({ dataDir, ...baseOpts({ silentMinutes: 20 }) });
  const p1Sessions = snap.sessions.filter((s) => s.project === 'p1');
  assert.equal(p1Sessions.find((s) => s.sourceId === 's-busy').status, 'busy');
  assert.equal(p1Sessions.find((s) => s.sourceId === 's-idle').status, 'idle');
  assert.equal(p1Sessions.find((s) => s.sourceId === 's-busy').model, 'prov/mod');
  const p2Session = snap.sessions.find((s) => s.project === 'p2');
  assert.equal(p2Session.sourceId, 's1');
  assert.equal(p2Session.modelSwitches, null);

  const silent = snap.alerts.filter((a) => a.kind === 'silent-card');
  assert.deepEqual(silent.map((a) => a.id).sort(), ['silent-p1:c1', 'silent-p2:c1']);
  assert.ok(silent.every((a) => a.project === 'p1' || a.project === 'p2'));
  assert.ok(snap.alerts.some((a) => a.kind === 'needs-decision' && a.id === 'needs-decision-p1:c3'));
  assert.ok(snap.alerts.some((a) => a.kind === 'unverified-done' && a.id === 'unverified-p1:c2'));
  assert.ok(!snap.alerts.some((a) => a.kind === 'unverified-done' && a.id === 'unverified-p1:c4'));
  // p2 lane STOP only alerts main lane
  assert.ok(snap.alerts.some((a) => a.kind === 'stop' && a.project === 'p2' && a.lane === 'main'));
  assert.ok(!snap.alerts.some((a) => a.kind === 'stop' && a.project === 'p2' && a.lane === 'side'));
  assert.ok(!snap.alerts.some((a) => a.kind === 'stop' && a.project === 'p1'));
});

// ---------------------------------------------------------------------------
// Server: config, bind validation, auth, API, SSE pause/resume, heartbeat
// ---------------------------------------------------------------------------

test('server: bind validation is loopback or Tailscale only; config errors are safe', () => {
  for (const ok of ['127.0.0.1', 'localhost', '::1', '[::1]', '100.64.0.1', '100.100.100.100', '100.127.255.255', 'fd7a:115c:a1e0::1', 'FD7A:115C:A1E0::']) {
    assert.equal(isAllowedBindHost(ok), true, `allowed: ${ok}`);
  }
  for (const bad of ['0.0.0.0', '::', '192.168.1.5', '10.0.0.1', '8.8.8.8', '100.63.255.255', '100.128.0.1', '100.64.256.1', 'example.com', 'tailnet.ts.net', 'fd7a:115c:a1e1::1', '127.0.0.2', '', null]) {
    assert.equal(isAllowedBindHost(bad), false, `refused: ${bad}`);
  }
  assert.equal(isLoopbackHost('127.0.0.1'), true);
  assert.equal(isTailscaleHost('100.64.0.1'), true);
  assert.equal(isTailscaleHost('127.0.0.1'), false);

  const defaults = loadConfig({ AGENT_DECK_DATA_DIR: '/path/to/data' });
  assert.equal(defaults.ok, true);
  assert.equal(defaults.config.host, DEFAULT_HOST);
  assert.equal(defaults.config.host, '127.0.0.1');
  assert.equal(defaults.config.port, DEFAULT_PORT);
  assert.equal(defaults.config.port, 4312);
  assert.equal(defaults.config.pollMs, 5000);
  assert.equal(defaults.config.guardEnabled, true);
  assert.ok(defaults.config.holidays.includes('2026-04-02'));
  assert.equal(defaults.config.silentMinutes, 20);

  assert.deepEqual(loadConfig({}), { ok: false, error: 'missing AGENT_DECK_DATA_DIR' });
  for (const badPort of ['abc', '-1', '70000', '1.5']) {
    const r = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_PORT: badPort });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'invalid AGENT_DECK_PORT');
  }
  for (const badPoll of ['0', '5', 'abc', '99999999']) {
    const r = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_POLL_MS: badPoll });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'invalid AGENT_DECK_POLL_MS');
  }
  const badGuard = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_SHABBAT_GUARD: 'maybe' });
  assert.equal(badGuard.ok, false);
  assert.equal(badGuard.error, 'invalid AGENT_DECK_SHABBAT_GUARD');

  for (const badHost of ['0.0.0.0', '::', '192.168.1.10', 'public.example']) {
    const r = loadConfig({ AGENT_DECK_DATA_DIR: '/path/to/secret-data', AGENT_DECK_HOST: badHost, AGENT_DECK_TOKEN: 'tok-should-not-leak' });
    assert.equal(r.ok, false);
    assert.ok(!r.error.includes('tok-should-not-leak'));
    assert.ok(!r.error.includes('/path/to/secret-data'));
  }
  // Tailscale bind requires token
  const tsNoToken = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_HOST: '100.64.5.6' });
  assert.equal(tsNoToken.ok, false);
  assert.ok(tsNoToken.error.includes('AGENT_DECK_TOKEN'));
  const tsToken = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_HOST: '100.64.5.6', AGENT_DECK_TOKEN: 'tok-xyz' });
  assert.equal(tsToken.ok, true);
  assert.equal(tsToken.config.host, '100.64.5.6');
  const ts6 = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_HOST: 'fd7a:115c:a1e0::2', AGENT_DECK_TOKEN: 'tok-xyz' });
  assert.equal(ts6.ok, true);
  // Projects env allowlist ignores invalid entries
  const withProjects = normalizeConfig({ dataDir: '/d', projects: 'alpha, BAD, ../x, beta' });
  assert.equal(withProjects.ok, true);
  assert.deepEqual(withProjects.config.projects, ['alpha', 'beta']);
  // Holiday override through env
  const holidayEnv = loadConfig({ AGENT_DECK_DATA_DIR: '/d', AGENT_DECK_HOLIDAYS: '2027-01-04, invalid' });
  assert.deepEqual(holidayEnv.config.holidays, ['2027-01-04']);
  // invalid guard flag / host are thrown safely by createCollectorServer
  assert.throws(() => createCollectorServer({ config: { dataDir: '', host: '0.0.0.0' } }), /AGENT_DECK_DATA_DIR/);
  assert.throws(() => createCollectorServer({ config: { dataDir: '/d', host: '0.0.0.0' } }), /only loopback or Tailscale/);
});

test('server: health/version/snapshot and SSE snapshot emission only on change (excluding sampledAt/heartbeat)', async (t) => {
  const dataDir = await tempDir(t);
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_POLL_MS: '25', AGENT_DECK_SHABBAT_GUARD: 'off' });
  assert.equal(cfg.ok, true);
  let tick = 0;
  let title = 'first';
  let calls = 0;
  const collect = async () => {
    calls += 1;
    tick += 1;
    return {
      contractVersion: '1.0.0',
      sampledAt: new Date(FIXED_NOW.getTime() + tick * 1000).toISOString(),
      heartbeat: { heartbeatAt: `t${tick}` },
      queue: { cards: [{ id: 'a', title }] },
    };
  };
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  assert.ok(port > 0);
  const base = `http://127.0.0.1:${port}`;

  const health = await fetch(`${base}/health`);
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.status, 'ok');
  assert.equal(healthBody.version, VERSION);
  assert.equal(healthBody.heartbeatAt, FIXED_NOW.toISOString());
  assert.equal(healthBody.lastCollectionAt, null);
  assert.equal(healthBody.uptimeSec, 0);
  assert.deepEqual(healthBody.guard, { enabled: false, paused: false, reason: null });
  assert.ok(!JSON.stringify(healthBody).includes(dataDir));

  const version = await fetch(`${base}/version`);
  assert.equal(version.status, 200);
  assert.deepEqual(await version.json(), { name: 'agent-deck-collector-lite', version: VERSION });

  const snapRes = await fetch(`${base}/api/snapshot`);
  assert.equal(snapRes.status, 200);
  const snapBody = await snapRes.json();
  assert.equal(snapBody.contractVersion, '1.0.0');
  assert.equal(calls, 1);
  const health2 = await (await fetch(`${base}/health`)).json();
  assert.equal(health2.lastCollectionAt, FIXED_NOW.toISOString());

  // SSE: initial snapshot, then sampledAt-only change => no snapshot event, keepalive comment instead
  const sse = await openSse(`${base}/api/stream`);
  t.after(() => sse.close());
  assert.equal(sse.res.status, 200);
  assert.ok(sse.res.headers.get('content-type').startsWith('text/event-stream'));
  assert.equal(await sse.waitFor(({ events }) => events.length >= 1), true);
  assert.equal(sse.events[0].event, 'snapshot');
  assert.equal(sse.events[0].data.queue.cards[0].title, 'first');
  const countBefore = sse.events.length;
  // Poll a few ticks with identical data (only sampledAt/heartbeat differ)
  assert.equal(await sse.waitFor(({ comments }) => comments.length >= 2), true);
  assert.equal(sse.events.length, countBefore, 'sampledAt/heartbeat-only change must not emit snapshot');
  assert.ok(sse.comments.some((c) => c.includes(': keepalive')));

  // Real change emits snapshot
  title = 'second';
  assert.equal(await sse.waitFor(({ events }) => events.length >= 2), true);
  const lastEvent = sse.events[sse.events.length - 1];
  assert.equal(lastEvent.event, 'snapshot');
  assert.equal(lastEvent.data.queue.cards[0].title, 'second');

  // Signature ignores sampledAt/heartbeat at any depth
  const sig1 = snapshotSignature({ sampledAt: 'a', heartbeat: { x: 1 }, queue: { n: 1 } });
  const sig2 = snapshotSignature({ sampledAt: 'b', heartbeat: { x: 2 }, queue: { n: 1 } });
  const sig3 = snapshotSignature({ sampledAt: 'b', heartbeat: { x: 2 }, queue: { n: 2 } });
  assert.equal(sig1, sig2);
  assert.notEqual(sig1, sig3);
});

test('server: new SSE client broadcasts changed snapshot to existing clients before initial (no missed change, no poll tick)', async (t) => {
  const dataDir = await tempDir(t);
  const cfg = loadConfig({
    AGENT_DECK_DATA_DIR: dataDir,
    AGENT_DECK_PORT: '0',
    AGENT_DECK_POLL_MS: '600000', // no tick can fire during this test
    AGENT_DECK_SHABBAT_GUARD: 'off',
  });
  assert.equal(cfg.ok, true);
  let title = 'one';
  let calls = 0;
  const collect = async () => {
    calls += 1;
    return {
      contractVersion: '1.0.0',
      sampledAt: FIXED_NOW.toISOString(),
      queue: { cards: [{ id: 'a', title }] },
    };
  };
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;

  const c1 = await openSse(`${base}/api/stream`);
  t.after(() => c1.close());
  assert.equal(c1.res.status, 200);
  assert.equal(await c1.waitFor(({ events }) => events.length >= 1), true);
  assert.equal(c1.events[0].event, 'snapshot');
  assert.equal(c1.events[0].data.queue.cards[0].title, 'one');

  title = 'two';
  const c2 = await openSse(`${base}/api/stream`);
  t.after(() => c2.close());
  assert.equal(c2.res.status, 200);
  assert.equal(await c2.waitFor(({ events }) => events.length >= 1), true);
  assert.equal(c2.events.length, 1);
  assert.equal(c2.events[0].event, 'snapshot');
  assert.equal(c2.events[0].data.queue.cards[0].title, 'two');

  // c1 must receive the change even though no poll tick ran
  assert.equal(await c1.waitFor(({ events }) => events.length >= 2), true);
  assert.equal(c1.events.length, 2);
  assert.equal(c1.events[1].event, 'snapshot');
  assert.equal(c1.events[1].data.queue.cards[0].title, 'two');
  assert.equal(calls, 2);
});

test('server: Host header validation rejects DNS-rebinding hosts with 403', async (t) => {
  // Pure helper cases
  assert.equal(isAllowedHostHeader('127.0.0.1:4312', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('127.0.0.1', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('localhost', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('LOCALHOST:4312', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('[::1]:4312', '127.0.0.1'), true);
  assert.equal(isAllowedHostHeader('::1', '::1'), true);
  assert.equal(isAllowedHostHeader('evil.com', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('127.0.0.1.evil.com', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('evil.com@127.0.0.1', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('localhost:abc', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('localhost:99999', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader(undefined, '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader(null, '127.0.0.1'), false);
  // Spoofed Tailscale / MagicDNS hosts are rejected when bound to loopback
  assert.equal(isAllowedHostHeader('100.64.5.6:4312', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('box.tailnet.ts.net:4312', '127.0.0.1'), false);
  // Tailscale bind accepts its canonical IP and *.ts.net names (bracket-insensitive)
  assert.equal(isAllowedHostHeader('100.64.5.6:4312', '100.64.5.6'), true);
  assert.equal(isAllowedHostHeader('100.64.5.6', '100.64.5.6'), true);
  assert.equal(isAllowedHostHeader('100.64.5.7:4312', '100.64.5.6'), false);
  assert.equal(isAllowedHostHeader('[fd7a:115c:a1e0::2]:4312', 'fd7a:115c:a1e0::2'), true);
  assert.equal(isAllowedHostHeader('fd7a:115c:a1e0::2', 'fd7a:115c:a1e0::2'), true);
  assert.equal(isAllowedHostHeader('[fd7a:115c:a1e0::2]', '127.0.0.1'), false);
  assert.equal(isAllowedHostHeader('box.tailnet.ts.net:4312', '100.64.5.6'), true);
  assert.equal(isAllowedHostHeader('localhost:4312', '100.64.5.6'), true);
  assert.equal(isAllowedHostHeader('notts.net', '100.64.5.6'), false);
  assert.equal(isAllowedHostHeader('evil.com', '100.64.5.6'), false);

  // HTTP enforcement on loopback bind
  const dataDir = await tempDir(t);
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_SHABBAT_GUARD: 'off' });
  const collect = async () => ({ contractVersion: '1.0.0', sampledAt: FIXED_NOW.toISOString(), queue: { cards: [{ id: 'a', title: 'visible' }] } });
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();

  const evil = await rawHttpRequest(port, { path: '/api/snapshot', headers: { Host: 'evil.example' } });
  assert.equal(evil.status, 403);
  assert.deepEqual(JSON.parse(evil.body), { error: 'invalid host' });
  assert.ok(!evil.body.includes('visible'));
  assert.ok(!evil.body.includes('queue'));

  const evilHealth = await rawHttpRequest(port, { path: '/health', headers: { Host: '127.0.0.1.evil.com' } });
  assert.equal(evilHealth.status, 403);
  assert.deepEqual(JSON.parse(evilHealth.body), { error: 'invalid host' });

  const evilStream = await rawHttpRequest(port, { path: '/api/stream', headers: { Host: 'evil.example' } });
  assert.equal(evilStream.status, 403);

  const good = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
  assert.equal(good.status, 200);
  const goodBody = await good.json();
  assert.equal(goodBody.queue.cards[0].title, 'visible');
});

test('server: SSE client cap returns 503 and recovers after clients abort', async (t) => {
  assert.equal(MAX_SSE_CLIENTS, 32);
  const dataDir = await tempDir(t);
  const cfg = loadConfig({
    AGENT_DECK_DATA_DIR: dataDir,
    AGENT_DECK_PORT: '0',
    AGENT_DECK_POLL_MS: '600000',
    AGENT_DECK_SHABBAT_GUARD: 'off',
  });
  let calls = 0;
  const collect = async () => {
    calls += 1;
    return { contractVersion: '1.0.0', sampledAt: FIXED_NOW.toISOString(), queue: { cards: [] } };
  };
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;

  const clients = [];
  try {
    for (let i = 0; i < MAX_SSE_CLIENTS; i += 1) {
      const controller = new AbortController();
      const res = await fetch(`${base}/api/stream`, { signal: controller.signal });
      assert.equal(res.status, 200);
      // Start consuming so the connection stays fully open
      const reader = res.body.getReader();
      const first = await reader.read();
      assert.ok(first.value && first.value.length > 0);
      clients.push({ controller, reader });
    }
    assert.equal(app.getState().sseClients, MAX_SSE_CLIENTS);
    const callsBeforeCap = calls;
    const capped = await fetch(`${base}/api/stream`);
    assert.equal(capped.status, 503);
    assert.deepEqual(await capped.json(), { error: 'too many streams' });
    assert.equal(calls, callsBeforeCap, 'capped stream request must not collect');

    for (const client of clients) {
      client.controller.abort();
      try {
        await client.reader.cancel();
      } catch {
        // ignore
      }
    }
    // Wait for server close events to release slots
    const deadline = Date.now() + 2000;
    while (app.getState().sseClients > 0 && Date.now() < deadline) await sleep(10);
    assert.equal(app.getState().sseClients, 0);

    const after = await openSse(`${base}/api/stream`);
    t.after(() => after.close());
    assert.equal(after.res.status, 200);
    assert.equal(await after.waitFor(({ events }) => events.length >= 1), true);
    assert.equal(after.events[0].event, 'snapshot');
  } finally {
    for (const client of clients) {
      try { client.controller.abort(); } catch { /* ignore */ }
    }
  }
});

test('server: concurrent collections are serialized (maxActive === 1) with sequential responses', async (t) => {
  const dataDir = await tempDir(t);
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_SHABBAT_GUARD: 'off' });
  let active = 0;
  let maxActive = 0;
  let calls = 0;
  const pending = [];
  const collect = () => {
    calls += 1;
    active += 1;
    maxActive = Math.max(maxActive, active);
    const n = calls;
    return new Promise((resolve) => {
      pending.push(() => {
        active -= 1;
        resolve({
          contractVersion: '1.0.0',
          sampledAt: FIXED_NOW.toISOString(),
          queue: { cards: [{ id: `card-${n}`, title: `snapshot ${n}` }] },
        });
      });
    });
  };
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;

  const p1 = fetch(`${base}/api/snapshot`);
  const p2 = fetch(`${base}/api/snapshot`);
  const deadline = Date.now() + 2000;
  while (pending.length < 1 && Date.now() < deadline) await sleep(5);
  assert.equal(pending.length, 1, 'second collect must not start concurrently');
  assert.equal(calls, 1);
  // Give the second request time to arrive and queue behind the first
  await sleep(30);
  assert.equal(pending.length, 1);
  pending.shift()();
  while (!(calls === 2 && pending.length === 1) && Date.now() < deadline) await sleep(5);
  assert.equal(pending.length, 1, 'second collect starts only after first resolves');
  assert.equal(calls, 2);
  pending.shift()();

  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  const b1 = await r1.json();
  const b2 = await r2.json();
  assert.equal(b1.queue.cards[0].title, 'snapshot 1');
  assert.equal(b2.queue.cards[0].title, 'snapshot 2');
  assert.equal(maxActive, 1);
  assert.equal(calls, 2);
  assert.equal(app.getState().lastSnapshot.queue.cards[0].title, 'snapshot 2');
});

test('server: HEAD /api/stream is 405 without collecting or registering a client; HEAD /health stays 200', async (t) => {
  const dataDir = await tempDir(t);
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_SHABBAT_GUARD: 'off' });
  let calls = 0;
  const collect = async () => {
    calls += 1;
    return { contractVersion: '1.0.0', sampledAt: FIXED_NOW.toISOString(), queue: { cards: [] } };
  };
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();

  const headStream = await rawHttpRequest(port, { method: 'HEAD', path: '/api/stream' });
  assert.equal(headStream.status, 405);
  assert.equal(calls, 0);
  assert.equal(app.getState().sseClients, 0);

  const headHealth = await rawHttpRequest(port, { method: 'HEAD', path: '/health' });
  assert.equal(headHealth.status, 200);

  const headSnapshot = await rawHttpRequest(port, { method: 'HEAD', path: '/api/snapshot' });
  assert.equal(headSnapshot.status, 200);
  assert.equal(calls, 1);
});

test('server: token auth on /api/* including SSE, timing-safe, health/version open', async (t) => {
  const dataDir = await tempDir(t);
  const token = 'fake-token-auth-test-0123456789';
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_TOKEN: token, AGENT_DECK_SHABBAT_GUARD: 'off' });
  assert.equal(cfg.ok, true);
  const collect = async () => ({ contractVersion: '1.0.0', sampledAt: FIXED_NOW.toISOString(), queue: { cards: [] } });
  const app = createCollectorServer({ config: cfg.config, now: () => FIXED_NOW, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;

  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/version`)).status, 200);
  for (const route of ['/api/snapshot', '/api/stream']) {
    const noAuth = await fetch(`${base}${route}`);
    assert.equal(noAuth.status, 401);
    const noAuthText = await noAuth.text();
    assert.ok(!noAuthText.includes(token));
    const wrong = await fetch(`${base}${route}`, { headers: { Authorization: 'Bearer wrong-token' } });
    assert.equal(wrong.status, 401);
    const wrongScheme = await fetch(`${base}${route}`, { headers: { Authorization: `Basic ${token}` } });
    assert.equal(wrongScheme.status, 401);
  }
  const okSnap = await fetch(`${base}/api/snapshot`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(okSnap.status, 200);
  assert.ok(!JSON.stringify(await okSnap.json()).includes(token));

  const sse = await openSse(`${base}/api/stream`, { Authorization: `Bearer ${token}` });
  t.after(() => sse.close());
  assert.equal(sse.res.status, 200);
  assert.equal(await sse.waitFor(({ events }) => events.length >= 1), true);
  assert.equal(sse.events[0].event, 'snapshot');
});

test('server: guard pause returns 503 + SSE paused event + ends, no collection while paused, heartbeat updates, resume works', async (t) => {
  const dataDir = await tempDir(t);
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_POLL_MS: '20' });
  assert.equal(cfg.ok, true);
  assert.equal(cfg.config.guardEnabled, true);
  let current = new Date('2026-12-30T09:00:00.000Z'); // Wednesday active
  let calls = 0;
  const collect = async () => {
    calls += 1;
    return { contractVersion: '1.0.0', sampledAt: current.toISOString(), heartbeat: { heartbeatAt: current.toISOString() }, queue: { cards: [] } };
  };
  const app = createCollectorServer({ config: cfg.config, now: () => current, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;

  const sse = await openSse(`${base}/api/stream`);
  t.after(() => sse.close());
  assert.equal(sse.res.status, 200);
  assert.equal(await sse.waitFor(({ events }) => events.length >= 1), true);
  assert.equal(sse.events[0].event, 'snapshot');
  const callsBeforePause = calls;

  // Move clock to Friday candle-lighting (2027-01-01 is Friday)
  const candle = Math.ceil(sunsetUtc(2027, 1, 1) - 18 * 60000);
  current = new Date(candle);
  assert.equal(await sse.waitFor(({ events }) => events.some((e) => e.event === 'paused'), 2500), true);
  const pausedEvent = sse.events.find((e) => e.event === 'paused');
  assert.equal(pausedEvent.data.error, 'paused');
  assert.equal(pausedEvent.data.reason, 'shabbat');
  assert.equal(pausedEvent.data.guard.paused, true);
  assert.equal(await sse.waitFor(({ ended: isEnded }) => isEnded, 2000), true, 'SSE must end after paused event');

  // No collection/polling while paused
  await sleep(120);
  assert.equal(calls, callsBeforePause === 0 ? 0 : callsBeforePause);

  // /health stays 200 and paused; heartbeat keeps updating while paused
  const h1 = await fetch(`${base}/health`);
  assert.equal(h1.status, 200);
  const hb1 = await h1.json();
  assert.equal(hb1.status, 'paused');
  assert.equal(hb1.guard.paused, true);
  assert.equal(hb1.guard.reason, 'shabbat');
  assert.equal(hb1.heartbeatAt, current.toISOString());
  assert.equal(typeof hb1.lastCollectionAt, 'string');
  current = new Date(current.getTime() + 30000);
  const hb2 = await (await fetch(`${base}/health`)).json();
  assert.equal(hb2.status, 'paused');
  assert.equal(hb2.heartbeatAt, current.toISOString());
  assert.notEqual(hb2.heartbeatAt, hb1.heartbeatAt);

  // /api/snapshot and new /api/stream => 503 paused
  for (const route of ['/api/snapshot', '/api/stream']) {
    const r = await fetch(`${base}${route}`);
    assert.equal(r.status, 503);
    const body = await r.json();
    assert.equal(body.error, 'paused');
    assert.equal(body.reason, 'shabbat');
    assert.equal(body.guard.paused, true);
  }
  assert.equal(calls, callsBeforePause, 'no collection while paused');

  // Resume: Saturday nightfall + 60s => allowed again
  const nightfall = Math.floor(sunsetUtc(2027, 1, 2) + 45 * 60000);
  current = new Date(nightfall + 60000);
  const resumed = await fetch(`${base}/api/snapshot`);
  assert.equal(resumed.status, 200);
  assert.ok(calls > callsBeforePause);
  const hb3 = await (await fetch(`${base}/health`)).json();
  assert.equal(hb3.status, 'ok');
  assert.equal(hb3.guard.paused, false);
  const sse2 = await openSse(`${base}/api/stream`);
  t.after(() => sse2.close());
  assert.equal(sse2.res.status, 200);
  assert.equal(await sse2.waitFor(({ events }) => events.length >= 1), true);
  assert.equal(sse2.events[0].event, 'snapshot');

  // Holiday pause => reason holiday
  current = new Date(Math.ceil(sunsetUtc(2026, 4, 1) - 18 * 60000) + 60000);
  const holidayRes = await fetch(`${base}/api/snapshot`);
  assert.equal(holidayRes.status, 503);
  const holidayBody = await holidayRes.json();
  assert.equal(holidayBody.error, 'paused');
  assert.equal(holidayBody.reason, 'holiday');
  assert.equal(holidayBody.guard.paused, true);
});

test('server: disabled guard allows Friday night', async (t) => {
  const dataDir = await tempDir(t);
  const candle = Math.ceil(sunsetUtc(2027, 1, 1) - 18 * 60000);
  const fridayNight = new Date(candle);
  const cfg = loadConfig({ AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_PORT: '0', AGENT_DECK_SHABBAT_GUARD: 'off' });
  assert.equal(cfg.ok, true);
  assert.equal(cfg.config.guardEnabled, false);
  const collect = async () => ({ contractVersion: '1.0.0', sampledAt: fridayNight.toISOString(), queue: { cards: [] } });
  const app = createCollectorServer({ config: cfg.config, now: () => fridayNight, collect });
  t.after(() => app.close());
  const { port } = await app.listen();
  const base = `http://127.0.0.1:${port}`;
  const snap = await fetch(`${base}/api/snapshot`);
  assert.equal(snap.status, 200);
  const health = await (await fetch(`${base}/health`)).json();
  assert.equal(health.status, 'ok');
  assert.deepEqual(health.guard, { enabled: false, paused: false, reason: null });
});

// ---------------------------------------------------------------------------
// CLI smoke
// ---------------------------------------------------------------------------

test('CLI: starts server from env, serves health/snapshot, logs no paths or tokens; config errors exit 1', async (t) => {
  const dataDir = await tempDir(t);
  await writeProject(dataDir, 'cliproject', {
    'queue-main.json': { queue_id: 'q-cli', cards: [{ id: 'c1', title: 'CLI card', lane: 'main' }] },
  });

  const probe = createNetServer();
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));

  const token = 'cli-fake-token-0123456789abcdef';
  const child = spawn(process.execPath, [join(ROOT, 'src/server.js')], {
    cwd: ROOT,
    env: {
      ...process.env,
      AGENT_DECK_DATA_DIR: dataDir,
      AGENT_DECK_HOST: '127.0.0.1',
      AGENT_DECK_PORT: String(port),
      AGENT_DECK_SHABBAT_GUARD: 'off',
      AGENT_DECK_TOKEN: token,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (d) => { stdout += d.toString(); });
  child.stderr.on('data', (d) => { stderr += d.toString(); });
  t.after(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  });

  const deadline = Date.now() + 5000;
  while (!stdout.includes('listening on') && Date.now() < deadline) await sleep(20);
  assert.ok(stdout.includes(`listening on http://127.0.0.1:${port}`), `unexpected CLI output: ${stdout}`);
  assert.ok(!stdout.includes(token));
  assert.ok(!stdout.includes(dataDir));
  assert.ok(!stderr.includes(token));
  assert.ok(!stderr.includes(dataDir));

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(health.status, 200);
  const healthBody = await health.json();
  assert.equal(healthBody.status, 'ok');
  assert.equal(healthBody.guard.enabled, false);

  const noAuth = await fetch(`http://127.0.0.1:${port}/api/snapshot`);
  assert.equal(noAuth.status, 401);
  const authRes = await fetch(`http://127.0.0.1:${port}/api/snapshot`, { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(authRes.status, 200);
  const snap = await authRes.json();
  assert.equal(snap.contractVersion, '1.0.0');
  assert.deepEqual(snap.queue.cards.map((c) => c.id), ['cliproject:c1']);

  const exited = new Promise((resolve) => child.once('exit', (code, signal) => resolve({ code, signal })));
  child.kill('SIGTERM');
  const exitResult = await exited;
  assert.equal(exitResult.code, 0);

  // CLI config error is safe and exits 1
  const bad = spawn(process.execPath, [join(ROOT, 'src/server.js')], {
    cwd: ROOT,
    env: { ...process.env, AGENT_DECK_DATA_DIR: dataDir, AGENT_DECK_HOST: '0.0.0.0', AGENT_DECK_TOKEN: token },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let badErr = '';
  bad.stderr.on('data', (d) => { badErr += d.toString(); });
  const badExit = await new Promise((resolve) => bad.once('exit', (code) => resolve(code)));
  assert.equal(badExit, 1);
  assert.ok(badErr.includes('config error'));
  assert.ok(!badErr.includes(token));
  assert.ok(!badErr.includes(dataDir));
});

// ---------------------------------------------------------------------------
// Docs / templates checks
// ---------------------------------------------------------------------------

test('docs/templates: placeholders only, no personal paths or token literals, required install/coexistence content', async () => {
  const plist = await readFile(join(ROOT, 'deploy/launchd/com.agentdeck.collector-lite.plist.example'), 'utf8');
  const unit = await readFile(join(ROOT, 'deploy/systemd/agent-deck-collector-lite.service.example'), 'utf8');
  const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
  const files = { plist, unit, readme };

  const forbidden = [
    /\/Users\//,
    /\/home\/[A-Za-z0-9_-]+/,
    /may215/,
    /\bsk-[A-Za-z0-9_-]{16,}/,
    /\bghp_[A-Za-z0-9]{20,}/,
    /\bxox[baprs]-[A-Za-z0-9-]{10,}/,
    /\btskey-[A-Za-z0-9_-]{10,}/,
    /AGENT_DECK_TOKEN\s*=\s*(?!<)[A-Za-z0-9_-]{12,}/,
  ];
  for (const [name, content] of Object.entries(files)) {
    for (const re of forbidden) assert.ok(!re.test(content), `${name} must not match ${re}`);
    assert.ok(!/AGENT_DECK_TOKEN\s*=/.test(content), `${name} must not contain an AGENT_DECK_TOKEN assignment`);
  }
  // launchd binds loopback, never 0.0.0.0, placeholders present
  assert.ok(plist.includes('<key>AGENT_DECK_HOST</key>'));
  assert.ok(plist.includes('<string>127.0.0.1</string>'));
  assert.ok(plist.includes('/ABSOLUTE/PATH/TO/collector-lite/src/server.js'));
  assert.ok(!plist.includes('0.0.0.0'));
  assert.ok(!plist.includes('<key>AGENT_DECK_TOKEN</key>'));
  // systemd uses EnvironmentFile + read-only + hardening, never 0.0.0.0
  assert.ok(unit.includes('EnvironmentFile=/etc/agent-deck/collector-lite.env'));
  assert.ok(unit.includes('After=network-online.target tailscaled.service'));
  assert.ok(unit.includes('NoNewPrivileges=true'));
  assert.ok(unit.includes('CapabilityBoundingSet='));
  assert.ok(unit.includes('ProtectSystem=strict'));
  assert.ok(unit.includes('ProtectHome=true'));
  assert.ok(unit.includes('PrivateTmp=true'));
  assert.ok(unit.includes('MemoryDenyWriteExecute=true'));
  assert.ok(unit.includes('ReadOnlyPaths=/ABSOLUTE/PATH/TO/agent-deck-data'));
  assert.ok(!unit.includes('ReadWritePaths='));
  assert.ok(!unit.includes('0.0.0.0'));
  assert.ok(unit.includes('/ABSOLUTE/PATH/TO/collector-lite/src/server.js'));
  // README essentials
  for (const needle of [
    'AGENT_DECK_DATA_DIR', 'AGENT_DECK_HOST', 'AGENT_DECK_PORT', 'AGENT_DECK_POLL_MS',
    'AGENT_DECK_TOKEN', 'AGENT_DECK_PROJECTS', 'AGENT_DECK_SHABBAT_GUARD', 'AGENT_DECK_HOLIDAYS',
    '4312', '4311', '503', 'event: paused', 'event: snapshot', 'tailscale ip -4',
    'EnvironmentFile', '0600', 'launchctl', 'systemctl', 'npm test',
    '2026-04-02', '2028-10-12', 'services/guard.mjs', 'queue-empty', 'sourceId',
    'ReadOnlyPaths=', 'ProtectHome=true', 'outside home', 'root:root',
    'CapabilityBoundingSet=', 'MemoryDenyWriteExecute=true', '32+ hex',
  ]) {
    assert.ok(readme.includes(needle), `README missing ${needle}`);
  }
  assert.ok(readme.includes('/path/to/agent-deck-data'));
});
