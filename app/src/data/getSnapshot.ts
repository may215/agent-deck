import type {AgentDeckSnapshot} from '../types/snapshot.ts';
import {reconcileSnapshotTotals} from '../lib/tokensAnalytics.ts';
import {applyCollectorSnapshot, isCollectorSnapshot} from '../lib/collectorAdapter.ts';
import {MOCK_SNAPSHOT} from './mockSnapshot.ts';

export interface SnapshotQueryOptions {
  simulateStale?: boolean;
}

/**
 * Read-only data boundary. Tries the local collector through the app server
 * proxy (/api/snapshot); when no collector is reachable, falls back to the
 * fictional demo snapshot so the deck always opens. Live queue/counts/
 * totals/alerts/health come from the collector when present.
 */
export async function getSnapshot(
  options: SnapshotQueryOptions = {}
): Promise<AgentDeckSnapshot> {
  const base: AgentDeckSnapshot = structuredClone(MOCK_SNAPSHOT);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const response = await fetch('/api/snapshot', {signal: controller.signal, headers: {accept: 'application/json'}});
    clearTimeout(timer);
    if (response.ok) {
      const data: unknown = await response.json();
      if (isCollectorSnapshot(data)) {
        const live = applyCollectorSnapshot(base, data);
        if (options.simulateStale) live.health.stale = true;
        return reconcileSnapshotTotals(live);
      }
    }
  } catch {
    // No collector reachable: honest demo fallback below.
  }
  if (options.simulateStale) {
    base.health.stale = true;
  }
  return reconcileSnapshotTotals(base);
}
