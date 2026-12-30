// Agent Deck collector core — read-only, local-first, zero dependencies.
// Reads a queue directory (queue.json, reports/, STOP) and an optional
// status probe JSON, emits the normalized snapshot contract.
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export const CONTRACT_VERSION = '1.0.0';
export const COLLECTOR_VERSION = '1.1.0';

const SECRET_PATTERNS = [
  /\b(sk-[A-Za-z0-9_-]{16,})\b/g,
  /\b(ghp_[A-Za-z0-9]{20,})\b/g,
  /\b(xox[baprs]-[A-Za-z0-9-]{10,})\b/g,
  /\b(api[_-]?key|password|secret|token)\s*[:=]\s*\S+/gi,
];

export function redact(text) {
  if (typeof text !== 'string') return text;
  let out = text;
  for (const re of SECRET_PATTERNS) out = out.replace(re, '[redacted]');
  return out;
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export function deriveCounts(cards) {
  const counts = { waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: cards.length };
  for (const card of cards) {
    if (card.status === 'waiting') counts.waiting += 1;
    else if (card.status === 'running') counts.running += 1;
    else if (card.status === 'parked') counts.parked += 1;
    else if (card.status === 'done') counts.doneToday += 1;
  }
  return counts;
}

export function deriveAlerts({ cards, counts, stopPresent, silentMinutes = 20, now = Date.now() }) {
  const alerts = [];
  if (stopPresent) {
    alerts.push({ id: 'stop-present', severity: 'warning', kind: 'stop', message: 'STOP file present — queue paused', since: null });
  }
  if (counts.waiting === 0 && counts.running === 0 && counts.parked === 0) {
    alerts.push({ id: 'queue-empty', severity: 'info', kind: 'queue-empty', message: 'Queue is empty — agent has no work', since: null });
  }
  for (const card of cards) {
    if (card.status === 'parked') {
      alerts.push({ id: `needs-decision-${card.id}`, severity: 'warning', kind: 'needs-decision', cardId: card.id, message: `Needs decision: ${card.title}`, since: card.updatedAt ?? null });
    }
    if (card.status === 'done' && card.verified !== true) {
      alerts.push({ id: `unverified-${card.id}`, severity: 'warning', kind: 'unverified-done', cardId: card.id, message: `Done claimed without verification: ${card.title}`, since: card.updatedAt ?? null });
    }
    if (card.status === 'running' && card.lastActivityAt) {
      const silentMs = now - Date.parse(card.lastActivityAt);
      if (Number.isFinite(silentMs) && silentMs > silentMinutes * 60_000) {
        alerts.push({ id: `silent-${card.id}`, severity: 'critical', kind: 'silent-card', cardId: card.id, message: `Silent ${Math.floor(silentMs / 60_000)}m: ${card.title}`, since: card.lastActivityAt });
      }
    }
  }
  return alerts;
}

export function deriveTotals(cards) {
  const totals = { tokensToday: 0, costTodayUsd: 0, completedToday: 0 };
  for (const card of cards) {
    totals.tokensToday += Number(card.tokens) || 0;
    totals.costTodayUsd += Number(card.costUsd) || 0;
    if (card.status === 'done') totals.completedToday += 1;
  }
  totals.costTodayUsd = Math.round(totals.costTodayUsd * 100) / 100;
  totals.costPerCompletedCardUsd = totals.completedToday > 0
    ? Math.round((totals.costTodayUsd / totals.completedToday) * 100) / 100
    : null;
  return totals;
}

export async function collectSnapshot({ queueDir, statusFile = null, silentMinutes = 20, now = new Date() } = {}) {
  const queue = (await readJson(join(queueDir, 'queue.json'))) ?? { cards: [] };
  const rawCards = Array.isArray(queue.cards) ? queue.cards : [];
  const cards = rawCards.map((card) => ({
    ...card,
    title: redact(String(card.title ?? card.id ?? 'Untitled card')),
    report: card.report ? redact(String(card.report)) : null,
  }));
  const stopPresent = await exists(join(queueDir, 'STOP'));
  const status = statusFile ? await readJson(statusFile) : null;
  let reportFiles = [];
  try {
    reportFiles = (await readdir(join(queueDir, 'reports'))).filter((name) => name.endsWith('.md') || name.endsWith('.json'));
  } catch {
    reportFiles = [];
  }
  const counts = deriveCounts(cards);
  return {
    contractVersion: CONTRACT_VERSION,
    collectorVersion: COLLECTOR_VERSION,
    sampledAt: now.toISOString(),
    stale: false,
    host: { queueDir, stopPresent, status: status ?? null, reportCount: reportFiles.length },
    queue: { counts, cards },
    sessions: Array.isArray(status?.sessions) ? status.sessions : [],
    alerts: deriveAlerts({ cards, counts, stopPresent, silentMinutes, now: now.getTime() }),
    totals: deriveTotals(cards),
  };
}
