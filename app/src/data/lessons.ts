export type LessonId =
  | 'token-budget'
  | 'collector-502'
  | 'needs-me-classification'
  | 'locale-reset'
  | 'truncated-cards';

export type PreventionStatus = 'enforced' | 'active';

export interface Lesson {
  id: LessonId;
  date: string;
  titleHe: string;
  titleEn: string;
  rootCauseHe: string;
  rootCauseEn: string;
  fixHe: string;
  fixEn: string;
  regressionTest: string;
  preventionRuleId: string;
  preventionRuleHe: string;
  preventionRuleEn: string;
  preventionStatus: PreventionStatus;
  preventionFiles: string[];
}

/**
 * Root-cause lessons from the 2026-12-30 failures. Each lesson is backed by a
 * real regression test and an automatic prevention rule in the system (not
 * only documentation). The deck renders this list with its prevention status.
 */
export const LESSONS: readonly Lesson[] = [
  {
    id: 'token-budget',
    date: '2026-12-30',
    titleHe: 'תקציב טוקנים נחצה והכרטיס נשאר כשל פתוח',
    titleEn: 'Token budget exceeded and the card stayed an open failure',
    rootCauseHe:
      'כרטיס שחצה את תקציב הטוקנים סומן ככשל בלי טיפול אוטומטי, וכך נשאר בתור/ברשימת הכשלונות במקום להתפצל או להיחנות עם ראיה.',
    rootCauseEn:
      'A card that exceeded its token budget was marked failed without automatic triage, so it stayed as an open failure instead of being split or parked with evidence.',
    fixHe:
      'מנוע הטריאז׳ מסווג כשל budget ומפצל אוטומטית לכרטיסי ילד קטנים יותר (או חונה ב-needs-me עם ראיה כשמגיעים לתקרת מינימום/עומק); המצב נחשף בדק.',
    fixEn:
      'The triage engine classifies budget failures and automatically splits into smaller child cards (or parks in needs-me with evidence at floor/depth limits); the state is surfaced in the deck.',
    regressionTest: 'bridge/failure-triage.test.mjs',
    preventionRuleId: 'budget-triage-split-or-park',
    preventionRuleHe:
      'כל כשל budget עובר טריאז׳ אוטומטי פעיל כברירת מחדל: פיצול דטרמיניסטי, אחרת חניה עם ראיה — בלי לולאת הרצה חוזרת.',
    preventionRuleEn:
      'Every budget failure runs automatic triage by default: deterministic split, otherwise park with evidence — no silent re-run loop.',
    preventionStatus: 'enforced',
    preventionFiles: ['bridge/failure-triage.mjs', 'bridge/queue-runner.mjs'],
  },
  {
    id: 'collector-502',
    date: '2026-12-30',
    titleHe: '502 מהאספן רוקן את הדק בזמן הפעלה מחדש',
    titleEn: 'Collector 502 blanked the deck during restart',
    rootCauseHe:
      'פרוקסי האפליקציה החזיר 502 מיד כשה-collector היה למטה/בהפעלה מחדש, והמסך איבד את תמונת המצב האחרונה; במקביל שני שומרים ניסו להפעיל ילד על אותו פורט (EADDRINUSE).',
    rootCauseEn:
      'The app proxy returned 502 as soon as the collector was down/restarting and the UI dropped the last snapshot; meanwhile duplicate guards spawned children on the same port (EADDRINUSE).',
    fixHe:
      'הפרוקסי מנסה שוב עם timeout ומגיש את תמונת המצב התקינה האחרונה מסומנת stale; האפליקציה ממשיכה להציג נתונים ומסמנת stale; לשומר יש lock יחיד, בדיקת בריאות והפעלה מחדש.',
    fixEn:
      'The proxy retries with a timeout and serves the last good snapshot explicitly marked stale; the app keeps showing data labeled stale; the guard has a single lock, health probing and restart.',
    regressionTest: 'app/tests/collectorRecovery.test.ts',
    preventionRuleId: 'collector-stale-cache-and-guard',
    preventionRuleHe:
      'כשהאספן לא זמין הדק אף פעם לא מתרוקן: retry + מטמון תקין אחרון עם X-Collector-Stale, ושומר יחיד עם lock ובדיקת בריאות.',
    preventionRuleEn:
      'When the collector is unavailable the deck never blanks: retry + last-good cache with X-Collector-Stale, and a single guard with a lock and health probe.',
    preventionStatus: 'enforced',
    preventionFiles: ['app/server.ts', 'services/guard.mjs'],
  },
  {
    id: 'needs-me-classification',
    date: '2026-12-30',
    titleHe: 'סיווג "דורש טיפול" סימן כרטיסים תקינים',
    titleEn: 'Needs-me classification flagged healthy cards',
    rootCauseHe:
      'ברירת מחדל של אימות סימנה כרטיסי done כ"לא מאומתים", כשלים ותיקים נספרו כנוכחיים, וכרטיסי waiting/running רגילים הופיעו ב-needs-me בלי סיבה מפורשת.',
    rootCauseEn:
      'Default verification marked done cards as unverified, old failures counted as current, and ordinary waiting/running cards appeared in needs-me without an explicit reason.',
    fixHe:
      'המאסף מסמן unverified רק כשהמקור מפורש (verified=false או verification.status=unverified); המאפיין לא ממציא אימות; needs-me דורש סיבה אמיתית וכשל של היום הנוכחי בלבד.',
    fixEn:
      'The collector flags unverified only from an explicit source (verified=false or verification.status=unverified); the adapter never invents verification; needs-me requires a real reason and only today’s failure.',
    regressionTest: 'app/tests/needsMeClassification.test.ts',
    preventionRuleId: 'needs-me-explicit-current-only',
    preventionRuleHe:
      'כלל סיווג קשיח: אין needs-me בלי permission/decision/current-day failure/unverified מפורש — מצב ברירת מחדל או היסטוריה לא מדליקים התראה.',
    preventionRuleEn:
      'Strict classifier rule: no needs-me without explicit permission/decision/current-day failure/unverified — default state or history never raises an alert.',
    preventionStatus: 'enforced',
    preventionFiles: ['app/src/lib/failures.ts', 'collector/src/collector.js', 'collector-lite/src/collector.js'],
  },
  {
    id: 'locale-reset',
    date: '2026-12-30',
    titleHe: 'רענון הנתונים איפס את שפת הממשק',
    titleEn: 'Data refresh reset the interface language',
    rootCauseHe:
      'השפה והמסך הפעיל נשמרו רק ב-state של React, ורענון snapshot/טעינה מחדש החזירו את ברירת המחדל העברית במקום לכבד בחירה מפורשת באנגלית.',
    rootCauseEn:
      'Locale and active screen lived only in React state, so snapshot refresh/reload fell back to the Hebrew default instead of honoring an explicit English choice.',
    fixHe:
      'מצב UI נשמר ב-localStorage יחד עם מראה locale; האתחול קורא locale persisted לפני ברירת מחדל, ורענון נתונים לא נוגע במסך או בשפה.',
    fixEn:
      'UI state is persisted in localStorage with a locale mirror; boot reads the persisted locale before the default, and data refresh never touches screen or locale.',
    regressionTest: 'app/tests/uiStatePersistence.test.ts',
    preventionRuleId: 'persisted-locale-and-screen',
    preventionRuleHe:
      'שפה ומסך נשמרים אוטומטית בכל שינוי ונקראים סנכרונית בטעינה; רענון snapshot מבודד מהם לחלוטין.',
    preventionRuleEn:
      'Locale and screen auto-save on every change and load synchronously on boot; snapshot refresh is isolated from both.',
    preventionStatus: 'enforced',
    preventionFiles: ['app/src/config/uiStateStore.ts', 'app/src/App.tsx'],
  },
  {
    id: 'truncated-cards',
    date: '2026-12-30',
    titleHe: 'כרטיסים נקטעו בלי עבודה בגלל תקציב ילד לא ישים',
    titleEn: 'Cards were cut off without work by an unworkable child budget',
    rootCauseHe:
      'פיצול תקציב חצה את התקציב (למשל 250k→125k) בלי להתחשב בקלט שכבר נצרך בפועל; הילד נקטע בשורה הראשונה עם פלט זעום ולא עשה עבודה, ואז פוצל שוב.',
    rootCauseEn:
      'Budget splitting halved the budget (e.g. 250k→125k) without considering input already consumed in practice; the child was cut off on its first turn with almost no output, then split again.',
    fixHe:
      'פיצול נחסם כשהקלט שנצפה בכשל גדול או שווה לתקציב הילד; הכרטיס חונה עם ראיה (observed_input_tokens/child_budget) במקום ליצור ילדים שנקטעים בלי עבודה.',
    fixEn:
      'Splitting is refused when the observed input from the failure is greater than or equal to the child budget; the card is parked with evidence (observed_input_tokens/child_budget) instead of queuing children that die without work.',
    regressionTest: 'bridge/failure-triage.test.mjs',
    preventionRuleId: 'observed-input-budget-floor',
    preventionRuleHe:
      'כלל רצפת קלט נצפה: אין ליצור כרטיס ילד שתקציבו <= קלט שכבר נצרך — כשל כזה נחנה אוטומטית עם ראיה.',
    preventionRuleEn:
      'Observed-input floor rule: never create a child card whose budget is <= already-consumed input — such a failure parks automatically with evidence.',
    preventionStatus: 'enforced',
    preventionFiles: ['bridge/failure-triage.mjs', 'bridge/queue-runner.mjs'],
  },
];

export function getLessonById(id: LessonId): Lesson | undefined {
  return LESSONS.find((lesson) => lesson.id === id);
}

export function getLessonTitle(lesson: Lesson, locale: 'he' | 'en'): string {
  return locale === 'he' ? lesson.titleHe : lesson.titleEn;
}

export function getLessonRootCause(lesson: Lesson, locale: 'he' | 'en'): string {
  return locale === 'he' ? lesson.rootCauseHe : lesson.rootCauseEn;
}

export function getLessonFix(lesson: Lesson, locale: 'he' | 'en'): string {
  return locale === 'he' ? lesson.fixHe : lesson.fixEn;
}

export function getLessonPreventionRule(lesson: Lesson, locale: 'he' | 'en'): string {
  return locale === 'he' ? lesson.preventionRuleHe : lesson.preventionRuleEn;
}
