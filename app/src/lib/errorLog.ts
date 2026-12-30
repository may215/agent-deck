import {APP_VERSION} from '../config/version.ts';

export interface ErrorLogEntry {
  id: string;
  version: string;
  timestamp: string;
  source: string;
  message: string;
  detail?: string;
}

const STORAGE_KEY = 'agent_deck_error_logs_v1';
const MAX_LOGS = 50;
const listeners = new Set<() => void>();

function readLogs(): ErrorLogEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLogs(entries: ErrorLogEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_LOGS)));
  } catch {
    // Ignore storage quota issues in restricted browser contexts
  }
  listeners.forEach((cb) => cb());
}

export function logError(source: string, message: string, detail?: string): ErrorLogEntry {
  const entry: ErrorLogEntry = {
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    version: APP_VERSION,
    timestamp: new Date().toISOString(),
    source,
    message,
    detail,
  };
  const current = readLogs();
  writeLogs([entry, ...current]);
  return entry;
}

export function getErrorLogs(versionFilter?: string): ErrorLogEntry[] {
  const all = readLogs();
  if (!versionFilter) return all;
  return all.filter((entry) => entry.version === versionFilter);
}

export function clearErrorLogs(): void {
  writeLogs([]);
}

export function subscribeErrorLogs(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
