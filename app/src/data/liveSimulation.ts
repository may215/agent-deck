import type {AgentDeckSnapshot} from '../types/snapshot.ts';
import {reconcileSnapshotTotals} from '../lib/tokensAnalytics.ts';
import {MOCK_SNAPSHOT} from './mockSnapshot.ts';

/**
 * Deterministic demo-only snapshot generator for the "Simulate live (Demo)" toggle.
 * Always reconciles queueCounts, 5 token buckets, today total, and 7-day today entry
 * directly from snapshot.cards via reconcileSnapshotTotals().
 */
export function buildSimulatedSnapshot(
  step: number,
  options: {simulateStale?: boolean} = {}
): AgentDeckSnapshot {
  const snap: AgentDeckSnapshot = structuredClone(MOCK_SNAPSHOT);
  if (options.simulateStale) {
    snap.health.stale = true;
    return reconcileSnapshotTotals(snap);
  }

  const phase = ((step % 4) + 4) % 4;
  if (phase === 0) {
    return reconcileSnapshotTotals(snap);
  }

  const c101 = snap.cards.find((c) => c.id === 'card-101');
  const c102 = snap.cards.find((c) => c.id === 'card-102');
  const c104 = snap.cards.find((c) => c.id === 'card-104');
  const mainSes = snap.sessions.find((s) => s.id === 'ses_main_019a');
  const subExplorer = snap.sessions.find((s) => s.id === 'ses_sub_019b');
  const subTester = snap.sessions.find((s) => s.id === 'ses_sub_019c');

  if (phase === 1) {
    snap.health.capturedAt = '2026-12-29T23:51:00Z';
    if (c101 && c101.tokens) {
      c101.elapsedMinutes = 14;
      c101.lastActivity = '23:51 · bash: playwright pass (12/14)';
      c101.tokens.input = 82840;
      c101.tokens.output = 5490;
      c101.tokens.reasoning = 3240;
      c101.tokens.cacheRead = 405900;
      c101.costUsd = 0.44;
    }
    if (mainSes && mainSes.tokens) {
      mainSes.elapsedMinutes = 14;
      mainSes.lastActivity = '23:51';
      mainSes.contextPercent = 49;
      mainSes.tokens.input = 82840;
      mainSes.tokens.output = 5490;
      mainSes.tokens.reasoning = 3240;
      mainSes.tokens.cacheRead = 405900;
      mainSes.costUsd = 0.44;
    }
    if (subTester) {
      subTester.elapsedMinutes = 8;
      subTester.lastActivity = '23:51';
      subTester.contextPercent = 86;
      subTester.costUsd = 0.10;
    }
  } else if (phase === 2) {
    snap.health.capturedAt = '2026-12-29T23:52:00Z';
    // card-101 settles running -> done (verified green pulse); card-102 ignites waiting -> running
    if (c101) {
      c101.status = 'done';
      c101.elapsedMinutes = 15;
      c101.currentStep = 'Completed';
      c101.lastActivity = '23:52 · Verified 48/48 e2e specs';
      c101.costUsd = 0.45;
      c101.reportText = 'Widget position specs verified across desktop RTL/LTR breakpoints.';
      c101.verification = {
        status: 'verified',
        claimed: 'Widget layout specs verified',
        evidence: 'playwright: 48/48 specs passed, exit 0',
        testsPassed: 48,
        testsTotal: 48,
      };
      c101.audit = {
        reportedAt: '23:52',
        filesChanged: ['src/components/WidgetDockSlot.tsx', 'e2e/widget-position.spec.ts'],
        diffSummary: '+62 / -21 across 2 files',
        versionMarker: 'opencode 2.6.7 · deck v1.1.0',
        timeline: [
          {time: '23:37', label: 'Started card via builder (demo/model-pro)', kind: 'started'},
          {time: '23:47', label: 'Updated WidgetDockSlot RTL alignment', kind: 'step'},
          {time: '23:51', label: 'Playwright layout run passed 12/14', kind: 'reported'},
          {time: '23:52', label: 'Verified playwright 48/48 specs passed', kind: 'verified'},
        ],
      };
    }
    if (c102) {
      c102.status = 'running';
      c102.startedAt = '23:52';
      c102.elapsedMinutes = 2;
      c102.lastActivity = '23:52 · edit: src/lib/vatRounding.ts';
      c102.currentStep = 'Writing 18% VAT edge-case tests';
      c102.sessionId = 'ses_main_019a';
      c102.tokens = {
        input: 14200,
        output: 1240,
        reasoning: 890,
        cacheRead: 32000,
        cacheWrite: 4100,
      };
      c102.costUsd = 0.08;
    }
    if (mainSes) {
      mainSes.title = 'Normalize invoice tax rounding · orchestration';
      mainSes.startedAt = '23:52';
      mainSes.elapsedMinutes = 2;
      mainSes.lastActivity = '23:52';
      mainSes.contextPercent = 24;
      mainSes.lastToolCall = {
        id: 'tool_905',
        name: 'edit',
        summary: 'src/lib/vatRounding.ts',
        time: '23:52',
        status: 'running',
      };
      mainSes.tokens = {
        input: 14200,
        output: 1240,
        reasoning: 890,
        cacheRead: 32000,
        cacheWrite: 4100,
      };
      mainSes.costUsd = 0.08;
    }
    if (subExplorer) {
      subExplorer.status = 'busy';
      subExplorer.contextPercent = 34;
      subExplorer.lastActivity = '23:52';
      subExplorer.endOffsetMinutes = null;
      subExplorer.lastToolCall = {
        id: 'tool_906',
        name: 'grep',
        summary: 'VAT_RATE|roundHalfUp',
        time: '23:52',
        status: 'running',
      };
    }
    if (subTester) {
      subTester.status = 'idle';
      subTester.endOffsetMinutes = 8;
    }
  } else {
    snap.health.capturedAt = '2026-12-29T23:54:00Z';
    // phase === 3: card-102 ticks tokens & cost, card-104 moves waiting -> parked (frost)
    if (c101) {
      c101.status = 'done';
      c101.elapsedMinutes = 15;
      c101.currentStep = 'Completed';
      c101.lastActivity = '23:52 · Verified 48/48 e2e specs';
      c101.costUsd = 0.45;
      c101.reportText = 'Widget position specs verified across desktop RTL/LTR breakpoints.';
      c101.verification = {
        status: 'verified',
        claimed: 'Widget layout specs verified',
        evidence: 'playwright: 48/48 specs passed, exit 0',
        testsPassed: 48,
        testsTotal: 48,
      };
      c101.audit = {
        reportedAt: '23:52',
        filesChanged: ['src/components/WidgetDockSlot.tsx', 'e2e/widget-position.spec.ts'],
        diffSummary: '+62 / -21 across 2 files',
        versionMarker: 'opencode 2.6.7 · deck v1.1.0',
        timeline: [
          {time: '23:37', label: 'Started card via builder (demo/model-pro)', kind: 'started'},
          {time: '23:47', label: 'Updated WidgetDockSlot RTL alignment', kind: 'step'},
          {time: '23:51', label: 'Playwright layout run passed 12/14', kind: 'reported'},
          {time: '23:52', label: 'Verified playwright 48/48 specs passed', kind: 'verified'},
        ],
      };
    }
    if (c102) {
      c102.status = 'running';
      c102.startedAt = '23:52';
      c102.elapsedMinutes = 4;
      c102.lastActivity = '23:54 · bash: vitest vatRounding';
      c102.currentStep = 'Running VAT precision suite';
      c102.sessionId = 'ses_main_019a';
      c102.tokens = {
        input: 24500,
        output: 2100,
        reasoning: 1450,
        cacheRead: 58400,
        cacheWrite: 4100,
      };
      c102.costUsd = 0.14;
    }
    if (c104) {
      c104.status = 'parked';
      c104.lastActivity = '23:54 · Parked for debounce threshold choice';
      c104.decisionPrompt = 'Confirm search debounce window: 250ms vs 400ms.';
      c104.reportText = 'Evaluated 250ms vs 400ms debounce latency on search index.';
    }
    if (mainSes) {
      mainSes.title = 'Normalize invoice tax rounding · orchestration';
      mainSes.elapsedMinutes = 4;
      mainSes.lastActivity = '23:54';
      mainSes.contextPercent = 31;
      mainSes.tokens = {
        input: 24500,
        output: 2100,
        reasoning: 1450,
        cacheRead: 58400,
        cacheWrite: 4100,
      };
      mainSes.costUsd = 0.14;
    }
  }

  if (snap.quotas && phase > 0) {
    snap.quotas.fiveHour.usedPct = phase === 1 ? 80 : phase === 2 ? 86 : 87;
    snap.quotas.fiveHour.usedTokens = Math.round(
      (snap.quotas.fiveHour.usedPct / 100) * snap.quotas.fiveHour.limitTokens
    );
  }

  return reconcileSnapshotTotals(snap);
}
