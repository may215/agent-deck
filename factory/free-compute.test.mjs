// Offline tests for the free-compute scan + safe experiment slice.
// Run: cd ~/agent-deck && node --test factory/free-compute.test.mjs
// No network, no signup, no accounts, no secrets.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { findSecret } from './core.mjs';
import {
  PROVIDERS,
  SCORING_WEIGHTS,
  EXPERIMENT_ID,
  HASH_CHAIN_ITERATIONS,
  validateRegistry,
  scoreProvider,
  rankProviders,
  hashChain,
  runLocalDryRun,
  buildExperimentPlan,
} from './free-compute.mjs';

const TASK_PATH = fileURLToPath(new URL('./experiments/safe-bench/task.py', import.meta.url));
const METADATA_PATH = fileURLToPath(new URL('./experiments/safe-bench/kaggle-kernel-metadata.template.json', import.meta.url));
const README_PATH = fileURLToPath(new URL('./experiments/safe-bench/README.md', import.meta.url));

test('registry validates: unique ids, sources https, scores 1..5, no secrets', () => {
  assert.equal(validateRegistry(PROVIDERS), true);
  assert.ok(PROVIDERS.length >= 15);
  const ids = new Set(PROVIDERS.map((p) => p.id));
  for (const expected of ['google-colab-free', 'kaggle-notebooks', 'cloudflare-workers-free', 'oracle-always-free', 'modal-starter', 'google-cloud-e2-micro', 'github-actions', 'huggingface-spaces-zerogpu', 'sagemaker-studio-lab']) {
    assert.ok(ids.has(expected), `missing provider ${expected}`);
  }
  assert.equal(findSecret(PROVIDERS), null);
});

test('policy facts match the scan (automation allowed/restricted/prohibited/closed)', () => {
  const byId = Object.fromEntries(PROVIDERS.map((p) => [p.id, p]));
  assert.equal(byId['google-colab-free'].automation, 'prohibited');
  assert.equal(byId['kaggle-notebooks'].automation, 'restricted');
  assert.equal(byId['cloudflare-workers-free'].automation, 'allowed');
  assert.equal(byId['oracle-always-free'].automation, 'allowed');
  assert.equal(byId['modal-starter'].automation, 'allowed');
  assert.equal(byId['github-actions'].automation, 'ci-only');
  assert.equal(byId['sagemaker-studio-lab'].closed, true);
  assert.equal(byId['modal-starter'].cardRequired, true);
  assert.equal(byId['cloudflare-workers-free'].signup, 'existing-account');
  assert.match(byId['oracle-always-free'].timeLimits, /idle/i);
});

test('scoring weights sum to 1 and score is bounded / monotonic', () => {
  const sum = Object.values(SCORING_WEIGHTS).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9);
  for (const provider of PROVIDERS) {
    const score = scoreProvider(provider);
    assert.ok(score >= 1 && score <= 5, `${provider.id} score ${score}`);
  }
  const base = { ...PROVIDERS[0], power: 2, stability: 2, agentRisk: 2, agentDeckFit: 2 };
  const strong = { ...base, power: 5, stability: 5, agentRisk: 5, agentDeckFit: 5 };
  assert.ok(scoreProvider(strong) > scoreProvider(base));
  assert.equal(scoreProvider(strong), 5);
  assert.equal(scoreProvider(base), 2);
});

test('ranking is deterministic, sorted, excludes closed by default', () => {
  const ranked = rankProviders();
  const again = rankProviders();
  assert.deepEqual(ranked, again);
  for (let i = 1; i < ranked.length; i += 1) {
    assert.ok(ranked[i - 1].score >= ranked[i].score);
    assert.equal(ranked[i].rank, i + 1);
  }
  assert.ok(!ranked.some((p) => p.id === 'sagemaker-studio-lab'));
  const withClosed = rankProviders(PROVIDERS, { includeClosed: true });
  assert.equal(withClosed.length, ranked.length + 1);
  assert.equal(ranked[0].id, 'modal-starter');
  const oracle = ranked.find((p) => p.id === 'oracle-always-free');
  const colab = ranked.find((p) => p.id === 'google-colab-free');
  assert.ok(oracle.score > colab.score);
  assert.ok(oracle.rank < colab.rank);
});

test('experiment plan is non-sensitive, offline, and gated on Meir approval', () => {
  const plan = buildExperimentPlan();
  assert.equal(plan.id, EXPERIMENT_ID);
  assert.equal(plan.sensitiveData, false);
  assert.equal(plan.networkRequired, false);
  assert.equal(plan.secretsRequired, false);
  assert.equal(plan.signupRequired, false);
  assert.equal(plan.cloudRunRequiresApproval, true);
  assert.equal(plan.approvalGates.length, 4);
  assert.match(plan.commandLocal, /node --test factory\/free-compute\.test\.mjs/);
  assert.equal(plan.expectedTaskDigest.length, 64);
  assert.equal(findSecret(plan), null);
});

test('hash chain is deterministic and changes with iterations', () => {
  const a = hashChain(0);
  const b = hashChain(0);
  const c = hashChain(1);
  assert.equal(a, b);
  assert.notEqual(a, c);
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(hashChain(HASH_CHAIN_ITERATIONS), buildExperimentPlan().expectedTaskDigest);
});

test('local dry-run receipt matches Python task (safe-bench-v1 cross-check)', () => {
  const local = runLocalDryRun({ iterations: 2000 });
  assert.equal(local.experiment, EXPERIMENT_ID);
  assert.equal(local.task, 'sha256-chain');
  assert.equal(local.network_used, false);
  assert.equal(local.contains_sensitive_data, false);
  assert.equal(local.final_hash, hashChain(2000));
  assert.equal(findSecret(local), null);

  const stdout = execFileSync('python3', [TASK_PATH, '--iterations', '2000', '--no-gpu'], { encoding: 'utf8' });
  const remote = JSON.parse(stdout.trim());
  assert.equal(remote.experiment, EXPERIMENT_ID);
  assert.equal(remote.iterations, 2000);
  assert.equal(remote.final_hash, local.final_hash);
  assert.equal(remote.network_used, false);
  assert.equal(remote.contains_sensitive_data, false);
  assert.equal(remote.gpu.available, false);
  assert.equal(findSecret(remote), null);
});

test('experiment bundle files exist and Kaggle metadata template is safe', () => {
  assert.ok(existsSync(TASK_PATH));
  assert.ok(existsSync(README_PATH));
  const metadata = JSON.parse(readFileSync(METADATA_PATH, 'utf8'));
  assert.match(metadata.id, /^REPLACE_WITH_KAGGLE_USERNAME\//);
  assert.equal(metadata.code_file, 'task.py');
  assert.equal(metadata.kernel_type, 'script');
  assert.equal(metadata.is_private, true);
  assert.equal(metadata.enable_internet, false);
  assert.equal(metadata.enable_gpu, true);
  assert.equal(findSecret(metadata), null);
  const taskSource = readFileSync(TASK_PATH, 'utf8');
  assert.ok(!/urllib|requests|socket|subprocess|os\.environ/.test(taskSource));
});

test('CLI flags --rank, --plan, --dry-run work offline', () => {
  const cli = fileURLToPath(new URL('./free-compute.mjs', import.meta.url));
  for (const [args, check] of [
    [['--rank'], (out) => assert.ok(Array.isArray(out) && out[0].rank === 1)],
    [['--plan'], (out) => assert.equal(out.id, EXPERIMENT_ID)],
    [['--dry-run', '500'], (out) => assert.equal(out.final_hash, hashChain(500))],
  ]) {
    const res = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
    check(JSON.parse(res.stdout));
  }
});
