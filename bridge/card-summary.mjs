// Compact per-card summary: git truth (commits/uncommitted), verification
// receipts, file-overlap warnings and warn-only watchdog warnings.
// Original implementation inspired by the compact worker digest pattern in
// sdairs/agy-opencode-workers (MIT).

import { summarizeVerificationReceipts } from './verification-receipts.mjs';

const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{12,}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{16,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}\b/g,
  /\bBearer\s+[A-Za-z0-9._-]{12,}/gi,
  /\b(?:api[_-]?key|password|passwd|secret|token|authorization)\s*[:=]\s*["']?[^\s"',;]+/gi,
];

function redact(value) {
  let out = String(value ?? '');
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

function short(value, max = 200) {
  const clean = redact(value).replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  return clean.slice(0, Math.max(0, max - 3)) + '...';
}

function sanitizeReceipt(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const command = typeof raw.command === 'string' ? short(raw.command, 160) : '';
  if (!command) return null;
  const kind = ['test', 'lint', 'typecheck', 'build', 'check'].includes(raw.kind) ? raw.kind : 'check';
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null);
  return {
    kind,
    command,
    ok: raw.ok === true,
    exit_code: typeof raw.exit_code === 'number' && Number.isFinite(raw.exit_code) ? raw.exit_code : null,
    passed: num(raw.passed),
    failed: num(raw.failed),
    total: num(raw.total),
    output_tail: typeof raw.output_tail === 'string' ? short(raw.output_tail, 600) : '',
    at: typeof raw.at === 'string' ? short(raw.at, 40) : null,
  };
}

function sanitizeOverlap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const path = typeof raw.path === 'string' ? short(raw.path, 300) : '';
  const withCard = typeof raw.with_card === 'string' ? short(raw.with_card, 80) : '';
  if (!path || !withCard) return null;
  return {
    path,
    with_card: withCard,
    with_lane: typeof raw.with_lane === 'string' && raw.with_lane ? short(raw.with_lane, 40) : null,
    with_workdir: typeof raw.with_workdir === 'string' && raw.with_workdir ? short(raw.with_workdir, 300) : null,
    with_branch: typeof raw.with_branch === 'string' && raw.with_branch ? short(raw.with_branch, 120) : null,
  };
}

function sanitizeWarning(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const code = typeof raw.code === 'string' ? short(raw.code, 40) : '';
  if (!code) return null;
  const out = {
    code,
    message: typeof raw.message === 'string' ? short(raw.message, 240) : '',
    at: typeof raw.at === 'string' ? short(raw.at, 40) : null,
  };
  for (const key of ['observed', 'threshold', 'observed_ms', 'threshold_ms']) {
    if (typeof raw[key] === 'number' && Number.isFinite(raw[key])) out[key] = raw[key];
  }
  if (typeof raw.signature === 'string' && raw.signature) out.signature = short(raw.signature, 200);
  return out;
}

function sanitizeGit(raw, maxFiles = 50) {
  const git = raw && typeof raw === 'object' ? raw : {};
  const available = git.available === true;
  const commits = Array.isArray(git.commits)
    ? git.commits.slice(0, 20).map((c) => ({
        sha: short(c?.sha ?? '', 16),
        subject: short(c?.subject ?? '', 160),
      })).filter((c) => c.sha)
    : [];
  const uncommitted = Array.isArray(git.uncommitted)
    ? git.uncommitted.slice(0, maxFiles).map((line) => short(line, 300)).filter(Boolean)
    : [];
  const changed = Array.isArray(git.changed_files)
    ? git.changed_files.slice(0, maxFiles).map((f) => ({
        path: short(typeof f === 'string' ? f : f?.path, 300),
        status: short(f?.status ?? 'modified', 20),
        additions: Number.isFinite(Number(f?.additions)) ? Number(f.additions) : 0,
        deletions: Number.isFinite(Number(f?.deletions)) ? Number(f.deletions) : 0,
      })).filter((f) => f.path)
    : [];
  return {
    available,
    repo_root: typeof git.repo_root === 'string' ? short(git.repo_root, 400) : null,
    branch: typeof git.branch === 'string' ? short(git.branch, 120) : null,
    head: typeof git.head === 'string' ? short(git.head, 16) : null,
    base: typeof git.base === 'string' ? short(git.base, 16) : null,
    commits,
    uncommitted,
    uncommitted_count: Number.isFinite(Number(git.uncommitted_count))
      ? Math.max(0, Math.floor(Number(git.uncommitted_count)))
      : uncommitted.length,
    changed_files: changed,
    additions: Number.isFinite(Number(git.additions)) ? Math.max(0, Number(git.additions)) : 0,
    deletions: Number.isFinite(Number(git.deletions)) ? Math.max(0, Number(git.deletions)) : 0,
  };
}

function sanitizeVerification(raw) {
  const list = Array.isArray(raw?.receipts)
    ? raw.receipts.map(sanitizeReceipt).filter(Boolean)
    : [];
  if (list.length > 0) {
    const summary = summarizeVerificationReceipts(list);
    return { ...summary, receipts: list };
  }
  if (raw && typeof raw === 'object' && typeof raw.status === 'string') {
    return {
      status: ['verified', 'failed', 'unverified'].includes(raw.status) ? raw.status : 'unverified',
      ok: raw.ok === true,
      verified: raw.verified === true,
      receipts_count: Number.isFinite(Number(raw.receipts_count)) ? Number(raw.receipts_count) : 0,
      passed_receipts: Number.isFinite(Number(raw.passed_receipts)) ? Number(raw.passed_receipts) : 0,
      failed_receipts: Number.isFinite(Number(raw.failed_receipts)) ? Number(raw.failed_receipts) : 0,
      passed: Number.isFinite(Number(raw.passed)) ? Number(raw.passed) : null,
      failed: Number.isFinite(Number(raw.failed)) ? Number(raw.failed) : null,
      total: Number.isFinite(Number(raw.total)) ? Number(raw.total) : null,
      evidence: typeof raw.evidence === 'string' ? short(raw.evidence, 240) : null,
      receipts: [],
    };
  }
  return summarizeVerificationReceipts([]);
}

export function buildCardSummary({
  cardId,
  state = null,
  git = null,
  verificationReceipts = [],
  overlapWarnings = [],
  watchdogWarnings = [],
  worktree = null,
  filters = {},
} = {}) {
  const maxFiles = Math.max(1, Math.min(200, Number(filters.maxChangedFiles) || 50));
  const receipts = (Array.isArray(verificationReceipts) ? verificationReceipts : [])
    .map(sanitizeReceipt).filter(Boolean);
  const verification = { ...summarizeVerificationReceipts(receipts), receipts };
  const gitTruth = sanitizeGit(git, maxFiles);
  const overlaps = (Array.isArray(overlapWarnings) ? overlapWarnings : [])
    .map(sanitizeOverlap).filter(Boolean);
  const warnings = (Array.isArray(watchdogWarnings) ? watchdogWarnings : [])
    .map(sanitizeWarning).filter(Boolean);
  const countText = verification.passed !== null && verification.total !== null
    ? ` (${verification.passed}/${verification.total} passed)`
    : '';
  const parts = [
    `card ${short(cardId, 80)}`,
    `${short(state || 'unknown', 40)}`,
    `git ${gitTruth.commits.length} commit${gitTruth.commits.length === 1 ? '' : 's'}/${gitTruth.uncommitted_count} uncommitted`,
    `verification ${verification.status}${countText}`,
    `overlaps ${overlaps.length}`,
    `watchdog ${warnings.length}`,
  ];
  const compact = short(parts.join(' · '), 500);
  const verifiedDone = state === 'done' && verification.verified === true;
  return {
    version: 1,
    card_id: short(cardId, 80),
    state: short(state || 'unknown', 40),
    git: gitTruth,
    verification,
    overlaps,
    watchdog: { warnings },
    worktree: worktree && typeof worktree === 'object'
      ? {
          path: worktree.path ? short(worktree.path, 400) : null,
          branch: worktree.branch ? short(worktree.branch, 120) : null,
          base_sha: worktree.base_sha ? short(worktree.base_sha, 24) : null,
          created: worktree.created === true,
          cleanup: worktree.cleanup ?? null,
        }
      : null,
    verified_done: verifiedDone,
    compact,
  };
}

export function sanitizeCardSummary(raw, filters = {}) {
  if (!raw || typeof raw !== 'object') return raw;
  const maxFiles = Math.max(1, Math.min(200, Number(filters.maxChangedFiles) || 50));
  const git = sanitizeGit(raw.git, maxFiles);
  const receipts = Array.isArray(raw.verification?.receipts)
    ? raw.verification.receipts.map(sanitizeReceipt).filter(Boolean)
    : [];
  const verification = receipts.length > 0
    ? { ...summarizeVerificationReceipts(receipts), receipts }
    : sanitizeVerification(raw.verification);
  const overlaps = (Array.isArray(raw.overlaps) ? raw.overlaps : [])
    .map(sanitizeOverlap).filter(Boolean);
  const warnings = (Array.isArray(raw.watchdog?.warnings) ? raw.watchdog.warnings : [])
    .map(sanitizeWarning).filter(Boolean);
  const state = short(raw.state || 'unknown', 40);
  const out = {
    version: 1,
    card_id: short(raw.card_id ?? '', 80),
    state,
    git,
    verification,
    overlaps,
    watchdog: { warnings },
    worktree: raw.worktree && typeof raw.worktree === 'object'
      ? {
          path: raw.worktree.path ? short(raw.worktree.path, 400) : null,
          branch: raw.worktree.branch ? short(raw.worktree.branch, 120) : null,
          base_sha: raw.worktree.base_sha ? short(raw.worktree.base_sha, 24) : null,
          created: raw.worktree.created === true,
          cleanup: raw.worktree.cleanup ?? null,
        }
      : null,
    verified_done: state === 'done' && verification.verified === true,
    compact: typeof raw.compact === 'string' ? short(raw.compact, 500) : '',
  };
  if (!out.compact) {
    const countText = verification.passed !== null && verification.total !== null
      ? ` (${verification.passed}/${verification.total} passed)`
      : '';
    out.compact = short(
      `card ${out.card_id} · ${out.state} · git ${git.commits.length} commits/${git.uncommitted_count} uncommitted · verification ${verification.status}${countText} · overlaps ${overlaps.length} · watchdog ${warnings.length}`,
      500
    );
  }
  return out;
}

export function sanitizeOverlapWarnings(raw) {
  return (Array.isArray(raw) ? raw : []).map(sanitizeOverlap).filter(Boolean);
}

export function sanitizeWatchdogWarnings(raw) {
  return (Array.isArray(raw) ? raw : []).map(sanitizeWarning).filter(Boolean);
}

export function sanitizeReceipts(raw) {
  return (Array.isArray(raw) ? raw : []).map(sanitizeReceipt).filter(Boolean);
}
