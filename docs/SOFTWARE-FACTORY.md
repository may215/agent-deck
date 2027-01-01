# מפעל התוכנה של מאיר — תוכנית מלאה + חתיכה ראשונה בטוחה

תאריך: 01.01.2027 · סטטוס: תוכנית מאושרת-לבדיקה, F1 + שכבת התפעול (`factory/operations.mjs`) + הקצאת מסלולים לניסויים (`factory/lane-allocator.mjs`) מומשו ונבדקו (38/38 בדיקות אופליין) בגרסה 3.1.0. בלי שרתים, בלי רשת, בלי סודות.
מסמך זה הוא שכבת התיאום שמעל Agent Deck (`~/agent-deck`) — Agent Deck נשאר ה־control deck (תור, סשנים, טוקנים, הוכחת done), והמפעל מוסיף מכונות, leases, כישלון מכונה, ניתוב מודלים ותקציבים.

---

## 1. מיפוי מכונות ויכולות (עובדות שאומתו 01.01.2027)

| מכונה | מה ידוע (מאומת) | תפקיד מוצע | מגבלות / מה חסר |
|---|---|---|---|
| **Mac (M1 Pro, 32GB)** | `Apple M1 Pro`, 32GB RAM, דיסק 460GB אך **רק ~33GB פנויים**, Tailscale `100.64.109.116`, Node 26, OpenCode + Agent Deck רצים כאן | **Control plane + worker L1**: orchestrator, builder, auditor, qa, routing, collector | מקום דיסק מוגבל — worktrees ושמירות צריכות ניקוי; לא להעמיס 5 builders במקביל |
| **Dell עם GPU 2GB** | לפי מאיר קיים; ב־Tailscale מופיעים `maysoft-vostro-5490` (linux) ו־`muse` (לא משויכים ודאית ל־Dell/GPU). **טרם הורץ עליו כלום** | worker L2: builder עם מודל API בענן + scout/grepper/embeddings מקומיים; לא builder מקומי כבד | 2GB VRAM מריץ רק מודלים קטנים מכומתים (0.5B–1.5B, אולי 3B Q4 בקושי) — **לא** מריץ DeepSeek/GLM/Qwen גדול. חייב probe לקריאה בלבד + בידוד מאושר לפני עבודה |
| **Hetzner VPS `116.203.158.115`** | Production: Coolify, Caddy, Postgres, 9 אפליקציות staging, גיבוי R2 | **אסור כעובד**. אולי בעתיד worker VPS נפרד (L3) | לא לגעת בפרודקשן. שרת עובד נפרד דורש אישור מאיר ותשלום נוסף |
| **Tailscale — `e63dda97e16b`** | linux, offline 109 ימים | לא זמין | לא לתכנן עליו |
| **Redmi Note 14** | Android, offline 2 ימים | לא עובד (אולי צופה/התראות בעתיד) | — |
| **Cloudflare** | R2 כבר משמש לגיבויים; Tunnel/Access אפשריים | ingress מאובטח ל־Agent Deck, דשבורד סטטי, התראות — **לא** מריץ build/טסטים | Workers: CPU קצר, בלי GPU, בלי toolchain/repo מתמשך. אין ליצור חשבון/משאב חדש בלי אישור |
| **ספקי LLM** | Alibaba token plan (בתשלום: `deepseek-v4.1-flash-1214`, `glm-5.3`, `qwen4-max`), OpenCode free models, NVIDIA NIM, TokenRouter, `llmstudio_local` (qwen3-8b על Mac), `freellmapi` מקומי | ראו סעיף 6 | מפתחות/טוקנים חיים רק ב־env המקומי של כל מכונה — אף פעם לא בתור/כרטיס/state/לוג |

**פער ידע שנשאר לסגירה:** איזו מכונה בדיוק היא "Dell שני עם GPU 2GB", אילו כלים מותקנים עליה (Node/Python/Docker/Godot/OpenCode), כמה RAM/דיסק פנוי, והאם Tailscale מחובר. זה נסגר ב־F2 (probe לקריאה בלבד) ורק לאחר אישור מאיר.

---

## 2. ארכיטקטורה

```
      ┌──────────────────────── Mac (control plane) ────────────────────────┐
      │  Agent Deck collector (read-only)  +  Factory Coordinator (single   │
      │  writer: machines, jobs, leases, proofs, budgets, audit)            │
      │  HTTP/CLI על 127.0.0.1 או Tailscale בלבד, token מ-env               │
      └───────────────▲──────────────────────────────▲──────────────────────┘
             poll/claim│heartbeat                     │poll/claim│heartbeat
      ┌───────────────┴──────────┐        ┌──────────┴─────────────────────┐
      │ Mac worker (L1 worktree) │        │ Dell worker (L2 user/container)│
      │ project A worktree       │        │ project B worktree             │
      │ OpenCode + model route   │        │ OpenCode + model route         │
      │ receipt -> proof gate    │        │ receipt -> proof gate          │
      └──────────────────────────┘        └────────────────────────────────┘
             (עתידי, באישור) worker VPS נפרד L3 / Cloudflare Access dashboard
```

- **Control plane יחיד כותב state** (Mac). עובדים לא נוגעים ב־state; הם polling/claim/heartbeat/complete דרך API/CLI עם token. אף worker לא פותח פורט נכנס.
- **Agent Deck** מציג: מכונות + heartbeat, תור/רץ/חנה, טוקנים מול תקציב, פעריםระหว่าง "דווח done" ל־"אומת done". אפשר לשמור על `collector-lite` multi-project ולהוסיף שכבת factory ל־snapshot.
- **ברירת מחדל שמרנית:** dispatcher כבוי עד אישור; אין publish/commit/push/merge/deploy אוטומטי; ה־factory רק מייצר artifacts ובקשות אישור.

---

## 3. בידוד פרויקטים (מדורג — עובד לא מקבל עבודה לפני `isolationVerified: true`)

| רמה | מה זה | למי | מה מונע |
|---|---|---|---|
| **L0** | קריאה בלבד (collector, דוחות) | כל מכונה | כתיבה בכלל |
| **L1** | worktree נפרד per project + `allowedDirectories` + allowlist משתני env + `realpath` | Mac (מותר מיידית אחרי F4) | כתיבה מחוץ לפרויקט, דליפת סודות מ־env, התנגשות בין כרטיסים על אותו עץ |
| **L2** | משתמש OS ייעודי או קונטיינר per worker: רק תיקיית הפרויקט mount, בלי מפתחות SSH של המכונה, בלי docker socket, יציאה לרשת רק ל־LLM APIs + Tailscale | Dell / מכונות נוספות | הסלמה למכונה, קריאת קבצים אישיים, פגיעה בפרויקט אחר |
| **L3** | VPS/VM נפרד/disposable per project, snapshot לפני ואחרי, בלי גישה לפרודקשן | עתידי, באישור | פרץ בין לקוחות/פרויקטים |

כללים קשיחים:
- פרויקט = `basename` של תיקייה מנורמלת (לא `card.project` חופשי) — כמו `docs/isolation.md` הקיים של Agent Deck.
- **כרטיס פעיל אחד לפרויקט** בכל הזמן (lock ברמת coordinator + lock תיקייה ברמת worker).
- תיקיית עבודה מלוכלכת של worker שמת = **quarantine**; הניסיון הבא מתחיל מ־worktree נקי; אין merge אוטומטי של עבודה שלא עברה proof + auditor.
- STOP גלובלי/lane קיים ב־Agent Deck — ה־coordinator מכבד אותו ואינו מושך עבודה חדשה.

---

## 4. תור, claim, heartbeat וכשל מכונה (מומש בחתיכה הראשונה)

- **Job** = כרטיס: `id, project, lane, role, taskClass, priority, tokenBudget, timeBudgetMs, maxAttempts (1–5), payload` (בלי סודות).
- **Claim** אטומי: רק מכונה עם `roles: ['worker', ...]`, `isolationVerified: true` ו־`isolation != none`; בחירת עדיפות ואז FIFO; פרויקט תפוס לא נטען; תקציב יומי נבדק לפני claim.
- **Lease** ל־30–120 שניות + **fencing token** אקראי (48hex). ה־state שומר רק `sha256(token)`; ה־token הגולמי מוחזר פעם אחת ל־worker. אף פעם לא בלוג/state/audit.
- **Heartbeat** מאריך lease רק לבעלים עם ה־token הנכון; heartbeat אחרי פקיעת lease נדחה.
- **Sweep** (רץ כל כמה שניות): lease שפג → אם `attempts < maxAttempts` הכרטיס חוזר ל־queued למכונה אחרת; אחרת → `parked` עם `lease_expired_max_attempts` ודורש אדם. אין לולאת retry אינסופית.
- **מכונה מתה/offline** מזוהה לפי heartbeat חסר (grace = lease), לא לפי ping. Worker אחר מרים את הכרטיס; הכרטיס הישן לא יכול להשלים עם token ישן (נדחה).
- **Audit** append-only מקוצר ב־state: enqueue/claim/heartbeat/expired/requeued/parked/proof rejected/done — בלי סודות.

---

## 5. אימות הוכחה לפני done (Proof Gate)

`done` נקבע **רק** מ־receipt שמקורו בהרצת בדיקה אמיתית, לא מדיווח הסוכן:

| בדיקה | כלל |
|---|---|
| זהות | `proof.jobId`, `proof.machineId`, `proof.leaseToken` תואמים ל־lease הפעיל (hash) |
| self-report | `selfReported: true` או היעדר receipt → `proof_rejected` |
| פקודה | חייבת להתאים ל־verification command מוכר (`node --test`, `npm test`, `pytest`, `go test`, `godot --headless`, וכו') |
| תוצאה | `exitCode === 0`; `finishedAt >= startedAt`; לא בעתיד (>60s סחף) |
| ראיות | ≥1 ראיה: נתיב יחסי בטוח (בלי `..`, בלי נתיב מוחלט) + `sha256` תקין |
| ספירות | אם קיימות: `fail === 0` וגם `pass > 0` |
| סודות | receipt שמכיל שדה/ערך דמוי סוד נדחה |

receipt שנדחה לא משנה סטטוס הכרטיס. הכרטיס נשאר `running` (או שפג lease ואז sweep מטפל בו). ה־proof נשמר ב־state וב־snapshot להצגה ב־Agent Deck. auditor נפרד עדיין נדרש לפני merge (כמו היום).

---

## 6. ניתוב מודלים לפי עלות/איכות

מיושם ב־`routeModel(providers, request)` עם מדיניות role:

| Role | מינימום איכות | Free מותר? | בחירה | דוגמה |
|---|---|---|---|---|
| orchestrator / builder / advisor / auditor / qa | 4/5 | **לא** | איכות תחילה, then עלות | Alibaba `deepseek-v4.1-flash-1214` |
| scout / grepper | 2/5 | **כן** | free/זול תחילה, then איכות | OpenCode free (`hy4-flash-free`, `mimo-v2.6-flash-free`) → fallback מקומי |

- **אין route** (תקציב קטן מדי / quota נגמר / אין ספק שעומד במדיניות) → `no_route`; הכרטיס לא רץ ולא "מוריד" builder למודל חינמי. מחזיר `parked`/needs-me.
- **Quota יומית לספק** נספרת ב־`usedByProvider`; ספק חינמי שנגמר עובר לספק החינמי הבא; נגמרו כולם → נעצר (לא retry loop).
- **fallbacks** מוחזרים כרשימה מסודרת; מעבר לספק חלופי נרשם ב־audit.
- **עלות:** `estCost = estTokens/1000 * costPer1kTokens`; תקציב הכרטיס נבדק לפני ואחרי; חריגה → `parked` עם reason, לא retry.
- בעתיד: כיול quality מנתוני הצלחה אמיתיים (pass rate per model/role) במקום טבלה סטטית — אחרי שיש ≥50 כרטיסים מתועדים.

---

## 7. תקציבי טוקנים וזמן

- **לכרטיס:** `tokenBudget` (חובה, >0), `timeBudgetMs` (חובה, >0), `maxAttempts` 1–5.
- **ליום:** `dailyBudgets`: `tokensGlobal`, `msGlobal`, `tokensByProject[project]` — נבדק לפני claim (לא מושכים עבודה חדשה מעל התקציב) וגם אחרי complete (חריגה → `parked`, גם אם הבדיקות עברו).
- **סשן:** תקרת 90K context (החלטת מאיר 01.01.2027) — נאכפת ב־worker/builder; מעבר → סיום מסודר ודוח, לא המשך.
- **חריגה לא מאבדת עבודה:** ה־proof נשמר, הכרטיס חנה עם `budget_exceeded`/`daily_budget_exceeded`, וממתין להחלטת מאיר (הגדלה/פיצול/ביטול).
- דיווח צריכת tokens/ms/פרויקט/ספק ל־Agent Deck בכל complete.

---

## 8. סודות, הרשאות ואישורים

- **אסור בסודות בתוך המפעל:** `findSecret()` דוחה שדות בשמות `token, apiKey, secret, password, authorization, cookie, privateKey, credentials, env` (אבל מתיר `tokenBudget`, `tokens`, `estTokens`, `maxContext`) וגם ערכים בצורות `sk-…`, `ghp_…`, `github_pat_…`, `AKIA…`, `AIza…`, `Bearer …`, `-----BEGIN … PRIVATE KEY-----`. הבדיקה חלה על machines, jobs, providers ו־proofs.
- **איפה חיים סודות:** רק ב־env/קובץ הרשאה מקומי של המכונה (למשל `passwordFile` של OpenCode). ה־state/queue/reports/audit/snapshot לא מכילים אותם; ה־token של lease נשמר כ־hash בלבד.
- **API של ה־coordinator:** מאזין רק ל־`127.0.0.1` או Tailscale (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) עם token מ־env; לא `0.0.0.0`, לא hostname ציבורי. (אותו קו כמו `collector-lite` guard.)
- **פעולות אסורות בלי אישור מפורש של מאיר לכל פעולה:** commit, push, merge, PR, deploy, פרסום, שליחת מייל/הודעה, יצירת חשבון/משאב/תשלום, התקנת כלים, הרצת פקודות על שרתים (כולל Hetzner/Dell) לפני בידוד מאושר.
- **ברירת מחדל:** ה־factory מייצר קבצים ודוחות בלבד; "בקשת אישור" נפרדת עם diff/סיכום ופקודת הבדיקה. אישור נרשם (מי, מה, מתי, מה אושר) ב־audit.
- **שעות עבודה:** guard של Agent Deck (ראשון–חמישי, שבת/חג עצירה) חל גם על workers; יום שישי רק עם עצירה קשיחה לפני כניסת שבת.

---

## 9. שלבי הרצה וכרטיסים (מוסיפים ל־BOARD.md)

| # | כרטיס | תלוי ב | Done when (פקודה אחת) |
|---|---|---|---|
| **F1** | **חתיכה ראשונה — offline core** (`factory/core.mjs`, `factory/core.test.mjs`, `factory/README.md`) | — | `cd ~/agent-deck && node --test factory/core.test.mjs` exit 0 (12 tests) |
| F2 | Probe מכונות לקריאה בלבד (`factory/probe.mjs`): OS/CPU/RAM/disk/GPU/כלים/Tailscale, פלט מסונן בלי סודות; ברירת מחדל מריץ רק על Mac | F1 | `cd ~/agent-deck && node --test factory/probe.test.mjs` + הרצה יבשה על Mac |
| F3 | Coordinator daemon + persistence + API על loopback/Tailscale עם token מ־env + אימות גבולות; חיבור snapshot ל־Agent Deck collector | F1 | `cd ~/agent-deck && node --test factory/*.test.mjs` + smoke מקומי |
| F4 | Worker סוכן ל־Mac ברמת L1: claim→worktree נקי→הרצת סוכן→receipt→heartbeat; kill-test באמצע כרטיס | F3 | E2E מקומי: כרטיס קטן מסתיים done רק עם receipt; הריגת worker → requeue→worker שני מסיים |
| F5 | Onboarding Dell אחרי אישור מאיר: probe, משתמש/קונטיינר L2, checklist בידוד, `isolationVerified` רק אחרי חתימת מאיר | F2,F4 | probe על Dell + checklist מאושרת + claim ראשון מבדיקה בלבד |
| F6 | חיבור router + מדידת tokens/עלות + תקציבים יומיים ל־bridge/collector/Agent Deck UI | F3 | `node --test factory/*.test.mjs` + בדיקת snapshot עם עלויות |
| F7 | Proof gate + `done` מאומת ב־Agent Deck (reuse `verification-receipts`), חניה ודורש-טיפול | F3 | בדיקת mismatch (דיווח done בלי receipt) מוצגת כאדומה ולא כ־done |
| F8 | אופציונלי באישור: worker VPS נפרד (L3) או Cloudflare Access לדשבורד | F5–F7 | בדיקה שהאתר/ה־API נגישים רק דרך Tailscale/Access |

**מה בחתיכה הראשונה F1 (מומש, ממתין לאישור — בלי commit):**
- `factory/core.mjs`: registry + isolation gate, enqueue/claim/lease/heartbeat/sweep/complete, proof gate, budgets, router, audit, atomic state file אופציונלי, `REFERENCE_PROVIDERS`.
- `factory/core.test.mjs`: 12 בדיקות אופליין (ללא רשת/שרתים/סודות): claim בלעדי, נעילת פרויקט, token כ־hash, heartbeat, מוות מכונה→reclaim→done, max attempts→park, 13 סוגי proof נדחים, תקציב כרטיס/יום, ניתוב free מול premium ו־quota fallback, audit בלי token.
- **לא נכלל בכוונה ב־F1:** API/daemon, probe של מכונות, הרצת סוכן/OpenCode, גישה ל־Dell/Hetzner, שינוי ב־bridge/collector/app, שום commit/push.

---

## 10. סיכונים והחלטות פתוחות למאיר

1. **Dell 2GB** — לאשר זהות המכונה (Tailscale hostname?) והרצת probe לקריאה בלבד; ברירת המחדל היא worker עם מודל ענן, לא מודל מקומי כבד.
2. **מקום בדיסק ב־Mac** — 33GB פנויים; מומלץ ניקוי/מדיניות worktrees לפני F4.
3. **VPS עובד** — אם רוצים worker VPS, עדיף VPS נפרד זול (לא Hetzner הפרודקשן); דורש אישור תשלום.
4. **Cloudflare** — לא מתאים להרצת builds; כן מתאים ל־Access/Tunnel סביב Agent Deck. אין ליצור משאב בלי אישור.
5. **מודל חיובי** — Alibaba token plan הוא המוביל ל־builder/auditor; תקציב יומי גלובלי יוגדר לפני הפעלה ראשונה (הצעה: פיילוט 2–3 כרטיסים קטנים ביום).
6. **מכונה נוספת ב־Tailscale (`muse`)** — מה היא? אם זו ה־Dell עם ה־GPU, יש לעדכן את הטבלה אחרי probe.

---

## 11. סריקת מחשוב חינמי/זמני וחתיכת ניסוי בטוחה (01.01.2027)

מסמך מלא: `docs/FREE-COMPUTE-SCAN.md`. רישום מכונה, דירוג וניסוי: `factory/free-compute.mjs` + `factory/free-compute.test.mjs` + `factory/experiments/safe-bench/`.

| נושא | תוצאה |
|---|---|
| סריקה | 18 ספקים/מסלולים (Colab, Kaggle, Cloudflare, Oracle, GCP, Azure, AWS, Modal, Lightning, GitHub, HF, Fly/Railway/Render, GitLab, Cloud Shell, SageMaker Studio Lab) — כולם ממקורות רשמיים, בלי הרשמה/סודות/משאבים |
| דירוג מוביל | Modal Starter 4.38, GitHub Codespaces 3.83, Cloudflare Workers 3.83, Oracle Always Free 3.80, Kaggle 3.55; Colab Free 2.33 (אסור לאוטומציה) |
| חתיכת ניסוי | `safe-bench-v1`: שרשרת SHA-256 סינתטית + GPU matmul אופציונלי; Node↔Python חתימה זהה; 9/9 בדיקות אופליין |
| חסם | כל הרשמה/חשבון חדש (Modal/Oracle/Kaggle/GCP/Azure/AWS/Lightning) ממתין לאישור מאיר; Cloudflare/R2 הקיים לא נגוע; בלי commit/push |
| בדיקה | `cd ~/agent-deck && node --test factory/free-compute.test.mjs` exit 0 |

---

## 12. הקצאת מסלולים לניסויים — חתיכה ראשונה (01.01.2027, גרסה 3.1.0)

**עיקרון מאיר:** כל רעיון או ניסוי נכנס מיד לעבודה במסלול, אפילו קטן; המערכת
תומכת ב-100 מסלולים (לא 1–2); תגובה מהירה לשוק — ראשון וטוב מנצח.
המימוש: `factory/lane-allocator.mjs` + `factory/lane-allocator.test.mjs` (9 בדיקות אופליין,
סה"כ 38/38 ב-`factory/*.test.mjs`). אופליין, בלי רשת, בלי סודות, בלי commit/push.

| יכולת | מימוש |
|---|---|
| **100 מסלולים** | ברירת מחדל `maxLanes = 100`: 2 מוגנים + עד 98 מסלולי ניסוי; המסלול ה-101 נדחה ב-`lane_limit_reached` והמוגנים לא מפונים. אפשר גם `maxLanes` אחר (3–500). |
| **מסלולי עדיפות מוגנים** | `meshiv` ו-`optiflow` נרשמים תמיד כ-`protected: true`, `priority: 1000`, `reservedSlots: 1` כל אחד; אי אפשר להסיר/להנמיך אותם; הם תמיד מעל כל מסלול ניסוי (עדיפות ניסוי ≤ 100). |
| **מקומות שמורים** | ניסויים מוגבלים ל-`maxConcurrent - reservedTotal` במקומות פעילים; המקומות השמורים נשארים פנויים תמיד ל-Meshiv ול-optiflow (ברירת מחדל: 6 סה"כ, 4 לניסויים, 2 שמורים). |
| **כניסה מיידית** | `submit({ id, project })` — מינימלי; בלי `lane` פרויקט `meshiv`/`optiflow` מנותב למסלול המוגן, וכל פרויקט אחר יוצר אוטומטית `exp-<project>`; רעיון קטן נכנס לתור מיד. |
| **תור** | תור לכל מסלול: מוגן קודם, עדיפות מסלול, עדיפות ניסוי, FIFO; נעילת פרויקט פעיל אחד; `maxConcurrent` לכל מסלול. |
| **claim** | claim אטומי עם lease, fencing token ו-`sha256` בלבד (הטוקן הגולמי מוחזר פעם אחת); שער בידוד מכונה כמו core; heartbeat לא מאריך את ה-deadline. |
| **timeout** | `timeoutMs` לכל ניסוי (ברירת מחדל 5 דק', עד 24 שעות) הוא תקציב קשיח מרגע ה-claim; `sweep()` אחרי deadline: requeue אם נשארו ניסיונות, אחרת `parked` עם `timeout_max_attempts`; completion אחרי deadline נדחה. |
| **אימות** | `done` רק עם receipt אמיתי דרך `core.verifyProof` (זהות job/machine/lease, פקודת אימות, exit 0, זמנים, ראיות sha256, ספירות בדיקה, בלי סודות); self-report/lease שגוי/ראיה שגויה/בדיקה נכשלה/ריצה ארוכה מ-timeout נדחים והניסוי נשאר `running`. |
| **מדידה** | `measure()` בקריאה בלבד: לפי מסלול ולפי מסלול מוגן — submitted/queued/running/done/parked, claims, requeues, timeouts, proofRejected, tokens/ms, avgWaitMs, avgCycleMs; כללי — successRate, avgWait/maxWait, avgCycle/p95/max, avgExecutionMs, throughput בחלון (ברירת מחדל שעה), שימוש ו-slots (active/protected/experiment/reserved/free). |
| **אמינות** | קובץ state אופציונלי נכתב אטומית; raw token לא נשמר בקובץ/לוג/audit; טעינה מתעלמת מ-state פגום או שמכיל סוד; audit מוגבל ובלי סודות. |

**API עיקרי:** `createLaneAllocator({ now, machines, stateFile, maxLanes, maxConcurrent, throughputWindowMs })`
→ `ensureLane/registerLane`, `submit/enqueue`, `claim`, `heartbeat`, `sweep`, `complete`,
`getJob`, `getLane`, `listLanes`, `listJobs`, `measure`, `snapshot`, `machines`.
קבועים: `LANE_ALLOCATOR_VERSION`, `MAX_LANES`, `PROTECTED_LANE_DEFS`, `DEFAULT_TIMEOUT_MS`.

**Done when:** `cd ~/agent-deck && node --test factory/lane-allocator.test.mjs` exit 0 (9/9)
וניתוב מלא: `cd ~/agent-deck && node --test factory/*.test.mjs` exit 0 (38/38).

**לא נכלל בכוונה בחתיכה הראשונה:** daemon/API, probe מכונות, הרצת סוכן/OpenCode,
חיווט ה-UI של Agent Deck ל-`measure()`/`snapshot` (האובייקט מוכן לקולקטור), commit/push/פרסום.
