import type {AgentDeckSnapshot} from '../types/snapshot.ts';
import {reconcileSnapshotTotals} from '../lib/tokensAnalytics.ts';
import {MOCK_SNAPSHOT} from './mockSnapshot.ts';
import {applyCollectorSnapshot, isCollectorSnapshot} from '../lib/collectorAdapter.ts';

export interface SnapshotQueryOptions {
  simulateStale?: boolean;
  sourceMode?: 'demo' | 'collector';
  collectorUrl?: string;
}

/**
 * Clean read-only data boundary for Agent Deck.
 * Defaults to the reconciled fictional Demo snapshot (`MOCK_SNAPSHOT`).
 * When explicitly pointed to a localhost/Tailscale collector in `collector` mode,
 * requests `GET <collectorUrl>/api/snapshot` and reconciles counts/totals identically.
 */
export async function getSnapshot(
  options: SnapshotQueryOptions = {}
): Promise<AgentDeckSnapshot> {
  if (options.sourceMode === 'collector' && options.collectorUrl) {
    const trimmed = options.collectorUrl.trim().replace(/\/+$/, '');
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('Collector URL must use http or https');
    }
    const res = await fetch(`${trimmed}/api/snapshot`, {
      headers: {Accept: 'application/json'},
    });
    if (!res.ok) {
      throw new Error(`Collector returned HTTP ${res.status}`);
    }
    const remote = (await res.json()) as Record<string, unknown>;
    if (isCollectorSnapshot(remote)) {
      const live = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), remote);
      if (options.simulateStale) {
        live.health.stale = true;
      }
      return reconcileSnapshotTotals(live);
    }
    const direct = remote as unknown as AgentDeckSnapshot;
    if (options.simulateStale) {
      direct.health.stale = true;
    }
    return reconcileSnapshotTotals(direct);
  }

  const clone: AgentDeckSnapshot = structuredClone(MOCK_SNAPSHOT);
  if (options.simulateStale) {
    clone.health.stale = true;
  }
  return reconcileSnapshotTotals(clone);
}
