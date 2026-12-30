// Regression tests for legacy (previous-version) failure triage. Uses temp
// directories only; never touches real queues, repositories or secrets.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LEGACY_TRIAGE_DECISIONS_20261230,
  formatTriageSummary,
  triageLegacyFailures,
} from './legacy-failure-triage.mjs';

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-deck-legacy-triage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(obj, null, 2) + '\n');
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function readAudit(dir) {
  const p = path.join(dir, 'failure-audit.jsonl');
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

function seedQueue(dir) {
  writeJson(path.join(dir, 'queue.json'), { queue_id: 'q-main', cards: [{ id: 'existing-card', directory: '/tmp/project-default' }] });
  writeJson(path.join(dir, 'queue-side.json'), { queue_id: 'q-side', cards: [{ id: 'existing-side', directory: '/tmp/project-side' }] });
  writeJson(path.join(dir, 'state-main.json'), { lane: 'main', processed: [], rejected: [], retries: {} });
  writeJson(path.join(dir, 'state-side.json'), { lane: 'side', processed: [], rejected: [], retries: {} });
  const reports = {
    'old-budget-123': { id: 'old-budget-123', title: 'Old budget', state: 'token-budget-exceeded', lane: 'main', updated_at: '2026-12-28T10:00:00.000Z' },
    'old-timeout-123': { id: 'old-timeout-123', title: 'Old timeout', state: 'timeout', lane: 'main', updated_at: '2026-12-28T10:10:00.000Z' },
    'old-decision-123': { id: 'old-decision-123', title: 'Old stopped', state: 'stopped', lane: 'main', updated_at: '2026-12-28T10:20:00.000Z' },
    'old-failed-123': { id: 'old-failed-123', title: 'Old failed', state: 'stopped', lane: 'main', updated_at: '2026-12-28T10:30:00.000Z' },
    'resolving-later-123': { id: 'resolving-later-123', title: 'Later fix', state: 'done', outcome: 'succeeded', updated_at: '2026-12-28T12:00:00.000Z' },
  };
  for (const r of Object.values(reports)) {
    writeJson(path.join(dir, 'reports', `main-${r.id}.json`), r);
  }
}

const DECISIONS = {
  'old-budget-123': { action: 'split', lane: 'main', reason: 'still-relevant' },
  'old-timeout-123': { action: 'retry', lane: 'main', reason: 'still-relevant' },
  'old-decision-123': { action: 'park', lane: 'main', classification: 'decision', reason: 'needs-decision', decisionText: 'owner must choose' },
  'old-failed-123': { action: 'archive', lane: 'main', resolvedBy: 'resolving-later-123', reason: 'resolved-by-later' },
};

test('default legacy plan classifies all 16 failures as 10 archived, 5 retrying, 1 parked', () => {
  const values = Object.values(LEGACY_TRIAGE_DECISIONS_20261230);
  assert.equal(values.length, 16);
  const byAction = (a) => values.filter((d) => d.action === a).length;
  assert.equal(byAction('archive'), 10);
  assert.equal(byAction('split'), 4);
  assert.equal(byAction('retry'), 1);
  assert.equal(byAction('park'), 1);
  for (const d of values.filter((x) => x.action === 'archive')) {
    assert.match(d.resolvedBy, /^[a-z0-9][a-z0-9-]{2,60}$/);
  }
});

test('dry-run computes counts without writing audit, queue, state or needs-me', (t) => {
  const dir = tempDir(t);
  seedQueue(dir);
  const summary = triageLegacyFailures({ queueDir: dir, decisions: DECISIONS, now: new Date('2026-12-30T18:00:00.000Z'), dryRun: true });
  const formatted = formatTriageSummary(summary);
  assert.deepEqual({ total: formatted.total, a: formatted.archived.count, r: formatted.retrying.count, p: formatted.parked.count }, { total: 4, a: 1, r: 2, p: 1 });
  assert.equal(readAudit(dir).length, 0);
  assert.equal(readJson(path.join(dir, 'queue.json')).cards.length, 1);
  assert.equal(fs.existsSync(path.join(dir, 'needs-me.json')), false);
});

test('apply archives with resolving link, splits budget, retries timeout and parks decision', (t) => {
  const dir = tempDir(t);
  seedQueue(dir);
  const at = new Date('2026-12-30T18:00:00.000Z');
  const summary = triageLegacyFailures({ queueDir: dir, decisions: DECISIONS, now: at, dryRun: false });
  assert.deepEqual({
    total: summary.total,
    archived: summary.archived,
    retrying: summary.retrying,
    parked: summary.parked,
  }, {
    total: 4,
    archived: ['old-failed-123'],
    retrying: ['old-budget-123', 'old-timeout-123'],
    parked: ['old-decision-123'],
  });
  assert.equal(summary.queued.length, 3, '2 split children + 1 retry card');
  assert.ok(summary.queued.includes('old-budget-123-s1'));
  assert.ok(summary.queued.includes('old-budget-123-s2'));
  assert.ok(summary.queued.includes('old-timeout-123-retry'));

  const audit = readAudit(dir);
  assert.equal(audit.length, 4);
  const byId = Object.fromEntries(audit.map((e) => [e.card_id, e]));
  assert.equal(byId['old-failed-123'].event, 'archived');
  assert.equal(byId['old-failed-123'].resolved_by_card_id, 'resolving-later-123');
  assert.equal(byId['old-failed-123'].source_version, 'previous');
  assert.equal(byId['old-budget-123'].event, 'split');
  assert.deepEqual(byId['old-budget-123'].children, ['old-budget-123-s1', 'old-budget-123-s2']);
  assert.equal(byId['old-timeout-123'].event, 'retried');
  assert.equal(byId['old-timeout-123'].status, 'retrying');
  assert.equal(byId['old-timeout-123'].retry_card_id, 'old-timeout-123-retry');
  assert.equal(byId['old-decision-123'].event, 'parked');
  assert.equal(byId['old-decision-123'].classification, 'decision');
  for (const e of audit) assert.equal(e.source_version, 'previous');

  const mainQueue = readJson(path.join(dir, 'queue.json'));
  const ids = mainQueue.cards.map((c) => c.id);
  assert.deepEqual(ids.sort(), ['existing-card', 'old-budget-123-s1', 'old-budget-123-s2', 'old-timeout-123-retry']);
  for (const card of mainQueue.cards.filter((c) => c.id !== 'existing-card')) {
    assert.equal(card.directory, '/tmp/project-default');
    assert.ok(card.prompt && card.prompt.length > 10);
    assert.ok(card.token_budget >= 50000);
  }
  const state = readJson(path.join(dir, 'state-main.json'));
  assert.equal(state.retries['old-timeout-123-retry'].attempt, 2);
  assert.equal(state.retries['old-timeout-123-retry'].source_card_id, 'old-timeout-123');

  const needs = readJson(path.join(dir, 'needs-me.json'));
  assert.equal(needs.items.length, 1);
  assert.equal(needs.items[0].id, 'old-decision-123');
  assert.equal(needs.items[0].classification, 'decision');
  assert.equal(needs.items[0].status, 'parked');
});

test('apply is idempotent: second run adds no duplicate audit lines, cards or parked items', (t) => {
  const dir = tempDir(t);
  seedQueue(dir);
  triageLegacyFailures({ queueDir: dir, decisions: DECISIONS, now: new Date('2026-12-30T18:00:00.000Z'), dryRun: false });
  const auditBefore = readAudit(dir).length;
  const cardsBefore = readJson(path.join(dir, 'queue.json')).cards.length;
  const second = triageLegacyFailures({ queueDir: dir, decisions: DECISIONS, now: new Date('2026-12-30T18:05:00.000Z'), dryRun: false });
  assert.equal(readAudit(dir).length, auditBefore);
  assert.equal(readJson(path.join(dir, 'queue.json')).cards.length, cardsBefore);
  assert.equal(readJson(path.join(dir, 'needs-me.json')).items.length, 1);
  assert.equal(second.queued.length, 0);
  assert.equal(second.archived.length, 0);
  assert.equal(second.retrying.length, 0);
  assert.equal(second.parked.length, 0);
  assert.equal(second.skipped.length, 4);
});

test('archive is refused when resolving card is missing or not done', (t) => {
  const dir = tempDir(t);
  seedQueue(dir);
  const summary = triageLegacyFailures({
    queueDir: dir,
    decisions: { 'old-failed-123': { action: 'archive', lane: 'main', resolvedBy: 'does-not-exist' } },
    now: new Date('2026-12-30T18:00:00.000Z'),
    dryRun: false,
  });
  assert.equal(summary.skipped.length, 1);
  assert.equal(readAudit(dir).length, 0);
});
