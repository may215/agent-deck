export const APP_VERSION = '3.2.0';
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
    version: '3.2.0',
    stage: 7,
    date: '2027-01-01',
    summaryEn:
      'Self-healing watchdog (`v3.2.0`) — Meir does not need to supervise. A new zero-dependency service (`watchdog/watchdog.mjs`, 18 offline tests) automatically reacts to stuck cards, no work/idle runner with pending cards, runner/collector/app down, stale locks, empty queue and failures: restart hung or down runner with cooldown + hourly cap, restart collector/app via launchctl kickstart, remove dead-pid locks, kick idle runners, refill empty queues atomically from a work source or write a throttled work request, requeue recent failed/timeout cards up to a retry cap and escalate repeated or budget failures to needs-me. Every automatic action goes to a bounded redacted audit log (`watchdog-audit.jsonl`) and an automatic-actions report (`watchdog-report.json` + Hebrew Markdown), respects Shabbat/chag via the existing guard, supports `--dry-run`, `--status`, `--report`, a single-instance lock and a LaunchAgent template. README, CHANGELOG and watchdog docs updated; no push/merge without approval.',
    summaryHe:
      'watchdog מרפא עצמו (`v3.2.0`) — מאיר לא צריך להשגיח. שירות חדש ללא תלויות (`watchdog/watchdog.mjs`, 18 בדיקות אופליין) מגיב אוטומטית לכרטיס תקוע, אין עבודה/runner פנוי עם כרטיסים ממתינים, runner/collector/app למטה, נעילות ישנות, תור ריק וכשלים: הפעלה מחדש של runner תקוע/למטה עם צינון ומכסה שעתית, הפעלת collector/app דרך launchctl kickstart, ניקוי נעילות של תהליכים מתים, דחיפת runner פנוי, מילוי תור ריק ממקור עבודה או כתיבת בקשת עבודה עם צינון, החזרת כרטיסים שנכשלו/פסק זמן לניסיון חוזר עד מכסה וחניה של כשלים חוזרים/תקציב ל-needs-me. כל פעולה אוטומטית נרשמת ביומן audit מוגבל ומסונן (`watchdog-audit.jsonl`) ובדוח פעולות אוטומטיות (`watchdog-report.json` + Markdown בעברית), מכבד שבת/חג דרך ה-guard הקיים, עם `--dry-run`, `--status`, `--report`, נעילה חד-מופעית ותבנית LaunchAgent. README, CHANGELOG ותיעוד watchdog עודכנו; בלי push/merge בלי אישור.',
  },
  {
    version: '3.1.0',
    stage: 7,
    date: '2027-01-01',
    summaryEn:
      'Experiment lane allocation first slice (`v3.1.0`): every idea or experiment enters a lane immediately, even tiny ones; the system supports 100 lanes (not 1–2). Two protected priority lanes for Meshiv and optiflow hold reserved slots that experiment lanes can never consume, protected lanes cannot be removed or downgraded and always outrank experiments. Features: per-lane queue (protected first, lane/job priority, FIFO), exclusive claim lease with SHA-256-only token, hard timeout that heartbeats cannot extend (sweep requeues or parks after max attempts), proof-gated done reusing the verification receipt gate, and read-only per-lane/protected-lane measurement (wait/cycle/p95/throughput/tokens/time). Offline `factory/lane-allocator.mjs`, 9 new tests (38 factory tests total), docs updated; no publish without approval.',
    summaryHe:
      'הקצאת מסלולים לניסויים — חתיכה ראשונה (`v3.1.0`): כל רעיון או ניסוי נכנס מיד לעבודה במסלול, אפילו קטן; המערכת תומכת ב-100 מסלולים (לא 1–2). שני מסלולי עדיפות מוגנים ל-Meshiv ול-optiflow מחזיקים מקומות שמורים שניסויים לא יכולים לצרוך; אי אפשר להסיר או להנמיך את המסלולים המוגנים והם תמיד מעל ניסויים. כולל: תור לכל מסלול (מוגן קודם, עדיפות מסלול/ניסוי, FIFO), claim בלעדי עם lease ואסימון כ-SHA-256 בלבד, timeout קשיח שדופק heartbeat לא מאריך (sweep מחזיר לתור או חונה אחרי מקסימום ניסיונות), done רק עם receipt אימות אמיתי, ומדידה בקריאה בלבד לפי מסלול ולפי מסלולים מוגנים (המתנה/מחזור/p95/תפוקה/טוקנים/זמן). מודול אופליין `factory/lane-allocator.mjs`, 9 בדיקות חדשות (38 בדיקות מפעל סה״כ), תיעוד מעודכן; בלי פרסום בלי אישור.',
  },
  {
    version: '3.0.0',
    stage: 7,
    date: '2026-01-01',
    summaryEn:
      'Agent Software Factory release (`v3.0.0`): Agent Deck is now positioned as an Agent Software Factory — a distributed company that ships software continuously. The software factory layer (`factory/core.mjs`, `factory/operations.mjs`) implements real, offline, tested capabilities: multi-host queue/claim/lease distribution, lane-aware jobs, observability snapshots (queue, lanes, hosts, verification, errors, usage, inbox, brain), structured error envelopes with lease-expiry retry/park, verification proof gate (done only with a real receipt), persistent decision inbox for human approvals, and a searchable, bounded company brain for lessons/decisions/playbooks. README tagline, keywords and capability documentation updated; real Meshiv and OptiFlow light banners added.',
    summaryHe:
      'גרסת Agent Software Factory (`v3.0.0`): Agent Deck מוצב מעתה כמפעל תוכנה מבוזר (Agent Software Factory) — חברה מבוזרת שמייצרת תוכנה ברציפות. שכבת המפעל (`factory/core.mjs`, `factory/operations.mjs`) מממשת יכולות אמיתיות, אופליין ובדוקות: הפצת תור/claim/lease בין כמה מכונות, מסלולים (lanes), תצפית (תור, מסלולים, מארחים, אימות, שגיאות, שימוש, תיבת החלטות ומוח החברה), מעטפות שגיאה מובנות עם ניסיון חוזר/חניה בפקיעת lease, שער אימות (done רק עם receipt אמיתי), תיבת החלטות מתמשכת לאישורי אדם, ומוח חברה מתמשך וניתן לחיפוש (לקחים, החלטות, playbooks). תגית README, מילות מפתח ותיעוד היכולות עודכנו; נוספו באנרים בהירים אמיתיים של משיב ו-OptiFlow.',
  },
  {
    version: '2.9.0',
    stage: 7,
    date: '2026-12-31',
    summaryEn:
      'Worker patterns release (`v2.9.0`): opt-in git worktree isolation per running card with safe creation/cleanup and read-only merge-conflict checks before manual merge; automatic verification receipts parsed from real tool output/exit codes (verified-done never trusts agent prose); file-overlap warnings between parallel lanes/worktrees on the same repo; warn-only watchdog thresholds (stall, repeated identical failures, high turns) that never abort; and a compact per-card summary (git commits/uncommitted files, verification receipts, overlap warnings, watchdog warnings) shown in the card drawer in HE/EN.',
    summaryHe:
      'גרסת דפוסי עובדים (`v2.9.0`): בידוד git worktree נבחר לכל כרטיס רץ עם יצירה/ניקוי בטוחים ובדיקת קונפליקטים בקריאה בלבד לפני merge ידני; קבלות אימות אוטומטיות מחילוץ פלט וקודי יציאה אמיתיים (verified-done לא סומך על טענת הסוכן); אזהרות חפיפת קבצים בין מסלולים/worktrees במקביל על אותו ריפו; ספי watchdog לאזהרה בלבד (תקיעה, כשלים זהים חוזרים, תורות גבוהים) בלי abort; ותקציר קומפקטי לכל כרטיס (קומיטים/קבצים לא-מקומיטים, קבלות אימות, אזהרות חפיפה ו-watchdog) במגירת הכרטיס בעברית/אנגלית.',
  },
  {
    version: '2.8.0',
    stage: 7,
    date: '2026-12-31',
    summaryEn:
      'Lane-colored card frames (`v2.8.0`): every card has a consistent frame color by lane (main = blue, side = purple, unknown = neutral slate) with a visible text tag (Main / Side / Unknown) across the board columns (waiting, running, parked, done, failures), card details, search palette, token list and needs-me inbox. A visible lane color legend sits on the board; colors pass WCAG AA contrast in light and dark themes; frames never rely on color alone and keep focus, running and parked states visible.',
    summaryHe:
      'מסגרות צבעוניות לפי מסלול (`v2.8.0`): לכל כרטיס מסגרת בצבע עקבי לפי המסלול (ראשי = כחול, צד = סגול, לא ידוע = אפור ניטרלי) עם תג טקסט גלוי (ראשי / צד / לא ידוע) בכל עמודות הלוח (ממתין, רץ, חונה, הסתיים, כשלים), בפרטי הכרטיס, בחיפוש, ברשימת הטוקנים ובתיבת "צריך אותי". מקרא צבעים גלוי מוצג בלוח; הצבעים עוברים ניגודיות WCAG AA בהיר וכהה; המסגרת אף פעם לא מסתמכת על צבע בלבד ושומרת על פוקוס ומצבי ריצה/חניה.',
  },
  {
    version: '2.7.0',
    stage: 7,
    date: '2026-12-31',
    summaryEn:
      'Card Timeout Watchdog (`v2.7.0`): the bridge enforces a per-card time budget (`timeout_minutes`) and a heartbeat with start time, last update and last progress (tokens, session event or file). No progress past the stall limit, or total budget exceeded even while heartbeating, is an explicit timeout failure: the session is safely interrupted, the card is returned to the queue with attempt+1, elapsed/limit/reason and what changed since the previous attempt, and after max attempts it is parked in needs-me with evidence. Lane/directory/claim locks are released so the queue continues to the next card. The collector attaches elapsed/limit/heartbeat/attempt/timeout metadata and the deck shows it per card (HE/EN).',
    summaryHe:
      'שומר זמן timeout לכרטיסים (`v2.7.0`): הגשר אוכף תקציב זמן לכל כרטיס (`timeout_minutes`) ודופק heartbeat הכולל זמן התחלה, עדכון אחרון והתקדמות אחרונה (טוקנים, אירוע סשן או קובץ). אין התקדמות מעבר לגבול התקיעה, או חריגת תקציב זמן כולל אפילו עם דופק, הם כשל timeout מפורש: הסשן נעצר בבטחה, הכרטיס חוזר לתור עם מספר ניסיון+1, זמן שעבר/גבול/סיבה ומה השתנה מאז הניסיון הקודם, ואחרי מקסימום ניסיונות הוא עובר ל"צריך אותי" עם ראיות. תפיסות המסלול/תיקייה/כרטיס משוחררות כדי שהתור ימשיך לכרטיס הבא. האספן מצרף זמן שעבר/גבול/דופק/ניסיון/סיבת timeout והדק מציג אותם לכל כרטיס (עברית/אנגלית).',
  },
  {
    version: '2.6.0',
    stage: 7,
    date: '2026-12-31',
    summaryEn:
      'Delta 23 — Exclusive Card Claim & History (`v2.6.0`): a card can be claimed by exactly one agent at a time. The bridge uses an atomic claim store with a holder (agent, lane, pid, session), lease renewal and an expiry watcher; a second claimant is denied and shown on the board as a listener. Every claim, denial, release, expiry and card lifecycle transition is appended to a timestamped card history (`card-history.jsonl`). The collector reads the fixed safe claim/history artifacts (2 MiB cap, symlink-safe, redacted, token hashes never exposed), attaches holder/listeners/history to each card, and the deck shows a Claim Monitor strip, holder/lease/listener badges on queue cards, and a full timestamped Card Claim & History panel in the card drawer (HE/EN, accessible).',
    summaryHe:
      'דלתא 23 — תפיסת כרטיס בלעדית והיסטוריה (`v2.6.0`): כרטיס יכול להיתפס על ידי סוכן אחד בלבד בכל רגע. הגשר משתמש במאגר תפיסות אטומי עם מחזיק (סוכן, מסלול, pid, סשן), חידוש חכירה ומאזין שפג תוקפו; סוכן שני שמנסה לתפוס נדחה ומוצג על הלוח כמאזין. כל תפיסה, דחייה, שחרור, פקיעה ומעבר מצב של הכרטיס נרשמים להיסטוריית כרטיס עם חותמות זמן (`card-history.jsonl`). האספן קורא את קבצי התפיסות וההיסטוריה הקבועים והבטוחים (תקרת 2 MiB, ללא מעקב אחר קישורים סימבוליים, מיסוך סודות והסתרת hash של אסימון), מצרף מחזיק/מאזינים/היסטוריה לכל כרטיס, והדק מציג פס מאזין תפיסות, תגי מחזיק/חכירה/מאזינים על כרטיסי התור ומגירת תפיסת כרטיס והיסטוריה מלאה עם חותמות במגירת הכרטיס (עברית/אנגלית, נגיש).',
  },
  {
    version: '2.5.0',
    stage: 7,
    date: '2026-12-31',
    summaryEn:
      'Launch Demo Video (`v2.5.0`): added the sanitized 45-second vertical (1080x1920) Agent Deck demo video package under demo-video/ — English light Liquid Glass UI, persistent DEMO badge, burned-in English captions, original royalty-free synthesized music, published preview still gated on Meir approval, with a reproducible Playwright capture script, SRT captions, poster and scripts. No app behavior changed.',
    summaryHe:
      'וידאו דמו להשקה (`v2.5.0`): נוסף חבילת וידאו דמו אנכי (1080x1920) באורך 45 שניות תחת demo-video/ — ממשק אנגלי בהיר בסגנון Liquid Glass, תג DEMO קבוע, כתוביות אנגליות צרובות, מוזיקה מקורית חופשית synthesized, תצוגה מקדימה למאיר לפני פרסום, עם סקריפט לכידה משוחזר, כתוביות SRT, פוסטר וסקריפטים. לא שונה שום התנהגות אפליקציה.',
  },
  {
    version: '2.4.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Immediate Progress Events (`v2.4.0`): the deck reports progress the moment it happens instead of sampling. The bridge appends an immediate event for card started, done, failed, stuck, queue empty, STOP and manual disconnect to a bounded event log and keeps an atomic heartbeat fresh; the collector pushes new events over SSE right away with a stream heartbeat, reconnects from `Last-Event-ID`/`since` without duplicates, and serves `/api/events` for replay; the deck updates live over SSE, shows a localized Progress Events log with heartbeat status, and falls back to polling only when the stream drops. Includes deterministic regression tests for done, failed and stuck events.',
    summaryHe:
      'אירועי התקדמות מיידיים (`v2.4.0`): הדק מדווח על התקדמות ברגע שהיא קורית במקום דגימה. הגשר מוסיף אירוע מיידי לכרטיס שהתחיל, הסתיים, נכשל, נתקע, לתור ריק, ל־STOP ולניתוק ידני ביומן אירועים חסום ושומר heartbeat אטומי; האספן דוחף אירועים חדשים ב־SSE מיד עם heartbeat לזרם, מתחבר מחדש לפי `Last-Event-ID`/`since` בלי כפילויות ומגיש `/api/events` לשחזור; הדק מתעדכן חי דרך SSE, מציג יומן אירועי התקדמות מתורגם עם מצב heartbeat, וחוזר לסקר רק כשהזרם נופל. כולל טסטי רגרסיה דטרמיניסטיים לאירועי הושלם, נכשל ונתקע.',
  },
  {
    version: '2.3.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Waiting-card watchdog (`v2.3.0`): a card waiting without a run for over 10 minutes now raises an alert with its exact reason (directory/lane lock with holder, overdue retry wait, or stale processed marker) and recovers automatically. The bridge tracks waiting since per card, releases overdue retry waits, un-marks orphaned processed cards with no report so they run, and reports the alert in the waiting file and queue outbox. The collector reads waiting files and shows a localized waiting-stuck alert with reason, age and holder; waiting cards blocked by a live lock run automatically once the lock frees.',
    summaryHe:
      'זקיף כרטיס ממתין (`v2.3.0`): כרטיס שממתין בלי ריצה מעל 10 דקות מתריע עכשיו עם הסיבה המדויקת (נעילת תיקייה/נתיב עם המחזיק, המתנת ניסיון חוזר שחלפה, או סימון processed יתום) ומתאושש אוטומטית. הגשר עוקב אחרי מועד ההמתנה לכל כרטיס, משחרר המתנת ניסיון חוזר שחלפה, מסיר סימון processed מיתום ללא דוח כדי שירוץ, ומדווח על ההתראה בקובץ ההמתנה ובתפוקת התור. האספן קורא את קבצי ההמתנה ומציג התראת המתנה עם סיבה, גיל ומחזיק; כרטיס שחסום על נעילה חיה רץ אוטומטית כשהנעילה משתחררת.',
  },

  {
    version: '2.2.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Lessons & Prevention Release (`v2.2.0`): Analyzed today’s five failures — token budget, collector 502, needs-me misclassification, locale reset on refresh, and cards cut off without work — and shipped root-cause fixes, regression tests and automatic prevention rules for each. The deck now shows a Lessons panel with root cause, fix, regression test and live prevention status per failure. Added observed-input budget floor so unworkable child cards are parked with evidence instead of being cut off without work; collector proxy retries and serves last-good stale cache; strict current-day explicit needs-me classification; persisted locale/screen; single guard lock and health-probe restart.',
    summaryHe:
      'גרסת לקחים ומניעה (`v2.2.0`): נותחו חמשת כשלי היום — תקציב טוקנים, 502 מאספן, סיווג שגוי של דורש טיפול, איפוס שפה ברענון וכרטיסים שנקטעים בלי עבודה — וכל אחד קיבל תיקון שורש, טסט רגרסיה וכלל מניעה אוטומטי. הדק מציג פאנל לקחים עם שורש, תיקון, טסט רגרסיה ומצב מניעה לכל כשל. נוסף גבול קלט נצפה לתקציב כך שכרטיסי ילד לא ישימים חונים עם ראיה במקום להיקטע בלי עבודה; פרוקסי האספן מנסה שוב ומגיש תמונת מצב תקינה כמסומנת stale; סיווג דורש טיפול מפורש ולהיום בלבד; שמירת שפה ומסך; ושומר יחיד עם lock ובדיקת בריאות.',
  },

  {
    version: '2.1.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Delta Plan Complete (`v2.1.0`, Deltas 1–10): Added per-provider/model 5h & weekly quota gauges with burn-down forecast, once-per-crossing `70/85/95%` alerts, manual quota limit overrides, and honest disabled Read-Only kill switch; per-session stacked Context Composition (`history`/`files`/`tools`/`system`) with `>=80%` amber & compaction prediction in `SessionDetailDrawer`; read-only git Changes, Commits, CI Checks & PR summary with secret path redaction in `CardDetailDrawer`; Overnight Report, stored snapshot timeline scrubber, retention days + purge, 3-session compare deltas & JSON history export; safe Config Health probes (`health.checks[]` + `lastCheckedAt`); fictional Claude Code / Codex / `queue.json` adapter fixtures & normalizers; two-host Tailscale/token-verified merge; Messaging Routing Matrix with dedupe, overnight quiet-hours wrap & zero-secret payload guard; 15-second reversible Control Plane Undo Window; `⌘K` Keyboard Command Palette, Cost Forecast & Anomaly Alerts, and `docs/ADAPTER_SDK.md` + `docs/LAUNCH_PACK.md`.',
    summaryHe:
      'השלמת תוכנית הדלתא (`v2.1.0`, דלתאות 1–10): נוספו מדי מכסה ל־5 שעות ולשבוע לכל ספק/מודל עם תחזית שחיקה, התרעות חד־פעמיות בחציית `70/85/95%`, עקיפת מכסות ידנית בהגדרות ומתג STOP מושבת בכנות במצב קריאה בלבד; פירוט הרכב הקשר לסשן (`היסטוריה/קבצים/כלים/מערכת`) עם התרעת `80%+` וחיזוי דחיסה במגירת סשן; סיכום שינויי Git בקריאה בלבד, קומיטים, בדיקות CI ו־PR עם הסתרת נתיבי סודות במגירת כרטיס; דוח לילה, ציר זמן של תמונות מצב שמורות, הגדרת שמירת היסטוריה, פערי השוואה בין 3 סשנים וייצוא JSON; בדיקות בריאות תצורה חסינות קריסה (`health.checks[]` + זמן בדיקה אחרון); מתאמי דוגמה ל־Claude Code / Codex / `queue.json`; מיזוג שני מארחים מאומת אסימון ו־Tailscale; מטריצת ניתוב הודעות עם מניעת כפילויות, שעות שקט חוצות חצות וללא דליפת סודות; חלון ביטול של 15 שניות במישור הבקרה v2; לוח פקודות מקלדת `⌘K`, תחזית עלות ואנומליות, ומסמכי `docs/ADAPTER_SDK.md` ו־`docs/LAUNCH_PACK.md`.',
  },
  {
    version: '2.0.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Forward Plan Stages B–F (`v2.0.0`): Added Collector & Security Depth strip (`opencode.db` query-only, `opencode serve`, local SQLite history store, localhost/Tailscale endpoint verification & secret redaction), Multi-Tool Agent Adapters (`OpenCode`, `Claude Code`, `Codex`, `queue.json` schema validation + Queue/Sessions tool filters), Remote Hosts & Stale-Host Alerting (`Localhost`, `Tailscale`, `Signed Push` badges + host filters), Guarded `v2` Control Plane & Audit Trail (`ControlMcpScreen` + `ControlConfirmModal` + `CardDetailDrawer` v2 actions gated by explicit Arm toggle + modal confirmation + required audit reason while keeping Read-Only `v1` default), Read-Only MCP "Ask the Deck" inspector (`aiAnalyze` OFF by default), and `docs/ROADMAP.md` + `docs/ADAPTERS.md`.',
    summaryHe:
      'תוכנית ההמשך שלבים B–F (`v2.0.0`): נוספו פס עומק מאסף ואבטחה (`opencode.db` בקריאה בלבד, `opencode serve`, מאגר היסטוריה SQLite, אימות כתובות localhost/Tailscale ומיסוך סודות), מתאמי כלים מרובים (`OpenCode`, `Claude Code`, `Codex`, `queue.json` כולל סינון בלוח התור ובסשנים), ניטור מארחים מרוחקים והתרעת מארח מיושן (`Localhost`, `Tailscale`, `Signed Push`), מישור בקרה `v2` מוגן (דרוש חימוש מפורש + חלון אישור + נימוק חובה ביומן ביקורת בלתי ניתן לשינוי תוך שמירה על קריאה בלבד כברירת מחדל), מפקח MCP "שאל את הדק" (ניתוח AI כבוי כברירת מחדל), ומסמכי `docs/ROADMAP.md` ו־`docs/ADAPTERS.md`.',
  },
  {
    version: '1.1.0',
    stage: 7,
    date: '2026-12-30',
    summaryEn:
      'Stage 7 (Final UI Release v1.1.0) + Bug & Localization Fixes: Eliminated duplicate Simulate-live label in English top bar, fixed reset-all-settings toast to display in the restored default English locale, and localized remaining UI literals. Added full Needs-Me Inbox (permission/question/error/stuck/queue-empty/STOP/mismatch/quota with local-only snooze/mark-seen, nav badge, honest desktop notification placeholder), full Metrics & Graphs screen (KPI sparklines, period compare, throughput/cycle/wait/rates/cost-per-verified/burn-down/compactions/agent mix, Liquid Area, Stacked Bars, Hour×Day Heatmap, Agent→Tool→Outcome Sankey, RTL chart mirroring, accessible data tables, CSV/JSON/PNG export, reconciled with Tokens/Reports), 5h & Weekly Quota gauges (70/85/95%), Loop Detection, Context Composition, Changes view (commits/diffs/PR/CI), Session History Replay + 3-session compare, Config Health diagnostics (Hooks/Settings/Skills/MCP/Model server), and Messaging Integrations in Settings (Slack/Discord/Telegram/Email/Webhook with masked secrets, routing, quiet-hours/Shabbat parity, dedupe/cooldown, and honest Demo test button).',
    summaryHe:
      'שלב 7 (גרסה סופית v1.1.0) + תיקוני באגים ותרגום: הוסרה כפילות תווית הדמיה חיה בסרגל העליון באנגלית, תוקן טוסט האיפוס להצגת שפת ברירת המחדל המשוחזרת, והושלם תרגום כלל המחרוזות. נוספו: תיבת "דורש טיפול" (Needs-Me) עם סינון, השתקה/סימון כנקרא מקומיים, תגית מונה בתפריט ובדיקת הרשאת התראות דמו כנה; מסך מדדים וגרפים מלא (שטח נוזלי, עמודות נערמות, מפת חום שעה×יום, תרשים Sankey סוכן→כלי→תוצאה, ספארקליינים, השוואת תקופות, היפוך גרפים ב-RTL, טבלאות נגישות, ייצוא CSV/JSON/PNG וסנכרון מלא מול טוקנים ודוחות); מדי מכסה (5 שעות ושבועי 70/85/95%), זיהוי לולאות, הרכב הקשר ותצוגת שינויים (קומיטים/דיפים/PR/CI); שחזור ציר זמן והשוואת עד 3 סשנים + בריאות תצורה (Hooks/Settings/Skills/MCP/Model Server); ואינטגרציות הודעות בהגדרות (Slack/Discord/Telegram/Email/Webhook עם מיסוך סודות ושליחת בדיקת דמו כנה).',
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
