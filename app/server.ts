import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {APP_NAME, APP_STAGE, APP_VERSION, OPENCODE_COMPAT_VERSION} from './src/config/version.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const COLLECTOR_URL = process.env.AGENT_DECK_COLLECTOR_URL || 'http://127.0.0.1:4311';
const isProduction = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  // Health route for container/orchestrator checks and UI diagnostics
  app.get('/health', (_req, res) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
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


  // Collector proxy: UI reads live queue/totals/alerts from the local
  // read-only collector. Unreachable collector => 502, UI falls back to demo.
  app.get('/api/snapshot', async (_req, res) => {
    try {
      const upstream = await fetch(`${COLLECTOR_URL}/api/snapshot`, {headers: {accept: 'application/json'}});
      const body = await upstream.text();
      res.status(upstream.status).setHeader('content-type', 'application/json').setHeader('cache-control', 'no-store').send(body);
    } catch {
      res.status(502).json({error: 'collector unreachable', collectorUrl: COLLECTOR_URL});
    }
  });
  app.get('/api/collector-health', async (_req, res) => {
    try {
      const upstream = await fetch(`${COLLECTOR_URL}/health`);
      res.status(upstream.status).json(await upstream.json());
    } catch {
      res.status(502).json({status: 'unreachable', collectorUrl: COLLECTOR_URL});
    }
  });

  if (!isProduction) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, {index: false}));
    app.get(['/', '/{*splat}'], (_req, res) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`${APP_NAME} v${APP_VERSION} listening on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
