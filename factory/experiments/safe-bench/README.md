# safe-bench — חתיכת ניסוי בטוחה (safe-bench-v1)

משימה לא רגישה, סינתטית, אופליין, בלי סודות ובלי חשבונות:

1. שרשרת SHA-256 דטרמיניסטית על קלט סינתטי קבוע (`agent-deck-safe-bench-v1`).
2. אם יש PyTorch + CUDA: כפל מטריצות קטן (512×512) עם ערכים שלמים ב-float32,
   מדידת זמן וצ'קסום שלם דטרמיניסטי. אחרת מחזיר `gpu.available=false`.
3. פלט: receipt JSON יחיד ל-stdout. אין רשת, אין נתונים אישיים, אין מפתחות.

## הרצה מקומית (בטוחה, בלי חשבון)

```bash
cd ~/agent-deck
python3 factory/experiments/safe-bench/task.py --iterations 2000
node factory/free-compute.mjs --dry-run 2000
node --test factory/free-compute.test.mjs
```

שני הראשונים חייבים להחזיר אותו `final_hash`.

## הרצה בענן — רק אחרי אישור מפורש של מאיר

- **Kaggle**: למלא את `id` ב-`kaggle-kernel-metadata.template.json`
  (`<username>/safe-bench`), להעלות עם Kaggle API (`kernels push`) או דרך
  הממשק, ולהריץ פעם אחת כ-batch. `enable_internet=false`, `is_private=true`,
  `enable_gpu=true`. אין להשתמש בזה כ-API endpoint או כעובד מתמשך.
- **Colab**: להדביק את תוכן `task.py` בתא אחד ולהריץ ידנית. ב-Free אסור SSH,
  remote desktop, הרצה ללא ממשק נוטבוק או עובדים מבוזרים.
- **Modal / VPS / אחר**: להריץ את `task.py` כאירוע batch קצר בלבד; לעדכן
  ל-`--iterations` גדול יותר רק אם צריך מדידת CPU ארוכה יותר.

הניסוי לא לוקח סודות, לא נוגע ב-repo, לא כותב מחוץ ל-stdout, ולא פותח רשת.
