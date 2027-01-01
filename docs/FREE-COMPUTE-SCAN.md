# סריקת מחשוב חינמי/זמני למפעל התוכנה — 01.01.2027

סטטוס: **מחקר בלבד + חתיכת ניסוי בטוחה מקומית**. בוצע בלי הרשמה, בלי חשבונות
נוספים, בלי קריאת סודות/טוקנים, בלי יצירת משאבים בענן ובלי commit/push.
הכללים: אין עקיפת מגבלות, אין ריבוי חשבונות, אין keep-alive/CPU-burn, ואין
שימוש בחשבון קיים (כולל Cloudflare/R2) בלי אישור מפורש של מאיר.

מקורות: תיעודי הספקים הרשמיים (קישורים בכל סעיף), נבדקו 01.01.2027 מול עמודים
שעודכנו באוגוסט–דצמבר 2026. מכסות ומחירים דינמיים — לפני הרצה אמיתית בודקים
שוב את העמוד הרשמי.

## תמצית החלטה

- **לא נרשמים עכשיו לשום שירות.** כל מה שדורש חשבון חדש/כרטיס/טלפון מחכה
  לאישור מאיר.
- **אם מאיר יאשר חשבון חדש אחד:** Modal Starter הוא המועמד הטכני הטוב ביותר
  ל-GPU/serverless worker (30$ קרדיט compute לחודש, T4/L4/A100, cron ו-sandboxes,
  אוטומציה מותרת) — אבל דורש כרטיס, ויש להגדיר תקרת תקציב לפני הרצה ראשונה.
- **אם מאיר יאשר VPS קבוע חינמי:** Oracle Cloud Always Free (2 OCPU/12GB ARM
  24/7) מתאים ל-worker L3 עם Tailscale ו-poll/claim. חסרונות: חשבון חדש + כרטיס,
  זמינות ARM לא ודאית, ומדיניות idle reclamation (פירוט למטה).
- **בלי חשבון חדש:** Cloudflare Workers בחשבון הקיים מתאים רק לדבק (cron/webhook/
  סטטוס, 10ms CPU לבקשה) — לא למנוע חישוב. GitHub Codespaces על חשבון GitHub
  קיים נותן 60 שעות 2-core בחודש לסביבות פיתוח (עד 12 שעות לסשן, בלי GPU).
  GitHub Actions מותר ל-CI/build/test של הריפו בלבד.
- **ל-GPU חינמי בכמות:** Kaggle Notebooks (2×T4, כ-30 שעות GPU בשבוע + 20 שעות
  TPU) הוא הנדיב ביותר, אבל מותר רק ל-Notebooks של ML/data-science אישי
  ולא-מסחרי, ב-batch; אסור להפוך אותו ל-API endpoint או לעובד מתמשך.
- **Colab Free:** רק Notebook אינטראקטיבי ידני. ToS אוסר SSH/remote desktop,
  הרצה מחוץ לממשק Notebook, עובדים מבוזרים, חשבונות מרובים ו-keep-alive —
  לכן **לא מתאים לעומס סוכנים**.
- **נפסלו/לא זמינים:** SageMaker Studio Lab סגור לנרשמים חדשים (30.07.2026).
  GitHub Actions/Cloud Shell/GitLab CI/HF ZeroGPU אינם compute כללי לסוכנים.

## דירוג משוקלל ל-Agent Deck

מתודולוגיה: ציון 1–5 בכל ממד; `score = 0.30*power + 0.20*stability +
0.25*agentRisk + 0.25*agentDeckFit`. `agentRisk` גבוה = סיכון נמוך יותר לחשבון
בעומס סוכנים/אוטומציה. הציון מחושב ב-`factory/free-compute.mjs`
(`rankProviders()`); הרישום המלא (מכסות, מגבלות, תנאי שימוש, מקורות) שם.

| # | שירות | ציון | כוח | יציבות | סיכון חשבון (5=נמוך) | חיבור ל-Agent Deck | אוטומציה | חשבון/כרטיס |
|---|---|---|---|---|---|---|---|---|
| 1 | Modal Starter | 4.38 | 4.5 | 4.5 | 4 | 4.5 | allowed | חדש + כרטיס |
| 2 | GitHub Codespaces | 3.83 | 3.5 | 4.5 | 3.5 | 4 | restricted | GitHub קיים |
| 3 | Cloudflare Workers Free | 3.83 | 1.5 | 5 | 5 | 4.5 | allowed (דבק) | Cloudflare קיים |
| 4 | Oracle Cloud Always Free | 3.80 | 4 | 3 | 3.5 | 4.5 | allowed | חדש + כרטיס |
| 5 | Kaggle Notebooks | 3.55 | 4.5 | 3.5 | 2.5 | 3.5 | restricted (ML batch) | חדש + טלפון |
| 6 | Lightning AI Free | 3.53 | 3.5 | 3 | 3.5 | 4 | allowed (עם restart) | חדש + טלפון |
| 7 | AWS Free Plan | 3.40 | 3 | 2.5 | 4.5 | 3.5 | allowed | חדש, 6 חודשים |
| 8 | Google Cloud e2-micro | 3.38 | 2 | 4.5 | 4 | 3.5 | allowed | חדש + billing |
| 9 | Azure Free Account | 3.33 | 2.5 | 3.5 | 4 | 3.5 | allowed | חדש + כרטיס |
| 10 | Hugging Face Spaces/ZeroGPU | 3.18 | 2.5 | 4 | 4.5 | 2 | restricted (דמו) | חדש |
| 11 | GitHub Actions | 3.15 | 3 | 5 | 2 | 3 | CI only | GitHub קיים |
| 12 | Fly.io Free | 2.78 | 1.5 | 3.5 | 4 | 2.5 | allowed | חדש |
| 13 | GitLab CI Free | 2.65 | 2.5 | 4.5 | 2 | 2 | CI only | חדש |
| 14 | Railway Free | 2.65 | 1.5 | 3.5 | 4 | 2 | restricted | חדש |
| 15 | Render Free | 2.65 | 1.5 | 3.5 | 4 | 2 | restricted | חדש |
| 16 | Google Colab Free | 2.33 | 3.5 | 2 | 1.5 | 2 | prohibited | חשבון Google |
| 17 | Google Cloud Shell | 2.28 | 2.5 | 2 | 2 | 2.5 | prohibited | GCP קיים |

לא מדורג (סגור): Amazon SageMaker Studio Lab — קיים בלבד, 4 שעות T4 ביום.

## פירוט לפי קבוצות

### א. Notebooks / GPU

**Kaggle Notebooks — הכי הרבה GPU חינם, אבל batch ML בלבד**
- חינם: כ-30 שעות GPU בשבוע (מתאפס שבועית, "או יותר בהתאם לביקוש"); 20 שעות
  TPU בשבוע; 4 ליבות CPU; 30GB RAM ב-CPU / 29GB ב-GPU; 20GB דיסק נשמר.
- חומרה: 2× NVIDIA T4 16GB (P100 הוצא משימוש בספטמבר 2026); TPU v5e-8 לפי
  בדיקות דצמבר 2026 (המסמך הרשמי עוד מציג מפרט TPU 1VM היסטורי — לבדוק לפני שימוש).
- זמן: סשן עד 12 שעות (CPU/GPU), 9 שעות TPU; idle אינטראקטיבי 20 דקות (בעמוד
  GPU tips כתוב 60 — לקחת את המחמיר); `Save & Run All` רץ בלי טאב פתוח;
  תזמון daily/weekly/monthly קיים ב-Notebooks (הערות ישנות אומרות שרק CPU
  ניתן לתזמון — לבדוק לפני הסתמכות).
- תנאי שימוש: Terms — שימוש אישי, פנימי, **לא מסחרי**; AUP אוסר "server farming"
  ופעילות שאינה קשורה ל-ML data science. ה-API הרשמי (`kernels push/execute`)
  ותזמון Notebooks מותרים, אבל רק לעבודות ML batch — לא API/daemon/agent מתמשך.
- חשבון: חשבון Kaggle חדש; אימות טלפון נדרש ל-GPU/אינטרנט (אימות זהות נפרד ל-TPU).
  סיכון חשבון בעומס סוכנים: גבוה אם משתמשים בזה כשרת; נמוך לניסוי ML batch.
- חיבור ל-Agent Deck: בינוני — ה-API מאפשר דחיפת Notebook והרצה, אבל בלי
  secrets בקוד ובלי הרצה תכופה/מקבילה; תוצאה כ-receipt מה-stdout/פלט.

**Google Colab Free — אינטראקטיבי בלבד, לא לסוכנים**
- חינם: GPU T4 16GB כשיש (גוגל לא מתחייבת לסוג/מכסה; המכסות לא מפורסמות),
  CPU/TPU; סשן עד 12 שעות; timeout ל-idle לא מפורסם (המספר 90 דקות ברשת אינו
  רשמי); סגירת הטאב מפסיקה הרצה ב-Free; Notebooks מתוזמנים ל-consumer בוטלו
  במרץ 2026.
- תנאי שימוש (FAQ + Additional ToS, אוגוסט 2026): אסור SSH/remote desktop,
  אינטראקציה בעיקר מחוץ לממשק Notebook, עובדים מבוזרים, חשבונות מרובים,
  proxy, כרייה, אירוח קבצים/אתרים שלא קשורים ל-compute אינטראקטיבי.
  `keep-alive`/קליקים מזויפים נגד המדיניות.
- חשבון: חשבון Google; סיכון תלייה/הגבלת GPU/חסימת חשבון בעומס סוכנים — גבוה.
- חיבור: ידני בלבד (הדבקת `task.py` בתא); לא ל-daemon.

**Lightning AI Free — Studio עם SSH/background, אבל עם תקרת restart**
- חינם: Studio CPU אחד 24/7 (4 ליבות, 16GB לפי בדיקות צד שלישי) עם restart כל
  4 שעות ו-sleep אחרי 10 דקות idle; אחסון 10GB חינם (50GB בפועל לפי pricing);
  קרדיטי GPU **לא ודאיים**: עמוד התמחור מציג "עד 30 קרדיטים / ~80 שעות GPU"
  בעוד מסמך ה-billing מציג 15 קרדיטים בחודש — לא להסתמך על GPU חינם.
- времени: A100/H100/H200 מוגבלים ל-4 שעות סשן; T4/L4 ללא הגבלת סשן אבל מ-קרדיט.
- תנאי שימוש: SSH ו-background execution מותרים (יתרון על Colab); נדרש מספר
  טלפון אמיתי; חשבון חדש. סיכון חשבון בינוני-נמוך.
- חיבור: טוב ל-builder עם checkpoint/resume; ה-restart כל 4 שעות שובר משימות
  ארוכות ללא שמירה.

**Hugging Face Spaces / ZeroGPU — דמו inference, לא compute**
- חינם: ZeroGPU משותף (RTX PRO 6000 48/96GB לקריאה, 60 שניות ברירת מחדל):
  5 דקות GPU ביום לחשבון חינם (2 דקות לא מחובר, 40 דקות PRO); Spaces סטטיים
  חינם; חשבון חינם ותיק (>30 יום, מייל מאומת) יכול לארח עד 2 ZeroGPU Spaces
  ב-Gradio; יצירת Gradio/Docker על CPU Basic דורשת PRO מאז דצמבר 2026.
- תנאי שימוש: מיועד ל-inference/demo; 5 דקות ביום קטנות מדי לעומס סוכנים;
  Gradio+PyTorch בלבד.

**SageMaker Studio Lab — סגור לחדשים**
- AWS סגרה הרשמה חדשה ב-30.07.2026; חשבונות קיימים ממשיכים עם 4 שעות T4 ביום
  (CPU 4 שעות לסשן / 8 שעות ב-24 שעות, 15GB). אין תוכנית להוסיף יכולות חדשות.

### ב. Serverless GPU/CPU ו-Edge

**Modal Starter — הכי מתאים טכנית, דורש חשבון + כרטיס**
- חינם: 30$ קרדיט compute לחודש ל-Functions/Sandboxes (GPU/CPU/זיכרון לפי
  שנייה; T4 כ-0.54$/שעה, L4 כ-0.74$/שעה, A10 כ-0.99$/שעה, A100 40GB כ-2.19$
  לשעה לפי מחירון דצמבר 2026); 3 seats, 250 containers, 10 GPU במקביל,
  1TiB egress לחודש, 5 cron jobs מפורסמים ב-Starter.
- מגבלות: Model APIs לא נכללים ב-30$ (מחויבים מהבקשה הראשונה); נדרש אמצעי
  תשלום; חריגה מחויבת אוטומטית לפי שנייה; keepalive ברירת מחדל 60 שניות
  מחויב לאחר סיום.
- תנאי שימוש: פלטפורמת compute למפתחים; אוטומציה/sandboxes/cron מותרים.
  אין לכרות קריפטו או להשתמש לרעה. לפני הרצה: להגדיר budget/spend limit.
- חיבור ל-Agent Deck: מצוין — Python SDK, פונקציות קצרות/ארוכות, cron,
  secrets מובנים (אחרי אישור), לוגים/מדדים; worker יכול ל-poll/claim או לרוץ
  כ-job.

**Cloudflare Workers Free (+ Workers AI) — דבק בלבד**
- חינם: 100,000 בקשות Worker ביום, 10ms CPU לבקשה, 128MB זיכרון, 50
  subrequests, 5 Cron Triggers לחשבון, 100 Workers; Workers AI: 10,000
  Neurons ביום (inference מתארח, לא GPU כללי).
- מגבלות: אין תהליכים ארוכים; 10ms CPU לא מריץ build/agent/LLM.
- תנאי שימוש: אוטומציה/webhooks/cron מותרים כפלטפורמת מפתחים; אין general
  compute. בחשבון הקיים של מאיר יש R2 production — **אין ליצור Worker או
  משאב חדש בלי אישור**; להשתמש ב-R2/Production בלי נגיעה.
- חיבור: מצוין ל-cron/status/webhook/ingress קטן מול Agent Deck (למשל cron
  שמפעיל בדיקה או endpoint סטטוס), אחרי אישור.

### ג. VPS / Always-free

**Oracle Cloud Always Free — VPS 24/7 הכי טוב, עם אזהרות**
- חינם: Ampere A1 — 1,500 OCPU-hours + 9,000 GB-hours לחודש = **2 OCPU / 12GB
  RAM** 24/7 (קוצץ מ-4/24 ביוני 2026); 2× AMD micro (1/8 OCPU, 1GB); 200GB
  block storage; אזור home region; טרייל 300$ ל-30 יום; אין GPU חינם.
- מגבלות: idle reclamation — אם במשך 7 ימים CPU p95 <20%, network <20%,
  וב-A1 גם memory <20%, Oracle רשאית לאסוף מחדש או למחוק; חשבון idle 30 יום עלול להיות
  מושעה; "out of host capacity" נפוץ ב-ARM; חשבון אחד לאדם, כרטיס אשראי.
- תנאי שימוש: אפליקציות/סוכנים/שרתים כלליים מותרים; כרייה אסורה; אסור
  חשבונות מרובים; לא להפעיל CPU-burn מלאכותי רק כדי לעקוף idle reclamation
  (נגד רוח/תנאי השימוש).
- חיבור: מצוין — Linux ARM, systemd, Tailscale, outbound poll/claim; מתאים
  worker L3/relay/scout, לא LLM כבד (אין GPU; 12GB RAM).
- עדכון: PAYG עדיין מקבל 3,000/18,000 לפי חלק מהדיווחים — לא להסתמך; Free
  tier רשמית 1,500/9,000.

**Google Cloud Free Tier — e2-micro תמיד־חינם, קטן**
- חינם: e2-micro אחד לחודש באחד מ-us-west1/us-central1/us-east1 (2 vCPU
  משותפים ~25% פיזי, 1GB RAM), 30GB pd-standard, 1GB egress לחודש מצפון
  אמריקה; 300$ טרייל ל-90 יום; GPU/TPU לא כלולים (תמיד מחויבים).
- מגבלות: billing account + כרטיס; 1GB RAM צר מדי ל-build/agent כבד (אולי
  relay/scout קטן); egress 1GB נגמר מהר; אין idle reclamation בסגנון Oracle.
- תנאי שימוש: compute כללי מותר; כרייה/התעללות אסורים לפי AUP של GCP.
- חיבור: בינוני — Tailscale/polling אפשרי, RAM מוגבל.

**Microsoft Azure Free Account — 12 חודשים, 1GB RAM**
- חינם: 200$ ל-30 יום; 750 שעות/חודש **כל אחד** מ-B1s (1 vCPU/1GB),
  B2pts v2 (2 vCPU Arm/1GB), B2ats v2 (2 vCPU AMD/1GB) ל-12 חודשים;
  דיסקים 2×64GB P6 ל-12 חודשים (לפי סקירות; לאמת מול העמוד הרשמי).
- מגבלות: כרטיס + טלפון; אחרי 30 יום הקרדיט פג; אחרי 12 חודשים ה-VM עובר
  לתשלום או מושבת; 1GB RAM בלבד.
- תנאי שימוש: compute כללי מותר; אין GPU חינם.

**AWS Free Plan — 6 חודשים / קרדיטים**
- חינם: 100$ בהרשמה + עד 100$ בפעילות (עד 200$); התוכנית נגמרת אחרי 6 חודשים
  או כשהקרדיטים נגמרים; Lambda תמיד־חינם: 1M בקשות + 400k GB-seconds לחודש;
  EC2 מסוגים זכאים (t3.micro/small, t4g.micro/small, c7i-flex.large וכו') רק
  מתוך הקרדיטים.
- מגבלות: חשבון חדש; אחרי 6 חודשים החשבון נסגר/דורש שדרוג; אין GPU חינם
  (קרדיטים יכולים לכסות שימוש מוגבל ב-GPU אבל לא תמיד־חינם).
- תנאי שימוש: compute כללי מותר במסגרת הקרדיטים; תוכנית חינם לא מחייבת.
- חיבור: טוב לניסוי זמני/benchmark, לא לעובד קבוע.

**טריילים זמניים נוספים (לא ranked):** DigitalOcean — 5$ credit ל-90 יום
(לא 200$ כבעבר); Vultr/Linode — קרדיטים לפי מבצע/הפניה עם כרטיס; לא always-free.

### ד. CI / סביבות פיתוח

**GitHub Actions — CI בלבד (אסור general compute)**
- חינם: runners סטנדרטיים חינם ב-public repos (ללא הגבלת דקות); GitHub Free
  פרטי: 2,000 דקות/חודש + 500MB artifacts; Linux 2-core/7GB, job עד 6 שעות.
- תנאי שימוש (Additional Product Terms): אסור cryptomining, general compute,
  שירות ארוך־טווח, CDN/serverless app, remote desktop; מותר רק build/test/
  deploy של הפרויקט בריפו. הפרת כללים = חסימת חשבון/ריפו.
- חיבור: מצוין לבדיקות/CI של Agent Deck ואפליקציות, אבל דורש push + workflow
  + אישור מאיר; לא לסוכנים רצים.

**GitHub Codespaces — 60 שעות 2-core לחודש**
- חינם: 120 core-hours + 15GB-month storage לחודש בחשבון GitHub Free אישי
  (60 שעות על 2-core, 30 שעות על 4-core); 12 שעות מקסימום לסשן; idle timeout
  ברירת מחדל 30 דקות (5–240 דקות).
- תנאי שימוש: סביבת פיתוח לריפו (dev container); לא remote desktop/שירות
  compute כללי; אחרי המכסה השימוש נחסם אלא אם יש אמצעי תשלום + budget.
- חיבור: טוב ל-builder/dev session קצר עם `gh` CLI; בלי GPU; ה-12 שעות
  וה-idle הופכים אותו ללא מתאים ל-daemon.

**GitLab CI Free — 400 דקות CI בחודש, CI only**

**Google Cloud Shell — אינטראקטיבי בלבד**
- 50 שעות/שבוע, 5GB home קבוע, סשן עד 12 שעות, סשנים non-interactive
  מסתיימים אחרי 40 דקות; כרייה/סריקת רשתות אוסרים ומשביתים Cloud Shell.
  לא לעומס סוכנים.

### ה. PaaS קטן (לא ל-build/agent)

- **Fly.io Free**: 1$ ל-7 ימים בלי כרטיס; עם כרטיס 5$ שימוש לחודש, עד 3
  מכונות/Sprites, מכונה 256MB ≈ 2.19$ ל-30 יום.
- **Railway Free**: 5$ קרדיט שימוש לחודש בלי כרטיס, עד 3 שירותים, 0.5GB
  RAM/1 vCPU לשירות, sleep אחרי 5–10 דקות ללא תעבורה יוצאת; cron רק בטרייל.
- **Render Free**: 750 שעות instance לחודש, 512MB, sleep אחרי 15 דקות ללא
  תעבורה נכנסת, cold start ~1 דקה, בלי דיסק קבוע; web services בלבד.

## מה מותר לעומס סוכנים/אוטומציה — סיכום

| קטגוריה | שירותים | מה מותר |
|---|---|---|
| מותר במסגרת הכללים | Modal, Oracle, GCP e2-micro, Azure, AWS (בקרדיט), Lightning, Fly/Railway | סוכנים/אוטומציה/אפליקציות כלליים בתוך המכסה; בלי כרייה, בלי ריבוי חשבונות, בלי עקיפת מכסות |
| מוגבל | Kaggle (ML batch רשמי בלבד), GitHub Codespaces (פיתוח), HF ZeroGPU (inference demo), Render/Railway (web+sleep) | רק סוג העבודה שהשירות מיועד לו; אין server farming/daemon/API endpoint חינמי |
| אסור / לא מתאים | Colab Free, GitHub Actions (מחוץ ל-CI), Cloud Shell (non-interactive), GitLab CI (מחוץ ל-CI) | לא להריץ סוכנים, SSH/remote, general compute, keep-alive או עובדים מבוזרים |

## סיכוני חשבון וכספיים שכדאי לזכור

- **כרטיס אשראי**: Oracle/GCP/Azure/Modal דורשים כרטיס; סיכון חיוב חריגה
  (במיוחד Modal — חיוב לפי שנייה; GCP/Azure — billing account). תמיד להגדיר
  budget/alert/תקרת שימוש לפני הפעלה.
- **ריבוי חשבונות**: אסור בכולם; גם "עוד חשבון Google/Kaggle" כדי לקבל מכסה
  נוספת = הפרה שמובילה לחסימה.
- **אל תעקוף**: keep-alive ב-Colab, CPU-burn ב-Oracle, סריקת רשתות/כרייה,
  Notebook כ-API שרת, או הרצת Actions מחוץ ל-CI — כל אלה סיכון חסימה אמיתי.
- **שינויי מדיניות 2026**: Oracle A1 קוצץ ל-2 OCPU/12GB; SageMaker Studio Lab
  נסגר לחדשים; Kaggle P100 הוצא והוחלף ב-T4×2 + TPU v5e-8; Colab Consumer
  scheduled notebooks בוטלו; HF CPU Basic ל-Gradio/Docker דורש PRO; AWS עבר
  לתוכנית Free מבוססת קרדיטים ל-6 חודשים; DigitalOcean ירד ל-5$; Fly.io
  עבר ל-1$/7 ימים או 5$/חודש עם כרטיס; Lightning מציג קרדיטים סותרים.
- **Cloudflare**: החשבון הקיים משמש לגיבויי R2 production — אסור ליצור או
  לשנות משאבים בלי אישור מאיר.

## חתיכת הניסוי הבטוחה — safe-bench-v1

משימה לא רגישה, סינתטית, אופליין ובלי סודות:

1. שרשרת SHA-256 דטרמיניסטית (`agent-deck-safe-bench-v1`, 2,000 איטרציות
   כברירת מחדל) — אותו digest בכל Node/Python.
2. אם קיים PyTorch + CUDA: כפל מטריצות 512×512 של שלמים ב-float32 (seed קבוע)
   ומדידת זמן + צ'קסום שלם מדויק; אחרת `gpu.available=false`.
3. פלט JSON יחיד (receipt) ל-stdout, בלי רשת, בלי נתונים אישיים, בלי מפתחות.

קבצים:
- `factory/experiments/safe-bench/task.py` — המשימה (Python stdlib + torch אופציונלי)
- `factory/experiments/safe-bench/README.md` — הוראות הרצה מקומית/בענן
- `factory/experiments/safe-bench/kaggle-kernel-metadata.template.json` — תבנית
  עם placeholder (`REPLACE_WITH_KAGGLE_USERNAME/safe-bench`), `is_private=true`,
  `enable_internet=false`, `enable_gpu=true`
- `factory/free-compute.mjs` — רישום הספקים, דירוג, תוכנית הניסוי ו-dry-run מקומי
- `factory/free-compute.test.mjs` — 9 בדיקות אופליין (כולל הצלבה Node↔Python)

פקודת בדיקה אחת:

```bash
cd ~/agent-deck && node --test factory/free-compute.test.mjs
```

תוצאת dry-run מקומית (2,000 איטרציות, Node 26 / Python 3.15 על Mac M1 Pro):

```
final_hash = 2c12b3eacfaa96134cb9ac642897fbff88d2236627b4703608d6bfd8113e9f52
```

הרצה בענן (Kaggle/Colab/Modal/VPS) **רק אחרי אישור מפורש של מאיר**; הניסוי
לא יוצר חשבון, לא משתמש בטוקנים, לא דורש אינטרנט (`enable_internet=false`)
ואינו משאיר תהליכים ברקע.

## מקורות עיקריים

- Google Colab FAQ: https://research.google.com/colaboratory/faq.html
- Google Colab Additional ToS (13.08.2026): https://research.google.com/colaboratory/tos_v6.html
- Kaggle Notebooks docs: https://www.kaggle.com/docs/notebooks
- Kaggle efficient GPU usage: https://www.kaggle.com/docs/efficient-gpu-usage
- Kaggle Terms: https://www.kaggle.com/terms
- Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Cloudflare Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Cloudflare Workers AI pricing: https://developers.cloudflare.com/workers-ai/platform/pricing/
- Oracle Always Free resources: https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm
- Oracle Cloud Free Tier FAQ: https://www.oracle.com/cloud/free/faq/
- Google Cloud free features: https://cloud.google.com/free/docs/free-cloud-features
- Google Cloud Shell quotas: https://docs.cloud.google.com/shell/docs/quotas-limits
- Azure free services: https://learn.microsoft.com/en-us/azure/cost-management-billing/manage/create-free-services
- Azure Bpsv2 sizes: https://learn.microsoft.com/en-us/azure/virtual-machines/sizes/general-purpose/bpsv2-series
- AWS Free Tier plans: https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html
- AWS EC2 free tier usage: https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html
- GitHub Actions Additional Terms: https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features
- GitHub Actions billing: https://docs.github.com/en/billing/concepts/product-billing/github-actions
- GitHub Codespaces billing: https://docs.github.com/en/billing/concepts/product-billing/github-codespaces
- GitHub Codespaces lifecycle: https://docs.github.com/en/codespaces/about-codespaces/understanding-the-codespace-lifecycle
- Hugging Face Spaces overview: https://huggingface.co/docs/hub/spaces-overview
- Hugging Face ZeroGPU: https://huggingface.co/docs/hub/en/spaces-zerogpu
- Modal pricing: https://modal.com/pricing
- Modal billing: https://modal.com/docs/guide/billing
- Modal ToS: https://modal.com/legal/terms
- SageMaker Studio Lab availability change: https://docs.aws.amazon.com/sagemaker/latest/dg/studio-lab-availability-change.html
- Lightning AI pricing: https://studio.lightning.ai/pricing
- Lightning AI billing: https://lightning.ai/docs/platform/overview/faq/billing
- Fly.io Free plan: https://docs.fly.io/about/free-plan
- Railway Free plan: https://docs.railway.com/pricing/free-plan
- Render free tier: https://render.com/docs/free
- GitLab compute minutes: https://docs.gitlab.com/ci/pipelines/compute_minutes/
