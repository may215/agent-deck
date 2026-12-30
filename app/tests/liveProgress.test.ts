import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MOCK_SNAPSHOT} from '../src/data/mockSnapshot.ts';
import {
  applyStreamSnapshotPayload,
  buildStreamUrl,
  createInitialLiveStreamState,
  createSseParser,
  mergeProgressEvents,
  parseHeartbeatMessage,
  parseProgressMessage,
  parseSse,
  reduceLiveStream,
} from '../src/data/liveStream.ts';
import {TRANSLATIONS} from '../src/i18n/translations.ts';
import {
  applyCollectorSnapshot,
  mapBridgeHeartbeat,
  mapProgressEvent,
  mapProgressEvents,
} from '../src/lib/collectorAdapter.ts';
import {
  OverviewScreen,
  getProgressEventTypeLabel,
} from '../src/screens/OverviewScreen.tsx';
import type {AgentDeckSnapshot, ProgressEvent} from '../src/types/snapshot.ts';

const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readSource = (rel: string) => fs.readFileSync(path.join(APP_ROOT, rel), 'utf8');

function makeEvent(overrides: Partial<ProgressEvent> & Pick<ProgressEvent, 'id' | 'seq' | 'type'>): ProgressEvent {
  return {
    at: '2026-12-30T10:00:00.000Z',
    lane: 'main',
    cardId: null,
    state: null,
    reason: null,
    classification: null,
    resolution: null,
    waitedMs: null,
    blockedBy: null,
    scope: null,
    project: null,
    ...overrides,
  };
}

function collectorPayload(overrides: Record<string, unknown> = {}) {
  return {
    contractVersion: '1.0.0',
    collectorVersion: '1.2.0',
    sampledAt: '2026-12-30T15:10:00.000Z',
    stale: false,
    host: {queueDir: '/q', stopPresent: false, opencodeVersion: '2.4.4', status: null, reportCount: 2},
    queue: {
      counts: {waiting: 0, running: 1, parked: 0, doneToday: 1, totalToday: 2},
      cards: [],
    },
    alerts: [],
    totals: {tokensToday: 0, costTodayUsd: 0, completedToday: 1},
    progressEvents: [
      {id: 'evt_1', seq: 1, type: 'card_started', at: '2026-12-30T15:09:00.000Z', lane: 'main', cardId: 'card-1'},
      {id: 'evt_2', seq: 2, type: 'card_done', at: '2026-12-30T15:09:30.000Z', lane: 'main', cardId: 'card-1', state: 'done'},
    ],
    bridgeHeartbeat: {at: '2026-12-30T15:09:55.000Z', ageSec: 5, alive: true, intervalMs: 15000, lanes: ['main', 'side']},
    ...overrides,
  };
}

test('live sse parser handles chunked frames, comments, multi-line data and CRLF', () => {
  const parser = createSseParser();
  const first = [
    parser.push('event: snapshot\nda'),
    parser.push('ta: {"sampledAt":"2026-12-30T15:10:00.000Z"}\n\n'),
    parser.push(': heartbeat 2026-12-30T15:10:01.000Z\r\n\r\n'),
    parser.push('event: progress\nid: evt_7\ndata: {"event":{"id":"evt_7","seq":7,"type":"card_done"}}\n'),
  ].flat();
  const rest = [...parser.push('\n'), ...parser.flush()];

  assert.equal(first.length, 2);
  assert.deepEqual(first[0], {
    kind: 'event',
    event: 'snapshot',
    data: '{"sampledAt":"2026-12-30T15:10:00.000Z"}',
    id: null,
  });
  assert.deepEqual(first[1], {kind: 'comment', comment: 'heartbeat 2026-12-30T15:10:01.000Z'});
  assert.equal(rest.length, 1);
  assert.equal(rest[0].kind, 'event');
  if (rest[0].kind === 'event') {
    assert.equal(rest[0].event, 'progress');
    assert.equal(rest[0].id, 'evt_7');
  }

  const multi = parseSse('event: progress\ndata: line1\ndata: line2\n\n');
  assert.equal(multi.length, 1);
  if (multi[0].kind === 'event') assert.equal(multi[0].data, 'line1\nline2');
});

test('live progress message parser ignores malformed data and unknown event types', () => {
  const wrapped = parseProgressMessage({
    kind: 'event',
    event: 'progress',
    data: JSON.stringify({event: {id: 'evt_3', seq: 3, type: 'card_failed', lane: 'side', cardId: 'card-9', reason: 'tests failed'}}),
    id: 'evt_3',
  });
  assert.ok(wrapped);
  assert.equal(wrapped.id, 'evt_3');
  assert.equal(wrapped.type, 'card_failed');
  assert.equal(wrapped.lane, 'side');
  assert.equal(wrapped.reason, 'tests failed');

  const bare = parseProgressMessage({
    kind: 'event',
    event: 'progress',
    data: JSON.stringify({id: 'evt_4', seq: 4, type: 'card_stuck'}),
    id: null,
  });
  assert.equal(bare?.type, 'card_stuck');

  // Error/edge: malformed JSON, unknown type, missing seq, wrong event name -> null.
  assert.equal(parseProgressMessage({kind: 'event', event: 'progress', data: '{not json', id: null}), null);
  assert.equal(
    parseProgressMessage({kind: 'event', event: 'progress', data: JSON.stringify({event: {id: 'evt_5', seq: 5, type: 'mystery'}}), id: null}),
    null
  );
  assert.equal(
    parseProgressMessage({kind: 'event', event: 'progress', data: JSON.stringify({event: {id: 'evt_6', type: 'card_done'}}), id: null}),
    null
  );
  assert.equal(parseProgressMessage({kind: 'event', event: 'snapshot', data: '{}', id: null}), null);
  assert.equal(parseProgressMessage({kind: 'comment', comment: 'heartbeat'}), null);
});

test('heartbeat detection never creates progress events', () => {
  assert.equal(
    parseHeartbeatMessage({kind: 'comment', comment: 'heartbeat 2026-12-30T15:10:01.000Z'}),
    '2026-12-30T15:10:01.000Z'
  );
  assert.equal(parseHeartbeatMessage({kind: 'comment', comment: 'just a comment'}), null);
  assert.equal(
    parseHeartbeatMessage({kind: 'event', event: 'heartbeat', data: '{"at":"2026-12-30T15:10:05.000Z"}', id: null}),
    '2026-12-30T15:10:05.000Z'
  );
  assert.equal(parseHeartbeatMessage({kind: 'event', event: 'heartbeat', data: '', id: null}), 'heartbeat');
  assert.equal(parseHeartbeatMessage({kind: 'event', event: 'progress', data: '{}', id: null}), null);

  let state = createInitialLiveStreamState();
  state = reduceLiveStream(state, {type: 'open'});
  state = reduceLiveStream(state, {type: 'heartbeat', at: '2026-12-30T15:10:01.000Z'});
  assert.equal(state.lastHeartbeatAt, '2026-12-30T15:10:01.000Z');
  assert.equal(state.events.length, 0, 'heartbeat must not create fake events');
});

test('mergeProgressEvents dedupes by id, preserves order and caps newest', () => {
  const a = makeEvent({id: 'evt_1', seq: 1, type: 'card_started'});
  const b = makeEvent({id: 'evt_2', seq: 2, type: 'card_done'});
  const c = makeEvent({id: 'evt_3', seq: 3, type: 'card_failed'});
  const merged = mergeProgressEvents([a, b], [b, c, a]);
  assert.deepEqual(merged.map((e) => e.id), ['evt_1', 'evt_2', 'evt_3']);
  const capped = mergeProgressEvents([a, b], [c], 2);
  assert.deepEqual(capped.map((e) => e.id), ['evt_2', 'evt_3']);
});

test('live stream reducer: reconnect resync, dedupe, open/error phases and snapshot resync', () => {
  let state = createInitialLiveStreamState();
  state = reduceLiveStream(state, {type: 'connect'});
  assert.equal(state.phase, 'connecting');

  state = reduceLiveStream(state, {type: 'open'});
  assert.equal(state.phase, 'live');
  assert.equal(state.snapshotRefreshDue, true, 'open requests a snapshot resync');

  const evtDone = makeEvent({id: 'evt_10', seq: 10, type: 'card_done'});
  const evtFailed = makeEvent({id: 'evt_11', seq: 11, type: 'card_failed', reason: 'exit 1'});
  state = reduceLiveStream(state, {type: 'progress', payload: evtDone});
  state = reduceLiveStream(state, {type: 'progress', payload: evtDone});
  state = reduceLiveStream(state, {type: 'progress', payload: evtFailed});
  assert.deepEqual(state.events.map((e) => e.id), ['evt_10', 'evt_11']);
  assert.equal(state.lastSeq, 11);
  assert.equal(state.snapshotRefreshDue, true);

  state = reduceLiveStream(state, {type: 'snapshot', events: [evtDone, evtFailed, makeEvent({id: 'evt_12', seq: 12, type: 'card_stuck'})]});
  assert.equal(state.snapshotRefreshDue, false);
  assert.deepEqual(state.events.map((e) => e.id), ['evt_10', 'evt_11', 'evt_12']);

  // Dropped connection -> reconnecting; native reconnect -> open triggers resync;
  // replayed event already seen is ignored (no duplicate row).
  state = reduceLiveStream(state, {type: 'error'});
  assert.equal(state.phase, 'reconnecting');
  state = reduceLiveStream(state, {type: 'open'});
  assert.equal(state.phase, 'live');
  assert.equal(state.snapshotRefreshDue, true);
  const afterReplay = reduceLiveStream(state, {type: 'progress', payload: evtDone});
  assert.equal(afterReplay, state, 'duplicate id must be a no-op');
  assert.equal(state.events.length, 3);

  // Malformed progress payload is ignored safely.
  assert.equal(reduceLiveStream(state, {type: 'progress', payload: {type: 'nope'}}), state);

  // Polled snapshot seeds dedupe log without dropping stream events.
  state = reduceLiveStream(state, {type: 'refresh-requested'});
  assert.equal(state.snapshotRefreshDue, false);
  state = reduceLiveStream(state, {type: 'seed', events: [evtDone, makeEvent({id: 'evt_13', seq: 13, type: 'queue_empty'})]});
  assert.deepEqual(state.events.map((e) => e.id), ['evt_10', 'evt_11', 'evt_12', 'evt_13']);
  assert.equal(state.lastSeq, 13);
});

test('buildStreamUrl appends since only for positive seq', () => {
  assert.equal(buildStreamUrl('/api/stream'), '/api/stream');
  assert.equal(buildStreamUrl('/api/stream', 0), '/api/stream');
  assert.equal(buildStreamUrl('/api/stream', null), '/api/stream');
  assert.equal(buildStreamUrl('/api/stream', 12), '/api/stream?since=12');
  assert.equal(buildStreamUrl('/api/stream?x=1', 3), '/api/stream?x=1&since=3');
});

test('applyStreamSnapshotPayload maps collector payload and ignores malformed payloads', () => {
  const snap = applyStreamSnapshotPayload(JSON.stringify(collectorPayload()));
  assert.ok(snap);
  assert.equal(snap.health.opencodeVersion, '2.4.4');
  assert.deepEqual(snap.progressEvents?.map((e) => e.id), ['evt_1', 'evt_2']);
  assert.equal(snap.progressEvents?.[1].type, 'card_done');
  assert.equal(snap.bridgeHeartbeat?.alive, true);
  assert.equal(snap.bridgeHeartbeat?.ageSec, 5);
  assert.deepEqual(snap.bridgeHeartbeat?.lanes, ['main', 'side']);

  assert.equal(applyStreamSnapshotPayload('{broken'), null);
  assert.equal(applyStreamSnapshotPayload('null'), null);
  assert.equal(applyStreamSnapshotPayload(JSON.stringify({hello: 'world'})), null);
});

test('adapter maps progress events/heartbeat null-safely, dedupes by id, preserves order and clears demo values', () => {
  assert.equal(mapProgressEvent(null), null);
  assert.equal(mapProgressEvent('nope'), null);
  assert.equal(mapProgressEvent({id: 'evt_x', seq: 1, type: 'unknown'}), null);
  assert.equal(mapProgressEvent({id: 'evt_x', seq: 0, type: 'card_done'}), null);
  assert.equal(mapProgressEvent({id: 'evt_x', seq: 'abc', type: 'card_done'}), null);

  const mapped = mapProgressEvent({
    id: 'evt_9',
    seq: 9,
    type: 'card_failed',
    at: '2026-12-30T10:00:00.000Z',
    lane: 'BAD LANE!!',
    cardId: 'card-7',
    state: 'failed',
    reason: 'tests failed',
    classification: 'transient',
    resolution: 'retrying',
    waitedMs: '4500',
    blockedBy: {lane: 'side', cardId: 'card-8'},
    scope: 'lane',
    project: 'proj',
    extra: 'ignored',
  });
  assert.ok(mapped);
  assert.equal(mapped.lane, null);
  assert.equal(mapped.waitedMs, 4500);
  assert.deepEqual(mapped.blockedBy, {lane: 'side', cardId: 'card-8'});

  const events = mapProgressEvents([
    {id: 'evt_2', seq: 2, type: 'card_done'},
    null,
    {id: 'evt_1', seq: 1, type: 'card_started'},
    {id: 'evt_2', seq: 2, type: 'card_done'},
    {id: 'evt_3', seq: 3, type: 'nonsense'},
    {id: 'evt_4', seq: 4, type: 'card_stuck', waitedMs: -5},
  ]);
  assert.deepEqual(events.map((e) => e.id), ['evt_2', 'evt_1', 'evt_4']);
  assert.equal(events[2].waitedMs, null);
  assert.deepEqual(mapProgressEvents(null), []);
  assert.deepEqual(mapProgressEvents('bad'), []);

  assert.equal(mapBridgeHeartbeat(null), null);
  assert.equal(mapBridgeHeartbeat({at: '2026-12-30T10:00:00.000Z', intervalMs: 0, ageSec: 1, alive: true}), null);
  const hb = mapBridgeHeartbeat({at: '2026-12-30T10:00:00.000Z', intervalMs: 15000, ageSec: 12.6, alive: true, lanes: ['main', 'main', 'BAD!']});
  assert.ok(hb);
  assert.equal(hb.ageSec, 13);
  assert.deepEqual(hb.lanes, ['main']);

  // Live snapshot without progress fields clears any demo values (empty log + null heartbeat).
  const demoBase: AgentDeckSnapshot = {
    ...structuredClone(MOCK_SNAPSHOT),
    progressEvents: [makeEvent({id: 'demo_evt', seq: 99, type: 'card_done'})],
    bridgeHeartbeat: {at: '2026-12-30T09:00:00.000Z', ageSec: 1, alive: true, intervalMs: 15000, lanes: ['main']},
  };
  const cleared = applyCollectorSnapshot(demoBase, collectorPayload({progressEvents: null, bridgeHeartbeat: 'bad'}) as any);
  assert.deepEqual(cleared.progressEvents, []);
  assert.equal(cleared.bridgeHeartbeat, null);

  const live = applyCollectorSnapshot(demoBase, collectorPayload() as any);
  assert.deepEqual(live.progressEvents?.map((e) => e.id), ['evt_1', 'evt_2']);
  assert.equal(live.bridgeHeartbeat?.alive, true);
});

function renderOverview(snapshot: AgentDeckSnapshot, locale: 'en' | 'he' = 'en'): string {
  const t = TRANSLATIONS[locale];
  return renderToStaticMarkup(
    React.createElement(OverviewScreen, {
      snapshot,
      locale,
      animationsPaused: false,
      reducedMotion: false,
      reducedQuality: false,
      onSelectCard: () => {},
      onSelectSession: () => {},
      onCopy: () => {},
      t,
    })
  );
}

test('overview renders live progress log with done, failed and stuck events + heartbeat (EN/HE parity)', () => {
  const events = [
    makeEvent({id: 'evt_21', seq: 21, type: 'card_done', cardId: 'card-21', lane: 'main'}),
    makeEvent({id: 'evt_22', seq: 22, type: 'card_failed', cardId: 'card-22', lane: 'side', reason: 'tests failed'}),
    makeEvent({id: 'evt_23', seq: 23, type: 'card_stuck', cardId: 'card-23', lane: 'main', waitedMs: 95000}),
  ];
  const snapshot: AgentDeckSnapshot = {
    ...structuredClone(MOCK_SNAPSHOT),
    progressEvents: events,
    bridgeHeartbeat: {at: '2026-12-30T15:09:55.000Z', ageSec: 7, alive: true, intervalMs: 15000, lanes: ['main']},
  };
  const en = renderOverview(snapshot, 'en');
  assert.ok(en.includes('data-progress-events="true"'));
  assert.ok(en.includes('data-progress-event="evt_21"'));
  assert.ok(en.includes('data-event-type="card_done"'));
  assert.ok(en.includes('data-event-type="card_failed"'));
  assert.ok(en.includes('data-event-type="card_stuck"'));
  assert.ok(en.includes('Progress events'));
  assert.ok(en.includes('Done'));
  assert.ok(en.includes('Failed'));
  assert.ok(en.includes('Stuck'));
  assert.ok(en.includes('card-21'));
  assert.ok(en.includes('card-22'));
  assert.ok(en.includes('tests failed'));
  assert.ok(en.includes('data-bridge-heartbeat="alive"'));
  assert.ok(en.includes('aria-label="Live progress event log"'));
  assert.equal(en.includes('undefined'), false);
  assert.equal(en.includes('NaN'), false);

  const he = renderOverview(snapshot, 'he');
  assert.ok(he.includes('אירועי התקדמות'));
  assert.ok(he.includes('הושלם'));
  assert.ok(he.includes('נכשל'));
  assert.ok(he.includes('תקוע'));
  assert.ok(he.includes('data-bridge-heartbeat="alive"'));
  assert.equal(he.includes('undefined'), false);
  assert.equal(he.includes('NaN'), false);

  // Every progress event type has a distinct localized label in both languages.
  const allTypes: ProgressEvent['type'][] = [
    'card_started',
    'card_done',
    'card_failed',
    'card_stuck',
    'queue_empty',
    'stop',
    'disconnect',
  ];
  for (const locale of ['en', 'he'] as const) {
    const labels = allTypes.map((type) => getProgressEventTypeLabel(type, TRANSLATIONS[locale]));
    assert.ok(labels.every((label) => typeof label === 'string' && label.trim().length > 0));
    assert.equal(new Set(labels).size, allTypes.length, `${locale} labels must be distinct`);
  }
});

test('overview progress log shows localized empty state and missing/stale heartbeat safely', () => {
  const empty: AgentDeckSnapshot = {
    ...structuredClone(MOCK_SNAPSHOT),
    progressEvents: [],
    bridgeHeartbeat: null,
  };
  const en = renderOverview(empty, 'en');
  assert.ok(en.includes('data-progress-events="true"'));
  assert.ok(en.includes('data-progress-events-empty="true"'));
  assert.ok(en.includes('No progress events yet'));
  assert.ok(en.includes('data-bridge-heartbeat="missing"'));
  assert.equal((en.match(/data-progress-event=/g) ?? []).length, 0);
  assert.equal(en.includes('undefined'), false);
  assert.equal(en.includes('NaN'), false);

  const he = renderOverview(empty, 'he');
  assert.ok(he.includes('אין עדיין אירועי התקדמות'));
  assert.ok(he.includes('data-bridge-heartbeat="missing"'));

  const stale: AgentDeckSnapshot = {
    ...structuredClone(MOCK_SNAPSHOT),
    progressEvents: [],
    bridgeHeartbeat: {at: '2026-12-30T15:00:00.000Z', ageSec: 120, alive: false, intervalMs: 15000, lanes: []},
  };
  const staleHtml = renderOverview(stale, 'en');
  assert.ok(staleHtml.includes('data-bridge-heartbeat="stale"'));
  assert.ok(staleHtml.includes('Not responding'));
});

test('overview progress translations have exact HE/EN parity for new keys', () => {
  const newKeys = [
    'progressEventsTitle',
    'progressEventsSubtitle',
    'progressEventsEmpty',
    'progressEventsAriaLabel',
    'progressEventStarted',
    'progressEventDone',
    'progressEventFailed',
    'progressEventStuck',
    'progressEventQueueEmpty',
    'progressEventStop',
    'progressEventDisconnect',
    'progressEventCardLabel',
    'progressEventLaneLabel',
    'progressEventReasonLabel',
    'progressHeartbeatLabel',
    'progressHeartbeatAlive',
    'progressHeartbeatStale',
    'progressHeartbeatMissing',
  ] as const;
  for (const key of newKeys) {
    assert.equal(typeof TRANSLATIONS.en[key], 'string', `missing EN ${key}`);
    assert.equal(typeof TRANSLATIONS.he[key], 'string', `missing HE ${key}`);
    assert.ok(TRANSLATIONS.en[key].trim().length > 0, `empty EN ${key}`);
    assert.ok(TRANSLATIONS.he[key].trim().length > 0, `empty HE ${key}`);
  }
  assert.equal(TRANSLATIONS.en.progressEventsTitle, 'Progress events');
  assert.equal(TRANSLATIONS.he.progressEventsTitle, 'אירועי התקדמות');
  assert.deepEqual(
    Object.keys(TRANSLATIONS.he).sort(),
    Object.keys(TRANSLATIONS.en).sort()
  );
});

test('App wiring subscribes to /api/stream via EventSource with resync, dedupe and polling fallback', () => {
  const app = readSource('src/App.tsx');
  assert.ok(app.includes("from './data/liveStream.ts'"));
  assert.ok(app.includes("typeof window === 'undefined' || typeof EventSource === 'undefined'"), 'EventSource must be guarded for SSR/tests');
  assert.ok(app.includes("new EventSource(buildStreamUrl('/api/stream'"));
  assert.ok(app.includes("addEventListener('snapshot'"));
  assert.ok(app.includes("addEventListener('progress'"));
  assert.ok(app.includes('applyStreamSnapshotPayload'));
  assert.ok(app.includes('parseProgressMessage'));
  assert.ok(app.includes('reduceLiveStream'));
  assert.ok(app.includes('clearStreamRefreshTimer'));
  assert.ok(app.includes('source.onerror'));
  assert.ok(app.includes('source.onopen'));
  assert.ok(app.includes('void loadSnapshot(false)'));
  assert.ok(app.includes('POLL_FALLBACK_MS'));
  assert.ok(app.includes("if (simulateLive || simulateStale) return;"), 'polling/stream disabled for demo + stale modes');
  assert.ok(app.includes("if (streamPhase === 'live') return;"), 'polling is fallback only when stream is not live');
  assert.ok(app.includes('loadPersistedSettings'));
  assert.ok(app.includes('savePersistedUiState'));
  assert.ok(app.includes('buildSimulatedSnapshot'));
  assert.ok(app.includes('markSnapshotStale'));
});

function listenOnFreePort(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
  });
}

function reserveFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const port = (probe.address() as net.AddressInfo).port;
      probe.close(() => resolve(port));
    });
  });
}

test('proxy forwards /api/stream query + Last-Event-ID unchanged and proxies /api/events read-only', async () => {
  const seen: Array<{url: string; headers: http.IncomingHttpHeaders; method: string}> = [];
  const progressFrame = 'event: progress\nid: evt_7\ndata: {"event":{"id":"evt_7","seq":7,"type":"card_done","lane":"main","cardId":"card-7"}}\n\n';
  const snapshotFrame = 'event: snapshot\ndata: {"seq":1,"progressEvents":[],"bridgeHeartbeat":null}\n\n';
  const heartbeatFrame = ': heartbeat 2026-12-30T10:00:00.000Z\n\n';
  const upstream = http.createServer((req, res) => {
    seen.push({url: req.url ?? '', headers: req.headers, method: req.method ?? ''});
    if (req.url?.startsWith('/api/stream')) {
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-store',
        connection: 'keep-alive',
      });
      res.write(snapshotFrame);
      res.write(progressFrame);
      res.write(heartbeatFrame);
      res.end();
      return;
    }
    if (req.url?.startsWith('/api/events')) {
      res.writeHead(200, {'content-type': 'application/json', 'cache-control': 'no-store'});
      res.end(JSON.stringify({events: [{id: 'evt_7', seq: 7, type: 'card_done'}], latestSeq: 9}));
      return;
    }
    res.writeHead(404, {'content-type': 'application/json'});
    res.end('{"error":"not found"}');
  });
  const upstreamPort = await listenOnFreePort(upstream);
  const appPort = await reserveFreePort();
  const child = spawn(
    process.execPath,
    [path.join(APP_ROOT, 'node_modules/tsx/dist/cli.mjs'), 'server.ts'],
    {
      cwd: APP_ROOT,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: String(appPort),
        AGENT_DECK_COLLECTOR_URL: `http://127.0.0.1:${upstreamPort}`,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  let logs = '';
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`app did not start: ${logs}`)), 8000);
    const onData = (chunk: Buffer) => {
      logs += String(chunk);
      if (logs.includes('listening on')) {
        clearTimeout(timer);
        resolve();
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`app exited early code=${code}: ${logs}`));
    });
  });
  try {
    await ready;

    // 1) SSE proxy: query string + Last-Event-ID forwarded, bytes streamed unchanged.
    const streamRes = await fetch(`http://127.0.0.1:${appPort}/api/stream?since=6`, {
      headers: {Accept: 'text/event-stream', 'Last-Event-ID': 'evt_6'},
    });
    assert.equal(streamRes.status, 200);
    assert.match(streamRes.headers.get('content-type') ?? '', /text\/event-stream/);
    const body = await streamRes.text();
    assert.equal(body, snapshotFrame + progressFrame + heartbeatFrame, 'SSE bytes must pass through unchanged');
    const streamCall = seen.find((entry) => entry.url.startsWith('/api/stream'));
    assert.ok(streamCall, 'collector /api/stream should be called');
    assert.equal(streamCall.url, '/api/stream?since=6');
    assert.equal(streamCall.headers['last-event-id'], 'evt_6');

    // 2) /api/events proxy forwards query string and returns the collector payload.
    const eventsRes = await fetch(`http://127.0.0.1:${appPort}/api/events?since=3`);
    assert.equal(eventsRes.status, 200);
    assert.equal(eventsRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await eventsRes.json(), {events: [{id: 'evt_7', seq: 7, type: 'card_done'}], latestSeq: 9});
    const eventsCall = seen.find((entry) => entry.method === 'GET' && entry.url.startsWith('/api/events'));
    assert.ok(eventsCall);
    assert.equal(eventsCall.url, '/api/events?since=3');

    // 3) /api/events is read-only: POST never reaches the collector.
    const postRes = await fetch(`http://127.0.0.1:${appPort}/api/events`, {method: 'POST'});
    assert.equal(postRes.status, 404);
    assert.equal(seen.some((entry) => entry.method === 'POST'), false);
  } finally {
    child.kill('SIGTERM');
    await exited;
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});
