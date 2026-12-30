// Local-only service supervisor for Agent Deck (collector + app).
// Runs Sun-Thu and pauses on Shabbat / Israeli chag (sunset-based, Asia/Jerusalem).
// Usage: node services/guard.mjs --service collector|app
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const TZ = 'Asia/Jerusalem';
const LAT = 32.0853;
const LNG = 34.7818;
const RAD = Math.PI / 180;

// Major Israeli chag dates (Gregorian dates in Israel, 2027). Yom Tov begins at
// sunset the evening before and ends 45 min after sunset on the last listed day.
export const CHAG_DATES = [
  '2027-04-22', '2027-04-23', // Pesach 1-2
  '2027-04-28', '2027-04-29', // Pesach 7-8
  '2027-06-11', '2027-06-12', // Shavuot
  '2027-10-02', '2027-10-03', // Rosh Hashanah
  '2027-10-11', '2027-10-12', // Yom Kippur
  '2027-10-16', '2027-10-17', // Sukkot 1-2
  '2027-10-23',              // Shemini Atzeret / Simchat Torah
];

function localDateParts(date) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = fmt.formatToParts(date);
  const get = (t) => Number(parts.find((p) => p.type === t).value);
  return { year: get('year'), month: get('month'), day: get('day') };
}

function dayOfYear(year, month, day) {
  return Math.floor((Date.UTC(year, month - 1, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
}

export function sunsetUtc(year, month, day) {
  const n = dayOfYear(year, month, day);
  const g = (2 * Math.PI / 365) * (n - 1 + 0.5);
  const eqtime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g)
    - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g)
    - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const cosHa = Math.cos(90.833 * RAD) / (Math.cos(LAT * RAD) * Math.cos(decl))
    - Math.tan(LAT * RAD) * Math.tan(decl);
  const ha = Math.acos(Math.max(-1, Math.min(1, cosHa))) / RAD;
  const minutesUtc = 720 - 4 * LNG + 4 * ha - eqtime;
  return Date.UTC(year, month - 1, day) + minutesUtc * 60000;
}

export function isShabbat(date) {
  const { year, month, day } = localDateParts(date);
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
  if (weekday === 6) {
    // Saturday until nightfall (sunset + 45 min)
    return date.getTime() <= sunsetUtc(year, month, day) + 45 * 60000;
  }
  if (weekday === 5) {
    // Friday from candle lighting (sunset - 18 min)
    return date.getTime() >= sunsetUtc(year, month, day) - 18 * 60000;
  }
  return false;
}

export function isChag(date) {
  for (const iso of CHAG_DATES) {
    const [hy, hm, hd] = iso.split('-').map(Number);
    const prev = new Date(Date.UTC(hy, hm - 1, hd - 1));
    const start =
      sunsetUtc(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate()) - 18 * 60000;
    const end = sunsetUtc(hy, hm, hd) + 45 * 60000;
    if (date.getTime() >= start && date.getTime() <= end) return true;
  }
  return false;
}

export function isAllowed(date) {
  return !isShabbat(date) && !isChag(date);
}

export function isChildExited(child) {
  return Boolean(child) && (child.exitCode !== null || child.signalCode !== null);
}

export function healthUrlFor(service) {
  if (service === 'collector') return 'http://127.0.0.1:4311/health';
  if (service === 'app') return 'http://127.0.0.1:4321/health';
  throw new Error(`unknown service: ${service}`);
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === 'EPERM';
  }
}

export function readLockPid(lockPath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
    return Number.isInteger(parsed?.pid) ? parsed.pid : null;
  } catch {
    return null;
  }
}

// One supervisor per service: prevents duplicate guards from spawning duplicate
// children that fight over the same port (the EADDRINUSE crash loop).
export function acquireGuardLock(
  service,
  { lockDir = path.join(ROOT, 'logs'), pid = process.pid, alive = isPidAlive } = {}
) {
  fs.mkdirSync(lockDir, { recursive: true });
  const lockPath = path.join(lockDir, `.guard-${service}.lock`);
  const create = () => {
    const fd = fs.openSync(lockPath, 'wx');
    try {
      fs.writeFileSync(fd, JSON.stringify({ pid, service, startedAt: new Date().toISOString() }));
    } finally {
      fs.closeSync(fd);
    }
  };
  try {
    create();
    return { acquired: true, lockPath, existingPid: null };
  } catch (err) {
    if (err.code !== 'EEXIST') throw err;
  }
  const existingPid = readLockPid(lockPath);
  if (existingPid && alive(existingPid)) {
    return { acquired: false, lockPath, existingPid };
  }
  try {
    fs.unlinkSync(lockPath);
  } catch {
    // Someone else may have removed it first.
  }
  try {
    create();
    return { acquired: true, lockPath, existingPid: null };
  } catch (err) {
    if (err.code === 'EEXIST') {
      return { acquired: false, lockPath, existingPid: readLockPid(lockPath) };
    }
    throw err;
  }
}

export function releaseGuardLock(
  service,
  { lockDir = path.join(ROOT, 'logs'), pid = process.pid } = {}
) {
  const lockPath = path.join(lockDir, `.guard-${service}.lock`);
  if (readLockPid(lockPath) === pid) {
    try {
      fs.unlinkSync(lockPath);
    } catch {
      // Already gone.
    }
  }
}

export async function probeHealth(url, { timeoutMs = 1500, fetchImpl = fetch } = {}) {
  try {
    const res = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    try {
      await res.body?.cancel?.();
    } catch {
      // Body already consumed/closed.
    }
    return Boolean(res.ok);
  } catch {
    return false;
  }
}

export function createSupervisor({
  service,
  startChild: start = startChild,
  probe = () => probeHealth(healthUrlFor(service)),
  allowed = () => true,
  log = () => {},
  healthFailThreshold = 2,
  killGraceMs = 3000,
  now = () => Date.now(),
} = {}) {
  let child = null;
  let stopping = false;
  let healthFailures = 0;
  let restartRequestedAt = null;
  let externalHealthyLogged = false;
  let tickPromise = null;

  const killChild = (c, signal = 'SIGTERM') => {
    if (!c || isChildExited(c) || typeof c.kill !== 'function') return;
    try {
      c.kill(signal);
    } catch {
      // Process already gone.
    }
  };

  const spawnManaged = () => {
    const c = start(service);
    child = c;
    healthFailures = 0;
    restartRequestedAt = null;
    externalHealthyLogged = false;
    log(`started pid=${c?.pid}`);
    if (c && typeof c.on === 'function') {
      c.on('exit', (code, signal) => {
        log(`child exited code=${code} signal=${signal}`);
        if (child === c) child = null;
      });
    }
    return c;
  };

  async function tickOnce() {
    if (stopping) return;
    if (!allowed()) {
      if (child) {
        log('Shabbat/chag pause — stopping service');
        killChild(child);
        child = null;
      }
      healthFailures = 0;
      restartRequestedAt = null;
      return;
    }
    if (child && isChildExited(child)) {
      child = null;
      healthFailures = 0;
      restartRequestedAt = null;
    }
    if (child && restartRequestedAt !== null) {
      if (!isChildExited(child)) {
        if (now() - restartRequestedAt >= killGraceMs) {
          log(`child ignored SIGTERM — sending SIGKILL pid=${child.pid}`);
          killChild(child, 'SIGKILL');
        }
        return;
      }
      child = null;
      restartRequestedAt = null;
      healthFailures = 0;
    }
    if (child) {
      const healthy = await probe();
      if (stopping) return;
      if (healthy) {
        healthFailures = 0;
        return;
      }
      healthFailures += 1;
      log(`health check failed (${healthFailures}/${healthFailThreshold})`);
      if (healthFailures >= healthFailThreshold) {
        log(`service unhealthy — restarting pid=${child.pid}`);
        restartRequestedAt = now();
        healthFailures = 0;
        killChild(child);
      }
      return;
    }
    const healthy = await probe();
    if (stopping) return;
    if (healthy) {
      if (!externalHealthyLogged) {
        log('external healthy instance detected — watching without spawning');
        externalHealthyLogged = true;
      }
      return;
    }
    externalHealthyLogged = false;
    spawnManaged();
  }

  function tick() {
    if (!tickPromise) {
      tickPromise = tickOnce().finally(() => {
        tickPromise = null;
      });
    }
    return tickPromise;
  }

  async function stop() {
    stopping = true;
    const c = child;
    child = null;
    killChild(c);
    if (c && !isChildExited(c)) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(killGraceMs, 2000)));
      killChild(c, 'SIGKILL');
    }
  }

  return { tick, stop, getChild: () => child, isStopping: () => stopping };
}

function startChild(service) {
  if (service === 'collector') {
    const env = {
      ...process.env,
      AGENT_DECK_HOST: '127.0.0.1',
      AGENT_DECK_PORT: '4311',
      AGENT_DECK_QUEUE_DIR: path.join(process.env.HOME || '', '.config/luna-opencode'),
      AGENT_DECK_STATUS_FILE: path.join(process.env.HOME || '', '.config/luna-opencode/status.json'),
    };
    return spawn(process.execPath, [path.join(ROOT, 'collector/src/server.js')], {
      cwd: path.join(ROOT, 'collector'),
      env,
      stdio: 'inherit',
    });
  }
  if (service === 'app') {
    const env = {
      ...process.env,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: '4321',
      AGENT_DECK_COLLECTOR_URL: 'http://127.0.0.1:4311',
    };
    return spawn(process.execPath, [path.join(ROOT, 'app/node_modules/tsx/dist/cli.mjs'), 'server.ts'], {
      cwd: path.join(ROOT, 'app'),
      env,
      stdio: 'inherit',
    });
  }
  throw new Error(`unknown service: ${service}`);
}

const idx = process.argv.indexOf('--service');
const service = idx >= 0 ? process.argv[idx + 1] : null;
if (service) {
  if (!['collector', 'app'].includes(service)) {
    console.error(`[guard] unknown service ${service}`);
    process.exit(1);
  }
  const lock = acquireGuardLock(service);
  if (!lock.acquired) {
    console.error(
      `[guard ${service}] another supervisor is already active (pid=${lock.existingPid ?? 'unknown'}) — exiting`
    );
    process.exit(0);
  }
  const log = (msg) => console.log(`[guard ${service}] ${new Date().toISOString()} ${msg}`);
  const intervalMs = (() => {
    const n = Number(process.env.AGENT_DECK_GUARD_INTERVAL_MS);
    return Number.isFinite(n) && n >= 250 ? n : 5000;
  })();
  const healthFailThreshold = (() => {
    const n = Number(process.env.AGENT_DECK_GUARD_HEALTH_FAILURES);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 2;
  })();
  const supervisor = createSupervisor({
    service,
    startChild,
    probe: () => probeHealth(healthUrlFor(service)),
    allowed: () => isAllowed(new Date()),
    log,
    healthFailThreshold,
  });
  const shutdown = () => {
    void supervisor.stop().finally(() => {
      releaseGuardLock(service);
      process.exit(0);
    });
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  process.on('exit', () => releaseGuardLock(service));
  log(`supervisor up (allowed=${isAllowed(new Date())})`);
  void supervisor.tick();
  setInterval(() => void supervisor.tick(), intervalMs);
}
