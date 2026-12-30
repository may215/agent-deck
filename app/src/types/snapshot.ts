export type CardStatus = 'running' | 'waiting' | 'parked' | 'done';

export interface TokenBreakdown {
  input: number | null;
  output: number | null;
  reasoning: number | null;
  cacheRead: number | null;
  cacheWrite: number | null;
}

export interface CardBudget {
  maxMinutes: number | null;
  maxTokens: number | null;
}

export interface CardVerification {
  status: 'verified' | 'unverified';
  claimed: string | null;
  evidence: string | null;
  testsPassed: number | null;
  testsTotal: number | null;
}

export interface CardAuditEvent {
  time: string;
  label: string;
  kind: 'queued' | 'started' | 'step' | 'reported' | 'verified' | 'mismatch' | 'parked';
}

export interface CardAuditDetail {
  reportedAt: string | null;
  filesChanged: string[] | null;
  diffSummary: string | null;
  versionMarker: string | null;
  timeline: CardAuditEvent[] | null;
}

export interface DeckCard {
  id: string;
  title: string;
  status: CardStatus;
  project: string | null;
  agent: string | null;
  model: string | null;
  startedAt: string | null;
  elapsedMinutes: number | null;
  lastActivity: string | null;
  tokens: TokenBreakdown | null;
  costUsd: number | null;
  budget: CardBudget | null;
  currentStep: string | null;
  stopCondition: string | null;
  decisionPrompt: string | null;
  sessionId: string | null;
  reportText: string | null;
  verification: CardVerification | null;
  audit?: CardAuditDetail | null;
}

export type SessionStatus = 'busy' | 'idle' | 'error';

export interface SessionToolCall {
  id: string;
  name: string | null;
  summary: string | null;
  time: string | null;
  status: 'ok' | 'running' | 'error' | null;
}

export interface AgentSession {
  id: string;
  parentId: string | null;
  title: string | null;
  project: string | null;
  agent: string | null;
  model: string | null;
  modelVariant: string | null;
  status: SessionStatus | null;
  startedAt: string | null;
  elapsedMinutes: number | null;
  lastActivity: string | null;
  startOffsetMinutes: number | null;
  endOffsetMinutes: number | null;
  contextPercent: number | null;
  contextLimitTokens?: number | null;
  lastTool: string | null;
  lastToolCall: SessionToolCall | null;
  recentTools: SessionToolCall[] | null;
  tokens: TokenBreakdown | null;
  tokensTotal: number | null;
  costUsd: number | null;
}

export interface DeckAlert {
  id: string;
  severity: 'warning' | 'error' | 'info';
  kind: 'parked-decision' | 'unverified-done' | 'stale' | 'host';
  titleKey: string;
  cardId: string | null;
  cardTitle: string | null;
  detail: string | null;
  copyText: string;
}

export interface QueueCounts {
  waiting: number;
  running: number;
  parked: number;
  doneToday: number;
  totalToday: number;
}

export interface DailyTotal {
  date: string;
  tokens: number;
  costUsd: number;
  done: number;
}

export interface TotalsSummary {
  today: {
    tokens: number;
    costUsd: number;
    done: number;
    total: number;
    breakdown?: TokenBreakdown;
  };
  sevenDays: {
    tokens: number;
    costUsd: number;
    daily: DailyTotal[];
  };
}

export type InboxCategory =
  | 'permission'
  | 'question'
  | 'error'
  | 'stuck'
  | 'queue-empty'
  | 'stop-file'
  | 'mismatch'
  | 'quota';

export type InboxSeverity = 'critical' | 'warning' | 'info';

export interface NeedsMeItem {
  id: string;
  category: InboxCategory;
  severity: InboxSeverity;
  titleEn: string;
  titleHe: string;
  detailEn: string;
  detailHe: string;
  ageMinutes: number;
  project: string | null;
  agent: string | null;
  cardId: string | null;
  sessionId: string | null;
  sourceKind: 'snapshot' | 'derived-health' | 'derived-quota' | 'derived-mismatch' | 'derived-loop';
}

export interface QuotaWindowMetric {
  id: 'five-hour' | 'weekly';
  usedTokens: number;
  limitTokens: number;
  usedPct: number;
  resetLabelEn: string;
  resetLabelHe: string;
  burnRateTokensPerHour: number;
  projectedDepletionHours: number | null;
}

export interface QuotaSummary {
  fiveHour: QuotaWindowMetric;
  weekly: QuotaWindowMetric;
}

export interface LoopDetectionAlert {
  id: string;
  severity: 'critical' | 'warning';
  cardId: string | null;
  sessionId: string | null;
  project: string | null;
  agent: string | null;
  toolName: string;
  repeatCount: number;
  windowMinutes: number;
  summaryEn: string;
  summaryHe: string;
}

export interface ContextCompositionBreakdown {
  sessionId: string;
  limitTokens: number;
  systemRulesTokens: number;
  skillsMcpTokens: number;
  conversationTokens: number;
  toolOutputsTokens: number;
  cachePrefixTokens: number;
  freeTokens: number;
  compactionsCount: number;
}

export interface GitCommitSummary {
  hash: string;
  message: string;
  author: string;
  time: string;
  project: string;
}

export interface CiCheckItem {
  name: string;
  status: 'pass' | 'warn' | 'fail' | 'pending';
  durationSec: number | null;
}

export interface GitChangesSummary {
  branch: string;
  prNumber: string | null;
  prTitle: string | null;
  prStatus: 'open' | 'checks-running' | 'blocked' | 'merged';
  uncommittedFiles: number;
  addedLines: number;
  deletedLines: number;
  recentCommits: GitCommitSummary[];
  ciChecks: CiCheckItem[];
}

export interface ReplayTraceEvent {
  offsetMin: number;
  time: string;
  kind: 'start' | 'tool' | 'subagent' | 'compaction' | 'error' | 'verify' | 'finish';
  labelEn: string;
  labelHe: string;
  tool: string | null;
  contextPct: number;
  tokensCumulative: number;
}

export interface HistoricalSessionRecord {
  id: string;
  title: string;
  project: string;
  agent: string;
  model: string;
  startedAt: string;
  durationMinutes: number;
  waitMinutes: number;
  cycleMinutes: number;
  contextPeakPct: number;
  compactions: number;
  tokensTotal: number;
  costUsd: number;
  outcome: 'verified' | 'mismatch' | 'unverified' | 'running' | 'error';
  toolCallsCount: number;
  replayEvents: ReplayTraceEvent[];
}

export interface ConfigHealthCheck {
  id: 'hooks' | 'settings' | 'skills' | 'mcp' | 'model-server';
  status: 'pass' | 'warn' | 'fail';
  latencyMs: number | null;
  detailEn: string;
  detailHe: string;
  remediationEn: string;
  remediationHe: string;
}

export interface ActivityHeatmapCell {
  dayIndex: number; // 0 = oldest day in 7d window, 6 = today
  dayDate: string;
  slotIndex: number; // 0..5 (00-04, 04-08, 08-12, 12-16, 16-20, 20-24)
  slotLabel: string;
  actionsCount: number;
  tokensCount: number;
}

export interface SankeyEdgeRecord {
  agent: string;
  tool: string;
  outcome: 'verified' | 'active' | 'mismatch' | 'error';
  count: number;
  tokens: number;
}

export interface PreviousPeriodComparison {
  prev7dTokens: number;
  prev7dCostUsd: number;
  prev7dDone: number;
  prevAvgCycleMin: number;
  prevAvgWaitMin: number;
  prevVerificationRatePct: number;
}

export interface SnapshotHealth {
  hostReachable: boolean;
  opencodeVersion: string | null;
  stopPresent: boolean;
  stale: boolean;
  capturedAt: string;
}

export interface AgentDeckSnapshot {
  health: SnapshotHealth;
  queueCounts: QueueCounts;
  cards: DeckCard[];
  sessions: AgentSession[];
  alerts: DeckAlert[];
  totals: TotalsSummary;
  needsMeInbox?: NeedsMeItem[];
  quotas?: QuotaSummary;
  loopAlerts?: LoopDetectionAlert[];
  contextComposition?: ContextCompositionBreakdown;
  gitChanges?: GitChangesSummary;
  historicalSessions?: HistoricalSessionRecord[];
  configHealth?: ConfigHealthCheck[];
  previousPeriod?: PreviousPeriodComparison;
  activityHeatmap?: ActivityHeatmapCell[];
  sankeyFlows?: SankeyEdgeRecord[];
}
