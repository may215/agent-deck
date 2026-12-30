import type {
  AgentDeckSnapshot,
  AgentSourceTool,
  HostNodeSummary,
} from '../types/snapshot.ts';

export const SOURCE_TOOL_IDS: readonly AgentSourceTool[] = [
  'opencode',
  'claude-code',
  'codex',
  'generic-queue',
];

export function getSourceToolLabel(
  tool: AgentSourceTool | undefined,
  locale: 'he' | 'en'
): string {
  switch (tool ?? 'opencode') {
    case 'opencode':
      return 'OpenCode';
    case 'claude-code':
      return 'Claude Code';
    case 'codex':
      return 'Codex';
    case 'generic-queue':
      return locale === 'he' ? 'תור generic queue.json' : 'queue.json';
  }
}

export function getHostDisplayName(
  snapshot: AgentDeckSnapshot,
  hostId: string | undefined
): string {
  if (!hostId) return '—';
  return snapshot.hosts?.find((h) => h.id === hostId)?.name ?? hostId;
}

export function summarizeByTool(snapshot: AgentDeckSnapshot): Array<{
  tool: AgentSourceTool;
  totalCards: number;
  running: number;
  done: number;
  waitingOrParked: number;
}> {
  return SOURCE_TOOL_IDS.map((tool) => {
    const cards = snapshot.cards.filter((c) => (c.sourceTool ?? 'opencode') === tool);
    return {
      tool,
      totalCards: cards.length,
      running: cards.filter((c) => c.status === 'running').length,
      done: cards.filter((c) => c.status === 'done').length,
      waitingOrParked: cards.filter((c) => c.status === 'waiting' || c.status === 'parked').length,
    };
  });
}

export function getStaleHosts(snapshot: AgentDeckSnapshot): HostNodeSummary[] {
  return (snapshot.hosts ?? []).filter((host) => host.stale || !host.reachable);
}

/**
 * Redacts credentials, bearer tokens, provider prefixes, and webhook URLs
 * before displaying or exporting host/collector diagnostics in the UI.
 */
export function redactSensitiveText(input: string): string {
  return input
    .replace(/Bearer\s+[A-Za-z0-9._\-~+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9]{10,}|xox[baprs]-[A-Za-z0-9-]{8,})\b/g, '[REDACTED_TOKEN]')
    .replace(/https?:\/\/[^/\s:@]+:[^/\s@]+@[^\s]+/gi, 'https://[REDACTED_HOST]')
    .replace(/https:\/\/hooks\.slack\.com\/services\/[^\s]+/gi, 'https://hooks.slack.com/services/[REDACTED]')
    .replace(/https:\/\/discord\.com\/api\/webhooks\/[^\s]+/gi, 'https://discord.com/api/webhooks/[REDACTED]');
}

export function isLocalOrTailscaleEndpoint(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true;
    // Tailscale CGNAT IPv4 range: 100.64.0.0/10 (100.64.x.x - 100.127.x.x) or *.ts.net MagicDNS
    if (host.endsWith('.ts.net')) return true;
    const parts = host.split('.').map(Number);
    if (
      parts.length === 4 &&
      parts.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) &&
      parts[0] === 100 &&
      parts[1] >= 64 &&
      parts[1] <= 127
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export interface GenericQueueValidationResult {
  valid: boolean;
  cardCount: number;
  errors: string[];
}

export function validateGenericQueuePayload(raw: unknown): GenericQueueValidationResult {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object') {
    return {valid: false, cardCount: 0, errors: ['Root payload must be a JSON object']};
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.version !== 'string' || !obj.version.trim()) {
    errors.push('Missing string field "version"');
  }
  if (!Array.isArray(obj.cards)) {
    errors.push('Missing array field "cards"');
    return {valid: false, cardCount: 0, errors};
  }
  obj.cards.forEach((card, idx) => {
    if (!card || typeof card !== 'object') {
      errors.push(`cards[${idx}] must be an object`);
      return;
    }
    const c = card as Record<string, unknown>;
    if (typeof c.id !== 'string' || !c.id.trim()) errors.push(`cards[${idx}].id missing`);
    if (typeof c.title !== 'string' || !c.title.trim()) errors.push(`cards[${idx}].title missing`);
    if (
      c.status !== 'waiting' &&
      c.status !== 'running' &&
      c.status !== 'parked' &&
      c.status !== 'done'
    ) {
      errors.push(`cards[${idx}].status must be waiting|running|parked|done`);
    }
  });
  return {
    valid: errors.length === 0,
    cardCount: obj.cards.length,
    errors,
  };
}

/**
 * Constant-time style token comparison for per-host snapshot push/pull auth.
 */
export function verifyHostPushToken(
  providedToken: string | null | undefined,
  expectedToken: string | null | undefined
): boolean {
  const a = (providedToken ?? '').trim();
  const b = (expectedToken ?? '').trim();
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface RemoteHostMergeOptions {
  remoteHost: HostNodeSummary;
  remoteEndpointUrl: string;
  providedToken: string;
  expectedToken: string;
}

export type RemoteHostMergeResult =
  | {ok: true; snapshot: AgentDeckSnapshot; staleHosts: HostNodeSummary[]}
  | {ok: false; reason: 'invalid-token' | 'unsafe-endpoint'; error: string};

export function mergeRemoteHostSnapshots(
  primary: AgentDeckSnapshot,
  remote: AgentDeckSnapshot,
  options: RemoteHostMergeOptions
): RemoteHostMergeResult {
  if (!verifyHostPushToken(options.providedToken, options.expectedToken)) {
    return {
      ok: false,
      reason: 'invalid-token',
      error: `Rejected snapshot from host "${options.remoteHost.id}": invalid per-host token.`,
    };
  }
  if (!isLocalOrTailscaleEndpoint(options.remoteEndpointUrl)) {
    return {
      ok: false,
      reason: 'unsafe-endpoint',
      error: `Rejected host "${options.remoteHost.id}": endpoint must use localhost or Tailscale.`,
    };
  }

  const next: AgentDeckSnapshot = structuredClone(primary);
  const existingCardIds = new Set(next.cards.map((c) => c.id));
  for (const card of remote.cards) {
    if (!existingCardIds.has(card.id)) {
      next.cards.push({...card, hostId: card.hostId ?? options.remoteHost.id});
      existingCardIds.add(card.id);
    }
  }

  const existingSessionIds = new Set(next.sessions.map((s) => s.id));
  for (const session of remote.sessions) {
    if (!existingSessionIds.has(session.id)) {
      next.sessions.push({...session, hostId: session.hostId ?? options.remoteHost.id});
      existingSessionIds.add(session.id);
    }
  }

  const mergedHosts = [...(next.hosts ?? [])];
  const existingIdx = mergedHosts.findIndex((h) => h.id === options.remoteHost.id);
  if (existingIdx >= 0) {
    mergedHosts[existingIdx] = options.remoteHost;
  } else {
    mergedHosts.push(options.remoteHost);
  }
  next.hosts = mergedHosts;

  // Reconcile queueCounts directly from merged cards
  next.queueCounts = {
    waiting: next.cards.filter((c) => c.status === 'waiting').length,
    running: next.cards.filter((c) => c.status === 'running').length,
    parked: next.cards.filter((c) => c.status === 'parked').length,
    doneToday: next.cards.filter((c) => c.status === 'done').length,
    totalToday: next.cards.length,
  };
  next.totals.today.done = next.queueCounts.doneToday;
  next.totals.today.total = next.queueCounts.totalToday;

  const staleHosts = getStaleHosts(next);
  return {ok: true, snapshot: next, staleHosts};
}

