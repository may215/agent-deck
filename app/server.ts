import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {APP_NAME, APP_STAGE, APP_VERSION, OPENCODE_COMPAT_VERSION} from './src/config/version.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const COLLECTOR_URL = (process.env.AGENT_DECK_COLLECTOR_URL || 'http://127.0.0.1:4311').replace(/\/+$/,'');
const isProduction = process.env.NODE_ENV === 'production';
const UPSTREAM_TIMEOUT_MS = (() => {
  const n = Number(process.env.AGENT_DECK_UPSTREAM_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 2500;
})();
const UPSTREAM_RETRIES = (() => {
  const n = Number(process.env.AGENT_DECK_UPSTREAM_RETRIES);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 1;
})();
const UPSTREAM_RETRY_DELAY_MS = (() => {
  const n = Number(process.env.AGENT_DECK_UPSTREAM_RETRY_DELAY_MS);
  return Number.isFinite(n) && n >= 0 ? n : 150;
})();

async function startServer() {
  const app = express();
  // Last successful collector snapshot. While the collector is down/restarting
  // the proxy serves this cache marked stale instead of surfacing HTTP 502, so
  // the deck keeps showing old data explicitly labeled as stale.
  let lastGoodSnapshot: {body: Record<string, unknown>; cachedAt: number} | null = null;
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  // Preserves the exact query string (e.g. `?since=12`) when proxying to the collector.
  const forwardQuery = (url: string | undefined): string => {
    const raw = url ?? '';
    const q = raw.indexOf('?');
    return q >= 0 ? raw.slice(q) : '';
  };
  const optionalAuthHeader = (req: express.Request): Record<string, string> => {
    const auth = req.headers.authorization;
    return typeof auth === 'string' && auth.trim() ? {Authorization: auth} : {};
  };
  async function fetchCollectorJson(
    pathname: string,
    extraHeaders: Record<string, string> = {}
  ): Promise<{status: number; body: any}> {
    let lastError: unknown = new Error('collector unreachable');
    for (let attempt = 0; attempt <= UPSTREAM_RETRIES; attempt++) {
      try {
        const r = await fetch(COLLECTOR_URL + pathname, {
          headers: {Accept: 'application/json', ...extraHeaders},
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        const body = await r.json().catch(() => null);
        if (r.ok && body && typeof body === 'object') return {status: r.status, body};
        lastError = new Error(`collector returned HTTP ${r.status}`);
      } catch (err) {
        lastError = err;
      }
      if (attempt < UPSTREAM_RETRIES) await wait(UPSTREAM_RETRY_DELAY_MS);
    }
    throw lastError instanceof Error ? lastError : new Error('collector unreachable');
  }
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({limit: '64kb'}));

  // Iframe-safe HTTP hardening headers across dev and production responses
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    next();
  });

  // Health route for container/orchestrator checks and UI diagnostics
  app.get('/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).json({
      status: 'ok',
      service: APP_NAME,
      version: APP_VERSION,
      stage: APP_STAGE,
      mode: 'demo-readonly',
      opencodeVersion: OPENCODE_COMPAT_VERSION,
      uptimeSeconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/snapshot', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const upstream = await fetchCollectorJson('/api/snapshot');
      lastGoodSnapshot = {body: upstream.body, cachedAt: Date.now()};
      res.setHeader('X-Collector-Stale', 'false');
      res.status(200).json(upstream.body);
    } catch {
      res.setHeader('X-Collector-Stale', 'true');
      if (lastGoodSnapshot) {
        const ageMs = Math.max(0, Date.now() - lastGoodSnapshot.cachedAt);
        res.setHeader('X-Collector-Cache-Age-Ms', String(ageMs));
        res.status(200).json({
          ...lastGoodSnapshot.body,
          stale: true,
          staleReason: 'collector unreachable',
          staleCachedAt: new Date(lastGoodSnapshot.cachedAt).toISOString(),
        });
        return;
      }
      res.status(502).json({error: 'collector unreachable', retryable: true});
    }
  });
  app.get('/api/collector-health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const upstream = await fetchCollectorJson('/health');
      res.status(200).json(upstream.body);
    } catch {
      res.status(502).json({
        status: 'unreachable',
        error: 'collector unreachable',
        cachedSnapshotAvailable: Boolean(lastGoodSnapshot),
      });
    }
  });
  // Read-only proxy for the collector's progress event log (`GET /api/events?since=<seq>`).
  // Query string is forwarded unchanged; only GET is exposed.
  app.get('/api/events', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    try {
      const upstream = await fetchCollectorJson(
        '/api/events' + forwardQuery(req.url),
        optionalAuthHeader(req)
      );
      res.status(200).json(upstream.body);
    } catch {
      res.status(502).json({error: 'collector unreachable', retryable: true});
    }
  });
  // Proxy the collector's SSE stream so same-origin clients can subscribe to live updates.
  // Query string (`since`) and `Last-Event-ID` are forwarded so reconnect replay works;
  // progress/snapshot/heartbeat/comment bytes are streamed through unchanged.
  app.get('/api/stream', async (req, res) => {
    const controller = new AbortController();
    const abortUpstream = () => controller.abort();
    res.on('close', abortUpstream);
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const upstreamHeaders: Record<string, string> = {Accept: 'text/event-stream'};
      const lastEventId = req.headers['last-event-id'];
      if (typeof lastEventId === 'string' && lastEventId.trim()) {
        upstreamHeaders['Last-Event-ID'] = lastEventId.trim();
      }
      Object.assign(upstreamHeaders, optionalAuthHeader(req));
      const upstream = await fetch(COLLECTOR_URL + '/api/stream' + forwardQuery(req.url), {
        headers: upstreamHeaders,
        signal: controller.signal,
      });
      if (!upstream.ok || !upstream.body) {
        res.status(upstream.status === 404 ? 404 : 502).json({error: 'collector stream unreachable'});
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      reader = upstream.body.getReader();
      while (!res.writableEnded && !res.destroyed) {
        const {done, value} = await reader.read();
        if (done) break;
        if (!res.write(Buffer.from(value))) {
          await new Promise<void>((resolve) => {
            const release = () => {
              res.off('drain', release);
              res.off('close', release);
              resolve();
            };
            res.once('drain', release);
            res.once('close', release);
          });
        }
      }
    } catch {
      if (!controller.signal.aborted && !res.headersSent) {
        res.status(502).json({error: 'collector unreachable'});
      }
    } finally {
      res.off('close', abortUpstream);
      if (reader) {
        try {
          await reader.cancel();
        } catch {
          // Upstream is already closed/aborted.
        }
      }
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  });
  // Operator card control proxy: POST /api/cards/:id/control -> collector.
  // Forwards the JSON body once (no retry - mutations must not duplicate) and
  // relays the collector status/body unchanged.
  app.post('/api/cards/:id/control', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const id = encodeURIComponent(String(req.params.id ?? ''));
    try {
      const upstream = await fetch(`${COLLECTOR_URL}/api/cards/${id}/control`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          ...optionalAuthHeader(req),
        },
        body: JSON.stringify(req.body ?? {}),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      const body = await upstream.json().catch(() => ({error: 'invalid collector response'}));
      res.status(upstream.status).json(body);
    } catch {
      res.status(502).json({ok: false, error: 'collector unreachable', retryable: true});
    }
  });
  // Explicit JSON 404 for unmounted /api/* routes (prevents SPA HTML fallback masking missing API calls)
  app.use('/api', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).json({
      error: 'API endpoint not configured',
      mode: 'demo-readonly',
    });
  });

  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: null,
      },
      appType: 'spa',
    });
    // Prevent Vite dev client from opening an unused HMR WebSocket behind Cloud Run's proxy
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const result = await vite.transformRequest('/@vite/client');
        if (!result) return next();
        const patchedCode = result.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR disabled: WebSocket transport suppressed */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.status(200).send(patchedCode);
      } catch (err) {
        next(err);
      }
    });
    // Register dev SW directly without import.meta.hot.send(...) which throws SendBeforeConnectError when HMR is disabled
    app.get('/@vite-plugin-pwa/pwa-entry-point-loaded', (_req, res) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.status(200).send(
        `export default function registerDevSW() {\n` +
          `  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {\n` +
          `    navigator.serviceWorker.register('/dev-sw.js?dev-sw', { scope: '/', type: 'module' }).catch(() => {});\n` +
          `  }\n` +
          `}\n`
      );
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      '/assets',
      express.static(path.join(distDir, 'assets'), {
        maxAge: '365d',
        immutable: true,
      })
    );
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const httpServer = app.listen(PORT, HOST, () => {
    console.log(`${APP_NAME} v${APP_VERSION} listening on http://${HOST}:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, closing HTTP server cleanly...`);
    httpServer.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
