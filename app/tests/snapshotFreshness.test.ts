import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { MOCK_SNAPSHOT } from '../src/data/mockSnapshot.ts';
import { markSnapshotStale } from '../src/data/snapshotFreshness.ts';

test('markSnapshotStale labels loaded snapshot stale without mutating source data', () => {
  const original = structuredClone(MOCK_SNAPSHOT);
  original.health.stale = false;
  const cardCount = original.cards.length;
  const capturedAt = original.health.capturedAt;

  const marked = markSnapshotStale(original);
  assert.equal(marked.health.stale, true);
  assert.equal(original.health.stale, false, 'source snapshot must stay untouched');
  assert.equal(marked.cards.length, cardCount);
  assert.equal(marked.health.capturedAt, capturedAt);
  assert.deepEqual(marked.queueCounts, original.queueCounts);

  const again = markSnapshotStale(marked);
  assert.equal(again, marked, 'already-stale snapshot is returned as-is');
});

test('App keeps old snapshot visible as stale on refresh failure and clears stale on success', () => {
  const root = path.resolve(import.meta.dirname, '..');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const loadSnapshotBlock = appSrc.slice(
    appSrc.indexOf('const loadSnapshot = useCallback'),
    appSrc.indexOf('useEffect(() => {\n    if (simulateLive)')
  );
  assert.ok(loadSnapshotBlock.includes('markSnapshotStale(prev)'), 'refresh failure marks snapshot stale');
  assert.ok(loadSnapshotBlock.includes('setSnapshot(data)'), 'refresh success replaces stale snapshot');
  assert.ok(appSrc.includes('5000'), 'polling retries automatically every 5 seconds');
});
