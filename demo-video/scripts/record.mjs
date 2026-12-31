import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = '/Users/may215/agent-deck/demo-video';
const FRAMES = path.join(ROOT, 'clips', 'take-frames');
const END_T = 41.0; // seconds of app footage (end card covers 41.0–45.0)
fs.rmSync(FRAMES, {recursive: true, force: true});
fs.mkdirSync(FRAMES, {recursive: true});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = {events: [], warnings: [], frames: []};
let T0 = 0;
let demoClickAt = 0;
const mark = (name) => { const t = T0 ? Number(((Date.now() - T0) / 1000).toFixed(2)) : null; log.events.push({name, t}); console.log(`[${t ?? '-'}] ${name}`); };
const waitTo = async (sec) => { const d = T0 + sec * 1000 - Date.now(); if (d > 0) await sleep(d); };

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: {width: 432, height: 768},
  deviceScaleFactor: 2.5,
  locale: 'en-US',
  colorScheme: 'light',
  reducedMotion: 'no-preference',
  serviceWorkers: 'block',
});
const page = await ctx.newPage();
await page.addInitScript(() => {
  localStorage.setItem('agent_deck_settings_v2', JSON.stringify({locale: 'en', theme: 'light'}));
  localStorage.setItem('agent_deck_ui_state_v1', JSON.stringify({version: 1, activeScreen: 'overview', locale: 'en'}));
});
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 160)));

await page.goto('http://127.0.0.1:4321', {waitUntil: 'domcontentloaded'});
await page.waitForSelector('button[aria-pressed]');
await page.waitForTimeout(1800); // let initial real snapshot/SSE settle (never recorded)

// Turn on the built-in fictional Demo mode. Everything recorded is demo-only data.
await page.locator('button[aria-pressed]').first().click();
demoClickAt = Date.now();
await page.getByText('demo-crm').first().waitFor();
await page.evaluate(() => document.fonts?.ready);
const guardText = await page.locator('body').innerText();
if (!guardText.includes('demo-crm') || /musicker|alibaba-token|Agent Deck short video|deskcommcrm/i.test(guardText)) {
  throw new Error('Refusing to record: demo snapshot is not active/clean');
}
await sleep(450);
log.demoWarmupSec = Number(((Date.now() - demoClickAt) / 1000).toFixed(2));

// ---------- Capture loop: native 1080x1920 JPEG frames with real timestamps ----------
let stop = false;
let frameCount = 0;
async function capture() {
  while (!stop) {
    const ms = Date.now() - T0;
    if (ms >= END_T * 1000 + 50) break;
    try {
      const buf = await page.screenshot({type: 'jpeg', quality: 85});
      const file = `f${String(frameCount).padStart(5, '0')}_${Math.round(ms)}.jpg`;
      fs.writeFileSync(path.join(FRAMES, file), buf);
      log.frames.push({i: frameCount, ms, file});
      frameCount++;
    } catch (err) {
      log.warnings.push({t: Number(((Date.now() - T0) / 1000).toFixed(2)), err: String(err).slice(0, 140)});
    }
  }
}

// ---------- Page helpers ----------
const smoothScrollTo = async (target, ms) => {
  await page.evaluate(({target, ms}) => new Promise((res) => {
    const start = window.scrollY;
    const delta = Math.max(0, target) - start;
    if (ms <= 0) { window.scrollTo(0, Math.max(0, target)); res(); return; }
    const s = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - s) / ms);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      window.scrollTo(0, start + delta * e);
      if (p < 1) requestAnimationFrame(step); else res();
    };
    requestAnimationFrame(step);
  }), {target, ms});
};
const nav = async (label) => {
  await page.getByRole('button', {name: /Open navigation menu/i}).click();
  await sleep(380);
  await page.locator('nav button', {hasText: label}).first().click();
  await sleep(950);
};
const mainTextY = async (text, exact = false) => page.evaluate(({text, exact}) => {
  const root = document.querySelector('main') || document.body;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const val = w.currentNode.textContent.trim();
    if (!val) continue;
    if (exact ? val === text : val.includes(text)) {
      const el = w.currentNode.parentElement;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) return Math.round(r.top + window.scrollY);
    }
  }
  return null;
}, {text, exact});
const scrollDialogToText = async (text, offset, ms) => {
  return page.evaluate(({text, offset, ms}) => new Promise((res) => {
    const dlg = document.querySelector('[role="dialog"]');
    if (!dlg) return res(null);
    const w = document.createTreeWalker(dlg, NodeFilter.SHOW_TEXT);
    let target = null;
    while (w.nextNode()) {
      const t = w.currentNode.textContent.trim();
      if (t.includes(text)) { target = w.currentNode.parentElement; break; }
    }
    if (!target) return res(null);
    let sc = target;
    while (sc && !(sc.scrollHeight > sc.clientHeight + 20)) sc = sc.parentElement;
    if (!sc) return res(null);
    const from = sc.scrollTop;
    const tr = target.getBoundingClientRect();
    const pr = sc.getBoundingClientRect();
    const max = sc.scrollHeight - sc.clientHeight;
    const to = Math.max(0, Math.min(max, from + (tr.top - pr.top) - offset));
    if (ms <= 0) { sc.scrollTop = to; return res(to); }
    const s = performance.now();
    const step = (now) => {
      const p = Math.min(1, (now - s) / ms);
      const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
      sc.scrollTop = from + (to - from) * e;
      if (p < 1) requestAnimationFrame(step); else res(to);
    };
    requestAnimationFrame(step);
  }), {text, offset, ms});
};
const scrollDialogBy = async (delta, ms) => page.evaluate(({delta, ms}) => new Promise((res) => {
  const dlg = document.querySelector('[role="dialog"]');
  if (!dlg) return res(null);
  const all = [...dlg.querySelectorAll('*')].filter((e) => e.scrollHeight > e.clientHeight + 20);
  const sc = all[0];
  if (!sc) return res(null);
  const from = sc.scrollTop;
  const max = sc.scrollHeight - sc.clientHeight;
  const to = Math.max(0, Math.min(max, from + delta));
  if (ms <= 0) { sc.scrollTop = to; return res(to); }
  const s = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - s) / ms);
    const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
    sc.scrollTop = from + (to - from) * e;
    if (p < 1) requestAnimationFrame(step); else res(to);
  };
  requestAnimationFrame(step);
}), {delta, ms});

// ---------- 41s action timeline ----------
const timeline = async () => {
  await waitTo(0.0);
  mark('scene1_overview_start');

  // Scene 1 — Overview: live 7/12, Now Running, then Agent Communication Map
  await waitTo(0.7);
  await smoothScrollTo(80, 1900);
  await waitTo(2.7);
  const commY = await page.evaluate(() => {
    const el = document.querySelector('main [data-overview-comm-map="true"]');
    if (!el) return 900;
    return Math.round(el.getBoundingClientRect().top + window.scrollY - 96);
  });
  mark(`scroll_comm_map_y${commY}`);
  await smoothScrollTo(commY, 1900);
  await waitTo(6.1);
  await smoothScrollTo(commY + 46, 900);

  // Scene 2 — Needs-Me Inbox: alert cards + quota burn-down
  await waitTo(7.6);
  mark('scene2_inbox_nav');
  await nav('Needs-Me Inbox');
  await waitTo(8.95);
  await smoothScrollTo(900, 650);
  await waitTo(10.05);
  await smoothScrollTo(1720, 1450);
  await waitTo(11.9);
  await smoothScrollTo(2272, 700);
  mark('inbox_quota_card');
  await waitTo(13.5);

  // Scene 3 — Queue Board live movement + read-only Card Details
  mark('scene3_queue_nav');
  await nav('Queue Board');
  await waitTo(14.95);
  const cardY = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.innerText.includes('Fix RTL tooltip arrow offset') && b.innerText.includes('demo-crm')
    );
    if (!btn) return null;
    return Math.round(btn.getBoundingClientRect().top + window.scrollY);
  });
  mark(`queue_donecard_y${cardY}`);
  await smoothScrollTo(Math.max(0, (cardY ?? 2800) - 330), 1150);
  await waitTo(16.95);
  // open the verified-done card without auto-scrolling the page
  const clicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.innerText.includes('Fix RTL tooltip arrow offset') && b.innerText.includes('demo-crm')
    );
    if (!btn) return false;
    btn.click();
    return true;
  });
  mark(`clicked_donecard=${clicked}`);
  await sleep(600);
  await scrollDialogToText('Code Changes, Commits & PR', 92, 950);
  mark('drawer_code_changes');
  await waitTo(20.9);

  // Scene 4 — Sessions: tester subagent context >80% warning + composition + compaction forecast
  await page.keyboard.press('Escape');
  await sleep(350);
  mark('scene4_sessions_nav');
  await nav('Sessions');
  await waitTo(22.55);
  const testerY = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.innerText.includes('Inspect playwright trace snapshots')
    );
    if (!btn) return null;
    return Math.round(btn.getBoundingClientRect().top + window.scrollY);
  });
  mark(`sessions_tester_y${testerY}`);
  await smoothScrollTo(Math.max(0, (testerY ?? 2300) - 130), 1150);
  await waitTo(23.85);
  const testerClicked = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('main button')].find(
      (b) => b.innerText.includes('Inspect playwright trace snapshots')
    );
    if (!btn) return false;
    btn.click();
    return true;
  });
  mark(`clicked_tester=${testerClicked}`);
  await sleep(550);
  await scrollDialogBy(215, 700);
  mark('drawer_context_composition');
  await waitTo(26.8);

  // Scene 5 — Replay & Ops: Overnight Report + stored snapshots
  await page.keyboard.press('Escape');
  await sleep(350);
  mark('scene5_history_nav');
  await nav('Replay & Ops');
  await waitTo(28.5);
  const overY = await mainTextY('Overnight Report & Snapshot Store');
  mark(`history_overnight_y${overY}`);
  await smoothScrollTo(Math.max(0, (overY ?? 366) - 96), 900);
  await waitTo(31.0);

  // Scene 6 — Command Palette -> Control & MCP -> arm -> confirm modal with reason -> audit/undo
  mark('scene6_cmdk_open');
  await page.keyboard.press('Meta+K');
  await waitTo(31.55);
  await page.keyboard.type('control', {delay: 55});
  await waitTo(32.55);
  mark('cmdk_enter_control');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('main')?.innerText.includes('v2 Control Gate'), {timeout: 4000});
  const onControl = (await page.locator('main').innerText()).includes('v2 Control Gate');
  mark(`on_control_screen=${onControl}`);
  await smoothScrollTo(0, 420);
  mark('control_scrolled_top');
  await waitTo(34.45);
  await page.getByRole('button', {name: /Arm v2 Control/i}).click();
  mark('clicked_arm_v2');
  await waitTo(35.2);
  await page.getByRole('button', {name: /Toggle STOP Kill Switch/i}).click();
  mark('clicked_stop_toggle');
  await waitTo(35.95);
  const input = page.locator('[role="dialog"] input, [role="dialog"] textarea').first();
  await input.click();
  const reason = 'Reviewed stuck card; pausing new runs';
  await input.fill('Reviewed');
  await waitTo(36.2);
  await input.fill('Reviewed stuck card;');
  await waitTo(36.45);
  await input.fill(reason);
  mark('typed_audit_reason');
  await waitTo(36.95);
  await page.getByRole('button', {name: /Confirm & Execute/i}).click();
  mark('clicked_confirm_execute');
  await waitTo(38.0);
  await waitTo(END_T + 0.15);
};

// Pre-warm all lazy screens so navigation cuts are instant (not recorded).
await page.evaluate(() => window.scrollTo(0, 0));
for (const label of ['Needs-Me Inbox', 'Queue Board', 'Sessions', 'Replay & Ops', 'Tokens & Cost', 'Metrics & Graphs', 'Reports', 'Control & MCP', 'Settings']) {
  await nav(label);
  await sleep(150);
}
await nav('Overview');
await page.evaluate(() => window.scrollTo(0, 0));
await sleep(400);
// Safety: demo snapshot must still be the only data visible before recording starts
const guard2 = await page.locator('body').innerText();
if (!guard2.includes('demo-crm') || /musicker|alibaba-token|Agent Deck short video|deskcommcrm/i.test(guard2)) {
  throw new Error('Refusing to record: demo snapshot lost after prewarm');
}

await (async () => {
  T0 = Date.now();
  const cap = capture();
  const act = timeline().catch((e) => { log.warnings.push({timelineError: String(e).slice(0, 300)}); console.error('TIMELINE ERROR', e); stop = true; });
  await Promise.allSettled([act, cap]);
  stop = true;
  await cap;
})();

log.durationSec = Number(((Date.now() - T0) / 1000).toFixed(2));
log.pageErrors = pageErrors;
log.guardTextHasPrivate = /musicker|alibaba-token|Agent Deck short video|deskcommcrm/i.test(await page.locator('body').innerText().catch(() => ''));
fs.writeFileSync(path.join(ROOT, 'clips', 'take-log.json'), JSON.stringify(log, null, 1));
console.log(JSON.stringify({frames: log.frames.length, durationSec: log.durationSec, warnings: log.warnings.slice(0, 5), guardTextHasPrivate: log.guardTextHasPrivate, demoWarmupSec: log.demoWarmupSec, events: log.events.slice(-6)}, null, 1));
await browser.close();
