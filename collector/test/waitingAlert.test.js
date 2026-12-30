import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectSnapshot, deriveAlerts } from '../src/collector.js';

const NOW = Date.parse('2026-12-30T10:00:00.000Z');
const isoAgo = (ms) => new Date(NOW - ms).toISOString();

function baseArgs(cards, extra = {}) {
  return {
    cards,
    counts: { waiting: 1, running: 0, parked: 0, doneToday: 0, totalToday: 1 },
    stopPresent: false,
    stop: null,
    now: NOW,
    ...extra,
  };
}

test('waiting card over 10 minutes alerts with reason and holder', () => {
  const card = {
    id: 'wait-11m', title: 'Waiting card', status: 'waiting', lane: 'side',
    waitingReason: 'directory_locked',
    waitingSince: isoAgo(11 * 60_000),
    waitingBlockedBy: { lane: 'main', card_id: 'holder-card' },
    waitingAlert: true,
  };
  const alerts = deriveAlerts(baseArgs([card]));
  const a = alerts.find((x) => x.kind === 'waiting-stuck');
  assert.ok(a, 'expected waiting-stuck alert');
  assert.equal(a.id, 'waiting-stuck-wait-11m');
  assert.equal(a.cardId, 'wait-11m');
  assert.equal(a.lane, 'side');
  assert.equal(a.reason, 'directory_locked');
  assert.equal(a.waitedMinutes, 11);
  assert.match(a.message, /Waiting 11m without a run: Waiting card \(directory_locked held_by main\/holder-card\)/);
  assert.equal(a.since, card.waitingSince);
});

test('waiting card under 10 minutes does not alert without bridge alert flag', () => {
  const card = {
    id: 'wait-9m', title: 'Just waiting', status: 'waiting', lane: 'main',
    waitingReason: 'lane_locked', waitingSince: isoAgo(9 * 60_000),
    waitingBlockedBy: { lane: 'main', card_id: 'other' }, waitingAlert: false,
  };
  const alerts = deriveAlerts(baseArgs([card]));
  assert.equal(alerts.some((x) => x.kind === 'waiting-stuck'), false);
});

test('bridge alert flag triggers alert even when collector clock is fresh, and missing age is never guessed', () => {
  const flagged = {
    id: 'flagged', title: 'Flagged', status: 'waiting', lane: 'side',
    waitingReason: 'retry_not_before', waitingSince: isoAgo(1000), waitingAlert: true,
  };
  const unknown = { id: 'unknown-age', title: 'No waiting source', status: 'waiting', lane: 'side' };
  const alerts = deriveAlerts(baseArgs([flagged, unknown]));
  const kinds = alerts.filter((x) => x.kind === 'waiting-stuck').map((x) => x.cardId);
  assert.deepEqual(kinds, ['flagged']);
});

test('snapshot reads waiting file entries with reason, since and holder for waiting cards', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-waiting-alert-'));
  try {
    const since = isoAgo(12 * 60_000);
    await writeFile(join(dir, 'queue.json'), JSON.stringify({
      cards: [
        { id: 'stuck-wait', title: 'Stuck waiting card' },
        { id: 'running-card', title: 'Running card' },
      ],
    }));
    await writeFile(join(dir, 'outbox.json'), JSON.stringify({
      id: 'running-card', state: 'running', updated_at: isoAgo(1000),
    }));
    await writeFile(join(dir, 'waiting-main.json'), JSON.stringify({
      lane: 'main',
      updated_at: new Date(NOW).toISOString(),
      waiting: [{
        id: 'stuck-wait', state: 'waiting', reason: 'directory_locked',
        blocked_by: { lane: 'side', card_id: 'side-holder' },
        since, waited_ms: 12 * 60_000, alert: true, alert_reason: 'directory_locked',
      }],
    }));
    const snap = await collectSnapshot({ queueDir: dir, now: new Date(NOW), statusFile: null });
    const card = snap.queue.cards.find((c) => c.id === 'stuck-wait');
    assert.equal(card.status, 'waiting');
    assert.equal(card.waitingReason, 'directory_locked');
    assert.equal(card.waitingSince, since);
    assert.deepEqual(card.waitingBlockedBy, { lane: 'side', card_id: 'side-holder' });
    assert.equal(card.waitingAlert, true);
    const alert = snap.alerts.find((a) => a.kind === 'waiting-stuck');
    assert.ok(alert, 'expected waiting-stuck alert in snapshot');
    assert.equal(alert.cardId, 'stuck-wait');
    assert.equal(alert.reason, 'directory_locked');
    assert.match(alert.message, /12m without a run.*directory_locked held_by side\/side-holder/);
    assert.equal(snap.alerts.some((a) => a.kind === 'waiting-stuck' && a.cardId === 'running-card'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('queue-outbox waiting list is a fallback source and secrets in reason are redacted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-waiting-outbox-'));
  try {
    const since = isoAgo(15 * 60_000);
    await writeFile(join(dir, 'queue.json'), JSON.stringify({ cards: [{ id: 'wait-outbox', title: 'Wait outbox' }] }));
    await writeFile(join(dir, 'queue-outbox.json'), JSON.stringify({
      queue_id: 'q1', state: 'done', results: [],
      waiting: [{ id: 'wait-outbox', state: 'waiting', reason: 'lane_locked token=sk-secret1234567890abcdef', since, blocked_by: { lane: 'main', card_id: 'busy' } }], // gitleaks:allow
    }));
    const snap = await collectSnapshot({ queueDir: dir, now: new Date(NOW), statusFile: null });
    const card = snap.queue.cards.find((c) => c.id === 'wait-outbox');
    assert.equal(card.waitingReason.includes('sk-secret'), false);
    assert.match(card.waitingReason, /\[redacted\]/);
    const alert = snap.alerts.find((a) => a.kind === 'waiting-stuck');
    assert.ok(alert);
    assert.equal(alert.reason, card.waitingReason);
    assert.match(alert.message, /15m without a run/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
