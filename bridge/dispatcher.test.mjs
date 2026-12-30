// Regression tests for the optional Agent Deck bridge dispatcher.
// Uses temp bridge/queue directories only; never touches real repos or secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  DEFAULT_DISPATCHER_CONFIG,
  dispatchPending,
  loadDispatcherConfig,
  normalizeDispatcherConfig,
} from './dispatcher.mjs';

function tempDir(prefix = 'agent-deck-dispatch-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}
function cleanup(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); }
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function readText(p) { return fs.readFileSync(p, 'utf8'); }

function makeConfig(dir, opts = {}) {
  const { allowedDirectories = [], lanes = ['main', 'side'], dispatcher = { enabled: true }, maxCardPromptChars = 20000 } = opts;
  const config = { dir, allowedDirectories, lanes, dispatcher, maxCardPromptChars };
  if ('dispatcher' in opts && opts.dispatcher === undefined) delete config.dispatcher;
  return config;
}
function card(id, directory, extra = {}) {
  return {
    id,
    title: `dispatch test ${id}`,
    directory,
    prompt: 'PROMPT_MARKER_DO_NOT_LEAK run test',
    agent: 'build',
    timeout_minutes: 1,
    ...extra,
  };
}
function laneQueue(dir, file) { return readJson(path.join(dir, file)); }
function laneIds(dir, file) { return (laneQueue(dir, file)?.cards || []).map((c) => c.id); }
function sourceIds(dir, file = 'dispatch-queue.json') {
  return (readJson(path.join(dir, file))?.cards || []).map((c) => (c && typeof c === 'object' ? c.id : null));
}

test('dispatcher config defaults to disabled and normalizes sourceFile/projectLanes', () => {
  assert.equal(DEFAULT_DISPATCHER_CONFIG.enabled, false);
  assert.equal(normalizeDispatcherConfig(undefined).enabled, false);
  assert.equal(normalizeDispatcherConfig({}).enabled, false);
  for (const bad of [null, 'yes', 42, [], { enabled: 'true' }, { enabled: 1 }]) {
    assert.equal(normalizeDispatcherConfig(bad).enabled, false);
  }
  assert.deepEqual(normalizeDispatcherConfig(undefined), { enabled: false, sourceFile: 'dispatch-queue.json', projectLanes: {} });
  assert.equal(normalizeDispatcherConfig({ enabled: true }).enabled, true);
  // env override applies to enabled only
  assert.equal(normalizeDispatcherConfig({ enabled: false }, { AGENT_DECK_BRIDGE_DISPATCHER_ENABLED: '1' }).enabled, true);
  assert.equal(normalizeDispatcherConfig({ enabled: true }, { AGENT_DECK_BRIDGE_DISPATCHER_ENABLED: '0' }).enabled, false);
  assert.equal(normalizeDispatcherConfig({ enabled: false }, { AGENT_DECK_BRIDGE_DISPATCHER_ENABLED: 'nope' }).enabled, false);
  // unsafe sourceFile falls back to default
  for (const bad of ['../evil.json', '/etc/passwd', '..\\x.json', 'a/b.json', 'C:\\x.json', '..', '', 42]) {
    assert.equal(normalizeDispatcherConfig({ sourceFile: bad }).sourceFile, 'dispatch-queue.json');
  }
  assert.equal(normalizeDispatcherConfig({ sourceFile: 'dispatch-extra.json' }).sourceFile, 'dispatch-extra.json');
  // projectLanes keeps only safe project keys and valid lane names
  const p = normalizeDispatcherConfig({
    projectLanes: {
      'project-a': 'main',
      'project-b': 'qa',
      '../escape': 'side',
      'a/b': 'side',
      'project-c': 'Bad Lane',
      'project-d': '../lane',
      '__proto__': 'side',
      'project-e': 42,
      'constructor': 'side',
    },
  });
  assert.deepEqual(p.projectLanes, { 'project-a': 'main', 'project-b': 'qa' });
  assert.equal(Object.getPrototypeOf(p.projectLanes), Object.prototype);
  // loadDispatcherConfig accepts full config or raw block
  assert.equal(loadDispatcherConfig({ dispatcher: { enabled: true } }, {}).enabled, true);
  assert.equal(loadDispatcherConfig({ enabled: true }, {}).enabled, true);
  assert.equal(loadDispatcherConfig({}, {}).enabled, false);
});

test('disabled dispatcher is a pure no-op: no reads, no writes, no queue files created', () => {
  const dir = tempDir();
  const repo = tempDir('agent-deck-proj-disabled-');
  try {
    const sourcePath = path.join(dir, 'dispatch-queue.json');
    const body = { queue_id: 'q-src', cards: [card('disabled-card', repo, { lane: 'main' })] };
    writeJson(sourcePath, body);
    const beforeText = readText(sourcePath);
    const beforeStat = fs.statSync(sourcePath);
    const beforeEntries = fs.readdirSync(dir).sort();

    for (const dispatcher of [undefined, { enabled: false }, {}]) {
      const summary = dispatchPending({ config: makeConfig(dir, { allowedDirectories: [repo], dispatcher }) });
      assert.deepEqual(summary.dispatched, []);
      assert.deepEqual(summary.skipped, []);
      assert.deepEqual(summary.counts, { total: 0, dispatched: 0, skipped: 0 });
      assert.equal(summary.enabled, false);
    }
    // source untouched, no lane queue/extra files created
    assert.equal(readText(sourcePath), beforeText);
    assert.equal(fs.statSync(sourcePath).mtimeMs, beforeStat.mtimeMs);
    assert.deepEqual(fs.readdirSync(dir).sort(), beforeEntries);
    assert.equal(fs.existsSync(path.join(dir, 'queue-main.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
  } finally {
    cleanup(dir); cleanup(repo);
  }
});

test('explicit card.lane routes card unchanged into first queue file and removes it from source', () => {
  const dir = tempDir();
  const repo = tempDir('agent-deck-proj-explicit-');
  try {
    const c = card('explicit-qa-card', repo, { lane: 'qa', project: 'spoofed', extra_field: 'keep-me' });
    writeJson(path.join(dir, 'dispatch-queue.json'), { queue_id: 'q-src', cards: [c] });
    const summary = dispatchPending({ config: makeConfig(dir, { allowedDirectories: [repo], lanes: ['main', 'side', 'qa'] }) });
    assert.deepEqual(summary.dispatched, ['explicit-qa-card']);
    assert.deepEqual(summary.skipped, []);
    assert.deepEqual(summary.counts, { total: 1, dispatched: 1, skipped: 0 });
    assert.deepEqual(laneIds(dir, 'queue-qa.json'), ['explicit-qa-card']);
    assert.deepEqual(laneQueue(dir, 'queue-qa.json').cards[0], c);
    assert.deepEqual(sourceIds(dir), []);
    assert.equal(readJson(path.join(dir, 'dispatch-queue.json')).queue_id, 'q-src');
    assert.equal(fs.existsSync(path.join(dir, 'queue-main.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    // no prompt text anywhere in summary
    assert.equal(JSON.stringify(summary).includes('PROMPT_MARKER_DO_NOT_LEAK'), false);
  } finally {
    cleanup(dir); cleanup(repo);
  }
});

test('projectLanes routes by resolved directory basename and ignores spoofed card.project', () => {
  const dir = tempDir();
  const repoA = tempDir('agent-deck-proj-alpha-');
  const repoB = tempDir('agent-deck-proj-beta-');
  const projectA = path.basename(repoA);
  const projectB = path.basename(repoB);
  try {
    const routed = card('routed-by-dir', repoA, { project: projectB }); // spoofed project points at side
    const unmapped = card('unmapped-spoof', repoB, { project: projectA, lane: undefined });
    // remove lane property entirely on unmapped card
    delete unmapped.lane;
    writeJson(path.join(dir, 'dispatch-queue.json'), { cards: [routed, unmapped] });
    const config = makeConfig(dir, {
      allowedDirectories: [repoA, repoB],
      lanes: ['main', 'side'],
      dispatcher: { enabled: true, projectLanes: { [projectA]: 'main', [projectB]: 'side', [projectA + '-other']: 'nope' } },
    });
    // projectB is mapped to side here, so build a separate config where only projectA is mapped
    const configOnlyA = makeConfig(dir, {
      allowedDirectories: [repoA, repoB],
      lanes: ['main', 'side'],
      dispatcher: { enabled: true, projectLanes: { [projectA]: 'main' } },
    });
    const summary = dispatchPending({ config: configOnlyA });
    assert.deepEqual(summary.dispatched, ['routed-by-dir']);
    assert.deepEqual(summary.skipped, [{ id: 'unmapped-spoof', reason: 'no_lane_mapping' }]);
    assert.deepEqual(summary.counts, { total: 2, dispatched: 1, skipped: 1 });
    // directory basename wins: routed card went to main, not to spoofed project's side
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['routed-by-dir']);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    // unmapped stays in source
    assert.deepEqual(sourceIds(dir), ['unmapped-spoof']);
    assert.ok(config.dispatcher.projectLanes);
  } finally {
    cleanup(dir); cleanup(repoA); cleanup(repoB);
  }
});

test('unauthorized directory, invalid card, unknown lane and unmapped cards stay in source with reasons', () => {
  const dir = tempDir();
  const repoGood = tempDir('agent-deck-proj-good-');
  const repoBad = tempDir('agent-deck-proj-bad-');
  const repoUnmapped = tempDir('agent-deck-proj-unmapped-');
  const projectGood = path.basename(repoGood);
  try {
    const good = card('good-card', repoGood, { lane: 'main' });
    const unauthorized = card('unauth-card', repoBad, { lane: 'main' });
    const badId = card('x', repoGood, { lane: 'main' });
    const longPrompt = card('long-prompt-card', repoGood, { lane: 'main', prompt: 'p'.repeat(50) });
    const unknownExplicit = card('unknown-lane-card', repoGood, { lane: 'nope' });
    const unknownMapped = card('unknown-mapped-card', repoGood);
    delete unknownMapped.lane;
    const noMap = card('no-map-card', repoUnmapped);
    delete noMap.lane;
    const notAnObject = 'not-a-card';
    writeJson(path.join(dir, 'dispatch-queue.json'), {
      cards: [good, unauthorized, badId, longPrompt, unknownExplicit, unknownMapped, noMap, notAnObject],
    });
    const summary = dispatchPending({
      config: makeConfig(dir, {
        allowedDirectories: [repoGood, repoUnmapped],
        lanes: ['main', 'side'],
        maxCardPromptChars: 40,
        dispatcher: { enabled: true, projectLanes: { [projectGood]: 'ghost' } },
      }),
    });
    assert.deepEqual(summary.dispatched, ['good-card']);
    const byId = Object.fromEntries(summary.skipped.map((s) => [s.id, s.reason]));
    assert.equal(byId['unauth-card'], 'directory_not_allowed');
    assert.equal(byId['x'], 'invalid_card');
    assert.equal(byId['long-prompt-card'], 'invalid_card');
    assert.equal(byId['unknown-lane-card'], 'unknown_lane');
    assert.equal(byId['unknown-mapped-card'], 'unknown_lane');
    assert.equal(byId['no-map-card'], 'no_lane_mapping');
    assert.equal(byId[null], 'invalid_card');
    assert.deepEqual(summary.counts, { total: 8, dispatched: 1, skipped: 7 });
    for (const s of summary.skipped) assert.deepEqual(Object.keys(s).sort(), ['id', 'reason']);
    assert.equal(JSON.stringify(summary).includes('PROMPT_MARKER_DO_NOT_LEAK'), false);
    assert.equal(JSON.stringify(summary).includes('p'.repeat(20)), false);
    // all non-dispatched cards remain in source, good card removed
    assert.deepEqual(sourceIds(dir), [
      'unauth-card', 'x', 'long-prompt-card', 'unknown-lane-card', 'unknown-mapped-card', 'no-map-card', null,
    ]);
    // target lane queue holds only good card; ghost/unknown lane never created
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['good-card']);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-ghost.json')), false);
  } finally {
    cleanup(dir); cleanup(repoGood); cleanup(repoBad); cleanup(repoUnmapped);
  }
});

test('duplicate ids are skipped when already in any lane queue, and repeated runs are idempotent', () => {
  const dir = tempDir();
  const repo = tempDir('agent-deck-proj-dup-');
  const project = path.basename(repo);
  try {
    // Existing card id already present in another lane queue
    writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side', cards: [card('dup-card', repo)] });
    writeJson(path.join(dir, 'dispatch-queue.json'), { cards: [card('dup-card', repo, { lane: 'main' }), card('fresh-card', repo, { lane: 'main' })] });
    const config = makeConfig(dir, { allowedDirectories: [repo], lanes: ['main', 'side'], dispatcher: { enabled: true, projectLanes: { [project]: 'side' } } });
    const first = dispatchPending({ config });
    assert.deepEqual(first.dispatched, ['fresh-card']);
    assert.deepEqual(first.skipped, [{ id: 'dup-card', reason: 'duplicate_id' }]);
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['fresh-card']);
    assert.deepEqual(laneIds(dir, 'queue-side.json'), ['dup-card']);
    assert.deepEqual(sourceIds(dir), ['dup-card']); // duplicate stays in source untouched
    // Second run: nothing to dispatch, source unchanged, no duplicates added
    const firstSourceText = readText(path.join(dir, 'dispatch-queue.json'));
    const second = dispatchPending({ config });
    assert.deepEqual(second.dispatched, []);
    assert.deepEqual(second.skipped, [{ id: 'dup-card', reason: 'duplicate_id' }]);
    assert.deepEqual(second.counts, { total: 1, dispatched: 0, skipped: 1 });
    assert.equal(readText(path.join(dir, 'dispatch-queue.json')), firstSourceText);
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['fresh-card']);
    assert.deepEqual(laneIds(dir, 'queue-side.json'), ['dup-card']);
    // Re-adding an already dispatched id to source is skipped as duplicate (no double queue entry)
    writeJson(path.join(dir, 'dispatch-queue.json'), { cards: [card('fresh-card', repo, { lane: 'main' })] });
    const third = dispatchPending({ config });
    assert.deepEqual(third.dispatched, []);
    assert.deepEqual(third.skipped, [{ id: 'fresh-card', reason: 'duplicate_id' }]);
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['fresh-card']);
    // Duplicate ids inside the source file: first dispatches, second stays skipped
    writeJson(path.join(dir, 'dispatch-queue.json'), { cards: [card('twin-card', repo, { lane: 'main' }), card('twin-card', repo, { lane: 'main' })] });
    const fourth = dispatchPending({ config });
    assert.deepEqual(fourth.dispatched, ['twin-card']);
    assert.deepEqual(fourth.skipped, [{ id: 'twin-card', reason: 'duplicate_id' }]);
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['fresh-card', 'twin-card']);
    assert.deepEqual(sourceIds(dir), ['twin-card']);
  } finally {
    cleanup(dir); cleanup(repo);
  }
});

test('target lane STOP blocks only that lane while other lanes dispatch; STOP file is kept', () => {
  const dir = tempDir();
  const repoA = tempDir('agent-deck-proj-stop-a-');
  const repoB = tempDir('agent-deck-proj-stop-b-');
  try {
    fs.writeFileSync(path.join(dir, 'STOP-side'), JSON.stringify({ reason: 'test lane stop' }));
    writeJson(path.join(dir, 'dispatch-queue.json'), {
      cards: [card('to-side-card', repoA, { lane: 'side' }), card('to-main-card', repoB, { lane: 'main' })],
    });
    const summary = dispatchPending({ config: makeConfig(dir, { allowedDirectories: [repoA, repoB], lanes: ['main', 'side'] }) });
    assert.deepEqual(summary.dispatched, ['to-main-card']);
    assert.deepEqual(summary.skipped, [{ id: 'to-side-card', reason: 'stopped' }]);
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['to-main-card']);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    assert.deepEqual(sourceIds(dir), ['to-side-card']);
    assert.equal(fs.existsSync(path.join(dir, 'STOP-side')), true);
    assert.equal(fs.existsSync(path.join(dir, 'STOP')), false);
  } finally {
    cleanup(dir); cleanup(repoA); cleanup(repoB);
  }
});

test('global STOP blocks all cards and leaves the source queue untouched', () => {
  const dir = tempDir();
  const repo = tempDir('agent-deck-proj-gstop-');
  const project = path.basename(repo);
  try {
    fs.writeFileSync(path.join(dir, 'STOP'), JSON.stringify({ reason: 'test global stop' }));
    writeJson(path.join(dir, 'dispatch-queue.json'), {
      cards: [card('gstop-a', repo, { lane: 'main' }), card('gstop-b', repo)],
    });
    const beforeText = readText(path.join(dir, 'dispatch-queue.json'));
    const summary = dispatchPending({
      config: makeConfig(dir, { allowedDirectories: [repo], lanes: ['main', 'side'], dispatcher: { enabled: true, projectLanes: { [project]: 'side' } } }),
    });
    assert.deepEqual(summary.dispatched, []);
    assert.deepEqual(summary.skipped, [
      { id: 'gstop-a', reason: 'stopped' },
      { id: 'gstop-b', reason: 'stopped' },
    ]);
    assert.deepEqual(summary.counts, { total: 2, dispatched: 0, skipped: 2 });
    assert.equal(readText(path.join(dir, 'dispatch-queue.json')), beforeText);
    assert.equal(fs.existsSync(path.join(dir, 'queue-main.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'queue-side.json')), false);
    assert.equal(fs.existsSync(path.join(dir, 'STOP')), true);
  } finally {
    cleanup(dir); cleanup(repo);
  }
});

test('multiple cards route to different lanes with valid atomic JSON and no temp files', () => {
  const dir = tempDir();
  const repoM = tempDir('agent-deck-proj-multi-main-');
  const repoS = tempDir('agent-deck-proj-multi-side-');
  const repoQ = tempDir('agent-deck-proj-multi-qa-');
  try {
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-main-existing', cards: [card('old-main-card', repoM)] });
    writeJson(path.join(dir, 'dispatch-queue.json'), {
      queue_id: 'q-dispatch',
      cards: [
        card('new-main-1', repoM),
        card('new-side-1', repoS, { lane: 'side' }),
        card('new-qa-1', repoQ, { lane: 'qa' }),
        card('new-side-2', repoS, { lane: 'side' }),
      ],
    });
    const summary = dispatchPending({
      config: makeConfig(dir, {
        allowedDirectories: [repoM, repoS, repoQ],
        lanes: ['main', 'side', 'qa'],
        dispatcher: { enabled: true, projectLanes: { [path.basename(repoM)]: 'main' } },
      }),
    });
    assert.deepEqual(summary.dispatched, ['new-main-1', 'new-side-1', 'new-qa-1', 'new-side-2']);
    assert.deepEqual(summary.skipped, []);
    // existing queue fields preserved, new cards appended in source order
    const mainQueue = laneQueue(dir, 'queue-main.json');
    assert.equal(mainQueue.queue_id, 'q-main-existing');
    assert.deepEqual(mainQueue.cards.map((c) => c.id), ['old-main-card', 'new-main-1']);
    assert.deepEqual(laneIds(dir, 'queue-side.json'), ['new-side-1', 'new-side-2']);
    assert.deepEqual(laneIds(dir, 'queue-qa.json'), ['new-qa-1']);
    // both source and target files parse as valid JSON; no leftover temp files
    assert.deepEqual(readJson(path.join(dir, 'dispatch-queue.json')), { queue_id: 'q-dispatch', cards: [] });
    const files = fs.readdirSync(dir);
    assert.equal(files.some((f) => f.includes('.tmp')), false);
    for (const f of files.filter((n) => n.endsWith('.json'))) {
      assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), `${f} must be valid JSON`);
    }
  } finally {
    cleanup(dir); cleanup(repoM); cleanup(repoS); cleanup(repoQ);
  }
});

test('missing, malformed or self-targeting source is handled safely without writes', () => {
  const dir = tempDir();
  const repo = tempDir('agent-deck-proj-edge-');
  try {
    const config = makeConfig(dir, { allowedDirectories: [repo], lanes: ['main', 'side'] });
    // missing source file
    const missing = dispatchPending({ config });
    assert.deepEqual(missing.dispatched, []);
    assert.deepEqual(missing.counts, { total: 0, dispatched: 0, skipped: 0 });
    assert.deepEqual(fs.readdirSync(dir), []);
    // malformed JSON
    fs.writeFileSync(path.join(dir, 'dispatch-queue.json'), '{not json');
    const malformed = dispatchPending({ config });
    assert.deepEqual(malformed.dispatched, []);
    assert.equal(readText(path.join(dir, 'dispatch-queue.json')), '{not json');
    assert.equal(fs.existsSync(path.join(dir, 'queue-main.json')), false);
    // custom sourceFile that equals the target lane queue is never self-dispatched
    fs.unlinkSync(path.join(dir, 'dispatch-queue.json'));
    writeJson(path.join(dir, 'queue-main.json'), { queue_id: 'q-self', cards: [card('self-card', repo, { lane: 'main' })] });
    const selfConfig = makeConfig(dir, {
      allowedDirectories: [repo],
      lanes: ['main', 'side'],
      dispatcher: { enabled: true, sourceFile: 'queue-main.json' },
    });
    const selfSummary = dispatchPending({ config: selfConfig });
    assert.deepEqual(selfSummary.dispatched, []);
    assert.deepEqual(selfSummary.skipped, [{ id: 'self-card', reason: 'target_is_source' }]);
    assert.deepEqual(laneIds(dir, 'queue-main.json'), ['self-card']);
  } finally {
    cleanup(dir); cleanup(repo);
  }
});
