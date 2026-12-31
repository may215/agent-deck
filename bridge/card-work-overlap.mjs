// Active-work registry and file-overlap warnings across parallel cards/lanes.
// Original implementation inspired by the file-overlap warning pattern in
// sdairs/agy-opencode-workers (MIT).
//
// The registry is a fixed safe artifact (`active-work.json`) in the bridge
// directory. It only stores card/lane/pid, repo/worktree paths, branch/base,
// file paths and timestamps — never prompts or secrets. Warnings are advisory
// and never overwrite or block another card.
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const ACTIVE_WORK_FILE = 'active-work.json';
export const ACTIVE_WORK_MAX_BYTES = 2 * 1024 * 1024;
const LOCK_STALE_MS = 5000;

function lockWait(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) { /* short bounded spin fallback */ }
  }
}

function pidAlive(pid) {
  if (!pid || typeof pid !== 'number') return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function readJsonSafe(path) {
  try {
    const st = lstatSync(path);
    if (!st.isFile() || st.isSymbolicLink() || st.size > ACTIVE_WORK_MAX_BYTES) return null;
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function atomicWrite(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  renameSync(tmp, path);
}

function withWorkLock(bridgeDir, fn) {
  const lockDir = join(bridgeDir, 'locks');
  mkdirSync(lockDir, { recursive: true });
  const lockPath = join(lockDir, 'active-work.lock');
  let fd = null;
  for (let attempt = 0; attempt < 6 && fd === null; attempt += 1) {
    try {
      fd = openSync(lockPath, 'wx');
      writeFileSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }));
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      try {
        const st = statSync(lockPath);
        const stale = Date.now() - st.mtimeMs > LOCK_STALE_MS;
        if (stale) { unlinkSync(lockPath); continue; }
      } catch {}
      lockWait(15);
    }
  }
  if (fd === null) {
    // Fail open: do not block card execution because the advisory lock is busy.
    return fn();
  }
  try { closeSync(fd); } catch {}
  try {
    return fn();
  } finally {
    try { unlinkSync(lockPath); } catch {}
  }
}

function safeText(value, max = 300) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

export function activeWorkKey(cardId, lane) {
  return `${safeText(lane || 'lane', 40)}:${safeText(cardId || 'card', 80)}`;
}

export function normalizeRepoPath(path) {
  return String(path ?? '').replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '').trim();
}

function normalizeFiles(files) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(files) ? files : []) {
    const p = normalizeRepoPath(typeof raw === 'string' ? raw : raw?.path);
    if (!p || p.length > 300) continue;
    if (seen.has(p)) continue;
    seen.add(p);
    out.push(p);
    if (out.length >= 200) break;
  }
  return out.sort();
}

function sanitizeEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const cardId = safeText(raw.cardId, 80);
  if (!cardId) return null;
  const files = normalizeFiles(raw.files);
  const base = raw.baseSha ? safeText(raw.baseSha, 64) : null;
  return {
    cardId,
    lane: safeText(raw.lane || '', 40) || null,
    pid: Number.isFinite(Number(raw.pid)) ? Number(raw.pid) : null,
    repoRoot: raw.repoRoot ? safeText(raw.repoRoot, 400) : null,
    workdir: raw.workdir ? safeText(raw.workdir, 400) : null,
    branch: raw.branch ? safeText(raw.branch, 120) : null,
    baseSha: base,
    files,
    startedAt: raw.startedAt ? safeText(raw.startedAt, 40) : null,
    updatedAt: raw.updatedAt ? safeText(raw.updatedAt, 40) : null,
  };
}

export function readActiveWork(bridgeDir, { includeDead = false } = {}) {
  const path = join(bridgeDir, ACTIVE_WORK_FILE);
  const raw = readJsonSafe(path);
  const entries = {};
  const source = raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object'
    ? raw.entries
    : {};
  for (const [key, value] of Object.entries(source)) {
    const entry = sanitizeEntry(value);
    if (!entry) continue;
    if (!includeDead && entry.pid && !pidAlive(entry.pid)) continue;
    entries[safeText(key, 140)] = entry;
  }
  return { version: 1, updatedAt: raw?.updatedAt ?? null, entries };
}

function resolveKey(repoRoot, workdir, fallback) {
  for (const candidate of [repoRoot, workdir]) {
    if (!candidate || typeof candidate !== 'string') continue;
    const resolved = resolve(candidate);
    try { return `${resolved}::${fallback}`; } catch { return `${resolved}::${fallback}`; }
  }
  return fallback;
}

let workLockDisabled = false;

function mutateActiveWork(bridgeDir, mutator) {
  const apply = () => {
    const path = join(bridgeDir, ACTIVE_WORK_FILE);
    const current = readActiveWork(bridgeDir, { includeDead: false });
    const entries = { ...current.entries };
    mutator(entries);
    const payload = { version: 1, updatedAt: new Date().toISOString(), entries };
    atomicWrite(path, payload);
    return payload;
  };
  if (workLockDisabled) return apply();
  try {
    return withWorkLock(bridgeDir, apply);
  } catch {
    workLockDisabled = true;
    return apply();
  }
}

export function registerOrUpdateActiveWork(bridgeDir, {
  key,
  cardId,
  lane,
  pid = process.pid,
  repoRoot = null,
  workdir = null,
  branch = null,
  baseSha = null,
  files = [],
  startedAt = null,
  now = new Date().toISOString(),
} = {}) {
  const entryKey = safeText(key || activeWorkKey(cardId, lane), 140);
  const entry = sanitizeEntry({
    cardId,
    lane,
    pid,
    repoRoot,
    workdir,
    branch,
    baseSha,
    files,
    startedAt: startedAt || now,
    updatedAt: now,
  });
  if (!entry) return { ok: false, reason: 'invalid_entry' };
  mutateActiveWork(bridgeDir, (entries) => {
    entries[entryKey] = entry;
  });
  return { ok: true, key: entryKey, entry };
}

export function removeActiveWork(bridgeDir, key) {
  const entryKey = safeText(key, 140);
  if (!entryKey) return { ok: false };
  mutateActiveWork(bridgeDir, (entries) => {
    delete entries[entryKey];
  });
  return { ok: true, key: entryKey };
}

function sameRepo(a, b) {
  if (!a || !b) return false;
  const ra = resolve(a);
  const rb = resolve(b);
  return ra === rb;
}

// Computes advisory overlaps between the current card's files and every other
// live entry on the same repository (same repoRoot regardless of worktree).
export function computeOverlaps(entries, { key = null, repoRoot = null, workdir = null, files = [] } = {}) {
  const currentFiles = new Set(normalizeFiles(files));
  if (currentFiles.size === 0) return [];
  const warnings = [];
  const seen = new Set();
  for (const [entryKey, entry] of Object.entries(entries && typeof entries === 'object' ? entries : {})) {
    if (entryKey === key) continue;
    if (!entry) continue;
    if (!sameRepo(entry.repoRoot, repoRoot || workdir)) continue;
    for (const file of normalizeFiles(entry.files)) {
      if (!currentFiles.has(file)) continue;
      const dedupe = `${entry.cardId}|${entry.lane || ''}|${file}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      warnings.push({
        path: file,
        with_card: entry.cardId,
        with_lane: entry.lane || null,
        with_workdir: entry.workdir || null,
        with_branch: entry.branch || null,
      });
    }
  }
  warnings.sort((a, b) => a.path.localeCompare(b.path) || a.with_card.localeCompare(b.with_card));
  return warnings;
}

export function computeActiveOverlaps(bridgeDir, {
  key = null,
  repoRoot = null,
  workdir = null,
  files = [],
} = {}) {
  const { entries } = readActiveWork(bridgeDir);
  return computeOverlaps(entries, { key, repoRoot, workdir, files });
}

export function overlapWarningKeys(warnings) {
  return (Array.isArray(warnings) ? warnings : [])
    .map((w) => `${w.with_card}|${w.with_lane || ''}|${w.path}`)
    .sort();
}

export { sanitizeEntry as sanitizeActiveWorkEntry };
