import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot, sanitizeCardSummary, COLLECTOR_VERSION } from '../src/collector.js';

const NOW = new Date('2026-12-31T15:00:00.000Z');
async function writeJson(path, value) {
  await writeFile(path, JSON.stringify(value, null, 2));
}

function summaryFixture({ status = 'verified', receipts = [], failed = 0, passed = 12, total = 12, state = 'done' } = {}) {
  return {
    version: 1,
    card_id: 'c-verified',
    state,
    git: {
      available: true,
      branch: 'agent-deck/c-verified',
      head: 'abc1234',
      base: '0000000',
      commits: [{ sha: 'abc1234', subject: 'feat: verified change' }],
      uncommitted: [],
      uncommitted_count: 0,
      changed_files: [{ path: 'src/a.ts', status: 'modified', additions: 5, deletions: 1 }],
      additions: 5,
      deletions: 1,
    },
    verification: {
      status,
      ok: status === 'verified',
      verified: status === 'verified',
      receipts_count: receipts.length,
      passed_receipts: receipts.filter((r) => r.ok).length,
      failed_receipts: receipts.filter((r) => !r.ok).length,
      passed,
      failed,
      total,
      evidence: receipts.length > 0
        ? `${status === 'verified' ? '' : 'failed: '}${receipts[receipts.length - 1].kind}: ${receipts[receipts.length - 1].command} (${passed}/${total} passed)`
        : null,
      receipts,
    },
    overlaps: [{ path: 'src/shared.ts', with_card: 'c-other', with_lane: 'side', with_workdir: '/wt/other', with_branch: 'agent-deck/other' }],
    watchdog: { warnings: [{ code: 'stall', message: 'no events for 120s', observed_ms: 120000, threshold_ms: 90000 }] },
    worktree: { path: '/wt/c-verified', branch: 'agent-deck/c-verified', base_sha: '0000000', created: true, cleanup: null },
    verified_done: status === 'verified' && state === 'done',
    compact: 'card c-verified · done · git 1 commit/0 uncommitted · verification verified (12/12 passed) · overlaps 1 · watchdog 1',
  };
}

test('collector trusts structured verification receipts over agent prose and maps compact summary', async () => {
  assert.equal(COLLECTOR_VERSION, '1.7.0');
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-summary-collector-'));
  try {
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeJson(join(dir, 'queue.json'), {
      queue_id: 'q-summary',
      cards: [
        { id: 'c-verified', title: 'Verified with receipts', lane: 'main', directory: '/work/proj-a' },
        { id: 'c-failed', title: 'Failed receipt', lane: 'main', directory: '/work/proj-a' },
        { id: 'c-prose', title: 'Prose only with summary', lane: 'main', directory: '/work/proj-a' },
        { id: 'c-legacy', title: 'Legacy report', lane: 'main', directory: '/work/proj-a' },
      ],
    });
    await writeJson(join(dir, 'queue-side.json'), {
      queue_id: 'q-side',
      cards: [{ id: 'c-running', title: 'Running with warnings', lane: 'side', directory: '/work/proj-b' }],
    });
    await writeJson(join(dir, 'queue-outbox-side.json'), {
      lane: 'side', queue_id: 'q-side', state: 'running', results: [],
    });
    await writeJson(join(dir, 'queue-outbox-main.json'), {
      lane: 'main', queue_id: 'q-summary', state: 'done',
      results: [
        { id: 'c-verified', state: 'done' },
        { id: 'c-failed', state: 'done' },
        { id: 'c-prose', state: 'done' },
        { id: 'c-legacy', state: 'done' },
      ],
    });
    await writeJson(join(dir, 'outbox-side.json'), {
      id: 'c-running', lane: 'side', state: 'running',
      updated_at: '2026-12-31T15:00:00.000Z',
      overlap_warnings: [{ path: 'src/shared.ts', with_card: 'c-verified', with_lane: 'main' }],
      watchdog_warnings: [{ code: 'high_turns', message: 'turn count 40 (warn threshold 40)', observed: 40, threshold: 40 }],
    });
    const okReceipt = {
      kind: 'test', command: 'node --test tests/*.test.js', ok: true, exit_code: 0,
      passed: 12, failed: 0, total: 12, output_tail: '', at: '2026-12-31T14:59:00.000Z',
    };
    await writeJson(join(dir, 'reports/main-c-verified.json'), {
      id: 'c-verified', title: 'Verified with receipts', state: 'done', outcome: 'succeeded', lane: 'main',
      directory: '/work/proj-a', started_at: '2026-12-31T14:50:00.000Z', finished_at: '2026-12-31T14:59:00.000Z',
      // Agent prose omitted: verified only from the receipt.
      last_texts: [],
      summary: summaryFixture({ receipts: [okReceipt] }),
      verification_receipts: [okReceipt],
    });
    const failReceipt = {
      kind: 'test', command: 'npm test', ok: false, exit_code: 1,
      passed: 2, failed: 1, total: 3, output_tail: 'boom', at: '2026-12-31T14:59:00.000Z',
    };
    await writeJson(join(dir, 'reports/main-c-failed.json'), {
      id: 'c-failed', title: 'Failed receipt', state: 'done', outcome: 'succeeded', lane: 'main',
      directory: '/work/proj-a', started_at: '2026-12-31T14:50:00.000Z', finished_at: '2026-12-31T14:59:00.000Z',
      last_texts: ['all tests passed 3/3'],
      summary: summaryFixture({ status: 'failed', receipts: [failReceipt], passed: 2, failed: 1, total: 3 }),
    });
    // Structured summary says unverified (no receipts) even though prose claims pass.
    await writeJson(join(dir, 'reports/main-c-prose.json'), {
      id: 'c-prose', title: 'Prose only with summary', state: 'done', outcome: 'succeeded', lane: 'main',
      directory: '/work/proj-a', started_at: '2026-12-31T14:50:00.000Z', finished_at: '2026-12-31T14:59:00.000Z',
      last_texts: ['All green: 12/12 passed'],
      summary: summaryFixture({
        status: 'unverified', receipts: [], passed: null, failed: null, total: null,
      }),
    });
    // Legacy report with no structured summary keeps conservative text extraction.
    await writeJson(join(dir, 'reports/main-c-legacy.json'), {
      id: 'c-legacy', title: 'Legacy report', state: 'done', outcome: 'succeeded', lane: 'main',
      directory: '/work/proj-a', started_at: '2026-12-31T14:50:00.000Z', finished_at: '2026-12-31T14:59:00.000Z',
      last_texts: ['tests: 4/4 passed'],
    });

    const snapshot = await collectSnapshot({ queueDir: dir, now: NOW });
    const byId = new Map(snapshot.queue.cards.map((c) => [c.id, c]));
    const verified = byId.get('c-verified');
    assert.equal(verified.verification.status, 'verified');
    assert.equal(verified.verification.claimed, 'done');
    assert.equal(verified.verification.testsPassed, 12);
    assert.equal(verified.verification.testsTotal, 12);
    assert.match(verified.verification.evidence, /12\/12 passed/);
    assert.equal(verified.verificationReceipts.length, 1);
    assert.equal(verified.verificationReceipts[0].command, 'node --test tests/*.test.js');
    assert.equal(verified.summary.git.commits[0].subject, 'feat: verified change');
    assert.equal(verified.summary.git.uncommittedCount, 0);
    assert.equal(verified.summary.verifiedDone, true);
    assert.equal(verified.overlapWarnings[0].withCard, 'c-other');
    assert.equal(verified.watchdogWarnings[0].code, 'stall');
    assert.match(verified.summaryCompact, /verification verified/);

    const failed = byId.get('c-failed');
    assert.equal(failed.verification.status, 'unverified');
    assert.equal(failed.verification.claimed, 'done');
    assert.match(failed.verification.evidence, /failed:/);
    assert.equal(failed.summary.verification.status, 'failed');
    assert.equal(failed.summary.verifiedDone, false);

    const prose = byId.get('c-prose');
    assert.equal(prose.verification.status, 'unverified');
    assert.equal(prose.verification.evidence, null, 'agent prose must not verify when structured summary is unverified');

    const legacy = byId.get('c-legacy');
    assert.equal(legacy.verification.status, 'verified');
    assert.equal(legacy.verification.testsPassed, 4);
    assert.equal(legacy.summary, undefined);

    const running = byId.get('c-running');
    assert.equal(running.status, 'running');
    assert.equal(running.watchdogWarnings[0].code, 'high_turns');
    assert.equal(running.overlapWarnings[0].path, 'src/shared.ts');
    assert.equal(running.overlapWarnings[0].withCard, 'c-verified');

    // Summary sanitizer is null-safe and redacts secrets.
    assert.equal(sanitizeCardSummary(null), null);
    const sanitized = sanitizeCardSummary({
      compact: 'token=supersecretvalue12345 compact',
      verification: { status: 'verified', receipts: [{ command: 'npm test token=abc123456789', ok: true }] },
    });
    assert.equal(JSON.stringify(sanitized).includes('supersecretvalue12345'), false);
    assert.equal(JSON.stringify(sanitized).includes('abc123456789'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
