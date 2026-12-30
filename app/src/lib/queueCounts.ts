import type {
  AgentDeckSnapshot,
  AgentSourceTool,
  CardStatus,
  DeckCard,
  QueueCounts,
} from '../types/snapshot.ts';

export interface QueueColumnFilters {
  searchQuery?: string;
  projectFilter?: string;
  agentFilter?: string;
  statusFilter?: 'all' | CardStatus;
  toolFilter?: 'all' | AgentSourceTool;
  hostFilter?: 'all' | string;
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

  return cards.filter((card) => {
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
    (filters.hostFilter ?? 'all') !== 'all';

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
