// Git worktree isolation helpers for Agent Deck (zero deps, Node 20+).
// Original implementation inspired by the worktree/merge-check patterns in
// sdairs/agy-opencode-workers (MIT) — no code copied.
//
// Safety contract:
// - Creating a worktree never touches an existing dirty/untracked directory.
// - Cleanup refuses dirty worktrees unless force is explicitly requested, and
//   branch deletion only uses safe `git branch -d` (merged branches only).
// - Conflict checks are read-only (`git merge-tree`), never a merge.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const GIT_TIMEOUT_MS = 15000;

function clean(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function sanitizeWorktreeName(name) {
  const raw = String(name ?? '').trim();
  const slug = raw.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
  return slug || 'card';
}

export function git(cwd, args, { timeout = GIT_TIMEOUT_MS } = {}) {
  try {
    const stdout = execFileSync('git', ['-C', cwd, ...args], {
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
      encoding: 'utf8',
      maxBuffer: 4 * 1024 * 1024,
    });
    return { ok: true, status: 0, stdout: stdout || '', stderr: '' };
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 1;
    return {
      ok: false,
      status,
      stdout: err?.stdout ? String(err.stdout) : '',
      stderr: err?.stderr ? String(err.stderr) : String(err?.message ?? err),
    };
  }
}

function resolvedDir(value) {
  const p = resolve(String(value));
  try { return realpathSync(p); } catch { return p; }
}

export function findRepoRoot(directory) {
  if (!directory || !existsSync(directory)) return null;
  const r = git(directory, ['rev-parse', '--show-toplevel']);
  if (!r.ok || !r.stdout.trim()) return null;
  return resolvedDir(r.stdout.trim());
}

export function getHead(cwd) {
  const r = git(cwd, ['rev-parse', 'HEAD']);
  return r.ok ? r.stdout.trim() || null : null;
}

export function getBranch(cwd) {
  const r = git(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (!r.ok) return null;
  const branch = r.stdout.trim();
  return branch && branch !== 'HEAD' ? branch : null;
}

export function repoHash(repoRoot) {
  return createHash('sha256').update(String(repoRoot)).digest('hex').slice(0, 10);
}

export function listWorktrees(repoRoot) {
  const r = git(repoRoot, ['worktree', 'list', '--porcelain']);
  if (!r.ok) return [];
  const items = [];
  let cur = {};
  const flush = () => {
    if (cur.path) items.push(cur);
    cur = {};
  };
  for (const line of r.stdout.split(/\r?\n/)) {
    if (!line.trim()) { flush(); continue; }
    const idx = line.indexOf(' ');
    const key = idx === -1 ? line : line.slice(0, idx);
    const val = idx === -1 ? '' : line.slice(idx + 1);
    if (key === 'worktree') cur.path = val;
    else if (key === 'HEAD') cur.head = val;
    else if (key === 'branch') cur.branch = val.replace(/^refs\/heads\//, '');
    else if (key === 'detached') cur.detached = true;
  }
  flush();
  return items;
}

export function uncommittedLines(cwd) {
  const r = git(cwd, ['status', '--porcelain']);
  if (!r.ok) return [];
  return r.stdout.split(/\r?\n/).map((line) => line.replace(/\s+$/, '')).filter(Boolean);
}

function branchExists(repoRoot, branch) {
  const r = git(repoRoot, ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`]);
  return r.status === 0;
}

function validBranchName(branch) {
  return typeof branch === 'string'
    && branch.length > 0
    && branch.length <= 120
    && /^[A-Za-z0-9._/-]+$/.test(branch)
    && !branch.startsWith('/')
    && !branch.endsWith('/')
    && !branch.includes('..')
    && !branch.includes('//');
}

// Prepares an isolated worktree for a running card. Existing worktrees are
// reused only when they are registered for the repo and completely clean; a
// dirty directory is never overwritten and returns {ok:false, reason}.
export function prepareWorktree({
  repoDir,
  worktreesDir,
  cardId,
  baseRef = 'HEAD',
  branch = null,
} = {}) {
  const repoRoot = findRepoRoot(repoDir);
  if (!repoRoot) return { ok: false, reason: 'not_git_repo' };
  const slug = sanitizeWorktreeName(cardId);
  const branchName = branch || `agent-deck/${slug}`;
  if (!validBranchName(branchName)) {
    return { ok: false, reason: 'invalid_branch', branch: branchName };
  }
  const base = git(repoRoot, ['rev-parse', '--verify', `${String(baseRef || 'HEAD')}^{commit}`]);
  if (!base.ok) return { ok: false, reason: 'base_ref_not_found', base_ref: String(baseRef || 'HEAD') };
  const baseSha = base.stdout.trim();

  const root = resolvedDir(worktreesDir || join(repoRoot, '.agent-deck-worktrees'));
  const target = join(root, repoHash(repoRoot), slug);
  mkdirSync(join(root, repoHash(repoRoot)), { recursive: true });
  const registered = listWorktrees(repoRoot);

  if (existsSync(target)) {
    const entry = registered.find((w) => resolvedDir(w.path) === resolvedDir(target));
    if (!entry) {
      return { ok: false, reason: 'path_exists_not_worktree', path: target };
    }
    const dirty = uncommittedLines(target);
    if (dirty.length > 0) {
      return { ok: false, reason: 'worktree_dirty', path: target, dirty };
    }
    const currentBranch = entry.branch || getBranch(target) || branchName;
    if (branch && currentBranch !== branch) {
      return { ok: false, reason: 'branch_mismatch', path: target, branch: currentBranch, expected: branch };
    }
    return {
      ok: true,
      created: false,
      path: resolvedDir(target),
      branch: currentBranch,
      baseSha,
      repoRoot,
      name: slug,
    };
  }

  const add = branchExists(repoRoot, branchName)
    ? git(repoRoot, ['worktree', 'add', target, branchName])
    : git(repoRoot, ['worktree', 'add', '-b', branchName, target, String(baseRef || 'HEAD')]);
  if (!add.ok) {
    return {
      ok: false,
      reason: 'git_worktree_add_failed',
      path: target,
      branch: branchName,
      error: clean(add.stderr, 300),
    };
  }
  return {
    ok: true,
    created: true,
    path: resolvedDir(target),
    branch: branchName,
    baseSha,
    repoRoot,
    name: slug,
  };
}

// Safe cleanup: refuses dirty worktrees by default (uncommitted or untracked
// files are never discarded). Branch deletion is opt-in and uses `-d` only.
export function cleanupWorktree({
  repoRoot,
  worktreePath,
  branch = null,
  deleteBranch = false,
  force = false,
} = {}) {
  const root = findRepoRoot(repoRoot || worktreePath);
  if (!root) return { ok: false, removed: false, reason: 'not_git_repo' };
  if (!worktreePath) return { ok: false, removed: false, reason: 'missing_worktree_path' };
  const target = resolvedDir(worktreePath);
  if (!existsSync(target)) return { ok: false, removed: false, reason: 'worktree_not_found', path: target };
  const registered = listWorktrees(root).find((w) => resolvedDir(w.path) === target);
  if (!registered) {
    return { ok: false, removed: false, reason: 'not_registered_worktree', path: target };
  }
  const branchName = branch || registered.branch || null;
  if (!force) {
    const dirty = uncommittedLines(target);
    if (dirty.length > 0) {
      return { ok: false, removed: false, reason: 'dirty_worktree', path: target, branch: branchName, dirty };
    }
  }
  const removeArgs = ['worktree', 'remove'];
  if (force) removeArgs.push('--force');
  removeArgs.push(target);
  const removed = git(root, removeArgs);
  if (!removed.ok) {
    return {
      ok: false,
      removed: false,
      reason: 'git_worktree_remove_failed',
      path: target,
      branch: branchName,
      error: clean(removed.stderr, 300),
    };
  }
  const out = { ok: true, removed: true, path: target, branch: branchName, branch_deleted: false };
  if (deleteBranch && branchName) {
    const del = git(root, ['branch', '-d', branchName]);
    out.branch_deleted = del.ok;
    if (!del.ok) out.branch_kept_reason = clean(del.stderr, 200) || 'branch_not_merged';
  }
  return out;
}

function parseNumstat(text) {
  const out = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 3) continue;
    const additions = /^\d+$/.test(parts[0]) ? Number(parts[0]) : 0;
    const deletions = /^\d+$/.test(parts[1]) ? Number(parts[1]) : 0;
    const path = parts[parts.length - 1];
    out.set(path, { additions, deletions });
  }
  return out;
}

function statusWord(code) {
  const c = String(code || '').slice(0, 1);
  if (c === 'A') return 'added';
  if (c === 'D') return 'deleted';
  if (c === 'R') return 'renamed';
  if (c === 'C') return 'copied';
  return 'modified';
}

function parseNameStatus(text) {
  const out = new Map();
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const parts = line.split('\t');
    if (parts.length < 2) continue;
    out.set(parts[parts.length - 1], statusWord(parts[0]));
  }
  return out;
}

// Git truth for a card: branch/head, commits since base, uncommitted lines
// and changed files (committed + working tree + untracked). Read-only.
export function collectGitTruth(cwd, baseSha = null, { maxFiles = 50, maxCommits = 20 } = {}) {
  const repoRoot = findRepoRoot(cwd);
  if (!repoRoot) {
    return {
      available: false,
      branch: null,
      head: null,
      base: baseSha || null,
      commits: [],
      uncommitted: [],
      uncommitted_count: 0,
      changed_files: [],
      additions: 0,
      deletions: 0,
    };
  }
  const branch = getBranch(cwd);
  const head = getHead(cwd);
  const commits = [];
  if (baseSha && head && baseSha !== head) {
    const log = git(cwd, ['log', '--format=%h%x09%s', `${baseSha}..${head}`]);
    if (log.ok) {
      for (const line of log.stdout.split(/\r?\n/)) {
        if (!line.trim()) continue;
        const tab = line.indexOf('\t');
        const sha = tab === -1 ? line.trim() : line.slice(0, tab);
        const subject = tab === -1 ? '' : line.slice(tab + 1);
        commits.push({ sha: sha.slice(0, 12), subject: clean(subject, 160) });
        if (commits.length >= maxCommits) break;
      }
    }
  }
  const status = uncommittedLines(cwd);
  const compareRef = baseSha || 'HEAD';
  const numstat = parseNumstat(git(cwd, ['diff', '--numstat', compareRef]).stdout);
  const statusMap = parseNameStatus(git(cwd, ['diff', '--name-status', compareRef]).stdout);
  for (const line of status) {
    const match = /^\?\?\s+(.+)$/.exec(line);
    if (match && !statusMap.has(match[1])) statusMap.set(match[1], 'untracked');
  }
  const changedFiles = [];
  let additions = 0;
  let deletions = 0;
  for (const rel of [...statusMap.keys()].sort()) {
    const stat = numstat.get(rel) || { additions: 0, deletions: 0 };
    additions += stat.additions;
    deletions += stat.deletions;
    if (changedFiles.length < maxFiles) {
      changedFiles.push({
        path: clean(rel, 300),
        status: statusMap.get(rel),
        additions: stat.additions,
        deletions: stat.deletions,
      });
    }
  }
  return {
    available: true,
    repo_root: repoRoot,
    branch,
    head: head ? head.slice(0, 12) : null,
    base: baseSha ? String(baseSha).slice(0, 12) : null,
    commits,
    uncommitted: status.slice(0, maxFiles).map((line) => clean(line, 300)),
    uncommitted_count: status.length,
    changed_files: changedFiles,
    additions,
    deletions,
  };
}

function parseConflictFiles(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  const files = new Set();
  // New merge-tree output: tree oid on line 0, then conflicted filenames,
  // blank line, informational lines. Collect both filename block and
  // "CONFLICT ... in <path>" fallbacks.
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) break;
    if (line.startsWith('Auto-merging ') || line.startsWith('CONFLICT ')) continue;
    files.add(line);
  }
  for (const line of lines) {
    const m = /\bCONFLICT\b.*\bin (.+)$/.exec(line.trim());
    if (m) files.add(m[1].trim());
  }
  return [...files].filter(Boolean).sort();
}

function mergeTreeCompatible(repoRoot) {
  const help = git(repoRoot, ['merge-tree', '-h']);
  return /--write-tree/.test(`${help.stdout}\n${help.stderr}`);
}

export function conflictBetween(repoRoot, refA, refB) {
  const r = git(repoRoot, ['merge-tree', '--write-tree', '--name-only', refA, refB]);
  if (r.ok) return { pair: [refA, refB], ok: true, conflicts: [] };
  if (r.status === 1) {
    const conflicts = parseConflictFiles(r.stdout);
    return {
      pair: [refA, refB],
      ok: conflicts.length === 0,
      conflicts: conflicts.length > 0 ? conflicts : ['<unknown conflict>'],
    };
  }
  return {
    pair: [refA, refB],
    ok: false,
    conflicts: [],
    error: clean(r.stderr || r.stdout, 240) || `git_merge_tree_failed:${r.status}`,
  };
}

// Read-only conflict check for manual merge by Meir. Checks base..branch for
// each branch (auto-discovers `agent-deck/*` branches when none are given) and
// branch pairs when more than one branch is supplied.
export function checkMergeConflicts({ repoRoot, baseRef = 'HEAD', branches = [] } = {}) {
  const root = findRepoRoot(repoRoot);
  if (!root) return { ok: false, reason: 'not_git_repo', clean: false, checks: [] };
  if (!mergeTreeCompatible(root)) {
    return { ok: false, reason: 'git_merge_tree_unsupported', clean: false, checks: [] };
  }
  let list = Array.isArray(branches)
    ? branches.filter((b) => typeof b === 'string' && b.trim()).map((b) => b.trim())
    : [];
  if (list.length === 0) {
    const r = git(root, ['for-each-ref', '--format=%(refname:short)', 'refs/heads/agent-deck/']);
    list = r.ok ? r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean) : [];
  }
  list = [...new Set(list)];
  const checks = [];
  for (const branch of list) {
    const ver = git(root, ['rev-parse', '--verify', `refs/heads/${branch}`]);
    if (!ver.ok) {
      checks.push({ pair: [baseRef, branch], ok: false, conflicts: [], error: 'branch_not_found' });
      continue;
    }
    checks.push(conflictBetween(root, baseRef, branch));
  }
  for (let i = 0; i < list.length; i += 1) {
    for (let j = i + 1; j < list.length; j += 1) {
      checks.push(conflictBetween(root, list[i], list[j]));
    }
  }
  const clean = checks.every((c) => c.ok && !c.error);
  return { ok: true, repoRoot: root, baseRef, branches: list, clean, checks };
}

function parseCli(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if (key === 'delete-branch' || key === 'force') args[key] = true;
      else args[key] = argv[++i];
    } else args._.push(a);
  }
  return args;
}

function runCli(argv) {
  const args = parseCli(argv);
  const cmd = args._[0] || 'check-conflicts';
  let result;
  if (cmd === 'list') {
    const root = findRepoRoot(args.repo);
    result = root
      ? { ok: true, repoRoot: root, worktrees: listWorktrees(root) }
      : { ok: false, reason: 'not_git_repo' };
  } else if (cmd === 'clean') {
    result = cleanupWorktree({
      repoRoot: args.repo,
      worktreePath: args.worktree || args.path,
      branch: args.branch || null,
      deleteBranch: Boolean(args['delete-branch']),
      force: Boolean(args.force),
    });
  } else if (cmd === 'check-conflicts') {
    const branches = args.branches ? String(args.branches).split(',').map((s) => s.trim()).filter(Boolean) : [];
    result = checkMergeConflicts({ repoRoot: args.repo, baseRef: args.base || 'HEAD', branches });
  } else if (cmd === 'prepare') {
    result = prepareWorktree({
      repoDir: args.repo,
      worktreesDir: args.dir,
      cardId: args.card || args.name,
      baseRef: args.base || 'HEAD',
      branch: args.branch || null,
    });
  } else {
    result = { ok: false, reason: 'unknown_command', commands: ['list', 'prepare', 'clean', 'check-conflicts'] };
  }
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  const failed = !result?.ok || result?.clean === false;
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runCli(process.argv.slice(2));
}

// Re-export small fs helpers used by callers/tests without importing node:fs.
export { basename, statSync, rmSync };
