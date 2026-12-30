import test from 'node:test';
import assert from 'node:assert/strict';
import { isAllowed, isShabbat, isChag, sunsetUtc, isChildExited } from './guard.mjs';

test('weekday daytime is allowed (Wed 30 Dec 2026 10:00 Israel)', () => {
  assert.equal(isAllowed(new Date('2026-12-30T08:00:00Z')), true);
});

test('Friday after candle lighting and Saturday daytime are blocked; Saturday night allowed', () => {
  const friSunset = sunsetUtc(2026, 12, 30 + 2); // Fri 1 Jan 2027 local date
  const friEvening = new Date(friSunset + 60 * 60000);
  assert.equal(isShabbat(friEvening), true);
  assert.equal(isShabbat(new Date('2027-01-02T10:00:00Z')), true); // Saturday daytime Israel
  const satNight = new Date(sunsetUtc(2027, 1, 2) + 90 * 60000);
  assert.equal(isShabbat(satNight), false);
});

test('supervisor treats a signal-terminated child as exited so it restarts after pause', () => {
  assert.equal(isChildExited(null), false);
  assert.equal(isChildExited({ exitCode: null, signalCode: null }), false);
  assert.equal(isChildExited({ exitCode: 0, signalCode: null }), true);
  assert.equal(isChildExited({ exitCode: null, signalCode: 'SIGTERM' }), true);
});

test('Israeli chag is blocked from erev sunset and allowed after it ends', () => {
  // 2027-04-22 Pesach day 1: blocked at eve sunset and during the day; allowed after 2027-04-23 nightfall.
  assert.equal(isChag(new Date('2027-04-21T16:30:00Z')), true);
  assert.equal(isChag(new Date('2027-04-22T09:00:00Z')), true);
  assert.equal(isChag(new Date('2027-04-25T09:00:00Z')), false);
  assert.equal(isAllowed(new Date('2027-04-23T20:00:00Z')), false);
});
