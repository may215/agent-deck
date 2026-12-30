import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import type {DeckCard} from '../src/types/snapshot.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {ModelTag, getModelLabel} from '../src/components/ModelTag.tsx';
import {UNKNOWN_MODEL_KEY, buildModelBreakdown} from '../src/lib/modelBreakdown.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

function makeCard(overrides: Partial<DeckCard> = {}): DeckCard {
  return {
    id: 'card-1',
    title: 'Card',
    status: 'running',
    project: 'proj',
    agent: 'builder',
    model: null,
    startedAt: null,
    elapsedMinutes: null,
    lastActivity: null,
    tokens: null,
    costUsd: null,
    budget: null,
    currentStep: null,
    stopCondition: null,
    decisionPrompt: null,
    sessionId: null,
    reportText: null,
    verification: null,
    ...overrides,
  };
}

test('modelTagUi: known model + variant renders visible tag in he and en', () => {
  for (const locale of ['he', 'en'] as const) {
    const html = renderToStaticMarkup(
      React.createElement(ModelTag, {
        model: 'alibaba/deepseek-v4.1',
        variant: 'high',
        t: TRANSLATIONS[locale],
      })
    );
    assert.ok(html.includes('data-model-tag'));
    assert.equal(html.includes('data-model-unknown'), false);
    assert.ok(html.includes('alibaba/deepseek-v4.1'));
    assert.ok(html.includes('high'));
    assert.equal(html.includes('—'), false);
  }
});

test('modelTagUi: missing/empty/whitespace model renders localized Unknown, never —', () => {
  const cases: Array<string | null | undefined> = [null, undefined, '', '   '];
  for (const locale of ['he', 'en'] as const) {
    const t = TRANSLATIONS[locale];
    for (const model of cases) {
      const html = renderToStaticMarkup(
        React.createElement(ModelTag, {model, t})
      );
      assert.ok(html.includes('data-model-tag'));
      assert.ok(html.includes('data-model-unknown="true"'));
      assert.ok(html.includes(t.modelUnknown));
      assert.ok(html.includes(t.modelUnknownNoSource));
      assert.equal(html.includes('—'), false);
      assert.equal(html.includes('null'), false);
      assert.equal(html.includes('undefined'), false);
    }
  }
  assert.ok(renderToStaticMarkup(
    React.createElement(ModelTag, {model: null, t: TRANSLATIONS.he})
  ).includes('לא ידוע'));
  assert.ok(renderToStaticMarkup(
    React.createElement(ModelTag, {model: '', t: TRANSLATIONS.en})
  ).includes('Unknown'));
});

test('modelTagUi: buildModelBreakdown unknown row maps to localized unknown label', () => {
  const cards: DeckCard[] = [
    makeCard({id: 'known', model: 'openai/gpt-5', costUsd: 1.25}),
    makeCard({id: 'missing', model: null, costUsd: 0.5}),
    makeCard({id: 'blank', model: '  ', costUsd: 0.25}),
  ];
  const rows = buildModelBreakdown(cards);
  assert.equal(rows.length, 2);
  const unknown = rows.find((r) => r.key === UNKNOWN_MODEL_KEY);
  assert.ok(unknown);
  assert.equal(unknown.isUnknown, true);
  assert.equal(unknown.model, null);
  assert.equal(unknown.cardCount, 2);
  assert.equal(getModelLabel(unknown.model, TRANSLATIONS.he), 'לא ידוע');
  assert.equal(getModelLabel(unknown.model, TRANSLATIONS.en), 'Unknown');
  assert.equal(getModelLabel(' openai/gpt-5 ', TRANSLATIONS.en), 'openai/gpt-5');
  const unknownHtml = renderToStaticMarkup(
    React.createElement(ModelTag, {model: unknown.model, t: TRANSLATIONS.he})
  );
  assert.ok(unknownHtml.includes('data-model-unknown="true"'));
  assert.ok(unknownHtml.includes('לא ידוע'));
  assert.equal(unknownHtml.includes('—'), false);
});

test('modelTagUi: sessions, queue, overview and drawers render model via ModelTag', () => {
  const surfaces: Array<{file: string; forbidden: string[]}> = [
    {file: 'src/screens/SessionsScreen.tsx', forbidden: ['formatMissing(session.model)']},
    {file: 'src/screens/QueueBoardScreen.tsx', forbidden: ['formatMissing(card.model)']},
    {
      file: 'src/screens/OverviewScreen.tsx',
      forbidden: [
        'formatMissing(runningCard.model)',
        'formatMissing(unverifiedCard.model)',
        'formatMissing(card.model)',
      ],
    },
    {file: 'src/components/SessionDetailDrawer.tsx', forbidden: ['formatMissing(session.model)']},
    {file: 'src/components/CardDetailDrawer.tsx', forbidden: ['formatMissing(card.model)']},
  ];
  for (const surface of surfaces) {
    const src = readSource(surface.file);
    assert.ok(src.includes("from '../components/ModelTag.tsx'") || src.includes("from './ModelTag.tsx'"), `${surface.file} must import ModelTag`);
    assert.ok(src.includes('<ModelTag'), `${surface.file} must render ModelTag`);
    for (const forbidden of surface.forbidden) {
      assert.equal(src.includes(forbidden), false, `${surface.file} must not use ${forbidden}`);
    }
  }
  const sessions = readSource('src/screens/SessionsScreen.tsx');
  assert.ok(sessions.includes('variant={session.modelVariant}'));
  const sessionDrawer = readSource('src/components/SessionDetailDrawer.tsx');
  assert.ok(sessionDrawer.includes('variant={session.modelVariant}'));
});

test('modelTagUi: tokens screen uses buildModelBreakdown, unknown filter and share columns', () => {
  const src = readSource('src/screens/TokensCostScreen.tsx');
  assert.ok(src.includes('buildModelBreakdown(cardRows.map((r) => r.card))'));
  assert.ok(src.includes("from '../lib/modelBreakdown.ts'"));
  assert.ok(src.includes('UNKNOWN_MODEL_KEY'));
  assert.ok(src.includes('t.filterUnknownModel'));
  assert.ok(src.includes('t.colTokenShare'));
  assert.ok(src.includes('t.colCostShare'));
  assert.ok(src.includes('<ModelTag'));
  assert.equal(src.includes('formatMissing(c.model)'), false);
  assert.equal(src.includes('formatMissing(s.model)'), false);
});

test('modelTagUi: metrics modelMix uses buildModelBreakdown and renders localized unknown', () => {
  const analytics = readSource('src/lib/metricsAnalytics.ts');
  assert.ok(analytics.includes("from './modelBreakdown.ts'"));
  assert.ok(analytics.includes('buildModelBreakdown(cardRows.map((row) => row.card))'));
  assert.ok(analytics.includes('isUnknown: row.isUnknown'));
  assert.ok(analytics.includes('isUnknown: boolean'));
  const metrics = readSource('src/screens/MetricsGraphsScreen.tsx');
  assert.ok(metrics.includes('t.modelUnknown'));
  assert.ok(metrics.includes('isUnknown: r.isUnknown'));
  const translations = readSource('src/i18n/translations.ts');
  for (const key of [
    'modelUnknown',
    'modelUnknownNoSource',
    'filterUnknownModel',
    'colTokenShare',
    'colCostShare',
  ]) {
    assert.ok(translations.includes(`${key}: string;`), `missing TranslationDict key ${key}`);
  }
  assert.ok(translations.includes("modelUnknown: 'לא ידוע'"));
  assert.ok(translations.includes("modelUnknown: 'Unknown'"));
});
