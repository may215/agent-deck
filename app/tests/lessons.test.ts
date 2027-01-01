import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {
  LESSONS,
  getLessonById,
  getLessonFix,
  getLessonPreventionRule,
  getLessonRootCause,
  getLessonTitle,
} from '../src/data/lessons.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {OverviewScreen} from '../src/screens/OverviewScreen.tsx';
import {APP_VERSION} from '../src/config/version.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');
const read = (rel: string) => fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
const esc = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const EXPECTED_IDS = [
  'token-budget',
  'collector-502',
  'needs-me-classification',
  'locale-reset',
  'truncated-cards',
];

test('lessons manifest covers all five today failures with full bilingual detail', () => {
  assert.deepEqual(LESSONS.map((l) => l.id), EXPECTED_IDS);
  for (const lesson of LESSONS) {
    for (const field of [
      lesson.titleHe,
      lesson.titleEn,
      lesson.rootCauseHe,
      lesson.rootCauseEn,
      lesson.fixHe,
      lesson.fixEn,
      lesson.preventionRuleHe,
      lesson.preventionRuleEn,
      lesson.regressionTest,
      lesson.preventionRuleId,
    ]) {
      assert.ok(field.trim().length > 10, `${lesson.id} field must be substantive`);
    }
    assert.equal(lesson.preventionStatus, 'enforced', `${lesson.id} must have an enforced prevention`);
    assert.ok(lesson.preventionFiles.length >= 1, `${lesson.id} must map prevention files`);
    for (const rel of [lesson.regressionTest, ...lesson.preventionFiles]) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, rel)), `${rel} should exist`);
    }
    assert.equal(getLessonById(lesson.id)?.id, lesson.id);
    assert.notEqual(getLessonTitle(lesson, 'he'), getLessonTitle(lesson, 'en'));
  }
  assert.ok(getLessonFix(LESSONS[0], 'he').length > 10);
  assert.ok(getLessonRootCause(LESSONS[0], 'en').length > 10);
  assert.ok(getLessonPreventionRule(LESSONS[4], 'he').length > 10);
});

test('automatic prevention rules are wired into real system modules', () => {
  const triage = read('bridge/failure-triage.mjs');
  assert.ok(triage.includes('observedInputFloor'));
  assert.ok(triage.includes('child_budget_below_observed_input'));
  assert.ok(triage.includes('classifyCardFailure'));
  assert.ok(read('app/server.ts').includes('X-Collector-Stale'));
  const guard = read('services/guard.mjs');
  assert.ok(guard.includes('acquireGuardLock'));
  assert.ok(guard.includes('probeHealth'));
  assert.ok(read('app/src/lib/failures.ts').includes('isCardNeedsMe'));
  assert.ok(read('collector/src/collector.js').includes('explicitlyUnverified'));
  assert.ok(read('collector-lite/src/collector.js').includes('explicitlyUnverified'));
  assert.ok(read('app/src/App.tsx').includes('loadPersistedUiState'));
});

test('overview renders a lesson and prevention status for every failure in HE and EN', () => {
  for (const locale of ['he', 'en'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(OverviewScreen, {
        snapshot: MOCK_SNAPSHOT,
        locale,
        animationsPaused: false,
        reducedMotion: false,
        reducedQuality: false,
        onSelectCard: () => {},
        onSelectSession: () => {},
        onCopy: () => {},
        t: TRANSLATIONS[locale],
      })
    );
    assert.ok(html.includes('data-overview-lessons="true"'));
    assert.ok(html.includes(`data-overview-lessons-count="${LESSONS.length}"`));
    for (const lesson of LESSONS) {
      assert.ok(html.includes(`data-lesson-id="${lesson.id}"`), `${lesson.id} should render in ${locale}`);
      assert.ok(html.includes('data-prevention-status="enforced"'));
      assert.ok(html.includes(`data-prevention-rule="${lesson.preventionRuleId}"`));
      assert.ok(html.includes(lesson.regressionTest));
      assert.ok(html.includes(esc(getLessonTitle(lesson, locale))));
    }
    assert.ok(html.includes(TRANSLATIONS[locale].lessonsTitle));
    assert.ok(html.includes(TRANSLATIONS[locale].preventionEnforced));
  }
});

test('version and changelog document the lessons release', () => {
  assert.equal(APP_VERSION, '3.0.0');
  const pkg = JSON.parse(read('app/package.json'));
  assert.equal(pkg.version, '3.0.0');
  const changelog = read('CHANGELOG.md');
  assert.ok(changelog.includes('## [2.2.0] - 2026-12-30'));
  for (const needle of ['Token budget', 'Collector 502', 'Needs-me classification', 'Language reset', 'Cards cut off']) {
    assert.ok(changelog.includes(needle), `root CHANGELOG should document ${needle}`);
  }
  assert.ok(read('app/CHANGELOG.md').includes('## [2.2.0] - 2026-12-30'));
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'docs/lessons-2026-12-30.md')));
});
