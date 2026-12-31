import { chromium } from 'playwright';
import fs from 'node:fs';

const ROOT = '/Users/may215/agent-deck/demo-video';
const iconSvg = fs.readFileSync('/Users/may215/agent-deck/app/public/icon.svg', 'utf8');

const browser = await chromium.launch({headless: true, channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']});

// 1) Branded canvas + persistent DEMO header (1080x1920)
{
  const ctx = await browser.newContext({viewport: {width: 1080, height: 1920}, deviceScaleFactor: 1});
  const page = await ctx.newPage();
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:1080px;height:1920px;overflow:hidden;font-family:"Avenir Next","Helvetica Neue",Arial,sans-serif}
    body{position:relative;background:linear-gradient(155deg,#f7f5ff 0%,#eef2ff 38%,#e8f8ff 72%,#fdf2ff 100%)}
    .blob{position:absolute;border-radius:50%;filter:blur(95px);opacity:.78}
    .b1{width:620px;height:620px;left:-230px;top:-190px;background:#c7d2fe}
    .b2{width:560px;height:560px;right:-220px;top:120px;background:#a5f3fc}
    .b3{width:600px;height:600px;left:-210px;bottom:-240px;background:#fbcfe8}
    .b4{width:520px;height:520px;right:-180px;bottom:-170px;background:#c4b5fd}
    .header{position:absolute;left:44px;right:44px;top:34px;height:140px;display:flex;align-items:center;justify-content:space-between}
    .brand{display:flex;align-items:center;gap:20px}
    .brand .icon{width:74px;height:74px;border-radius:20px;box-shadow:0 12px 30px rgba(79,70,229,.35)}
    .brand .icon svg{width:100%;height:100%;display:block}
    .brand .t1{font-size:42px;font-weight:700;letter-spacing:-.6px;color:#0f172a;line-height:1.05}
    .brand .t2{font-size:23px;font-weight:600;color:#4b5563;margin-top:5px;letter-spacing:.1px}
    .demo{display:flex;align-items:center;gap:14px;padding:16px 26px;border-radius:999px;background:rgba(255,255,255,.72);border:2px solid rgba(79,70,229,.32);box-shadow:0 10px 28px rgba(79,70,229,.16), inset 0 1px 0 rgba(255,255,255,.9);backdrop-filter:blur(18px)}
    .dot{width:16px;height:16px;border-radius:50%;background:#f59e0b;box-shadow:0 0 0 6px rgba(245,158,11,.18)}
    .demo span{font-size:26px;font-weight:700;letter-spacing:1.6px;color:#312e81;white-space:nowrap}
    .frame-shadow{position:absolute;left:34px;top:194px;width:1012px;height:1784px;border-radius:48px 48px 0 0;background:rgba(79,70,229,.14);filter:blur(22px)}
    .frame-border{position:absolute;left:38px;top:198px;width:1004px;height:1800px;border-radius:48px 48px 0 0;border:2px solid rgba(255,255,255,.75);box-shadow:inset 0 2px 0 rgba(255,255,255,.85)}
  </style></head><body>
    <div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>
    <div class="header">
      <div class="brand"><div class="icon">${iconSvg}</div><div><div class="t1">Agent Deck</div><div class="t2">Live control deck for AI coding agents</div></div></div>
      <div class="demo"><div class="dot"></div><span>DEMO · SIMULATED DATA</span></div>
    </div>
    <div class="frame-shadow"></div>
    <div class="frame-border"></div>
  </body></html>`;
  await page.setContent(html, {waitUntil: 'load'});
  await page.evaluate(() => document.fonts?.ready);
  await page.screenshot({path: `${ROOT}/assets/canvas-header.png`, type: 'png'});
  await ctx.close();
}

// 2) Rounded-top mask for the app frame (1000x1778, transparent corners)
{
  const ctx = await browser.newContext({viewport: {width: 1000, height: 1778}, deviceScaleFactor: 1});
  const page = await ctx.newPage();
  const html = `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent;width:1000px;height:1778px;overflow:hidden}.m{width:1000px;height:1778px;background:#000;border-radius:44px 44px 0 0}</style></head><body><div class="m"></div></body></html>`;
  await page.setContent(html, {waitUntil: 'load'});
  await page.screenshot({path: `${ROOT}/assets/app-mask.png`, type: 'png', omitBackground: true});
  await ctx.close();
}

// 3) End card (1080x1920)
{
  const ctx = await browser.newContext({viewport: {width: 1080, height: 1920}, deviceScaleFactor: 1});
  const page = await ctx.newPage();
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box;margin:0;padding:0}
    html,body{width:1080px;height:1920px;overflow:hidden;font-family:"Avenir Next","Helvetica Neue",Arial,sans-serif;color:#0f172a}
    body{position:relative;background:linear-gradient(160deg,#f8f6ff 0%,#eef2ff 36%,#e9f9ff 68%,#fdf1ff 100%);display:flex;align-items:center;justify-content:center}
    .blob{position:absolute;border-radius:50%;filter:blur(100px);opacity:.8}
    .b1{width:720px;height:720px;left:-260px;top:-200px;background:#c7d2fe}
    .b2{width:620px;height:620px;right:-230px;top:180px;background:#a5f3fc}
    .b3{width:680px;height:680px;left:-220px;bottom:-260px;background:#fbcfe8}
    .b4{width:560px;height:560px;right:-190px;bottom:-180px;background:#c4b5fd}
    .cards{position:absolute;inset:0}
    .mini{position:absolute;border-radius:34px;background:rgba(255,255,255,.52);border:2px solid rgba(255,255,255,.85);box-shadow:0 22px 60px rgba(79,70,229,.14), inset 0 1px 0 rgba(255,255,255,.95);backdrop-filter:blur(24px)}
    .m1{left:62px;top:210px;width:360px;height:150px;transform:rotate(-4deg);padding:26px 30px}
    .m2{right:58px;top:300px;width:360px;height:150px;transform:rotate(3.5deg);padding:26px 30px}
    .m3{left:84px;bottom:265px;width:330px;height:136px;transform:rotate(2.6deg);padding:24px 28px}
    .m4{right:70px;bottom:220px;width:350px;height:136px;transform:rotate(-3deg);padding:24px 28px}
    .mini .k{font-size:22px;font-weight:700;letter-spacing:.8px;color:#6366f1;text-transform:uppercase}
    .mini .v{font-size:34px;font-weight:700;margin-top:8px;color:#1e1b4b}
    .mini .s{font-size:21px;font-weight:600;color:#475569;margin-top:6px}
    .glass{position:relative;width:852px;padding:74px 58px 62px;border-radius:72px;background:linear-gradient(150deg,rgba(255,255,255,.82),rgba(255,255,255,.58));border:2.5px solid rgba(255,255,255,.95);box-shadow:0 40px 110px rgba(79,70,229,.24),0 8px 24px rgba(15,23,42,.08),inset 0 2px 0 rgba(255,255,255,.98);backdrop-filter:blur(34px);text-align:center}
    .icon{width:168px;height:168px;margin:0 auto 34px;border-radius:40px;box-shadow:0 26px 60px rgba(79,70,229,.42)}
    .icon svg{width:100%;height:100%;display:block}
    h1{font-size:104px;line-height:1;letter-spacing:-3px;font-weight:700;color:#0f172a}
    .tag{font-size:40px;font-weight:600;line-height:1.28;color:#334155;margin-top:26px;letter-spacing:-.2px}
    .chips{display:flex;flex-wrap:wrap;justify-content:center;gap:14px;margin-top:40px}
    .chip{font-size:27px;font-weight:700;color:#312e81;padding:15px 26px;border-radius:999px;background:rgba(238,242,255,.86);border:1.5px solid rgba(99,102,241,.28)}
    .demo{display:inline-flex;align-items:center;gap:16px;margin-top:44px;padding:20px 34px;border-radius:999px;background:rgba(255,251,235,.92);border:2px solid rgba(245,158,11,.5);box-shadow:0 12px 30px rgba(245,158,11,.15)}
    .dot{width:18px;height:18px;border-radius:50%;background:#f59e0b;box-shadow:0 0 0 7px rgba(245,158,11,.18)}
    .demo span{font-size:30px;font-weight:700;letter-spacing:1.7px;color:#78350f}
    .foot{margin-top:52px;padding-top:34px;border-top:1.5px solid rgba(99,102,241,.2);font-size:29px;font-weight:600;color:#475569;line-height:1.5}
    .foot b{color:#1e1b4b;font-weight:700}
    .badge{display:inline-block;margin-top:18px;font-size:24px;font-weight:700;color:#4338ca;letter-spacing:.6px}
  </style></head><body>
    <div class="blob b1"></div><div class="blob b2"></div><div class="blob b3"></div><div class="blob b4"></div>
    <div class="cards">
      <div class="mini m1"><div class="k">Live queue</div><div class="v">7 / 12 done</div><div class="s">Running · Waiting · Parked</div></div>
      <div class="mini m2"><div class="k">Verified done</div><div class="v">playwright 48/48</div><div class="s">Evidence attached</div></div>
      <div class="mini m3"><div class="k">Context</div><div class="v">Warning &gt; 80%</div><div class="s">Compaction forecast</div></div>
      <div class="mini m4"><div class="k">Control v2</div><div class="v">Audited + Undo</div><div class="s">Read-only by default</div></div>
    </div>
    <div class="glass">
      <div class="icon">${iconSvg}</div>
      <h1>Agent Deck</h1>
      <div class="tag">Live control deck for<br/>AI coding agents</div>
      <div class="chips"><div class="chip">Read-only by default</div><div class="chip">Verified done</div><div class="chip">English + Hebrew</div></div>
      <div class="demo"><div class="dot"></div><span>DEMO · SIMULATED DATA</span></div>
      <div class="foot"><b>Open source · MIT license</b><br/>Queue · Sessions · Tokens · Audit · Undo</div>
      <div class="badge">github.com/may215/agent-deck</div>
    </div>
  </body></html>`;
  await page.setContent(html, {waitUntil: 'load'});
  await page.evaluate(() => document.fonts?.ready);
  await page.screenshot({path: `${ROOT}/assets/endcard.png`, type: 'png'});
  await ctx.close();
}

await browser.close();
console.log('assets written');
