// Legacy (previous-version) failure triage for Agent Deck.
// Reads local report JSON files only (no network, no prompt text) and applies
// one deterministic decision per old failure:
//   archived -> audit record with link to the later resolving card
//   split    -> budget failure split into deterministic child cards + queue
//   retry    -> transient failure returned to the lane queue in retrying state
//   park     -> needs owner decision; written to needs-me.json
// Every audit line carries source_version: "previous" so the collector/app
// can drop previous-version failures from the failures column per Meir's
// 30.12 decision while keeping the audit trail and current open items.
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
// Import queue-runner first: failure-triage.mjs depends on its exports at
// module-evaluation time, so this order avoids the ESM circular-init error.
import { short } from './queue-runner.mjs';
import {
  auditRef,
  loadNeedsMe,
  parkCard,
  readFailureAudit,
  recordFailureAudit,
  splitBudgetCard,
} from './failure-triage.mjs';

export const LEGACY_SOURCE_VERSION = 'previous';
export const DEFAULT_LEGACY_CONTEXT_BUDGET = 250000;

// Curated locally from the 16 failure reports and later successful reports in
// the queue directory on 2026-12-30 (counts/names only, no external lookups).
export const LEGACY_TRIAGE_DECISIONS_20261230 = Object.freeze({
  'meshiv-launch-gates-20261230': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'meshiv-gate3-github-optiflow-20261230',
    resolvedByAll: [
      'meshiv-gate1-tenant-widget-20261230',
      'meshiv-gate2-whatsapp-demo-20261230',
      'meshiv-gate3-github-optiflow-20261230',
    ],
    reason: 'resolved-by-later-gates',
  },
  'agent-deck-two-lane-support-20261230-v2': {
    action: 'archive',
    lane: 'side',
    resolvedBy: 'agent-deck-lanes-ui-20261230',
    resolvedByAll: [
      'agent-deck-lanes-collector-20261230',
      'agent-deck-lanes-ui-20261230',
    ],
    reason: 'resolved-by-later-lane-cards',
  },
  'agent-deck-live-e2e-20261230': {
    action: 'archive',
    lane: 'side',
    resolvedBy: 'agent-deck-lean-e2e-20261230',
    reason: 'resolved-by-later-e2e-card',
  },
  'meshiv-deploy-site-20261229': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'meshiv-deploy-site3-20261229',
    reason: 'resolved-by-later-deploy-card',
  },
  'meshiv-verify-interface-20261229': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'meshiv-verify-notes-live-20261229',
    reason: 'resolved-by-later-verify-card',
  },
  'meshiv-session-persist2-20261228': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'meshiv-session-persist3-20261228',
    reason: 'resolved-by-later-persist-card',
  },
  'opencode-obscura-off-20261228': {
    action: 'split',
    lane: 'main',
    reason: 'still-relevant-legacy-budget-split',
  },
  'meshiv-session-persist-20261228': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'meshiv-session-persist3-20261228',
    reason: 'resolved-by-later-persist-card',
  },
  'meshiv-readiness-audit-20261228': {
    action: 'retry',
    lane: 'main',
    reason: 'still-relevant-legacy-timeout-retry',
  },
  'or-pnimi-trumot-clean-20261228': {
    action: 'split',
    lane: 'main',
    reason: 'still-relevant-legacy-budget-split',
  },
  'or-pnimi-trumot-rerun2-20261228': {
    action: 'park',
    lane: 'main',
    classification: 'decision',
    reason: 'needs-decision',
    decisionText: 'OP-01 appears closed [x] in BOARD but active in the work card; owner must decide the intended state before retrying.',
  },
  'or-pnimi-trumot-prep-20261228': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'or-pnimi-trumot-rerun-20261228',
    reason: 'resolved-by-later-rerun-card',
  },
  'talia-game-t2-sculta-20261227': {
    action: 'split',
    lane: 'main',
    reason: 'still-relevant-legacy-budget-split',
  },
  'meshiv-site-lead-capture-20261227': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'meshiv-lead-form-verify-20261227',
    reason: 'resolved-by-later-lead-form-card',
  },
  'talia-game-a2-20261227': {
    action: 'archive',
    lane: 'main',
    resolvedBy: 'talia-game-a2b-20261227',
    resolvedByAll: ['talia-game-a2b-20261227', 'talia-game-a2c-20261227'],
    reason: 'resolved-by-later-character-cards',
  },
  // 16th id is added below in sorted order; keys above are sorted except this
  // entry intentionally keeps all 16 failures visible in one map.
  'meshiv-smart-suggestions-20261230': {
    action: 'split',
    lane: 'main',
    reason: 'still-relevant-legacy-budget-split',
  },
});

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

function writeJsonAtomic(path, obj) {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = path + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  renameSync(tmp, path);
}

function reportFailureState(report) {
  const state = typeof report?.state === 'string' ? report.state.trim().toLowerCase() : '';
  const outcome = typeof report?.outcome === 'string' ? report.outcome.trim().toLowerCase() : '';
  const failed = /budget|fail|error|timeout|timed|stopped|stop|abort|cancel|decision/.test(state)
    || /fail|error|timeout|stopped|abort|cancel/.test(outcome);
  const done = state === 'done' || state === 'succeeded' || outcome === 'succeeded' || outcome === 'done';
  return { state, outcome, failed, done };
}

function classificationFromReport(report) {
  const state = String(report?.state ?? '').toLowerCase();
  const outcome = String(report?.outcome ?? '').toLowerCase();
  if (state.includes('budget') || outcome.includes('budget')) return 'budget';
  if (state.includes('decision')) return 'decision';
  if (state.includes('timeout') || state.includes('transient') || state.includes('network')) return 'transient';
  return 'error';
}

export function loadLegacyReports(queueDir) {
  const reportsDir = join(queueDir, 'reports');
  const byId = new Map();
  let names = [];
  try {
    names = readdirSync(reportsDir).filter((name) => name.endsWith('.json')).sort();
  } catch {
    return byId;
  }
  for (const name of names) {
    const raw = readJson(join(reportsDir, name));
    if (!isPlainObject(raw)) continue;
    const id = typeof raw.id === 'string' && raw.id ? raw.id : null;
    if (!id) continue;
    const existing = byId.get(id);
    const updatedAt = String(raw.updated_at ?? raw.finished_at ?? raw.started_at ?? '');
    if (!existing || updatedAt >= existing.updatedAt) {
      byId.set(id, { id, report: raw, reportFile: name, updatedAt });
    }
  }
  return byId;
}

function laneDirectory(queueDir, lane, fallback) {
  if (fallback) return fallback;
  const files = lane === 'side' ? ['queue-side.json', 'queue.json'] : ['queue.json', 'queue-side.json'];
  for (const file of files) {
    const q = readJson(join(queueDir, file));
    const cards = Array.isArray(q?.cards) ? q.cards : [];
    const withDir = cards.find((c) => isPlainObject(c) && typeof c.directory === 'string' && c.directory);
    if (withDir) return withDir.directory;
  }
  return null;
}

function queueFilePath(queueDir, lane) {
  return join(queueDir, lane === 'side' ? 'queue-side.json' : 'queue.json');
}

function stateFilePath(queueDir, lane) {
  return join(queueDir, lane === 'side' ? 'state-side.json' : 'state-main.json');
}

function appendQueueCards(queueFile, cards) {
  let queue = readJson(queueFile);
  if (!isPlainObject(queue)) queue = {};
  if (!Array.isArray(queue.cards)) queue.cards = [];
  const existing = new Set(queue.cards.filter((c) => isPlainObject(c) && typeof c.id === 'string').map((c) => c.id));
  const added = [];
  const skipped = [];
  for (const card of cards) {
    if (!isPlainObject(card) || typeof card.id !== 'string' || existing.has(card.id)) {
      if (card && typeof card.id === 'string') skipped.push(card.id);
      continue;
    }
    existing.add(card.id);
    queue.cards.push(card);
    added.push(card.id);
  }
  if (added.length > 0) writeJsonAtomic(queueFile, queue);
  return { added, skipped };
}

function addRetryState(queueDir, lane, cardId, entry) {
  const stateFile = stateFilePath(queueDir, lane);
  const state = readJson(stateFile);
  if (!isPlainObject(state)) return false;
  if (!isPlainObject(state.retries)) state.retries = {};
  if (state.retries[cardId]) return false;
  state.retries[cardId] = entry;
  writeJsonAtomic(stateFile, state);
  return true;
}

function buildPrompt(report, action, partLabel = null) {
  const title = short(String(report?.title ?? report?.id ?? 'legacy failure'), 160);
  const base = action === 'retry'
    ? `המשך כרטיס קודם ({title}) אחרי timeout. בדוק מה כבר בוצע, השלם את הנותר ואמת תוצאה.`
    : `המשך/פצל כרטיס קודם שנעצר מתקציב ({title}). בצע את החלק הזה בלבד, שמור על היקף קטן ואמת תוצאה.`;
  const text = base.replace('{title}', title);
  if (!partLabel) return text;
  return `${text} [${partLabel}]`;
}

function defaultCard(report, lane, directory, prompt, budget = DEFAULT_LEGACY_CONTEXT_BUDGET) {
  return {
    id: report.id,
    title: short(String(report?.title ?? report.id), 200),
    prompt,
    directory,
    lane,
    token_budget: budget,
    timeout_minutes: 45,
    source_card_id: report.id,
  };
}

function alreadyTriaged(queueDir, cardId) {
  const entries = readFailureAudit({ bridgeDir: queueDir, cardId });
  return entries.some((e) =>
    e &&
    e.card_id === cardId &&
    e.source_version === LEGACY_SOURCE_VERSION &&
    ['archived', 'split', 'retried', 'parked'].includes(String(e.event))
  );
}

function ensureNeedsMe(queueDir, id) {
  return loadNeedsMe(queueDir).items.some((item) => item && (item.id === id || item.card_id === id));
}

// Applies legacy decisions to a queue directory. Default `dryRun` is true so
// callers/tests can inspect the plan before writing anything.
export function triageLegacyFailures({
  queueDir,
  decisions = LEGACY_TRIAGE_DECISIONS_20261230,
  now = new Date(),
  dryRun = true,
  defaultContextBudget = DEFAULT_LEGACY_CONTEXT_BUDGET,
} = {}) {
  if (typeof queueDir !== 'string' || !queueDir.trim()) {
    throw new Error('queueDir is required');
  }
  const at = now instanceof Date ? now.toISOString() : String(now);
  const reports = loadLegacyReports(queueDir);
  const summary = {
    total: 0,
    archived: [],
    retrying: [],
    parked: [],
    queued: [],
    skipped: [],
    decisions: [],
  };
  for (const [id, decision] of Object.entries(decisions || {})) {
    const entry = reports.get(id);
    if (!entry || !isPlainObject(decision)) {
      summary.skipped.push(id);
      continue;
    }
    const { report } = entry;
    const st = reportFailureState(report);
    if (!st.failed) {
      summary.skipped.push(id);
      continue;
    }
    summary.total += 1;
    const lane = decision.lane === 'side' ? 'side' : 'main';
    if (alreadyTriaged(queueDir, id)) {
      summary.skipped.push(id);
      summary.decisions.push({ id, action: decision.action, alreadyApplied: true });
      continue;
    }
    const plan = { id, title: String(report.title ?? id), lane, action: decision.action };
    if (decision.action === 'archive') {
      const resolvedBy = typeof decision.resolvedBy === 'string' ? decision.resolvedBy : null;
      const target = resolvedBy ? reports.get(resolvedBy) : null;
      if (!resolvedBy || !target || !reportFailureState(target.report).done) {
        summary.skipped.push(id);
        continue;
      }
      plan.resolvedBy = resolvedBy;
      summary.archived.push(id);
      summary.decisions.push(plan);
      if (!dryRun) {
        const classification = classificationFromReport(report);
        recordFailureAudit(queueDir, {
          at,
          event: 'archived',
          lane,
          card_id: id,
          source_card_id: id,
          classification,
          attempt: 1,
          status: 'archived',
          reason: decision.reason ?? 'resolved-by-later-card',
          ref: auditRef(lane, id, 'archived', at),
          resolved_by_card_id: resolvedBy,
          resolved_by_card_ids: Array.isArray(decision.resolvedByAll) && decision.resolvedByAll.length > 0
            ? decision.resolvedByAll
            : [resolvedBy],
          source_version: LEGACY_SOURCE_VERSION,
          legacy: true,
        });
      }
      continue;
    }
    if (decision.action === 'park') {
      const classification = decision.classification === 'error' ? 'error' : 'decision';
      const decisionText = String(decision.decisionText ?? decision.reason ?? 'needs-decision');
      plan.classification = classification;
      plan.reason = decision.reason ?? classification;
      summary.parked.push(id);
      summary.decisions.push(plan);
      if (!dryRun) {
        const ref = auditRef(lane, id, 'parked', at);
        const evidence = {
          classification,
          attempts: 1,
          max_attempts: 2,
          errors: [decisionText],
          last_error: decisionText,
          last_state: st.state || 'failed',
          source_card_id: id,
          audit_ref: ref,
        };
        parkCard({
          bridgeDir: queueDir,
          lane,
          card: { id, title: report.title ?? id },
          classification,
          reason: plan.reason,
          evidence,
          now: at,
          audit_ref: ref,
        });
        recordFailureAudit(queueDir, {
          at,
          event: 'parked',
          lane,
          card_id: id,
          source_card_id: id,
          classification,
          attempt: 1,
          status: 'parked',
          reason: plan.reason,
          ref,
          evidence,
          source_version: LEGACY_SOURCE_VERSION,
          legacy: true,
        });
      }
      continue;
    }
    const directory = laneDirectory(queueDir, lane, decision.directory);
    if (!directory) {
      summary.skipped.push(id);
      continue;
    }
    if (decision.action === 'split') {
      const classification = classificationFromReport(report);
      if (classification !== 'budget') {
        summary.skipped.push(id);
        continue;
      }
      const card = defaultCard(
        report,
        lane,
        directory,
        decision.prompt ?? buildPrompt(report, 'split'),
        decision.token_budget ?? defaultContextBudget
      );
      const split = splitBudgetCard(card, {
        maxCardPromptChars: 20000,
        defaultCardTokenBudget: decision.token_budget ?? defaultContextBudget,
        failureTriage: { minChildBudget: 50000, maxSplitDepth: 2, splitCount: 2 },
      });
      if (!split.ok) {
        summary.skipped.push(id);
        continue;
      }
      const childIds = split.children.map((c) => c.id);
      plan.children = childIds;
      summary.retrying.push(id);
      summary.decisions.push(plan);
      if (!dryRun) {
        const ref = auditRef(lane, id, 'split', at);
        const queued = appendQueueCards(queueFilePath(queueDir, lane), split.children);
        summary.queued.push(...queued.added);
        recordFailureAudit(queueDir, {
          at,
          event: 'split',
          lane,
          card_id: id,
          source_card_id: id,
          classification: 'budget',
          attempt: 1,
          status: 'requeued-split',
          reason: decision.reason ?? 'budget-split',
          ref,
          children: childIds,
          source_version: LEGACY_SOURCE_VERSION,
          legacy: true,
          evidence: {
            classification: 'budget',
            attempts: 1,
            max_attempts: 2,
            errors: [String(report.state ?? 'token-budget-exceeded')],
            last_error: String(report.state ?? 'token-budget-exceeded'),
            last_state: st.state || 'token-budget-exceeded',
            source_card_id: id,
            audit_ref: ref,
          },
        });
      }
      continue;
    }
    if (decision.action === 'retry') {
      const classification = classificationFromReport(report);
      const base = id.length > 54 ? id.slice(0, 54).replace(/-+$/, '') : id;
      const retryId = `${base}-retry`;
      const notBefore = new Date(Date.parse(at) + 60000).toISOString();
      plan.retryCardId = retryId;
      plan.classification = classification;
      summary.retrying.push(id);
      summary.decisions.push(plan);
      if (!dryRun) {
        const ref = auditRef(lane, id, 'retried', at);
        const card = {
          ...defaultCard(
            report,
            lane,
            directory,
            decision.prompt ?? buildPrompt(report, 'retry'),
            decision.token_budget ?? defaultContextBudget
          ),
          id: retryId,
          retry_of: id,
          title: short(`${String(report.title ?? id)} (retry)`, 200),
        };
        const queued = appendQueueCards(queueFilePath(queueDir, lane), [card]);
        summary.queued.push(...queued.added);
        addRetryState(queueDir, lane, retryId, {
          attempt: 2,
          not_before: notBefore,
          source_card_id: id,
          classification,
          updated_at: at,
        });
        const evidence = {
          classification,
          attempts: 1,
          max_attempts: 2,
          errors: [String(report.state ?? 'timeout')],
          last_error: String(report.state ?? 'timeout'),
          last_state: st.state || 'timeout',
          source_card_id: id,
          audit_ref: ref,
          next_attempt_at: notBefore,
        };
        recordFailureAudit(queueDir, {
          at,
          event: 'retried',
          lane,
          card_id: id,
          source_card_id: id,
          classification,
          attempt: 2,
          status: 'retrying',
          reason: decision.reason ?? 'retry',
          ref,
          retry_card_id: retryId,
          source_version: LEGACY_SOURCE_VERSION,
          legacy: true,
          evidence,
        });
      }
      continue;
    }
    summary.skipped.push(id);
  }
  return summary;
}

export function formatTriageSummary(summary) {
  return {
    total: summary.total,
    archived: { count: summary.archived.length, names: summary.archived },
    retrying: { count: summary.retrying.length, names: summary.retrying },
    parked: { count: summary.parked.length, names: summary.parked },
    queued: { count: summary.queued.length, names: summary.queued },
    skipped: summary.skipped,
  };
}

function parseArgs(argv) {
  const out = { queueDir: null, now: null, apply: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') out.apply = true;
    else if (arg === '--json') out.json = true;
    else if (arg === '--queue-dir') out.queueDir = argv[++i] ?? null;
    else if (arg === '--now') out.now = argv[++i] ?? null;
  }
  return out;
}

const isMain = process.argv[1] && process.argv[1].endsWith('legacy-failure-triage.mjs');
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const queueDir = args.queueDir || process.env.AGENT_DECK_QUEUE_DIR || '';
  if (!queueDir) {
    console.error('usage: node bridge/legacy-failure-triage.mjs --queue-dir <dir> [--apply] [--json]');
    process.exit(2);
  }
  const summary = triageLegacyFailures({
    queueDir,
    now: args.now ? new Date(args.now) : new Date(),
    dryRun: !args.apply,
  });
  const formatted = formatTriageSummary(summary);
  if (args.json) console.log(JSON.stringify(formatted, null, 2));
  else {
    console.log(`legacy triage total=${formatted.total} archived=${formatted.archived.count} retrying=${formatted.retrying.count} parked=${formatted.parked.count} queued=${formatted.queued.count} skipped=${formatted.skipped.length}${args.apply ? '' : ' (dry-run)'}`);
    console.log(`archived: ${formatted.archived.names.join(', ')}`);
    console.log(`retrying: ${formatted.retrying.names.join(', ')}`);
    console.log(`parked: ${formatted.parked.names.join(', ')}`);
  }
}
