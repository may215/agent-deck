export type CardStatus = 'running' | 'waiting' | 'parked' | 'done';

// Any configured safe lane name; `main`/`side` remain the defaults.
export type LaneId = string;

export const DEFAULT_LANE_IDS: readonly LaneId[] = ['main', 'side'];
export const SAFE_LANE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,30}$/;

export function isSafeLaneId(value: unknown): value is LaneId {
  return typeof value === 'string' && SAFE_LANE_ID_PATTERN.test(value);
}

export type FailureKind = 'failed' | 'budget' | 'error' | 'decision' | 'transient';

export type FailureClassification = 'budget' | 'transient' | 'error' | 'decision';

export type FailureTriageState = 'retrying' | 'requeued' | 'split' | 'parked' | 'archived';

export interface FailurePreviousAttempt {
  attempt?: number | null;
  elapsedMs?: number | null;
  limitMs?: number | null;
  reason?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  lastProgressKind?: string | null;
}

export interface FailureTriageEvidence {
  classification: FailureClassification | null;
  attempts: number | null;
  maxAttempts: number | null;
  errors: string[];
  lastError: string | null;
  lastState: string | null;
  reason: string | null;
  auditRef: string | null;
  nextAttemptAt: string | null;
  // Additive timeout watchdog evidence (absent on legacy entries).
  timeoutReason?: string | null;
  elapsedMs?: number | null;
  limitMs?: number | null;
  startedAt?: string | null;
  endedAt?: string | null;
  lastProgressAt?: string | null;
  lastProgressKind?: string | null;
  changedSincePrevious?: string | null;
  previousAttempt?: FailurePreviousAttempt | null;
}

export interface FailureAuditSummary {
  count: number;
  lastEvent: string | null;
  lastAt: string | null;
}

export interface CardFailure {
  id: string;
  cardId: string;
  title: string;
  lane: LaneId | null;
  kind: FailureKind;
  reason: string;
  source: 'report' | 'outbox';
  occurredAt: string | null;
  project?: string | null;
  reportFile?: string | null;
  // Additive triage fields (Card 12/13). Absent on legacy failures.
  classification?: FailureClassification | null;
  resolution?: FailureTriageState | null;
  attempt?: number | null;
  maxAttempts?: number | null;
  nextAttemptAt?: string | null;
  sourceCardId?: string | null;
  children?: string[];
  evidence?: FailureTriageEvidence | null;
  auditEvents?: FailureAuditSummary | null;
  resolvedByCardId?: string | null;
  sourceVersion?: string | null;
  legacy?: boolean;
}

export interface LaneSummary {
  lane: LaneId;
  queueId?: string | null;
  counts: QueueCounts;
  reports: number;
  stop: boolean;
  outboxState?: string | null;
}

export type AgentSourceTool = 'opencode' | 'claude-code' | 'codex' | 'generic-queue';

export type HostTransportKind = 'localhost' | 'tailscale' | 'signed-push';

export interface PendingPermissionRequest {
  id: string;
  tool: string;
  summaryEn: string;
  summaryHe: string;
}

export interface ModelSwitchEvent {
  at: string | null;
  from: string | null;
  to: string | null;
}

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

export type VerificationReceiptKind = 'test' | 'lint' | 'typecheck' | 'build' | 'check';

export interface VerificationReceipt {
  kind: VerificationReceiptKind;
  command: string;
  ok: boolean;
  exitCode: number | null;
  passed: number | null;
  failed: number | null;
  total: number | null;
}

export interface SummaryGitCommit {
  sha: string;
  subject: string;
}

export interface SummaryChangedFile {
  path: string;
  status: string;
  additions: number;
  deletions: number;
}

export interface SummaryGitTruth {
  available: boolean;
  repoRoot: string | null;
  branch: string | null;
  head: string | null;
  base: string | null;
  commits: SummaryGitCommit[];
  uncommitted: string[];
  uncommittedCount: number;
  changedFiles: SummaryChangedFile[];
  additions: number;
  deletions: number;
}

export interface SummaryOverlapWarning {
  path: string;
  withCard: string;
  withLane: string | null;
  withWorkdir: string | null;
  withBranch: string | null;
}

export interface WatchdogWarning {
  code: string;
  message: string;
  at: string | null;
  observed?: number;
  threshold?: number;
  observedMs?: number;
  thresholdMs?: number;
  signature?: string;
}

export interface SummaryVerification {
  status: 'verified' | 'failed' | 'unverified';
  ok: boolean;
  verified: boolean;
  receiptsCount: number;
  passedReceipts: number;
  failedReceipts: number;
  passed: number | null;
  failed: number | null;
  total: number | null;
  evidence: string | null;
  receipts: VerificationReceipt[];
}

export interface SummaryWorktree {
  path: string | null;
  branch: string | null;
  baseSha: string | null;
  created: boolean;
  cleanup: {ok: boolean; removed: boolean; reason: string | null} | null;
}

export interface CardSummary {
  version: number;
  cardId: string | null;
  state: string | null;
  compact: string;
  git: SummaryGitTruth;
  verification: SummaryVerification;
  overlaps: SummaryOverlapWarning[];
  watchdog: {warnings: WatchdogWarning[]};
  worktree: SummaryWorktree | null;
  verifiedDone: boolean;
}

export type CardClaimState = 'active' | 'expired';

export interface CardClaimHolder {
  agent: string;
  lane: string;
  pid: number | null;
  sessionId: string | null;
}

export interface CardClaimListener extends CardClaimHolder {
  firstSeenAt: string;
  lastSeenAt: string;
  attempts: number;
}

export interface CardClaim {
  cardId: string;
  lane: string;
  holder: CardClaimHolder;
  state: CardClaimState;
  claimedAt: string;
  heartbeatAt: string;
  expiresAt: string;
  ageMs: number;
  leaseRemainingMs: number;
  renewals: number;
  listeners: CardClaimListener[];
}

export type CardHistoryEventType =
  | 'claim_acquired'
  | 'claim_denied'
  | 'claim_released'
  | 'claim_expired'
  | 'started'
  | 'done'
  | 'failed'
  | 'parked'
  | 'retrying'
  | 'requeued'
  | 'rejected'
  | 'waiting'
  | 'stopped';

export interface CardHistoryEvent {
  at: string | null;
  cardId: string;
  lane: string;
  type: CardHistoryEventType;
  actor: string | null;
  holder: CardClaimHolder | null;
  from: string | null;
  to: string | null;
  detail: string | null;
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

export interface CardChangeCommit {
  hash: string;
  message: string;
  time: string;
}

export interface CardChangesSummary {
  branch: string;
  prNumber: string | null;
  prUrl: string | null;
  files: string[];
  additions: number;
  deletions: number;
  commits: CardChangeCommit[];
  checks: CiCheckItem[];
  readOnlyVerified: true;
}

export type CardControlAction = 'start' | 'priority';
export type CardControlState = 'pending' | 'started';
export type CardControlResult = 'requested' | 'denied' | 'started' | 'consumed';

export interface CardControl {
  cardId: string;
  lane: LaneId;
  action: CardControlAction;
  priority: number | null;
  state: CardControlState;
  requestedAt: string;
  actor: string | null;
  reason: string | null;
  startedAt: string | null;
}

export interface CardControlAuditEvent {
  at: string;
  cardId: string;
  lane: LaneId | null;
  action: CardControlAction;
  result: CardControlResult;
  priority: number | null;
  actor: string | null;
  reason: string | null;
  detail: string | null;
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
  changes?: CardChangesSummary | null;
  sourceTool?: AgentSourceTool;
  hostId?: string;
  lane?: LaneId | null;
  permissionPending?: PendingPermissionRequest | null;
  modelSwitches?: ModelSwitchEvent[] | null;
  claim?: CardClaim | null;
  history?: CardHistoryEvent[];
  // Operator control requested from the deck (manual start / priority).
  control?: CardControl | null;
  // Additive heartbeat/timeout/attempt runtime metadata from the collector.
  heartbeatAt?: string | null;
  lastProgressAt?: string | null;
  lastProgressKind?: string | null;
  attempt?: number | null;
  maxAttempts?: number | null;
  retryNotBefore?: string | null;
  timeoutReason?: string | null;
  timeoutElapsedMs?: number | null;
  timeoutLimitMs?: number | null;
  waitingElapsedMinutes?: number | null;
  needsMeReason?: string | null;
  needsMeClassification?: FailureClassification | null;
  changedSincePrevious?: string | null;
  // Additive compact summary: git truth, verification receipts, overlaps, watchdog.
  summary?: CardSummary | null;
  summaryCompact?: string | null;
  verificationReceipts?: VerificationReceipt[];
  overlapWarnings?: SummaryOverlapWarning[];
  watchdogWarnings?: WatchdogWarning[];
  workdir?: string | null;
  worktree?: SummaryWorktree | null;
}

export type SessionStatus = 'busy' | 'idle' | 'error';

export interface SessionToolCall {
  id: string;
  name: string | null;
  summary: string | null;
  time: string | null;
  status: 'ok' | 'running' | 'error' | null;
}

export interface SessionContextPart {
  kind: 'history' | 'files' | 'tools' | 'system';
  tokens: number;
}

export interface SessionContextTopFile {
  path: string;
  tokens: number;
}

export interface SessionContextDetail {
  used: number;
  limit: number;
  parts: SessionContextPart[];
  topFiles: SessionContextTopFile[];
  compactionPredictedInMinutes: number | null;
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
  context?: SessionContextDetail | null;
  lastTool: string | null;
  lastToolCall: SessionToolCall | null;
  recentTools: SessionToolCall[] | null;
  tokens: TokenBreakdown | null;
  tokensTotal: number | null;
  costUsd: number | null;
  sourceTool?: AgentSourceTool;
  hostId?: string;
  modelSwitches?: ModelSwitchEvent[] | null;
}

export interface DeckAlert {
  id: string;
  severity: 'warning' | 'error' | 'info';
  kind: 'parked-decision' | 'unverified-done' | 'waiting-stuck' | 'stale' | 'host';
  titleKey: string;
  cardId: string | null;
  cardTitle: string | null;
  detail: string | null;
  copyText: string;
  lane?: LaneId | null;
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
  // Real per-day verification buckets when supplied by the collector.
  // Absent on older/mock snapshots (callers fall back to the historical estimate).
  verified?: number;
  unverified?: number;
  mismatch?: number;
  needsDecision?: number;
  avgCycleMinutes?: number | null;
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
  | 'quota'
  | 'failure';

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
  sourceKind:
    | 'snapshot'
    | 'derived-health'
    | 'derived-quota'
    | 'derived-mismatch'
    | 'derived-loop'
    | 'derived-failure';
  lane?: LaneId | null;
  reason?: string | null;
  // Failure triage detail (parked failures only; absent on other inbox items).
  classification?: FailureClassification | null;
  triageState?: FailureTriageState | null;
  attempts?: number | null;
  maxAttempts?: number | null;
  evidence?: string | null;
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

export interface ProviderQuotaEntry {
  id: string;
  provider: string;
  model: string;
  window: '5h' | 'weekly';
  used: number;
  limit: number;
  resetsAt: string;
  burnRatePerHour: number;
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
  contextPct: number | null;
  tokensCumulative: number;
}

export interface HistoricalSessionRecord {
  id: string;
  title: string;
  project: string | null;
  agent: string | null;
  model: string | null;
  startedAt: string;
  durationMinutes: number;
  waitMinutes: number | null;
  cycleMinutes: number;
  contextPeakPct: number | null;
  compactions: number | null;
  tokensTotal: number;
  costUsd: number | null;
  outcome: 'verified' | 'mismatch' | 'unverified' | 'running' | 'error';
  toolCallsCount: number | null;
  replayEvents: ReplayTraceEvent[];
  modelSwitches?: ModelSwitchEvent[] | null;
}

export interface ConfigHealthCheck {
  id: 'hooks' | 'settings' | 'skills' | 'mcp' | 'model-server';
  status: 'pass' | 'warn' | 'fail';
  latencyMs: number | null;
  lastCheckedAt?: string;
  detailEn: string;
  detailHe: string;
  remediationEn: string;
  remediationHe: string;
}

export interface StoredSnapshotEntry {
  id: string;
  capturedAt: string;
  doneToday: number;
  totalToday: number;
  tokensToday: number;
  costUsdToday: number;
  mismatchCount: number;
  activeCards: number;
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

export interface HostNodeSummary {
  id: string;
  name: string;
  kind: 'mac' | 'vps' | 'ci';
  transport: HostTransportKind;
  endpointLabel: string;
  reachable: boolean;
  stale: boolean;
  opencodeVersion: string | null;
  lastHeartbeatAgeSec: number;
  tokenConfigured: boolean;
  queueWaiting: number;
  queueRunning: number;
  queueParked: number;
  queueDone: number;
}

export interface CollectorDiagnostics {
  sourceMode: 'mock' | 'local-sqlite-jsonl' | 'remote-tailscale';
  opencodeDbMode: 'query-only' | 'unavailable';
  opencodeDbPathLabel: string;
  serveStatus: 'up' | 'degraded' | 'offline';
  historyStoreType: 'mock' | 'sqlite' | 'jsonl';
  historyRecordCount: number;
  adaptersActive: AgentSourceTool[];
  securityPosture: 'localhost-tailscale-only';
  mcpServerEnabled: boolean;
  mcpEndpointLabel: string;
  aiAnalyzeEnabled: boolean;
}

export type ControlActionType =
  | 'approve-permission'
  | 'deny-permission'
  | 'stop-card'
  | 'steer-card'
  | 'toggle-kill-switch'
  | 'pause-queue'
  | 'resume-queue'
  | 'undo-control';

export interface ControlAuditEntry {
  id: string;
  timestamp: string;
  action: ControlActionType;
  targetType: 'card' | 'queue' | 'host' | 'permission' | 'global';
  targetId: string;
  targetLabel: string;
  actor: string;
  reason: string;
  mode: 'demo-confirmed' | 'collector-api';
  previousState: string;
  nextState: string;
  verifiedByConfirmation: true;
  reversible?: boolean;
  undoneByAuditId?: string | null;
}

export type ProgressEventType =
  | 'card_started'
  | 'card_done'
  | 'card_failed'
  | 'card_stuck'
  | 'queue_empty'
  | 'stop'
  | 'disconnect';

export const PROGRESS_EVENT_TYPES: readonly ProgressEventType[] = [
  'card_started',
  'card_done',
  'card_failed',
  'card_stuck',
  'queue_empty',
  'stop',
  'disconnect',
];

export interface ProgressEventBlockedBy {
  lane: LaneId | null;
  cardId: string | null;
}

// Immediate bridge progress event (Card 17/18/19), mapped null-safely by the adapter.
export interface ProgressEvent {
  id: string;
  seq: number;
  type: ProgressEventType;
  at: string | null;
  lane: LaneId | null;
  cardId: string | null;
  state: string | null;
  reason: string | null;
  classification: string | null;
  resolution: string | null;
  waitedMs: number | null;
  blockedBy: ProgressEventBlockedBy | null;
  scope: string | null;
  project: string | null;
}

// Bridge heartbeat carried by the collector snapshot (`null` when never reported).
export interface BridgeHeartbeat {
  at: string;
  ageSec: number;
  alive: boolean;
  intervalMs: number;
  lanes: LaneId[];
}

export interface SnapshotHealth {
  hostReachable: boolean;
  opencodeVersion: string | null;
  stopPresent: boolean;
  queuePaused?: boolean;
  stale: boolean;
  capturedAt: string;
  checks?: ConfigHealthCheck[];
}

export interface FactoryMachine {
  id: string;
  kind: string | null;
  route: string | null;
  isolation: string | null;
  isolationVerified: boolean;
  eligible: boolean;
  status: string;
  online: boolean;
  currentJobId: string | null;
  lastSeenAt: string | null;
  lastHeartbeatAt: string | null;
  heartbeatAgeSec: number | null;
  lastProgress: string | null;
  lastError: string | null;
  doneJobs: number;
}

export interface FactoryJob {
  id: string;
  title: string;
  project: string | null;
  lane: string | null;
  role: string | null;
  route: string;
  routeRequested: string | null;
  machineId: string | null;
  status: string;
  attempts: number;
  maxAttempts: number;
  timeBudgetMs: number | null;
  queuedAt: string | null;
  startedAt: string | null;
  heartbeatAt: string | null;
  heartbeatAgeSec: number | null;
  finishedAt: string | null;
  parkedReason: string | null;
  lastFailureReason: string | null;
  proofVerified: boolean;
  proofCommand: string | null;
  usage: {tokens: number; ms: number};
}

export interface FactoryAuditEvent {
  at: string | null;
  type: string | null;
  jobId: string | null;
  machineId: string | null;
  attempt: number | null;
  reason: string | null;
  code: string | null;
}

export interface FactorySnapshot {
  fleetVersion: number;
  coordinatorVersion: string | null;
  generatedAt: string | null;
  counts: {
    jobs: number;
    queued: number;
    running: number;
    done: number;
    parked: number;
    onlineMachines: number;
    activeMachines: number;
  };
  machines: FactoryMachine[];
  jobs: FactoryJob[];
  recentAudit: FactoryAuditEvent[];
}

export interface AgentDeckSnapshot {
  health: SnapshotHealth;
  queueCounts: QueueCounts;
  cards: DeckCard[];
  sessions: AgentSession[];
  alerts: DeckAlert[];
  totals: TotalsSummary;
  needsMeInbox?: NeedsMeItem[];
  lanes?: LaneSummary[];
  failures?: CardFailure[];
  quotas?: QuotaSummary;
  providerQuotas?: ProviderQuotaEntry[];
  loopAlerts?: LoopDetectionAlert[];
  contextComposition?: ContextCompositionBreakdown;
  gitChanges?: GitChangesSummary;
  historicalSessions?: HistoricalSessionRecord[];
  snapshotHistory?: StoredSnapshotEntry[];
  configHealth?: ConfigHealthCheck[];
  previousPeriod?: PreviousPeriodComparison;
  activityHeatmap?: ActivityHeatmapCell[];
  sankeyFlows?: SankeyEdgeRecord[];
  hosts?: HostNodeSummary[];
  collectorDiagnostics?: CollectorDiagnostics;
  progressEvents?: ProgressEvent[];
  bridgeHeartbeat?: BridgeHeartbeat | null;
  cardClaims?: CardClaim[];
  cardHistory?: CardHistoryEvent[];
  cardControls?: CardControl[];
  cardControlHistory?: CardControlAuditEvent[];
  factory?: FactorySnapshot | null;
}
