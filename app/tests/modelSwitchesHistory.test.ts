import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {getModelSwitchSummary} from '../src/lib/historyCompare.ts';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {buildSimulatedSnapshot} from '../src/data/liveSimulation.ts';
import {ModelSwitchHistory} from '../src/components/ModelSwitchHistory.tsx';
import type {ModelSwitchEvent} from '../src/types/snapshot.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = path.resolve(APP_ROOT, '..');
const readSource = (rel: string, root = APP_ROOT) => fs.readFileSync(path.join(root, rel), 'utf8');

test('modelSwitchesHistory: getModelSwitchSummary distinguishes unknown, empty and known', () => {
  assert.deepEqual(getModelSwitchSummary(undefined), {status: 'unknown', switches: [], count: 0});
  assert.deepEqual(getModelSwitchSummary(null), {status: 'unknown', switches: [], count: 0});
  assert.deepEqual(getModelSwitchSummary({}), {status: 'unknown', switches: [], count: 0});
  assert.deepEqual(getModelSwitchSummary({modelSwitches: null}), {
    status: 'unknown',
    switches: [],
    count: 0,
  });
  // Unknown never inferred from session.model.
  const noSource = {model: 'demo/model-pro', modelSwitches: null};
  assert.equal(getModelSwitchSummary(noSource).status, 'unknown');
  assert.equal(getModelSwitchSummary(noSource).count, 0);

  assert.deepEqual(getModelSwitchSummary({modelSwitches: []}), {
    status: 'known',
    switches: [],
    count: 0,
  });

  const known = getModelSwitchSummary({
    modelSwitches: [
      {at: '23:41', from: 'demo/model-fast', to: 'demo/model-pro'},
      {at: '23:55', from: 'demo/model-pro', to: 'demo/model-fast'},
    ],
  });
  assert.equal(known.status, 'known');
  assert.equal(known.count, 2);
  assert.deepEqual(known.switches, [
    {at: '23:41', from: 'demo/model-fast', to: 'demo/model-pro'},
    {at: '23:55', from: 'demo/model-pro', to: 'demo/model-fast'},
  ]);
});

test('modelSwitchesHistory: malformed entries dropped, null fields sanitized, order preserved', () => {
  const raw = [
    {at: '  23:41  ', from: ' demo/a ', to: 'demo/b'},
    null,
    'garbage',
    ['array-entry'],
    {at: '  ', from: '', to: '   '},
    {at: 123 as unknown as string, from: {} as unknown as string, to: 'demo/c'},
    {from: null, to: undefined},
    {at: '23:50', from: 'demo/b', to: 'demo/c'},
  ] as ModelSwitchEvent[];
  const summary = getModelSwitchSummary({modelSwitches: raw});
  assert.equal(summary.status, 'known');
  assert.equal(summary.count, 5);
  assert.deepEqual(summary.switches, [
    {at: '23:41', from: 'demo/a', to: 'demo/b'},
    {at: null, from: null, to: null},
    {at: null, from: null, to: 'demo/c'},
    {at: null, from: null, to: null},
    {at: '23:50', from: 'demo/b', to: 'demo/c'},
  ]);
  // Order preserved: the trailing real event stays last.
  assert.equal(summary.switches[4].at, '23:50');
  assert.equal(summary.count, summary.switches.length);
});

test('modelSwitchesHistory: mockSnapshot demo shows known, empty and unknown states', () => {
  const sessions = MOCK_SNAPSHOT.sessions;
  const historical = MOCK_SNAPSHOT.historicalSessions ?? [];

  assert.equal(getModelSwitchSummary(sessions.find((s) => s.id === 'ses_main_019a')).status, 'known');
  assert.equal(getModelSwitchSummary(sessions.find((s) => s.id === 'ses_main_019a')).count, 1);
  assert.deepEqual(sessions.find((s) => s.id === 'ses_main_019a')?.model, 'demo/model-pro');

  assert.ok(sessions.some((s) => Array.isArray(s.modelSwitches) && s.modelSwitches.length === 0));
  assert.ok(
    sessions.some((s) => s.modelSwitches === undefined || s.modelSwitches === null),
    'expected at least one current session with unknown modelSwitches source'
  );

  const histKnown = getModelSwitchSummary(historical.find((s) => s.id === 'ses_main_019a'));
  assert.equal(histKnown.status, 'known');
  assert.equal(histKnown.count, 1);
  assert.deepEqual(histKnown.switches[0], {
    at: '23:41',
    from: 'demo/model-fast',
    to: 'demo/model-pro',
  });
  assert.ok(historical.some((s) => Array.isArray(s.modelSwitches) && s.modelSwitches.length === 0));
  assert.ok(
    historical.some((s) => s.modelSwitches === null || s.modelSwitches === undefined),
    'expected at least one historical session with unknown modelSwitches source'
  );

  const card101 = MOCK_SNAPSHOT.cards.find((c) => c.id === 'card-101');
  assert.equal(getModelSwitchSummary(card101).status, 'known');
  assert.equal(getModelSwitchSummary(card101).count, 1);
  assert.ok(MOCK_SNAPSHOT.cards.some((c) => c.modelSwitches === undefined || c.modelSwitches === null));

  // Simulation clones the mock and keeps the switches intact.
  const simulated = buildSimulatedSnapshot(0);
  assert.equal(getModelSwitchSummary(simulated.cards.find((c) => c.id === 'card-101')).count, 1);
  const simulatedHistory = (simulated.historicalSessions ?? []).find(
    (s) => s.id === 'ses_main_019a'
  );
  assert.equal(getModelSwitchSummary(simulatedHistory).status, 'known');
});

test('modelSwitchesHistory: SSR renders known rows, null fields as localized Unknown, empty and unknown labels', () => {
  for (const locale of ['he', 'en'] as const) {
    const t = TRANSLATIONS[locale];

    const knownHtml = renderToStaticMarkup(
      React.createElement(ModelSwitchHistory, {
        source: {
          modelSwitches: [
            {at: '23:41', from: 'demo/model-fast', to: 'demo/model-pro'},
            {at: null, from: '   ', to: 'demo/model-pro'},
          ],
        },
        t,
        locale,
      })
    );
    assert.ok(knownHtml.includes('data-model-switches-status="known"'));
    assert.ok(knownHtml.includes(t.modelSwitchesTitle));
    assert.ok(knownHtml.includes(t.modelSwitchesCount));
    assert.ok(knownHtml.includes('23:41'));
    assert.ok(knownHtml.includes('demo/model-fast'));
    assert.ok(knownHtml.includes('demo/model-pro'));
    assert.ok(knownHtml.includes('→'));
    assert.ok(knownHtml.includes(t.modelUnknown));
    assert.equal(knownHtml.includes('—'), false);
    assert.equal(knownHtml.includes('data-model-switches-empty'), false);

    const emptyHtml = renderToStaticMarkup(
      React.createElement(ModelSwitchHistory, {source: {modelSwitches: []}, t, locale})
    );
    assert.ok(emptyHtml.includes('data-model-switches-status="known"'));
    assert.ok(emptyHtml.includes('data-model-switches-empty="none"'));
    assert.ok(emptyHtml.includes(t.modelSwitchesNone));
    assert.equal(emptyHtml.includes(t.modelSwitchesUnknown), false);

    const unknownHtml = renderToStaticMarkup(
      React.createElement(ModelSwitchHistory, {source: {modelSwitches: null}, t, locale})
    );
    assert.ok(unknownHtml.includes('data-model-switches-status="unknown"'));
    assert.ok(unknownHtml.includes('data-model-switches-empty="unknown"'));
    assert.ok(unknownHtml.includes(t.modelSwitchesUnknown));

    const missingHtml = renderToStaticMarkup(
      React.createElement(ModelSwitchHistory, {source: {}, t, locale})
    );
    assert.ok(missingHtml.includes('data-model-switches-status="unknown"'));
    assert.ok(missingHtml.includes(t.modelSwitchesUnknown));
  }
});

test('modelSwitchesHistory: screens and drawers use ModelSwitchHistory + ModelTag; docs cover contract', () => {
  const history = readSource('src/screens/HistoryOpsScreen.tsx');
  assert.ok(history.includes("from '../components/ModelSwitchHistory.tsx'"));
  assert.ok(history.includes('<ModelSwitchHistory'));
  assert.ok(history.includes("from '../components/ModelTag.tsx'"));
  assert.ok(history.includes('<ModelTag'));
  assert.ok(history.includes('getModelSwitchSummary'));
  assert.ok(history.includes('t.modelSwitchesCount'));

  for (const file of [
    'src/components/SessionDetailDrawer.tsx',
    'src/components/CardDetailDrawer.tsx',
  ]) {
    const src = readSource(file);
    assert.ok(src.includes("from './ModelSwitchHistory.tsx'"), `${file} must import ModelSwitchHistory`);
    assert.ok(src.includes('<ModelSwitchHistory'), `${file} must render ModelSwitchHistory`);
    assert.ok(src.includes('<ModelTag'), `${file} keeps ModelTag`);
  }
  assert.ok(readSource('src/components/SessionDetailDrawer.tsx').includes('source={session}'));
  assert.ok(readSource('src/components/CardDetailDrawer.tsx').includes('source={card}'));

  const types = readSource('src/types/snapshot.ts');
  assert.ok(/interface HistoricalSessionRecord[\s\S]*?modelSwitches\?: ModelSwitchEvent\[\] \| null;/.test(types));

  const docs = readSource('docs/data-contract.md', REPO_ROOT);
  assert.ok(docs.includes('modelSwitches'));
  assert.ok(docs.includes('Unknown'));
  assert.ok(docs.includes('__unknown__'));

  const translations = readSource('src/i18n/translations.ts');
  for (const key of [
    'modelSwitchesTitle',
    'modelSwitchesNone',
    'modelSwitchesUnknown',
    'modelSwitchesCount',
  ]) {
    assert.ok(translations.includes(`${key}: string;`), `missing TranslationDict key ${key}`);
    assert.ok(translations.includes(`${key}:`), `missing translation value ${key}`);
  }
  assert.deepEqual(
    Object.keys(TRANSLATIONS.he).sort(),
    Object.keys(TRANSLATIONS.en).sort()
  );
});
