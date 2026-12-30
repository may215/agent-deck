import type {DeckCard, ModelSwitchEvent} from '../types/snapshot.ts';

export const UNKNOWN_MODEL_KEY = '__unknown__';

export function hasModelSource(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export interface ModelBreakdownRow {
  key: string;
  model: string | null;
  isUnknown: boolean;
  cardCount: number;
  doneCount: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  activeTokens: number;
  allTokens: number;
  costUsd: number;
  tokenSharePct: number;
  costSharePct: number;
}

interface ModelAccumulator {
  key: string;
  model: string | null;
  isUnknown: boolean;
  cardCount: number;
  doneCount: number;
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
  activeTokens: number;
  allTokens: number;
  costRaw: number;
}

function round2(value: number): number {
  return Number(value.toFixed(2));
}

function sharePct(part: number, whole: number): number {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return 0;
  const pct = Number(((part / whole) * 100).toFixed(1));
  return Number.isFinite(pct) ? pct : 0;
}

/**
 * Single source of truth for per-model tokens/cost totals, derived only from
 * card.model (never guessed from agent/project/id). Cards without a model
 * source are grouped under UNKNOWN_MODEL_KEY while keeping their tokens/cost.
 * Rows reconcile exactly to sumCardTokenBreakdowns(cards).
 */
export function buildModelBreakdown(cards: readonly DeckCard[]): ModelBreakdownRow[] {
  if (cards.length === 0) return [];

  const groups = new Map<string, ModelAccumulator>();
  let totalAllTokens = 0;
  let totalCostRaw = 0;

  for (const card of cards) {
    const model = hasModelSource(card.model) ? card.model.trim() : null;
    const key = model ?? UNKNOWN_MODEL_KEY;

    let entry = groups.get(key);
    if (!entry) {
      entry = {
        key,
        model,
        isUnknown: model === null,
        cardCount: 0,
        doneCount: 0,
        input: 0,
        output: 0,
        reasoning: 0,
        cacheRead: 0,
        cacheWrite: 0,
        activeTokens: 0,
        allTokens: 0,
        costRaw: 0,
      };
      groups.set(key, entry);
    }

    entry.cardCount += 1;
    if (card.status === 'done') entry.doneCount += 1;

    const tokens = card.tokens;
    if (tokens) {
      const input = tokens.input ?? 0;
      const output = tokens.output ?? 0;
      const reasoning = tokens.reasoning ?? 0;
      const cacheRead = tokens.cacheRead ?? 0;
      const cacheWrite = tokens.cacheWrite ?? 0;
      const active = input + output + reasoning;
      const all = active + cacheRead + cacheWrite;
      entry.input += input;
      entry.output += output;
      entry.reasoning += reasoning;
      entry.cacheRead += cacheRead;
      entry.cacheWrite += cacheWrite;
      entry.activeTokens += active;
      entry.allTokens += all;
      totalAllTokens += all;
    }

    if (typeof card.costUsd === 'number') {
      entry.costRaw += card.costUsd;
      totalCostRaw += card.costUsd;
    }
  }

  const totalCostUsd = round2(totalCostRaw);
  const rows: ModelBreakdownRow[] = Array.from(groups.values()).map((entry) => ({
    key: entry.key,
    model: entry.model,
    isUnknown: entry.isUnknown,
    cardCount: entry.cardCount,
    doneCount: entry.doneCount,
    input: entry.input,
    output: entry.output,
    reasoning: entry.reasoning,
    cacheRead: entry.cacheRead,
    cacheWrite: entry.cacheWrite,
    activeTokens: entry.activeTokens,
    allTokens: entry.allTokens,
    costUsd: round2(entry.costRaw),
    tokenSharePct: 0,
    costSharePct: 0,
  }));

  // Keep per-row rounded costs reconciling exactly to the overall rounded total.
  const roundedSum = round2(rows.reduce((acc, row) => acc + row.costUsd, 0));
  const residual = round2(totalCostUsd - roundedSum);
  if (residual !== 0 && rows.length > 0) {
    let largest = rows[0];
    for (const row of rows) {
      if (row.costUsd > largest.costUsd) largest = row;
    }
    largest.costUsd = round2(largest.costUsd + residual);
  }

  for (const row of rows) {
    row.tokenSharePct = sharePct(row.allTokens, totalAllTokens);
    row.costSharePct = sharePct(row.costUsd, totalCostUsd);
  }

  rows.sort(
    (a, b) =>
      b.allTokens - a.allTokens || b.costUsd - a.costUsd || a.key.localeCompare(b.key)
  );

  return rows;
}

export type ModelSwitchState =
  | {status: 'unknown'; switches: []}
  | {status: 'known'; switches: ModelSwitchEvent[]};

function normalizeSwitchField(value: unknown): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * null/undefined source -> 'unknown' (no source). An array (even empty) ->
 * 'known' with sanitized entries: malformed entries are dropped, empty/blank
 * strings become null, order is preserved.
 */
export function getModelSwitchState(
  source: {modelSwitches?: ModelSwitchEvent[] | null} | null | undefined
): ModelSwitchState {
  const raw: unknown = source?.modelSwitches;
  if (raw === null || raw === undefined || !Array.isArray(raw)) {
    return {status: 'unknown', switches: []};
  }

  const switches: ModelSwitchEvent[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const record = entry as Record<string, unknown>;
    const at = normalizeSwitchField(record.at);
    const from = normalizeSwitchField(record.from);
    const to = normalizeSwitchField(record.to);
    if (at === undefined || from === undefined || to === undefined) continue;
    switches.push({at, from, to});
  }

  return {status: 'known', switches};
}
