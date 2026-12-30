// Shabbat / Yom Tov guard for collector-lite.
// Sunset math is copied from services/guard.mjs (Asia/Jerusalem, Tel Aviv
// coordinates, candle-lighting = sunset - 18 min, nightfall = sunset + 45 min).
// Unlike services/guard.mjs (which stops/kills the child process), collector-lite
// keeps running and answers 503 / SSE `paused` while guarded.
const TZ = 'Asia/Jerusalem';
const LAT = 32.0853;
const LNG = 34.7818;
const RAD = Math.PI / 180;

// Built-in Israeli Yom Tov dates (Gregorian dates in Israel, 2026-2028).
// Yom Tov begins at sunset the evening before and ends 45 min after sunset on
// the listed day.
export const BUILTIN_HOLIDAYS = Object.freeze([
  '2026-04-02', '2026-04-08', '2026-05-22',
  '2026-09-12', '2026-09-13', '2026-09-21', '2026-09-26', '2026-10-03',
  '2027-04-22', '2027-04-28', '2027-06-11',
  '2027-10-02', '2027-10-03', '2027-10-11', '2027-10-16', '2027-10-23',
  '2028-04-11', '2028-04-17', '2028-05-31',
  '2028-09-21', '2028-09-22', '2028-09-30', '2028-10-05', '2028-10-12',
]);

export const CHAG_DATES = BUILTIN_HOLIDAYS;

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

const HOLIDAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isValidIsoDate(value) {
  const m = HOLIDAY_RE.exec(value);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const dt = new Date(Date.UTC(year, month - 1, day));
  return dt.getUTCFullYear() === year && dt.getUTCMonth() === month - 1 && dt.getUTCDate() === day;
}

// Accepts a comma-separated string (env) or array. Invalid entries are dropped;
// when no valid entry remains the built-in 2026-2028 list is used.
export function normalizeHolidays(value) {
  let entries = [];
  if (typeof value === 'string') entries = value.split(',');
  else if (Array.isArray(value)) entries = value;
  else return [...BUILTIN_HOLIDAYS];
  const out = [];
  for (const raw of entries) {
    if (typeof raw !== 'string') continue;
    const iso = raw.trim();
    if (!isValidIsoDate(iso)) continue;
    if (!out.includes(iso)) out.push(iso);
  }
  out.sort();
  return out.length > 0 ? out : [...BUILTIN_HOLIDAYS];
}

export function isChag(date, holidays = BUILTIN_HOLIDAYS) {
  const list = normalizeHolidays(holidays);
  for (const iso of list) {
    const [hy, hm, hd] = iso.split('-').map(Number);
    const prev = new Date(Date.UTC(hy, hm - 1, hd - 1));
    const start =
      sunsetUtc(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate()) - 18 * 60000;
    const end = sunsetUtc(hy, hm, hd) + 45 * 60000;
    if (date.getTime() >= start && date.getTime() <= end) return true;
  }
  return false;
}

export function isAllowed(date, holidays = BUILTIN_HOLIDAYS) {
  return !isShabbat(date) && !isChag(date, holidays);
}

// AGENT_DECK_SHABBAT_GUARD is on by default; `off` disables it.
export function parseGuardFlag(value) {
  if (value === undefined || value === null) return { ok: true, enabled: true };
  const v = String(value).trim().toLowerCase();
  if (!v) return { ok: true, enabled: true };
  if (v === 'off' || v === 'false' || v === '0' || v === 'no') return { ok: true, enabled: false };
  if (v === 'on' || v === 'true' || v === '1' || v === 'yes') return { ok: true, enabled: true };
  return { ok: false, error: 'invalid AGENT_DECK_SHABBAT_GUARD' };
}

export function loadGuardConfig(env = process.env) {
  const flag = parseGuardFlag(env.AGENT_DECK_SHABBAT_GUARD);
  if (!flag.ok) return { ok: false, error: flag.error, enabled: true, holidays: [...BUILTIN_HOLIDAYS] };
  const holidays = normalizeHolidays(env.AGENT_DECK_HOLIDAYS);
  return { ok: true, enabled: flag.enabled, holidays };
}

function toDate(now) {
  if (now instanceof Date && Number.isFinite(now.getTime())) return now;
  if (typeof now === 'number' && Number.isFinite(now)) return new Date(now);
  if (typeof now === 'string') {
    const parsed = new Date(now);
    if (Number.isFinite(parsed.getTime())) return parsed;
  }
  return new Date();
}

export function evaluateGuard({ now = new Date(), enabled = true, holidays = BUILTIN_HOLIDAYS } = {}) {
  const date = toDate(now);
  if (!enabled) return { enabled: false, paused: false, reason: null };
  if (isShabbat(date)) return { enabled: true, paused: true, reason: 'shabbat' };
  if (isChag(date, holidays)) return { enabled: true, paused: true, reason: 'holiday' };
  return { enabled: true, paused: false, reason: null };
}
