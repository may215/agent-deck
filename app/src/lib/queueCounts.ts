import type {
  AgentDeckSnapshot,
  AgentSourceTool,
  CardStatus,
  DeckCard,
  LaneId,
  QueueCounts,
} from '../types/snapshot.ts';
import {DEFAULT_LANE_IDS, isSafeLaneId} from '../types/snapshot.ts';
import type {TranslationDict} from '../i18n/translations.ts';

export interface QueueColumnFilters {
  searchQuery?: string;
  projectFilter?: string;
  agentFilter?: string;
  statusFilter?: 'all' | CardStatus;
  toolFilter?: 'all' | AgentSourceTool;
  hostFilter?: 'all' | string;
  laneFilter?: 'all' | LaneId;
}

export interface QueueColumnView {
  status: CardStatus;
  cards: DeckCard[];
  visibleCount: number;
  totalInColumn: number;
  headerCountLabel: string;
}

/**
 * Single source of truth for deriving queue counts directly from the cards array.
 * Ensures header counts, overview summaries, and done/total counters never lag behind rendered cards.
 */
export function deriveQueueCountsFromCards(cards: readonly DeckCard[]): QueueCounts {
  let waiting = 0;
  let running = 0;
  let parked = 0;
  let doneToday = 0;

  for (const card of cards) {
    if (card.status === 'waiting') waiting += 1;
    else if (card.status === 'running') running += 1;
    else if (card.status === 'parked') parked += 1;
    else if (card.status === 'done') doneToday += 1;
  }

  return {
    waiting,
    running,
    parked,
    doneToday,
    totalToday: cards.length,
  };
}

/**
 * Reconciles queueCounts and totals.today done/total on a snapshot directly from its cards list.
 */
export function reconcileSnapshotCounts(snapshot: AgentDeckSnapshot): AgentDeckSnapshot {
  const counts = deriveQueueCountsFromCards(snapshot.cards);
  snapshot.queueCounts = counts;
  snapshot.totals.today.done = counts.doneToday;
  snapshot.totals.today.total = counts.totalToday;
  return snapshot;
}

export function filterQueueCards(
  cards: readonly DeckCard[],
  filters: QueueColumnFilters = {}
): DeckCard[] {
  const q = (filters.searchQuery ?? '').trim().toLowerCase();
  const projectFilter = filters.projectFilter ?? 'all';
  const agentFilter = filters.agentFilter ?? 'all';
  const statusFilter = filters.statusFilter ?? 'all';
  const toolFilter = filters.toolFilter ?? 'all';
  const hostFilter = filters.hostFilter ?? 'all';
  const laneFilter = filters.laneFilter ?? 'all';

  return cards.filter((card) => {
    if (laneFilter !== 'all' && card.lane !== laneFilter) return false;
    if (projectFilter !== 'all' && card.project !== projectFilter) return false;
    if (agentFilter !== 'all' && card.agent !== agentFilter) return false;
    if (statusFilter !== 'all' && card.status !== statusFilter) return false;
    if (toolFilter !== 'all' && (card.sourceTool ?? 'opencode') !== toolFilter) return false;
    if (hostFilter !== 'all' && (card.hostId ?? 'mac-studio-local') !== hostFilter) return false;
    if (q) {
      const haystack = [
        card.id,
        card.title,
        card.project,
        card.agent,
        card.model,
        card.sourceTool,
        card.hostId,
        card.lastActivity,
        card.currentStep,
        card.lane,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });
}

const COLUMN_ORDER: readonly CardStatus[] = ['waiting', 'running', 'parked', 'done'];

/**
 * Computes each Queue Board column's visible cards and header count directly from the same card array.
 */
export function computeQueueColumnsView(
  cards: readonly DeckCard[],
  filters: QueueColumnFilters = {}
): {
  counts: QueueCounts;
  hasActiveFilters: boolean;
  columns: QueueColumnView[];
} {
  const hasActiveFilters =
    (filters.searchQuery ?? '').trim() !== '' ||
    (filters.projectFilter ?? 'all') !== 'all' ||
    (filters.agentFilter ?? 'all') !== 'all' ||
    (filters.statusFilter ?? 'all') !== 'all' ||
    (filters.toolFilter ?? 'all') !== 'all' ||
    (filters.hostFilter ?? 'all') !== 'all' ||
    (filters.laneFilter ?? 'all') !== 'all';

  const counts = deriveQueueCountsFromCards(cards);
  const filteredCards = filterQueueCards(cards, filters);

  const columns: QueueColumnView[] = COLUMN_ORDER.map((status) => {
    const totalInColumn = cards.filter((c) => c.status === status).length;
    const columnCards = filteredCards.filter((c) => c.status === status);
    return {
      status,
      cards: columnCards,
      visibleCount: columnCards.length,
      totalInColumn,
      headerCountLabel: hasActiveFilters
        ? `${columnCards.length}/${totalInColumn}`
        : String(totalInColumn),
    };
  });

  return {
    counts,
    hasActiveFilters,
    columns,
  };
}

export {DEFAULT_LANE_IDS};
// Backwards-compatible default lane list (main/side); configured lanes are dynamic.
export const LANE_IDS: readonly LaneId[] = DEFAULT_LANE_IDS;

function emptyLaneCounts(): QueueCounts {
  return {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: 0};
}

// Configured lane ids: safe, unique, order preserved; empty/absent falls back to main/side.
export function resolveLaneIds(lanes?: readonly unknown[] | null): LaneId[] {
  const out: LaneId[] = [];
  const seen = new Set<string>();
  for (const lane of lanes ?? []) {
    if (!isSafeLaneId(lane) || seen.has(lane)) continue;
    seen.add(lane);
    out.push(lane);
  }
  return out.length > 0 ? out : [...DEFAULT_LANE_IDS];
}

// Lane ids shown for a snapshot: lane summaries first, then any safe lane on cards;
// snapshots without any lane info fall back to main/side.
export function deriveLaneIds(snapshot: Pick<AgentDeckSnapshot, 'lanes' | 'cards'>): LaneId[] {
  const lanes: unknown[] = [];
  for (const summary of snapshot.lanes ?? []) lanes.push(summary?.lane);
  for (const card of snapshot.cards ?? []) {
    if (card.lane !== null && card.lane !== undefined) lanes.push(card.lane);
  }
  return resolveLaneIds(lanes);
}

export function deriveLaneCounts(
  cards: readonly DeckCard[],
  lanes?: readonly unknown[] | null
): Record<LaneId, QueueCounts> {
  const laneIds = resolveLaneIds(lanes);
  const out: Record<LaneId, QueueCounts> = {};
  for (const lane of laneIds) out[lane] = emptyLaneCounts();
  for (const card of cards) {
    // Cards without a safe/configured lane are excluded from every bucket (never coerced to main).
    const lane = isSafeLaneId(card.lane) ? card.lane : null;
    if (!lane || !out[lane]) continue;
    const counts = out[lane];
    counts.totalToday += 1;
    if (card.status === 'waiting') counts.waiting += 1;
    else if (card.status === 'running') counts.running += 1;
    else if (card.status === 'parked') counts.parked += 1;
    else if (card.status === 'done') counts.doneToday += 1;
  }
  return out;
}

export function deriveSnapshotLaneCounts(snapshot: AgentDeckSnapshot): Record<LaneId, QueueCounts> {
  return deriveLaneCounts(snapshot.cards, deriveLaneIds(snapshot));
}

// main/side use localized labels; any custom lane keeps its raw name.
export function getLaneDisplayLabel(
  lane: LaneId,
  t: Pick<TranslationDict, 'laneMain' | 'laneSide'>
): string {
  if (lane === 'main') return t.laneMain;
  if (lane === 'side') return t.laneSide;
  return lane;
}

export function getLaneFilterOptions(
  snapshot: Pick<AgentDeckSnapshot, 'lanes' | 'cards'>,
  t: Pick<TranslationDict, 'laneMain' | 'laneSide'>
): Array<{value: LaneId; label: string}> {
  return deriveLaneIds(snapshot).map((lane) => ({
    value: lane,
    label: getLaneDisplayLabel(lane, t),
  }));
}

export function isLaneStuck(
  snapshot: AgentDeckSnapshot,
  lane: LaneId,
  silentMinutes = 20
): boolean {
  const laneSummary = snapshot.lanes?.find((entry) => entry.lane === lane);
  if (laneSummary?.stop) return true;
  if (
    (snapshot.alerts ?? []).some(
      (alert) =>
        alert.lane === lane &&
        (alert.id.startsWith('silent-') || alert.id.startsWith('stop-present'))
    )
  ) {
    return true;
  }
  return snapshot.cards.some(
    (card) =>
      card.lane === lane &&
      card.status === 'running' &&
      card.elapsedMinutes !== null &&
      card.elapsedMinutes !== undefined &&
      card.elapsedMinutes >= silentMinutes
  );
}
