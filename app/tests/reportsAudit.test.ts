import test from 'node:test';
import assert from 'node:assert/strict';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {buildSimulatedSnapshot} from '../src/data/liveSimulation.ts';
import {buildReportsAudit, type ReportAuditState} from '../src/lib/reportsAudit.ts';

function assertDisjointSummaryReconciles(label: string, snap: typeof MOCK_SNAPSHOT) {
  const audit = buildReportsAudit(snap);
  const {summary, records} = audit;

  const byState = (state: ReportAuditState) =>
    records.filter((r) => r.auditState === state).length;

  assert.equal(summary.verified, byState('verified'), `${label}: verified matches list`);
  assert.equal(summary.unverified, byState('unverified'), `${label}: unverified matches list`);
  assert.equal(summary.mismatch, byState('mismatch'), `${label}: mismatch matches list`);
  assert.equal(
    summary.needsDecision,
    byState('needs-decision'),
    `${label}: needsDecision matches list`
  );
  assert.equal(summary.inProgress, byState('in-progress'), `${label}: inProgress matches list`);

  // Strictly disjoint: no double-counting between unverified and mismatch
  assert.equal(
    summary.verified + summary.unverified + summary.mismatch + summary.needsDecision,
    summary.reportsToday,
    `${label}: disjoint categories sum strictly to reportsToday`
  );
  assert.equal(
    summary.reportsToday + summary.inProgress,
    records.length,
    `${label}: reportsToday + inProgress equals full report list`
  );
}

test('reports_audit_orders_mismatch_queue_oldest_first_and_computes_disjoint_summary', () => {
  const audit = buildReportsAudit(MOCK_SNAPSHOT);

  assert.deepEqual(audit.summary, {
    reportsToday: 8,
    verified: 5,
    unverified: 0,
    mismatch: 2,
    needsDecision: 1,
    inProgress: 4,
    doneTotal: 7,
    verificationRatePct: 71,
  });
  assertDisjointSummaryReconciles('MOCK_SNAPSHOT', MOCK_SNAPSHOT);

  // Oldest mismatch must come first: card-096 (20:20, 210m contradicting) before card-098 (21:56, 114m missing evidence)
  assert.equal(audit.mismatchQueue.length, 2);
  assert.equal(audit.mismatchQueue[0].card.id, 'card-096');
  assert.equal(audit.mismatchQueue[0].mismatchReason, 'contradicting-evidence');
  assert.equal(audit.mismatchQueue[0].ageMinutes, 210);

  assert.equal(audit.mismatchQueue[1].card.id, 'card-098');
  assert.equal(audit.mismatchQueue[1].mismatchReason, 'missing-evidence');
  assert.equal(audit.mismatchQueue[1].ageMinutes, 114);
});

test('reports_audit_tracks_live_verification_pulse_and_restores_base', () => {
  const baseAudit = buildReportsAudit(MOCK_SNAPSHOT);
  assert.equal(baseAudit.summary.verified, 5);

  for (let step = 0; step <= 6; step += 1) {
    assertDisjointSummaryReconciles(`sim_step_${step}`, buildSimulatedSnapshot(step));
  }

  // Step 2 completes and verifies card-101
  const simPhase2 = buildSimulatedSnapshot(2);
  const simAudit = buildReportsAudit(simPhase2);
  assert.equal(simAudit.summary.reportsToday, 9);
  assert.equal(simAudit.summary.verified, 6);
  assert.equal(simAudit.summary.doneTotal, 8);
  assert.equal(simAudit.summary.inProgress, 3);
  assert.equal(simAudit.summary.verificationRatePct, 75);
  assert.equal(
    simAudit.records.find((r) => r.card.id === 'card-101')?.auditState,
    'verified'
  );

  // Step 0 (or simulation off) restores exact base audit counts
  const restoredAudit = buildReportsAudit(buildSimulatedSnapshot(0));
  assert.deepEqual(restoredAudit.summary, baseAudit.summary);
});
