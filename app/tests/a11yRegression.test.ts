import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { StatusCapsule } from '../src/components/GlassPrimitives.tsx';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

test('a11y regression: active inbox nav badge uses AA-contrast background instead of white/25', () => {
  const shell = readSource('src/components/AppShell.tsx');
  assert.equal(shell.includes("'bg-white/25 text-white'"), false);
  assert.ok(shell.includes("'bg-indigo-800 text-white'"));
});

test('a11y regression: queue board column sections expose h2 headings before card h3 titles', () => {
  const board = readSource('src/screens/QueueBoardScreen.tsx');
  assert.ok(board.includes('<h2 className="sr-only">{meta.title}</h2>'));
  assert.ok(board.includes('<h2 className="sr-only">{t.failuresColumnTitle}</h2>'));
});

test('layout regression: long English column labels wrap instead of overlapping their counts', () => {
  const board = readSource('src/screens/QueueBoardScreen.tsx');
  assert.ok(board.includes('<StatusCapsule tone={meta.tone} label={meta.title} stale={isStale} wrap />'));
  const html = renderToStaticMarkup(
    React.createElement(StatusCapsule, { tone: 'parked', label: 'Parked (needs decision)', wrap: true })
  );
  assert.ok(html.includes('whitespace-normal'));
  assert.ok(html.includes('min-w-0'));
  assert.equal(html.includes('whitespace-nowrap'), false);
});

test('a11y regression: horizontally scrollable regions are keyboard focusable', () => {
  const control = readSource('src/screens/ControlMcpScreen.tsx');
  assert.match(control, /<pre\s+dir="ltr"\s+tabIndex=\{0\}/);
  const metrics = readSource('src/screens/MetricsGraphsScreen.tsx');
  assert.ok(metrics.includes('className="mt-2 overflow-x-auto" tabIndex={0}'));
  assert.ok(metrics.includes('className="overflow-x-auto" tabIndex={0}'));
  const settings = readSource('src/screens/SettingsScreen.tsx');
  assert.ok(settings.includes('className="overflow-x-auto" tabIndex={0}'));
});

test('a11y regression: settings preview badge picks readable text instead of fixed white', () => {
  const settings = readSource('src/screens/SettingsScreen.tsx');
  assert.ok(settings.includes('readableTextOnColor(activeEditPalette.accentHex)'));
  assert.equal(settings.includes('font-bold text-white shrink-0'), false);
});
