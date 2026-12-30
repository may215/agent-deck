// Regression tests for the Agent Deck bridge failure triage engine.
// Uses temp bridge directories, temp allowed directories and a local stub
// HTTP API; never touches real repositories, real queue files or secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_CONFIG,
  loadConfig,
  redactSecrets,
  validateCard,
} from './queue-runner.mjs';
import {
  DEFAULT_FAILURE_TRIAGE_CONFIG,
  FAILURE_AUDIT_FILE,
  NEEDS_ME_FILE,
  classifyCardFailure,
  getFailureAudit,
  loadNeedsMe,
  normalizeFailureTriageConfig,
  parkCard,
  readFailureAudit,
  recordFailureAudit,
  sanitizeRetryState,
  splitBudgetCard,
  triageFailure,
} from './failure-triage.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(HERE, 'queue-runner.mjs');
const FAKE_KEY = 'sk-' + 'test1234567890abcdef';
const FAKE_PASSWORD_VALUE = 'hunter' + '2';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); }
function tempDir(prefix = 'agent-deck-triage-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }

async function waitFor(fn, timeoutMs = 9000, intervalMs = 50) {
  const start = Date.now();
  let lastErr;
  while (Date.now() - start < timeoutMs) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) { lastErr = e; }
    await sleep(intervalMs);
  }
  throw new Error(`waitFor timeout${lastErr ? `: ${lastErr.message}` : ''}`);
}

function startStub(opts = {}) {
  const sessions = new Map();
  const active = new Map();
  const created = [];
  let createAttempts = 0;
  let counter = 0;
  function finish(id) {
    const s = sessions.get(id);
    if (!s || !active.has(id)) return;
    active.delete(id);
    s.outcome = 'succeeded';
  }
  function startSession(id, text) {
    const s = sessions.get(id);
    if (!s) return;
    const delayMatch = /DELAY:(\d+)/.exec(text || '');
    const delay = delayMatch ? Number(delayMatch[1]) : 120;
    const tokenMatch = /TOKENS:(\d+)/.exec(text || '');
    const input = tokenMatch ? Number(tokenMatch[1]) : 120;
    s.tokens = { input, output: 10, reasoning: 1, cache: { read: 0, write: 0 } };
    active.set(id, s);
    s.timer = setTimeout(() => finish(id), delay);
  }
  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => {
      res.writeHead(code, { 'content-type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const url = new URL(req.url, 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    let json = {};
    try { json = body ? JSON.parse(body) : {}; } catch {}
    const p = url.pathname;
    if (req.method === 'POST' && p === '/api/session') {
      createAttempts += 1;
      if (opts.sessionErrorStatus) {
        return send(opts.sessionErrorStatus, { error: `upstream failure ${FAKE_KEY} password=${FAKE_PASSWORD_VALUE}` });
      }
      if (opts.sessionFailures && createAttempts <= opts.sessionFailures) {
        return send(503, { error: 'service unavailable' });
      }
      const id = `ses_stub_${++counter}`;
      const dir = json.location?.directory || '';
      sessions.set(id, { id, dir, title: json.title || '', tokens: { input: 100, output: 10 } });
      created.push({ id, dir, title: json.title || '' });
      return send(200, { data: { id } });
    }
    let m = /^\/api\/session\/([^/]+)\/prompt$/.exec(p);
    if (req.method === 'POST' && m) {
      const text = json.text || '';
      if (/NEEDS_DECISION/.test(text)) return send(409, { error: 'needs-decision: choose an approach' });
      if (/FAIL_PROMPT_400/.test(text)) {
        return send(400, { error: `bad request token=abc123 ${FAKE_KEY}` });
      }
      startSession(m[1], text);
      return send(200, { data: { ok: true } });
    }
    m = /^\/api\/session\/([^/]+)\/interrupt$/.exec(p);
    if (req.method === 'POST' && m) {
      const s = sessions.get(m[1]);
      if (s && s.timer) clearTimeout(s.timer);
      if (s) s.interrupted = true;
      active.delete(m[1]);
      return send(200, { data: { ok: true } });
    }
    if (req.method === 'GET' && p === '/api/session/active') {
      const data = {};
      for (const id of active.keys()) data[id] = { type: 'running' };
      return send(200, { data });
    }
    m = /^\/api\/session\/([^/]+)\/message$/.exec(p);
    if (req.method === 'GET' && m) {
      return send(200, { data: [{ parts: [{ type: 'text', text: `stub result ${m[1]} ${FAKE_KEY}` }] }] });
    }
    m = /^\/api\/session\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      const data = { id: m[1], outcome: s?.outcome ?? (active.has(m[1]) ? null : 'succeeded'), tokens: s?.tokens ?? null };
      return send(200, { data });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        stats() { return { createAttempts, created: [...created] }; },
        async close() {
          for (const id of [...active.keys()]) {
            const s = sessions.get(id);
            if (s?.timer) clearTimeout(s.timer);
          }
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}

function setupWorkdir() {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'password'), 'test-only-password\n');
  return dir;
}

function startBridge({ dir, base, allowedDirs, extraEnv = {} }) {
  const child = spawn(process.execPath, [RUNNER], {
    env: {
      ...process.env,
      AGENT_DECK_BRIDGE_DIR: dir,
      AGENT_DECK_BRIDGE_BASE: base,
      AGENT_DECK_BRIDGE_ALLOWED_DIRS: allowedDirs.join(','),
      AGENT_DECK_BRIDGE_POLL_MS: '40',
      AGENT_DECK_BRIDGE_CARD_POLL_MS: '30',
      AGENT_DECK_BRIDGE_IDLE_GRACE_MS: '0',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d.toString(); });
  child.stderr.on('data', (d) => { output += d.toString(); });
  return {
    child,
    output: () => output,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await Promise.race([
        new Promise((r) => child.once('exit', r)),
        sleep(1500).then(() => { try { child.kill('SIGKILL'); } catch {} }),
      ]);
    },
  };
}

function card(id, directory, extra = {}) {
  return {
    id,
    title: `triage test ${id}`,
    directory,
    prompt: 'Triage regression card DELAY:100',
    agent: 'build',
    timeout_minutes: 1,
    ...extra,
  };
}

function reportPath(dir, lane, id) { return path.join(dir, 'reports', `${lane}-${id}.json`); }

async function waitTriageReport(dir, lane, id, triageState) {
  const p = reportPath(dir, lane, id);
  return waitFor(() => {
    const r = readJson(p);
    if (!r) return null;
    if (triageState && r.triage_state !== triageState) return null;
    return r;
  });
}

test('classifyCardFailure maps all four classes and defaults unknown input to error', () => {
  assert.equal(classifyCardFailure({ state: 'token-budget-exceeded' }), 'budget');
  assert.equal(classifyCardFailure({ state: 'failed', limit_reason: 'card-token-budget' }), 'budget');
  assert.equal(classifyCardFailure({ state: 'quota-budget-exceeded' }), 'budget');
  assert.equal(classifyCardFailure({ state: 'timeout' }), 'transient');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'POST /api/session -> 503 unavailable' }), 'transient');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'fetch failed ECONNRESET' }), 'transient');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'POST /api/session -> 429 too many requests' }), 'transient');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'server overloaded' }), 'transient');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'session create returned no id' }), 'transient');
  assert.equal(classifyCardFailure({ state: 'needs-decision' }), 'decision');
  assert.equal(classifyCardFailure({ state: 'decision-required' }), 'decision');
  assert.equal(classifyCardFailure({ state: 'failed', failure_class: 'decision' }), 'decision');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'HTTP 409 needs-decision required' }), 'decision');
  assert.equal(classifyCardFailure({ state: 'context-ceiling-exceeded' }), 'error');
  assert.equal(classifyCardFailure({ state: 'failed', error: 'something unexpected broke' }), 'error');
  assert.equal(classifyCardFailure({ state: 'failed' }), 'error');
  assert.equal(classifyCardFailure({}), 'error');
  assert.equal(classifyCardFailure(null), 'error');
  assert.equal(classifyCardFailure('not-an-object'), 'error');
});

test('failure triage config normalizes defaults, env override and example config', () => {
  const defaults = normalizeFailureTriageConfig(undefined, {});
  assert.deepEqual(defaults, DEFAULT_FAILURE_TRIAGE_CONFIG);
  assert.deepEqual(defaults, {
    enabled: true, maxAttempts: 2, retryDelayMs: 60000,
    minChildBudget: 50000, maxSplitDepth: 2, splitCount: 2, observedInputFloor: true,
  });
  assert.equal(normalizeFailureTriageConfig(undefined, { AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '0' }).enabled, false);
  assert.equal(normalizeFailureTriageConfig({ enabled: false }, { AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '1' }).enabled, true);
  const clamped = normalizeFailureTriageConfig({
    enabled: 'nope', maxAttempts: 99, retryDelayMs: -5, minChildBudget: 0, maxSplitDepth: 9, splitCount: 1,
  }, {});
  assert.equal(clamped.enabled, false);
  assert.equal(clamped.maxAttempts, 10);
  assert.equal(clamped.retryDelayMs, 60000);
  assert.equal(clamped.minChildBudget, 50000);
  assert.equal(clamped.maxSplitDepth, 5);
  assert.equal(clamped.splitCount, 2);
  assert.equal(clamped.observedInputFloor, true);
  assert.equal(normalizeFailureTriageConfig({ observedInputFloor: false }, {}).observedInputFloor, false);

  assert.deepEqual(DEFAULT_CONFIG.failureTriage, DEFAULT_FAILURE_TRIAGE_CONFIG);
  const envOff = loadConfig({
    AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-triage-default',
    AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '0',
  }, ['node', 'queue-runner.mjs']);
  assert.equal(envOff.failureTriage.enabled, false);
  const cfgDir = tempDir('agent-deck-triage-cfg-');
  try {
    const configPath = path.join(cfgDir, 'config.json');
    writeJson(configPath, { failureTriage: { enabled: false, maxAttempts: 3, retryDelayMs: 250, minChildBudget: 1000, maxSplitDepth: 1 } });
    const fromFile = loadConfig({
      AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-triage-default',
      AGENT_DECK_BRIDGE_CONFIG: configPath,
    }, ['node', 'queue-runner.mjs']);
    assert.equal(fromFile.failureTriage.enabled, false);
    assert.equal(fromFile.failureTriage.maxAttempts, 3);
    assert.equal(fromFile.failureTriage.retryDelayMs, 250);
    assert.equal(fromFile.failureTriage.minChildBudget, 1000);
    assert.equal(fromFile.failureTriage.maxSplitDepth, 1);
    assert.equal(fromFile.failureTriage.splitCount, 2);
    const envOn = loadConfig({
      AGENT_DECK_BRIDGE_DIR: '/tmp/agent-deck-triage-default',
      AGENT_DECK_BRIDGE_CONFIG: configPath,
      AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '1',
    }, ['node', 'queue-runner.mjs']);
    assert.equal(envOn.failureTriage.enabled, true);
  } finally {
    cleanup(cfgDir);
  }
  const example = readJson(path.join(HERE, 'queue-runner.config.example.json'));
  assert.ok(example.failureTriage && typeof example.failureTriage === 'object');
  assert.equal(example.failureTriage.enabled, true);
  assert.equal(example.failureTriage.maxAttempts, 2);
  assert.equal(example.failureTriage.splitCount, 2);
  assert.deepEqual(normalizeFailureTriageConfig(example.failureTriage, {}), DEFAULT_FAILURE_TRIAGE_CONFIG);
});

test('sanitizeRetryState drops malformed and oversized retry state safely', () => {
  const good = {
    attempt: 2,
    not_before: new Date(Date.now() + 60000).toISOString(),
    source_card_id: 'card-good',
    classification: 'transient',
  };
  const clean = sanitizeRetryState({
    'card-good': good,
    'Bad Id': good,
    'card-bad-attempt': { attempt: 'x', not_before: good.not_before },
    'card-zero-attempt': { attempt: 0 },
    'card-bad-date': { attempt: 2, not_before: 'not-a-date' },
    'card-not-object': 'nope',
    ['card-' + 'x'.repeat(80)]: good,
  });
  assert.deepEqual(Object.keys(clean), ['card-good', 'card-bad-date']);
  assert.equal(clean['card-good'].attempt, 2);
  assert.equal(clean['card-good'].source_card_id, 'card-good');
  assert.equal(clean['card-bad-date'].not_before, null);
  assert.equal(clean['card-bad-date'].classification, 'transient');
  assert.deepEqual(sanitizeRetryState(null), {});
  assert.deepEqual(sanitizeRetryState('garbage'), {});
  assert.deepEqual(sanitizeRetryState([1, 2]), {});
  const huge = {};
  for (let i = 0; i < 700; i += 1) huge[`card-${i}`] = good;
  assert.equal(Object.keys(sanitizeRetryState(huge)).length, 500);
});

test('splitBudgetCard creates deterministic valid children and parks at floors', () => {
  const baseConfig = {
    maxCardPromptChars: 20000,
    defaultCardTokenBudget: 250000,
    filters: { maxTitleChars: 200 },
  };
  const parent = card('main-budget-card', '/tmp/allowed-a', {
    token_budget: 500001,
    prompt: 'P'.repeat(19950),
    title: 'Big budget card',
  });
  const split = splitBudgetCard(parent, baseConfig);
  assert.equal(split.ok, true);
  assert.equal(split.children.length, 2);
  assert.deepEqual(split.children.map((c) => c.id), ['main-budget-card-s1', 'main-budget-card-s2']);
  assert.equal(split.child_budget, 250000);
  for (const [i, child] of split.children.entries()) {
    assert.equal(child.token_budget, 250000);
    assert.equal(child.directory, '/tmp/allowed-a');
    assert.equal(child.split_of, 'main-budget-card');
    assert.equal(child.parent_id, 'main-budget-card');
    assert.equal(child.split_depth, 1);
    assert.equal(child.title, `Big budget card (part ${i + 1}/2)`);
    assert.equal(child.prompt.startsWith('P'), true);
    assert.equal(child.prompt.length <= 20000, true);
    assert.match(child.prompt, new RegExp(`\\[split part ${i + 1}/2 of main-budget-card; budget 250000 tokens\\]`));
    assert.equal(validateCard(child, { allowedDirectories: ['/tmp/allowed-a'], maxCardPromptChars: 20000 }).ok, true);
    assert.equal(child.prompt.includes(FAKE_KEY), false);
  }
  assert.notEqual(split.children[0].prompt, split.children[1].prompt);
  // Deterministic: a second call yields the same ids/budgets/prompts.
  assert.deepEqual(splitBudgetCard(parent, baseConfig), split);

  // Long base id is truncated so the child id stays <= 60 chars and valid.
  const longId = 'a' + 'b'.repeat(58);
  const longSplit = splitBudgetCard(card(longId, '/tmp/allowed-a', { token_budget: 200000 }), baseConfig);
  assert.equal(longSplit.ok, true);
  for (const child of longSplit.children) {
    assert.equal(child.id.length <= 60, true);
    assert.match(child.id, /^[a-z0-9][a-z0-9-]{2,60}$/);
    assert.match(child.id, /-s[12]$/);
  }

  // Small prompt is preserved untouched before the split note.
  const shortSplit = splitBudgetCard(card('small-prompt-card', '/tmp/allowed-a', { token_budget: 200000, prompt: 'do the thing' }), baseConfig);
  assert.equal(shortSplit.ok, true);
  assert.equal(shortSplit.children[0].prompt.startsWith('do the thing\n\n[split part 1/2'), true);

  // Floor: half below minChildBudget parks instead of splitting.
  const floor = splitBudgetCard(card('tiny-budget-card', '/tmp/allowed-a', { token_budget: 50000 }), baseConfig);
  assert.equal(floor.ok, false);
  assert.equal(floor.reason, 'min_child_budget');
  assert.equal(floor.child_budget, 25000);
  assert.equal(floor.children.length, 0);

  // Depth limit parks instead of splitting.
  const deepParent = card('deep-budget-card', '/tmp/allowed-a', { token_budget: 400000, split_depth: 2 });
  const deep = splitBudgetCard(deepParent, baseConfig);
  assert.equal(deep.ok, false);
  assert.equal(deep.reason, 'max_split_depth');
  const deepAllowed = splitBudgetCard(deepParent, { ...baseConfig, failureTriage: { maxSplitDepth: 3 } });
  assert.equal(deepAllowed.ok, true);
  assert.equal(deepAllowed.children[0].split_depth, 3);
  // Non-split config block also accepted directly.
  assert.equal(splitBudgetCard(deepParent, { maxSplitDepth: 3 }).ok, true);
});

test('observed-input floor blocks splitting into children that would be cut off without work', () => {
  const baseConfig = {
    maxCardPromptChars: 20000,
    defaultCardTokenBudget: 250000,
    filters: { maxTitleChars: 200, maxErrorChars: 500 },
  };
  const parent = card('cutoff-budget-card', '/tmp/allowed-a', { token_budget: 250000, prompt: 'do work' });
  // Child budget would be 125000, but the failed run already consumed 140000 input tokens.
  const blocked = splitBudgetCard(parent, baseConfig, { observedInputTokens: 140000 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.reason, 'child_budget_below_observed_input');
  assert.equal(blocked.child_budget, 125000);
  assert.equal(blocked.observed_input_tokens, 140000);
  assert.equal(blocked.children.length, 0);
  // Equal observed input is also unworkable (no room left for any output).
  const atLimit = splitBudgetCard(parent, baseConfig, { observedInputTokens: 125000 });
  assert.equal(atLimit.ok, false);
  assert.equal(atLimit.reason, 'child_budget_below_observed_input');
  // Below the child budget still splits normally.
  const workable = splitBudgetCard(parent, baseConfig, { observedInputTokens: 80000 });
  assert.equal(workable.ok, true);
  assert.equal(workable.children.length, 2);

  const dir = tempDir();
  try {
    const queueFile = path.join(dir, 'queue-main.json');
    writeJson(queueFile, { queue_id: 'q-floor', cards: [parent] });
    const state = { processed: [], rejected: [], retries: {} };
    const result = {
      id: parent.id,
      state: 'token-budget-exceeded',
      limit_reason: 'card-token-budget',
      tokens: { input: 140000, output: 3 },
      error: 'token budget exhausted before work',
    };
    const decision = triageFailure({
      card: parent, result, lane: 'main', bridgeDir: dir, config: baseConfig,
      state, queueFile, filters: baseConfig.filters, now: Date.now(),
    });
    assert.equal(decision.action, 'park');
    assert.equal(decision.state, 'parked');
    assert.equal(decision.classification, 'budget');
    assert.equal(decision.triage.reason, 'child_budget_below_observed_input');
    assert.equal(decision.triage.evidence.observed_input_tokens, 140000);
    assert.equal(decision.triage.evidence.child_budget, 125000);
    // No doomed child cards were appended to the queue.
    assert.deepEqual(readJson(queueFile).cards.map((c) => c.id), [parent.id]);
    const needsMe = loadNeedsMe(dir);
    assert.equal(needsMe.items.length, 1);
    assert.equal(needsMe.items[0].id, parent.id);
    assert.equal(needsMe.items[0].reason, 'child_budget_below_observed_input');
    assert.equal(needsMe.items[0].evidence.observed_input_tokens, 140000);
  } finally {
    cleanup(dir);
  }
});

test('triageFailure budget split appends children once, audits source linkage and returns lineage', () => {
  const dir = tempDir();
  try {
    const queueFile = path.join(dir, 'queue-main.json');
    const keep = card('keep-card-1', '/tmp/allowed-a');
    const parent = card('split-parent-card', '/tmp/allowed-a', { token_budget: 300000, prompt: 'long prompt here' });
    writeJson(queueFile, { queue_id: 'q-split', cards: [keep, parent] });
    const config = {
      maxCardPromptChars: 20000,
      defaultCardTokenBudget: 250000,
      failureTriage: DEFAULT_FAILURE_TRIAGE_CONFIG,
      filters: { maxTitleChars: 200, maxErrorChars: 500 },
    };
    const state = { processed: [], rejected: [], retries: {} };
    const result = {
      id: parent.id,
      state: 'token-budget-exceeded',
      limit_reason: 'card-token-budget',
      error: `budget exceeded ${FAKE_KEY}`,
    };
    const decision = triageFailure({
      card: parent, result, lane: 'main', bridgeDir: dir, config,
      state, queueFile, filters: config.filters, now: Date.now(),
    });
    assert.equal(decision.action, 'split');
    assert.equal(decision.state, 'requeued-split');
    assert.equal(decision.classification, 'budget');
    assert.deepEqual(decision.triage.children, ['split-parent-card-s1', 'split-parent-card-s2']);
    assert.equal(decision.triage.source_card_id, 'split-parent-card');
    assert.equal(decision.triage.attempt, 1);
    assert.equal(decision.triage.child_budget, 150000);
    assert.equal(decision.triage.split_depth, 1);
    const qAfter = readJson(queueFile);
    assert.deepEqual(qAfter.cards.map((c) => c.id), ['keep-card-1', 'split-parent-card', 'split-parent-card-s1', 'split-parent-card-s2']);
    assert.equal(qAfter.queue_id, 'q-split');
    assert.equal(qAfter.cards[2].split_of, 'split-parent-card');
    assert.equal(qAfter.cards[2].token_budget, 150000);

    // Simulate a retry of the same split (duplicate child ids must never be appended twice).
    triageFailure({
      card: parent, result, lane: 'main', bridgeDir: dir, config,
      state: { processed: [], rejected: [], retries: {} }, queueFile, filters: config.filters, now: Date.now(),
    });
    const qAgain = readJson(queueFile);
    assert.equal(qAgain.cards.length, 4);
    assert.equal(qAgain.cards.filter((c) => c.id === 'split-parent-card-s1').length, 1);

    const audit = readFailureAudit({ bridgeDir: dir, cardId: 'split-parent-card' });
    assert.ok(audit.length >= 2);
    const events = audit.map((e) => `${e.event}:${e.card_id}:${e.source_card_id}`);
    assert.ok(events.includes('split:split-parent-card:split-parent-card'));
    assert.ok(events.includes('split-child:split-parent-card-s1:split-parent-card'));
    assert.ok(events.includes('split-child:split-parent-card-s2:split-parent-card'));
    const childLineage = getFailureAudit({ bridgeDir: dir, cardId: 'split-parent-card-s1' });
    assert.ok(childLineage.some((e) => e.event === 'split' && e.card_id === 'split-parent-card'));
    assert.ok(childLineage.some((e) => e.card_id === 'split-parent-card-s2'));
    // Audit line carries no secret.
    assert.equal(fs.readFileSync(path.join(dir, FAILURE_AUDIT_FILE), 'utf8').includes(FAKE_KEY), false);
    assert.deepEqual(loadNeedsMe(dir).items, []);
  } finally {
    cleanup(dir);
  }
});

test('audit and needs-me artifacts redact secrets, dedupe and reject malformed input', () => {
  const dir = tempDir();
  try {
    const filters = { maxErrorChars: 120, maxTitleChars: 120 };
    const secretText = `failed password=${FAKE_PASSWORD_VALUE} ${FAKE_KEY}`;
    recordFailureAudit(dir, {
      at: new Date().toISOString(),
      event: 'parked',
      lane: 'main',
      card_id: 'audit-card-1',
      source_card_id: 'audit-card-1',
      classification: 'error',
      attempt: 1,
      status: 'parked',
      reason: secretText,
      evidence: { classification: 'error', attempts: 1, max_attempts: 2, errors: [secretText], last_error: secretText, last_state: 'failed', source_card_id: 'audit-card-1', audit_ref: 'r1' },
    }, { filters });
    fs.appendFileSync(path.join(dir, FAILURE_AUDIT_FILE), 'not json\n{"broken":\n');
    const rawAudit = fs.readFileSync(path.join(dir, FAILURE_AUDIT_FILE), 'utf8');
    assert.equal(rawAudit.includes(FAKE_KEY), false);
    assert.equal(rawAudit.includes(FAKE_PASSWORD_VALUE), false);
    assert.match(rawAudit, /\[redacted\]/);
    const entries = readFailureAudit({ bridgeDir: dir, cardId: 'audit-card-1' });
    assert.equal(entries.length, 1);
    assert.equal(entries[0].event, 'parked');
    assert.equal(entries[0].source_card_id, 'audit-card-1');
    assert.equal(readFailureAudit({ bridgeDir: dir, cardId: 'other-card' }).length, 0);
    assert.deepEqual(readFailureAudit({ bridgeDir: path.join(dir, 'missing'), cardId: 'x' }), []);

    const ev = { classification: 'error', attempts: 1, max_attempts: 2, errors: [secretText], last_error: secretText, last_state: 'failed', source_card_id: 'audit-card-1', audit_ref: 'r1' };
    const item1 = parkCard({
      bridgeDir: dir, lane: 'main', card: card('audit-card-1', '/tmp/allowed-a', { prompt: 'PROMPT_SECRET_MARKER ' + FAKE_KEY }),
      classification: 'error', evidence: ev, reason: secretText, filters, now: '2026-01-01T00:00:00.000Z', audit_ref: 'r1',
    });
    assert.equal(item1.id, 'audit-card-1');
    assert.equal(item1.status, 'parked');
    assert.equal(item1.classification, 'error');
    assert.equal(item1.evidence.source_card_id, 'audit-card-1');
    assert.equal(item1.evidence.audit_ref, 'r1');
    parkCard({
      bridgeDir: dir, lane: 'main', card: card('audit-card-1', '/tmp/allowed-a'), classification: 'decision',
      evidence: { ...ev, classification: 'decision' }, reason: 'needs-decision', filters, now: '2026-01-01T00:00:01.000Z',
    });
    parkCard({
      bridgeDir: dir, lane: 'side', card: card('audit-card-2', '/tmp/allowed-a'), classification: 'error',
      evidence: { ...ev, source_card_id: 'audit-card-2' }, reason: 'error', filters, now: '2026-01-01T00:00:02.000Z',
    });
    const needsMe = loadNeedsMe(dir);
    assert.deepEqual(needsMe.items.map((it) => it.id), ['audit-card-1', 'audit-card-2']);
    assert.equal(needsMe.items[0].classification, 'decision');
    const needsMeText = fs.readFileSync(path.join(dir, NEEDS_ME_FILE), 'utf8');
    assert.equal(needsMeText.includes(FAKE_KEY), false);
    assert.equal(needsMeText.includes(FAKE_PASSWORD_VALUE), false);
    assert.equal(needsMeText.includes('PROMPT_SECRET_MARKER'), false);
    assert.match(needsMeText, /\[redacted\]/);

    // Malformed needs-me file is ignored safely.
    fs.writeFileSync(path.join(dir, NEEDS_ME_FILE), '{bad json');
    assert.deepEqual(loadNeedsMe(dir).items, []);
    fs.writeFileSync(path.join(dir, NEEDS_ME_FILE), JSON.stringify({ items: 'nope' }));
    assert.deepEqual(loadNeedsMe(dir).items, []);
    assert.deepEqual(loadNeedsMe(path.join(dir, 'missing')), { items: [] });
  } finally {
    cleanup(dir);
  }
});

test('triageFailure is a no-op when disabled or stopped and writes no artifacts', () => {
  const dir = tempDir();
  try {
    const cardObj = card('noop-card-1', '/tmp/allowed-a', { token_budget: 200000 });
    const result = { state: 'token-budget-exceeded', limit_reason: 'card-token-budget' };
    const disabled = triageFailure({
      card: cardObj, result, lane: 'main', bridgeDir: dir,
      config: { failureTriage: { enabled: false }, maxCardPromptChars: 20000 },
      state: { processed: [], retries: {} }, queueFile: path.join(dir, 'queue-main.json'), now: Date.now(),
    });
    assert.equal(disabled.action, 'noop');
    assert.equal(disabled.classification, null);
    const stopped = triageFailure({
      card: cardObj, result: { state: 'failed', error: 'boom' }, lane: 'main', bridgeDir: dir,
      config: { failureTriage: { enabled: true }, maxCardPromptChars: 20000 },
      state: { processed: [], retries: {} }, queueFile: path.join(dir, 'queue-main.json'), now: Date.now(), stopped: true,
    });
    assert.equal(stopped.action, 'noop');
    assert.equal(stopped.stopped, true);
    assert.equal(fs.existsSync(path.join(dir, FAILURE_AUDIT_FILE)), false);
    assert.equal(fs.existsSync(path.join(dir, NEEDS_ME_FILE)), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-main.json')), false);
  } finally {
    cleanup(dir);
  }
});

test('transient failure waits until not_before, then retries once and finishes done', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-triage-retry-');
  const stub = await startStub({ sessionFailures: 1 });
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, { failureTriage: { enabled: true, maxAttempts: 2, retryDelayMs: 400 } });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo], extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    const c = card('retry-once-card', repo, { prompt: 'Triage retry card DELAY:60' });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-retry-once', cards: [c] });
    const retryEntry = await waitFor(() => {
      const st = readJson(path.join(dir, 'state-main.json'));
      return st?.retries?.['retry-once-card'] || null;
    });
    assert.equal(retryEntry.attempt, 2);
    assert.equal(retryEntry.source_card_id, 'retry-once-card');
    assert.equal(retryEntry.classification, 'transient');
    assert.ok(Number.isFinite(Date.parse(retryEntry.not_before)));
    const stateDuring = readJson(path.join(dir, 'state-main.json'));
    assert.equal(stateDuring.processed.includes('retry-once-card'), false);
    const reportDuring = await waitTriageReport(dir, 'main', 'retry-once-card', 'retrying');
    assert.equal(reportDuring.triage.classification, 'transient');
    assert.equal(reportDuring.triage.attempt, 2);
    assert.equal(reportDuring.triage.source_card_id, 'retry-once-card');
    assert.equal(reportDuring.triage.next_attempt_at, retryEntry.not_before);
    // Not run again before not_before.
    await sleep(150);
    assert.equal(stub.stats().createAttempts, 1);
    const doneReport = await waitFor(() => {
      const r = readJson(reportPath(dir, 'main', 'retry-once-card'));
      return r?.state === 'done' ? r : null;
    });
    assert.equal(doneReport.state, 'done');
    assert.equal(stub.stats().createAttempts, 2);
    await waitFor(() => {
      const st = readJson(path.join(dir, 'state-main.json'));
      return st?.retries && !('retry-once-card' in st.retries) && st.processed.includes('retry-once-card');
    });
    const audit = readFailureAudit({ bridgeDir: dir, cardId: 'retry-once-card' });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].event, 'retried');
    assert.equal(audit[0].card_id, 'retry-once-card');
    assert.equal(audit[0].source_card_id, 'retry-once-card');
    assert.equal(audit[0].classification, 'transient');
    assert.equal(audit[0].attempt, 2);
    assert.equal(audit[0].status, 'retrying');
    assert.equal(fs.existsSync(path.join(dir, NEEDS_ME_FILE)), false);
    assert.match(bridge.output(), /card retry-once-card retrying attempt=2\/2/);
    assert.match(bridge.output(), /card retry-once-card done/);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('second transient failure parks with evidence at maxAttempts and stops retrying', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-triage-retry-park-');
  const stub = await startStub({ sessionFailures: 99 });
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, { failureTriage: { enabled: true, maxAttempts: 2, retryDelayMs: 120 } });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo], extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-retry-park', cards: [card('retry-park-card', repo)] });
    const item = await waitFor(() => {
      const nm = loadNeedsMe(dir);
      return nm.items.find((it) => it.id === 'retry-park-card') || null;
    });
    assert.equal(item.status, 'parked');
    assert.equal(item.classification, 'transient');
    assert.equal(item.reason, 'max-attempts');
    assert.equal(item.lane, 'main');
    assert.equal(item.evidence.attempts, 2);
    assert.equal(item.evidence.max_attempts, 2);
    assert.equal(item.evidence.classification, 'transient');
    assert.equal(item.evidence.last_state, 'failed');
    assert.match(item.evidence.last_error, /503/);
    assert.equal(item.evidence.source_card_id, 'retry-park-card');
    assert.ok(item.evidence.audit_ref);
    assert.ok(Number.isFinite(Date.parse(item.evidence.last_failed_at)));
    assert.equal(item.evidence.errors.length, 1);
    const outbox = readJson(path.join(dir, 'outbox-main.json'));
    assert.equal(outbox.state, 'parked');
    assert.equal(outbox.triage.classification, 'transient');
    assert.equal(outbox.triage.attempt, 2);
    assert.equal(outbox.triage.max_attempts, 2);
    const report = await waitTriageReport(dir, 'main', 'retry-park-card', 'parked');
    assert.equal(report.triage.classification, 'transient');
    const audit = readFailureAudit({ bridgeDir: dir, cardId: 'retry-park-card' });
    assert.deepEqual(audit.map((e) => e.event), ['retried', 'parked']);
    assert.equal(audit[1].attempt, 2);
    assert.equal(audit[1].source_card_id, 'retry-park-card');
    assert.equal(audit[1].evidence.attempts, 2);
    await sleep(250);
    assert.equal(stub.stats().createAttempts, 2);
    const st = readJson(path.join(dir, 'state-main.json'));
    assert.equal(st.processed.includes('retry-park-card'), true);
    assert.equal('retry-park-card' in (st.retries || {}), false);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('decision failure parks in needs-me without retry or split', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-triage-decision-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo, repo] });
  try {
    writeJson(path.join(dir, 'queue-main.json'), {
      queue_id: 'q-decision',
      cards: [card('decision-card', repo, { prompt: 'NEEDS_DECISION pick one approach' })],
    });
    const item = await waitFor(() => {
      const nm = loadNeedsMe(dir);
      return nm.items.find((it) => it.id === 'decision-card') || null;
    });
    assert.equal(item.classification, 'decision');
    assert.equal(item.status, 'parked');
    assert.equal(item.reason, 'needs-decision');
    assert.equal(item.evidence.classification, 'decision');
    assert.equal(item.evidence.attempts, 1);
    assert.equal(item.evidence.source_card_id, 'decision-card');
    const outbox = readJson(path.join(dir, 'outbox-main.json'));
    assert.equal(outbox.state, 'parked');
    assert.equal(outbox.triage.classification, 'decision');
    assert.equal(outbox.triage.status, 'parked');
    const report = await waitTriageReport(dir, 'main', 'decision-card', 'parked');
    assert.equal(report.triage.classification, 'decision');
    assert.equal(stub.stats().createAttempts, 1);
    await sleep(200);
    assert.equal(stub.stats().createAttempts, 1);
    const st = readJson(path.join(dir, 'state-main.json'));
    assert.equal(st.processed.includes('decision-card'), true);
    assert.equal(Object.keys(st.retries || {}).length, 0);
    const q = readJson(path.join(dir, 'queue-main.json'));
    assert.deepEqual(q.cards.map((c) => c.id), ['decision-card']);
    const audit = readFailureAudit({ bridgeDir: dir, cardId: 'decision-card' });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].event, 'parked');
    assert.equal(audit[0].classification, 'decision');
    assert.equal(audit[0].attempt, 1);
    assert.equal(audit[0].source_card_id, 'decision-card');
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('error failure parks with evidence and redacts secrets/prompts from all artifacts', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-triage-error-');
  const stub = await startStub();
  const bridge = startBridge({ dir, base: stub.base, allowedDirs: [repo] });
  try {
    const prompt = `FAIL_PROMPT_400 PROMPT_SECRET_MARKER password=${FAKE_PASSWORD_VALUE} ${FAKE_KEY}`;
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-error', cards: [card('error-card', repo, { prompt })] });
    const item = await waitFor(() => {
      const nm = loadNeedsMe(dir);
      return nm.items.find((it) => it.id === 'error-card') || null;
    });
    assert.equal(item.classification, 'error');
    assert.equal(item.status, 'parked');
    assert.equal(item.reason, 'error');
    assert.equal(item.evidence.attempts, 1);
    assert.equal(item.evidence.max_attempts, 2);
    assert.equal(item.evidence.last_state, 'failed');
    assert.match(item.evidence.last_error, /400/);
    assert.equal(item.evidence.source_card_id, 'error-card');
    assert.ok(item.evidence.audit_ref);
    const outbox = readJson(path.join(dir, 'outbox-main.json'));
    assert.equal(outbox.state, 'parked');
    assert.equal(outbox.triage.classification, 'error');
    assert.equal(outbox.triage.status, 'parked');
    const report = await waitTriageReport(dir, 'main', 'error-card', 'parked');
    assert.equal(report.triage.classification, 'error');
    assert.equal(report.state, 'failed');
    assert.equal(stub.stats().createAttempts, 1);
    await sleep(180);
    assert.equal(stub.stats().createAttempts, 1);
    const st = readJson(path.join(dir, 'state-main.json'));
    assert.equal(st.processed.includes('error-card'), true);
    assert.equal(Object.keys(st.retries || {}).length, 0);
    const auditText = fs.readFileSync(path.join(dir, FAILURE_AUDIT_FILE), 'utf8');
    const needsMeText = fs.readFileSync(path.join(dir, NEEDS_ME_FILE), 'utf8');
    const reportText = fs.readFileSync(reportPath(dir, 'main', 'error-card'), 'utf8');
    const outboxText = fs.readFileSync(path.join(dir, 'outbox-main.json'), 'utf8');
    for (const text of [auditText, needsMeText, reportText, outboxText]) {
      assert.equal(text.includes(FAKE_KEY), false);
      assert.equal(text.includes(FAKE_PASSWORD_VALUE), false);
      assert.equal(text.includes('abc123'), false);
      assert.equal(text.includes('PROMPT_SECRET_MARKER'), false);
    }
    assert.match(needsMeText, /\[redacted\]/);
    assert.match(auditText, /\[redacted\]/);
    const audit = readFailureAudit({ bridgeDir: dir, cardId: 'error-card' });
    assert.equal(audit.length, 1);
    assert.equal(audit[0].event, 'parked');
    assert.equal(audit[0].classification, 'error');
    assert.equal(audit[0].status, 'parked');
    assert.equal(audit[0].evidence.source_card_id, 'error-card');
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('budget failure splits into children, preserves queue, and children park at max split depth with lineage', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-triage-split-');
  const stub = await startStub();
  const configPath = path.join(dir, 'config.json');
  writeJson(configPath, { failureTriage: { enabled: true, minChildBudget: 1000, maxSplitDepth: 1, retryDelayMs: 100, observedInputFloor: false } });
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo], extraEnv: { AGENT_DECK_BRIDGE_CONFIG: configPath },
  });
  try {
    const keep = card('main-keep-card', repo, { prompt: 'Triage keep card DELAY:60' });
    const parent = card('e2e-split-parent', repo, {
      token_budget: 50000,
      prompt: 'Triage budget card DELAY:60 TOKENS:120000',
      title: 'Budget split source',
    });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-split-e2e', cards: [parent, keep] });
    const parentReport = await waitTriageReport(dir, 'main', 'e2e-split-parent', 'requeued-split');
    assert.equal(parentReport.triage.classification, 'budget');
    assert.equal(parentReport.triage.status, 'requeued-split');
    assert.equal(parentReport.triage.source_card_id, 'e2e-split-parent');
    assert.equal(parentReport.triage.child_budget, 25000);
    assert.deepEqual(parentReport.triage.children, ['e2e-split-parent-s1', 'e2e-split-parent-s2']);
    const q = await waitFor(() => {
      const cur = readJson(path.join(dir, 'queue-main.json'));
      return cur?.cards?.length === 4 ? cur : null;
    });
    assert.deepEqual(q.cards.map((c) => c.id), ['e2e-split-parent', 'main-keep-card', 'e2e-split-parent-s1', 'e2e-split-parent-s2']);
    assert.equal(q.queue_id, 'q-split-e2e');
    for (const [i, child] of q.cards.slice(2).entries()) {
      assert.equal(child.directory, repo);
      assert.equal(child.token_budget, 25000);
      assert.equal(child.split_of, 'e2e-split-parent');
      assert.equal(child.parent_id, 'e2e-split-parent');
      assert.equal(child.split_depth, 1);
      assert.equal(child.title, `Budget split source (part ${i + 1}/2)`);
      assert.match(child.prompt, /Triage budget card DELAY:60 TOKENS:120000/);
      assert.match(child.prompt, new RegExp(`\\[split part ${i + 1}/2 of e2e-split-parent; budget 25000 tokens\\]`));
    }
    const summary = await waitFor(() => {
      const s = readJson(path.join(dir, 'queue-outbox-main.json'));
      const okParent = s?.results?.find((r) => r.id === 'e2e-split-parent')?.state === 'requeued-split';
      const okKeep = s?.results?.find((r) => r.id === 'main-keep-card')?.state === 'done';
      return okParent && okKeep ? s : null;
    });
    assert.equal(summary.results.find((r) => r.id === 'e2e-split-parent').state, 'requeued-split');
    assert.equal(summary.results.find((r) => r.id === 'main-keep-card').state, 'done');
    // Children fail budget, hit maxSplitDepth=1 and park with evidence; no grandchildren.
    const needsMe = await waitFor(() => {
      const nm = loadNeedsMe(dir);
      return ['e2e-split-parent-s1', 'e2e-split-parent-s2'].every((id) => nm.items.some((it) => it.id === id)) ? nm : null;
    });
    const childIds = Object.keys(Object.fromEntries(needsMe.items.map((it) => [it.id, it])));
    assert.deepEqual(childIds.sort(), ['e2e-split-parent-s1', 'e2e-split-parent-s2']);
    for (const item of needsMe.items) {
      assert.equal(item.classification, 'budget');
      assert.equal(item.reason, 'max_split_depth');
      assert.equal(item.status, 'parked');
      assert.equal(item.evidence.attempts, 1);
      assert.equal(item.evidence.source_card_id, 'e2e-split-parent');
      assert.match(item.evidence.last_state, /token-budget-exceeded/);
    }
    const audit = readFailureAudit({ bridgeDir: dir, cardId: 'e2e-split-parent' });
    const events = audit.map((e) => e.event);
    assert.ok(events.includes('split'));
    assert.equal(events.filter((e) => e === 'split-child').length, 2);
    assert.equal(events.filter((e) => e === 'parked').length, 2);
    for (const e of audit) assert.equal(e.source_card_id, 'e2e-split-parent');
    assert.equal(audit.find((e) => e.event === 'split').card_id, 'e2e-split-parent');
    assert.equal(audit.filter((e) => e.event === 'split-child').map((e) => e.card_id).sort().join(','), 'e2e-split-parent-s1,e2e-split-parent-s2');
    const fromChild = readFailureAudit({ bridgeDir: dir, cardId: 'e2e-split-parent-s1' });
    assert.ok(fromChild.some((e) => e.event === 'split' && e.card_id === 'e2e-split-parent'));
    assert.ok(fromChild.some((e) => e.card_id === 'e2e-split-parent-s2'));
    const qFinal = readJson(path.join(dir, 'queue-main.json'));
    assert.equal(qFinal.cards.length, 4);
    assert.equal(stub.stats().createAttempts, 4);
    const titles = stub.stats().created.map((c) => c.title);
    assert.equal(titles.filter((t) => t === 'Budget split source').length, 1);
    assert.equal(titles.includes('Budget split source (part 1/2)'), true);
    assert.equal(titles.includes('Budget split source (part 2/2)'), true);
    const st = readJson(path.join(dir, 'state-main.json'));
    for (const id of ['e2e-split-parent', 'main-keep-card', 'e2e-split-parent-s1', 'e2e-split-parent-s2']) {
      assert.equal(st.processed.includes(id), true);
    }
    assert.equal(Object.keys(st.retries || {}).length, 0);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('disabled failureTriage keeps legacy behavior: no retry, no split, no artifacts', async () => {
  const dir = setupWorkdir();
  const repo = tempDir('agent-deck-triage-disabled-');
  const stub = await startStub();
  const bridge = startBridge({
    dir, base: stub.base, allowedDirs: [repo],
    extraEnv: { AGENT_DECK_BRIDGE_FAILURE_TRIAGE_ENABLED: '0' },
  });
  try {
    const errCard = card('legacy-error-card', repo, { prompt: 'FAIL_PROMPT_400 DELAY:60' });
    const budgetCard = card('legacy-budget-card', repo, {
      token_budget: 50000,
      prompt: 'Triage legacy budget DELAY:60 TOKENS:120000',
    });
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-legacy-off', cards: [errCard, budgetCard] });
    const errReport = await waitFor(() => {
      const r = readJson(reportPath(dir, 'main', 'legacy-error-card'));
      return r?.state === 'failed' ? r : null;
    });
    const budgetReport = await waitFor(() => {
      const r = readJson(reportPath(dir, 'main', 'legacy-budget-card'));
      return r?.state === 'token-budget-exceeded' ? r : null;
    });
    assert.equal(errReport.state, 'failed');
    assert.equal(errReport.triage, undefined);
    assert.equal(errReport.triaged_state, undefined);
    assert.equal(budgetReport.state, 'token-budget-exceeded');
    assert.equal(budgetReport.limit_reason, 'card-token-budget');
    assert.equal(budgetReport.triage, undefined);
    await sleep(200);
    const outbox = readJson(path.join(dir, 'outbox-main.json'));
    assert.equal(outbox.state, 'token-budget-exceeded');
    assert.equal(outbox.triage, undefined);
    const q = readJson(path.join(dir, 'queue-main.json'));
    assert.deepEqual(q.cards.map((c) => c.id), ['legacy-error-card', 'legacy-budget-card']);
    const st = readJson(path.join(dir, 'state-main.json'));
    assert.equal(st.processed.includes('legacy-error-card'), true);
    assert.equal(st.processed.includes('legacy-budget-card'), true);
    assert.equal(Object.keys(st.retries || {}).length, 0);
    assert.equal(stub.stats().createAttempts, 2);
    assert.equal(fs.existsSync(path.join(dir, FAILURE_AUDIT_FILE)), false);
    assert.equal(fs.existsSync(path.join(dir, NEEDS_ME_FILE)), false);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanup(dir); cleanup(repo);
  }
});

test('redactSecrets covers failure audit text helper parity', () => {
  assert.equal(redactSecrets(`token: abc ${FAKE_KEY}`).includes(FAKE_KEY), false);
});
