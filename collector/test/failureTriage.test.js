// Regression tests for collector failure triage metadata (Card 12):
// additive triage fields on snapshot.failures[] sourced from the bridge's
// failure-audit.jsonl, needs-me.json and report/outbox `triage` blocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot } from '../src/collector.js';

const now = new Date('2026-12-30T12:00:00.000Z');

async function withDir(prefix, fn) {
  const dir = await mkdtemp(join(tmpdir(), `agent-deck-triage-${prefix}-`));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeQueue(dir, cards = []) {
  await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards }));
}

async function writeReport(dir, name, obj) {
  await mkdir(join(dir, 'reports'), { recursive: true });
  await writeFile(join(dir, 'reports', name), JSON.stringify(obj));
}

async function writeAudit(dir, entries) {
  const lines = entries.map((e) => (typeof e === 'string' ? e : JSON.stringify(e)));
  await writeFile(join(dir, 'failure-audit.jsonl'), lines.join('\n') + '\n');
}

async function writeNeedsMe(dir, obj) {
  await writeFile(join(dir, 'needs-me.json'), JSON.stringify(obj));
}

const LEGACY_KEYS = [
  'attempt', 'auditEvents', 'cardId', 'children', 'classification', 'evidence', 'id',
  'kind', 'lane', 'maxAttempts', 'nextAttemptAt', 'occurredAt', 'project',
  'reason', 'reportFile', 'resolution', 'source', 'sourceCardId', 'title',
];

test('triage retrying: report+outbox triage block and retried audit enrich the failure entry', async () => {
  await withDir('retrying', async (dir) => {
    await writeQueue(dir);
    const ref = 'main:card-r:retried:2026-12-30T10:00:00.000Z';
    const triage = {
      classification: 'transient',
      status: 'retrying',
      attempt: 2,
      max_attempts: 2,
      next_attempt_at: '2026-12-30T10:05:00.000Z',
      source_card_id: 'card-r',
      audit_ref: ref,
    };
    await writeReport(dir, 'main-card-r.json', {
      id: 'card-r', title: 'Transient card', lane: 'main', state: 'timeout',
      updated_at: '2026-12-30T10:00:00.000Z', triage, triage_state: 'retrying',
    });
    await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
      id: 'card-r', title: 'Transient card', lane: 'main', state: 'retrying',
      updated_at: '2026-12-30T10:00:00.000Z', triage,
    }));
    await writeAudit(dir, [{
      at: '2026-12-30T10:00:00.000Z', event: 'retried', lane: 'main',
      card_id: 'card-r', source_card_id: 'card-r', classification: 'transient',
      attempt: 2, status: 'retrying', reason: 'timeout', ref,
      evidence: {
        classification: 'transient', attempts: 2, max_attempts: 2,
        errors: ['timeout'], last_error: 'timeout', last_state: 'timeout',
        source_card_id: 'card-r', audit_ref: ref,
        next_attempt_at: '2026-12-30T10:05:00.000Z',
      },
    }]);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 1);
    const f = snap.failures[0];
    assert.equal(f.id, 'card-r');
    assert.equal(f.cardId, 'card-r');
    assert.equal(f.title, 'Transient card');
    assert.equal(f.lane, 'main');
    assert.equal(f.kind, 'failed');
    assert.equal(f.reason, 'timeout');
    assert.equal(f.source, 'report');
    assert.equal(f.occurredAt, '2026-12-30T10:00:00.000Z');
    assert.equal(f.reportFile, 'main-card-r.json');
    assert.equal(f.classification, 'transient');
    assert.equal(f.resolution, 'retrying');
    assert.equal(f.attempt, 2);
    assert.equal(f.maxAttempts, 2);
    assert.equal(f.nextAttemptAt, '2026-12-30T10:05:00.000Z');
    assert.equal(f.sourceCardId, 'card-r');
    assert.deepEqual(f.children, []);
    assert.equal(f.evidence.classification, 'transient');
    assert.equal(f.evidence.attempts, 2);
    assert.equal(f.evidence.maxAttempts, 2);
    assert.equal(f.evidence.lastError, 'timeout');
    assert.equal(f.evidence.nextAttemptAt, '2026-12-30T10:05:00.000Z');
    assert.deepEqual(f.auditEvents, {
      count: 1, lastEvent: 'retried', lastAt: '2026-12-30T10:00:00.000Z',
    });
  });
});

test('triage requeued-split: parent split with children and requeued child lineage', async () => {
  await withDir('split', async (dir) => {
    await writeQueue(dir);
    const ref = 'main:card-s:split:2026-12-30T11:00:00.000Z';
    const triage = {
      classification: 'budget', status: 'requeued-split', attempt: 1, max_attempts: 2,
      source_card_id: 'card-s', children: ['card-s-s1', 'card-s-s2'],
      child_budget: 1000, split_depth: 1, audit_ref: ref,
    };
    await writeReport(dir, 'main-card-s.json', {
      id: 'card-s', title: 'Budget card', lane: 'main', state: 'token-budget-exceeded',
      updated_at: '2026-12-30T11:00:00.000Z', triage, triage_state: 'requeued-split',
    });
    await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
      id: 'card-s', title: 'Budget card', lane: 'main', state: 'requeued-split',
      updated_at: '2026-12-30T11:00:00.000Z', triage,
    }));
    await writeAudit(dir, [
      {
        at: '2026-12-30T11:00:00.000Z', event: 'split', lane: 'main',
        card_id: 'card-s', source_card_id: 'card-s', classification: 'budget',
        attempt: 1, status: 'requeued-split', reason: 'budget-split', ref,
      },
      {
        at: '2026-12-30T11:00:00.000Z', event: 'split-child', lane: 'main',
        card_id: 'card-s-s1', source_card_id: 'card-s', classification: 'budget',
        attempt: 1, status: 'requeued', reason: 'split-child budget=1000', ref: 'c1',
      },
      {
        at: '2026-12-30T11:00:00.000Z', event: 'split-child', lane: 'main',
        card_id: 'card-s-s2', source_card_id: 'card-s', classification: 'budget',
        attempt: 1, status: 'requeued', reason: 'split-child budget=1000', ref: 'c2',
      },
    ]);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 3);
    const byId = Object.fromEntries(snap.failures.map((f) => [f.id, f]));
    const source = byId['card-s'];
    assert.equal(source.kind, 'budget');
    assert.equal(source.classification, 'budget');
    assert.equal(source.resolution, 'split');
    assert.equal(source.sourceCardId, 'card-s');
    assert.deepEqual(source.children, ['card-s-s1', 'card-s-s2']);
    assert.equal(source.auditEvents.count, 3);
    assert.equal(source.auditEvents.lastEvent, 'split');
    for (const childId of ['card-s-s1', 'card-s-s2']) {
      const child = byId[childId];
      assert.ok(child, `missing child entry ${childId}`);
      assert.equal(child.kind, 'budget');
      assert.equal(child.classification, 'budget');
      assert.equal(child.resolution, 'requeued');
      assert.equal(child.sourceCardId, 'card-s');
      assert.equal(child.source, 'audit');
      assert.equal(child.reportFile, 'failure-audit.jsonl');
    }
  });
});

test('triage parked decision: needs-me + report/outbox triage + audit dedupe to one decision entry', async () => {
  await withDir('decision', async (dir) => {
    await writeQueue(dir);
    const ref = 'main:card-d:parked:2026-12-30T10:30:00.000Z';
    const evidence = {
      classification: 'decision', attempts: 1, max_attempts: 2,
      errors: ['state=needs-decision'], last_error: 'state=needs-decision',
      last_state: 'needs-decision', source_card_id: 'card-d', audit_ref: ref,
      last_failed_at: '2026-12-30T10:30:00.000Z',
    };
    const triage = {
      classification: 'decision', status: 'parked', attempt: 1, max_attempts: 2,
      source_card_id: 'card-d', reason: 'needs-decision', evidence, audit_ref: ref,
    };
    await writeReport(dir, 'main-card-d.json', {
      id: 'card-d', title: 'Choose A or B', lane: 'main', state: 'needs-decision',
      updated_at: '2026-12-30T10:30:00.000Z', triage, triage_state: 'parked',
    });
    await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
      id: 'card-d', title: 'Choose A or B', lane: 'main', state: 'parked',
      updated_at: '2026-12-30T10:30:00.000Z', triage,
    }));
    await writeAudit(dir, [{
      at: '2026-12-30T10:30:00.000Z', event: 'parked', lane: 'main',
      card_id: 'card-d', source_card_id: 'card-d', classification: 'decision',
      attempt: 1, status: 'parked', reason: 'needs-decision', ref, evidence,
    }]);
    await writeNeedsMe(dir, {
      items: [{
        id: 'card-d', card_id: 'card-d', lane: 'main', title: 'Choose A or B',
        classification: 'decision', status: 'parked', reason: 'needs-decision',
        source_card_id: 'card-d', evidence, parked_at: '2026-12-30T10:30:00.000Z',
        updated_at: '2026-12-30T10:30:00.000Z', audit_ref: ref,
      }],
    });
    const snap = await collectSnapshot({ queueDir: dir, now });
    const entries = snap.failures.filter((f) => f.id === 'card-d');
    assert.equal(entries.length, 1);
    const f = entries[0];
    assert.equal(f.kind, 'decision');
    assert.equal(f.classification, 'decision');
    assert.equal(f.resolution, 'parked');
    assert.equal(f.reason, 'needs-decision');
    assert.equal(f.source, 'report');
    assert.equal(f.attempt, 1);
    assert.equal(f.maxAttempts, 2);
    assert.equal(f.sourceCardId, 'card-d');
    assert.equal(f.evidence.reason, 'needs-decision');
    assert.equal(f.evidence.lastState, 'needs-decision');
    assert.deepEqual(f.auditEvents, {
      count: 1, lastEvent: 'parked', lastAt: '2026-12-30T10:30:00.000Z',
    });
    assert.deepEqual(Object.keys(f).sort(), LEGACY_KEYS);
  });
});

test('triage error parked: evidence is redacted, truncated and max-attempts evidence kept', async () => {
  await withDir('error-parked', async (dir) => {
    await writeQueue(dir);
    const secret = 'sk-abcdefghijklmnopqrstuvwx';
    const longReason = `failed with api_key: ${secret} ` + 'x'.repeat(600);
    await writeReport(dir, 'main-card-e.json', {
      id: 'card-e', title: 'Error card token=supersecrettoken', lane: 'main',
      state: 'failed', updated_at: '2026-12-30T09:30:00.000Z',
      triage: {
        classification: 'error', status: 'parked', attempt: 2, max_attempts: 2,
        source_card_id: 'card-e', reason: 'error',
        evidence: {
          classification: 'error', attempts: 2, max_attempts: 2,
          errors: [longReason], last_error: longReason, last_state: 'failed',
          source_card_id: 'card-e', audit_ref: 'main:card-e:parked',
        },
        audit_ref: 'main:card-e:parked',
      },
      triage_state: 'parked',
    });
    await writeAudit(dir, [{
      at: '2026-12-30T09:30:00.000Z', event: 'parked', lane: 'main',
      card_id: 'card-e', source_card_id: 'card-e', classification: 'error',
      attempt: 2, status: 'parked', reason: longReason,
      ref: 'main:card-e:parked',
      evidence: {
        classification: 'error', attempts: 2, max_attempts: 2,
        errors: [longReason], last_error: longReason, last_state: 'failed',
        source_card_id: 'card-e', audit_ref: 'main:card-e:parked',
      },
    }]);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 1);
    const f = snap.failures[0];
    assert.equal(f.kind, 'error');
    assert.equal(f.classification, 'error');
    assert.equal(f.resolution, 'parked');
    assert.equal(f.attempt, 2);
    assert.equal(f.maxAttempts, 2);
    assert.equal(f.evidence.attempts, 2);
    assert.equal(f.evidence.maxAttempts, 2);
    assert.ok(f.evidence.lastError.length <= 200);
    assert.ok(f.evidence.reason.length <= 200);
    assert.equal(f.evidence.errors.length, 1);
    assert.ok(f.evidence.errors[0].length <= 200);
    const serialized = JSON.stringify(snap.failures);
    assert.ok(!serialized.includes(secret));
    assert.ok(!serialized.includes('supersecrettoken'));
    assert.ok(!serialized.includes('xxxxx'.repeat(50)));
  });
});

test('needs-me-only parked entries appear as failures without report or outbox; invalid entries dropped; lane validated', async () => {
  await withDir('needs-me-only', async (dir) => {
    await writeQueue(dir);
    const evidence = {
      classification: 'error', attempts: 1, max_attempts: 2,
      errors: ['boom token=hunter2'], last_error: 'boom token=hunter2',
      last_state: 'failed', source_card_id: 'nm-card-1',
      audit_ref: 'main:nm-card-1:parked',
    };
    await writeNeedsMe(dir, {
      items: [
        {
          id: 'nm-card-1', card_id: 'nm-card-1', lane: 'main', title: 'Parked only',
          classification: 'error', status: 'parked', reason: 'error',
          source_card_id: 'nm-card-1', evidence, parked_at: '2026-12-30T08:00:00.000Z',
          updated_at: '2026-12-30T08:00:00.000Z', audit_ref: 'main:nm-card-1:parked',
        },
        {
          id: 'nm-card-ghost', lane: 'ghost', title: 'Unknown lane parked',
          classification: 'decision', status: 'parked', reason: 'needs-decision',
          parked_at: '2026-12-30T08:10:00.000Z',
        },
        { id: '../escape', status: 'parked', classification: 'error' },
        { id: 'nm-card-open', status: 'open', classification: 'error' },
        'not-an-object',
        { id: 'nm-card-1', status: 'parked', classification: 'error', reason: 'duplicate' },
      ],
    });
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 2);
    const byId = Object.fromEntries(snap.failures.map((f) => [f.id, f]));
    const f = byId['nm-card-1'];
    assert.equal(f.kind, 'error');
    assert.equal(f.classification, 'error');
    assert.equal(f.resolution, 'parked');
    assert.equal(f.source, 'needs-me');
    assert.equal(f.reportFile, 'needs-me.json');
    assert.equal(f.lane, 'main');
    assert.equal(f.title, 'Parked only');
    assert.equal(f.reason, 'error');
    assert.equal(f.attempt, 1);
    assert.equal(f.maxAttempts, 2);
    assert.equal(f.sourceCardId, 'nm-card-1');
    assert.equal(f.occurredAt, '2026-12-30T08:00:00.000Z');
    assert.equal(f.evidence.lastError, 'boom [redacted]');
    assert.deepEqual(f.auditEvents, { count: 0, lastEvent: null, lastAt: null });
    assert.ok(!JSON.stringify(snap.failures).includes('hunter2'));
    const ghost = byId['nm-card-ghost'];
    assert.equal(ghost.kind, 'decision');
    assert.equal(ghost.classification, 'decision');
    assert.equal(ghost.resolution, 'parked');
    assert.equal(ghost.lane, null);
    assert.equal(byId['../escape'], undefined);
    assert.equal(byId['nm-card-open'], undefined);
  });
});

test('audit linkage to source: retry card failure links sourceCardId and audit events from audit only', async () => {
  await withDir('audit-link', async (dir) => {
    await writeQueue(dir);
    await writeAudit(dir, [
      {
        at: '2026-12-30T07:00:00.000Z', event: 'retried', lane: 'side',
        card_id: 'retry-card-1', source_card_id: 'orig-card-1',
        classification: 'transient', attempt: 2, status: 'retrying',
        reason: 'network timeout', ref: 'side:retry-card-1:retried',
        evidence: {
          classification: 'transient', attempts: 2, max_attempts: 2,
          errors: ['network timeout'], last_error: 'network timeout',
          last_state: 'timeout', source_card_id: 'orig-card-1',
          audit_ref: 'side:retry-card-1:retried',
          next_attempt_at: '2026-12-30T07:05:00.000Z',
        },
      },
    ]);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 1);
    const f = snap.failures[0];
    assert.equal(f.id, 'retry-card-1');
    assert.equal(f.kind, 'failed');
    assert.equal(f.lane, 'side');
    assert.equal(f.source, 'audit');
    assert.equal(f.reportFile, 'failure-audit.jsonl');
    assert.equal(f.classification, 'transient');
    assert.equal(f.resolution, 'retrying');
    assert.equal(f.attempt, 2);
    assert.equal(f.maxAttempts, 2);
    assert.equal(f.nextAttemptAt, '2026-12-30T07:05:00.000Z');
    assert.equal(f.sourceCardId, 'orig-card-1');
    assert.equal(f.evidence.lastError, 'network timeout');
    assert.deepEqual(f.auditEvents, {
      count: 1, lastEvent: 'retried', lastAt: '2026-12-30T07:00:00.000Z',
    });
  });
});

test('malformed audit lines are skipped while valid lines still surface; malformed needs-me ignored', async () => {
  await withDir('malformed', async (dir) => {
    await writeQueue(dir);
    await writeAudit(dir, [
      'not json at all',
      '[]',
      JSON.stringify({ event: 'parked', card_id: '../bad', status: 'parked' }),
      JSON.stringify({ at: '2026-12-30T06:00:00.000Z', event: 'parked', lane: 'main', card_id: 'good-card-1', source_card_id: 'good-card-1', classification: 'error', attempt: 1, status: 'parked', reason: 'boom token=abc123' }),
      '{"truncated":',
    ]);
    await writeNeedsMe(dir, { items: 'not-an-array' });
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 1);
    const f = snap.failures[0];
    assert.equal(f.id, 'good-card-1');
    assert.equal(f.resolution, 'parked');
    assert.equal(f.classification, 'error');
    assert.equal(f.reason, 'boom [redacted]');

    // Invalid JSON in needs-me is ignored gracefully too.
    await writeNeedsMe(dir, '{broken json');
    const snap2 = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap2.failures.length, 1);
    assert.equal(snap2.failures[0].id, 'good-card-1');
  });
});

test('oversized audit (>2 MiB) is ignored entirely; snapshot stays legacy/empty', async () => {
  await withDir('oversized', async (dir) => {
    await writeQueue(dir);
    const line = JSON.stringify({
      at: '2026-12-30T05:00:00.000Z', event: 'parked', lane: 'main',
      card_id: 'big-card-1', source_card_id: 'big-card-1',
      classification: 'error', attempt: 1, status: 'parked', reason: 'boom',
    });
    const count = Math.ceil((2 * 1024 * 1024 + 512) / (line.length + 1));
    await writeFile(join(dir, 'failure-audit.jsonl'), (line + '\n').repeat(count));
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 0);
  });
});

test('symlinked audit/needs-me artifacts are not followed', async () => {
  await withDir('symlink', async (dir) => {
    await writeQueue(dir);
    const outside = await mkdtemp(join(tmpdir(), 'agent-deck-triage-outside-'));
    try {
      const realAudit = join(outside, 'audit.jsonl');
      await writeFile(realAudit, JSON.stringify({
        at: '2026-12-30T04:00:00.000Z', event: 'parked', lane: 'main',
        card_id: 'link-card-1', source_card_id: 'link-card-1',
        classification: 'error', attempt: 1, status: 'parked', reason: 'boom',
      }) + '\n');
      const realNeeds = join(outside, 'needs.json');
      await writeFile(realNeeds, JSON.stringify({
        items: [{ id: 'link-card-2', status: 'parked', classification: 'error', lane: 'main' }],
      }));
      await symlink(realAudit, join(dir, 'failure-audit.jsonl'));
      await symlink(realNeeds, join(dir, 'needs-me.json'));
      const snap = await collectSnapshot({ queueDir: dir, now });
      assert.equal(snap.failures.length, 0);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test('legacy unchanged: no triage artifacts keeps exact legacy failure contract and fields', async () => {
  await withDir('legacy', async (dir) => {
    await writeQueue(dir);
    await writeReport(dir, 'main-card-l.json', {
      id: 'card-l', title: 'Legacy failure', lane: 'main', state: 'error',
      updated_at: '2026-12-30T03:00:00.000Z',
    });
    await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
      id: 'card-o', title: 'Legacy outbox failure', lane: 'main', state: 'failed',
      updated_at: '2026-12-30T03:10:00.000Z',
    }));
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 2);
    const byId = Object.fromEntries(snap.failures.map((f) => [f.id, f]));
    assert.deepEqual(byId['card-l'], {
      id: 'card-l',
      cardId: 'card-l',
      title: 'Legacy failure',
      lane: 'main',
      kind: 'error',
      reason: 'error',
      source: 'report',
      occurredAt: '2026-12-30T03:00:00.000Z',
      project: null,
      reportFile: 'main-card-l.json',
    });
    assert.deepEqual(byId['card-o'], {
      id: 'card-o',
      cardId: 'card-o',
      title: 'Legacy outbox failure',
      lane: 'main',
      kind: 'failed',
      reason: 'failed',
      source: 'outbox',
      occurredAt: '2026-12-30T03:10:00.000Z',
      project: null,
      reportFile: 'outbox-main.json',
    });
    assert.deepEqual(Object.keys(byId['card-l']).sort(), [
      'cardId', 'id', 'kind', 'lane', 'occurredAt', 'project', 'reason',
      'reportFile', 'source', 'title',
    ]);

    // Empty/disabled triage artifacts produce an identical snapshot.
    await writeFile(join(dir, 'failure-audit.jsonl'), '');
    await writeNeedsMe(dir, { items: [] });
    const snap2 = await collectSnapshot({ queueDir: dir, now });
    assert.deepEqual(snap2.failures, snap.failures);
    for (const f of snap2.failures) {
      assert.equal(f.classification, undefined);
      assert.equal(f.resolution, undefined);
      assert.equal(f.auditEvents, undefined);
    }
  });
});

test('decision kind on report without legacy classifyFailure match; audit-only done cards are not resurrected', async () => {
  await withDir('decision-and-done', async (dir) => {
    await writeQueue(dir);
    await writeReport(dir, 'main-card-need.json', {
      id: 'card-need', title: 'Need decision', lane: 'main', state: 'decision-required',
      updated_at: '2026-12-30T02:00:00.000Z',
      triage: { classification: 'decision', status: 'parked', reason: 'decision-required' },
      triage_state: 'parked',
    });
    await writeReport(dir, 'main-card-done.json', {
      id: 'card-done', title: 'Eventually done', lane: 'main', state: 'done',
      updated_at: '2026-12-30T02:30:00.000Z',
    });
    await writeAudit(dir, [
      {
        at: '2026-12-30T01:00:00.000Z', event: 'retried', lane: 'main',
        card_id: 'card-done', source_card_id: 'card-done',
        classification: 'transient', attempt: 2, status: 'retrying', reason: 'timeout',
      },
      {
        at: '2026-12-30T02:00:00.000Z', event: 'parked', lane: 'main',
        card_id: 'card-need', source_card_id: 'card-need',
        classification: 'decision', attempt: 1, status: 'parked', reason: 'decision-required',
      },
    ]);
    const snap = await collectSnapshot({ queueDir: dir, now });
    const ids = snap.failures.map((f) => f.id);
    assert.ok(ids.includes('card-need'));
    assert.ok(!ids.includes('card-done'));
    const f = snap.failures.find((x) => x.id === 'card-need');
    assert.equal(f.kind, 'decision');
    assert.equal(f.resolution, 'parked');
    assert.equal(f.classification, 'decision');
    assert.equal(f.reason, 'decision-required');
    assert.deepEqual(f.auditEvents, {
      count: 1, lastEvent: 'parked', lastAt: '2026-12-30T02:00:00.000Z',
    });
  });
});

test('legacy archived failures are deleted from failures; open legacy retry/split/parked stay with state; resolving link kept', async () => {
  await withDir('legacy-archived', async (dir) => {
    await writeQueue(dir);
    await writeReport(dir, 'main-old-archived.json', {
      id: 'old-archived', title: 'Resolved old failure', lane: 'main',
      state: 'timeout', updated_at: '2026-12-28T10:00:00.000Z',
    });
    await writeReport(dir, 'main-old-retry.json', {
      id: 'old-retry', title: 'Relevant old timeout', lane: 'main',
      state: 'timeout', updated_at: '2026-12-28T10:10:00.000Z',
    });
    await writeReport(dir, 'main-old-split.json', {
      id: 'old-split', title: 'Relevant old budget', lane: 'main',
      state: 'token-budget-exceeded', updated_at: '2026-12-28T10:20:00.000Z',
    });
    await writeReport(dir, 'main-old-parked.json', {
      id: 'old-parked', title: 'Old decision', lane: 'main',
      state: 'token-budget-exceeded', updated_at: '2026-12-28T10:30:00.000Z',
    });
    await writeAudit(dir, [
      {
        at: '2026-12-30T18:00:00.000Z', event: 'archived', lane: 'main',
        card_id: 'old-archived', source_card_id: 'old-archived',
        classification: 'transient', attempt: 1, status: 'archived',
        reason: 'resolved-by-later-card', resolved_by_card_id: 'resolver-card-1',
        resolved_by_card_ids: ['resolver-card-1', 'resolver-card-2'],
        source_version: 'previous', legacy: true,
      },
      {
        at: '2026-12-30T18:00:00.000Z', event: 'retried', lane: 'main',
        card_id: 'old-retry', source_card_id: 'old-retry',
        classification: 'transient', attempt: 2, status: 'retrying',
        reason: 'legacy-timeout-retry', retry_card_id: 'old-retry-retry',
        source_version: 'previous', legacy: true,
        evidence: {
          classification: 'transient', attempts: 1, max_attempts: 2,
          errors: ['timeout'], last_error: 'timeout', last_state: 'timeout',
          source_card_id: 'old-retry', next_attempt_at: '2026-12-30T18:01:00.000Z',
        },
      },
      {
        at: '2026-12-30T18:00:00.000Z', event: 'split', lane: 'main',
        card_id: 'old-split', source_card_id: 'old-split',
        classification: 'budget', attempt: 1, status: 'requeued-split',
        reason: 'legacy-budget-split', children: ['old-split-s1', 'old-split-s2'],
        source_version: 'previous', legacy: true,
      },
      {
        at: '2026-12-30T18:00:00.000Z', event: 'parked', lane: 'main',
        card_id: 'old-parked', source_card_id: 'old-parked',
        classification: 'decision', attempt: 1, status: 'parked',
        reason: 'needs-decision', source_version: 'previous', legacy: true,
      },
    ]);
    await writeNeedsMe(dir, {
      items: [{
        id: 'old-parked', card_id: 'old-parked', lane: 'main',
        title: 'Old decision', classification: 'decision', status: 'parked',
        reason: 'needs-decision', source_card_id: 'old-parked',
        parked_at: '2026-12-30T18:00:00.000Z', updated_at: '2026-12-30T18:00:00.000Z',
      }],
    });

    const snap = await collectSnapshot({ queueDir: dir, now });
    const ids = snap.failures.map((f) => f.id);
    assert.ok(!ids.includes('old-archived'), 'legacy archived deleted from failures');
    assert.ok(!ids.includes('old-split-s1') && !ids.includes('old-split-s2'), 'children list does not create extra failure rows');
    assert.deepEqual(ids.sort(), ['old-parked', 'old-retry', 'old-split']);

    const byId = Object.fromEntries(snap.failures.map((f) => [f.id, f]));
    assert.equal(byId['old-retry'].resolution, 'retrying');
    assert.equal(byId['old-retry'].legacy, true);
    assert.equal(byId['old-retry'].sourceVersion, 'previous');
    assert.equal(byId['old-retry'].attempt, 2);
    assert.equal(byId['old-retry'].nextAttemptAt, '2026-12-30T18:01:00.000Z');
    assert.equal(byId['old-split'].resolution, 'split');
    assert.deepEqual(byId['old-split'].children, ['old-split-s1', 'old-split-s2']);
    assert.equal(byId['old-parked'].resolution, 'parked');
    assert.equal(byId['old-parked'].kind, 'decision');
  });
});

test('current-version archived failure stays visible with resolving card link', async () => {
  await withDir('current-archived', async (dir) => {
    await writeQueue(dir);
    await writeReport(dir, 'main-cur-archived.json', {
      id: 'cur-archived', title: 'Current archived', lane: 'main',
      state: 'timeout', updated_at: '2026-12-30T10:00:00.000Z',
    });
    await writeAudit(dir, [{
      at: '2026-12-30T11:00:00.000Z', event: 'archived', lane: 'main',
      card_id: 'cur-archived', source_card_id: 'cur-archived',
      classification: 'transient', attempt: 1, status: 'archived',
      reason: 'resolved-by-later-card', resolved_by_card_id: 'resolver-current',
      source_version: 'current',
    }]);
    const snap = await collectSnapshot({ queueDir: dir, now });
    assert.equal(snap.failures.length, 1);
    const f = snap.failures[0];
    assert.equal(f.resolution, 'archived');
    assert.equal(f.resolvedByCardId, 'resolver-current');
    assert.equal(f.legacy, undefined);
    assert.equal(f.sourceVersion, 'current');
  });
});
