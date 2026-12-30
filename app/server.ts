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

async function startServer() {
  const app = express();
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

  app.get('/api/snapshot', async (_req,res)=>{try{const r=await fetch(COLLECTOR_URL+'/api/snapshot');res.status(r.status).json(await r.json());}catch{res.status(502).json({error:'collector unreachable'});}});
  app.get('/api/collector-health', async (_req,res)=>{try{const r=await fetch(COLLECTOR_URL+'/health');res.status(r.status).json(await r.json());}catch{res.status(502).json({error:'collector unreachable'});}});
  // Proxy the collector's SSE stream so same-origin clients can subscribe to live updates.
  app.get('/api/stream', async (_req, res) => {
    const controller = new AbortController();
    const abortUpstream = () => controller.abort();
    res.on('close', abortUpstream);
    let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
    try {
      const upstream = await fetch(COLLECTOR_URL + '/api/stream', {
        headers: {Accept: 'text/event-stream'},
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
