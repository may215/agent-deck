import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {getSnapshot} from '../src/data/getSnapshot.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {
  applyConfirmedControlAction,
  evaluateMcpDeckQuery,
} from '../src/lib/controlPlane.ts';
import {
  SOURCE_TOOL_IDS,
  getStaleHosts,
  isLocalOrTailscaleEndpoint,
  redactSensitiveText,
  summarizeByTool,
  validateGenericQueuePayload,
} from '../src/lib/multiAdapterHosts.ts';
import {computeQueueColumnsView} from '../src/lib/queueCounts.ts';
import type {ControlActionType} from '../src/types/snapshot.ts';

test('stage_b_collector_diagnostics_and_get_snapshot_contract', async () => {
  const diag = MOCK_SNAPSHOT.collectorDiagnostics;
  assert.ok(diag, 'MOCK_SNAPSHOT must expose collectorDiagnostics');
  assert.equal(diag.opencodeDbMode, 'query-only');
  assert.equal(diag.serveStatus, 'up');
  assert.equal(diag.historyStoreType, 'sqlite');
  assert.equal(diag.securityPosture, 'localhost-tailscale-only');
  assert.equal(diag.aiAnalyzeEnabled, false, 'MCP AI analyze must default to false');

  const demoSnap = await getSnapshot({sourceMode: 'demo'});
  assert.equal(demoSnap.totals.today.tokens, 2_209_116);
  assert.equal(demoSnap.totals.today.costUsd, 2.18);

  // Invalid collector URLs reject honestly rather than throwing silently
  await assert.rejects(
    () => getSnapshot({sourceMode: 'collector', collectorUrl: 'ftp://invalid.local'}),
    /http or https/i
  );
});

test('stage_c_multi_tool_adapters_queue_filter_and_generic_queue_validator', () => {
  assert.deepEqual(SOURCE_TOOL_IDS, ['opencode', 'claude-code', 'codex', 'generic-queue']);

  const summary = summarizeByTool(MOCK_SNAPSHOT);
  const totalFromTools = summary.reduce((acc, row) => acc + row.totalCards, 0);
  assert.equal(totalFromTools, MOCK_SNAPSHOT.cards.length);
  assert.ok(summary.every((row) => row.totalCards >= 1), 'All 4 tool adapters represented');

  // Tool and host filtering reconciles queue columns accurately
  const claudeView = computeQueueColumnsView(MOCK_SNAPSHOT.cards, {toolFilter: 'claude-code'});
  const claudeCount = claudeView.columns.reduce((acc, col) => acc + col.visibleCount, 0);
  assert.equal(
    claudeCount,
    MOCK_SNAPSHOT.cards.filter((c) => c.sourceTool === 'claude-code').length
  );
  assert.equal(claudeView.hasActiveFilters, true);

  // Generic queue.json payload validation (valid & invalid cases)
  const validPayload = validateGenericQueuePayload({
    version: '2.0.0',
    cards: [{id: 'q-1', title: 'Audit logs', status: 'waiting'}],
  });
  assert.equal(validPayload.valid, true);
  assert.equal(validPayload.cardCount, 1);

  const invalidPayload = validateGenericQueuePayload({
    version: '',
    cards: [{id: '', title: 'Bad card', status: 'bogus'}],
  });
  assert.equal(invalidPayload.valid, false);
  assert.ok(invalidPayload.errors.length >= 3);
});

test('stage_d_remote_hosts_stale_alert_endpoint_guard_and_secret_redaction', () => {
  const hosts = MOCK_SNAPSHOT.hosts ?? [];
  assert.ok(hosts.length >= 2);
  assert.equal(
    hosts.some((h) => h.name.includes('CI Runner') || h.id === 'ci-runner-push'),
    false,
    'Mock hosts must not include the removed CI Runner 02 fixture'
  );

  const staleHosts = getStaleHosts(MOCK_SNAPSHOT);
  assert.equal(staleHosts.length, 0);

  // Host filter in Queue Board matches card host assignments
  const vpsView = computeQueueColumnsView(MOCK_SNAPSHOT.cards, {hostFilter: 'eu-vps-tailscale'});
  const vpsCards = vpsView.columns.flatMap((c) => c.cards);
  assert.ok(vpsCards.length >= 1);
  assert.ok(vpsCards.every((c) => c.hostId === 'eu-vps-tailscale'));

  // Localhost & Tailscale accepted; public domains/IPs rejected
  assert.equal(isLocalOrTailscaleEndpoint('http://127.0.0.1:4190'), true);
  assert.equal(isLocalOrTailscaleEndpoint('http://localhost:4190'), true);
  assert.equal(isLocalOrTailscaleEndpoint('http://100.64.12.5:4190'), true);
  assert.equal(isLocalOrTailscaleEndpoint('https://eu-worker.tail9a21.ts.net'), true);
  assert.equal(isLocalOrTailscaleEndpoint('https://collector.example.com'), false);
  assert.equal(isLocalOrTailscaleEndpoint('http://8.8.8.8:4190'), false);

  // Secret redaction masks tokens, credentials, and webhook paths
  const rawLog =
    'Bearer abc.def.123 sk-testsecret12345 ghp_abcdef123456789 xoxb-99999-88888 https://hooks.slack.com/services/T00/B00/XYZ https://discord.com/api/webhooks/111/secret_token https://user:pass@host.internal/api';
  const redacted = redactSensitiveText(rawLog);
  assert.equal(redacted.includes('abc.def.123'), false);
  assert.equal(redacted.includes('sk-testsecret12345'), false);
  assert.equal(redacted.includes('ghp_abcdef123456789'), false);
  assert.equal(redacted.includes('xoxb-99999-88888'), false);
  assert.equal(redacted.includes('/T00/B00/XYZ'), false);
  assert.equal(redacted.includes('/111/secret_token'), false);
  assert.equal(redacted.includes('user:pass'), false);
  assert.ok(redacted.includes('[REDACTED]'));
});

test('stage_e_guarded_v2_control_plane_requires_arm_confirm_reason_and_audits_all_actions', () => {
  // Refuses when Read-only v1 is still active (unarmed)
  const unarmed = applyConfirmedControlAction(MOCK_SNAPSHOT, {
    armed: false,
    confirmed: true,
    action: 'approve-permission',
    targetType: 'card',
    targetId: 'card-100',
    targetLabel: 'Add widget resize persistence',
    actor: 'meir',
    reason: 'Reviewed layout diffs',
  });
  assert.equal(unarmed.ok, false);

  // Refuses without explicit confirmation
  const unconfirmed = applyConfirmedControlAction(MOCK_SNAPSHOT, {
    armed: true,
    confirmed: false,
    action: 'stop-card',
    targetType: 'card',
    targetId: 'card-101',
    targetLabel: 'Widget position choice',
    actor: 'meir',
    reason: 'Hold execution',
  });
  assert.equal(unconfirmed.ok, false);

  // Refuses with empty audit reason
  const missingReason = applyConfirmedControlAction(MOCK_SNAPSHOT, {
    armed: true,
    confirmed: true,
    action: 'pause-queue',
    targetType: 'queue',
    targetId: 'global-queue',
    targetLabel: 'Queue',
    actor: 'meir',
    reason: '   ',
  });
  assert.equal(missingReason.ok, false);

  // Executes all 7 confirmed actions, emits verified audit entries, redacts secrets, and keeps tokens reconciled
  let current = MOCK_SNAPSHOT;
  const actions: Array<{
    action: ControlActionType;
    targetType: 'card' | 'queue' | 'global';
    targetId: string;
    steerPrompt?: string;
  }> = [
    {action: 'approve-permission', targetType: 'card', targetId: 'card-100'},
    {action: 'pause-queue', targetType: 'queue', targetId: 'global-queue'},
    {action: 'resume-queue', targetType: 'queue', targetId: 'global-queue'},
    {action: 'toggle-kill-switch', targetType: 'global', targetId: 'stop-switch'},
    {action: 'steer-card', targetType: 'card', targetId: 'card-101', steerPrompt: 'Run RTL suite first'},
    {action: 'stop-card', targetType: 'card', targetId: 'card-101'},
    {action: 'deny-permission', targetType: 'card', targetId: 'card-102'},
  ];

  const auditEntries = [];
  for (const spec of actions) {
    const res = applyConfirmedControlAction(
      current,
      {
        armed: true,
        confirmed: true,
        action: spec.action,
        targetType: spec.targetType,
        targetId: spec.targetId,
        targetLabel: spec.targetId,
        actor: 'local-operator',
        reason: `Verified step for ${spec.action} Bearer topsecret123`,
        steerPrompt: spec.steerPrompt,
      },
      '2026-12-30T15:00:00.000Z'
    );
    assert.equal(res.ok, true, `${spec.action} must succeed when armed & confirmed`);
    if (res.ok) {
      current = res.snapshot;
      auditEntries.push(res.auditEntry);
      assert.equal(res.auditEntry.verifiedByConfirmation, true);
      assert.equal(res.auditEntry.reason.includes('topsecret123'), false);
      assert.equal(current.totals.today.tokens, 2_209_116);
      assert.equal(current.totals.today.costUsd, 2.18);
    }
  }
  assert.equal(auditEntries.length, 7);
  assert.equal(current.health.stopPresent, true);
  assert.equal(current.health.queuePaused, false);

  // Deterministic MCP inspector returns aiUsed: false and accurate telemetry across routes
  const agentsRes = evaluateMcpDeckQuery(current, auditEntries, 'Show active agents & queue');
  assert.equal(agentsRes.toolName, 'deck.get_agents_and_queue');
  assert.equal(agentsRes.aiUsed, false);

  const hostsRes = evaluateMcpDeckQuery(current, auditEntries, 'Tailscale remote host status');
  assert.equal(hostsRes.toolName, 'deck.get_hosts');
  assert.equal(hostsRes.aiUsed, false);

  const usageRes = evaluateMcpDeckQuery(current, auditEntries, 'Check quota and token usage');
  assert.equal(usageRes.toolName, 'deck.get_usage_and_quotas');
  assert.equal(usageRes.aiUsed, false);

  const auditRes = evaluateMcpDeckQuery(current, auditEntries, 'List v2 control audit trail');
  assert.equal(auditRes.toolName, 'deck.get_control_audit');
  assert.equal(auditRes.aiUsed, false);
  assert.equal(auditRes.payload.auditCount, 7);
});

test('stage_f_open_source_docs_and_bilingual_translation_parity_complete', () => {
  const root = process.cwd();
  const requiredDocs = [
    'README.md',
    'CHANGELOG.md',
    'LICENSE',
    'CONTRIBUTING.md',
    'SECURITY.md',
    'docs/API.md',
    'docs/INSTALL.md',
    'docs/ROADMAP.md',
    'docs/ADAPTERS.md',
  ];
  for (const rel of requiredDocs) {
    const full = path.join(root, rel);
    assert.ok(fs.existsSync(full), `Missing required documentation file: ${rel}`);
    const content = fs.readFileSync(full, 'utf8').trim();
    assert.ok(content.length > 50, `Documentation file ${rel} must not be empty`);
  }

  // Exact key parity between Hebrew and English translations
  const heKeys = Object.keys(TRANSLATIONS.he).sort();
  const enKeys = Object.keys(TRANSLATIONS.en).sort();
  assert.deepEqual(heKeys, enKeys, 'Hebrew and English translation dictionaries must match 1:1');
});
