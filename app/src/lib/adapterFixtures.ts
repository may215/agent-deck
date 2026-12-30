import type {AgentDeckSnapshot, DeckCard} from '../types/snapshot.ts';
import {reconcileSnapshotTotals} from './tokensAnalytics.ts';
import {validateGenericQueuePayload} from './multiAdapterHosts.ts';

export interface ClaudeCodeFixture {
  hostId: string;
  capturedAt: string;
  sessions: Array<{
    sessionId: string;
    project: string;
    taskTitle: string;
    status: 'running' | 'done' | 'parked';
    model: string;
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    costUsd: number;
    lastHook: string;
  }>;
}

export interface CodexFixture {
  hostId: string;
  capturedAt: string;
  runs: Array<{
    runId: string;
    repo: string;
    promptTitle: string;
    state: 'queued' | 'active' | 'completed';
    model: string;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
    verifiedTestsPassed?: number;
    verifiedTestsTotal?: number;
  }>;
}

export interface GenericQueueFixture {
  version: string;
  hostId: string;
  capturedAt: string;
  cards: Array<{
    id: string;
    title: string;
    status: 'waiting' | 'running' | 'parked' | 'done';
    project: string;
    agent?: string;
    tokensInput?: number;
    tokensOutput?: number;
    costUsd?: number;
  }>;
}

export const FICTIONAL_CLAUDE_CODE_FIXTURE: ClaudeCodeFixture = {
  hostId: 'mac-studio-local',
  capturedAt: '2026-12-30T08:15:00Z',
  sessions: [
    {
      sessionId: 'cc_ses_01',
      project: 'demo-crm',
      taskTitle: 'Refactor invoice VAT rounding helper',
      status: 'running',
      model: 'claude-sonnet-demo',
      inputTokens: 42000,
      outputTokens: 3200,
      cacheReadTokens: 120000,
      costUsd: 0.24,
      lastHook: 'PostToolUse: Bash(npm test)',
    },
    {
      sessionId: 'cc_ses_02',
      project: 'demo-billing',
      taskTitle: 'Add webhook HMAC verifier unit tests',
      status: 'done',
      model: 'claude-sonnet-demo',
      inputTokens: 28000,
      outputTokens: 2100,
      cacheReadTokens: 84000,
      costUsd: 0.16,
      lastHook: 'Stop: verified 28/28 tests',
    },
  ],
};

export const FICTIONAL_CODEX_FIXTURE: CodexFixture = {
  hostId: 'eu-vps-tailscale',
  capturedAt: '2026-12-30T08:16:00Z',
  runs: [
    {
      runId: 'codex_run_01',
      repo: 'demo-billing',
      promptTitle: 'Generate UTF-8 BOM CSV serializer',
      state: 'queued',
      model: 'codex-demo-1',
      inputTokens: 0,
      outputTokens: 0,
      costUsd: 0,
    },
    {
      runId: 'codex_run_02',
      repo: 'demo-crm',
      promptTitle: 'Audit SQL composite index selectivity',
      state: 'completed',
      model: 'codex-demo-1',
      inputTokens: 35000,
      outputTokens: 2800,
      costUsd: 0.19,
      verifiedTestsPassed: 14,
      verifiedTestsTotal: 14,
    },
  ],
};

export const FICTIONAL_GENERIC_QUEUE_FIXTURE: GenericQueueFixture = {
  version: '1.0',
  hostId: 'mac-studio-local',
  capturedAt: '2026-12-30T08:17:00Z',
  cards: [
    {
      id: 'gq-01',
      title: 'Nightly dependency license check',
      status: 'waiting',
      project: 'demo-crm',
      agent: 'ci-bot',
    },
    {
      id: 'gq-02',
      title: 'Verify sitemap and manifest integrity',
      status: 'done',
      project: 'demo-crm',
      agent: 'ci-bot',
      tokensInput: 12000,
      tokensOutput: 900,
      costUsd: 0.05,
    },
  ],
};

function buildBaseSnapshot(capturedAt: string, cards: DeckCard[]): AgentDeckSnapshot {
  const waiting = cards.filter((c) => c.status === 'waiting').length;
  const running = cards.filter((c) => c.status === 'running').length;
  const parked = cards.filter((c) => c.status === 'parked').length;
  const doneToday = cards.filter((c) => c.status === 'done').length;
  const totalToday = cards.length;
  const dateStr = capturedAt.slice(0, 10);

  const raw: AgentDeckSnapshot = {
    health: {
      hostReachable: true,
      opencodeVersion: '2.6.7',
      stopPresent: false,
      queuePaused: false,
      stale: false,
      capturedAt,
    },
    queueCounts: {
      waiting,
      running,
      parked,
      doneToday,
      totalToday,
    },
    cards,
    sessions: [],
    alerts: [],
    totals: {
      today: {
        tokens: 0,
        costUsd: 0,
        done: doneToday,
        total: totalToday,
      },
      sevenDays: {
        tokens: 0,
        costUsd: 0,
        daily: [{date: dateStr, tokens: 0, costUsd: 0, done: doneToday}],
      },
    },
  };

  return reconcileSnapshotTotals(raw);
}

export function normalizeClaudeCodeFixture(fixture: ClaudeCodeFixture): AgentDeckSnapshot {
  const cards: DeckCard[] = fixture.sessions.map((s) => ({
    id: s.sessionId,
    title: s.taskTitle,
    status: s.status,
    project: s.project,
    agent: 'claude-code',
    model: s.model,
    startedAt: fixture.capturedAt.slice(11, 16),
    elapsedMinutes: 8,
    lastActivity: s.lastHook,
    tokens: {
      input: s.inputTokens,
      output: s.outputTokens,
      reasoning: 0,
      cacheRead: s.cacheReadTokens,
      cacheWrite: 0,
    },
    costUsd: s.costUsd,
    budget: {maxMinutes: 30, maxTokens: 200000},
    currentStep: s.lastHook,
    stopCondition: 'Hook transcript verified',
    decisionPrompt: null,
    sessionId: s.sessionId,
    reportText: s.status === 'done' ? `Completed via ${s.lastHook}` : null,
    verification:
      s.status === 'done'
        ? {
            status: 'verified',
            claimed: s.lastHook,
            evidence: s.lastHook,
            testsPassed: 28,
            testsTotal: 28,
          }
        : null,
    sourceTool: 'claude-code',
    hostId: fixture.hostId,
  }));
  return buildBaseSnapshot(fixture.capturedAt, cards);
}

export function normalizeCodexFixture(fixture: CodexFixture): AgentDeckSnapshot {
  const cards: DeckCard[] = fixture.runs.map((r) => {
    const status = r.state === 'queued' ? 'waiting' : r.state === 'active' ? 'running' : 'done';
    const hasTokens = r.inputTokens + r.outputTokens > 0;
    return {
      id: r.runId,
      title: r.promptTitle,
      status,
      project: r.repo,
      agent: 'codex',
      model: r.model,
      startedAt: status === 'waiting' ? null : fixture.capturedAt.slice(11, 16),
      elapsedMinutes: status === 'waiting' ? null : 6,
      lastActivity: `codex:${r.state}`,
      tokens: hasTokens
        ? {
            input: r.inputTokens,
            output: r.outputTokens,
            reasoning: 0,
            cacheRead: 0,
            cacheWrite: 0,
          }
        : null,
      costUsd: hasTokens ? r.costUsd : null,
      budget: {maxMinutes: 25, maxTokens: 120000},
      currentStep: status === 'waiting' ? null : `Codex ${r.state}`,
      stopCondition: 'Codex session verification passes',
      decisionPrompt: null,
      sessionId: status === 'waiting' ? null : r.runId,
      reportText: status === 'done' ? 'Codex run completed' : null,
      verification:
        status === 'done' && typeof r.verifiedTestsPassed === 'number'
          ? {
              status: 'verified',
              claimed: 'Codex tests passed',
              evidence: `${r.verifiedTestsPassed}/${r.verifiedTestsTotal} passed`,
              testsPassed: r.verifiedTestsPassed,
              testsTotal: r.verifiedTestsTotal ?? r.verifiedTestsPassed,
            }
          : null,
      sourceTool: 'codex',
      hostId: fixture.hostId,
    };
  });
  return buildBaseSnapshot(fixture.capturedAt, cards);
}

export function normalizeGenericQueueFixture(fixture: GenericQueueFixture): AgentDeckSnapshot {
  const validation = validateGenericQueuePayload(fixture);
  if (!validation.valid) {
    throw new Error(`Invalid generic queue.json payload: ${validation.errors.join('; ')}`);
  }
  const cards: DeckCard[] = fixture.cards.map((c) => {
    const hasTokens = typeof c.tokensInput === 'number' || typeof c.tokensOutput === 'number';
    return {
      id: c.id,
      title: c.title,
      status: c.status,
      project: c.project,
      agent: c.agent ?? 'queue-worker',
      model: 'generic/runner',
      startedAt: c.status === 'waiting' ? null : fixture.capturedAt.slice(11, 16),
      elapsedMinutes: c.status === 'waiting' ? null : 5,
      lastActivity: `queue.json:${c.status}`,
      tokens: hasTokens
        ? {
            input: c.tokensInput ?? 0,
            output: c.tokensOutput ?? 0,
            reasoning: 0,
            cacheRead: 0,
            cacheWrite: 0,
          }
        : null,
      costUsd: typeof c.costUsd === 'number' ? c.costUsd : null,
      budget: null,
      currentStep: c.status === 'done' ? 'Completed' : null,
      stopCondition: null,
      decisionPrompt: null,
      sessionId: null,
      reportText: c.status === 'done' ? 'Completed via generic queue.json' : null,
      verification: null,
      sourceTool: 'generic-queue',
      hostId: fixture.hostId,
    };
  });
  return buildBaseSnapshot(fixture.capturedAt, cards);
}
