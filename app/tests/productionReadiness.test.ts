import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

test('production_server_and_docker_configs_pass_deployment_invariants', () => {
  const root = process.cwd();
  const serverSrc = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
  const dockerfileSrc = fs.readFileSync(path.join(root, 'Dockerfile'), 'utf8');
  const appSrc = fs.readFileSync(path.join(root, 'src/App.tsx'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
    version: string;
    scripts: Record<string, string>;
    dependencies: Record<string, string>;
  };

  // Express 4 requires '*' SPA wildcard, not Express 5 '/{*splat}'
  assert.equal(serverSrc.includes('/{*splat}'), false, 'server.ts must use Express 4 wildcard *');
  assert.ok(serverSrc.includes("app.get('*'"), 'server.ts must register Express 4 SPA fallback');

  // Hardening headers & bounds
  assert.ok(serverSrc.includes("app.disable('x-powered-by')"));
  assert.ok(serverSrc.includes('X-Content-Type-Options'));
  assert.ok(serverSrc.includes('Referrer-Policy'));
  assert.ok(serverSrc.includes('X-Robots-Tag'));
  assert.ok(serverSrc.includes("app.use('/api'"));
  assert.ok(serverSrc.includes('SIGTERM'));

  // Dockerfile must not fail with `npm ci` when no package-lock.json exists and should use non-root USER node
  const hasPkgLock = fs.existsSync(path.join(root, 'package-lock.json'));
  if (!hasPkgLock) {
    assert.equal(
      dockerfileSrc.includes('npm ci'),
      false,
      'Dockerfile must not call npm ci without package-lock.json'
    );
  }
  assert.ok(dockerfileSrc.includes('USER node'), 'Dockerfile runner should drop root privileges');

  // Client resilience: App.tsx wraps screen rendering in ErrorBoundary & Suspense
  assert.ok(appSrc.includes('<ErrorBoundary'), 'App.tsx must wrap routes with ErrorBoundary');
  assert.ok(appSrc.includes('<Suspense'), 'App.tsx must wrap lazy screens with Suspense');

  // Dev HMR / PWA SW safety: pwa-entry-point-loaded must not invoke disconnected import.meta.hot.send
  assert.ok(
    serverSrc.includes('/@vite-plugin-pwa/pwa-entry-point-loaded'),
    'server.ts must intercept /@vite-plugin-pwa/pwa-entry-point-loaded when HMR is disabled'
  );

  // Package scripts & version check
  assert.equal(pkg.version, '2.9.0');
  assert.equal(pkg.scripts.start, 'node server.ts');
});
