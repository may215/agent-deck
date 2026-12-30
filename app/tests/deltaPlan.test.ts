import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {
  classifyQuotaThreshold,
  computeQuotaGauge,
  detectQuotaThresholdCrossings,
  redactSecretPaths,
  sanitizeCardChanges,
  validateSessionContext,
} from '../src/lib/quotasAndContext.ts';
import {
  applyHistoryRetention,
  buildOvernightReport,
  computeSessionCompareDeltas,
  getConfigCheckStaleAgeSec,
  getReplayStepState,
  runSafeConfigProbe,
} from '../src/lib/historyCompare.ts';
import {
  FICTIONAL_CLAUDE_CODE_FIXTURE,
  FICTIONAL_CODEX_FIXTURE,
  FICTIONAL_GENERIC_QUEUE_FIXTURE,
  normalizeClaudeCodeFixture,
  normalizeCodexFixture,
  normalizeGenericQueueFixture,
} from '../src/lib/adapterFixtures.ts';
import {
  mergeRemoteHostSnapshots,
  verifyHostPushToken,
} from '../src/lib/multiAdapterHosts.ts';
import {
  evaluateMessagingDispatch,
  isWithinQuietHours,
} from '../src/lib/messagingEngine.ts';
import {
  applyConfirmedControlAction,
  UNDO_WINDOW_MS,
  undoControlAction,
} from '../src/lib/controlPlane.ts';
import {computeCostForecastAndAnomalies} from '../src/lib/metricsAnalytics.ts';
import {createDefaultSettings} from '../src/config/settingsStore.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {deriveQueueCountsFromCards} from '../src/lib/queueCounts.ts';
import {sumCardTokenBreakdowns} from '../src/lib/tokensAnalytics.ts';
import type {HostNodeSummary, ProviderQuotaEntry} from '../src/types/snapshot.ts';

// ---------------------------------------------------------------------------
// Delta 1 — Quotas & Kill Switch
// ---------------------------------------------------------------------------
test('delta1_quotas_gauge_math_once_per_crossing_and_forecast_reconcile', () => {
  const baseQuota: ProviderQuotaEntry = {
    id: 'q-anthropic-5h',
    provider: 'Anthropic',
    model: 'claude-sonnet-4-5',
    window: '5h',
    used: 700_000,
    limit: 1_000_000,
    burnRatePerHour: 150_000,
    resetsAt: '2026-12-30T13:00:00Z',
  };

  const gauge = computeQuotaGauge(baseQuota);
  assert.equal(gauge.usedPct, 70);
  assert.equal(gauge.remaining, 300_000);
  assert.equal(gauge.alertLevel, 'warn70');
  assert.equal(gauge.hoursToEmpty, 2); // 300k / 150k/hr = 2h

  // Manual limit override from Settings changes pct, remaining, and forecast consistently
  const overridden = computeQuotaGauge(baseQuota, 800_000);
  assert.equal(overridden.limit, 800_000);
  assert.equal(overridden.usedPct, 87.5);
  assert.equal(overridden.alertLevel, 'warn85');
  assert.equal(overridden.remaining, 100_000);
  assert.equal(overridden.hoursToEmpty, 0.67);

  // Threshold classification boundaries
  assert.equal(classifyQuotaThreshold(69.9), 'ok');
  assert.equal(classifyQuotaThreshold(70), 'warn70');
  assert.equal(classifyQuotaThreshold(85), 'warn85');
  assert.equal(classifyQuotaThreshold(95), 'crit95');

  // Once-per-crossing detection (65% -> 88% fires 70 & 85 once; staying at 90% fires 0; crossing 96% fires 95 once)
  const prev65: ProviderQuotaEntry[] = [{...baseQuota, used: 650_000}];
  const next88: ProviderQuotaEntry[] = [{...baseQuota, used: 880_000}];
  const firstStep = detectQuotaThresholdCrossings(prev65, next88, new Set());
  assert.deepEqual(
    firstStep.crossings.map((c) => c.threshold),
    [70, 85]
  );

  // Second tick at 90% must NOT re-fire 70 or 85
  const next90: ProviderQuotaEntry[] = [{...baseQuota, used: 900_000}];
  const secondStep = detectQuotaThresholdCrossings(next88, next90, firstStep.nextFiredKeys);
  assert.equal(secondStep.crossings.length, 0);

  // Third tick crossing 96% fires 95 exactly once
  const next96: ProviderQuotaEntry[] = [{...baseQuota, used: 960_000}];
  const thirdStep = detectQuotaThresholdCrossings(next90, next96, secondStep.nextFiredKeys);
  assert.deepEqual(
    thirdStep.crossings.map((c) => c.threshold),
    [95]
  );

  // Re-evaluating same 96% with updated firedKeys fires 0
  const repeat96 = detectQuotaThresholdCrossings(prev65, next96, thirdStep.nextFiredKeys);
  assert.equal(repeat96.crossings.length, 0);

  // MOCK_SNAPSHOT exposes populated providerQuotas
  assert.ok((MOCK_SNAPSHOT.providerQuotas?.length ?? 0) >= 2);
});

// ---------------------------------------------------------------------------
// Delta 2 — Per-Session Context Composition
// ---------------------------------------------------------------------------
test('delta2_session_context_parts_sum_amber_80_and_compaction_warning', () => {
  assert.ok(MOCK_SNAPSHOT.sessions.length >= 3);

  let foundOver80 = false;
  for (const session of MOCK_SNAPSHOT.sessions) {
    assert.ok(session.context, `Session ${session.id} must expose structured context composition`);
    const validation = validateSessionContext(session.context);
    assert.equal(
      validation.matchesUsed,
      true,
      `Session ${session.id} context parts (${validation.partsSum}) must strictly sum to used (${session.context.used})`
    );
    if (validation.usedPct >= 80) {
      foundOver80 = true;
      assert.equal(validation.isOver80Amber, true);
      assert.equal(validation.compactionWarning, true);
    }
  }

  assert.equal(foundOver80, true, 'At least one demo session should demonstrate >=80% amber context warning');
});

// ---------------------------------------------------------------------------
// Delta 3 — Per-Card Read-Only Changes & PR with Secret Path Redaction
// ---------------------------------------------------------------------------
test('delta3_card_changes_counts_reconcile_readonly_and_secret_paths_redacted', () => {
  const dirty = sanitizeCardChanges({
    branch: 'feat/widget-dock',
    prNumber: '#412',
    prUrl: 'https://github.com/example/agent-deck/pull/412',
    files: [
      'src/components/Dock.tsx',
      '.env.local',
      'secrets/prod.key',
      'deploy/id_rsa',
      'config/service-account.json',
      'tests/dock.test.ts',
    ],
    additions: 142,
    deletions: 38,
    commits: [
      {
        hash: 'a1b2c3d',
        message: 'Add dock layout (leaked sk-live-1234567890abcdef)',
        time: '08:05',
      },
    ],
    checks: [{name: 'ci/tests', status: 'pass', durationSec: 12}],
    readOnlyVerified: false as unknown as true, // Sanitizer must enforce readOnlyVerified: true
  });

  assert.equal(dirty.readOnlyVerified, true);
  assert.equal(dirty.files.length, 6);
  assert.equal(dirty.additions, 142);
  assert.equal(dirty.deletions, 38);
  assert.equal(dirty.files[0], 'src/components/Dock.tsx');
  assert.equal(dirty.files[1], '[REDACTED_SECRET_PATH]');
  assert.equal(dirty.files[2], '[REDACTED_SECRET_PATH]');
  assert.equal(dirty.files[3], '[REDACTED_SECRET_PATH]');
  assert.equal(dirty.files[4], '[REDACTED_SECRET_PATH]');
  assert.equal(dirty.files[5], 'tests/dock.test.ts');
  assert.ok(!dirty.commits[0].message.includes('sk-live-1234567890abcdef'));
  assert.ok(dirty.commits[0].message.includes('[REDACTED_TOKEN]'));

  const directRedacted = redactSecretPaths(['README.md', '.npmrc', 'certs/tls.pem']);
  assert.deepEqual(directRedacted, ['README.md', '[REDACTED_SECRET_PATH]', '[REDACTED_SECRET_PATH]']);

  // Verify mock cards with changes are read-only verified
  const cardsWithChanges = MOCK_SNAPSHOT.cards.filter((c) => Boolean(c.changes));
  assert.ok(cardsWithChanges.length >= 2);
  for (const c of cardsWithChanges) {
    assert.equal(c.changes?.readOnlyVerified, true);
  }
});

// ---------------------------------------------------------------------------
// Delta 4 — History Replay, Compare Deltas, Overnight Report & Retention Purge
// ---------------------------------------------------------------------------
test('delta4_history_replay_compare_deltas_overnight_report_and_retention_purge', () => {
  const history = MOCK_SNAPSHOT.historicalSessions ?? [];
  const storedSnapshots = MOCK_SNAPSHOT.snapshotHistory ?? [];
  assert.ok(history.length >= 2);
  assert.ok(storedSnapshots.length >= 3);

  // Replay step strictly matches stored event
  const session0 = history[0];
  const step1 = getReplayStepState(session0, 1);
  assert.equal(step1.currentEvent?.time, session0.replayEvents[1]?.time);
  assert.equal(step1.currentEvent?.labelEn, session0.replayEvents[1]?.labelEn);
  assert.equal(step1.visibleEvents.length, 2);

  // Compare deltas exact math
  const deltas = computeSessionCompareDeltas(history[0], history[1]);
  assert.equal(deltas.tokensDelta, history[1].tokensTotal - history[0].tokensTotal);
  assert.equal(deltas.costUsdDelta, Number((history[1].costUsd! - history[0].costUsd!).toFixed(2)));
  assert.equal(deltas.durationMinutesDelta, history[1].durationMinutes - history[0].durationMinutes);
  assert.equal(deltas.contextPeakPctDelta, history[1].contextPeakPct! - history[0].contextPeakPct!);
  assert.equal(deltas.compactionsDelta, history[1].compactions! - history[0].compactions!);

  // Overnight report reconciles with latest stored snapshot
  const report = buildOvernightReport(storedSnapshots, history);
  assert.equal(report.snapshotsAnalyzed, storedSnapshots.length);
  assert.ok(report.totalTokens > 0);
  assert.ok(report.windowStartIso && report.windowEndIso);

  // Retention purge drops entries older than N days while preserving recent ones
  const retentionEntries = [
    {id: 'old-45d', capturedAt: '2026-11-10T00:00:00Z'},
    {id: 'recent-5d', capturedAt: '2026-12-25T00:00:00Z'},
    {id: 'today', capturedAt: '2026-12-30T08:00:00Z'},
  ];
  const {kept, purgedCount} = applyHistoryRetention(retentionEntries, 30, '2026-12-30T12:00:00Z');
  assert.equal(purgedCount, 1);
  assert.deepEqual(
    kept.map((e) => e.id),
    ['recent-5d', 'today']
  );
});

// ---------------------------------------------------------------------------
// Delta 5 — Config Health Safe Probes & Stale Age
// ---------------------------------------------------------------------------
test('delta5_config_health_probe_failure_safe_and_stale_check_age', () => {
  const crashedCheck = runSafeConfigProbe(
    'mcp',
    () => {
      throw new Error('ECONNREFUSED 127.0.0.1:4096');
    },
    '2026-12-30T08:00:00Z'
  );
  assert.equal(crashedCheck.status, 'fail');
  assert.equal(crashedCheck.latencyMs, null);
  assert.ok(crashedCheck.detailEn.includes('ECONNREFUSED'));
  assert.ok(crashedCheck.remediationEn.length > 5);

  const staleAgeSec = getConfigCheckStaleAgeSec(crashedCheck, '2026-12-30T08:05:30Z');
  assert.equal(staleAgeSec, 330);

  // MOCK_SNAPSHOT mirrors health.checks[] with lastCheckedAt populated
  assert.ok((MOCK_SNAPSHOT.health.checks?.length ?? 0) >= 4);
  for (const check of MOCK_SNAPSHOT.health.checks ?? []) {
    assert.ok(check.lastCheckedAt, `ConfigHealthCheck ${check.id} must have lastCheckedAt`);
  }
});

// ---------------------------------------------------------------------------
// Delta 6 — Universal Adapter Fixtures (Claude Code, Codex, Generic queue.json)
// ---------------------------------------------------------------------------
test('delta6_universal_adapter_fixtures_produce_valid_reconciled_snapshots', () => {
  const snapshots = [
    {name: 'claude-code', snap: normalizeClaudeCodeFixture(FICTIONAL_CLAUDE_CODE_FIXTURE)},
    {name: 'codex', snap: normalizeCodexFixture(FICTIONAL_CODEX_FIXTURE)},
    {name: 'generic-queue', snap: normalizeGenericQueueFixture(FICTIONAL_GENERIC_QUEUE_FIXTURE)},
  ];

  for (const {name, snap} of snapshots) {
    assert.ok(snap.cards.length >= 2, `${name} fixture must emit cards`);
    const expectedCounts = deriveQueueCountsFromCards(snap.cards);
    assert.deepEqual(snap.queueCounts, expectedCounts, `${name} queueCounts must reconcile`);

    const recomputedToday = sumCardTokenBreakdowns(snap.cards);
    assert.equal(
      snap.totals.today.tokens,
      recomputedToday.allTokens,
      `${name} today tokens must reconcile with cards`
    );
    assert.equal(
      snap.totals.today.costUsd,
      recomputedToday.costUsd,
      `${name} today costUsd must reconcile with cards`
    );
    assert.equal(snap.totals.today.done, expectedCounts.doneToday);
    assert.equal(snap.totals.today.total, expectedCounts.totalToday);
  }
});

// ---------------------------------------------------------------------------
// Delta 7 — Remote Hosts Two-Host Merge, Stale Host & Bad Token Rejection
// ---------------------------------------------------------------------------
test('delta7_remote_host_two_host_merge_stale_host_and_bad_token_rejected', () => {
  assert.equal(verifyHostPushToken('host-secret-42', 'host-secret-42'), true);
  assert.equal(verifyHostPushToken('host-secret-99', 'host-secret-42'), false);
  assert.equal(verifyHostPushToken('', 'host-secret-42'), false);

  const remoteSnapshot = normalizeCodexFixture(FICTIONAL_CODEX_FIXTURE);
  const remoteHost: HostNodeSummary = {
    id: 'eu-vps-codex',
    name: 'EU VPS (Tailscale)',
    kind: 'vps',
    transport: 'tailscale',
    endpointLabel: '100.88.14.22:4190',
    reachable: true,
    stale: true,
    opencodeVersion: '2.6.7',
    lastHeartbeatAgeSec: 210,
    tokenConfigured: true,
    queueWaiting: 1,
    queueRunning: 0,
    queueParked: 0,
    queueDone: 1,
  };

  // Bad token rejected
  const badToken = mergeRemoteHostSnapshots(MOCK_SNAPSHOT, remoteSnapshot, {
    remoteHost,
    remoteEndpointUrl: 'http://100.88.14.22:4190',
    providedToken: 'wrong-token',
    expectedToken: 'valid-token-xyz',
  });
  assert.equal(badToken.ok, false);
  if (!badToken.ok) assert.equal(badToken.reason, 'invalid-token');

  // Public non-Tailscale URL rejected
  const unsafeUrl = mergeRemoteHostSnapshots(MOCK_SNAPSHOT, remoteSnapshot, {
    remoteHost,
    remoteEndpointUrl: 'https://public-vps.example.com:4190',
    providedToken: 'valid-token-xyz',
    expectedToken: 'valid-token-xyz',
  });
  assert.equal(unsafeUrl.ok, false);
  if (!unsafeUrl.ok) assert.equal(unsafeUrl.reason, 'unsafe-endpoint');

  // Valid Tailscale + valid token merges cards, reconciles counts, and reports stale host
  const merged = mergeRemoteHostSnapshots(MOCK_SNAPSHOT, remoteSnapshot, {
    remoteHost,
    remoteEndpointUrl: 'http://100.88.14.22:4190',
    providedToken: 'valid-token-xyz',
    expectedToken: 'valid-token-xyz',
  });
  assert.equal(merged.ok, true);
  if (merged.ok) {
    assert.equal(merged.snapshot.cards.length, MOCK_SNAPSHOT.cards.length + remoteSnapshot.cards.length);
    assert.deepEqual(merged.snapshot.queueCounts, deriveQueueCountsFromCards(merged.snapshot.cards));
    assert.ok(merged.staleHosts.some((h) => h.id === 'eu-vps-codex'));
  }
});

// ---------------------------------------------------------------------------
// Delta 8 — Messaging Routing Matrix, Dedupe, Quiet Hours & Zero Secret Leakage
// ---------------------------------------------------------------------------
test('delta8_messaging_routing_matrix_dedupe_quiet_hours_and_secret_exclusion', () => {
  // Overnight quiet hours (22:00 -> 07:00)
  assert.equal(isWithinQuietHours('23:30', '22:00', '07:00'), true);
  assert.equal(isWithinQuietHours('02:15', '22:00', '07:00'), true);
  assert.equal(isWithinQuietHours('14:00', '22:00', '07:00'), false);

  const settings = createDefaultSettings();
  settings.alerts.quietHoursEnabled = true;
  settings.alerts.quietHoursStart = '22:00';
  settings.alerts.quietHoursEnd = '07:00';
  settings.alerts.shabbatHolidayPause = true;

  settings.messaging.channels.slack.enabled = true;
  settings.messaging.channels.slack.deliveryMode = 'instant';
  settings.messaging.channels.slack.dedupeMinutes = 15;
  settings.messaging.channels.slack.cooldownMinutes = 5;
  settings.messaging.channels.slack.targetLabel = 'https://hooks.slack.com/services/T000/B000/SUPERSECRET';
  settings.messaging.channels.slack.events.quota = true;

  settings.messaging.channels.email.enabled = true;
  settings.messaging.channels.email.deliveryMode = 'digest';
  settings.messaging.channels.email.events.quota = true;

  settings.messaging.channels.discord.enabled = true;
  settings.messaging.channels.discord.events.quota = false;

  const baseEvent = {
    id: 'evt-quota-85',
    eventKey: 'quota' as const,
    dedupeKey: 'quota:anthropic:85',
    title: 'Quota 85% crossed Bearer top-secret-bearer-token',
    body: 'Check token sk-live-9876543210abcdef immediately',
    timestampMs: 1_767_080_000_000,
  };

  // Normal daytime routing: Slack instant, Email digest, Discord unsubscribed, zero raw secrets
  const daytime = evaluateMessagingDispatch(baseEvent, settings, [], {
    localTimeHHMM: '14:00',
    isShabbatOrHoliday: false,
  });
  const slackDecision = daytime.find((d) => d.channelId === 'slack');
  const emailDecision = daytime.find((d) => d.channelId === 'email');
  const discordDecision = daytime.find((d) => d.channelId === 'discord');
  assert.equal(slackDecision?.status, 'send-instant');
  assert.equal(emailDecision?.status, 'queue-digest');
  assert.equal(discordDecision?.reason, 'event-unsubscribed');

  const serializedSlack = JSON.stringify(slackDecision?.sanitizedPayload);
  assert.ok(!serializedSlack.includes('SUPERSECRET'));
  assert.ok(!serializedSlack.includes('top-secret-bearer-token'));
  assert.ok(!serializedSlack.includes('sk-live-9876543210abcdef'));

  // Dedupe suppresses repeat dispatch within dedupeMinutes
  const deduped = evaluateMessagingDispatch(
    baseEvent,
    settings,
    [{channelId: 'slack', dedupeKey: 'quota:anthropic:85', sentAtMs: baseEvent.timestampMs - 60_000}],
    {localTimeHHMM: '14:00', isShabbatOrHoliday: false}
  );
  assert.equal(deduped.find((d) => d.channelId === 'slack')?.reason, 'deduped');

  // Quiet hours suppress dispatch
  const quiet = evaluateMessagingDispatch(baseEvent, settings, [], {
    localTimeHHMM: '23:45',
    isShabbatOrHoliday: false,
  });
  assert.equal(quiet.find((d) => d.channelId === 'slack')?.reason, 'quiet-hours');

  // Shabbat pause suppresses dispatch
  const shabbat = evaluateMessagingDispatch(baseEvent, settings, [], {
    localTimeHHMM: '14:00',
    isShabbatOrHoliday: true,
  });
  assert.equal(shabbat.find((d) => d.channelId === 'slack')?.reason, 'shabbat-pause');
});

// ---------------------------------------------------------------------------
// Delta 9 — Control Plane Unauthorized Guard, Audit & 15s Undo Window
// ---------------------------------------------------------------------------
test('delta9_control_plane_blocks_unauthorized_audits_and_supports_undo_window', () => {
  const t0 = '2026-12-30T09:00:00.000Z';

  // Unarmed blocked
  const blocked = applyConfirmedControlAction(
    MOCK_SNAPSHOT,
    {
      armed: false,
      confirmed: true,
      action: 'pause-queue',
      targetType: 'queue',
      targetId: 'queue-global',
      targetLabel: 'Queue',
      actor: 'operator',
      reason: 'Maintenance',
    },
    t0
  );
  assert.equal(blocked.ok, false);

  // Confirmed armed pause-queue succeeds & is reversible
  const paused = applyConfirmedControlAction(
    MOCK_SNAPSHOT,
    {
      armed: true,
      confirmed: true,
      action: 'pause-queue',
      targetType: 'queue',
      targetId: 'queue-global',
      targetLabel: 'Queue',
      actor: 'operator',
      reason: 'Pause before deploy',
    },
    t0
  );
  assert.equal(paused.ok, true);
  if (!paused.ok) return;
  assert.equal(paused.snapshot.health.queuePaused, true);
  assert.equal(paused.auditEntry.reversible, true);

  // Undo within UNDO_WINDOW_MS (e.g. +5s) restores previous state & emits undo-control audit
  const undone = undoControlAction(MOCK_SNAPSHOT, paused.auditEntry, {
    actor: 'operator',
    nowIso: '2026-12-30T09:00:05.000Z',
  });
  assert.equal(undone.ok, true);
  if (undone.ok) {
    assert.equal(undone.snapshot.health.queuePaused, Boolean(MOCK_SNAPSHOT.health.queuePaused));
    assert.equal(undone.auditEntry.action, 'undo-control');
  }

  // Undo after UNDO_WINDOW_MS (+20s > 15s) is rejected cleanly
  assert.equal(UNDO_WINDOW_MS, 15_000);
  const expired = undoControlAction(MOCK_SNAPSHOT, paused.auditEntry, {
    actor: 'operator',
    nowIso: '2026-12-30T09:00:20.000Z',
  });
  assert.equal(expired.ok, false);
});

// ---------------------------------------------------------------------------
// Delta 10 — Cost Forecast, Anomaly Alerts, Command Palette, Docs & HE/EN Parity
// ---------------------------------------------------------------------------
test('delta10_cost_forecast_anomalies_docs_and_bilingual_parity', () => {
  const forecast = computeCostForecastAndAnomalies(MOCK_SNAPSHOT);
  assert.ok(forecast.dailyAvgCostUsd > 0);
  assert.equal(forecast.projected7dCostUsd, Number((forecast.dailyAvgCostUsd * 7).toFixed(2)));
  assert.equal(forecast.projected30dCostUsd, Number((forecast.dailyAvgCostUsd * 30).toFixed(2)));
  assert.ok(forecast.anomalies.length >= 1, 'Expected at least one anomaly alert on demo snapshot');

  // Required Delta 10 artifacts exist on disk
  for (const rel of [
    'src/components/CommandPalette.tsx',
    'docs/ADAPTER_SDK.md',
    'docs/LAUNCH_PACK.md',
  ]) {
    assert.ok(fs.existsSync(path.resolve(process.cwd(), rel)), `Missing required artifact: ${rel}`);
  }

  // Strict 1:1 HE / EN translation key parity & non-empty strings
  const heKeys = Object.keys(TRANSLATIONS.he).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  assert.deepEqual(heKeys, enKeys);
  for (const key of enKeys as Array<keyof typeof TRANSLATIONS.en>) {
    assert.ok(TRANSLATIONS.en[key].trim().length > 0, `Empty EN translation for ${key}`);
    assert.ok(TRANSLATIONS.he[key].trim().length > 0, `Empty HE translation for ${key}`);
  }
});
