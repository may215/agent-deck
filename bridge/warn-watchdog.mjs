// Warn-only watchdog thresholds (stall without events, repeated identical
// failures, high turn count). Never aborts or interrupts a session.
// Original implementation inspired by the warn-only watchdog pattern in
// sdairs/agy-opencode-workers (MIT).

export const DEFAULT_WARN_WATCHDOG_CONFIG = Object.freeze({
  enabled: true,
  stallWarnMs: 90 * 1000,
  loopWarnCount: 4,
  turnWarn: 40,
});

function parseEnvBool(value) {
  if (value === undefined || value === null || value === '') return null;
  const v = String(value).trim().toLowerCase();
  if (['1', 'true', 'on', 'yes'].includes(v)) return true;
  if (['0', 'false', 'off', 'no'].includes(v)) return false;
  return null;
}

function intInRange(value, fallback, min, max) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), min), max);
}

export function normalizeWarnWatchdogConfig(raw = {}, env = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const envEnabled = parseEnvBool(env.AGENT_DECK_BRIDGE_WARN_WATCHDOG);
  const enabled = envEnabled !== null ? envEnabled : src.enabled !== false;
  const envStall = env.AGENT_DECK_BRIDGE_STALL_WARN_MS;
  const stallFromSec = src.stallWarnSec !== undefined && src.stallWarnSec !== null
    ? Number(src.stallWarnSec) * 1000
    : null;
  const stallRaw = envStall !== undefined && envStall !== ''
    ? envStall
    : (src.stallWarnMs !== undefined && src.stallWarnMs !== null ? src.stallWarnMs : stallFromSec);
  const envLoop = env.AGENT_DECK_BRIDGE_LOOP_WARN_COUNT;
  const envTurn = env.AGENT_DECK_BRIDGE_TURN_WARN;
  return {
    enabled,
    stallWarnMs: intInRange(
      stallRaw !== undefined && stallRaw !== null ? stallRaw : DEFAULT_WARN_WATCHDOG_CONFIG.stallWarnMs,
      DEFAULT_WARN_WATCHDOG_CONFIG.stallWarnMs,
      50,
      24 * 60 * 60 * 1000
    ),
    loopWarnCount: intInRange(
      envLoop !== undefined && envLoop !== '' ? envLoop : src.loopWarnCount,
      DEFAULT_WARN_WATCHDOG_CONFIG.loopWarnCount,
      2,
      1000
    ),
    turnWarn: intInRange(
      envTurn !== undefined && envTurn !== '' ? envTurn : src.turnWarn,
      DEFAULT_WARN_WATCHDOG_CONFIG.turnWarn,
      1,
      10000
    ),
  };
}

function messageList(messages) {
  const list = messages?.data ?? messages ?? [];
  return Array.isArray(list) ? list : [];
}

function toolParts(messages) {
  const calls = [];
  for (const message of messageList(messages)) {
    const parts = message?.parts ?? message?.content ?? [];
    for (const part of Array.isArray(parts) ? parts : []) {
      if (!part || typeof part !== 'object') continue;
      const isTool = typeof part.type === 'string' && part.type.startsWith('tool');
      if (!isTool && !part.state && !part.tool && !part.toolName) continue;
      const state = part.state && typeof part.state === 'object' ? part.state : {};
      const inv = part.toolInvocation && typeof part.toolInvocation === 'object' ? part.toolInvocation : {};
      const tool = String(part.tool ?? part.toolName ?? state.tool ?? inv.toolName ?? part.name ?? 'tool').toLowerCase();
      const input = state.input ?? part.input ?? part.args ?? inv.args ?? part.arguments ?? {};
      const command = typeof input === 'string'
        ? input
        : (input && typeof input === 'object' ? (input.command ?? input.cmd ?? input.path ?? input.filePath ?? '') : (part.command ?? ''));
      if (typeof command !== 'string' || !command.trim()) continue;
      const status = String(state.status ?? part.status ?? '').toLowerCase();
      const errorText = String(state.error ?? part.error ?? '');
      const metadata = state.metadata && typeof state.metadata === 'object'
        ? state.metadata
        : (part.metadata && typeof part.metadata === 'object' ? part.metadata : {});
      let exitCode = null;
      for (const key of ['exitCode', 'exit_code', 'exit', 'code']) {
        const v = metadata[key] ?? part[key];
        if (typeof v === 'number' && Number.isFinite(v)) { exitCode = v; break; }
      }
      let failed = status === 'error' || status === 'failed' || status === 'failure'
        || part.isError === true || part.is_error === true || Boolean(errorText)
        || (exitCode !== null && exitCode !== 0);
      if (exitCode === null) exitCode = failed ? 1 : 0;
      calls.push({
        id: String(part.callID ?? part.callId ?? part.id ?? state.id ?? ''),
        tool,
        target: command.split(/\r?\n/)[0].trim().slice(0, 100),
        failed,
      });
    }
  }
  return calls;
}

export function countAssistantTurns(messages) {
  let count = 0;
  for (const message of messageList(messages)) {
    const role = message?.role ?? message?.info?.role ?? message?.type;
    if (role === 'assistant') count += 1;
  }
  return count;
}

export function extractTurnCount(info, messages) {
  for (const value of [info?.turns, info?.turn_count, info?.turnCount, info?.steps]) {
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return Math.floor(value);
  }
  return countAssistantTurns(messages);
}

export function extractFailureStreak(messages) {
  const calls = toolParts(messages);
  let lastSignature = null;
  let streak = 0;
  let maxStreak = 0;
  for (const call of calls) {
    if (!call.failed) {
      lastSignature = null;
      streak = 0;
      continue;
    }
    const signature = `${call.tool}:${call.target}`;
    if (signature === lastSignature) streak += 1;
    else {
      lastSignature = signature;
      streak = 1;
    }
    if (streak > maxStreak) maxStreak = streak;
  }
  return { signature: lastSignature, streak, max_streak: maxStreak, signatures: calls.length };
}

// Evaluates warn-only thresholds. Pure function: never mutates state, never
// returns an abort decision. `lastEventAt` is epoch ms of the last observed
// session progress event.
export function evaluateWarnWatchdog({
  lastEventAt = null,
  now = Date.now(),
  info = null,
  messages = null,
  config = {},
} = {}) {
  const cfg = normalizeWarnWatchdogConfig(config, {});
  if (!cfg.enabled) {
    return { enabled: false, warnings: [], turns: 0, idle_ms: null, failure_streak: 0 };
  }
  const nowMs = typeof now === 'number' ? now : Date.now();
  const turns = extractTurnCount(info, messages);
  const streak = extractFailureStreak(messages);
  const idleMs = typeof lastEventAt === 'number' && Number.isFinite(lastEventAt)
    ? Math.max(0, nowMs - lastEventAt)
    : null;
  const at = new Date(nowMs).toISOString();
  const warnings = [];
  if (idleMs !== null && idleMs >= cfg.stallWarnMs) {
    warnings.push({
      code: 'stall',
      message: `no events for ${Math.round(idleMs / 1000)}s (warn threshold ${Math.round(cfg.stallWarnMs / 1000)}s)`,
      observed_ms: idleMs,
      threshold_ms: cfg.stallWarnMs,
      at,
    });
  }
  if (streak.streak >= cfg.loopWarnCount && streak.signature) {
    warnings.push({
      code: 'repeated_failure',
      message: `${streak.streak} consecutive failures on ${streak.signature}`,
      signature: streak.signature,
      observed: streak.streak,
      threshold: cfg.loopWarnCount,
      at,
    });
  }
  if (turns >= cfg.turnWarn) {
    warnings.push({
      code: 'high_turns',
      message: `turn count ${turns} (warn threshold ${cfg.turnWarn})`,
      observed: turns,
      threshold: cfg.turnWarn,
      at,
    });
  }
  return {
    enabled: true,
    warnings,
    turns,
    idle_ms: idleMs,
    failure_streak: streak.streak,
  };
}
