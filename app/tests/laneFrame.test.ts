import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {applyCollectorSnapshot} from '../src/lib/collectorAdapter.ts';
import {QueueBoardScreen} from '../src/screens/QueueBoardScreen.tsx';
import {CardDetailDrawer} from '../src/components/CardDetailDrawer.tsx';
import {CommandPalette} from '../src/components/CommandPalette.tsx';
import {TokensCostScreen} from '../src/screens/TokensCostScreen.tsx';
import {NeedsMeInboxScreen} from '../src/screens/NeedsMeInboxScreen.tsx';
import {LaneBadge, LaneLegend} from '../src/components/LaneFrame.tsx';
import {
  LANE_PALETTE,
  LANE_VISUAL_ORDER,
  getLaneFrameClass,
  getLaneVisualKind,
} from '../src/lib/laneVisuals.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import type {CardFailure, DeckCard} from '../src/types/snapshot.ts';
import type {EnrichedInboxItem} from '../src/lib/needsMeInbox.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');
const SAMPLED_AT = '2026-12-31T12:00:00.000Z';

function collectorWith(cards: Array<Record<string, unknown>>, failures: Array<Record<string, unknown>> = []) {
  return {
    contractVersion: '1.0.0',
    collectorVersion: '1.4.0',
    sampledAt: SAMPLED_AT,
    stale: false,
    host: {queueDir: '/q', stopPresent: false, opencodeVersion: '2.6.7', status: null, reportCount: 0},
    queue: {counts: {waiting: 0, running: 0, parked: 0, doneToday: 0, totalToday: cards.length}, cards},
    failures,
    alerts: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 0},
  };
}

function makeCard(
  id: string,
  status: DeckCard['status'],
  lane: unknown,
  overrides: Partial<DeckCard> = {}
): DeckCard {
  const base = {
    ...(MOCK_SNAPSHOT.cards[0] as DeckCard),
    id,
    title: `Card ${id}`,
    status,
    lane: lane as DeckCard['lane'],
    ...overrides,
  };
  return base;
}

function deckWith(cards: DeckCard[]): typeof MOCK_SNAPSHOT {
  const snap = applyCollectorSnapshot(structuredClone(MOCK_SNAPSHOT), collectorWith([]));
  snap.cards = cards;
  snap.failures = [];
  snap.alerts = [];
  snap.health = {...snap.health, capturedAt: SAMPLED_AT, stale: false};
  return snap;
}

function tagClassMatches(html: string, kind: string): string[] {
  const re = new RegExp(`<[^>]*data-card-lane-kind="${kind}"[^>]*>`, 'g');
  return html.match(re) ?? [];
}

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

test('lane visuals: only main/side are colored, missing/custom lanes stay neutral unknown', () => {
  assert.equal(getLaneVisualKind('main'), 'main');
  assert.equal(getLaneVisualKind('side'), 'side');
  assert.equal(getLaneVisualKind(null), 'unknown');
  assert.equal(getLaneVisualKind(undefined), 'unknown');
  assert.equal(getLaneVisualKind(''), 'unknown');
  assert.equal(getLaneVisualKind('ops'), 'unknown');
  assert.equal(getLaneFrameClass('main'), 'lane-frame lane-frame-main');
  assert.equal(getLaneFrameClass('side'), 'lane-frame lane-frame-side');
  assert.equal(getLaneFrameClass(null), 'lane-frame lane-frame-unknown');
});

test('lane palette is fixed distinct main/side/unknown and passes WCAG AA in light and dark', () => {
  const css = readSource('src/index.css');
  // CSS custom properties mirror the exported TS palette (light in :root, dark in .dark).
  for (const theme of ['light', 'dark'] as const) {
    for (const kind of LANE_VISUAL_ORDER) {
      const tokens = LANE_PALETTE[kind][theme];
      const frameVar = `--lane-${kind}-frame: ${tokens.frame};`;
      const tagBgVar = `--lane-${kind}-tag-bg: ${tokens.tagBg};`;
      const tagTextVar = `--lane-${kind}-tag-text: ${tokens.tagText};`;
      assert.ok(css.includes(frameVar), `CSS missing ${frameVar}`);
      assert.ok(css.includes(tagBgVar), `CSS missing ${tagBgVar}`);
      assert.ok(css.includes(tagTextVar), `CSS missing ${tagTextVar}`);
      // Frame is a graphical boundary: WCAG 1.4.11 >= 3:1 against the card surface.
      assert.ok(
        contrast(tokens.frame, tokens.surface) >= 3,
        `${kind}/${theme} frame contrast ${contrast(tokens.frame, tokens.surface).toFixed(2)}`
      );
      // Tag text carries the lane name: WCAG 1.4.3 AA >= 4.5:1.
      assert.ok(
        contrast(tokens.tagText, tokens.tagBg) >= 4.5,
        `${kind}/${theme} tag contrast ${contrast(tokens.tagText, tokens.tagBg).toFixed(2)}`
      );
    }
  }
  const lightMain = LANE_PALETTE.main.light.frame;
  const lightSide = LANE_PALETTE.side.light.frame;
  const darkMain = LANE_PALETTE.main.dark.frame;
  const darkSide = LANE_PALETTE.side.dark.frame;
  assert.notEqual(lightMain, lightSide);
  assert.notEqual(darkMain, darkSide);
  assert.notEqual(lightMain, darkMain);
  assert.notEqual(lightSide, darkSide);
  assert.notEqual(LANE_PALETTE.main.light.tagBg, LANE_PALETTE.side.light.tagBg);
  assert.notEqual(LANE_PALETTE.main.dark.tagBg, LANE_PALETTE.side.dark.tagBg);
  // Dark theme overrides every lane token.
  assert.ok(css.includes('.dark {'));
  assert.ok(css.includes('--lane-main-frame: #60a5fa;'));
  assert.ok(css.includes('--lane-side-frame: #c084fc;'));
  assert.ok(css.includes('--lane-unknown-frame: #94a3b8;'));
  // Frame never hides focus, parked state or running state.
  assert.ok(css.includes('.lane-frame:focus-visible'));
  assert.ok(css.includes('outline-offset: 2px'));
  assert.ok(css.includes('.liquid-glass-card.liquid-glass-parked.lane-frame'));
  assert.ok(css.includes('filter: none'));
});

test('queue board: every column card gets a lane frame + text tag for main, side and unknown', () => {
  const statuses: DeckCard['status'][] = ['waiting', 'running', 'parked', 'done'];
  const cards: DeckCard[] = [];
  for (const status of statuses) {
    cards.push(makeCard(`main-${status}`, status, 'main'));
    cards.push(makeCard(`side-${status}`, status, 'side'));
    cards.push(makeCard(`unknown-${status}`, status, undefined));
  }
  cards.push(makeCard('custom-lane-waiting', 'waiting', 'ops'));
  const snap = deckWith(cards);
  snap.failures = [
    {
      id: 'f-main', cardId: 'f-main', title: 'Failed main card', lane: 'main', kind: 'failed',
      reason: 'tests', source: 'outbox', occurredAt: SAMPLED_AT,
    },
    {
      id: 'f-side', cardId: 'f-side', title: 'Failed side card', lane: 'side', kind: 'failed',
      reason: 'tests', source: 'outbox', occurredAt: SAMPLED_AT,
    },
    {
      id: 'f-unknown', cardId: 'f-unknown', title: 'Failed unknown card', lane: null, kind: 'failed',
      reason: 'tests', source: 'outbox', occurredAt: SAMPLED_AT,
    },
  ] as CardFailure[];

  const heHtml = renderToStaticMarkup(
    React.createElement(QueueBoardScreen, {
      snapshot: snap,
      locale: 'he',
      animationsPaused: false,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      t: TRANSLATIONS.he,
    })
  );

  // Legend visible on the board with swatch + text for each lane color.
  assert.ok(heHtml.includes('data-lane-legend="true"'));
  assert.ok(heHtml.includes(TRANSLATIONS.he.laneLegendTitle));
  for (const kind of LANE_VISUAL_ORDER) {
    assert.ok(heHtml.includes(`data-lane-legend-item="${kind}"`), `legend missing ${kind}`);
  }
  assert.ok(heHtml.includes('lane-swatch'));

  // Every lane gets its own tag text in every column (4 board statuses + failures column).
  for (const kind of ['main', 'side', 'unknown']) {
    const tags = tagClassMatches(heHtml, kind);
    assert.ok(tags.length >= 4, `${kind} should appear in all board columns`);
    for (const tag of tags) {
      assert.ok(
        tag.includes(`lane-frame-${kind}`) || tag.includes(`lane-frame lane-frame-${kind}`),
        `${kind} tag should use the ${kind} frame palette: ${tag}`
      );
    }
  }
  const mainButtons = heHtml.match(/<button[^>]*data-card-lane-kind="main"[^>]*>/g) ?? [];
  assert.equal(mainButtons.length, 4, '4 main cards across waiting/running/parked/done');
  for (const btn of mainButtons) {
    assert.ok(btn.includes('lane-frame lane-frame-main'), `main button missing frame: ${btn}`);
  }
  const sideButtons = heHtml.match(/<button[^>]*data-card-lane-kind="side"[^>]*>/g) ?? [];
  assert.equal(sideButtons.length, 4, '4 side cards across waiting/running/parked/done');
  for (const btn of sideButtons) {
    assert.ok(btn.includes('lane-frame lane-frame-side'), `side button missing frame: ${btn}`);
  }
  const unknownButtons =
    heHtml.match(/<button[^>]*data-card-lane-kind="unknown"[^>]*>/g) ?? [];
  // 4 missing-lane cards + 1 custom-lane card (not guessed as main/side).
  assert.equal(unknownButtons.length, 5);
  for (const btn of unknownButtons) {
    assert.ok(btn.includes('lane-frame lane-frame-unknown'));
    assert.equal(btn.includes('lane-frame-main'), false);
    assert.equal(btn.includes('lane-frame-side'), false);
  }
  // Failure column cards carry frame + tag too (including explicit unknown).
  const failureFrames = heHtml.match(/<div[^>]*data-card-lane-kind="(main|side|unknown)"[^>]*>/g) ?? [];
  assert.ok(failureFrames.some((el) => el.includes('data-card-lane-kind="main"') && el.includes('lane-frame-main')));
  assert.ok(failureFrames.some((el) => el.includes('data-card-lane-kind="side"') && el.includes('lane-frame-side')));
  assert.ok(failureFrames.some((el) => el.includes('data-card-lane-kind="unknown"') && el.includes('lane-frame-unknown')));

  // Visible Hebrew tag texts: ראשי / צד / לא ידוע.
  assert.ok(heHtml.includes('data-lane-tag-label="main"'));
  assert.ok(heHtml.includes('>ראשי<'));
  assert.ok(heHtml.includes('>צד<'));
  assert.ok(heHtml.includes('>לא ידוע<'));

  // Frame keeps state classes (running/parked) and focus offset intact.
  const runningMain = mainButtons.find((b) => b.includes('liquid-glass-running'));
  assert.ok(runningMain, 'running main card should keep its running class');
  assert.ok(runningMain?.includes('focus-visible:outline-offset-2'));
  const parkedMain = mainButtons.find((b) => b.includes('liquid-glass-parked'));
  assert.ok(parkedMain, 'parked main card should keep its parked class');

  const enHtml = renderToStaticMarkup(
    React.createElement(QueueBoardScreen, {
      snapshot: snap,
      locale: 'en',
      animationsPaused: true,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      t: TRANSLATIONS.en,
    })
  );
  assert.ok(enHtml.includes('>Main<'));
  assert.ok(enHtml.includes('>Side<'));
  assert.ok(enHtml.includes('>Unknown<'));
  assert.ok(enHtml.includes('Lane legend'));
});

test('board legend and card badges render in both locales; unknown tag never guesses', () => {
  for (const locale of ['he', 'en'] as const) {
    const t = TRANSLATIONS[locale];
    const legend = renderToStaticMarkup(React.createElement(LaneLegend, {t}));
    assert.ok(legend.includes('data-lane-legend="true"'));
    assert.ok(legend.includes(t.laneTagMain));
    assert.ok(legend.includes(t.laneTagSide));
    assert.ok(legend.includes(t.laneTagUnknown));

    const unknown = renderToStaticMarkup(React.createElement(LaneBadge, {lane: null, t}));
    assert.ok(unknown.includes('data-lane-tag="unknown"'));
    assert.ok(unknown.includes('lane-frame-unknown'));
    assert.ok(unknown.includes(t.laneTagUnknown));
    assert.equal(unknown.includes('lane-frame-main'), false);
    assert.equal(unknown.includes('lane-frame-side'), false);

    const custom = renderToStaticMarkup(React.createElement(LaneBadge, {lane: 'ops', t}));
    assert.ok(custom.includes('data-lane-tag="unknown"'));
    assert.ok(custom.includes(t.laneTagUnknown));
  }
});

test('card detail, search, list and needs-me views keep the same lane frame + tag', () => {
  const mainCard = makeCard('detail-main', 'running', 'main');
  const sideCard = makeCard('detail-side', 'parked', 'side', {lane: 'side'});
  const unknownCard = makeCard('detail-unknown', 'done', undefined);

  for (const card of [mainCard, sideCard, unknownCard]) {
    const kind = getLaneVisualKind(card.lane);
    const html = renderToStaticMarkup(
      React.createElement(CardDetailDrawer, {
        card,
        stale: false,
        onClose: () => {},
        onCopy: () => {},
        t: TRANSLATIONS.he,
      })
    );
    const aside = html.match(/<aside[^>]*data-card-lane-kind="[^"]+"[^>]*>/)?.[0] ?? '';
    assert.ok(aside.includes(`lane-frame lane-frame-${kind}`), `drawer ${kind} frame`);
    assert.ok(html.includes(`data-lane-tag-label="${kind}"`));
    const tagKey = ({main: 'laneTagMain', side: 'laneTagSide', unknown: 'laneTagUnknown'} as const)[
      kind as 'main' | 'side' | 'unknown'
    ];
    assert.ok(html.includes(TRANSLATIONS.he[tagKey]));
  }

  // Search palette (CommandPalette): card results carry frame + lane tag.
  const snap = deckWith([mainCard, sideCard, unknownCard]);
  const palette = renderToStaticMarkup(
    React.createElement(CommandPalette, {
      open: true,
      onClose: () => {},
      snapshot: snap,
      theme: 'light',
      simulateLive: false,
      onSelectScreen: () => {},
      onSelectCard: () => {},
      onSelectSession: () => {},
      onToggleTheme: () => {},
      onToggleLocale: () => {},
      onToggleSimulateLive: () => {},
      t: TRANSLATIONS.he,
    })
  );
  for (const kind of ['main', 'side', 'unknown']) {
    assert.ok(palette.includes(`data-card-lane-kind="${kind}"`), `palette missing ${kind} card`);
    assert.ok(palette.includes(`lane-frame lane-frame-${kind} lane-search-item`));
    assert.ok(palette.includes(`data-lane-tag-label="${kind}"`));
  }
  assert.ok(palette.includes('data-selected="true"'));

  // List view (TokensCostScreen card table rows).
  const list = renderToStaticMarkup(
    React.createElement(TokensCostScreen, {
      snapshot: snap,
      locale: 'he',
      animationsPaused: true,
      reducedMotion: true,
      reducedQuality: true,
      onSelectCard: () => {},
      onSelectSession: () => {},
      onNotify: () => {},
      t: TRANSLATIONS.he,
    })
  );
  for (const kind of ['main', 'side', 'unknown']) {
    const rows = list.match(new RegExp(`<tr[^>]*data-card-lane-kind="${kind}"[^>]*>`, 'g')) ?? [];
    assert.ok(rows.length >= 1, `list missing ${kind} row`);
    assert.ok(rows[0]?.includes(`lane-frame lane-frame-${kind}`));
    assert.ok(list.includes(`data-lane-tag-label="${kind}"`));
  }

  // Needs-Me inbox ("needs me" column): lane items carry frame + tag.
  const inboxItems: EnrichedInboxItem[] = [
    {
      id: 'inbox-main', category: 'question', severity: 'warning',
      titleEn: 'Main question', titleHe: 'שאלה ראשית', detailEn: 'Main detail', detailHe: 'פירוט ראשי',
      ageMinutes: 2, project: 'agent-deck', agent: 'builder', cardId: mainCard.id, sessionId: null,
      sourceKind: 'snapshot', lane: 'main', isSeen: false, isSnoozed: false, snoozedUntilMs: null,
    },
    {
      id: 'inbox-side', category: 'question', severity: 'warning',
      titleEn: 'Side question', titleHe: 'שאלה צדית', detailEn: 'Side detail', detailHe: 'פירוט צדי',
      ageMinutes: 2, project: 'agent-deck', agent: 'builder', cardId: sideCard.id, sessionId: null,
      sourceKind: 'snapshot', lane: 'side', isSeen: false, isSnoozed: false, snoozedUntilMs: null,
    },
    {
      id: 'inbox-unknown', category: 'error', severity: 'info',
      titleEn: 'Unknown item', titleHe: 'פריט לא ידוע', detailEn: 'No lane detail', detailHe: 'אין מסלול',
      ageMinutes: 2, project: null, agent: null, cardId: null, sessionId: null,
      sourceKind: 'derived-health', lane: null, isSeen: false, isSnoozed: false, snoozedUntilMs: null,
    },
  ];
  const inbox = renderToStaticMarkup(
    React.createElement(NeedsMeInboxScreen, {
      snapshot: snap,
      locale: 'he',
      items: inboxItems,
      previewConditions: {previewStopFile: false, previewQueueEmpty: false},
      onTogglePreviewCondition: () => {},
      onMarkSeen: () => {},
      onSnooze: () => {},
      onClearLocalState: () => {},
      onOpenCard: () => {},
      onOpenSession: () => {},
      onOpenReport: () => {},
      onNotify: () => {},
      t: TRANSLATIONS.he,
    })
  );
  for (const kind of ['main', 'side', 'unknown']) {
    const cards = inbox.match(new RegExp(`<div[^>]*data-card-lane-kind="${kind}"[^>]*>`, 'g')) ?? [];
    assert.ok(cards.length >= 1, `inbox missing ${kind}`);
    assert.ok(cards[0]?.includes(`lane-frame lane-frame-${kind}`));
  }
  assert.ok(inbox.includes('>ראשי<'));
  assert.ok(inbox.includes('>צד<'));
  assert.ok(inbox.includes('>לא ידוע<'));
});

test('board/search/list sources wire LaneBadge everywhere and keep existing lane filter options', () => {
  const board = readSource('src/screens/QueueBoardScreen.tsx');
  assert.ok(board.includes('<LaneLegend t={t} />'));
  assert.ok(board.includes('<LaneBadge lane={card.lane} t={t} />'));
  assert.ok(board.includes('<LaneBadge lane={failure.lane} t={t} />'));
  assert.ok(board.includes('getLaneFrameClass(card.lane)'));
  assert.ok(board.includes('getLaneFilterOptions'));
  const tokens = readSource('src/screens/TokensCostScreen.tsx');
  assert.ok(tokens.includes('getLaneFrameClass(c.lane)'));
  assert.ok(tokens.includes('<LaneBadge lane={c.lane} t={t} />'));
  const palette = readSource('src/components/CommandPalette.tsx');
  assert.ok(palette.includes('lane-search-item'));
  assert.ok(palette.includes('<LaneBadge lane={item.lane} t={t} />'));
  const drawer = readSource('src/components/CardDetailDrawer.tsx');
  assert.ok(drawer.includes('getLaneFrameClass(card.lane)'));
  const reportDrawer = readSource('src/components/ReportDetailDrawer.tsx');
  assert.ok(reportDrawer.includes('getLaneFrameClass(card.lane)'));
  assert.ok(reportDrawer.includes('<LaneBadge lane={card.lane} t={t} />'));
  const inbox = readSource('src/screens/NeedsMeInboxScreen.tsx');
  assert.ok(inbox.includes('getLaneFrameClass(itemLane)'));
  const overview = readSource('src/screens/OverviewScreen.tsx');
  assert.ok(overview.includes('getLaneFrameClass(runningCard.lane)'));
  assert.ok(overview.includes('<LaneBadge lane={runningCard.lane} t={t} />'));
});
