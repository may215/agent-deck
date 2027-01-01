import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  collectSnapshot,
  readCardClaims,
  readCardHistory,
  COLLECTOR_VERSION,
  CARD_CLAIMS_FILE,
  CARD_HISTORY_FILE,
} from '../src/collector.js';

const NOW = Date.parse('2026-12-31T10:00:00.000Z');
const iso = (offsetMs) => new Date(NOW + offsetMs).toISOString();

function writeJson(path, obj) {
  return writeFile(path, JSON.stringify(obj));
}

test('collector attaches active/expired claims with holder, listeners and timestamped history', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-claims-collector-'));
  try {
    await mkdir(join(dir, 'reports'), { recursive: true });
    await writeJson(join(dir, 'queue.json'), {
      queue_id: 'q-claims',
      cards: [
        { id: 'c-active', title: 'Active claim card', lane: 'main' },
        { id: 'c-expired', title: 'Expired claim card', lane: 'side' },
        { id: 'c-none', title: 'No claim card', lane: 'main' },
      ],
    });
    await writeJson(join(dir, CARD_CLAIMS_FILE), {
      version: 1,
      updatedAt: iso(-1000),
      claims: {
        'c-active': {
          cardId: 'c-active',
          holder: { agent: 'builder', lane: 'main', pid: 4242, sessionId: 'ses_abc' },
          tokenHash: 'a'.repeat(64),
          claimedAt: iso(-30000),
          heartbeatAt: iso(-5000),
          expiresAt: iso(90000),
          renewals: 2,
          listeners: [{
            agent: 'reviewer', lane: 'side', pid: 5151, sessionId: null,
            firstSeenAt: iso(-10000), lastSeenAt: iso(-2000), attempts: 3, lastDeniedAt: iso(-2000),
          }],
        },
        'c-expired': {
          cardId: 'c-expired',
          holder: { agent: 'builder', lane: 'side', pid: 6161, sessionId: null },
          tokenHash: 'b'.repeat(64),
          claimedAt: iso(-200000),
          heartbeatAt: iso(-150000),
          expiresAt: iso(-5000),
          renewals: 0,
          listeners: [],
        },
      },
    });
    const lines = [
      { at: iso(-30000), cardId: 'c-active', lane: 'main', type: 'claim_acquired', actor: 'builder', holder: { agent: 'builder', lane: 'main', pid: 4242, sessionId: null }, detail: 'lease_ms:120000' },
      { at: iso(-20000), cardId: 'c-active', lane: 'main', type: 'started', actor: 'builder', holder: { agent: 'builder', lane: 'main', pid: 4242, sessionId: 'ses_abc' }, detail: 'queue' },
      { at: iso(-10000), cardId: 'c-active', lane: 'main', type: 'waiting', actor: 'reviewer', detail: 'card_claimed with token sk-test1234567890abcdef' },
      { at: iso(-8000), cardId: 'c-active', lane: 'main', type: 'done', actor: 'builder', to: 'done' },
      { at: iso(-4000), cardId: 'c-active', lane: 'main', type: 'claim_released', actor: 'builder', detail: 'finished' },
      { at: iso(-5000), cardId: 'c-expired', lane: 'side', type: 'claim_expired', actor: 'watcher', holder: { agent: 'builder', lane: 'side', pid: 6161, sessionId: null }, detail: 'lease_expired' },
    ];
    await writeFile(join(dir, CARD_HISTORY_FILE), lines.map((l) => JSON.stringify(l)).join('\n') + '\nnot-json\n' + JSON.stringify({ at: iso(0), cardId: 'c-active', type: 'bogus' }) + '\n');

    assert.equal(COLLECTOR_VERSION, '1.7.0');
    const snap = await collectSnapshot({ queueDir: dir, now: new Date(NOW), statusFile: null });
    const active = snap.queue.cards.find((c) => c.id === 'c-active');
    assert.equal(active.claim.cardId, 'c-active');
    assert.equal(active.claim.state, 'active');
    assert.equal(active.claim.holder.agent, 'builder');
    assert.equal(active.claim.holder.lane, 'main');
    assert.equal(active.claim.holder.sessionId, 'ses_abc');
    assert.equal(active.claim.renewals, 2);
    assert.equal(active.claim.leaseRemainingMs, 90000);
    assert.equal(active.claim.listeners.length, 1);
    assert.equal(active.claim.listeners[0].agent, 'reviewer');
    assert.equal(active.claim.listeners[0].attempts, 3);
    assert.deepEqual(active.history.map((e) => e.type), ['claim_acquired', 'started', 'waiting', 'done', 'claim_released']);
    assert.equal(active.history[0].at, iso(-30000));
    assert.ok(active.history.every((e) => Number.isFinite(Date.parse(e.at))));
    assert.equal(active.history[2].detail.includes('sk-test1234567890abcdef'), false);
    assert.match(active.history[2].detail, /\[redacted\]/);

    const expired = snap.queue.cards.find((c) => c.id === 'c-expired');
    assert.equal(expired.claim.state, 'expired');
    assert.equal(expired.claim.leaseRemainingMs, 0);
    assert.equal(expired.claim.holder.agent, 'builder');
    assert.deepEqual(expired.history.map((e) => e.type), ['claim_expired']);

    const none = snap.queue.cards.find((c) => c.id === 'c-none');
    assert.equal(none.claim, null);
    assert.deepEqual(none.history, []);

    assert.equal(snap.cardClaims.length, 2);
    assert.equal(snap.cardClaims.find((c) => c.cardId === 'c-active').state, 'active');
    assert.ok(Array.isArray(snap.cardHistory));
    assert.equal(snap.cardHistory.length, 6);

    const serialized = JSON.stringify(snap);
    assert.equal(serialized.includes('tokenHash'), false);
    assert.equal(serialized.includes('a'.repeat(64)), false);
    assert.equal(serialized.includes('sk-test1234567890abcdef'), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('legacy snapshots without claim artifacts stay compatible and additive', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-claims-legacy-'));
  try {
    await writeJson(join(dir, 'queue.json'), { cards: [{ id: 'legacy-card', title: 'Legacy' }] });
    const snap = await collectSnapshot({ queueDir: dir, now: new Date(NOW), statusFile: null });
    const card = snap.queue.cards.find((c) => c.id === 'legacy-card');
    assert.equal(card.claim, null);
    assert.deepEqual(card.history, []);
    assert.deepEqual(snap.cardClaims, []);
    assert.deepEqual(snap.cardHistory, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('malformed, oversized and symlinked claim/history artifacts are ignored safely', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'agent-deck-claims-bad-'));
  try {
    await writeJson(join(dir, 'queue.json'), { cards: [{ id: 'c1', title: 'Card' }] });
    await writeFile(join(dir, CARD_CLAIMS_FILE), '{not json');
    await writeFile(join(dir, CARD_HISTORY_FILE), 'garbage\n{"cardId":"c1","type":"done"}\n');
    const snap = await collectSnapshot({ queueDir: dir, now: new Date(NOW), statusFile: null });
    const card = snap.queue.cards.find((c) => c.id === 'c1');
    assert.equal(card.claim, null);
    // Event with missing at is kept with null timestamp; no crash, no invented time.
    assert.equal(card.history.length, 1);
    assert.equal(card.history[0].at, null);

    // Oversized claims file is ignored (not parsed / no partial leak).
    await writeFile(join(dir, CARD_CLAIMS_FILE), JSON.stringify({ claims: {}, pad: 'x'.repeat(2 * 1024 * 1024 + 10) }));
    assert.deepEqual(readCardClaims(dir, { now: new Date(NOW) }).claims, []);

    // Symlinked artifacts are never followed.
    const targetClaims = join(dir, 'target-claims.json');
    const targetHistory = join(dir, 'target-history.jsonl');
    await writeJson(targetClaims, { claims: { c1: { cardId: 'c1', holder: { agent: 'x', lane: 'main', pid: 1 }, claimedAt: iso(-1000), heartbeatAt: iso(-1000), expiresAt: iso(60000) } } });
    await writeFile(targetHistory, JSON.stringify({ at: iso(-500), cardId: 'c1', type: 'done' }) + '\n');
    await rm(join(dir, CARD_CLAIMS_FILE), { force: true });
    await rm(join(dir, CARD_HISTORY_FILE), { force: true });
    await symlink(targetClaims, join(dir, CARD_CLAIMS_FILE));
    await symlink(targetHistory, join(dir, CARD_HISTORY_FILE));
    assert.deepEqual(readCardClaims(dir, { now: new Date(NOW) }).claims, []);
    assert.deepEqual(readCardHistory(dir).events, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
