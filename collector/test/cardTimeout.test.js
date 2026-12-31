// Regression tests for collector timeout/heartbeat card metadata: running card
// heartbeat/progress/elapsed/limit/attempt, waiting card retry attempt + reason,
// and parked needs-me timeout evidence.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectSnapshot,
  applyCardRuntimeMeta,
  applyNeedsMeToCards,
} from '../src/collector.js';

const NOW = new Date('2026-12-31T10:00:00.000Z');

test('running card carries startedAt, elapsed, limit, heartbeat, last progress, attempt and timeout reason', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-timeout-collector-'));
  try {
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeFile(join(dir, 'queue-main.json'), JSON.stringify({
      queue_id: 'q-timeout',
      cards: [
        { id: 'run-card', title: 'Running card', lane: 'main', timeout_minutes: 30 },
        { id: 'wait-card', title: 'Waiting retry card', lane: 'main', timeout_minutes: 1 },
        { id: 'park-card', title: 'Parked timeout card', lane: 'main', timeout_minutes: 1 },
        { id: 'plain-card', title: 'Plain waiting card', lane: 'main' },
      ],
    }));
    await writeFile(join(dir, 'queue-outbox-main.json'), JSON.stringify({
      lane: 'main', queue_id: 'q-timeout', state: 'running', results: [], waiting: [],
    }));
    await writeFile(join(dir, 'outbox-main.json'), JSON.stringify({
      id: 'run-card', title: 'Running card', lane: 'main', state: 'running',
      started_at: '2026-12-31T09:55:00.000Z',
      heartbeat_at: '2026-12-31T09:59:30.000Z',
      last_progress_at: '2026-12-31T09:59:20.000Z',
      last_progress_kind: 'tokens',
      timeout_minutes: 30,
      timeout_ms: 1800000,
      attempt: 2,
      max_attempts: 3,
      progress_events: 4,
      updated_at: '2026-12-31T09:59:30.000Z',
    }));
    await writeFile(join(dir, 'state-main.json'), JSON.stringify({
      processed: [],
      rejected: [],
      retries: {
        'wait-card': {
          attempt: 2,
          max_attempts: 2,
          not_before: '2026-12-31T10:05:00.000Z',
          source_card_id: 'wait-card',
          classification: 'transient',
          timeout_reason: 'stall',
          elapsed_ms: 150,
          limit_ms: 100,
          started_at: '2026-12-31T09:58:00.000Z',
          ended_at: '2026-12-31T09:58:00.150Z',
          last_progress_at: '2026-12-31T09:58:00.000Z',
          last_progress_kind: 'start',
          previous_attempt: { attempt: 1, elapsed_ms: 100, limit_ms: 100, reason: 'stall' },
          changed_since_previous: 'elapsed_ms 100 -> 150 (+50)',
        },
      },
    }));
    await writeFile(join(dir, 'waiting-main.json'), JSON.stringify({
      lane: 'main',
      waiting: [{ id: 'wait-card', state: 'waiting', reason: 'retry_not_before', since: '2026-12-31T09:57:00.000Z', waited_ms: 180000 }],
    }));
    await writeFile(join(dir, 'needs-me.json'), JSON.stringify({
      items: [{
        id: 'park-card', card_id: 'park-card', lane: 'main', title: 'Parked timeout card',
        classification: 'transient', status: 'parked', reason: 'max-attempts',
        source_card_id: 'park-card', parked_at: '2026-12-31T09:50:00.000Z',
        updated_at: '2026-12-31T09:50:00.000Z', audit_ref: 'main:park-card:parked:2026-12-31T09:50:00.000Z',
        evidence: {
          classification: 'transient', attempts: 2, max_attempts: 2,
          errors: ['timeout:stall'], last_error: 'timeout:stall', last_state: 'timeout',
          source_card_id: 'park-card', audit_ref: 'main:park-card:parked:2026-12-31T09:50:00.000Z',
          timeout_reason: 'stall', elapsed_ms: 150, limit_ms: 100,
          started_at: '2026-12-31T09:49:59.850Z', ended_at: '2026-12-31T09:50:00.000Z',
          last_progress_at: '2026-12-31T09:49:59.850Z', last_progress_kind: 'start',
          previous_attempt: { attempt: 1, elapsed_ms: 100, limit_ms: 100, reason: 'stall' },
          changed_since_previous: 'elapsed_ms 100 -> 150 (+50)',
        },
      }],
    }));

    const snap = await collectSnapshot({ queueDir: dir, now: NOW, statusFile: null });
    const byId = Object.fromEntries(snap.queue.cards.map((c) => [c.id, c]));

    const running = byId['run-card'];
    assert.equal(running.status, 'running');
    assert.equal(running.startedAt, '2026-12-31T09:55:00.000Z');
    assert.equal(running.elapsedMinutes, 5);
    assert.equal(running.heartbeatAt, '2026-12-31T09:59:30.000Z');
    assert.equal(running.lastProgressAt, '2026-12-31T09:59:20.000Z');
    assert.equal(running.lastProgressKind, 'tokens');
    assert.equal(running.attempt, 2);
    assert.equal(running.maxAttempts, 3);
    assert.equal(running.budget.maxMinutes, 30);
    assert.equal(running.heartbeatAt !== running.lastProgressAt, true);

    const waiting = byId['wait-card'];
    assert.equal(waiting.status, 'waiting');
    assert.equal(waiting.waitingReason, 'retry_not_before');
    assert.equal(waiting.waitingElapsedMinutes, 3);
    assert.equal(waiting.attempt, 2);
    assert.equal(waiting.maxAttempts, 2);
    assert.equal(waiting.retryNotBefore, '2026-12-31T10:05:00.000Z');
    assert.equal(waiting.timeoutReason, 'stall');
    assert.equal(waiting.timeoutElapsedMs, 150);
    assert.equal(waiting.timeoutLimitMs, 100);
    assert.equal(waiting.changedSincePrevious, 'elapsed_ms 100 -> 150 (+50)');
    assert.equal(waiting.budget.maxMinutes, 1);

    const parked = byId['park-card'];
    assert.equal(parked.needsMeReason, 'max-attempts');
    assert.equal(parked.needsMeClassification, 'transient');
    assert.equal(parked.timeoutReason, 'stall');
    assert.equal(parked.timeoutElapsedMs, 150);
    assert.equal(parked.timeoutLimitMs, 100);
    assert.equal(parked.attempt, 2);
    assert.equal(parked.maxAttempts, 2);

    const failure = snap.failures.find((f) => f.cardId === 'park-card');
    assert.ok(failure);
    assert.equal(failure.resolution, 'parked');
    assert.equal(failure.evidence.timeoutReason, 'stall');
    assert.equal(failure.evidence.elapsedMs, 150);
    assert.equal(failure.evidence.limitMs, 100);
    assert.equal(failure.evidence.lastProgressKind, 'start');
    assert.equal(failure.evidence.previousAttempt.attempt, 1);
    assert.equal(failure.evidence.previousAttempt.reason, 'stall');
    assert.equal(failure.evidence.changedSincePrevious, 'elapsed_ms 100 -> 150 (+50)');

    const plain = byId['plain-card'];
    assert.equal(plain.attempt, undefined);
    assert.equal(plain.heartbeatAt, undefined);
    assert.equal(plain.timeoutReason, undefined);
    assert.equal(plain.budget, null);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('applyCardRuntimeMeta and applyNeedsMeToCards are null-safe for legacy input', () => {
  assert.deepEqual(applyCardRuntimeMeta('nope', {}), []);
  const legacy = [{ id: 'legacy', title: 'Legacy', status: 'waiting' }];
  const out = applyCardRuntimeMeta(legacy, { currentOutbox: null, state: null, now: NOW });
  assert.deepEqual(out, legacy);
  assert.equal(applyNeedsMeToCards(legacy, new Map()), legacy);
  const enriched = applyCardRuntimeMeta([{
    id: 'x', status: 'waiting', waitingSince: '2026-12-31T09:50:00.000Z',
  }], { state: { retries: { x: { attempt: 'bad', not_before: 'bad', elapsed_ms: -5 } } }, now: NOW });
  assert.equal(enriched[0].waitingElapsedMinutes, 10);
  assert.equal(enriched[0].attempt, undefined);
  assert.equal(enriched[0].retryNotBefore, undefined);
  assert.equal(enriched[0].timeoutElapsedMs, undefined);
});
