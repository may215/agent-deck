import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  MESSAGING_CHANNEL_IDS,
  createDefaultSettings,
  exportFullSettingsJson,
  parseImportedSettingsJson,
} from '../src/config/settingsStore.ts';
import {APP_STAGE, APP_VERSION, TOTAL_STAGES} from '../src/config/version.ts';
import {buildSimulatedSnapshot} from '../src/data/liveSimulation.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {
  getReplayStepState,
  summarizeConfigHealth,
  toggleCompareSessionSelection,
} from '../src/lib/historyCompare.ts';
import {
  buildMetricsAnalytics,
  buildMetricsCsv,
  buildMetricsJson,
} from '../src/lib/metricsAnalytics.ts';
import {
  collectInboxItems,
  countOpenInboxItems,
  createEmptyInboxLocalState,
  getQuotaThresholdLevel,
  markInboxItemSeen,
  snoozeInboxItem,
} from '../src/lib/needsMeInbox.ts';
import {buildReportsAudit} from '../src/lib/reportsAudit.ts';
import {computeCostPerCompletedCard} from '../src/lib/tokensAnalytics.ts';
import {
  getPostResetToastMessage,
  resolveTopBarControlLabels,
} from '../src/lib/topBarControls.ts';

test('resolve_top_bar_controls_produces_distinct_non_duplicate_simulate_live_label', () => {
  for (const locale of ['he', 'en'] as const) {
    const t = TRANSLATIONS[locale];
    for (const isStale of [false, true]) {
      for (const simulateLive of [false, true]) {
        const labels = resolveTopBarControlLabels({isStale, simulateLive, t});
        assert.notEqual(
          labels.statusCapsuleLabel,
          labels.simulateLiveButtonLabel,
          `${locale}: top bar status capsule must never duplicate Simulate-live button text`
        );
      }
    }
  }

  // Verify English labels specifically match distinct roles
  const enOff = resolveTopBarControlLabels({
    isStale: false,
    simulateLive: false,
    t: TRANSLATIONS.en,
  });
  assert.equal(enOff.statusCapsuleLabel, TRANSLATIONS.en.liveActive);
  assert.equal(enOff.simulateLiveButtonLabel, TRANSLATIONS.en.simulateLive);

  // Verify AppShell.tsx contains strictly one onToggleSimulateLive trigger
  const appShellSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/AppShell.tsx'),
    'utf8'
  );
  const toggleOccurrences = appShellSource.match(/onClick=\{onToggleSimulateLive\}/g) ?? [];
  assert.equal(toggleOccurrences.length, 1, 'AppShell must render exactly one Simulate-live button');
});

test('reset_all_settings_toast_uses_restored_default_english_locale', () => {
  const defaults = createDefaultSettings();
  assert.equal(defaults.locale, 'en');
  const toastMessage = getPostResetToastMessage();
  assert.equal(toastMessage, TRANSLATIONS.en.settingsResetToast);
  assert.notEqual(toastMessage, TRANSLATIONS.he.settingsResetToast);
});

test('translations_cover_localized_mode_units_and_stage_seven_without_stale_placeholders', () => {
  assert.equal(APP_VERSION, '2.1.0');
  assert.equal(APP_STAGE, 7);
  assert.equal(TOTAL_STAGES, 7);

  assert.equal(TRANSLATIONS.he.paletteModeDarkTag, 'כהה');
  assert.equal(TRANSLATIONS.he.paletteModeLightTag, 'בהיר');
  assert.equal(TRANSLATIONS.he.secondsUnit, 'ש׳');
  assert.equal(TRANSLATIONS.en.secondsUnit, 's');
  assert.equal(TRANSLATIONS.he.daysShortUnit, 'י׳');
  assert.equal(TRANSLATIONS.en.daysShortUnit, 'd');

  const settingsSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/screens/SettingsScreen.tsx'),
    'utf8'
  );
  assert.equal(settingsSrc.includes('/6`'), false, 'SettingsScreen must not hardcode /6 stages');

  const mockSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/data/mockSnapshot.ts'),
    'utf8'
  );
  assert.equal(mockSrc.includes('v0.6.0'), false, 'mockSnapshot must not carry stale v0.6.0 markers');
});

test('inbox_collects_stop_quota_mismatch_loop_and_persists_snooze_seen_locally', () => {
  const emptyLocal = createEmptyInboxLocalState();
  const baseItems = collectInboxItems(
    MOCK_SNAPSHOT,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    emptyLocal,
    1_700_000_000_000
  );

  // Must include seeded permission/question/error, derived loop (stuck), mismatch, and quota items
  const categories = new Set(baseItems.map((i) => i.category));
  assert.ok(categories.has('permission'));
  assert.ok(categories.has('question'));
  assert.ok(categories.has('error'));
  assert.ok(categories.has('stuck'));
  assert.ok(categories.has('mismatch'));
  assert.ok(categories.has('quota'));
  assert.equal(categories.has('stop-file'), false);
  assert.equal(categories.has('queue-empty'), false);

  assert.equal(getQuotaThresholdLevel(69), null);
  assert.equal(getQuotaThresholdLevel(70), 70);
  assert.equal(getQuotaThresholdLevel(88), 85);
  assert.equal(getQuotaThresholdLevel(96), 95);

  const initialOpen = countOpenInboxItems(baseItems);
  assert.equal(initialOpen, baseItems.length);

  // Preview STOP & queue-empty conditions cleanly
  const previewItems = collectInboxItems(
    MOCK_SNAPSHOT,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    emptyLocal,
    1_700_000_000_000,
    {previewStopFile: true, previewQueueEmpty: true}
  );
  assert.ok(previewItems.some((i) => i.category === 'stop-file' && i.severity === 'critical'));
  assert.ok(previewItems.some((i) => i.category === 'queue-empty'));

  // Local Snooze and Mark Seen decrease open count without mutating snapshot
  const firstId = baseItems[0].id;
  const secondId = baseItems[1].id;
  let local = markInboxItemSeen(emptyLocal, firstId, true);
  local = snoozeInboxItem(local, secondId, 30, 1_700_000_000_000);

  const updated = collectInboxItems(
    MOCK_SNAPSHOT,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    local,
    1_700_000_060_000
  );
  assert.equal(countOpenInboxItems(updated), initialOpen - 2);

  // Expired snooze re-opens the item automatically
  const afterExpiry = collectInboxItems(
    MOCK_SNAPSHOT,
    {silentCardMinutes: 20, queueEmptyAlert: false},
    local,
    1_700_000_000_000 + 31 * 60_000
  );
  assert.equal(countOpenInboxItems(afterExpiry), initialOpen - 1);
});

test('metrics_analytics_reconciles_strictly_with_tokens_and_reports_screens', () => {
  const metrics = buildMetricsAnalytics(MOCK_SNAPSHOT, 20);
  const reportsAudit = buildReportsAudit(MOCK_SNAPSHOT);
  const costPerDone = computeCostPerCompletedCard(
    MOCK_SNAPSHOT.totals.today.costUsd,
    MOCK_SNAPSHOT.queueCounts.doneToday
  );

  // Reconciles 1:1 with TokensCostScreen & ReportsScreen
  assert.equal(metrics.todayTokens, MOCK_SNAPSHOT.totals.today.tokens);
  assert.equal(metrics.todayTokens, 2209116);
  assert.equal(metrics.todayCostUsd, MOCK_SNAPSHOT.totals.today.costUsd);
  assert.equal(metrics.todayCostUsd, 2.18);
  assert.equal(metrics.doneToday, MOCK_SNAPSHOT.queueCounts.doneToday);
  assert.equal(metrics.costPerCompletedCard, costPerDone);
  assert.equal(metrics.verifiedCount, reportsAudit.summary.verified);
  assert.equal(metrics.unverifiedCount, reportsAudit.summary.unverified);
  assert.equal(metrics.mismatchCount, reportsAudit.summary.mismatch);
  assert.equal(metrics.needsDecisionCount, reportsAudit.summary.needsDecision);
  assert.equal(metrics.verificationRatePct, reportsAudit.summary.verificationRatePct);
  assert.equal(metrics.costPerVerifiedCard, Number((2.18 / reportsAudit.summary.verified).toFixed(2)));

  // Daily tail reconciles with today's verified/mismatch/unverified & tokens
  const tail = metrics.dailySeries[metrics.dailySeries.length - 1];
  assert.equal(tail.tokens, metrics.todayTokens);
  assert.equal(tail.costUsd, metrics.todayCostUsd);
  assert.equal(tail.done, metrics.doneToday);
  assert.equal(tail.verifiedEst, metrics.verifiedCount);
  assert.equal(tail.mismatchEst, metrics.mismatchCount);

  // Heatmap and Sankey present + CSV/JSON exports carry reconciled figures
  assert.equal(metrics.heatmap.length, 42);
  assert.ok(metrics.sankeyFlows.length >= 6);
  const csv = buildMetricsCsv(MOCK_SNAPSHOT, metrics);
  assert.ok(csv.includes('today_tokens,2209116'));
  assert.ok(csv.includes('today_cost_usd,2.18'));
  const json = JSON.parse(buildMetricsJson(MOCK_SNAPSHOT, metrics));
  assert.equal(json.reconciledTotals.todayTokens, 2209116);
  assert.equal(json.reconciledTotals.verifiedCount, reportsAudit.summary.verified);

  // Every Simulate-live step also reconciles metrics with tokens & reports
  for (let step = 0; step <= 12; step += 1) {
    const sim = buildSimulatedSnapshot(step);
    const simMetrics = buildMetricsAnalytics(sim, 20);
    const simReports = buildReportsAudit(sim);
    assert.equal(simMetrics.todayTokens, sim.totals.today.tokens, `step ${step}: tokens`);
    assert.equal(simMetrics.verifiedCount, simReports.summary.verified, `step ${step}: verified`);
    assert.equal(simMetrics.mismatchCount, simReports.summary.mismatch, `step ${step}: mismatch`);
  }
});

test('history_replay_scrubber_and_three_session_compare_and_config_health', () => {
  const history = MOCK_SNAPSHOT.historicalSessions ?? [];
  assert.ok(history.length >= 3, 'Mock snapshot must provide >=3 historical sessions to compare');

  const first = history[0];
  const step0 = getReplayStepState(first, 0);
  const stepEnd = getReplayStepState(first, 999);
  assert.equal(step0.clampedIndex, 0);
  assert.equal(step0.visibleEvents.length, 1);
  assert.equal(stepEnd.clampedIndex, first.replayEvents.length - 1);
  assert.equal(stepEnd.progressPct, 100);

  // Selecting up to 3 sessions rotates oldest selection when picking a 4th
  let selected: string[] = [];
  selected = toggleCompareSessionSelection(selected, history[0].id, 3);
  selected = toggleCompareSessionSelection(selected, history[1].id, 3);
  selected = toggleCompareSessionSelection(selected, history[2].id, 3);
  assert.equal(selected.length, 3);
  if (history[3]) {
    selected = toggleCompareSessionSelection(selected, history[3].id, 3);
    assert.equal(selected.length, 3);
    assert.equal(selected.includes(history[0].id), false);
    assert.equal(selected.includes(history[3].id), true);
  }
  // Clicking an already selected ID removes it
  selected = toggleCompareSessionSelection(selected, history[1].id, 3);
  assert.equal(selected.includes(history[1].id), false);

  const checks = MOCK_SNAPSHOT.configHealth ?? [];
  const healthSummary = summarizeConfigHealth(checks);
  assert.equal(healthSummary.total, checks.length);
  assert.equal(
    healthSummary.passCount + healthSummary.warnCount + healthSummary.failCount,
    healthSummary.total
  );
  assert.equal(healthSummary.overallStatus, 'warn');
});

test('messaging_settings_roundtrip_and_secret_exclusion_from_json_export', () => {
  const defaults = createDefaultSettings();
  assert.deepEqual(MESSAGING_CHANNEL_IDS, ['slack', 'discord', 'telegram', 'email', 'webhook']);

  const modified = createDefaultSettings();
  modified.messaging.channels.slack.enabled = true;
  modified.messaging.channels.slack.targetLabel = '#prod-agent-watch';
  modified.messaging.channels.slack.deliveryMode = 'digest';
  modified.messaging.channels.slack.dedupeMinutes = 25;
  modified.messaging.channels.slack.events.done = true;

  const exportedJson = exportFullSettingsJson(modified);
  assert.equal(exportedJson.includes('token'), false, 'Exported JSON must never include token keys');
  assert.equal(exportedJson.includes('hooks.slack.com'), false, 'Exported JSON must never include webhook URLs');

  const parsed = parseImportedSettingsJson(exportedJson, defaults);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.settings.messaging.channels.slack.enabled, true);
    assert.equal(parsed.settings.messaging.channels.slack.targetLabel, '#prod-agent-watch');
    assert.equal(parsed.settings.messaging.channels.slack.deliveryMode, 'digest');
    assert.equal(parsed.settings.messaging.channels.slack.dedupeMinutes, 25);
    assert.equal(parsed.settings.messaging.channels.slack.events.done, true);
  }

  // Attempting to smuggle an http webhook URL via targetLabel in imported JSON gets stripped
  const tampered = JSON.parse(exportedJson);
  tampered.settings.messaging.channels.webhook.targetLabel = 'https://evil.example/hook?secret=123';
  const parsedTampered = parseImportedSettingsJson(JSON.stringify(tampered), defaults);
  assert.equal(parsedTampered.ok, true);
  if (parsedTampered.ok) {
    assert.equal(
      parsedTampered.settings.messaging.channels.webhook.targetLabel,
      defaults.messaging.channels.webhook.targetLabel
    );
  }
});
