export const APP_VERSION = '1.1.0';
export const APP_NAME = 'Agent Deck for OpenCode';
export const APP_STAGE = 7;
export const TOTAL_STAGES = 7;
export const OPENCODE_COMPAT_VERSION = '2.6.7';

export interface VersionReleaseNote {
  version: string;
  stage: number;
  date: string;
  summaryEn: string;
  summaryHe: string;
}

export const VERSION_HISTORY: VersionReleaseNote[] = [
  {
    version: '1.1.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Stage 7 (Final UI Release v1.1.0) + Bug & Localization Fixes: Eliminated duplicate Simulate-live label in English top bar, fixed reset-all-settings toast to display in the restored default Hebrew locale, and localized remaining UI literals. Added full Needs-Me Inbox (permission/question/error/stuck/queue-empty/STOP/mismatch/quota with local-only snooze/mark-seen, nav badge, honest desktop notification placeholder), full Metrics & Graphs screen (KPI sparklines, period compare, throughput/cycle/wait/rates/cost-per-verified/burn-down/compactions/agent mix, Liquid Area, Stacked Bars, Hour×Day Heatmap, Agent→Tool→Outcome Sankey, RTL chart mirroring, accessible data tables, CSV/JSON/PNG export, reconciled with Tokens/Reports), 5h & Weekly Quota gauges (70/85/95%), Loop Detection, Context Composition, Changes view (commits/diffs/PR/CI), Session History Replay + 3-session compare, Config Health diagnostics (Hooks/Settings/Skills/MCP/Model server), and Messaging Integrations in Settings (Slack/Discord/Telegram/Email/Webhook with masked secrets, routing, quiet-hours/Shabbat parity, dedupe/cooldown, and honest Demo test button).',
    summaryHe:
      'שלב 7 (גרסה סופית v1.1.0) + תיקוני באגים ותרגום: הוסרה כפילות תווית הדמיה חיה בסרגל העליון באנגלית, תוקן טוסט האיפוס להצגת שפת ברירת המחדל המשוחזרת (עברית), והושלם תרגום כלל המחרוזות. נוספו: תיבת "דורש טיפול" (Needs-Me) עם סינון, השתקה/סימון כנקרא מקומיים, תגית מונה בתפריט ובדיקת הרשאת התראות דמו כנה; מסך מדדים וגרפים מלא (שטח נוזלי, עמודות נערמות, מפת חום שעה×יום, תרשים Sankey סוכן→כלי→תוצאה, ספארקליינים, השוואת תקופות, היפוך גרפים ב-RTL, טבלאות נגישות, ייצוא CSV/JSON/PNG וסנכרון מלא מול טוקנים ודוחות); מדי מכסה (5 שעות ושבועי 70/85/95%), זיהוי לולאות, הרכב הקשר ותצוגת שינויים (קומיטים/דיפים/PR/CI); שחזור ציר זמן והשוואת עד 3 סשנים + בריאות תצורה (Hooks/Settings/Skills/MCP/Model Server); ואינטגרציות הודעות בהגדרות (Slack/Discord/Telegram/Email/Webhook עם מיסוך סודות ושליחת בדיקת דמו כנה).',
  },
  {
    version: '1.0.0',
    stage: 6,
    date: '2026-12-30',
    summaryEn:
      'Stage 6 (v1.0.0 Release) + Two Number Fixes: Fixed cost-per-completed-card to divide today cost by completed cards ($2.18 / 7 = $0.31) and eliminated double-counting in Reports summary strip so disjoint categories reconcile 1:1 with the report list. Added full Settings screen (bilingual instant switch + local persistence, Color Management with 4 Liquid Glass presets, separate Light/Dark pickers, WCAG 4.5:1 glass contrast checker & live preview card, Palette JSON import/export; Font Management with Heebo/Assistant/Rubik, Inter/Plus Jakarta Sans/IBM Plex Sans, heading font, scale & tabular toggle; Alerts/Thresholds + quiet hours + Shabbat pause; Collector Readiness with masked session-only token, honest demo test-connection & project allowlist; versioned error log viewer, full settings JSON import/export/reset, open-source placeholders, and PWA manifest/icons/install prompt).',
    summaryHe:
      'שלב 6 (גרסה 1.0.0) + שני תיקוני מספרים: חישוב עלות לכרטיס שהושלם מתוך עלות היום חלקי כרטיסים שהושלמו ($2.18 / 7 = $0.31), וסנכרון קטגוריות זרות בדוחות ללא ספירה כפולה; מסך הגדרות מלא (שפה ומקומיות, ניהול צבעים עם 4 פלטות Liquid Glass, עריכת בהיר/כהה נפרדת, בודק ניגודיות 4.5:1 ותצוגה חיה, ייצוא/ייבוא JSON; ניהול גופנים בעברית ואנגלית, כותרות, קנה מידה וספרות טבלאיות; התראות ושעות שקט/שבת; מוכנות למאסף עם אסימון ממוסך בזיכרון בלבד; יומן שגיאות, איפוס מלא, אודות ותמיכת PWA מלאה).',
  },
  {
    version: '0.6.0',
    stage: 5,
    date: '2026-12-30',
    summaryEn:
      'Stage 5 + Token Reconciliation Fix: Reconciled Today hero total, 5-bucket sum, per-card/agent/model/project breakdown, Overview today total, and 7-day today entry from one single source of truth (2,209,116 tokens / $2.18) with regression tests; added full Reports audit center (summary strip + verification liquid ring, oldest-first Mismatch queue, status/project/agent/search filters, live verification pulse, and focus-trapped ReportDetailDrawer with evidence checklist, timeline, copy actions, and Card/Session links).',
    summaryHe:
      'שלב 5 + תיקון סנכרון טוקנים: איחוד מלא של סך היום, סכום 5 הדליים, פירוט כרטיסים/סוכנים/מודלים/פרויקטים, סיכום סקירה ורשומת היום בגרף 7 הימים ממקור אמת יחיד (2,209,116 טוקנים / $2.18) עם בדיקת רגרסיה; מסך דוחות מלא (סרגל סיכום וטבעת שיעור אימות, תור אי־התאמות מהישן לחדש, פעימת אימות חיה, סינון וחיפוש, ומגירת פרטי דוח עם רשימת תיוג, ציר זמן, העתקה וקישורים).',
  },
  {
    version: '0.5.0',
    stage: 4,
    date: '2026-12-30',
    summaryEn:
      'Stage 4 + Bug Fix: Reconciled queue column header counts strictly from rendered cards across all Simulate Live steps with regression tests; added full Tokens & Cost screen (today breakdown, cache hit rate, cost/completed card, 7-day indigo-to-cyan liquid chart with hover/tap tooltip, sortable per-card/agent/model/project table, token-saving fixed-context & over-budget watchlist, filters, and CSV/JSON export).',
    summaryHe:
      'שלב 4 + תיקון באג: סנכרון מלא של מוני כותרות העמודות בתור ישירות מהכרטיסים המוצגים בכל שלבי ההדמיה עם בדיקת רגרסיה; מסך טוקנים ועלויות מלא (פירוט היום, פגיעות מטמון, עלות לכרטיס, גרף 7 ימים עם אינדיגו-ציאן וטולטיפ, טבלה ממוינת לפי כרטיס/סוכן/מודל/פרויקט, תצוגת חיסכון בהקשר קבוע וחריגות תקציב, סינון וייצוא CSV/JSON).',
  },
  {
    version: '0.4.0',
    stage: 3,
    date: '2026-12-30',
    summaryEn:
      'Animation Layer: Agent communication map with curved liquid threads, directional light packets & tool ripples; token stream pulses & neural thinking shimmer; Queue Board spring FLIP card transitions with Simulate Live demo toggle; reactive ambient aurora; tab-visibility pause, reduced-motion static arrow fallback, and adaptive particle tiering.',
    summaryHe:
      'שכבת אנימציה: מפת תקשורת סוכנים עם חוטים נוזליים, חבילות אור וכיווניות קריאה, אדוות כלים; פעימות זרם טוקנים והבהוב חשיבה; תנועת FLIP קפיצית לכרטיסים בתור עם מצב הדמיה חיה (דמו); אורורה מגיבה; השהיה בטאב מוסתר והתאמה מלאה להפחתת תנועה.',
  },
  {
    version: '0.3.0',
    stage: 3,
    date: '2026-12-30',
    summaryEn:
      'Stage 3: Full Sessions screen with nested main + subagent liquid tree, execution waterfall timeline, >80% context warning bars, project/agent/status filters & search, and focus-trapped SessionDetailDrawer.',
    summaryHe:
      'שלב 3: מסך סשנים מלא עם עץ סשן ראשי ותת־סוכנים, תרשים מפל ביצוע בזמן אמת, התרעת הקשר מעל 80%, סינון וחיפוש, ומגירת פרטי סשן עם לכידת מיקוד.',
  },
  {
    version: '0.2.0',
    stage: 2,
    date: '2026-12-30',
    summaryEn:
      'Stage 2: Full Queue Board (Waiting, Running, Parked, Done today) with filters, search, empty states, and upgraded focus-trapped CardDetailDrawer with full token/budget/evidence breakdown.',
    summaryHe:
      'שלב 2: לוח תור מלא (ממתינות, בביצוע, חונות להחלטה, הושלמו היום) עם סינון, חיפוש, מצבי ריק ומגירת פרטי כרטיס משודרגת עם לכידת מיקוד ופירוט מלא.',
  },
  {
    version: '0.1.0',
    stage: 1,
    date: '2026-12-29',
    summaryEn:
      'Stage 1 foundation: Liquid Glass app shell, RTL/LTR & light/dark tokens, Overview screen with mock snapshot, /health endpoint, and error logging by version.',
    summaryHe:
      'שלב 1 תשתית: מעטפת Liquid Glass, אסימוני עיצוב RTL/LTR ומצב בהיר/כהה, מסך סקירה עם תמונת מצב מדומה, נתיב /health ויומן שגיאות לפי גרסה.',
  },
];
