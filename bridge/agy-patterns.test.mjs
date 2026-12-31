// Regression tests for the five patterns inspired by
// sdairs/agy-opencode-workers (MIT): worktree isolation, verification
// receipts, file-overlap warnings, warn-only watchdogs and compact card
// summaries. Uses temp dirs and a local stub API; no real repos/secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  prepareWorktree,
  cleanupWorktree,
  collectGitTruth,
  checkMergeConflicts,
  sanitizeWorktreeName,
  findRepoRoot,
} from './git-worktree.mjs';
import {
  isVerificationCommand,
  classifyVerificationCommand,
  parseTestCounts,
  extractVerificationReceipts,
  summarizeVerificationReceipts,
} from './verification-receipts.mjs';
import {
  DEFAULT_WARN_WATCHDOG_CONFIG,
  normalizeWarnWatchdogConfig,
  evaluateWarnWatchdog,
  extractFailureStreak,
  extractTurnCount,
} from './warn-watchdog.mjs';
import {
  activeWorkKey,
  registerOrUpdateActiveWork,
  removeActiveWork,
  computeActiveOverlaps,
  readActiveWork,
  ACTIVE_WORK_FILE,
} from './card-work-overlap.mjs';
import { buildCardSummary, sanitizeCardSummary } from './card-summary.mjs';
import { normalizeWorktreeIsolationConfig } from './queue-runner.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNNER = path.join(HERE, 'queue-runner.mjs');
const CLI = path.join(HERE, 'git-worktree.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 12000, intervalMs = 50) {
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
function readJson(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n'); }
function tempDir(prefix = 'agent-deck-agy-') { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }
function cleanupDir(dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} }
const GIT_ENV = {
  ...process.env,
  GIT_AUTHOR_NAME: 'Agent Deck Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Agent Deck Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};
function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], { env: GIT_ENV, encoding: 'utf8' });
}
function initRepo(extraFiles = {}) {
  const repo = tempDir('agent-deck-agy-repo-');
  git(repo, ['init', '-q']);
  git(repo, ['config', 'user.name', 'Agent Deck Test']);
  git(repo, ['config', 'user.email', 'test@example.invalid']);
  fs.writeFileSync(path.join(repo, 'file.txt'), 'line1\nline2\nline3\n');
  for (const [name, content] of Object.entries(extraFiles)) {
    fs.writeFileSync(path.join(repo, name), content);
  }
  git(repo, ['add', '.']);
  git(repo, ['commit', '-q', '-m', 'initial commit']);
  return repo;
}

// ---------- 1) Git worktree isolation + conflict check ----------
test('worktree prepare creates an isolated branch, refuses dirty reuse and cleans safely', () => {
  const repo = initRepo();
  const bridgeDir = tempDir();
  const wtRoot = path.join(bridgeDir, 'worktrees');
  const baseSha = git(repo, ['rev-parse', 'HEAD']).trim();

  const created = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'Card A/1' });
  assert.equal(created.ok, true);
  assert.equal(created.created, true);
  assert.equal(created.branch, 'agent-deck/Card-A-1');
  assert.equal(created.baseSha, baseSha);
  assert.notEqual(created.path, findRepoRoot(repo));
  assert.equal(fs.existsSync(created.path), true);
  assert.equal(sanitizeWorktreeName('  ?? a/b  '), 'a-b');

  // Uncommitted work in the worktree is never overwritten on reuse.
  fs.writeFileSync(path.join(created.path, 'file.txt'), 'changed in worktree\n');
  const reuseDirty = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'Card A/1' });
  assert.equal(reuseDirty.ok, false);
  assert.equal(reuseDirty.reason, 'worktree_dirty');
  assert.equal(fs.readFileSync(path.join(created.path, 'file.txt'), 'utf8'), 'changed in worktree\n');
  assert.equal(fs.readFileSync(path.join(repo, 'file.txt'), 'utf8'), 'line1\nline2\nline3\n');

  // Safe cleanup refuses dirty worktrees and keeps the file + branch.
  const refused = cleanupWorktree({ repoRoot: repo, worktreePath: created.path, branch: created.branch });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'dirty_worktree');
  assert.equal(fs.existsSync(created.path), true);
  assert.equal(fs.readFileSync(path.join(created.path, 'file.txt'), 'utf8'), 'changed in worktree\n');

  // Committed work is captured as git truth (commits + uncommitted).
  git(created.path, ['add', 'file.txt']);
  git(created.path, ['commit', '-q', '-m', 'worktree change']);
  fs.writeFileSync(path.join(created.path, 'untracked.txt'), 'new\n');
  const truth = collectGitTruth(created.path, baseSha);
  assert.equal(truth.available, true);
  assert.equal(truth.branch, created.branch);
  assert.equal(truth.commits.length, 1);
  assert.equal(truth.commits[0].subject, 'worktree change');
  assert.equal(truth.uncommitted_count, 1);
  assert.match(truth.uncommitted[0], /\?\? untracked\.txt/);
  assert.ok(truth.changed_files.some((f) => f.path === 'untracked.txt' && f.status === 'untracked'));

  // Remove the untracked file -> clean cleanup removes worktree, branch kept by default.
  fs.unlinkSync(path.join(created.path, 'untracked.txt'));
  const cleaned = cleanupWorktree({ repoRoot: repo, worktreePath: created.path, branch: created.branch });
  assert.equal(cleaned.ok, true);
  assert.equal(cleaned.removed, true);
  assert.equal(fs.existsSync(created.path), false);
  assert.match(git(repo, ['branch', '--list', created.branch]), /agent-deck\/Card-A-1/);

  // A branch with unmerged commits is never deleted with -d.
  const second = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'Card B' });
  assert.equal(second.ok, true);
  fs.writeFileSync(path.join(second.path, 'new.txt'), 'x\n');
  git(second.path, ['add', '.']);
  git(second.path, ['commit', '-q', '-m', 'unmerged commit']);
  const cleanedUnmerged = cleanupWorktree({
    repoRoot: repo,
    worktreePath: second.path,
    branch: second.branch,
    deleteBranch: true,
  });
  assert.equal(cleanedUnmerged.ok, true);
  assert.equal(cleanedUnmerged.branch_deleted, false);
  assert.match(git(repo, ['branch', '--list', second.branch]), /agent-deck\/Card-B/);

  // Non-git directory fails safely.
  assert.equal(prepareWorktree({ repoDir: tempDir(), worktreesDir: wtRoot, cardId: 'x' }).reason, 'not_git_repo');
});

test('merge conflict check is read-only and reports conflicting branches/pairs', () => {
  const repo = initRepo();
  const headBefore = git(repo, ['rev-parse', 'HEAD']).trim();
  const wtRoot = path.join(repo, '..', `wt-conflict-${Date.now()}`);
  const a = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'branch-a', branch: 'agent-deck/a' });
  const b = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'branch-b', branch: 'agent-deck/b' });
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  fs.writeFileSync(path.join(a.path, 'file.txt'), 'branch a line\n');
  git(a.path, ['add', '.']);
  git(a.path, ['commit', '-q', '-m', 'a change']);
  fs.writeFileSync(path.join(b.path, 'file.txt'), 'branch b line\n');
  git(b.path, ['add', '.']);
  git(b.path, ['commit', '-q', '-m', 'b change']);

  const check = checkMergeConflicts({ repoRoot: repo, baseRef: 'HEAD', branches: ['agent-deck/a', 'agent-deck/b'] });
  assert.equal(check.ok, true);
  assert.equal(check.clean, false);
  const aCheck = check.checks.find((c) => c.pair[0] === 'HEAD' && c.pair[1] === 'agent-deck/a');
  assert.equal(aCheck.ok, true);
  const pair = check.checks.find((c) => c.pair.includes('agent-deck/a') && c.pair.includes('agent-deck/b'));
  assert.equal(pair.ok, false);
  assert.ok(pair.conflicts.some((p) => p.includes('file.txt')));

  // Clean branch check + auto-discovery of agent-deck/* branches.
  const c = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'branch-c', branch: 'agent-deck/c' });
  fs.writeFileSync(path.join(c.path, 'other.txt'), 'c\n');
  git(c.path, ['add', '.']);
  git(c.path, ['commit', '-q', '-m', 'c change']);
  const cleanCheck = checkMergeConflicts({ repoRoot: repo, baseRef: 'HEAD', branches: ['agent-deck/c'] });
  assert.equal(cleanCheck.clean, true);
  const auto = checkMergeConflicts({ repoRoot: repo });
  assert.equal(auto.ok, true);
  assert.ok(auto.branches.includes('agent-deck/a') && auto.branches.includes('agent-deck/c'));
  // No merge happened in the main repo.
  assert.equal(git(repo, ['rev-parse', 'HEAD']).trim(), headBefore);

  // CLI writes JSON and exits non-zero on conflicts.
  let cliOut = '';
  let cliCode = 0;
  try {
    cliOut = execFileSync(process.execPath, [CLI, 'check-conflicts', '--repo', repo, '--branches', 'agent-deck/a,agent-deck/b'], {
      encoding: 'utf8',
    });
  } catch (err) {
    cliCode = err.status;
    cliOut = String(err.stdout || '');
  }
  const parsed = JSON.parse(cliOut);
  assert.equal(cliCode, 1);
  assert.equal(parsed.clean, false);
  cleanupDir(wtRoot);
  cleanupDir(repo);
});

// ---------- 2) Verification receipts ----------
test('verification receipts parse tool output counts + exit codes and never trust prose', () => {
  assert.equal(isVerificationCommand('npm test'), true);
  assert.equal(isVerificationCommand('node --test tests/*.test.js'), true);
  assert.equal(isVerificationCommand('npm run lint'), true);
  assert.equal(isVerificationCommand('npm run build'), true);
  assert.equal(isVerificationCommand('git status'), false);
  assert.equal(classifyVerificationCommand('npm run lint'), 'lint');
  assert.equal(classifyVerificationCommand('tsc --noEmit'), 'typecheck');
  assert.equal(classifyVerificationCommand('npm run build'), 'build');
  const nodeCounts = parseTestCounts('ℹ tests 12\nℹ suites 0\nℹ pass 11\nℹ fail 1\n');
  assert.deepEqual(nodeCounts, { passed: 11, failed: 1, total: 12 });
  assert.deepEqual(parseTestCounts('Tests:       1 failed, 11 passed, 12 total'), { passed: 11, failed: 1, total: 12 });
  assert.deepEqual(parseTestCounts('Tests  2 passed (2)'), { passed: 2, failed: 0, total: 2 });

  const okMessages = {
    data: [{
      parts: [{
        type: 'tool',
        tool: 'bash',
        state: {
          status: 'completed',
          input: { command: 'node --test tests/*.test.js' },
          output: 'ℹ tests 12\nℹ pass 12\nℹ fail 0\n',
          metadata: { exitCode: 0 },
        },
      }],
    }],
  };
  const okReceipts = extractVerificationReceipts(okMessages);
  assert.equal(okReceipts.length, 1);
  assert.equal(okReceipts[0].kind, 'test');
  assert.equal(okReceipts[0].ok, true);
  assert.equal(okReceipts[0].passed, 12);
  assert.equal(okReceipts[0].total, 12);
  const okSummary = summarizeVerificationReceipts(okReceipts);
  assert.equal(okSummary.status, 'verified');
  assert.equal(okSummary.verified, true);
  assert.equal(okSummary.passed, 12);
  assert.match(okSummary.evidence, /12\/12 passed/);

  const failMessages = {
    data: [{
      parts: [{
        type: 'tool',
        tool: 'shell',
        state: {
          status: 'completed',
          input: { command: 'npm test' },
          output: 'Tests:       1 failed, 11 passed, 12 total\nError: token=supersecretvalue123',
          metadata: { exitCode: 1 },
        },
      }],
    }],
  };
  const failReceipts = extractVerificationReceipts(failMessages);
  assert.equal(failReceipts[0].ok, false);
  assert.equal(failReceipts[0].exit_code, 1);
  assert.equal(failReceipts[0].failed, 1);
  assert.equal(failReceipts[0].output_tail.includes('supersecretvalue123'), false);
  const failSummary = summarizeVerificationReceipts(failReceipts);
  assert.equal(failSummary.status, 'failed');
  assert.equal(failSummary.verified, false);

  // Prose claim without tool output is not verified.
  const proseOnly = { data: [{ parts: [{ type: 'text', text: 'All tests passed 12/12. Verified done.' }] }] };
  assert.equal(extractVerificationReceipts(proseOnly).length, 0);
  assert.equal(summarizeVerificationReceipts([]).status, 'unverified');

  // Non-verification commands are ignored; lint/build recognized.
  const mixed = {
    data: [{
      parts: [
        { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'git status' }, output: 'clean', metadata: { exitCode: 0 } } },
        { type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'npm run lint' }, output: '0 problems', metadata: { exitCode: 0 } } },
      ],
    }],
  };
  const mixedReceipts = extractVerificationReceipts(mixed);
  assert.equal(mixedReceipts.length, 1);
  assert.equal(mixedReceipts[0].kind, 'lint');
});

// ---------- 3) File overlap warnings ----------
test('active-work registry warns on overlapping files across lanes on same repo only', () => {
  const dir = tempDir();
  const repo = path.join(dir, 'repo');
  const keyA = activeWorkKey('card-a', 'main');
  const keyB = activeWorkKey('card-b', 'side');
  registerOrUpdateActiveWork(dir, {
    key: keyA, cardId: 'card-a', lane: 'main', repoRoot: repo, workdir: `${repo}/wt-a`,
    branch: 'agent-deck/a', files: ['src/a.ts', 'src/shared.ts'],
  });
  const overlapB = computeActiveOverlaps(dir, {
    key: keyB, repoRoot: repo, workdir: `${repo}/wt-b`, files: ['src/shared.ts', 'src/b.ts'],
  });
  assert.equal(overlapB.length, 1);
  assert.equal(overlapB[0].path, 'src/shared.ts');
  assert.equal(overlapB[0].with_card, 'card-a');
  assert.equal(overlapB[0].with_lane, 'main');

  // Same card key never warns against itself; another repo never warns.
  const selfOverlap = computeActiveOverlaps(dir, {
    key: keyA, repoRoot: repo, workdir: `${repo}/wt-a`, files: ['src/a.ts'],
  });
  assert.equal(selfOverlap.length, 0);
  const otherRepo = computeActiveOverlaps(dir, {
    key: keyB, repoRoot: '/other/repo', workdir: '/other/repo/wt-b', files: ['src/shared.ts'],
  });
  assert.equal(otherRepo.length, 0);
  assert.ok(readActiveWork(dir).entries[keyA]);
  registerOrUpdateActiveWork(dir, {
    key: keyB, cardId: 'card-b', lane: 'side', repoRoot: repo, workdir: `${repo}/wt-b`, files: ['src/shared.ts'],
  });
  const reverse = computeActiveOverlaps(dir, {
    key: keyA, repoRoot: repo, workdir: `${repo}/wt-a`, files: ['src/shared.ts'],
  });
  assert.equal(reverse[0].with_card, 'card-b');
  removeActiveWork(dir, keyA);
  assert.equal(readActiveWork(dir).entries[keyA], undefined);
  assert.ok(fs.existsSync(path.join(dir, ACTIVE_WORK_FILE)));
  cleanupDir(dir);
});

// ---------- 4) Warn-only watchdog ----------
test('warn watchdog thresholds are configurable and warnings never abort', () => {
  assert.deepEqual(normalizeWarnWatchdogConfig({}, {}), DEFAULT_WARN_WATCHDOG_CONFIG);
  assert.equal(normalizeWarnWatchdogConfig({}, { AGENT_DECK_BRIDGE_WARN_WATCHDOG: '0' }).enabled, false);
  assert.equal(normalizeWarnWatchdogConfig({}, { AGENT_DECK_BRIDGE_STALL_WARN_MS: '250' }).stallWarnMs, 250);
  assert.equal(normalizeWarnWatchdogConfig({}, { AGENT_DECK_BRIDGE_LOOP_WARN_COUNT: '3' }).loopWarnCount, 3);
  assert.equal(normalizeWarnWatchdogConfig({}, { AGENT_DECK_BRIDGE_TURN_WARN: '7' }).turnWarn, 7);
  assert.equal(normalizeWarnWatchdogConfig({ stallWarnSec: 2 }).stallWarnMs, 2000);
  assert.equal(normalizeWarnWatchdogConfig({ stallWarnMs: 1 }, {}).stallWarnMs, 50);

  const failedPart = {
    type: 'tool', tool: 'bash', state: { status: 'failed', input: { command: 'npm test' }, metadata: { exitCode: 1 } },
  };
  const okPart = {
    type: 'tool', tool: 'bash', state: { status: 'completed', input: { command: 'npm run lint' }, metadata: { exitCode: 0 } },
  };
  const messages = { data: [{ parts: [failedPart, failedPart, failedPart, failedPart] }] };
  assert.equal(extractFailureStreak(messages).streak, 4);
  const resetMessages = { data: [{ parts: [failedPart, failedPart, okPart, failedPart] }] };
  assert.equal(extractFailureStreak(resetMessages).streak, 1);
  assert.equal(extractTurnCount({ turns: 3 }, messages), 3);
  assert.equal(extractTurnCount(null, { data: [{ role: 'assistant' }, { role: 'user' }, { role: 'assistant' }] }), 2);

  const warnings = evaluateWarnWatchdog({
    lastEventAt: 1000,
    now: 5000,
    info: { turns: 12 },
    messages,
    config: { stallWarnMs: 1000, loopWarnCount: 4, turnWarn: 10 },
  });
  assert.equal(warnings.enabled, true);
  assert.deepEqual(warnings.warnings.map((w) => w.code).sort(), ['high_turns', 'repeated_failure', 'stall']);
  assert.equal('abort' in warnings, false);
  assert.equal(warnings.warnings.every((w) => w.message && w.at), true);

  const below = evaluateWarnWatchdog({
    lastEventAt: 1000, now: 1500, info: { turns: 2 }, messages: { data: [] },
    config: { stallWarnMs: 1000, loopWarnCount: 4, turnWarn: 10 },
  });
  assert.equal(below.warnings.length, 0);
  const disabled = evaluateWarnWatchdog({ config: { enabled: false } });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.warnings.length, 0);
});

// ---------- 5) Compact summary ----------
test('compact card summary carries git truth, verification receipts, overlaps and watchdog', () => {
  const repo = initRepo();
  const wtRoot = tempDir();
  const wt = prepareWorktree({ repoDir: repo, worktreesDir: wtRoot, cardId: 'summary-card' });
  assert.equal(wt.ok, true);
  fs.writeFileSync(path.join(wt.path, 'new-file.txt'), 'hello\n');
  git(wt.path, ['add', '.']);
  git(wt.path, ['commit', '-q', '-m', 'feat: summary work']);
  fs.writeFileSync(path.join(wt.path, 'dirty.txt'), 'uncommitted\n');
  const truth = collectGitTruth(wt.path, wt.baseSha);
  const receipts = extractVerificationReceipts({
    data: [{
      parts: [{
        type: 'tool', tool: 'bash',
        state: { status: 'completed', input: { command: 'node --test' }, output: 'ℹ tests 5\nℹ pass 5\nℹ fail 0\n', metadata: { exitCode: 0 } },
      }],
    }],
  });
  const summary = buildCardSummary({
    cardId: 'summary-card',
    state: 'done',
    git: truth,
    verificationReceipts: receipts,
    overlapWarnings: [{ path: 'dirty.txt', with_card: 'other', with_lane: 'side', with_workdir: '/x' }],
    watchdogWarnings: [{ code: 'stall', message: 'no events for 120s', observed_ms: 120000, threshold_ms: 90000 }],
    worktree: { path: wt.path, branch: wt.branch, base_sha: wt.baseSha, created: true },
  });
  assert.equal(summary.git.commits.length, 1);
  assert.equal(summary.git.commits[0].subject, 'feat: summary work');
  assert.equal(summary.git.uncommitted_count, 1);
  assert.equal(summary.verification.status, 'verified');
  assert.equal(summary.verified_done, true);
  assert.equal(summary.overlaps.length, 1);
  assert.equal(summary.watchdog.warnings[0].code, 'stall');
  assert.match(summary.compact, /verification verified/);
  assert.match(summary.compact, /overlaps 1/);
  const sanitized = sanitizeCardSummary({ ...summary, compact: 'token=secretvalue12345 ' + summary.compact }, { maxChangedFiles: 10 });
  assert.equal(sanitized.compact.includes('secretvalue12345'), false);
  // Not done / failed verification is never verified_done.
  const notVerified = buildCardSummary({ cardId: 'x', state: 'done', verificationReceipts: [] });
  assert.equal(notVerified.verified_done, false);
  assert.equal(notVerified.verification.status, 'unverified');
  cleanupDir(wtRoot);
  cleanupDir(repo);
});

// ---------- Runner integration ----------
function startStub() {
  const sessions = new Map();
  const active = new Map();
  const created = [];
  const interrupts = [];
  const stats = { maxOverall: 0 };
  let counter = 0;

  function startSession(id, text) {
    const s = sessions.get(id);
    if (!s) return;
    active.set(id, s);
    stats.maxOverall = Math.max(stats.maxOverall, active.size);
    const writeMatch = /WRITE:([^\s]+)/.exec(text || '');
    const commitMatch = /COMMIT:([^\s]+)/.exec(text || '');
    const touch = (rel) => {
      if (!rel || !s.dir) return;
      const target = path.join(s.dir, rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, `written by ${id}\n`);
    };
    if (writeMatch) touch(writeMatch[1]);
    if (commitMatch) {
      touch(commitMatch[1]);
      try {
        execFileSync('git', ['-C', s.dir, 'add', commitMatch[1]], { env: GIT_ENV });
        execFileSync('git', ['-C', s.dir, 'commit', '-q', '-m', `stub commit ${commitMatch[1]}`], { env: GIT_ENV });
      } catch {}
    }
    const delayMatch = /DELAY:(\d+)/.exec(text || '');
    const delay = delayMatch ? Number(delayMatch[1]) : 150;
    s.timer = setTimeout(() => {
      if (!active.has(id)) return;
      active.delete(id);
      s.outcome = 'succeeded';
    }, delay);
  }
  function interrupt(id) {
    const s = sessions.get(id);
    if (!s) return;
    if (s.timer) clearTimeout(s.timer);
    active.delete(id);
    s.interrupted = true;
    interrupts.push(id);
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
      const id = `ses_agy_${++counter}`;
      const dir = json.location?.directory || '';
      sessions.set(id, { id, dir, title: json.title || '', promptText: '', tokens: { input: 100, output: 10 } });
      created.push({ id, dir, title: json.title || '' });
      return send(200, { data: { id } });
    }
    let m = /^\/api\/session\/([^/]+)\/prompt$/.exec(p);
    if (req.method === 'POST' && m) {
      const s = sessions.get(m[1]);
      if (s) s.promptText = json.text || '';
      startSession(m[1], json.text || '');
      return send(200, { data: { ok: true } });
    }
    m = /^\/api\/session\/([^/]+)\/interrupt$/.exec(p);
    if (req.method === 'POST' && m) {
      interrupt(m[1]);
      return send(200, { data: { ok: true } });
    }
    if (req.method === 'GET' && p === '/api/session/active') {
      const data = {};
      for (const id of active.keys()) data[id] = { type: 'running' };
      return send(200, { data });
    }
    m = /^\/api\/session\/([^/]+)\/message$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      const text = s?.promptText || '';
      if (/VERIFY_FAIL/.test(text)) {
        return send(200, { data: [{ parts: [{
          type: 'tool', tool: 'bash',
          state: { status: 'completed', input: { command: 'npm test' }, output: 'Tests:       1 failed, 2 passed, 3 total\n', metadata: { exitCode: 1 } },
        }] }] });
      }
      if (/VERIFY_OK/.test(text)) {
        return send(200, { data: [{ parts: [{
          type: 'tool', tool: 'bash',
          state: { status: 'completed', input: { command: 'node --test tests/*.test.js' }, output: 'ℹ tests 12\nℹ pass 12\nℹ fail 0\n', metadata: { exitCode: 0 } },
        }] }] });
      }
      if (/WATCHLOOP/.test(text)) {
        const failed = {
          type: 'tool', tool: 'bash',
          state: { status: 'failed', input: { command: 'npm test' }, output: 'boom', metadata: { exitCode: 1 } },
        };
        return send(200, { data: [{ parts: [failed, failed, failed, failed] }] });
      }
      return send(200, { data: [{ parts: [{ type: 'text', text: `stub result ${m[1]}` }] }] });
    }
    m = /^\/api\/session\/([^/]+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const s = sessions.get(m[1]);
      const data = { id: m[1], outcome: s?.outcome ?? (active.has(m[1]) ? null : 'succeeded'), tokens: s?.tokens ?? null };
      if (/WATCHLOOP/.test(s?.promptText || '')) data.turns = 6;
      return send(200, { data });
    }
    if (req.method === 'GET' && p === '/__stats') {
      return send(200, { created, interrupts: [...interrupts], maxOverall: stats.maxOverall });
    }
    return send(404, { error: 'not found' });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        base: `http://127.0.0.1:${port}`,
        async stats() { return (await fetch(`http://127.0.0.1:${port}/__stats`)).json(); },
        async close() {
          for (const id of [...active.keys()]) interrupt(id);
          await new Promise((r) => server.close(r));
        },
      });
    });
  });
}

function setupBridgeDir() {
  const dir = tempDir('agent-deck-agy-bridge-');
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
      AGENT_DECK_BRIDGE_POLL_MS: '30',
      AGENT_DECK_BRIDGE_CARD_POLL_MS: '25',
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
function card(id, directory, prompt, extra = {}) {
  return {
    id,
    title: `agy test ${id}`,
    directory,
    prompt,
    agent: 'build',
    timeout_minutes: 1,
    ...extra,
  };
}
async function waitReport(dir, lane, id) {
  return waitFor(() => {
    const r = readJson(path.join(dir, 'reports', `${lane}-${id}.json`));
    return r && r.state === 'done' ? r : null;
  });
}

test('runner writes structured verification receipts, warns-only watchdog and no interrupts', async () => {
  const stub = await startStub();
  const bridgeDir = setupBridgeDir();
  const repo = initRepo();
  const bridge = startBridge({
    dir: bridgeDir,
    base: stub.base,
    allowedDirs: [repo],
    extraEnv: {
      AGENT_DECK_BRIDGE_STALL_WARN_MS: '60',
      AGENT_DECK_BRIDGE_LOOP_WARN_COUNT: '4',
      AGENT_DECK_BRIDGE_TURN_WARN: '3',
      AGENT_DECK_BRIDGE_FAILURE_TRIAGE: '0',
    },
  });
  try {
    writeJson(path.join(bridgeDir, 'queue-main.json'), {
      queue_id: 'q-agy-verify',
      cards: [
        card('verify-ok', repo, 'VERIFY_OK DELAY:120'),
        card('verify-fail', repo, 'VERIFY_FAIL DELAY:120'),
        card('watch-loop', repo, 'WATCHLOOP DELAY:320'),
      ],
    });
    const okReport = await waitReport(bridgeDir, 'main', 'verify-ok');
    const failReport = await waitReport(bridgeDir, 'main', 'verify-fail');
    const watchReport = await waitReport(bridgeDir, 'main', 'watch-loop');
    assert.equal(okReport.summary.verification.status, 'verified');
    assert.equal(okReport.summary.verified_done, true);
    assert.equal(okReport.summary.verification.passed, 12);
    assert.equal(okReport.summary.verification.receipts.length, 1);
    assert.equal(okReport.verification_receipts[0].kind, 'test');
    assert.match(okReport.summary.compact, /verification verified/);
    assert.equal(okReport.summary.git.available, true);

    assert.equal(failReport.summary.verification.status, 'failed');
    assert.equal(failReport.summary.verified_done, false);
    assert.equal(failReport.verification_receipts[0].ok, false);
    assert.equal(failReport.verification_receipts[0].exit_code, 1);

    const codes = (watchReport.watchdog_warnings || []).map((w) => w.code).sort();
    assert.deepEqual(codes, ['high_turns', 'repeated_failure', 'stall']);
    assert.equal(watchReport.summary.watchdog.warnings.length, 3);
    assert.equal(watchReport.summary.git.commits.length, 0);
    const stats = await stub.stats();
    assert.equal(stats.interrupts.length, 0, 'warn-only watchdog must never abort/interrupt');
  } finally {
    await bridge.stop();
    await stub.close();
    cleanupDir(bridgeDir);
    cleanupDir(repo);
  }
});

test('runner isolates cards in worktrees, safely cleans only clean worktrees and warns on file overlaps', async () => {
  const stub = await startStub();
  const bridgeDir = setupBridgeDir();
  const repo = initRepo();
  const bridge = startBridge({
    dir: bridgeDir,
    base: stub.base,
    allowedDirs: [repo],
    extraEnv: {
      AGENT_DECK_BRIDGE_WORKTREES: '1',
      AGENT_DECK_BRIDGE_WORKTREE_CLEANUP: '1',
      AGENT_DECK_BRIDGE_WARN_WATCHDOG: '0',
      AGENT_DECK_BRIDGE_FAILURE_TRIAGE: '0',
    },
  });
  try {
    // Parallel cards on the same repo in separate worktrees writing the same file.
    writeJson(path.join(bridgeDir, 'queue-main.json'), {
      queue_id: 'q-agy-wt-main',
      cards: [card('wt-main', repo, 'WRITE:shared.txt COMMIT:shared.txt DELAY:350')],
    });
    writeJson(path.join(bridgeDir, 'queue-side.json'), {
      queue_id: 'q-agy-wt-side',
      cards: [card('wt-side', repo, 'WRITE:shared.txt DELAY:550')],
    });
    const mainReport = await waitReport(bridgeDir, 'main', 'wt-main');
    const sideReport = await waitReport(bridgeDir, 'side', 'wt-side');
    const stats = await stub.stats();
    assert.ok(stats.maxOverall >= 2, 'worktree cards should run in parallel on same repo');
    assert.equal(mainReport.summary.worktree.branch, 'agent-deck/wt-main');
    assert.equal(sideReport.summary.worktree.branch, 'agent-deck/wt-side');
    assert.notEqual(mainReport.summary.worktree.path, sideReport.summary.worktree.path);
    assert.equal(mainReport.summary.git.commits.length, 1);
    assert.equal(mainReport.summary.git.commits[0].subject, 'stub commit shared.txt');
    // Original repo untouched by stub writes/commits.
    assert.equal(fs.existsSync(path.join(repo, 'shared.txt')), false);
    // Overlap warning recorded before/while both were active.
    const allOverlaps = [...(mainReport.overlap_warnings || []), ...(sideReport.overlap_warnings || [])];
    assert.ok(allOverlaps.some((o) => o.path === 'shared.txt' && ['wt-main', 'wt-side'].includes(o.with_card)));
    assert.match(bridge.output(), /WARN card .* file overlap shared\.txt/);
    // Clean main worktree was removed after finish (no untracked left) while dirty side kept.
    assert.equal(fs.existsSync(mainReport.summary.worktree.path), false);
    assert.equal(mainReport.summary.worktree.cleanup.removed, true);
    // Side wrote uncommitted shared.txt? It wrote shared.txt untracked -> cleanup refused.
    // Side prompt had WRITE:shared.txt, so its worktree is dirty and must be kept intact.
    assert.equal(sideReport.summary.worktree.cleanup.removed, false);
    assert.equal(sideReport.summary.worktree.cleanup.reason, 'dirty_worktree');
    assert.equal(fs.existsSync(path.join(sideReport.summary.worktree.path, 'shared.txt')), true);
    assert.match(git(repo, ['branch', '--list']), /agent-deck\/wt-main/);

    // Directory lock is skipped for worktrees; non-worktree config still locks.
    const cfg = normalizeWorktreeIsolationConfig({ enabled: false }, {}, bridgeDir);
    assert.equal(cfg.enabled, false);
    const cfgOn = normalizeWorktreeIsolationConfig({}, { AGENT_DECK_BRIDGE_WORKTREES: '1' }, bridgeDir);
    assert.equal(cfgOn.enabled, true);
  } finally {
    await bridge.stop();
    await stub.close();
    cleanupDir(bridgeDir);
    cleanupDir(repo);
  }
});
