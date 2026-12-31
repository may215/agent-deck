export type Locale = 'he' | 'en';

export interface TranslationDict {
  appName: string;
  readOnlyBadge: string;
  demoModeLabel: string;
  navOverview: string;
  navQueue: string;
  navSessions: string;
  navTokens: string;
  navReports: string;
  navSettings: string;
  collapseSidebar: string;
  expandSidebar: string;
  openMenu: string;
  closeMenu: string;
  switchLanguage: string;
  switchThemeLight: string;
  switchThemeDark: string;
  refreshSnapshot: string;
  simulateStale: string;
  liveActive: string;
  liveStopped: string;
  staleBannerTitle: string;
  staleBannerDesc: string;
  healthHost: string;
  healthHostReachable: string;
  healthHostUnreachable: string;
  healthOpenCodeVersion: string;
  healthStopFile: string;
  healthStopAbsent: string;
  healthStopPresent: string;
  healthLastUpdated: string;
  queueDoneTotal: string;
  queueWaiting: string;
  queueRunning: string;
  queueParked: string;
  queueDoneToday: string;
  laneMain: string;
  laneSide: string;
  laneCountsLabel: string;
  filterAllLanes: string;
  laneStuckLabel: string;
  laneTagMain: string;
  laneTagSide: string;
  laneTagUnknown: string;
  laneLegendTitle: string;
  needsMeTag: string;
  failuresColumnTitle: string;
  failuresTodayLabel: string;
  failureKindFailed: string;
  failureKindBudget: string;
  failureKindError: string;
  failureKindDecision: string;
  failureKindTransient: string;
  failureTriageLabel: string;
  failureTriageRetrying: string;
  failureTriageRequeued: string;
  failureTriageSplit: string;
  failureTriageParked: string;
  failureTriageArchived: string;
  failureTriageResolvedBy: string;
  failureTriageAttempt: string;
  failureTriageAttempts: string;
  failureTriageNextAttempt: string;
  failureTriageChildren: string;
  failureTriageClassification: string;
  failureTriageEvidence: string;
  runtimeElapsed: string;
  runtimeTimeLimit: string;
  runtimeLastHeartbeat: string;
  runtimeLastProgress: string;
  runtimeTimeoutReason: string;
  runtimeNeedsMeReason: string;
  timeoutReasonStall: string;
  timeoutReasonTotalBudget: string;
  timeoutNeedsMeMaxAttempts: string;
  timeoutNeedsMeOther: string;
  runtimeChangedSincePrevious: string;
  failureReasonLabel: string;
  failureSourceReport: string;
  failureSourceOutbox: string;
  noFailures: string;
  nowRunningTitle: string;
  noRunningCard: string;
  currentStep: string;
  projectLabel: string;
  agentLabel: string;
  modelLabel: string;
  modelUnknown: string;
  modelUnknownNoSource: string;
  modelSwitchesTitle: string;
  modelSwitchesNone: string;
  modelSwitchesUnknown: string;
  modelSwitchesCount: string;
  startedAtLabel: string;
  elapsedLabel: string;
  lastActivityLabel: string;
  costLabel: string;
  budgetLabel: string;
  timeBudgetLabel: string;
  tokensBreakdownTitle: string;
  tokensInput: string;
  tokensOutput: string;
  tokensReasoning: string;
  tokensCacheRead: string;
  tokensCacheWrite: string;
  tokensUsedBudget: string;
  minutesUnit: string;
  tokensUnit: string;
  inspectCard: string;
  alertsTitle: string;
  alertParkedTitle: string;
  alertUnverifiedTitle: string;
  alertWaitingTitle: string;
  noAlerts: string;
  showAllAlerts: string;
  collapseAlerts: string;
  noRunningCardDesc: string;
  overviewEmptyTitle: string;
  overviewEmptyDesc: string;
  noWaitingCards: string;
  noOutcomes: string;
  noOverviewSessionsTitle: string;
  noOverviewSessionsDesc: string;
  noSubagents: string;
  noHosts: string;
  commMapEmpty: string;
  progressEventsTitle: string;
  progressEventsSubtitle: string;
  progressEventsEmpty: string;
  progressEventsAriaLabel: string;
  progressEventStarted: string;
  progressEventDone: string;
  progressEventFailed: string;
  progressEventStuck: string;
  progressEventQueueEmpty: string;
  progressEventStop: string;
  progressEventDisconnect: string;
  progressEventCardLabel: string;
  progressEventLaneLabel: string;
  progressEventReasonLabel: string;
  progressHeartbeatLabel: string;
  progressHeartbeatAlive: string;
  progressHeartbeatStale: string;
  progressHeartbeatMissing: string;
  lessonsTitle: string;
  lessonsSubtitle: string;
  lessonRootCause: string;
  lessonFix: string;
  lessonRegressionTest: string;
  lessonPreventionRule: string;
  lessonPreventionStatus: string;
  preventionEnforced: string;
  preventionActive: string;
  copyAlert: string;
  copiedToast: string;
  copyErrorToast: string;
  dismiss: string;
  copy: string;
  sessionsPreviewTitle: string;
  mainSession: string;
  subagent: string;
  parentSession: string;
  contextPercent: string;
  lastTool: string;
  totalsTodayTitle: string;
  totalsSevenDaysTitle: string;
  totalTokens: string;
  totalCost: string;
  completedCards: string;
  recentOutcomesTitle: string;
  verifiedDone: string;
  unverifiedDone: string;
  waitingQueuePreview: string;
  parkedDecisionPreview: string;
  testsEvidence: string;
  missingEvidence: string;
  evidenceMismatchLabel: string;
  drawerTitle: string;
  drawerReadOnlyNote: string;
  closeDrawerAria: string;
  cardIdLabel: string;
  stopCondition: string;
  sessionId: string;
  decisionPrompt: string;
  reportTextLabel: string;
  reportClaimed: string;
  reportVerified: string;
  cardSummaryTitle: string;
  cardSummaryCompact: string;
  cardSummaryGit: string;
  cardSummaryCommits: string;
  cardSummaryUncommitted: string;
  cardSummaryNoCommits: string;
  cardSummaryNoUncommitted: string;
  cardSummaryVerification: string;
  cardSummaryVerified: string;
  cardSummaryFailed: string;
  cardSummaryUnverified: string;
  cardSummaryOverlaps: string;
  cardSummaryNoOverlaps: string;
  cardSummaryWatchdog: string;
  cardSummaryNoWatchdog: string;
  cardSummaryOverlapWith: string;
  cardSummaryReceiptExit: string;
  cardSummaryWorktree: string;
  watchdogStall: string;
  watchdogRepeatedFailure: string;
  watchdogHighTurns: string;
  copyCardId: string;
  copySessionId: string;
  copyReport: string;
  v2ActionLabel: string;
  v2ActionNote: string;
  v2BoardReadOnlyNote: string;
  searchCardsPlaceholder: string;
  filterAllProjects: string;
  filterAllAgents: string;
  filterAllStatuses: string;
  clearFilters: string;
  emptyColumnTitle: string;
  emptyColumnDesc: string;
  emptyColumnFilteredDesc: string;
  columnWaiting: string;
  columnRunning: string;
  columnParked: string;
  columnDoneToday: string;
  stageLabel: string;
  stagePlannedDesc: string;
  settingsTitle: string;
  settingsAppearance: string;
  settingsLanguage: string;
  settingsGlassQuality: string;
  glassAuto: string;
  glassHigh: string;
  glassReduced: string;
  settingsVersionHealth: string;
  appVersion: string;
  healthEndpoint: string;
  checkHealth: string;
  healthStatusOk: string;
  healthStatusFail: string;
  errorLogsTitle: string;
  errorLogsEmpty: string;
  simulateErrorLog: string;
  clearLogs: string;
  thresholdsTitle: string;
  statusRunning: string;
  statusWaiting: string;
  statusParked: string;
  statusDone: string;
  sessionStatusBusy: string;
  sessionStatusIdle: string;
  sessionStatusError: string;
  sessionTreeTitle: string;
  sessionWaterfallTitle: string;
  waterfallTimeAxis: string;
  waterfallNow: string;
  waterfallNoBars: string;
  sessionDrawerTitle: string;
  closeSessionDrawerAria: string;
  sessionReadOnlyNote: string;
  modelVariantLabel: string;
  contextWarningLabel: string;
  recentToolsTitle: string;
  toolStatusOk: string;
  toolStatusRunning: string;
  toolStatusError: string;
  parentLinkLabel: string;
  childrenLinksLabel: string;
  noChildrenLabel: string;
  searchSessionsPlaceholder: string;
  emptySessionsTitle: string;
  emptySessionsDesc: string;
  v2SessionReadOnlyNote: string;
  v2StopSteerLabel: string;
  v2StopSteerNote: string;
  simulateLive: string;
  simulateLiveActive: string;
  commMapTitle: string;
  commMapSubtitle: string;
  commNodeCollector: string;
  commNodeQueue: string;
  commNodeMain: string;
  commNodeModel: string;
  commNodeVerified: string;
  commEdgeSync: string;
  commEdgeDispatch: string;
  commEdgeTokens: string;
  commEdgeDelegate: string;
  commEdgeResults: string;
  commEdgeVerify: string;
  commPausedLabel: string;
  commReducedLabel: string;
  thinkingLabel: string;
  tokensHeroTitle: string;
  tokensFiltersReadOnlyNote: string;
  filterAllModels: string;
  filterUnknownModel: string;
  searchTokensPlaceholder: string;
  exportCsv: string;
  exportJson: string;
  exportSuccessToast: string;
  exportErrorToast: string;
  cacheHitRateLabel: string;
  cacheHitFormulaHint: string;
  costPerDoneCardLabel: string;
  activeBurnRateLabel: string;
  tokensPerMinUnit: string;
  usdPerHourUnit: string;
  overBudgetCountLabel: string;
  overBudgetWarning: string;
  withinBudgetLabel: string;
  sevenDayChartTitle: string;
  sevenDayChartSubtitle: string;
  sevenDayBarLegend: string;
  sevenDayCostLegend: string;
  sevenDayDoneLegend: string;
  breakdownTitle: string;
  tabByCard: string;
  tabByAgent: string;
  tabByModel: string;
  tabByProject: string;
  colName: string;
  colCardsCount: string;
  colActiveTokens: string;
  colTokenShare: string;
  colCostShare: string;
  colBudgetUtilization: string;
  colBurnRate: string;
  tokenSavingViewTitle: string;
  fixedContextSizeLabel: string;
  contextUsedLabel: string;
  overBudgetWatchTitle: string;
  noOverBudgetCards: string;
  emptyTokensTitle: string;
  emptyTokensDesc: string;
  filteredScopeLabel: string;
  reportsSummaryReportsToday: string;
  reportsSummaryVerified: string;
  reportsSummaryUnverified: string;
  reportsSummaryMismatch: string;
  reportsSummaryNeedsDecision: string;
  verificationRateLabel: string;
  mismatchQueueTitle: string;
  mismatchQueueSubtitle: string;
  mismatchEmptyTitle: string;
  mismatchEmptyDesc: string;
  mismatchReasonMissing: string;
  mismatchReasonContradicting: string;
  ageLabel: string;
  reportsListTitle: string;
  filterMismatchOnly: string;
  filterNeedsDecision: string;
  filterInProgress: string;
  searchReportsPlaceholder: string;
  emptyReportsTitle: string;
  emptyReportsDesc: string;
  claimedStatusLabel: string;
  verifiedStatusLabel: string;
  reportedTimeLabel: string;
  reportDrawerTitle: string;
  closeReportDrawerAria: string;
  reportSideBySideTitle: string;
  evidenceChecklistTitle: string;
  checklistTestsMatch: string;
  checklistVersionMarker: string;
  checklistDiffFiles: string;
  checklistHealthSnapshot: string;
  noFilesChanged: string;
  cardEventsTimelineTitle: string;
  noTimelineEvents: string;
  copyEvidence: string;
  openCardDetail: string;
  openSessionDetail: string;
  v2ReportReadOnlyNote: string;
  v2ApproveReportLabel: string;
  v2RejectReportLabel: string;
  v2ReportActionNote: string;
  justVerifiedLabel: string;
  reportInProgressLabel: string;
  loadErrorTitle: string;
  loadErrorRetry: string;
  pwaInstallButton: string;
  pwaInstallIosButton: string;
  pwaIosGuideTitle: string;
  pwaIosGuideBody: string;
  pwaOfflineNotice: string;
  settingsSavedLocalNote: string;
  settingsLanguageDesc: string;
  settingsDateNumberPreviewLabel: string;
  settingsColorsTitle: string;
  settingsPalettePresetLabel: string;
  presetIndigo: string;
  presetOcean: string;
  presetEmerald: string;
  presetAmethyst: string;
  presetCustom: string;
  settingsEditingLightPalette: string;
  settingsEditingDarkPalette: string;
  colorAccentLabel: string;
  colorAurora1Label: string;
  colorAurora2Label: string;
  colorAurora3Label: string;
  colorBodyTextLabel: string;
  contrastRatioLabel: string;
  contrastPassBadge: string;
  contrastWarningBadge: string;
  contrastLowWarningText: string;
  glassPreviewTitle: string;
  glassPreviewBody: string;
  resetColorsBtn: string;
  exportPaletteBtn: string;
  importPaletteBtn: string;
  paletteExportedToast: string;
  paletteImportedToast: string;
  paletteImportErrorToast: string;
  settingsFontsTitle: string;
  fontHebrewLabel: string;
  fontLatinLabel: string;
  fontHeadingLabel: string;
  fontMatchUi: string;
  fontScaleLabel: string;
  fontTabularToggle: string;
  fontPreviewTitle: string;
  fontPreviewSentence: string;
  resetFontsBtn: string;
  silentCardMinutesLabel: string;
  budgetWarningPctLabel: string;
  contextWarningPctLabel: string;
  queueEmptyAlertLabel: string;
  quietHoursToggleLabel: string;
  quietHoursStartLabel: string;
  quietHoursEndLabel: string;
  shabbatPauseToggleLabel: string;
  notificationsTitle: string;
  notifyInAppLabel: string;
  notifyDesktopLabel: string;
  notifyWebhookLabel: string;
  v2WebhookNote: string;
  collectorTitle: string;
  collectorStatusDemoLabel: string;
  collectorUrlLabel: string;
  collectorTokenLabel: string;
  collectorTokenPlaceholder: string;
  collectorTokenConfiguredHint: string;
  collectorTokenNeverShownNote: string;
  collectorTokenApplyBtn: string;
  collectorTokenAppliedToast: string;
  collectorTestBtn: string;
  collectorTestResultOk: string;
  collectorTestResultInvalid: string;
  collectorContractLabel: string;
  collectorSampleAgeLabel: string;
  collectorStaleThresholdLabel: string;
  collectorAllowlistLabel: string;
  collectorAllowlistPlaceholder: string;
  collectorAllowlistAddBtn: string;
  collectorAllowlistEmpty: string;
  collectorReadOnlyNote: string;
  collectorSetupTitle: string;
  collectorSetupSummary: string;
  copySetupSummary: string;
  appSectionTitle: string;
  errorLogsAllVersionsOption: string;
  exportSettingsBtn: string;
  importSettingsBtn: string;
  resetAllSettingsBtn: string;
  settingsExportedToast: string;
  settingsImportedToast: string;
  settingsImportErrorToast: string;
  settingsResetToast: string;
  aboutOpenSourceTitle: string;
  aboutOpenSourceDesc: string;
  linkPlaceholderTag: string;
  ossRepoLabel: string;
  ossLicenseLabel: string;
  ossContributingLabel: string;
  ossSecurityLabel: string;
  ossChangelogLabel: string;
  ossPlaceholderToast: string;
  simulateLiveStop: string;
  secondsUnit: string;
  daysShortUnit: string;
  sevenDayWindowTag: string;
  paletteModeLightTag: string;
  paletteModeDarkTag: string;
  navInbox: string;
  navMetrics: string;
  navHistory: string;
  inboxTitle: string;
  inboxSubtitle: string;
  inboxLocalOnlyBadge: string;
  inboxOpenCountLabel: string;
  inboxSnoozedCountLabel: string;
  inboxSeenCountLabel: string;
  inboxFilterAll: string;
  inboxFilterOpen: string;
  inboxFilterSnoozed: string;
  inboxFilterSeen: string;
  inboxCatPermission: string;
  inboxCatQuestion: string;
  inboxCatError: string;
  inboxCatStuck: string;
  inboxCatQueueEmpty: string;
  inboxCatStopFile: string;
  inboxCatMismatch: string;
  inboxCatQuota: string;
  inboxCatFailure: string;
  inboxSevCritical: string;
  inboxSevWarning: string;
  inboxSevInfo: string;
  inboxMarkSeen: string;
  inboxMarkUnseen: string;
  inboxSnooze30m: string;
  inboxSnooze2h: string;
  inboxUnsnooze: string;
  inboxClearLocalBtn: string;
  inboxLocalClearedToast: string;
  inboxDemoTriggersLabel: string;
  inboxPreviewStopToggle: string;
  inboxPreviewQueueEmptyToggle: string;
  inboxEmptyTitle: string;
  inboxEmptyDesc: string;
  inboxDesktopTitle: string;
  inboxDesktopDesc: string;
  inboxDesktopStatusLabel: string;
  inboxDesktopGranted: string;
  inboxDesktopDenied: string;
  inboxDesktopDefault: string;
  inboxDesktopUnsupported: string;
  inboxDesktopRequestBtn: string;
  inboxDesktopDemoToast: string;
  metricsTitle: string;
  metricsSubtitle: string;
  metricsPeriodCompareTitle: string;
  metricsVsPrev7d: string;
  metricThroughput: string;
  metricVerifiedPerDay: string;
  metricAvgCycleTime: string;
  metricAvgWaitTime: string;
  metricSuccessRate: string;
  metricMismatchRate: string;
  metricStuckRate: string;
  metricCostPerVerifiedCard: string;
  metricCompactions: string;
  metricContextPeak: string;
  metricsCardsPerDayUnit: string;
  metricsPtsUnit: string;
  metricsMedianLabel: string;
  metricsExportCsv: string;
  metricsExportJson: string;
  metricsExportPng: string;
  metricsExportPngSuccess: string;
  metricsExportPngError: string;
  chartDataTableToggle: string;
  chartRtlMirroredNote: string;
  chartLiquidAreaTitle: string;
  chartLiquidAreaSubtitle: string;
  chartStackedBarsTitle: string;
  chartStackedBarsSubtitle: string;
  chartHeatmapTitle: string;
  chartHeatmapSubtitle: string;
  heatmapDayCol: string;
  heatmapSlotCol: string;
  heatmapActionsCol: string;
  chartSankeyTitle: string;
  chartSankeySubtitle: string;
  sankeyAgentCol: string;
  sankeyToolCol: string;
  sankeyOutcomeCol: string;
  sankeyCountCol: string;
  chartAgentMixTitle: string;
  chartModelMixTitle: string;
  quotaTitle: string;
  quotaFiveHourLabel: string;
  quotaWeeklyLabel: string;
  quotaForecastLabel: string;
  quotaDepletesIn: string;
  quotaHoursUnit: string;
  quotaStableLabel: string;
  quotaThresholdLabel: string;
  quotaNormal: string;
  loopAlertsTitle: string;
  loopAlertsEmpty: string;
  loopRepeatLabel: string;
  contextCompositionTitle: string;
  contextCompSystem: string;
  contextCompSkills: string;
  contextCompConversation: string;
  contextCompTools: string;
  contextCompCache: string;
  contextCompFree: string;
  contextCompCompactions: string;
  changesViewTitle: string;
  changesBranchLabel: string;
  changesUncommittedLabel: string;
  changesCommitsTitle: string;
  changesCiTitle: string;
  ciStatusPass: string;
  ciStatusWarn: string;
  ciStatusFail: string;
  ciStatusPending: string;
  historyTitle: string;
  historySubtitle: string;
  historyReplayTitle: string;
  historyStepPrev: string;
  historyStepNext: string;
  historyPlayReplay: string;
  historyPauseReplay: string;
  historyCompareTitle: string;
  historyCompareSubtitle: string;
  historyCompareClear: string;
  historyCompareMax3Note: string;
  historyMetricCol: string;
  historyDurationCol: string;
  historyWaitCol: string;
  historyCompactionsCol: string;
  historyToolCallsCol: string;
  historyOutcomeCol: string;
  configHealthTitle: string;
  configHealthSubtitle: string;
  configHealthEmpty: string;
  configCheckHooks: string;
  configCheckSettings: string;
  configCheckSkills: string;
  configCheckMcp: string;
  configCheckModelServer: string;
  configStatusPass: string;
  configStatusWarn: string;
  configStatusFail: string;
  configRemediationLabel: string;
  messagingSectionTitle: string;
  messagingSectionDesc: string;
  messagingQuietRespectNote: string;
  messagingEnabledLabel: string;
  messagingTargetLabel: string;
  messagingSecretLabel: string;
  messagingSecretPlaceholder: string;
  messagingSecretMaskedHint: string;
  messagingSecretNeverStoredNote: string;
  messagingApplySecretBtn: string;
  messagingSecretAppliedToast: string;
  messagingDeliveryLabel: string;
  messagingDeliveryInstant: string;
  messagingDeliveryDigest: string;
  messagingEventsLabel: string;
  messagingDedupeMinLabel: string;
  messagingCooldownMinLabel: string;
  messagingTestBtn: string;
  messagingTestDemoToast: string;
  messagingChannelDisabledNote: string;
  msgChannelSlack: string;
  msgChannelDiscord: string;
  msgChannelTelegram: string;
  msgChannelEmail: string;
  msgChannelWebhook: string;
  msgEventStuck: string;
  msgEventParkedPermission: string;
  msgEventErrorStop: string;
  msgEventMismatch: string;
  msgEventQuota: string;
  msgEventDone: string;
  navControl: string;
  filterAllTools: string;
  filterToolLabel: string;
  filterAllHosts: string;
  filterHostLabel: string;
  multiToolOverviewTitle: string;
  multiHostOverviewTitle: string;
  staleHostAlertTitle: string;
  staleHostAlertDesc: string;
  hostTransportLocal: string;
  hostTransportTailscale: string;
  hostTransportPush: string;
  hostHeartbeatLabel: string;
  securityPostureLabel: string;
  securityPostureLocalOnly: string;
  opencodeDbLabel: string;
  opencodeServeLabel: string;
  historyStoreLabel: string;
  controlModeArmedBadge: string;
  controlArmTitle: string;
  controlArmDesc: string;
  controlArmBtn: string;
  controlDisarmBtn: string;
  controlActionKillSwitch: string;
  controlActionPauseQueue: string;
  controlActionResumeQueue: string;
  controlActionApprovePerm: string;
  controlActionDenyPerm: string;
  controlActionStopCard: string;
  controlActionSteerCard: string;
  controlConfirmTitle: string;
  controlConfirmDesc: string;
  controlConfirmReasonLabel: string;
  controlConfirmReasonPlaceholder: string;
  controlConfirmSteerLabel: string;
  controlConfirmSteerPlaceholder: string;
  controlConfirmSubmitBtn: string;
  controlConfirmCancelBtn: string;
  controlAuditLogTitle: string;
  controlAuditEmpty: string;
  controlAuditColTime: string;
  controlAuditColAction: string;
  controlAuditColTarget: string;
  controlAuditColTransition: string;
  controlAuditColReason: string;
  controlConfirmedToast: string;
  controlQueuePausedBanner: string;
  mcpInspectorTitle: string;
  mcpInspectorDesc: string;
  mcpQueryPlaceholder: string;
  mcpAskBtn: string;
  mcpAiToggleLabel: string;
  mcpAiOffNote: string;
  // Delta 1–10 Polish & Features
  cmdPaletteOpenBtn: string;
  cmdPaletteTitle: string;
  cmdPalettePlaceholder: string;
  cmdPaletteNoResults: string;
  cmdPaletteGroupNav: string;
  cmdPaletteGroupCards: string;
  cmdPaletteGroupSessions: string;
  cmdPaletteGroupActions: string;
  cmdPaletteHint: string;
  providerQuotasTitle: string;
  providerQuotasEmpty: string;
  quotaHoursToEmpty: string;
  quotaManualLimitsTitle: string;
  quotaManualFiveHourLabel: string;
  quotaManualWeeklyLabel: string;
  quotaKillSwitchReadOnlyHint: string;
  sessionContextPartsTitle: string;
  sessionContextHistory: string;
  sessionContextFiles: string;
  sessionContextTools: string;
  sessionContextSystem: string;
  sessionContextTopFiles: string;
  sessionCompactionPred: string;
  cardChangesTitle: string;
  cardChangesReadOnlyBadge: string;
  cardChangesBranch: string;
  cardChangesFiles: string;
  cardChangesCommits: string;
  cardChangesChecks: string;
  overnightReportTitle: string;
  overnightSnapshotsCount: string;
  overnightTopSession: string;
  snapshotScrubberTitle: string;
  historyRetentionDaysLabel: string;
  historyExportJsonBtn: string;
  historyCompareDeltaBaseline: string;
  configLastCheckedLabel: string;
  messagingMatrixTitle: string;
  controlUndoBanner: string;
  controlUndoBtn: string;
  controlUndoneToast: string;
  costForecastTitle: string;
  costProjected7d: string;
  costProjected30d: string;
  costDailyAvg: string;
  anomaliesTitle: string;
  anomaliesNone: string;
  claimTitle: string;
  claimHolderLabel: string;
  claimStateActive: string;
  claimStateExpired: string;
  claimUnclaimed: string;
  claimLeaseRemaining: string;
  claimExpiresAt: string;
  claimHeartbeatAt: string;
  claimListeners: string;
  claimNoListeners: string;
  claimMonitorTitle: string;
  claimMonitorActive: string;
  claimMonitorExpired: string;
  claimMonitorListeners: string;
  claimHistoryTitle: string;
  claimHistoryEmpty: string;
  claimEventClaimAcquired: string;
  claimEventClaimDenied: string;
  claimEventClaimReleased: string;
  claimEventClaimExpired: string;
  claimEventStarted: string;
  claimEventDone: string;
  claimEventFailed: string;
  claimEventParked: string;
  claimEventRetrying: string;
  claimEventRequeued: string;
  claimEventRejected: string;
  claimEventWaiting: string;
  claimEventStopped: string;
  claimEventOther: string;
}

export const TRANSLATIONS: Record<Locale, TranslationDict> = {
  he: {
    appName: 'Agent Deck ל-OpenCode',
    readOnlyBadge: 'קריאה בלבד v1',
    demoModeLabel: 'מצב דמו',
    navOverview: 'סקירה',
    navQueue: 'תור משימות',
    navSessions: 'סשנים וסוכנים',
    navTokens: 'טוקנים ועלות',
    navReports: 'דוחות ואימות',
    navSettings: 'הגדרות',
    collapseSidebar: 'כווץ סרגל צד',
    expandSidebar: 'הרחב סרגל צד',
    openMenu: 'פתח תפריט ניווט',
    closeMenu: 'סגור תפריט ניווט',
    switchLanguage: 'English',
    switchThemeLight: 'מצב בהיר',
    switchThemeDark: 'מצב כהה',
    refreshSnapshot: 'רענן תמונת מצב',
    simulateStale: 'הדמה נתונים לא עדכניים (דמו)',
    liveActive: 'פעיל · מאסף חי',
    liveStopped: 'נעצר · נתונים לא עדכניים',
    staleBannerTitle: 'נתונים לא עדכניים / Stale data',
    staleBannerDesc: 'החיבור למאסף המקומי לא התרענן בזמן. חיוויים חיים הושהו.',
    healthHost: 'מארח מקומי',
    healthHostReachable: 'זמין',
    healthHostUnreachable: 'לא זמין',
    healthOpenCodeVersion: 'גרסת OpenCode',
    healthStopFile: 'דגל STOP',
    healthStopAbsent: 'אינו קיים',
    healthStopPresent: 'פעיל (עצירה)',
    healthLastUpdated: 'צולם לאחרונה',
    queueDoneTotal: 'הושלמו / סה״כ היום',
    queueWaiting: 'ממתינות',
    queueRunning: 'בביצוע',
    queueParked: 'חונות להחלטה',
    queueDoneToday: 'הושלמו היום',
    laneMain: 'מסלול ראשי',
    laneSide: 'מסלול צד',
    laneCountsLabel: 'לפי מסלול',
    filterAllLanes: 'כל המסלולים',
    laneStuckLabel: 'תקוע',
    laneTagMain: 'ראשי',
    laneTagSide: 'צד',
    laneTagUnknown: 'לא ידוע',
    laneLegendTitle: 'מקרא מסלולים',
    needsMeTag: 'צריך אותי',
    failuresColumnTitle: 'כשלים',
    failuresTodayLabel: 'כשלים היום',
    failureKindFailed: 'נכשל',
    failureKindBudget: 'נעצר תקציב',
    failureKindError: 'שגיאה',
    failureKindDecision: 'דורש החלטה',
    failureKindTransient: 'תקלה זמנית',
    failureTriageLabel: 'מצב טיפול בכשל',
    failureTriageRetrying: 'ניסיון חוזר',
    failureTriageRequeued: 'הוחזר לתור',
    failureTriageSplit: 'פוצל',
    failureTriageParked: 'חונה — צריך אותי',
    failureTriageArchived: 'מאורכב',
    failureTriageResolvedBy: 'נפתר בכרטיס',
    failureTriageAttempt: 'ניסיון',
    failureTriageAttempts: 'ניסיונות',
    failureTriageNextAttempt: 'ניסיון הבא',
    failureTriageChildren: 'תתי-כרטיסים',
    failureTriageClassification: 'סיווג',
    failureTriageEvidence: 'ראיות',
    runtimeElapsed: 'זמן שעבר',
    runtimeTimeLimit: 'גבול זמן',
    runtimeLastHeartbeat: 'דופק אחרון',
    runtimeLastProgress: 'התקדמות אחרונה',
    runtimeTimeoutReason: 'סיבת timeout',
    runtimeNeedsMeReason: 'צריך אותי',
    timeoutReasonStall: 'אין התקדמות',
    timeoutReasonTotalBudget: 'חריגת תקציב זמן',
    timeoutNeedsMeMaxAttempts: 'מקסימום ניסיונות',
    timeoutNeedsMeOther: 'דורש טיפול',
    runtimeChangedSincePrevious: 'מה השתנה מהניסיון הקודם',
    failureReasonLabel: 'סיבה',
    failureSourceReport: 'דוח',
    failureSourceOutbox: 'outbox',
    noFailures: 'אין כשלים להצגה',
    nowRunningTitle: 'בביצוע כעת',
    noRunningCard: 'אין כרטיס בביצוע כעת',
    currentStep: 'שלב נוכחי',
    projectLabel: 'פרויקט',
    agentLabel: 'סוכן',
    modelLabel: 'מודל',
    modelUnknown: 'לא ידוע',
    modelUnknownNoSource: 'אין מקור למודל',
    modelSwitchesTitle: 'החלפות מודל בהיסטוריה',
    modelSwitchesNone: 'לא תועדו החלפות מודל',
    modelSwitchesUnknown: 'לא ידוע — אין מקור להיסטוריית מודלים',
    modelSwitchesCount: 'החלפות שתועדו',
    startedAtLabel: 'התחיל ב',
    elapsedLabel: 'זמן שחלף',
    lastActivityLabel: 'פעילות אחרונה',
    costLabel: 'עלות משוערת',
    budgetLabel: 'תקציב',
    timeBudgetLabel: 'תקציב זמן',
    tokensBreakdownTitle: 'פירוט טוקנים',
    tokensInput: 'קלט',
    tokensOutput: 'פלט',
    tokensReasoning: 'חשיבה',
    tokensCacheRead: 'קריאת מטמון',
    tokensCacheWrite: 'כתיבת מטמון',
    tokensUsedBudget: 'טוקנים פעילים מול תקציב',
    minutesUnit: 'דק׳',
    tokensUnit: 'טוקנים',
    inspectCard: 'פתח פרטים',
    alertsTitle: 'התראות פעילות',
    alertParkedTitle: 'ממתין להחלטת בעלים',
    alertUnverifiedTitle: 'הושלם ללא אימות',
    alertWaitingTitle: 'כרטיס ממתין ללא ריצה',
    noAlerts: 'אין התראות פתוחות כרגע',
    showAllAlerts: 'הצג את כל {count} ההתראות',
    collapseAlerts: 'צמצם התראות',
    noRunningCardDesc: 'התור ממתין לכרטיס הבא. כשיתחיל כרטיס, הסטטוס, הזמן והתקציב יופיעו כאן.',
    overviewEmptyTitle: 'אין עדיין נתונים להצגה',
    overviewEmptyDesc: 'הסקירה מחוברת וממתינה לנתונים מהקולקטור. כרטיסים, סשנים והתראות יופיעו כאן אוטומטית.',
    noWaitingCards: 'אין כרטיסים ממתינים בתור',
    noOutcomes: 'אין עדיין תוצאות מאומתות או ממתינות להחלטה',
    noOverviewSessionsTitle: 'אין סשנים פעילים',
    noOverviewSessionsDesc: 'לא דווחו סשנים או סוכנים פעילים. הם יופיעו כאן כשהקולקטור יקלוט פעילות.',
    noSubagents: 'אין תתי־סוכנים פעילים',
    noHosts: 'לא הוגדרו מארחים נוספים',
    commMapEmpty: 'אין סשנים או כרטיסים להצגה במפת התקשורת',
    progressEventsTitle: 'אירועי התקדמות',
    progressEventsSubtitle: 'עדכונים חיים מהגשר: התחלה, סיום, כשל, תקיעה, תור ריק, STOP וניתוק',
    progressEventsEmpty: 'אין עדיין אירועי התקדמות',
    progressEventsAriaLabel: 'יומן אירועי התקדמות חי',
    progressEventStarted: 'התחיל',
    progressEventDone: 'הושלם',
    progressEventFailed: 'נכשל',
    progressEventStuck: 'תקוע',
    progressEventQueueEmpty: 'התור ריק',
    progressEventStop: 'עצירה (STOP)',
    progressEventDisconnect: 'נותק',
    progressEventCardLabel: 'כרטיס',
    progressEventLaneLabel: 'מסלול',
    progressEventReasonLabel: 'סיבה',
    progressHeartbeatLabel: 'דופק גשר',
    progressHeartbeatAlive: 'פעיל',
    progressHeartbeatStale: 'לא מגיב',
    progressHeartbeatMissing: 'לא דווח דופק',
    lessonsTitle: 'לקחים מכשלי היום',
    lessonsSubtitle: 'לכל כשל: שורש, תיקון, בדיקת רגרסיה וכלל מניעה אוטומטי',
    lessonRootCause: 'שורש',
    lessonFix: 'תיקון',
    lessonRegressionTest: 'טסט רגרסיה',
    lessonPreventionRule: 'כלל מניעה',
    lessonPreventionStatus: 'מצב מניעה',
    preventionEnforced: 'מניעה פעילה',
    preventionActive: 'במעקב',
    copyAlert: 'העתק התראה',
    copiedToast: 'הועתק ללוח',
    copyErrorToast: 'ההעתקה ללוח נכשלה',
    dismiss: 'סגור',
    copy: 'העתק',
    sessionsPreviewTitle: 'סשן ראשי ותת־סוכנים',
    mainSession: 'סשן ראשי',
    subagent: 'תת־סוכן',
    parentSession: 'סשן אב',
    contextPercent: 'הקשר',
    lastTool: 'כלי אחרון',
    totalsTodayTitle: 'סיכום היום',
    totalsSevenDaysTitle: 'מגמת 7 ימים',
    totalTokens: 'סה״כ טוקנים',
    totalCost: 'עלות כוללת',
    completedCards: 'הושלמו',
    recentOutcomesTitle: 'המתנה, חניה ואימות ביצוע',
    verifiedDone: 'הושלם ומאומת',
    unverifiedDone: 'הושלם ללא אימות',
    waitingQueuePreview: 'ממתינות בתור',
    parkedDecisionPreview: 'חונה להחלטה',
    testsEvidence: 'ראיות אימות',
    missingEvidence: 'חסרות ראיות אימות',
    evidenceMismatchLabel: 'פער בדיווח: הסוכן הצהיר על סיום אך חסרה הוכחת בדיקות',
    drawerTitle: 'פרטי כרטיס (קריאה בלבד)',
    drawerReadOnlyNote: 'גרסה v1 היא לקריאה בלבד — אין שינוי תור או קבצים.',
    closeDrawerAria: 'סגור מגירת פרטי כרטיס',
    cardIdLabel: 'מזהה כרטיס',
    stopCondition: 'תנאי עצירה',
    sessionId: 'מזהה סשן',
    decisionPrompt: 'החלטה נדרשת',
    reportTextLabel: 'טקסט דוח',
    reportClaimed: 'דיווח הסוכן',
    reportVerified: 'סטטוס אימות',
    cardSummaryTitle: 'תקציר כרטיס מאומת',
    cardSummaryCompact: 'שורת תקציר',
    cardSummaryGit: 'אמת גיט',
    cardSummaryCommits: 'קומיטים',
    cardSummaryUncommitted: 'קבצים לא-מקומיטים',
    cardSummaryNoCommits: 'אין קומיטים חדשים',
    cardSummaryNoUncommitted: 'אין קבצים לא-מקומיטים',
    cardSummaryVerification: 'קבלות אימות',
    cardSummaryVerified: 'מאומת',
    cardSummaryFailed: 'נכשל',
    cardSummaryUnverified: 'לא מאומת',
    cardSummaryOverlaps: 'אזהרות חפיפת קבצים',
    cardSummaryNoOverlaps: 'אין חפיפות',
    cardSummaryWatchdog: 'אזהרות watchdog (בלי עצירה)',
    cardSummaryNoWatchdog: 'אין אזהרות watchdog',
    cardSummaryOverlapWith: 'חופף עם',
    cardSummaryReceiptExit: 'קוד יציאה',
    cardSummaryWorktree: 'worktree מבודד',
    watchdogStall: 'תקיעה בלי אירועים',
    watchdogRepeatedFailure: 'כשלים זהים חוזרים',
    watchdogHighTurns: 'מספר תורות גבוה',
    copyCardId: 'העתק מזהה כרטיס',
    copySessionId: 'העתק מזהה סשן',
    copyReport: 'העתק דוח',
    v2ActionLabel: 'אשר / העבר כרטיס (v2)',
    v2ActionNote: 'פעולות שליטה יתווספו בגרסה v2',
    v2BoardReadOnlyNote: 'תצוגת קריאה בלבד v1 · גרירה ושינוי סטטוס יתווספו ב-v2',
    searchCardsPlaceholder: 'חיפוש לפי כותרת, פרויקט, סוכן או מזהה...',
    filterAllProjects: 'כל הפרויקטים',
    filterAllAgents: 'כל הסוכנים',
    filterAllStatuses: 'כל הסטטוסים',
    clearFilters: 'נקה סינון',
    emptyColumnTitle: 'אין כרטיסים בעמודה זו',
    emptyColumnDesc: 'אין כרגע משימות בסטטוס זה.',
    emptyColumnFilteredDesc: 'לא נמצאו כרטיסים התואמים את הסינון הנוכחי.',
    columnWaiting: 'ממתינות',
    columnRunning: 'בביצוע',
    columnParked: 'חונות להחלטה',
    columnDoneToday: 'הושלמו היום',
    stageLabel: 'שלב',
    stagePlannedDesc: 'מסך זה נמצא במפת הדרכים לשלב הבא ויחובר לנתוני getSnapshot() ללא כפילות לוגיקה.',
    settingsTitle: 'הגדרות ומערכת',
    settingsAppearance: 'ערכת נושא ותצוגה',
    settingsLanguage: 'שפה וכיווניות',
    settingsGlassQuality: 'איכות Liquid Glass',
    glassAuto: 'אוטומטי (מותאם חומרה)',
    glassHigh: 'מלא (טשטוש וברק)',
    glassReduced: 'מופחת (ביצועים / נגישות)',
    settingsVersionHealth: 'גרסה ובריאות שירות',
    appVersion: 'גרסת ממשק',
    healthEndpoint: 'נתיב /health',
    checkHealth: 'בדוק /health',
    healthStatusOk: 'תקין (200 OK)',
    healthStatusFail: 'בדיקה נכשלה',
    errorLogsTitle: 'יומן שגיאות לפי גרסה',
    errorLogsEmpty: 'לא נרשמו שגיאות בגרסה זו',
    simulateErrorLog: 'תעד שגיאת בדיקה',
    clearLogs: 'נקה יומן',
    thresholdsTitle: 'ספי התראות ותקציב',
    statusRunning: 'בביצוע',
    statusWaiting: 'ממתין',
    statusParked: 'חונה',
    statusDone: 'הושלם',
    sessionStatusBusy: 'עסוק (פעיל)',
    sessionStatusIdle: 'ממתין (שקט)',
    sessionStatusError: 'שגיאה',
    sessionTreeTitle: 'עץ סשנים ותת־סוכנים',
    sessionWaterfallTitle: 'מפל ביצוע (זמן × סוכן)',
    waterfallTimeAxis: 'חלון זמן יחסי',
    waterfallNow: 'עכשיו',
    waterfallNoBars: 'אין סשנים להצגה בציר הזמן',
    sessionDrawerTitle: 'פרטי סשן (קריאה בלבד)',
    closeSessionDrawerAria: 'סגור מגירת פרטי סשן',
    sessionReadOnlyNote: 'גרסה v1 היא לקריאה בלבד — ללא עצירה, היגוי או שינוי סשן.',
    modelVariantLabel: 'וריאנט',
    contextWarningLabel: 'אזהרת הקשר מעל 80%',
    recentToolsTitle: 'רשימת כלים אחרונים',
    toolStatusOk: 'הצליח',
    toolStatusRunning: 'רץ כעת',
    toolStatusError: 'נכשל',
    parentLinkLabel: 'סשן אב',
    childrenLinksLabel: 'תת־סוכנים מקושרים',
    noChildrenLabel: 'אין תת־סוכנים תחת סשן זה',
    searchSessionsPlaceholder: 'חיפוש לפי מזהה סשן, כותרת, סוכן, מודל או כלי...',
    emptySessionsTitle: 'לא נמצאו סשנים',
    emptySessionsDesc: 'אין סשנים התואמים את הסינון או החיפוש הנוכחיים.',
    v2SessionReadOnlyNote: 'תצוגת קריאה בלבד v1 · עצירה והיגוי סשנים יתווספו ב-v2',
    v2StopSteerLabel: 'עצור / כוון סשן (v2)',
    v2StopSteerNote: 'פעולות עצירה או היגוי יתווספו בגרסה v2',
    simulateLive: 'הדמיה חיה (דמו)',
    simulateLiveActive: 'הדמיה חיה · דמו',
    commMapTitle: 'מפת תקשורת סוכנים',
    commMapSubtitle: 'זרימת מידע מתמונת המצב בזמן אמת',
    commNodeCollector: 'מאסף מקומי',
    commNodeQueue: 'תור משימות',
    commNodeMain: 'סשן ראשי',
    commNodeModel: 'מודל AI',
    commNodeVerified: 'אימות',
    commEdgeSync: 'סנכרון',
    commEdgeDispatch: 'שיגור',
    commEdgeTokens: 'טוקנים ⇄',
    commEdgeDelegate: 'האצלה ↓',
    commEdgeResults: 'תוצאות ↑',
    commEdgeVerify: 'אימות ✓',
    commPausedLabel: 'מושהה (טאב מוסתר / נתונים לא עדכניים)',
    commReducedLabel: 'חיצים סטטיים (הפחתת תנועה)',
    thinkingLabel: 'מחשבה פעילה',
    tokensHeroTitle: 'סיכום טוקנים ועלויות היום',
    tokensFiltersReadOnlyNote: 'קריאה בלבד v1 · נתוני עלות וטוקנים מתמונת המצב',
    filterAllModels: 'כל המודלים',
    filterUnknownModel: 'מודל לא ידוע (ללא מקור)',
    searchTokensPlaceholder: 'חיפוש לפי כרטיס, סוכן, מודל או פרויקט...',
    exportCsv: 'ייצוא CSV',
    exportJson: 'ייצוא JSON',
    exportSuccessToast: 'פילוח הטוקנים הורד בהצלחה',
    exportErrorToast: 'הורדת הקובץ נכשלה',
    cacheHitRateLabel: 'שיעור פגיעות מטמון',
    cacheHitFormulaHint: 'קריאת מטמון מתוך (קלט + קריאת מטמון)',
    costPerDoneCardLabel: 'עלות ממוצעת לכרטיס שהושלם',
    activeBurnRateLabel: 'קצב צריכה פעיל',
    tokensPerMinUnit: 'טוקנים/דק׳',
    usdPerHourUnit: '$/שעה',
    overBudgetCountLabel: 'חריגות תקציב',
    overBudgetWarning: 'חריגת תקציב',
    withinBudgetLabel: 'בתוך התקציב',
    sevenDayChartTitle: 'מגמת 7 ימים — טוקנים, עלות וכרטיסים',
    sevenDayChartSubtitle: 'עמודות נוזליות (אינדיגו-ציאן) · קו עלות · רחף או הקש לפרטים',
    sevenDayBarLegend: 'טוקנים',
    sevenDayCostLegend: 'עלות ($)',
    sevenDayDoneLegend: 'כרטיסים שהושלמו',
    breakdownTitle: 'פילוח לפי כרטיס, סוכן, מודל ופרויקט',
    tabByCard: 'לפי כרטיס',
    tabByAgent: 'לפי סוכן',
    tabByModel: 'לפי מודל',
    tabByProject: 'לפי פרויקט',
    colName: 'פריט',
    colCardsCount: 'כרטיסים',
    colActiveTokens: 'טוקנים פעילים',
    colTokenShare: 'אחוז טוקנים',
    colCostShare: 'אחוז עלות',
    colBudgetUtilization: 'ניצול תקציב',
    colBurnRate: 'קצב/דק׳',
    tokenSavingViewTitle: 'תצוגת חיסכון בטוקנים — הקשר קבוע וקצב צריכה',
    fixedContextSizeLabel: 'גודל הקשר קבוע',
    contextUsedLabel: 'הקשר מנוצל',
    overBudgetWatchTitle: 'כרטיסים בחריגת תקציב / צריכה גבוהה',
    noOverBudgetCards: 'אין כרטיסים שחרגו מהתקציב בסינון הנוכחי',
    emptyTokensTitle: 'אין רשומות טוקנים תואמות',
    emptyTokensDesc: 'לא נמצאו כרטיסים התואמים את מסנני הפרויקט, הסוכן, המודל או החיפוש.',
    filteredScopeLabel: 'תצוגה מסוננת',
    reportsSummaryReportsToday: 'דוחות היום',
    reportsSummaryVerified: 'מאומתים',
    reportsSummaryUnverified: 'ללא אימות',
    reportsSummaryMismatch: 'סתירות / פערים',
    reportsSummaryNeedsDecision: 'ממתין להחלטה',
    verificationRateLabel: 'שיעור אימות',
    mismatchQueueTitle: 'תור פערים וסתירות (מהישן לחדש)',
    mismatchQueueSubtitle: 'כרטיסים שדווחו כהושלמו ללא ראיות אימות או עם ראיות סותרות',
    mismatchEmptyTitle: 'אין פערים בתור הביקורת',
    mismatchEmptyDesc: 'לא נמצאו כרטיסים עם חוסר ראיות או סתירה מול ההצהרה בסינון הנוכחי.',
    mismatchReasonMissing: 'הוצהר הושלם ללא ראיות בדיקה',
    mismatchReasonContradicting: 'סתירה: ספירת הבדיקות סותרת את ההצהרה',
    ageLabel: 'גיל דיווח',
    reportsListTitle: 'יומן דוחות וביקורת אימות',
    filterMismatchOnly: 'סתירות ופערים',
    filterNeedsDecision: 'ממתין להחלטה',
    filterInProgress: 'בעבודה / ממתין',
    searchReportsPlaceholder: 'חיפוש לפי כרטיס, פרויקט, סוכן, דוח או ראיה...',
    emptyReportsTitle: 'לא נמצאו דוחות תואמים',
    emptyReportsDesc: 'אין דוחות התואמים את המסננים או מילות החיפוש שנבחרו.',
    claimedStatusLabel: 'הצהרת הסוכן',
    verifiedStatusLabel: 'סטטוס מאומת',
    reportedTimeLabel: 'שעת דיווח',
    reportDrawerTitle: 'ביקורת דוח (קריאה בלבד)',
    closeReportDrawerAria: 'סגור מגירת ביקורת דוח',
    reportSideBySideTitle: 'השוואת הצהרה מול אימות',
    evidenceChecklistTitle: 'רשימת תיוג לראיות אימות',
    checklistTestsMatch: 'בדיקות שהוצהרו מול מאומתות',
    checklistVersionMarker: 'סמן גרסה חי',
    checklistDiffFiles: 'קבצים ושינויים (Diff)',
    checklistHealthSnapshot: 'מצב בריאות בעת הדיווח',
    noFilesChanged: 'לא נרשמה רשימת קבצים',
    cardEventsTimelineTitle: 'ציר אירועי הכרטיס',
    noTimelineEvents: 'אין אירועי ציר זמן מתועדים',
    copyEvidence: 'העתק ראיות',
    openCardDetail: 'פתח כרטיס',
    openSessionDetail: 'פתח סשן',
    v2ReportReadOnlyNote: 'מרכז ביקורת קריאה בלבד v1 · אישור או דחיית דוחות יתווספו ב-v2',
    v2ApproveReportLabel: 'אשר דוח (v2)',
    v2RejectReportLabel: 'דחה דוח (v2)',
    v2ReportActionNote: 'פעולות אישור ודחייה יתווספו בגרסה v2',
    justVerifiedLabel: 'אומת כעת',
    reportInProgressLabel: 'טרם דווח סיום',
    loadErrorTitle: 'טעינת תמונת המצב נכשלה',
    loadErrorRetry: 'נסה שוב',
    pwaInstallButton: 'התקן אפליקציה',
    pwaInstallIosButton: 'התקנה ב-iOS',
    pwaIosGuideTitle: 'הוספה למסך הבית ב-iPhone / iPad',
    pwaIosGuideBody: '1. הקש על כפתור השיתוף (Share) בסרגל Safari. 2. גלול ובחר "הוסף למסך הבית" (Add to Home Screen).',
    pwaOfflineNotice: 'מצב לא מקוון — מציג משאבים מקומיים שמורים',
    settingsSavedLocalNote: 'ההעדפות נשמרות מקומית בדפדפן ומוחלות מיידית ללא טעינה מחדש.',
    settingsLanguageDesc: 'תמיכה מלאה באנגלית LTR (ברירת מחדל) ובעברית RTL עם התאמת מספרים ותאריכים.',
    settingsDateNumberPreviewLabel: 'תצוגת מקומיות',
    settingsColorsTitle: 'ניהול צבעים ופלטות Liquid Glass',
    settingsPalettePresetLabel: 'ערכת צבעים מוכנה',
    presetIndigo: 'אינדיגו (ברירת מחדל)',
    presetOcean: 'אוקיינוס ספיר',
    presetEmerald: 'אמרלד מנטה',
    presetAmethyst: 'אמתיסט ורוד',
    presetCustom: 'מותאם אישית',
    settingsEditingLightPalette: 'עריכת מצב בהיר',
    settingsEditingDarkPalette: 'עריכת מצב כהה',
    colorAccentLabel: 'צבע הדגשה ראשי',
    colorAurora1Label: 'אורורה 1',
    colorAurora2Label: 'אורורה 2',
    colorAurora3Label: 'אורורה 3',
    colorBodyTextLabel: 'צבע טקסט ראשי',
    contrastRatioLabel: 'ניגודיות טקסט על זכוכית',
    contrastPassBadge: 'תקין (AA ≥ 4.5:1)',
    contrastWarningBadge: 'ניגודיות נמוכה (< 4.5:1)',
    contrastLowWarningText: 'הטקסט על גבי משטח הזכוכית נמוך מ-4.5:1. כהה/בהיר את צבע הטקסט כדי לשמור על קריאות.',
    glassPreviewTitle: 'תצוגה מקדימה — כרטיס Liquid Glass חי',
    glassPreviewBody: 'שכבת זכוכית שקופה למחצה מעל זוהר אורורה דינמי · קריאות 4.5:1 מובטחת',
    resetColorsBtn: 'אפס צבעים',
    exportPaletteBtn: 'ייצא פלטה JSON',
    importPaletteBtn: 'ייבא פלטה JSON',
    paletteExportedToast: 'קובץ הפלטה הורד',
    paletteImportedToast: 'הפלטה יובאה בהצלחה',
    paletteImportErrorToast: 'קובץ הפלטה אינו תקין',
    settingsFontsTitle: 'ניהול גופנים וטיפוגרפיה',
    fontHebrewLabel: 'גופן ממשק עברית',
    fontLatinLabel: 'גופן אנגלית / לועזית',
    fontHeadingLabel: 'גופן כותרות',
    fontMatchUi: 'תואם גופן ממשק',
    fontScaleLabel: 'קנה מידה לגודל גופן',
    fontTabularToggle: 'ספרות טבלאיות מיושרות (tabular-nums)',
    fontPreviewTitle: 'תצוגה מקדימה רב־לשונית',
    fontPreviewSentence: 'ניטור OpenCode חי: 12,345 טוקנים · $2.18 · 442/442 בדיקות עברו',
    resetFontsBtn: 'אפס גופנים',
    silentCardMinutesLabel: 'התראת כרטיס שקט (דקות)',
    budgetWarningPctLabel: 'אזהרת תקציב (%)',
    contextWarningPctLabel: 'אזהרת הקשר (%)',
    queueEmptyAlertLabel: 'הפעל התראת תור ריק',
    quietHoursToggleLabel: 'שעות שקט מתוזמנות',
    quietHoursStartLabel: 'התחלה',
    quietHoursEndLabel: 'סיום',
    shabbatPauseToggleLabel: 'מצב השהיית שבת וחג',
    notificationsTitle: 'ערוצי התראה',
    notifyInAppLabel: 'התראות בתוך הממשק',
    notifyDesktopLabel: 'התראות שולחן עבודה (מקומי)',
    notifyWebhookLabel: 'Webhook חיצוני (v2)',
    v2WebhookNote: 'משלוח Webhook אמיתי יופעל ב-v2 · v1 נשאר לקריאה בלבד',
    collectorTitle: 'מוכנות למאסף OpenCode (Collector)',
    collectorStatusDemoLabel: 'מצב דמו / Mock (ללא מאסף חי)',
    collectorUrlLabel: 'כתובת שרת מאסף מקומי',
    collectorTokenLabel: 'אסימון גישה (ממוסך בזיכרון בלבד)',
    collectorTokenPlaceholder: 'הזן אסימון מקומי (לא יוצג שוב)...',
    collectorTokenConfiguredHint: 'אסימון הוזן בזיכרון הסשן (•••••••• · מוסתר)',
    collectorTokenNeverShownNote: 'מסיבות אבטחה האסימון לעולם אינו מוצג חזרה ואינו נשמר בדפדפן או בייצוא JSON.',
    collectorTokenApplyBtn: 'החל מוסתר',
    collectorTokenAppliedToast: 'אסימון סשן הוחל באופן מוסתר (ללא שמירה בדפדפן)',
    collectorTestBtn: 'בדיקת חיבור',
    collectorTestResultOk: 'תוצאת דמו כנה: מבנה כתובת המאסף תקין, אך במצב v1-דמו הנתונים מגיעים מ-getSnapshot() המקומי ללא שליחת בקשת רשת.',
    collectorTestResultInvalid: 'כתובת לא תקינה — יש להזין כתובת http:// או https:// תקינה.',
    collectorContractLabel: 'גרסת חוזה נתונים',
    collectorSampleAgeLabel: 'גיל דגימה אחרונה',
    collectorStaleThresholdLabel: 'סף נתונים לא עדכניים (שניות)',
    collectorAllowlistLabel: 'רשימת פרויקטים מותרים (Allowlist)',
    collectorAllowlistPlaceholder: 'הוסף שם פרויקט (למשל demo-api)...',
    collectorAllowlistAddBtn: 'הוסף',
    collectorAllowlistEmpty: 'אין פרויקטים ברשימה המותרת',
    collectorReadOnlyNote: 'קריאה בלבד v1: הדפדפן אינו משנה את תור OpenCode או קבצי המארח.',
    collectorSetupTitle: 'הנחיות חיבור מהיר למאסף מקומי',
    collectorSetupSummary: 'הרץ מאסף קריאה-בלבד בפורט 4311 והחלף את גוף getSnapshot() ב-src/data/getSnapshot.ts ל-fetch("/api/snapshot") או SSE.',
    copySetupSummary: 'העתק הוראות',
    appSectionTitle: 'אפליקציה, ייצוא, איפוס וקוד פתוח',
    errorLogsAllVersionsOption: 'כל הגרסאות',
    exportSettingsBtn: 'ייצוא כל ההגדרות JSON',
    importSettingsBtn: 'ייבוא הגדרות JSON',
    resetAllSettingsBtn: 'איפוס כל ההגדרות לברירת מחדל',
    settingsExportedToast: 'קובץ ההגדרות הורד (ללא מפתחות או סודות)',
    settingsImportedToast: 'כל ההגדרות יובאו בהצלחה',
    settingsImportErrorToast: 'קובץ ההגדרות אינו תקין',
    settingsResetToast: 'כל ההגדרות אופסו לברירת המחדל',
    aboutOpenSourceTitle: 'אודות וקישורי קוד פתוח (Placeholders)',
    aboutOpenSourceDesc: 'פרויקט זה מוכן להפצה כקוד פתוח תחת רישיון MIT ללא טלמטריה או תלות חיצונית.',
    linkPlaceholderTag: 'קישור Placeholder לפני פרסום',
    ossRepoLabel: 'מאגר GitHub (Placeholder)',
    ossLicenseLabel: 'רישיון MIT (LICENSE)',
    ossContributingLabel: 'מדריך תרומה לקוד (CONTRIBUTING.md)',
    ossSecurityLabel: 'מדיניות אבטחה (SECURITY.md)',
    ossChangelogLabel: 'יומן שינויים (CHANGELOG.md)',
    ossPlaceholderToast: 'מזהה קובץ/קישור הועתק (קישור ציבורי יופעל עם פרסום המאגר)',
    simulateLiveStop: 'עצור הדמיה חיה (דמו)',
    secondsUnit: 'ש׳',
    daysShortUnit: 'י׳',
    sevenDayWindowTag: '7 ימים',
    paletteModeLightTag: 'בהיר',
    paletteModeDarkTag: 'כהה',
    navInbox: 'דורש טיפול',
    navMetrics: 'מדדים וגרפים',
    navHistory: 'היסטוריה ואבחון',
    inboxTitle: 'תיבת דואר "דורש טיפול" (Needs-Me)',
    inboxSubtitle: 'פריטי הרשאה, שאלות, שגיאות, תקיעות, פערים ומכסות מתמונת המצב — קריאה בלבד v1',
    inboxLocalOnlyBadge: 'השתקה/נקרא נשמרים מקומית בדפדפן בלבד (ללא שינוי שרת)',
    inboxOpenCountLabel: 'פתוחים לטיפול',
    inboxSnoozedCountLabel: 'מושתקים זמנית',
    inboxSeenCountLabel: 'סומנו כנקרא',
    inboxFilterAll: 'הכל',
    inboxFilterOpen: 'פתוחים',
    inboxFilterSnoozed: 'מושתקים',
    inboxFilterSeen: 'נקראו',
    inboxCatPermission: 'בקשת הרשאה',
    inboxCatQuestion: 'שאלת בעלים',
    inboxCatError: 'שגיאה',
    inboxCatStuck: 'תקוע / לולאה',
    inboxCatQueueEmpty: 'תור ריק',
    inboxCatStopFile: 'קובץ STOP',
    inboxCatMismatch: 'סתירת אימות',
    inboxCatQuota: 'סף מכסה',
    inboxCatFailure: 'כשל',
    inboxSevCritical: 'קריטי',
    inboxSevWarning: 'אזהרה',
    inboxSevInfo: 'מידע',
    inboxMarkSeen: 'סמן כנקרא (מקומי)',
    inboxMarkUnseen: 'סמן כלא נקרא',
    inboxSnooze30m: 'נודניק 30 דק׳',
    inboxSnooze2h: 'נודניק שעתיים',
    inboxUnsnooze: 'בטל השהיה',
    inboxClearLocalBtn: 'אפס מצב מקומי',
    inboxLocalClearedToast: 'מצב נקרא/מושהה מקומי אופס',
    inboxDemoTriggersLabel: 'תצוגת תנאים מדומים (דמו)',
    inboxPreviewStopToggle: 'הצג תרחיש STOP פעיל',
    inboxPreviewQueueEmptyToggle: 'הצג תרחיש תור ריק',
    inboxEmptyTitle: 'אין פריטים פתוחים בתצוגה זו',
    inboxEmptyDesc: 'כל ההתראות טופלו, הושהו מקומית, או סוננו. ניתן להציג תרחישי דמו או לנקות מסננים.',
    inboxDesktopTitle: 'הרשאת התראות שולחן עבודה (דמו כנה)',
    inboxDesktopDesc: 'בדיקת הרשאת Notification API בדפדפן. במצב דמו v1 אין שליחת התראות רקע או Push.',
    inboxDesktopStatusLabel: 'סטטוס הרשאה בדפדפן',
    inboxDesktopGranted: 'מאושרת (granted)',
    inboxDesktopDenied: 'חסומה (denied)',
    inboxDesktopDefault: 'טרם התבקשה (default)',
    inboxDesktopUnsupported: 'לא נתמך בדפדפן זה',
    inboxDesktopRequestBtn: 'בקש הרשאת דפדפן',
    inboxDesktopDemoToast: 'בדיקת דמו מקומית בלבד: לא נשלחה התראת Push חיצונית',
    metricsTitle: 'מדדים, גרפים ותחזיות ביצוע',
    metricsSubtitle: 'תפוקה, זמני מחזור והמתנה, מדדי אמינות, מכסות ותרשימי זרימה מסונכרנים 1:1 עם טוקנים ודוחות',
    metricsPeriodCompareTitle: 'השוואת תקופה מול 7 ימים קודמים',
    metricsVsPrev7d: 'מול 7 ימים קודמים',
    metricThroughput: 'תפוקה יומית (ממוצע)',
    metricVerifiedPerDay: 'מאומתים ליום',
    metricAvgCycleTime: 'זמן מחזור ממוצע',
    metricAvgWaitTime: 'זמן המתנה ממוצע',
    metricSuccessRate: 'שיעור הצלחה (מאומת)',
    metricMismatchRate: 'שיעור סתירות',
    metricStuckRate: 'שיעור תקיעות',
    metricCostPerVerifiedCard: 'עלות לכרטיס מאומת',
    metricCompactions: 'דחיסות הקשר',
    metricContextPeak: 'שיא הקשר ממוצע',
    metricsCardsPerDayUnit: 'כרטיסים/יום',
    metricsPtsUnit: 'נק׳',
    metricsMedianLabel: 'חציון',
    metricsExportCsv: 'ייצוא מדדים CSV',
    metricsExportJson: 'ייצוא מדדים JSON',
    metricsExportPng: 'ייצוא גרף PNG',
    metricsExportPngSuccess: 'תמונת PNG של הגרף הורדה בהצלחה',
    metricsExportPngError: 'ייצוא PNG נכשל',
    chartDataTableToggle: 'טבלת נתונים נגישה',
    chartRtlMirroredNote: 'ציר הזמן משוקף ל-RTL (היום משמאל)',
    chartLiquidAreaTitle: 'גרף שטח נוזלי — מגמת טוקנים והשלמות 7 ימים',
    chartLiquidAreaSubtitle: 'אזור אינדיגו-ציאן מסונכרן עם עמודת היום במסך טוקנים',
    chartStackedBarsTitle: 'עמודות נערמות — מאומתים, סתירות וללא אימות',
    chartStackedBarsSubtitle: 'התפלגות יומית מול סה״כ הושלמו',
    chartHeatmapTitle: 'מפת חום פעילות (שעה × יום)',
    chartHeatmapSubtitle: 'עצימות פעולות סוכנים לפי חלון של 4 שעות בשבוע האחרון',
    heatmapDayCol: 'תאריך',
    heatmapSlotCol: 'טווח שעות',
    heatmapActionsCol: 'פעולות',
    chartSankeyTitle: 'תרשים זרימה Sankey — סוכן ← כלי ← תוצאה',
    chartSankeySubtitle: 'ניתוב קריאות כלים ותוצאות אימות מתוך תמונת המצב',
    sankeyAgentCol: 'סוכן',
    sankeyToolCol: 'כלי',
    sankeyOutcomeCol: 'תוצאה',
    sankeyCountCol: 'קריאות',
    chartAgentMixTitle: 'תמהיל שימוש לפי סוכן',
    chartModelMixTitle: 'תמהיל שימוש לפי מודל',
    quotaTitle: 'מכסות טוקנים ותחזית צריכה (5 שעות ושבועי)',
    quotaFiveHourLabel: 'חלון 5 שעות',
    quotaWeeklyLabel: 'מכסה שבועית',
    quotaForecastLabel: 'קצב ותחזית מיצוי',
    quotaDepletesIn: 'צפי להגעה לסף בעוד',
    quotaHoursUnit: 'שע׳',
    quotaStableLabel: 'צריכה יציבה במסגרת החלון',
    quotaThresholdLabel: 'סף פעיל',
    quotaNormal: 'תקין (< 70%)',
    loopAlertsTitle: 'זיהוי לולאות חוזרות (Loop Detection)',
    loopAlertsEmpty: 'לא זוהו לולאות כלים או ניסיונות חוזרים חריגים',
    loopRepeatLabel: 'חזרות רצופות',
    contextCompositionTitle: 'הרכב חלון ההקשר (סשן ראשי)',
    contextCompSystem: 'כללי מערכת',
    contextCompSkills: 'מיומנויות ו-MCP',
    contextCompConversation: 'שיחה והוראות',
    contextCompTools: 'פלט כלים',
    contextCompCache: 'קידומת מטמון',
    contextCompFree: 'יתרה פנויה',
    contextCompCompactions: 'דחיסות שבוצעו',
    changesViewTitle: 'תצוגת שינויים, PR ובדיקות CI (דמו)',
    changesBranchLabel: 'ענף נוכחי',
    changesUncommittedLabel: 'קבצים לא שמורים',
    changesCommitsTitle: 'קומיטים אחרונים',
    changesCiTitle: 'בדיקות CI ו-PR',
    ciStatusPass: 'עבר',
    ciStatusWarn: 'אזהרה',
    ciStatusFail: 'נכשל',
    ciStatusPending: 'רץ כעת',
    historyTitle: 'שחזור היסטוריית סשנים ובריאות תצורה',
    historySubtitle: 'ניגון ציר זמן צעד-אחר-צעד, השוואת עד 3 סשנים ואבחון Hooks/Skills/MCP',
    historyReplayTitle: 'נגן שחזור סשן אינטראקטיבי',
    historyStepPrev: 'צעד קודם',
    historyStepNext: 'צעד הבא',
    historyPlayReplay: 'נגן שחזור',
    historyPauseReplay: 'השהה שחזור',
    historyCompareTitle: 'השוואת סשנים (עד 3 במקביל)',
    historyCompareSubtitle: 'בחר עד 3 סשנים מרשימת ההיסטוריה להשוואת טוקנים, זמנים ותוצאות',
    historyCompareClear: 'נקה בחירה',
    historyCompareMax3Note: 'נבחרו {count}/3 סשנים להשוואה',
    historyMetricCol: 'מדד',
    historyDurationCol: 'משך ביצוע',
    historyWaitCol: 'המתנה בתור',
    historyCompactionsCol: 'דחיסות',
    historyToolCallsCol: 'קריאות כלים',
    historyOutcomeCol: 'תוצאה',
    configHealthTitle: 'לוח בריאות תצורה (Hooks, Settings, Skills, MCP, מודלים)',
    configHealthSubtitle: 'בדיקות מוכנות קריאה-בלבד מתוך תמונת המצב',
    configHealthEmpty: 'אין בדיקות תצורה זמינות בתמונת המצב הנוכחית.',
    configCheckHooks: 'Hooks',
    configCheckSettings: 'הגדרות ומדיניות',
    configCheckSkills: 'מיומנויות (Skills)',
    configCheckMcp: 'שרתי MCP',
    configCheckModelServer: 'שרת מודלים',
    configStatusPass: 'תקין',
    configStatusWarn: 'אזהרה',
    configStatusFail: 'נכשל',
    configRemediationLabel: 'המלצת תיקון',
    messagingSectionTitle: 'אינטגרציות הודעות והתראות (Slack, Discord, Telegram, Email, Webhook)',
    messagingSectionDesc: 'תצורה מקומית לממשק ההודעות. במצב דמו v1 לא נשלחות בקשות רשת אמיתיות — לחצן הבדיקה מציג הדמיה כנה.',
    messagingQuietRespectNote: 'כל הערוצים מכבדים אוטומטית את הגדרות שעות השקט והשהיית השבת/חג.',
    messagingEnabledLabel: 'הפעל ערוץ',
    messagingTargetLabel: 'יעד / ערוץ תצוגה (לא סוד)',
    messagingSecretLabel: 'כתובת Webhook או אסימון (ממוסך בזיכרון בלבד)',
    messagingSecretPlaceholder: 'הדבק URL או אסימון סודי (לעולם לא יוצג שוב)...',
    messagingSecretMaskedHint: 'סוד מוגדר בזיכרון הסשן (••••••••)',
    messagingSecretNeverStoredNote: 'אינו נשמר ב-localStorage ואינו מיוצא בקובצי JSON.',
    messagingApplySecretBtn: 'שמור ממוסך',
    messagingSecretAppliedToast: 'סוד הערוץ הוחל בזיכרון הממוסך של הסשן בלבד',
    messagingDeliveryLabel: 'מצב משלוח',
    messagingDeliveryInstant: 'מיידי (Instant)',
    messagingDeliveryDigest: 'תקציר מרוכז (Digest)',
    messagingEventsLabel: 'ניתוב אירועים',
    messagingDedupeMinLabel: 'מניעת כפילויות (דק׳)',
    messagingCooldownMinLabel: 'צינון בין התראות (דק׳)',
    messagingTestBtn: 'שלח הודעת בדיקה (דמו)',
    messagingTestDemoToast: 'בדיקת דמו כנה: הודעה לא נשלחה לרשת (ערוץ מוכן ל-v2)',
    messagingChannelDisabledNote: 'יש להפעיל את הערוץ כדי להפעיל שליחת בדיקת דמו',
    msgChannelSlack: 'Slack',
    msgChannelDiscord: 'Discord',
    msgChannelTelegram: 'Telegram',
    msgChannelEmail: 'אימייל (Email)',
    msgChannelWebhook: 'Webhook כללי',
    msgEventStuck: 'תקיעה / איטיות',
    msgEventParkedPermission: 'חונה / הרשאה',
    msgEventErrorStop: 'שגיאה / STOP',
    msgEventMismatch: 'סתירת אימות',
    msgEventQuota: 'סף מכסה',
    msgEventDone: 'השלמת כרטיס',
    navControl: 'בקרה ו-MCP (v2)',
    filterAllTools: 'כל הכלים',
    filterToolLabel: 'כלי / מתאם',
    filterAllHosts: 'כל המארחים',
    filterHostLabel: 'מארח',
    multiToolOverviewTitle: 'מתאמים וכלי סוכנים פעילים',
    multiHostOverviewTitle: 'מארחים ושרתים מרוחקים (Localhost / Tailscale)',
    staleHostAlertTitle: 'מארח מרוחק לא עדכני',
    staleHostAlertDesc: 'אחד מהמארחים המרוחקים לא שלח פעימת לב בטווח המותר.',
    hostTransportLocal: 'Localhost',
    hostTransportTailscale: 'Tailscale',
    hostTransportPush: 'Signed Push',
    hostHeartbeatLabel: 'פעימה אחרונה',
    securityPostureLabel: 'פרופיל אבטחה',
    securityPostureLocalOnly: 'Localhost / Tailscale בלבד · ללא פורט ציבורי · מיסוך סודות',
    opencodeDbLabel: 'opencode.db (קריאה בלבד)',
    opencodeServeLabel: 'OpenCode Serve',
    historyStoreLabel: 'מאגר היסטוריה מקומי',
    controlModeArmedBadge: 'בקרת v2 חמושה (אישור + ביקורת)',
    controlArmTitle: 'שער בקרה v2 — מאושר ומתועד ביומן ביקורת',
    controlArmDesc: 'בברירת מחדל לוח הבקרה הוא לקריאה בלבד (v1). הפעלת מצב v2 מחייבת אישור מפורש וסיבה לכל פעולה, וכותבת כל שינוי ליומן הביקורת.',
    controlArmBtn: 'חמש בקרת v2 (דמו מאושר)',
    controlDisarmBtn: 'נעל חזרה לקריאה בלבד (v1)',
    controlActionKillSwitch: 'מתג עצירה (STOP)',
    controlActionPauseQueue: 'השהה תור משימות',
    controlActionResumeQueue: 'חדש תור משימות',
    controlActionApprovePerm: 'אשר הרשאה / החלטה',
    controlActionDenyPerm: 'דחה הרשאה',
    controlActionStopCard: 'עצור כרטיס והעבר לחניה',
    controlActionSteerCard: 'כוון כרטיס (Steer)',
    controlConfirmTitle: 'אישור פעולת בקרה v2',
    controlConfirmDesc: 'פעולה זו תשנה את מצב העבודה בדמו ותתועד מיידית ביומן הביקורת.',
    controlConfirmReasonLabel: 'סיבת הפעולה (נרשם ביומן הביקורת)',
    controlConfirmReasonPlaceholder: 'לדוגמה: אושר לאחר בדיקת צילומי RTL',
    controlConfirmSteerLabel: 'הנחיית הכוונה לכרטיס (Steer prompt)',
    controlConfirmSteerPlaceholder: 'הנחיה קצרה לסוכן הפעיל...',
    controlConfirmSubmitBtn: 'אשר ובצע פעולה',
    controlConfirmCancelBtn: 'ביטול',
    controlAuditLogTitle: 'יומן ביקורת פעולות v2 (אחרונים תחילה)',
    controlAuditEmpty: 'טרם בוצעו פעולות בקרה v2. כל פעולה מאושרת תתועד כאן עם מצב קודם, מצב חדש וסיבה.',
    controlAuditColTime: 'זמן',
    controlAuditColAction: 'פעולה',
    controlAuditColTarget: 'יעד',
    controlAuditColTransition: 'מעבר מצב',
    controlAuditColReason: 'סיבה',
    controlConfirmedToast: 'פעולת v2 בוצעה באישור ותועדה ביומן הביקורת',
    controlQueuePausedBanner: 'תור המשימות מושהה ע״י מפעיל (בקרת v2 מאושרת)',
    mcpInspectorTitle: 'שרת MCP — תשאול מצב הלוח (Read-only)',
    mcpInspectorDesc: 'שאל על סוכנים, מכסות, מארחים, שימוש או יומן ביקורת ללא קריאות AI חיצוניות.',
    mcpQueryPlaceholder: 'לדוגמה: agents, tokens/quota, hosts, audit...',
    mcpAskBtn: 'שאל את הלוח (MCP)',
    mcpAiToggleLabel: 'ניתוח AI אופציונלי (כבוי כברירת מחדל)',
    mcpAiOffNote: 'ברירת מחדל כבויה — תשובות דטרמיניסטיות מתמונת המצב.',
    cmdPaletteOpenBtn: 'חיפוש מהיר (⌘K)',
    cmdPaletteTitle: 'לוח פקודות מהיר',
    cmdPalettePlaceholder: 'קפוץ למסך, כרטיס, סשן או פעולה...',
    cmdPaletteNoResults: 'לא נמצאו תוצאות תואמות',
    cmdPaletteGroupNav: 'מסכים',
    cmdPaletteGroupCards: 'כרטיסים בתור',
    cmdPaletteGroupSessions: 'סשנים פעילים',
    cmdPaletteGroupActions: 'פעולות מהירות',
    cmdPaletteHint: '↑↓ ניווט · Enter פתיחה · Esc סגירה',
    providerQuotasTitle: 'מכסות לפי ספק ומודל (5 שעות / שבועי)',
    providerQuotasEmpty: 'אין נתוני מכסות ספקים זמינים בתמונת המצב.',
    quotaHoursToEmpty: 'זמן משוער לריקון',
    quotaManualLimitsTitle: 'גבולות מכסה ידניים (כאשר לספק אין API)',
    quotaManualFiveHourLabel: 'מגבלת 5 שעות ידנית (טוקנים)',
    quotaManualWeeklyLabel: 'מגבלה שבועית ידנית (טוקנים)',
    quotaKillSwitchReadOnlyHint: 'מתג STOP נעול במצב קריאה בלבד v1 — חמש בקרת v2 להפעלה',
    sessionContextPartsTitle: 'הרכב חלון הקשר (סשן)',
    sessionContextHistory: 'היסטוריה',
    sessionContextFiles: 'קבצים',
    sessionContextTools: 'כלים',
    sessionContextSystem: 'מערכת',
    sessionContextTopFiles: 'קבצים כבדים בהקשר',
    sessionCompactionPred: 'תחזית דחיסה (Compaction)',
    cardChangesTitle: 'שינויי קוד, קומיטים ו-PR (קריאה בלבד)',
    cardChangesReadOnlyBadge: 'git read-only מאומת',
    cardChangesBranch: 'ענף',
    cardChangesFiles: 'קבצים ששונו',
    cardChangesCommits: 'קומיטים',
    cardChangesChecks: 'בדיקות CI',
    overnightReportTitle: 'דוח לילה וסיכום תמונות מצב',
    overnightSnapshotsCount: 'דגימות שמורות',
    overnightTopSession: 'סשן מוביל בצריכה',
    snapshotScrubberTitle: 'ציר זמן תמונות מצב שמורות',
    historyRetentionDaysLabel: 'שמירת היסטוריה (ימים)',
    historyExportJsonBtn: 'ייצוא היסטוריה JSON',
    historyCompareDeltaBaseline: 'בסיס להשוואה',
    configLastCheckedLabel: 'בדיקה אחרונה',
    messagingMatrixTitle: 'מטריצת ניתוב אירועים חיה',
    controlUndoBanner: 'ניתן לבטל את הפעולה האחרונה בתוך חלון הביטול',
    controlUndoBtn: 'בטל פעולה (Undo)',
    controlUndoneToast: 'פעולת v2 בוטלה בהצלחה ונרשמה ביומן הביקורת',
    costForecastTitle: 'תחזית עלויות ואנומליות',
    costProjected7d: 'תחזית 7 ימים',
    costProjected30d: 'תחזית 30 יום',
    costDailyAvg: 'ממוצע יומי',
    anomaliesTitle: 'אנומליות שזוהו',
    anomaliesNone: 'לא זוהו חריגות עלות או צריכה',
    claimTitle: 'תפיסת כרטיס והיסטוריה',
    claimHolderLabel: 'מחזיק',
    claimStateActive: 'תפיסה פעילה',
    claimStateExpired: 'פג תוקף התפיסה',
    claimUnclaimed: 'לא נתפס',
    claimLeaseRemaining: 'נותר בתוקף',
    claimExpiresAt: 'בתוקף עד',
    claimHeartbeatAt: 'דופק אחרון',
    claimListeners: 'מאזינים',
    claimNoListeners: 'אין מאזינים',
    claimMonitorTitle: 'מאזין תפיסות',
    claimMonitorActive: 'פעילות',
    claimMonitorExpired: 'פגות תוקף',
    claimMonitorListeners: 'מאזינים',
    claimHistoryTitle: 'היסטוריית כרטיס',
    claimHistoryEmpty: 'אין היסטוריית כרטיס',
    claimEventClaimAcquired: 'הכרטיס נתפס',
    claimEventClaimDenied: 'תפיסה נדחתה',
    claimEventClaimReleased: 'התפיסה שוחררה',
    claimEventClaimExpired: 'תפיסה פגה',
    claimEventStarted: 'התחיל',
    claimEventDone: 'הושלם',
    claimEventFailed: 'נכשל',
    claimEventParked: 'חונה',
    claimEventRetrying: 'ממתין לניסיון חוזר',
    claimEventRequeued: 'הוחזר לתור',
    claimEventRejected: 'נדחה',
    claimEventWaiting: 'ממתין',
    claimEventStopped: 'נעצר',
    claimEventOther: 'אירוע',
  },
  en: {
    appName: 'Agent Deck for OpenCode',
    readOnlyBadge: 'Read-only v1',
    demoModeLabel: 'Demo Mode',
    navOverview: 'Overview',
    navQueue: 'Queue Board',
    navSessions: 'Sessions',
    navTokens: 'Tokens & Cost',
    navReports: 'Reports',
    navSettings: 'Settings',
    collapseSidebar: 'Collapse sidebar',
    expandSidebar: 'Expand sidebar',
    openMenu: 'Open navigation menu',
    closeMenu: 'Close navigation menu',
    switchLanguage: 'עברית',
    switchThemeLight: 'Light mode',
    switchThemeDark: 'Dark mode',
    refreshSnapshot: 'Refresh snapshot',
    simulateStale: 'Simulate stale data (Demo)',
    liveActive: 'Live · live collector',
    liveStopped: 'Paused · Stale data',
    staleBannerTitle: 'נתונים לא עדכניים / Stale data',
    staleBannerDesc: 'Local collector snapshot has not refreshed within threshold. Live indicators are paused.',
    healthHost: 'Host',
    healthHostReachable: 'Reachable',
    healthHostUnreachable: 'Unreachable',
    healthOpenCodeVersion: 'OpenCode',
    healthStopFile: 'STOP file',
    healthStopAbsent: 'Absent',
    healthStopPresent: 'Present',
    healthLastUpdated: 'Captured',
    queueDoneTotal: 'Done / Total today',
    queueWaiting: 'Waiting',
    queueRunning: 'Running',
    queueParked: 'Parked',
    queueDoneToday: 'Done today',
    laneMain: 'Main lane',
    laneSide: 'Side lane',
    laneCountsLabel: 'By lane',
    filterAllLanes: 'All lanes',
    laneStuckLabel: 'Stuck',
    laneTagMain: 'Main',
    laneTagSide: 'Side',
    laneTagUnknown: 'Unknown',
    laneLegendTitle: 'Lane legend',
    needsMeTag: 'Needs me',
    failuresColumnTitle: 'Failures',
    failuresTodayLabel: 'Failures today',
    failureKindFailed: 'Failed',
    failureKindBudget: 'Budget stopped',
    failureKindError: 'Error',
    failureKindDecision: 'Decision needed',
    failureKindTransient: 'Transient failure',
    failureTriageLabel: 'Failure triage state',
    failureTriageRetrying: 'Retrying',
    failureTriageRequeued: 'Requeued',
    failureTriageSplit: 'Split',
    failureTriageParked: 'Parked — needs me',
    failureTriageArchived: 'Archived',
    failureTriageResolvedBy: 'Resolved by card',
    failureTriageAttempt: 'Attempt',
    failureTriageAttempts: 'Attempts',
    failureTriageNextAttempt: 'Next attempt',
    failureTriageChildren: 'Children',
    failureTriageClassification: 'Classification',
    failureTriageEvidence: 'Evidence',
    runtimeElapsed: 'Elapsed',
    runtimeTimeLimit: 'Time limit',
    runtimeLastHeartbeat: 'Last heartbeat',
    runtimeLastProgress: 'Last progress',
    runtimeTimeoutReason: 'Timeout reason',
    runtimeNeedsMeReason: 'Needs me',
    timeoutReasonStall: 'No progress (stalled)',
    timeoutReasonTotalBudget: 'Time budget exceeded',
    timeoutNeedsMeMaxAttempts: 'Max attempts reached',
    timeoutNeedsMeOther: 'Needs attention',
    runtimeChangedSincePrevious: 'Changed since previous attempt',
    failureReasonLabel: 'Reason',
    failureSourceReport: 'Report',
    failureSourceOutbox: 'outbox',
    noFailures: 'No failures to show',
    nowRunningTitle: 'Now Running',
    noRunningCard: 'No card currently running',
    currentStep: 'Current step',
    projectLabel: 'Project',
    agentLabel: 'Agent',
    modelLabel: 'Model',
    modelUnknown: 'Unknown',
    modelUnknownNoSource: 'No model source',
    modelSwitchesTitle: 'Model switches in history',
    modelSwitchesNone: 'No model switches recorded',
    modelSwitchesUnknown: 'Unknown — no model history source',
    modelSwitchesCount: 'Recorded switches',
    startedAtLabel: 'Started',
    elapsedLabel: 'Elapsed',
    lastActivityLabel: 'Last activity',
    costLabel: 'Cost',
    budgetLabel: 'Budget',
    timeBudgetLabel: 'Time budget',
    tokensBreakdownTitle: 'Token breakdown',
    tokensInput: 'Input',
    tokensOutput: 'Output',
    tokensReasoning: 'Reasoning',
    tokensCacheRead: 'Cache read',
    tokensCacheWrite: 'Cache write',
    tokensUsedBudget: 'Active tokens vs budget',
    minutesUnit: 'min',
    tokensUnit: 'tokens',
    inspectCard: 'Inspect card',
    alertsTitle: 'Active Alerts',
    alertParkedTitle: 'Parked Decision Needed',
    alertUnverifiedTitle: 'Done Unverified',
    alertWaitingTitle: 'Card Waiting Without a Run',
    noAlerts: 'No open alerts',
    showAllAlerts: 'Show all {count} alerts',
    collapseAlerts: 'Collapse alerts',
    noRunningCardDesc: 'The queue is waiting for the next card. Status, timing and budget will appear here once a card starts.',
    overviewEmptyTitle: 'No data to show yet',
    overviewEmptyDesc: 'The overview is connected and waiting for collector data. Cards, sessions and alerts will appear here automatically.',
    noWaitingCards: 'No waiting cards in the queue',
    noOutcomes: 'No verified or parked outcomes yet',
    noOverviewSessionsTitle: 'No active sessions',
    noOverviewSessionsDesc: 'No active sessions or agents have been reported. They will appear here when the collector sees activity.',
    noSubagents: 'No active subagents',
    noHosts: 'No additional hosts configured',
    commMapEmpty: 'No sessions or cards to show on the communication map',
    progressEventsTitle: 'Progress events',
    progressEventsSubtitle: 'Live updates from the bridge: started, done, failed, stuck, queue empty, STOP and disconnect',
    progressEventsEmpty: 'No progress events yet',
    progressEventsAriaLabel: 'Live progress event log',
    progressEventStarted: 'Started',
    progressEventDone: 'Done',
    progressEventFailed: 'Failed',
    progressEventStuck: 'Stuck',
    progressEventQueueEmpty: 'Queue empty',
    progressEventStop: 'STOP',
    progressEventDisconnect: 'Disconnected',
    progressEventCardLabel: 'Card',
    progressEventLaneLabel: 'Lane',
    progressEventReasonLabel: 'Reason',
    progressHeartbeatLabel: 'Bridge heartbeat',
    progressHeartbeatAlive: 'Alive',
    progressHeartbeatStale: 'Not responding',
    progressHeartbeatMissing: 'No heartbeat reported',
    lessonsTitle: 'Lessons from today’s failures',
    lessonsSubtitle: 'For every failure: root cause, fix, regression test and automatic prevention rule',
    lessonRootCause: 'Root cause',
    lessonFix: 'Fix',
    lessonRegressionTest: 'Regression test',
    lessonPreventionRule: 'Prevention rule',
    lessonPreventionStatus: 'Prevention status',
    preventionEnforced: 'Prevention enforced',
    preventionActive: 'Monitoring',
    copyAlert: 'Copy alert',
    copiedToast: 'Copied to clipboard',
    copyErrorToast: 'Clipboard copy failed',
    dismiss: 'Dismiss',
    copy: 'Copy',
    sessionsPreviewTitle: 'Main Session & Subagents',
    mainSession: 'Main session',
    subagent: 'Subagent',
    parentSession: 'Parent',
    contextPercent: 'Context',
    lastTool: 'Last tool',
    totalsTodayTitle: 'Today Totals',
    totalsSevenDaysTitle: '7-Day Totals',
    totalTokens: 'Total tokens',
    totalCost: 'Total cost',
    completedCards: 'Completed',
    recentOutcomesTitle: 'Queue, Parked & Done Evidence',
    verifiedDone: 'Done · Verified',
    unverifiedDone: 'Done · Unverified',
    waitingQueuePreview: 'Waiting Queue',
    parkedDecisionPreview: 'Parked for Decision',
    testsEvidence: 'Evidence',
    missingEvidence: 'No verification evidence attached',
    evidenceMismatchLabel: 'Claimed vs Verified mismatch: agent reported done without test evidence',
    drawerTitle: 'Card Details (Read-only)',
    drawerReadOnlyNote: 'v1 is strictly read-only — no queue, session, or file mutations.',
    closeDrawerAria: 'Close card detail drawer',
    cardIdLabel: 'Card ID',
    stopCondition: 'Stop condition',
    sessionId: 'Session ID',
    decisionPrompt: 'Owner decision needed',
    reportTextLabel: 'Report text',
    reportClaimed: 'Claimed summary',
    reportVerified: 'Verification status',
    cardSummaryTitle: 'Verified card summary',
    cardSummaryCompact: 'Compact summary',
    cardSummaryGit: 'Git truth',
    cardSummaryCommits: 'Commits',
    cardSummaryUncommitted: 'Uncommitted files',
    cardSummaryNoCommits: 'No new commits',
    cardSummaryNoUncommitted: 'No uncommitted files',
    cardSummaryVerification: 'Verification receipts',
    cardSummaryVerified: 'Verified',
    cardSummaryFailed: 'Failed',
    cardSummaryUnverified: 'Unverified',
    cardSummaryOverlaps: 'File overlap warnings',
    cardSummaryNoOverlaps: 'No overlaps',
    cardSummaryWatchdog: 'Watchdog warnings (warn-only)',
    cardSummaryNoWatchdog: 'No watchdog warnings',
    cardSummaryOverlapWith: 'Overlaps with',
    cardSummaryReceiptExit: 'Exit code',
    cardSummaryWorktree: 'Isolated worktree',
    watchdogStall: 'Stall without events',
    watchdogRepeatedFailure: 'Repeated identical failures',
    watchdogHighTurns: 'High turn count',
    copyCardId: 'Copy card ID',
    copySessionId: 'Copy session ID',
    copyReport: 'Copy report',
    v2ActionLabel: 'Approve / Move card (v2)',
    v2ActionNote: 'Interactive control actions are deferred to v2',
    v2BoardReadOnlyNote: 'Read-only v1 · Drag-to-mutate and status controls arrive in v2',
    searchCardsPlaceholder: 'Search by title, project, agent, or ID...',
    filterAllProjects: 'All projects',
    filterAllAgents: 'All agents',
    filterAllStatuses: 'All statuses',
    clearFilters: 'Clear filters',
    emptyColumnTitle: 'No cards in column',
    emptyColumnDesc: 'There are currently no cards in this state.',
    emptyColumnFilteredDesc: 'No cards match the active filters or search query.',
    columnWaiting: 'Waiting',
    columnRunning: 'Running',
    columnParked: 'Parked (needs decision)',
    columnDoneToday: 'Done today',
    stageLabel: 'Stage',
    stagePlannedDesc: 'Structured placeholder for the upcoming stage, bound to the shared getSnapshot() contract.',
    settingsTitle: 'Settings & Diagnostics',
    settingsAppearance: 'Theme & Appearance',
    settingsLanguage: 'Language & Direction',
    settingsGlassQuality: 'Liquid Glass Quality',
    glassAuto: 'Auto (Adaptive)',
    glassHigh: 'High (Full blur & specular)',
    glassReduced: 'Reduced (Performance / Transparency)',
    settingsVersionHealth: 'Version & Service Health',
    appVersion: 'UI Version',
    healthEndpoint: '/health route',
    checkHealth: 'Check /health',
    healthStatusOk: 'Healthy (200 OK)',
    healthStatusFail: 'Check failed',
    errorLogsTitle: 'Error Logs by Version',
    errorLogsEmpty: 'No errors recorded for this version',
    simulateErrorLog: 'Log test error',
    clearLogs: 'Clear logs',
    thresholdsTitle: 'Alerts & Budget Thresholds',
    statusRunning: 'Running',
    statusWaiting: 'Waiting',
    statusParked: 'Parked',
    statusDone: 'Done',
    sessionStatusBusy: 'Busy',
    sessionStatusIdle: 'Idle',
    sessionStatusError: 'Error',
    sessionTreeTitle: 'Session Tree & Subagents',
    sessionWaterfallTitle: 'Execution Waterfall (Time × Agent)',
    waterfallTimeAxis: 'Relative timeline',
    waterfallNow: 'Now',
    waterfallNoBars: 'No sessions to render on timeline',
    sessionDrawerTitle: 'Session Details (Read-only)',
    closeSessionDrawerAria: 'Close session detail drawer',
    sessionReadOnlyNote: 'v1 is strictly read-only — no session stop, steer, or mutation actions.',
    modelVariantLabel: 'Variant',
    contextWarningLabel: 'Context warning > 80%',
    recentToolsTitle: 'Recent Tool Calls',
    toolStatusOk: 'OK',
    toolStatusRunning: 'Running',
    toolStatusError: 'Error',
    parentLinkLabel: 'Parent session',
    childrenLinksLabel: 'Child subagents',
    noChildrenLabel: 'No child subagents under this session',
    searchSessionsPlaceholder: 'Search by session ID, title, agent, model, or tool...',
    emptySessionsTitle: 'No matching sessions',
    emptySessionsDesc: 'No sessions match the active filters or search query.',
    v2SessionReadOnlyNote: 'Read-only v1 · Session stop and steer controls arrive in v2',
    v2StopSteerLabel: 'Stop / Steer session (v2)',
    v2StopSteerNote: 'Stop and steer controls are deferred to v2',
    simulateLive: 'Simulate live (Demo)',
    simulateLiveActive: 'Live Demo',
    commMapTitle: 'Agent Communication Map',
    commMapSubtitle: 'Snapshot-driven data flow & tool activity',
    commNodeCollector: 'Collector',
    commNodeQueue: 'Queue',
    commNodeMain: 'Main Session',
    commNodeModel: 'Model',
    commNodeVerified: 'Verified',
    commEdgeSync: 'Sync',
    commEdgeDispatch: 'Dispatch',
    commEdgeTokens: 'Tokens ⇄',
    commEdgeDelegate: 'Delegate ↓',
    commEdgeResults: 'Results ↑',
    commEdgeVerify: 'Verify ✓',
    commPausedLabel: 'Paused (tab hidden / stale)',
    commReducedLabel: 'Static flow (reduced motion)',
    thinkingLabel: 'Thinking',
    tokensHeroTitle: 'Today Tokens & Cost',
    tokensFiltersReadOnlyNote: 'Read-only v1 · Usage & cost computed directly from snapshot',
    filterAllModels: 'All models',
    filterUnknownModel: 'Unknown model (no source)',
    searchTokensPlaceholder: 'Search by card, agent, model, or project...',
    exportCsv: 'Export CSV',
    exportJson: 'Export JSON',
    exportSuccessToast: 'Token breakdown downloaded',
    exportErrorToast: 'Export download failed',
    cacheHitRateLabel: 'Cache hit rate',
    cacheHitFormulaHint: 'Cache read / (input + cache read)',
    costPerDoneCardLabel: 'Cost per completed card',
    activeBurnRateLabel: 'Active burn rate',
    tokensPerMinUnit: 'tok/min',
    usdPerHourUnit: '$/hr',
    overBudgetCountLabel: 'Over-budget cards',
    overBudgetWarning: 'Over budget',
    withinBudgetLabel: 'Within budget',
    sevenDayChartTitle: '7-Day Trend — Tokens, Cost & Completed Cards',
    sevenDayChartSubtitle: 'Indigo-to-cyan liquid token bars · cost curve · hover or tap day for details',
    sevenDayBarLegend: 'Tokens',
    sevenDayCostLegend: 'Cost ($)',
    sevenDayDoneLegend: 'Done cards',
    breakdownTitle: 'Usage Breakdown by Card, Agent, Model & Project',
    tabByCard: 'Per Card',
    tabByAgent: 'Per Agent',
    tabByModel: 'Per Model',
    tabByProject: 'Per Project',
    colName: 'Item',
    colCardsCount: 'Cards',
    colActiveTokens: 'Active tokens',
    colTokenShare: 'Token share',
    colCostShare: 'Cost share',
    colBudgetUtilization: 'Budget',
    colBurnRate: 'Burn rate',
    tokenSavingViewTitle: 'Token-Saving View — Fixed Context & Burn Rate',
    fixedContextSizeLabel: 'Fixed context size',
    contextUsedLabel: 'Context used',
    overBudgetWatchTitle: 'Over-Budget & High-Burn Watchlist',
    noOverBudgetCards: 'No filtered cards exceed token or time budgets',
    emptyTokensTitle: 'No matching token records',
    emptyTokensDesc: 'No cards match the active project, agent, model, or search filters.',
    filteredScopeLabel: 'Filtered scope',
    reportsSummaryReportsToday: 'Reports today',
    reportsSummaryVerified: 'Verified',
    reportsSummaryUnverified: 'Unverified',
    reportsSummaryMismatch: 'Mismatch',
    reportsSummaryNeedsDecision: 'Needs decision',
    verificationRateLabel: 'Verification rate',
    mismatchQueueTitle: 'Mismatch Queue (Oldest First)',
    mismatchQueueSubtitle: 'Cards claimed done without evidence or with contradicting test logs',
    mismatchEmptyTitle: 'No mismatches in audit queue',
    mismatchEmptyDesc: 'No cards match missing or contradicting evidence under active filters.',
    mismatchReasonMissing: 'Claimed done without test evidence',
    mismatchReasonContradicting: 'Contradicting evidence vs claimed tests',
    ageLabel: 'Age',
    reportsListTitle: 'Verification Audit Ledger',
    filterMismatchOnly: 'Mismatch',
    filterNeedsDecision: 'Needs decision',
    filterInProgress: 'In progress / Waiting',
    searchReportsPlaceholder: 'Search by card, project, agent, report, or evidence...',
    emptyReportsTitle: 'No matching reports',
    emptyReportsDesc: 'No report records match the active status, project, agent, or search filters.',
    claimedStatusLabel: 'Claimed',
    verifiedStatusLabel: 'Verified',
    reportedTimeLabel: 'Reported',
    reportDrawerTitle: 'Report Audit (Read-only)',
    closeReportDrawerAria: 'Close report audit drawer',
    reportSideBySideTitle: 'Claimed vs Verified Comparison',
    evidenceChecklistTitle: 'Verification Evidence Checklist',
    checklistTestsMatch: 'Tests claimed vs verified',
    checklistVersionMarker: 'Live version marker',
    checklistDiffFiles: 'Diff & changed files',
    checklistHealthSnapshot: 'Collector health at capture',
    noFilesChanged: 'No changed file list attached',
    cardEventsTimelineTitle: 'Card Event Timeline',
    noTimelineEvents: 'No timeline events recorded',
    copyEvidence: 'Copy evidence',
    openCardDetail: 'Inspect card',
    openSessionDetail: 'Inspect session',
    v2ReportReadOnlyNote: 'Read-only audit center v1 · Approve/reject mutations arrive in v2',
    v2ApproveReportLabel: 'Approve report (v2)',
    v2RejectReportLabel: 'Reject report (v2)',
    v2ReportActionNote: 'Approve and reject actions are deferred to v2',
    justVerifiedLabel: 'Verified now',
    reportInProgressLabel: 'Pending completion',
    loadErrorTitle: 'Failed to load snapshot',
    loadErrorRetry: 'Retry',
    pwaInstallButton: 'Install App',
    pwaInstallIosButton: 'Install on iOS',
    pwaIosGuideTitle: 'Add to Home Screen on iPhone / iPad',
    pwaIosGuideBody: '1. Tap the Share button in Safari toolbar. 2. Scroll down and tap "Add to Home Screen".',
    pwaOfflineNotice: 'Offline mode — showing cached local assets',
    settingsSavedLocalNote: 'Preferences persist locally in browser storage and apply immediately without reloading.',
    settingsLanguageDesc: 'Full English LTR (default) and Hebrew RTL mirror with localized dates and numbers.',
    settingsDateNumberPreviewLabel: 'Locale sample',
    settingsColorsTitle: 'Color Management & Liquid Glass Palettes',
    settingsPalettePresetLabel: 'Palette preset',
    presetIndigo: 'Indigo (Default)',
    presetOcean: 'Ocean Sapphire',
    presetEmerald: 'Emerald Mint',
    presetAmethyst: 'Amethyst Sunset',
    presetCustom: 'Custom',
    settingsEditingLightPalette: 'Editing Light palette',
    settingsEditingDarkPalette: 'Editing Dark palette',
    colorAccentLabel: 'Primary accent',
    colorAurora1Label: 'Aurora glow 1',
    colorAurora2Label: 'Aurora glow 2',
    colorAurora3Label: 'Aurora glow 3',
    colorBodyTextLabel: 'Body text color',
    contrastRatioLabel: 'Body text vs glass contrast',
    contrastPassBadge: 'Pass (AA ≥ 4.5:1)',
    contrastWarningBadge: 'Low contrast (< 4.5:1)',
    contrastLowWarningText: 'Body text on frosted glass falls below 4.5:1. Adjust text shade to maintain WCAG AA legibility.',
    glassPreviewTitle: 'Live Liquid Glass Card Preview',
    glassPreviewBody: 'Translucent specular rim over reactive ambient aurora · 4.5:1 text legibility enforced',
    resetColorsBtn: 'Reset colors',
    exportPaletteBtn: 'Export palette JSON',
    importPaletteBtn: 'Import palette JSON',
    paletteExportedToast: 'Palette JSON downloaded',
    paletteImportedToast: 'Palette imported successfully',
    paletteImportErrorToast: 'Invalid palette JSON file',
    settingsFontsTitle: 'Font & Typography Management',
    fontHebrewLabel: 'Hebrew UI font',
    fontLatinLabel: 'Latin UI font',
    fontHeadingLabel: 'Heading font',
    fontMatchUi: 'Match UI font',
    fontScaleLabel: 'Font size scale',
    fontTabularToggle: 'Tabular aligned figures (tabular-nums)',
    fontPreviewTitle: 'Bilingual Live Preview',
    fontPreviewSentence: 'ניטור OpenCode חי · Live monitor: 12,345 tokens · $2.18 · 442/442 specs passed',
    resetFontsBtn: 'Reset fonts',
    silentCardMinutesLabel: 'Silent-card alert (min)',
    budgetWarningPctLabel: 'Budget warning (%)',
    contextWarningPctLabel: 'Context warning (%)',
    queueEmptyAlertLabel: 'Alert when queue becomes empty',
    quietHoursToggleLabel: 'Scheduled quiet hours',
    quietHoursStartLabel: 'Start',
    quietHoursEndLabel: 'End',
    shabbatPauseToggleLabel: 'Shabbat & holiday quiet pause',
    notificationsTitle: 'Notification Channels',
    notifyInAppLabel: 'In-app toast alerts',
    notifyDesktopLabel: 'Desktop notifications (local)',
    notifyWebhookLabel: 'Webhook dispatch (v2)',
    v2WebhookNote: 'Outbound webhooks arrive in v2 · v1 stays strictly read-only',
    collectorTitle: 'OpenCode Collector Readiness',
    collectorStatusDemoLabel: 'Mock / Demo Mode (no live collector)',
    collectorUrlLabel: 'Local collector URL',
    collectorTokenLabel: 'Access token (masked, never shown back)',
    collectorTokenPlaceholder: 'Enter local bearer token...',
    collectorTokenConfiguredHint: 'Token masked in session memory (••••••••)',
    collectorTokenNeverShownNote: 'For security, entered tokens are never displayed back, saved in localStorage, or included in JSON exports.',
    collectorTokenApplyBtn: 'Apply masked',
    collectorTokenAppliedToast: 'Token applied in masked session memory only',
    collectorTestBtn: 'Test connection',
    collectorTestResultOk: 'Honest demo result: URL format is valid, but v1 Demo Mode reads exclusively from local getSnapshot() without sending outbound collector probes.',
    collectorTestResultInvalid: 'Invalid URL — enter a valid http:// or https:// local collector endpoint.',
    collectorContractLabel: 'Data contract version',
    collectorSampleAgeLabel: 'Last sample age',
    collectorStaleThresholdLabel: 'Stale threshold (sec)',
    collectorAllowlistLabel: 'Project allowlist',
    collectorAllowlistPlaceholder: 'Add project slug (e.g. demo-api)...',
    collectorAllowlistAddBtn: 'Add',
    collectorAllowlistEmpty: 'No projects in allowlist',
    collectorReadOnlyNote: 'Read-only v1: UI never alters OpenCode queues, sessions, or host files.',
    collectorSetupTitle: 'Local Collector Wiring Summary',
    collectorSetupSummary: 'Run read-only collector on port 4311 and swap getSnapshot() in src/data/getSnapshot.ts to fetch("/api/snapshot") or SSE.',
    copySetupSummary: 'Copy setup',
    appSectionTitle: 'App, Export, Reset & Open Source',
    errorLogsAllVersionsOption: 'All versions',
    exportSettingsBtn: 'Export settings JSON',
    importSettingsBtn: 'Import settings JSON',
    resetAllSettingsBtn: 'Reset all settings to default',
    settingsExportedToast: 'Settings JSON downloaded (credentials excluded)',
    settingsImportedToast: 'All settings imported successfully',
    settingsImportErrorToast: 'Invalid settings JSON file',
    settingsResetToast: 'All settings restored to defaults',
    aboutOpenSourceTitle: 'About & Open-Source Links (Placeholders)',
    aboutOpenSourceDesc: 'Prepared for MIT open-source release with zero telemetry or external dependencies.',
    linkPlaceholderTag: 'Pre-publish placeholder',
    ossRepoLabel: 'GitHub Repository (Placeholder)',
    ossLicenseLabel: 'MIT License (LICENSE)',
    ossContributingLabel: 'Contributing Guide (CONTRIBUTING.md)',
    ossSecurityLabel: 'Security Policy (SECURITY.md)',
    ossChangelogLabel: 'Changelog (CHANGELOG.md)',
    ossPlaceholderToast: 'Reference copied (public repo URL activates on release)',
    simulateLiveStop: 'Stop live demo',
    secondsUnit: 's',
    daysShortUnit: 'd',
    sevenDayWindowTag: '7d',
    paletteModeLightTag: 'Light',
    paletteModeDarkTag: 'Dark',
    navInbox: 'Needs-Me Inbox',
    navMetrics: 'Metrics & Graphs',
    navHistory: 'Replay & Ops',
    inboxTitle: 'Needs-Me Inbox',
    inboxSubtitle: 'Permissions, owner questions, errors, stuck cards, mismatches & quota thresholds — read-only v1',
    inboxLocalOnlyBadge: 'Snooze & mark-seen stay local to your browser only (never alters OpenCode)',
    inboxOpenCountLabel: 'Open items',
    inboxSnoozedCountLabel: 'Snoozed locally',
    inboxSeenCountLabel: 'Marked seen',
    inboxFilterAll: 'All',
    inboxFilterOpen: 'Open',
    inboxFilterSnoozed: 'Snoozed',
    inboxFilterSeen: 'Seen',
    inboxCatPermission: 'Permission',
    inboxCatQuestion: 'Question',
    inboxCatError: 'Error',
    inboxCatStuck: 'Stuck / Loop',
    inboxCatQueueEmpty: 'Queue Empty',
    inboxCatStopFile: 'STOP Flag',
    inboxCatMismatch: 'Mismatch',
    inboxCatQuota: 'Quota',
    inboxCatFailure: 'Failure',
    inboxSevCritical: 'Critical',
    inboxSevWarning: 'Warning',
    inboxSevInfo: 'Info',
    inboxMarkSeen: 'Mark seen (local)',
    inboxMarkUnseen: 'Mark unseen',
    inboxSnooze30m: 'Snooze 30m',
    inboxSnooze2h: 'Snooze 2h',
    inboxUnsnooze: 'Unsnooze',
    inboxClearLocalBtn: 'Reset local inbox state',
    inboxLocalClearedToast: 'Local seen and snoozed states cleared',
    inboxDemoTriggersLabel: 'Demo Condition Previews',
    inboxPreviewStopToggle: 'Preview active STOP flag',
    inboxPreviewQueueEmptyToggle: 'Preview queue-empty alert',
    inboxEmptyTitle: 'Inbox clear for this filter',
    inboxEmptyDesc: 'All actionable items are handled, snoozed locally, or filtered out.',
    inboxDesktopTitle: 'Desktop Notification Permission (Honest Demo)',
    inboxDesktopDesc: 'Reads real browser Notification.permission state. Demo v1 never dispatches background push messages.',
    inboxDesktopStatusLabel: 'Browser permission state',
    inboxDesktopGranted: 'Granted',
    inboxDesktopDenied: 'Denied',
    inboxDesktopDefault: 'Not requested (default)',
    inboxDesktopUnsupported: 'Unsupported in this browser',
    inboxDesktopRequestBtn: 'Request permission',
    inboxDesktopDemoToast: 'Honest demo check only: no external background notification sent in v1',
    metricsTitle: 'Metrics, Graphs & Forecasts',
    metricsSubtitle: 'Throughput, cycle & wait times, reliability rates, quotas & flow analytics reconciled 1:1 with Tokens & Reports',
    metricsPeriodCompareTitle: '7-Day Period Comparison vs Previous 7d',
    metricsVsPrev7d: 'vs prev 7d',
    metricThroughput: 'Throughput (avg)',
    metricVerifiedPerDay: 'Verified / day',
    metricAvgCycleTime: 'Avg cycle time',
    metricAvgWaitTime: 'Avg queue wait',
    metricSuccessRate: 'Verified success rate',
    metricMismatchRate: 'Mismatch rate',
    metricStuckRate: 'Stuck rate',
    metricCostPerVerifiedCard: 'Cost per verified card',
    metricCompactions: 'Context compactions',
    metricContextPeak: 'Avg peak context',
    metricsCardsPerDayUnit: 'cards/day',
    metricsPtsUnit: 'pts',
    metricsMedianLabel: 'Median',
    metricsExportCsv: 'Export CSV',
    metricsExportJson: 'Export JSON',
    metricsExportPng: 'Export PNG',
    metricsExportPngSuccess: 'Chart PNG snapshot downloaded',
    metricsExportPngError: 'PNG export failed',
    chartDataTableToggle: 'Accessible data table',
    chartRtlMirroredNote: 'RTL chart mirrored (today on left)',
    chartLiquidAreaTitle: 'Liquid Area — 7-Day Token & Completion Trend',
    chartLiquidAreaSubtitle: 'Indigo-to-cyan gradient curve reconciled with Tokens screen daily series',
    chartStackedBarsTitle: 'Stacked Outcome Bars — Verified, Mismatch & Unverified',
    chartStackedBarsSubtitle: 'Daily verification composition across completed cards',
    chartHeatmapTitle: 'Activity Heatmap (Hour Bucket × Day)',
    chartHeatmapSubtitle: '4-hour window agent activity intensity over the last 7 days',
    heatmapDayCol: 'Date',
    heatmapSlotCol: 'Time window',
    heatmapActionsCol: 'Actions',
    chartSankeyTitle: 'Sankey Flow — Agent → Tool → Outcome',
    chartSankeySubtitle: 'Tool invocation routing from worker agent through verification outcome',
    sankeyAgentCol: 'Agent',
    sankeyToolCol: 'Tool',
    sankeyOutcomeCol: 'Outcome',
    sankeyCountCol: 'Calls',
    chartAgentMixTitle: 'Agent Utilization Mix',
    chartModelMixTitle: 'Model Usage Mix',
    quotaTitle: 'Token Quota Windows & Burn-Down Forecast (5h & Weekly)',
    quotaFiveHourLabel: '5-Hour Rolling Window',
    quotaWeeklyLabel: 'Weekly Allocation',
    quotaForecastLabel: 'Burn-down forecast',
    quotaDepletesIn: 'Projected cap in',
    quotaHoursUnit: 'h',
    quotaStableLabel: 'Within steady-state pace',
    quotaThresholdLabel: 'Active threshold',
    quotaNormal: 'Nominal (< 70%)',
    loopAlertsTitle: 'Retry & Tool Loop Detection',
    loopAlertsEmpty: 'No repetitive tool or retry loops detected',
    loopRepeatLabel: 'Consecutive repeats',
    contextCompositionTitle: 'Context Window Composition (Main Session)',
    contextCompSystem: 'System rules',
    contextCompSkills: 'Skills & MCP',
    contextCompConversation: 'Conversation',
    contextCompTools: 'Tool outputs',
    contextCompCache: 'Cached prefix',
    contextCompFree: 'Free headroom',
    contextCompCompactions: 'Compactions run',
    changesViewTitle: 'Workspace Changes, Commits & CI Checks (Demo)',
    changesBranchLabel: 'Branch',
    changesUncommittedLabel: 'Uncommitted files',
    changesCommitsTitle: 'Recent Commits',
    changesCiTitle: 'PR & CI Status',
    ciStatusPass: 'Pass',
    ciStatusWarn: 'Warn',
    ciStatusFail: 'Fail',
    ciStatusPending: 'Running',
    historyTitle: 'Session History Replay & Config Diagnostics',
    historySubtitle: 'Step-by-step trace playback, side-by-side comparison up to 3 sessions, and workspace health checks',
    historyReplayTitle: 'Interactive Trace Replay Timeline',
    historyStepPrev: 'Previous step',
    historyStepNext: 'Next step',
    historyPlayReplay: 'Play replay',
    historyPauseReplay: 'Pause replay',
    historyCompareTitle: 'Compare Sessions (up to 3 side-by-side)',
    historyCompareSubtitle: 'Select up to 3 historical runs to compare duration, wait time, tokens, cost, compactions, and outcome',
    historyCompareClear: 'Clear selection',
    historyCompareMax3Note: '{count}/3 selected for comparison',
    historyMetricCol: 'Metric',
    historyDurationCol: 'Duration',
    historyWaitCol: 'Queue wait',
    historyCompactionsCol: 'Compactions',
    historyToolCallsCol: 'Tool calls',
    historyOutcomeCol: 'Outcome',
    configHealthTitle: 'Config Health Panel (Hooks, Settings, Skills, MCP, Model Server)',
    configHealthSubtitle: 'Read-only diagnostic probe state from snapshot contract',
    configHealthEmpty: 'No configuration checks available in the current snapshot.',
    configCheckHooks: 'Hooks',
    configCheckSettings: 'Settings & Policy',
    configCheckSkills: 'Skills',
    configCheckMcp: 'MCP Servers',
    configCheckModelServer: 'Model Server',
    configStatusPass: 'Pass',
    configStatusWarn: 'Warn',
    configStatusFail: 'Fail',
    configRemediationLabel: 'Remediation',
    messagingSectionTitle: 'Messaging Integrations (Slack, Discord, Telegram, Email, Webhook)',
    messagingSectionDesc: 'Local routing config. Demo v1 sends zero outbound network requests — Test button emits an honest local confirmation toast.',
    messagingQuietRespectNote: 'All channels honor Quiet Hours and Shabbat/Holiday pause configured above.',
    messagingEnabledLabel: 'Enabled',
    messagingTargetLabel: 'Target display label (non-secret)',
    messagingSecretLabel: 'Webhook URL or bot token (session-masked only)',
    messagingSecretPlaceholder: 'Paste secret URL or token (never shown back)...',
    messagingSecretMaskedHint: 'Configured masked in session memory (••••••••)',
    messagingSecretNeverStoredNote: 'Never written to localStorage or exported JSON.',
    messagingApplySecretBtn: 'Apply masked',
    messagingSecretAppliedToast: 'Channel credential stored in masked session memory only',
    messagingDeliveryLabel: 'Delivery mode',
    messagingDeliveryInstant: 'Instant',
    messagingDeliveryDigest: 'Digest',
    messagingEventsLabel: 'Event routing',
    messagingDedupeMinLabel: 'Dedupe (min)',
    messagingCooldownMinLabel: 'Cooldown (min)',
    messagingTestBtn: 'Test message (Demo)',
    messagingTestDemoToast: 'Honest demo test: zero network request sent (channel config valid locally)',
    messagingChannelDisabledNote: 'Enable channel to run Demo test notification',
    msgChannelSlack: 'Slack',
    msgChannelDiscord: 'Discord',
    msgChannelTelegram: 'Telegram',
    msgChannelEmail: 'Email',
    msgChannelWebhook: 'Generic Webhook',
    msgEventStuck: 'Stuck / Silent',
    msgEventParkedPermission: 'Parked / Permission',
    msgEventErrorStop: 'Error / STOP',
    msgEventMismatch: 'Mismatch',
    msgEventQuota: 'Quota threshold',
    msgEventDone: 'Card done',
    navControl: 'Control & MCP (v2)',
    filterAllTools: 'All tools',
    filterToolLabel: 'Tool / adapter',
    filterAllHosts: 'All hosts',
    filterHostLabel: 'Host',
    multiToolOverviewTitle: 'Multi-Tool Agent Adapters',
    multiHostOverviewTitle: 'Hosts & Remote Servers (Localhost / Tailscale)',
    staleHostAlertTitle: 'Stale remote host',
    staleHostAlertDesc: 'One or more remote hosts exceeded heartbeat threshold.',
    hostTransportLocal: 'Localhost',
    hostTransportTailscale: 'Tailscale',
    hostTransportPush: 'Signed Push',
    hostHeartbeatLabel: 'Last heartbeat',
    securityPostureLabel: 'Security posture',
    securityPostureLocalOnly: 'Localhost / Tailscale only · no public port · secret redaction active',
    opencodeDbLabel: 'opencode.db (query-only)',
    opencodeServeLabel: 'OpenCode Serve',
    historyStoreLabel: 'Local history store',
    controlModeArmedBadge: 'v2 Control Armed (Confirmed + Audited)',
    controlArmTitle: 'v2 Control Gate — Confirmation & Audit Required',
    controlArmDesc: 'Agent Deck defaults to Read-only v1. Arming v2 unlocks permission approval/denial, stop/steer, kill switch, and queue pause/resume — each gated by an explicit confirmation modal and logged to the audit trail.',
    controlArmBtn: 'Arm v2 Control (Demo)',
    controlDisarmBtn: 'Lock back to Read-only v1',
    controlActionKillSwitch: 'Toggle STOP Kill Switch',
    controlActionPauseQueue: 'Pause Queue Dispatch',
    controlActionResumeQueue: 'Resume Queue Dispatch',
    controlActionApprovePerm: 'Approve Permission / Decision',
    controlActionDenyPerm: 'Deny Permission',
    controlActionStopCard: 'Stop Card -> Park',
    controlActionSteerCard: 'Steer Card',
    controlConfirmTitle: 'Confirm v2 Control Action',
    controlConfirmDesc: 'This confirmed action updates Demo state immediately and appends an immutable audit entry.',
    controlConfirmReasonLabel: 'Audit reason (recorded permanently)',
    controlConfirmReasonPlaceholder: 'e.g. Approved after reviewing RTL layout screenshots',
    controlConfirmSteerLabel: 'Steer guidance for worker agent',
    controlConfirmSteerPlaceholder: 'Short instruction to steer the running worker...',
    controlConfirmSubmitBtn: 'Confirm & Execute',
    controlConfirmCancelBtn: 'Cancel',
    controlAuditLogTitle: 'v2 Control Audit Trail (Newest First)',
    controlAuditEmpty: 'No v2 control actions executed yet. Every confirmed action logs actor, timestamp, state transition, and reason here.',
    controlAuditColTime: 'Time',
    controlAuditColAction: 'Action',
    controlAuditColTarget: 'Target',
    controlAuditColTransition: 'Transition',
    controlAuditColReason: 'Reason',
    controlConfirmedToast: 'v2 action confirmed and recorded in audit trail',
    controlQueuePausedBanner: 'Queue dispatch paused by operator (confirmed v2 control)',
    mcpInspectorTitle: 'MCP Server — Ask the Deck (Read-Only)',
    mcpInspectorDesc: 'Query live agents, token/quota usage, remote hosts, or audit trail deterministically without AI calls.',
    mcpQueryPlaceholder: 'Ask about agents, tokens/quota, hosts, or audit...',
    mcpAskBtn: 'Ask Deck (MCP)',
    mcpAiToggleLabel: 'Optional AI Analyze (OFF by default)',
    mcpAiOffNote: 'Off by default — responses use deterministic snapshot telemetry only.',
    cmdPaletteOpenBtn: 'Command (⌘K)',
    cmdPaletteTitle: 'Command Palette',
    cmdPalettePlaceholder: 'Jump to screen, card, session, or action...',
    cmdPaletteNoResults: 'No matching commands found',
    cmdPaletteGroupNav: 'Screens',
    cmdPaletteGroupCards: 'Queue Cards',
    cmdPaletteGroupSessions: 'Active Sessions',
    cmdPaletteGroupActions: 'Quick Actions',
    cmdPaletteHint: '↑↓ navigate · Enter select · Esc close',
    providerQuotasTitle: 'Per-Provider & Model Quotas (5h / Weekly)',
    providerQuotasEmpty: 'No provider quota records available in snapshot.',
    quotaHoursToEmpty: 'Est. time to empty',
    quotaManualLimitsTitle: 'Manual Quota Limits (fallback when provider API unavailable)',
    quotaManualFiveHourLabel: 'Manual 5h limit (tokens)',
    quotaManualWeeklyLabel: 'Manual weekly limit (tokens)',
    quotaKillSwitchReadOnlyHint: 'STOP kill switch is locked in Read-only v1 — arm v2 Control to operate',
    sessionContextPartsTitle: 'Session Context Composition',
    sessionContextHistory: 'History',
    sessionContextFiles: 'Files',
    sessionContextTools: 'Tools',
    sessionContextSystem: 'System',
    sessionContextTopFiles: 'Top Context Files',
    sessionCompactionPred: 'Compaction Forecast',
    cardChangesTitle: 'Code Changes, Commits & PR (Read-Only)',
    cardChangesReadOnlyBadge: 'git read-only verified',
    cardChangesBranch: 'Branch',
    cardChangesFiles: 'Files changed',
    cardChangesCommits: 'Commits',
    cardChangesChecks: 'CI Checks',
    overnightReportTitle: 'Overnight Report & Snapshot Store',
    overnightSnapshotsCount: 'Stored snapshots',
    overnightTopSession: 'Top token session',
    snapshotScrubberTitle: 'Stored Snapshot Timeline Scrubber',
    historyRetentionDaysLabel: 'History retention (days)',
    historyExportJsonBtn: 'Export History JSON',
    historyCompareDeltaBaseline: 'Baseline',
    configLastCheckedLabel: 'Last checked',
    messagingMatrixTitle: 'Live Event Routing Matrix',
    controlUndoBanner: 'Last confirmed v2 action can be undone within the undo window',
    controlUndoBtn: 'Undo Action',
    controlUndoneToast: 'v2 control action reverted and recorded in audit trail',
    costForecastTitle: 'Cost Forecast & Anomaly Alerts',
    costProjected7d: '7d forecast',
    costProjected30d: '30d forecast',
    costDailyAvg: 'Daily average',
    anomaliesTitle: 'Detected Anomalies',
    anomaliesNone: 'No cost or usage anomalies detected',
    claimTitle: 'Card claim & history',
    claimHolderLabel: 'Holder',
    claimStateActive: 'Active claim',
    claimStateExpired: 'Lease expired',
    claimUnclaimed: 'Unclaimed',
    claimLeaseRemaining: 'Lease remaining',
    claimExpiresAt: 'Expires at',
    claimHeartbeatAt: 'Last heartbeat',
    claimListeners: 'Listeners',
    claimNoListeners: 'No listeners',
    claimMonitorTitle: 'Claim monitor',
    claimMonitorActive: 'active',
    claimMonitorExpired: 'expired',
    claimMonitorListeners: 'listeners',
    claimHistoryTitle: 'Card history',
    claimHistoryEmpty: 'No card history recorded',
    claimEventClaimAcquired: 'Card claimed',
    claimEventClaimDenied: 'Claim denied',
    claimEventClaimReleased: 'Claim released',
    claimEventClaimExpired: 'Claim expired',
    claimEventStarted: 'Started',
    claimEventDone: 'Done',
    claimEventFailed: 'Failed',
    claimEventParked: 'Parked',
    claimEventRetrying: 'Retrying',
    claimEventRequeued: 'Requeued',
    claimEventRejected: 'Rejected',
    claimEventWaiting: 'Waiting',
    claimEventStopped: 'Stopped',
    claimEventOther: 'Event',
  },
};
