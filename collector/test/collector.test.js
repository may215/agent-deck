import test from 'node:test';
import assert from 'node:assert/strict';
import { collectSnapshot, deriveCounts, deriveTotals, redact } from '../src/collector.js';

const queueDir = new URL('./fixtures/queue', import.meta.url).pathname;
const now = new Date('2026-12-30T09:00:00.000Z');

test('counts reconcile with cards', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  assert.deepEqual(snap.queue.counts, { waiting: 1, running: 1, parked: 1, doneToday: 2, totalToday: 5 });
  assert.equal(deriveCounts(snap.queue.cards).totalToday, snap.queue.cards.length);
});

test('alerts: STOP, needs-decision, unverified, silent', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  const kinds = snap.alerts.map((a) => a.kind).sort();
  assert.deepEqual(kinds, ['needs-decision', 'silent-card', 'stop', 'unverified-done']);
});

test('totals reconcile and cost per completed card divides by completed', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  assert.equal(snap.totals.tokensToday, 371000);
  assert.equal(snap.totals.costTodayUsd, 2.19);
  assert.equal(snap.totals.costPerCompletedCardUsd, 1.1);
  assert.equal(deriveTotals(snap.queue.cards).tokensToday, snap.totals.tokensToday);
});

test('secrets are redacted from card text', async () => {
  const snap = await collectSnapshot({ queueDir, now });
  assert.ok(!JSON.stringify(snap).includes('supersecretvalue'));
  assert.equal(redact('token: abc123'), '[redacted]');
});

test('empty queue alerts queue-empty and totals are zero-safe', async () => {
  const snap = await collectSnapshot({ queueDir: '/nonexistent-agent-deck', now });
  assert.equal(snap.queue.counts.totalToday, 0);
  assert.equal(snap.totals.costPerCompletedCardUsd, null);
  assert.ok(snap.alerts.some((a) => a.kind === 'queue-empty'));
});
