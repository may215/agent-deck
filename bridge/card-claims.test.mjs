// Regression tests for exclusive card claims (single holder), listeners,
// lease renewal/expiry watcher and timestamped card history.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CARD_CLAIMS_FILE,
  CARD_HISTORY_FILE,
  DEFAULT_CARD_CLAIMS_CONFIG,
  acquireCardClaim,
  appendCardHistory,
  getCardClaim,
  normalizeCardClaimsConfig,
  readCardClaims,
  readCardHistory,
  releaseCardClaim,
  renewCardClaim,
  sweepExpiredClaims,
  updateClaimSession,
} from './card-claims.mjs';

const T0 = Date.parse('2026-12-31T09:00:00.000Z');
const tempDir = (prefix = 'agent-deck-claims-') => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const cleanup = (dir) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} };
const readFile = (dir, name) => fs.readFileSync(path.join(dir, name), 'utf8');

test('normalizeCardClaimsConfig defaults, env overrides and clamping', () => {
  assert.deepEqual(DEFAULT_CARD_CLAIMS_CONFIG, { enabled: true, leaseMs: 120000, maxHistory: 2000 });
  assert.deepEqual(normalizeCardClaimsConfig(undefined, {}), DEFAULT_CARD_CLAIMS_CONFIG);
  assert.equal(normalizeCardClaimsConfig({ enabled: false }, {}).enabled, false);
  assert.equal(normalizeCardClaimsConfig({}, { AGENT_DECK_BRIDGE_CARD_CLAIMS: '0' }).enabled, false);
  assert.equal(normalizeCardClaimsConfig({ enabled: false }, { AGENT_DECK_BRIDGE_CARD_CLAIMS: '1' }).enabled, true);
  assert.equal(normalizeCardClaimsConfig({ leaseMs: 2000 }, {}).leaseMs, 5000);
  assert.equal(normalizeCardClaimsConfig({}, { AGENT_DECK_BRIDGE_CLAIM_LEASE_MS: '45000' }).leaseMs, 45000);
  assert.equal(normalizeCardClaimsConfig({}, { AGENT_DECK_BRIDGE_CLAIM_HISTORY_MAX: '25' }).maxHistory, 25);
  assert.equal(normalizeCardClaimsConfig({ leaseMs: 999999999 }, {}).leaseMs, 3600000);
});

test('a card can be claimed by exactly one agent; the second becomes a listener', () => {
  const dir = tempDir();
  try {
    const a = acquireCardClaim(dir, {
      cardId: 'card-1', lane: 'main', agent: 'builder', pid: 101, now: T0,
    });
    assert.equal(a.ok, true);
    assert.ok(a.token);
    assert.equal(a.claim.state, 'active');
    assert.equal(a.claim.holder.agent, 'builder');
    assert.equal(a.claim.holder.lane, 'main');
    assert.equal(a.claim.expiresAt, new Date(T0 + 120000).toISOString());
    // Token is never stored in plaintext or exposed on the public claim.
    const rawStore = readFile(dir, CARD_CLAIMS_FILE);
    assert.equal(rawStore.includes(a.token), false);
    assert.equal(JSON.stringify(a.claim).includes('token'), false);

    const b1 = acquireCardClaim(dir, {
      cardId: 'card-1', lane: 'side', agent: 'reviewer', pid: 202, now: T0 + 1000,
    });
    assert.equal(b1.ok, false);
    assert.equal(b1.reason, 'already_claimed');
    assert.equal(b1.holder.agent, 'builder');
    assert.equal(b1.claim.listeners.length, 1);
    assert.equal(b1.claim.listeners[0].agent, 'reviewer');
    assert.equal(b1.claim.listeners[0].attempts, 1);

    // Repeated denials inside the debounce window bump attempts, not history.
    const b2 = acquireCardClaim(dir, {
      cardId: 'card-1', lane: 'side', agent: 'reviewer', pid: 202, now: T0 + 5000,
    });
    assert.equal(b2.ok, false);
    assert.equal(b2.claim.listeners[0].attempts, 2);
    const deniedEvents = readCardHistory(dir).filter((e) => e.type === 'claim_denied');
    assert.equal(deniedEvents.length, 1);

    // Another claim for a different card is independent.
    const other = acquireCardClaim(dir, {
      cardId: 'card-2', lane: 'side', agent: 'reviewer', pid: 202, now: T0 + 2000,
    });
    assert.equal(other.ok, true);
    assert.equal(readCardClaims(dir, { now: T0 + 2000 }).length, 2);
  } finally {
    cleanup(dir);
  }
});

test('renew, session binding, release and history timestamps keep order', () => {
  const dir = tempDir();
  try {
    const a = acquireCardClaim(dir, {
      cardId: 'card-h', lane: 'main', agent: 'builder', pid: 101, now: T0,
    });
    const wrongRenew = renewCardClaim(dir, { cardId: 'card-h', token: 'bad-token', now: T0 + 1000 });
    assert.equal(wrongRenew.ok, false);
    assert.equal(wrongRenew.reason, 'not_holder');

    const s = updateClaimSession(dir, {
      cardId: 'card-h', token: a.token, sessionId: 'ses_123', now: T0 + 1000,
    });
    assert.equal(s.ok, true);
    assert.equal(s.claim.holder.sessionId, 'ses_123');

    const renewed = renewCardClaim(dir, { cardId: 'card-h', token: a.token, now: T0 + 30000 });
    assert.equal(renewed.ok, true);
    assert.equal(renewed.claim.renewals, 1);
    assert.equal(renewed.claim.heartbeatAt, new Date(T0 + 30000).toISOString());
    assert.equal(renewed.claim.expiresAt, new Date(T0 + 30000 + 120000).toISOString());

    appendCardHistory(dir, {
      at: T0 + 31000, cardId: 'card-h', lane: 'main', type: 'started',
      actor: 'builder', holder: { agent: 'builder', lane: 'main', pid: 101, sessionId: 'ses_123' },
      detail: 'queue',
    });
    appendCardHistory(dir, {
      at: T0 + 40000, cardId: 'card-h', lane: 'main', type: 'done',
      actor: 'builder', holder: { agent: 'builder', lane: 'main', pid: 101, sessionId: 'ses_123' },
      to: 'done',
    });
    const wrongRelease = releaseCardClaim(dir, { cardId: 'card-h', token: 'bad-token', now: T0 + 41000 });
    assert.equal(wrongRelease.ok, false);
    const released = releaseCardClaim(dir, { cardId: 'card-h', token: a.token, now: T0 + 41000, reason: 'finished' });
    assert.equal(released.ok, true);
    assert.equal(getCardClaim(dir, 'card-h', { now: T0 + 41000 }), null);

    const events = readCardHistory(dir, { cardId: 'card-h' });
    assert.deepEqual(events.map((e) => e.type), ['claim_acquired', 'started', 'done', 'claim_released']);
    assert.deepEqual(
      events.map((e) => e.at),
      [T0, T0 + 31000, T0 + 40000, T0 + 41000].map((ms) => new Date(ms).toISOString())
    );
    for (const e of events) assert.ok(Number.isFinite(Date.parse(e.at)));

    // After release another agent can claim the same card.
    const b = acquireCardClaim(dir, { cardId: 'card-h', lane: 'side', agent: 'reviewer', pid: 202, now: T0 + 50000 });
    assert.equal(b.ok, true);
    assert.equal(b.claim.holder.agent, 'reviewer');
  } finally {
    cleanup(dir);
  }
});

test('expired lease is swept by watcher and reclaimed by one new holder only', () => {
  const dir = tempDir();
  try {
    const cfg = { enabled: true, leaseMs: 5000, maxHistory: 100 };
    const a = acquireCardClaim(dir, { cardId: 'card-e', lane: 'main', agent: 'builder', pid: 101, now: T0, config: cfg });
    assert.equal(a.ok, true);
    // Before expiry the claim is active and blocks others.
    const early = acquireCardClaim(dir, { cardId: 'card-e', lane: 'side', agent: 'reviewer', pid: 202, now: T0 + 4999, config: cfg });
    assert.equal(early.ok, false);
    // At/after expiry the watcher records claim_expired and frees the card.
    const swept = sweepExpiredClaims(dir, { now: T0 + 5000, config: cfg });
    assert.equal(swept.ok, true);
    assert.equal(swept.expired.length, 1);
    assert.equal(swept.expired[0].cardId, 'card-e');
    assert.equal(swept.expired[0].state, 'expired');
    assert.equal(swept.active, 0);

    const b = acquireCardClaim(dir, { cardId: 'card-e', lane: 'side', agent: 'reviewer', pid: 202, now: T0 + 5001, config: cfg });
    assert.equal(b.ok, true);
    const c = acquireCardClaim(dir, { cardId: 'card-e', lane: 'main', agent: 'builder', pid: 101, now: T0 + 5002, config: cfg });
    assert.equal(c.ok, false);
    assert.equal(c.holder.agent, 'reviewer');

    const events = readCardHistory(dir, { cardId: 'card-e' });
    const types = events.map((e) => e.type);
    assert.deepEqual(types.slice(0, 4), ['claim_acquired', 'claim_denied', 'claim_expired', 'claim_acquired']);
    const expiredEvt = events.find((e) => e.type === 'claim_expired');
    assert.equal(expiredEvt.actor, 'watcher');
    assert.equal(expiredEvt.at, new Date(T0 + 5000).toISOString());

    // A stale holder cannot renew after expiry, and the expired claim is removed.
    const late = renewCardClaim(dir, { cardId: 'card-e', token: a.token, now: T0 + 10000, config: cfg });
    assert.equal(late.ok, false);
    assert.equal(late.reason, 'not_holder');
  } finally {
    cleanup(dir);
  }
});

test('renew after own lease expiry reports lease_expired and requires a fresh claim', () => {
  const dir = tempDir();
  try {
    const cfg = { enabled: true, leaseMs: 5000, maxHistory: 100 };
    const a = acquireCardClaim(dir, { cardId: 'card-r', lane: 'main', agent: 'builder', pid: 101, now: T0, config: cfg });
    const renewed = renewCardClaim(dir, { cardId: 'card-r', token: a.token, now: T0 + 6000, config: cfg });
    assert.equal(renewed.ok, false);
    assert.equal(renewed.reason, 'lease_expired');
    assert.equal(getCardClaim(dir, 'card-r', { now: T0 + 6000, config: cfg }), null);
    const events = readCardHistory(dir, { cardId: 'card-r' });
    assert.equal(events.filter((e) => e.type === 'claim_expired').length, 1);
  } finally {
    cleanup(dir);
  }
});

test('history redacts secrets, validates malformed events, caps length and tolerates symlinks', () => {
  const dir = tempDir();
  try {
    const cfg = { enabled: true, leaseMs: 60000, maxHistory: 3 };
    appendCardHistory(dir, { at: T0, cardId: 'card-s', lane: 'main', type: 'failed', detail: 'token sk-test1234567890abcdef leaked' }, cfg);
    appendCardHistory(dir, { at: T0 + 1, cardId: 'card-s', lane: 'main', type: 'done', detail: 'ok' }, cfg);
    appendCardHistory(dir, { at: T0 + 2, cardId: 'card-s', lane: 'main', type: 'bogus', detail: 'ignored' }, cfg);
    appendCardHistory(dir, { at: T0 + 3, cardId: 'card-s', lane: 'main', type: 'started', detail: 'ghp_abcdefghijklmnopqrstuvwxyz123456' }, cfg);
    appendCardHistory(dir, { at: T0 + 4, cardId: 'card-s', lane: 'main', type: 'waiting', detail: 'wait' }, cfg);
    const raw = readFile(dir, CARD_HISTORY_FILE);
    assert.equal(raw.includes('sk-test1234567890abcdef'), false);
    assert.equal(raw.includes('ghp_abcdefghijklmnopqrstuvwxyz123456'), false);
    assert.ok(raw.includes('[redacted]'));
    // File got capped to newest 3 lines.
    const lines = raw.split('\n').filter((l) => l.trim());
    assert.equal(lines.length, 3);
    const events = readCardHistory(dir, { config: cfg });
    assert.equal(events.length, 3);
    assert.equal(events[0].type, 'done');
    assert.equal(events[1].type, 'started');
    assert.equal(events[2].type, 'waiting');

    // Symlinked history file is never followed.
    const dir2 = tempDir();
    try {
      const target = path.join(dir2, 'target.jsonl');
      fs.writeFileSync(target, JSON.stringify({ at: new Date(T0).toISOString(), cardId: 'x', type: 'done' }) + '\n');
      fs.symlinkSync(target, path.join(dir2, CARD_HISTORY_FILE));
      assert.deepEqual(readCardHistory(dir2), []);
    } finally { cleanup(dir2); }
  } finally {
    cleanup(dir);
  }
});

test('disabled card claims write no files and return disabled results', () => {
  const dir = tempDir();
  try {
    const cfg = { enabled: false, leaseMs: 60000, maxHistory: 100 };
    const res = acquireCardClaim(dir, { cardId: 'card-d', lane: 'main', agent: 'builder', pid: 101, now: T0, config: cfg });
    assert.deepEqual(res, { ok: true, disabled: true, token: null, claim: null });
    assert.equal(appendCardHistory(dir, { at: T0, cardId: 'card-d', type: 'done' }, cfg), null);
    assert.deepEqual(readCardClaims(dir, { config: cfg }), []);
    assert.deepEqual(readCardHistory(dir, { config: cfg }), []);
    assert.equal(fs.existsSync(path.join(dir, CARD_CLAIMS_FILE)), false);
    assert.equal(fs.existsSync(path.join(dir, CARD_HISTORY_FILE)), false);
  } finally {
    cleanup(dir);
  }
});
