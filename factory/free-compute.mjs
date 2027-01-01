// Free/temporary compute scan + safe experiment slice for the Software Factory.
// Offline only: no signup, no network, no secrets, no cloud resources.
// Run: cd ~/agent-deck && node factory/free-compute.mjs --rank
//      cd ~/agent-deck && node factory/free-compute.mjs --dry-run 2000

import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { assertNoSecrets, findSecret } from './core.mjs';

export const FREE_COMPUTE_VERSION = 1;
export const VERIFIED_AT = '2027-01-01';

// Weighted rubric for Agent Deck use. Each sub-score is 1..5.
// agentRisk: 5 = lowest account risk for an agent/automation workload.
export const SCORING_WEIGHTS = Object.freeze({
  power: 0.30,
  stability: 0.20,
  agentRisk: 0.25,
  agentDeckFit: 0.25,
});

export const AUTOMATION_POLICIES = new Set([
  'allowed',
  'restricted',
  'prohibited',
  'ci-only',
  'not-applicable',
]);

export const PROVIDERS = Object.freeze([
  {
    id: 'modal-starter',
    name: 'Modal Starter',
    category: 'serverless-gpu-cpu',
    signup: 'new-account',
    cardRequired: true,
    phoneRequired: false,
    closed: false,
    freeAllowance: '$30 compute credit per month (Functions + Sandboxes CPU/GPU/memory, per second; Model APIs not covered)',
    hardware: 'Serverless CPU/memory + T4 16GB, L4 24GB, A10, A100 40/80GB, H100 etc.; up to 10 concurrent GPUs on Starter',
    timeLimits: 'Per-second billing; scale-to-zero default keepalive about 60s (billable); up to 5 deployed cron jobs on Starter; no fixed session cap',
    automation: 'allowed',
    automationNotes: 'Explicit developer compute platform for functions, cron and sandboxes. Card required; overage auto-bills, so set a workspace budget/spend limit before any run.',
    power: 4.5,
    stability: 4.5,
    agentRisk: 4,
    agentDeckFit: 4.5,
    sources: ['https://modal.com/pricing', 'https://modal.com/docs/guide/billing', 'https://modal.com/legal/terms'],
    summary: 'הכי חזק ונוח טכנית ל-worker/vLLM/benchmark, אבל דורש חשבון חדש + כרטיס וסיכון חיוב חריגה.',
  },
  {
    id: 'github-codespaces',
    name: 'GitHub Codespaces (Free)',
    category: 'cloud-dev-env',
    signup: 'existing-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: '120 core-hours + 15 GB-month storage per month on GitHub Free personal account (60h on 2-core, 30h on 4-core)',
    hardware: 'Linux dev containers, 2-core default; up to 32-core machine types (cost multiplier); no GPU',
    timeLimits: 'Idle timeout default 30 min (5–240 min configurable); max lifetime 12 hours; usage blocked at quota unless payment method + budget',
    automation: 'restricted',
    automationNotes: 'מיועד לסביבת פיתוח של הריפו (dev container, gh CLI). לא שירות compute כללי/remote desktop קבוע; מתאים ל-builder session קצר עם יציאה נורמלית.',
    power: 3.5,
    stability: 4.5,
    agentRisk: 3.5,
    agentDeckFit: 4,
    sources: ['https://docs.github.com/en/billing/concepts/product-billing/github-codespaces', 'https://docs.github.com/en/codespaces/about-codespaces/understanding-the-codespace-lifecycle', 'https://docs.github.com/en/billing/reference/product-usage-included'],
    summary: '60 שעות 2-core בחודש על חשבון GitHub קיים; טוב ל-builder/dev, בלי GPU ובלי daemon קבוע (12h מקסימום).',
  },
  {
    id: 'cloudflare-workers-free',
    name: 'Cloudflare Workers Free (+ Workers AI free neurons)',
    category: 'edge-serverless-glue',
    signup: 'existing-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: '100,000 Worker requests/day, 10 ms CPU/request, 128 MB memory, 50 subrequests/request, 5 Cron Triggers/account; Workers AI 10,000 Neurons/day',
    hardware: 'Edge isolates only; no user GPU; Workers AI is hosted inference (not general GPU compute)',
    timeLimits: '10 ms CPU per request; no long-running processes; Cron Triggers up to 5/account on Free',
    automation: 'allowed',
    automationNotes: 'פלטפורמת מפתחים; אוטומציה/webhooks/cron/status/dashboard ingress מותרת. לא מריץ agent/build (10ms CPU, 128MB). בחשבון הקיים יש R2 production — אין ליצור Worker/משאב בלי אישור מאיר.',
    power: 1.5,
    stability: 5,
    agentRisk: 5,
    agentDeckFit: 4.5,
    sources: ['https://developers.cloudflare.com/workers/platform/limits/', 'https://developers.cloudflare.com/workers/platform/pricing/', 'https://developers.cloudflare.com/workers-ai/platform/pricing/'],
    summary: 'דבק מצוין ל-cron/webhook/סטטוס ב-Agent Deck; חשבון קיים, אבל לא מנוע חישוב ואין לגעת בפרודקשן R2 בלי אישור.',
  },
  {
    id: 'oracle-always-free',
    name: 'Oracle Cloud Always Free',
    category: 'always-free-vps',
    signup: 'new-account',
    cardRequired: true,
    phoneRequired: false,
    closed: false,
    freeAllowance: 'Ampere A1: 1,500 OCPU-hours + 9,000 GB-hours/month (2 OCPU / 12 GB 24/7, halved from 4/24 in June 2026) + 2x AMD micro (1/8 OCPU, 1 GB) + 200 GB block storage + $300/30d trial credit',
    hardware: 'ARM Ampere A1 (2 OCPU/12GB total) and 2x AMD x86 micro; no free GPU',
    timeLimits: '24/7; idle reclamation may apply if over 7 days CPU p95 <20%, network <20%, and (A1) memory <20%; accounts idle 30d can be suspended; capacity errors common',
    automation: 'allowed',
    automationNotes: 'General Linux apps/agents/Tailscale allowed; crypto mining prohibited; one free account per person; do not use synthetic CPU burn solely to dodge idle reclamation. Best always-on worker after approval, but new account + card required.',
    power: 4,
    stability: 3,
    agentRisk: 3.5,
    agentDeckFit: 4.5,
    sources: ['https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm', 'https://www.oracle.com/cloud/free/faq/'],
    summary: 'VPS 24/7 הכי טוב לחינם (2 OCPU/12GB ARM) מסיבות תפעוליות, אבל חשבון חדש + כרטיס, זמינות לא ודאית ומדיניות idle reclamation.',
  },
  {
    id: 'kaggle-notebooks',
    name: 'Kaggle Notebooks',
    category: 'notebook-gpu-tpu',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: true,
    closed: false,
    freeAllowance: '~30 GPU hours/week (resets weekly, sometimes higher) + 20 TPU hours/week; 4 CPU cores, 29 GB RAM on GPU / 30 GB on CPU, 20 GB saved disk; phone verification unlocks GPU/internet',
    hardware: '2x NVIDIA Tesla T4 16GB (T4 x2; P100 retired Sep 2026) or CPU; TPU v5e-8 20h/week (identity verification)',
    timeLimits: 'Sessions up to 12h CPU/GPU, 9h TPU; interactive idle timeout 20 min (docs; GPU tips page says 60 min); Save & Run All runs with tab closed; scheduled daily/weekly/monthly runs (docs; older notes say scheduled CPU only — verify)',
    automation: 'restricted',
    automationNotes: 'Official Kaggle API kernels push/execute and scheduled notebook runs are sanctioned, but ToS is personal non-commercial and AUP forbids server farming / activity unrelated to ML data science. Batch ML notebooks only — not an API endpoint or agent daemon.',
    power: 4.5,
    stability: 3.5,
    agentRisk: 2.5,
    agentDeckFit: 3.5,
    sources: ['https://www.kaggle.com/docs/notebooks', 'https://www.kaggle.com/docs/efficient-gpu-usage', 'https://www.kaggle.com/terms'],
    summary: 'הכי הרבה GPU חינם (2×T4, 30h/שבוע) עם API רשמי, אבל מותר רק ל-ML data science אישי/לא-מסחרי, בלי server/agent מתמשך.',
  },
  {
    id: 'lightning-ai-free',
    name: 'Lightning AI Free',
    category: 'cloud-studio',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: true,
    closed: false,
    freeAllowance: '1 free CPU Studio 24/7 (restart every 4h; 10 min auto-sleep); GPU credits uncertain: pricing page says up to 30 starter credits / ~80 GPU h, docs billing page says free plans topped up to 15 credits monthly — conflicting, treat as not guaranteed',
    hardware: '1 free 4-CPU Studio (~16 GB per third-party checks); GPUs T4/L4/L40S/A100/H100 paid from credits; up to 2 concurrent GPUs',
    timeLimits: 'Free Studio restarts every 4 hours; sleeps after 10 idle min; unlimited background execution and SSH allowed; A100/H100/H200 sessions capped at 4h',
    automation: 'allowed',
    automationNotes: 'SSH/background allowed (better than Colab for agents), but 4h restart breaks non-resumable jobs; phone verification required; free GPU credits unclear — assume pay-as-you-go for GPU.',
    power: 3.5,
    stability: 3,
    agentRisk: 3.5,
    agentDeckFit: 4,
    sources: ['https://studio.lightning.ai/pricing', 'https://lightning.ai/pages/pricing', 'https://lightning.ai/docs/platform/overview/faq/billing'],
    summary: 'Studio עם SSH/background 24/7 ו-restart כל 4 שעות; קרדיט GPU לא ודאי. דורש חשבון חדש + טלפון.',
  },
  {
    id: 'aws-free-plan',
    name: 'AWS Free Plan (new accounts)',
    category: 'temporary-cloud-credits',
    signup: 'new-account',
    cardRequired: 'unknown',
    phoneRequired: false,
    closed: false,
    freeAllowance: '$100 sign-up credits + up to $100 more via activities (up to $200), plan ends after 6 months or when credits run out; always-free Lambda 1M req + 400k GB-s/month; EC2 eligible types (t3.micro/small, t4g.micro/small, etc.) only within credits',
    hardware: 'Small EC2 CPU instances within credits; no free GPU; Lambda always-free CPU',
    timeLimits: 'Free plan ends after 6 months or credits exhausted (account closes after grace if not upgraded); credits expire per terms',
    automation: 'allowed',
    automationNotes: 'General compute allowed within credits; Free plan does not charge, but account and resources self-close at 6 months. Temporary benchmark candidate only, not a stable worker.',
    power: 3,
    stability: 2.5,
    agentRisk: 4.5,
    agentDeckFit: 3.5,
    sources: ['https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html', 'https://docs.aws.amazon.com/AWSEC2/latest/UserGuide/ec2-free-tier-usage.html', 'https://aws.amazon.com/free/terms'],
    summary: 'עד $200 קרדיט ל-6 חודשים; טוב לניסוי זמני, לא לעובד קבוע. חשבון חדש.',
  },
  {
    id: 'google-cloud-e2-micro',
    name: 'Google Cloud Free Tier e2-micro',
    category: 'always-free-vps',
    signup: 'new-account',
    cardRequired: true,
    phoneRequired: false,
    closed: false,
    freeAllowance: '1 e2-micro VM/month in us-west1/us-central1/us-east1, 30 GB pd-standard/month, 1 GB North America egress/month; $300/90d trial credit; GPUs always charged',
    hardware: 'e2-micro: 2 shared vCPU (~25% physical core, 30s burst) + 1 GB RAM + 30 GB standard disk; no GPU',
    timeLimits: 'Always free up to monthly hours in supported regions; 24/7 possible; billing account/card required',
    automation: 'allowed',
    automationNotes: 'General Linux compute allowed; 1 GB RAM is very tight for builds/agents (scout/relay maybe); 1 GB egress/month easy to overrun; billing account needed → accidental charge risk. No idle-reclaim rule like Oracle.',
    power: 2,
    stability: 4.5,
    agentRisk: 4,
    agentDeckFit: 3.5,
    sources: ['https://cloud.google.com/free/docs/free-cloud-features', 'https://docs.cloud.google.com/free/docs/compute-getting-started'],
    summary: 'e2-micro Always Free יציב, אבל 1GB RAM ו-1GB egress בלבד; חשבון billing + כרטיס.',
  },
  {
    id: 'azure-free',
    name: 'Microsoft Azure Free Account',
    category: 'temporary-cloud-credits',
    signup: 'new-account',
    cardRequired: true,
    phoneRequired: true,
    closed: false,
    freeAllowance: '$200 credit for 30 days; 750 hours/month each of B1s (1 vCPU/1GB), B2pts v2 (2 Arm vCPU/1GB), B2ats v2 (2 AMD vCPU/1GB) for 12 months',
    hardware: 'Small burstable VMs (1 GB RAM each), no free GPU; $200 credit could buy limited paid GPU but not free tier',
    timeLimits: 'Credit expires after 30 days; VM allowances last 12 months; subscription disabled if not upgraded after credit ends',
    automation: 'allowed',
    automationNotes: 'General compute allowed within limits; 1 GB RAM tight; requires card/phone; after 12 months becomes paid/disabled.',
    power: 2.5,
    stability: 3.5,
    agentRisk: 4,
    agentDeckFit: 3.5,
    sources: ['https://learn.microsoft.com/en-us/azure/cost-management-billing/manage/create-free-services', 'https://azure.microsoft.com/en-us/pricing/free-services'],
    summary: '750h/חודש × 3 סוגי VM קטנים ל-12 חודשים + $200 ל-30 יום; 1GB RAM, לא קבוע.',
  },
  {
    id: 'huggingface-spaces-zerogpu',
    name: 'Hugging Face Spaces / ZeroGPU',
    category: 'inference-demo',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: 'ZeroGPU shared RTX PRO 6000 48/96GB per call: 5 min GPU/day free account (2 min unauthenticated, 40 min PRO), default 60s per call; static Spaces free; up to 2 ZeroGPU Gradio Spaces for accounts >30 days in good standing; CPU Basic Gradio/Docker creation needs paid plan (Dec 2026)',
    hardware: 'Dynamic shared RTX PRO 6000 (Blackwell) slices; Gradio + PyTorch only; CPU Basic 2 vCPU/16GB listed but hosted Gradio/Docker creation gated to paid plans',
    timeLimits: '60s GPU per call default; daily visitor quota resets 24h after first use; Spaces may sleep on free/community hardware',
    automation: 'restricted',
    automationNotes: 'Inference demos via Gradio/API are the intended use; 5 min/day is far too small for agents; not general compute; no Docker/background worker on free account.',
    power: 2.5,
    stability: 4,
    agentRisk: 4.5,
    agentDeckFit: 2,
    sources: ['https://huggingface.co/docs/hub/en/spaces-zerogpu', 'https://huggingface.co/docs/hub/spaces-overview', 'https://huggingface.co/pricing'],
    summary: 'GPU חזק ל-5 דקות ביום בדמו Gradio בלבד; לא לעומס סוכנים.',
  },
  {
    id: 'github-actions',
    name: 'GitHub Actions standard runners',
    category: 'ci-only',
    signup: 'existing-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: 'Standard runners free for public repos (unlimited); GitHub Free private: 2,000 minutes/month + 500 MB artifacts; Linux 2-core/7GB, 6h job max',
    hardware: 'GitHub-hosted Linux/Windows/macOS runners; Linux 2-core CPU, 7 GB RAM, 14 GB SSD typical; no GPU',
    timeLimits: '6 hours per job / 5 days per workflow typical limits; no long-running service',
    automation: 'ci-only',
    automationNotes: 'ToS explicitly bans cryptomining, general compute, long-running services, CDN/serverless apps, remote desktop. Allowed only build/test/deploy of the repo. Creating workflows requires push + Meir approval.',
    power: 3,
    stability: 5,
    agentRisk: 2,
    agentDeckFit: 3,
    sources: ['https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features', 'https://docs.github.com/en/billing/concepts/product-billing/github-actions', 'https://docs.github.com/en/actions/reference/runners/github-hosted-runners'],
    summary: 'CI/build/test בלבד; אסור general compute או סוכן רץ. עובד מצוין לבדיקות פרויקט אחרי push מאושר.',
  },
  {
    id: 'fly-io-free',
    name: 'Fly.io Free plan',
    category: 'paas-small',
    signup: 'new-account',
    cardRequired: 'optional',
    phoneRequired: false,
    closed: false,
    freeAllowance: '$1 one-time credit / 7 days without card; $5 usage every month with card; up to 3 Machines / 3 Sprites; volumes up to 5GB',
    hardware: 'Small shared-CPU machines (e.g. 256MB); no GPU',
    timeLimits: 'Without card trial machines stop after 5 minutes runtime (2 total VM hours); with card $5/mo, machines can stay on within credit',
    automation: 'allowed',
    automationNotes: 'General app hosting allowed; small 256MB machine not enough for agents/builds; mostly useful as tiny relay/webhook with card.',
    power: 1.5,
    stability: 3.5,
    agentRisk: 4,
    agentDeckFit: 2.5,
    sources: ['https://docs.fly.io/about/free-plan', 'https://fly.io/pricing'],
    summary: 'PaaS קטן: $5/חודש עם כרטיס (3 מכונות 256MB); לא ל-build/agent.',
  },
  {
    id: 'railway-free',
    name: 'Railway Free plan',
    category: 'paas-small',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: '$5 usage credits/month (no card); 1 project, up to 3 services, up to 1 vCPU / 0.5 GB RAM per service, 0.5 GB volume; trial 30 days with one-time $5',
    hardware: 'Small containers, no GPU',
    timeLimits: 'Services sleep after 5–10 min without outbound traffic; wake on request; cron jobs only on trial (not Free)',
    automation: 'restricted',
    automationNotes: 'Web/container app hosting; sleeps without outbound traffic; not for background worker/daemon on free plan.',
    power: 1.5,
    stability: 3.5,
    agentRisk: 4,
    agentDeckFit: 2,
    sources: ['https://docs.railway.com/pricing/free-plan', 'https://railway.com/pricing'],
    summary: 'קונטיינר קטן עם $5/חודש ו-sleep; לא לעובד רקע.',
  },
  {
    id: 'render-free',
    name: 'Render Free web service',
    category: 'paas-small',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: '750 free instance hours/workspace/month; Free web services 512 MB RAM; no persistent disk on free; Free Postgres expires after 30 days',
    hardware: 'Small web service, no GPU',
    timeLimits: 'Spins down after 15 min without inbound traffic; cold start about 1 min; loses local filesystem on spin-down; may restart anytime',
    automation: 'restricted',
    automationNotes: 'Web services only on free compute; background workers are paid; sleep/cold start makes it unsuitable for agents.',
    power: 1.5,
    stability: 3.5,
    agentRisk: 4,
    agentDeckFit: 2,
    sources: ['https://render.com/docs/free'],
    summary: 'Web service קטן שישן אחרי 15 דקות; לא לעומס סוכנים.',
  },
  {
    id: 'gitlab-ci-free',
    name: 'GitLab.com CI Free',
    category: 'ci-only',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: '400 compute minutes/month on GitLab.com Free tier',
    hardware: 'Shared CI runners; no GPU',
    timeLimits: 'CI job duration limits; project-bound pipelines',
    automation: 'ci-only',
    automationNotes: 'CI/CD of the hosted project only; not general compute/agent runtime.',
    power: 2.5,
    stability: 4.5,
    agentRisk: 2,
    agentDeckFit: 2,
    sources: ['https://docs.gitlab.com/ci/pipelines/compute_minutes/'],
    summary: '400 דקות CI בחודש; CI only, חשבון חדש.',
  },
  {
    id: 'google-cloud-shell',
    name: 'Google Cloud Shell',
    category: 'interactive-shell',
    signup: 'existing-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: '50 hours/week, 5 GB persistent home directory, temporary VM with gcloud/docker/python',
    hardware: 'Temporary Linux VM (CPU/memory not published); no GPU',
    timeLimits: 'Session cap 12h; non-interactive sessions end after 40 min; idle VM discarded; 50h weekly quota resets every 7 days',
    automation: 'prohibited',
    automationNotes: 'Intended for interactive use only; non-interactive/background work is cut off after 40 min; coin mining and network scanning strictly prohibited and disable Cloud Shell.',
    power: 2.5,
    stability: 2,
    agentRisk: 2,
    agentDeckFit: 2.5,
    sources: ['https://docs.cloud.google.com/shell/docs/quotas-limits', 'https://docs.cloud.google.com/free/docs/free-cloud-features'],
    summary: 'סשן interactive בלבד (50h/שבוע); נקטע אחרי 40 דקות ללא אינטראקציה; לא לסוכנים.',
  },
  {
    id: 'google-colab-free',
    name: 'Google Colab (Free)',
    category: 'notebook-gpu-tpu',
    signup: 'new-account',
    cardRequired: false,
    phoneRequired: false,
    closed: false,
    freeAllowance: 'Free GPUs when available (T4 16GB in practice; Google does not guarantee GPU type or quota; quotas unpublished and fluctuate); CPU free; max 12h per session; idle timeouts unpublished',
    hardware: 'T4 16GB GPU when available, or CPU/TPU runtimes subject to availability and usage limits',
    timeLimits: 'Free notebooks max 12h depending on availability/usage; idle timeouts unpublished; closing tab stops execution on free; consumer scheduled notebooks discontinued Mar 2026',
    automation: 'prohibited',
    automationNotes: 'FAQ bans SSH/remote desktops, bypassing notebook UI, distributed workers, multiple accounts, proxies, mining, file hosting/web services unrelated to interactive compute. Interactive notebook use only; no keep-alive scripts.',
    power: 3.5,
    stability: 2,
    agentRisk: 1.5,
    agentDeckFit: 2,
    sources: ['https://research.google.com/colaboratory/faq.html', 'https://research.google.com/colaboratory/tos_v6.html'],
    summary: 'GPU T4 אינטראקטיבי כשיש; Free אוסר SSH/remote/הרצה מחוץ לממשק Notebook/עובדים מבוזרים. לא לעומס סוכנים — רק Notebook ידני.',
  },
  {
    id: 'sagemaker-studio-lab',
    name: 'Amazon SageMaker Studio Lab',
    category: 'notebook-gpu',
    signup: 'none',
    cardRequired: false,
    phoneRequired: false,
    closed: true,
    freeAllowance: 'Closed to new customers since 30 Jul 2026; existing accounts only: 4h T4/day, CPU 4h session / 8h day, 15GB storage',
    hardware: '1x NVIDIA T4 (existing accounts only)',
    timeLimits: '4h per session; GPU 4h/24h; CPU 8h/24h',
    automation: 'not-applicable',
    automationNotes: 'אין הרשמה חדשה; רלוונטי רק אם למאיר כבר יש חשבון קיים.',
    power: 3,
    stability: 4,
    agentRisk: 3,
    agentDeckFit: 3,
    sources: ['https://docs.aws.amazon.com/sagemaker/latest/dg/studio-lab-availability-change.html', 'https://docs.aws.amazon.com/sagemaker/latest/dg/studio-lab-overview.html'],
    summary: 'סגור לנרשמים חדשים מ-30.7.2026; קיים בלבד 4h T4 ביום.',
  },
]);

function assertScore(name, value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 1 || value > 5) {
    throw new Error(`invalid score ${name}: ${value}`);
  }
}

export function validateProvider(provider) {
  if (!provider || typeof provider !== 'object') throw new Error('provider must be an object');
  for (const field of ['id', 'name', 'category', 'freeAllowance', 'hardware', 'timeLimits', 'automationNotes', 'summary']) {
    if (typeof provider[field] !== 'string' || provider[field].trim() === '') {
      throw new Error(`provider.${field} missing for ${provider.id || '?'}`);
    }
  }
  if (!AUTOMATION_POLICIES.has(provider.automation)) {
    throw new Error(`invalid automation policy for ${provider.id}: ${provider.automation}`);
  }
  for (const scoreField of ['power', 'stability', 'agentRisk', 'agentDeckFit']) {
    assertScore(`${provider.id}.${scoreField}`, provider[scoreField]);
  }
  if (!Array.isArray(provider.sources) || provider.sources.length === 0) {
    throw new Error(`provider.sources missing for ${provider.id}`);
  }
  for (const url of provider.sources) {
    if (typeof url !== 'string' || !url.startsWith('https://')) {
      throw new Error(`invalid source url for ${provider.id}: ${url}`);
    }
  }
  if (findSecret(provider)) throw new Error(`secret-like field in provider ${provider.id}`);
  return true;
}

export function validateRegistry(providers = PROVIDERS) {
  if (!Array.isArray(providers) || providers.length < 10) throw new Error('registry too small');
  const seen = new Set();
  for (const provider of providers) {
    validateProvider(provider);
    if (seen.has(provider.id)) throw new Error(`duplicate provider id: ${provider.id}`);
    seen.add(provider.id);
  }
  assertNoSecrets(providers, 'providers');
  return true;
}

export function scoreProvider(provider) {
  validateProvider(provider);
  const raw = SCORING_WEIGHTS.power * provider.power
    + SCORING_WEIGHTS.stability * provider.stability
    + SCORING_WEIGHTS.agentRisk * provider.agentRisk
    + SCORING_WEIGHTS.agentDeckFit * provider.agentDeckFit;
  return Math.round(raw * 100) / 100;
}

export function rankProviders(providers = PROVIDERS, { includeClosed = false } = {}) {
  validateRegistry(providers);
  const rows = providers
    .filter((p) => includeClosed || p.closed !== true)
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      signup: p.signup,
      cardRequired: p.cardRequired,
      automation: p.automation,
      power: p.power,
      stability: p.stability,
      agentRisk: p.agentRisk,
      agentDeckFit: p.agentDeckFit,
      score: scoreProvider(p),
    }));
  rows.sort((a, b) => b.score - a.score || b.power - a.power || a.id.localeCompare(b.id));
  return rows.map((row, index) => ({ rank: index + 1, ...row }));
}

// --- Safe experiment: deterministic, synthetic, non-sensitive, offline ---

export const EXPERIMENT_ID = 'safe-bench-v1';
export const HASH_CHAIN_SEED = 'agent-deck-safe-bench-v1';
export const HASH_CHAIN_ITERATIONS = 2000;

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest();
}

export function hashChain(iterations = HASH_CHAIN_ITERATIONS) {
  if (!Number.isInteger(iterations) || iterations < 0 || iterations > 10_000_000) {
    throw new Error(`invalid iterations: ${iterations}`);
  }
  let digest = sha256(Buffer.from(HASH_CHAIN_SEED, 'utf8'));
  for (let i = 0; i < iterations; i += 1) {
    const index = Buffer.alloc(8);
    index.writeBigUInt64BE(BigInt(i));
    digest = sha256(Buffer.concat([digest, index]));
  }
  return digest.toString('hex');
}

export function runLocalDryRun({ iterations = HASH_CHAIN_ITERATIONS } = {}) {
  const started = process.hrtime.bigint();
  const finalHash = hashChain(iterations);
  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
  const receipt = {
    experiment: EXPERIMENT_ID,
    task: 'sha256-chain',
    iterations,
    final_hash: finalHash,
    runtime: 'node',
    node_version: process.version,
    elapsed_ms: Math.round(elapsedMs * 1000) / 1000,
    network_used: false,
    contains_sensitive_data: false,
  };
  assertNoSecrets(receipt, 'localReceipt');
  return receipt;
}

export function buildExperimentPlan() {
  return {
    id: EXPERIMENT_ID,
    task: 'Deterministic SHA-256 chain over synthetic counter blocks + optional fixed-seed integer matmul timing on GPU',
    sensitiveData: false,
    networkRequired: false,
    secretsRequired: false,
    signupRequired: false,
    cloudRunRequiresApproval: true,
    approvalGates: [
      'No signup, account creation, payment method, or cloud resource without Meir explicit approval',
      'No existing account credentials/tokens read or used; no secrets in code, metadata, receipts, or logs',
      'Cloud provider run is batch-only, within published free limits, and respects each ToS/AUP (no server farming, no keep-alive, no multi-account)',
      'Any push/workflow/cloud run/commit waits for Meir approval',
    ],
    localFiles: [
      'factory/experiments/safe-bench/task.py',
      'factory/experiments/safe-bench/kaggle-kernel-metadata.template.json',
      'factory/experiments/safe-bench/README.md',
    ],
    commandLocal: 'cd ~/agent-deck && node --test factory/free-compute.test.mjs',
    commandDryRun: 'cd ~/agent-deck && node factory/free-compute.mjs --dry-run 2000',
    commandPython: 'cd ~/agent-deck && python3 factory/experiments/safe-bench/task.py --iterations 2000',
    expectedTaskDigest: hashChain(HASH_CHAIN_ITERATIONS),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  validateRegistry();
  const [flag, rawValue] = process.argv.slice(2);
  if (flag === '--rank') {
    process.stdout.write(`${JSON.stringify(rankProviders(), null, 2)}\n`);
  } else if (flag === '--plan') {
    process.stdout.write(`${JSON.stringify(buildExperimentPlan(), null, 2)}\n`);
  } else if (flag === '--dry-run') {
    const iterations = rawValue === undefined ? HASH_CHAIN_ITERATIONS : Number(rawValue);
    process.stdout.write(`${JSON.stringify(runLocalDryRun({ iterations }), null, 2)}\n`);
  } else {
    process.stderr.write('usage: node factory/free-compute.mjs --rank | --plan | --dry-run [iterations]\n');
    process.exitCode = 2;
  }
}
