import type {AgentDeckSnapshot} from '../types/snapshot.ts';

/**
 * Marks an already-loaded snapshot as stale after a failed refresh so the deck
 * never presents old collector data as live during an outage. Returns a new
 * object and leaves the original snapshot untouched.
 */
export function markSnapshotStale(snapshot: AgentDeckSnapshot): AgentDeckSnapshot {
  if (snapshot.health.stale) return snapshot;
  return {
    ...snapshot,
    health: {
      ...snapshot.health,
      stale: true,
    },
  };
}
