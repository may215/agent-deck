// Captures English README screenshots from Agent Deck's built-in Demo mode.
// Demo-only: fictional data (demo-crm / demo-billing); never records real queue data.
// Usage: node scripts/capture-screenshots.mjs [baseUrl]
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const BASE_URL = process.argv[2] || 'http://127.0.0.1:4322';
fs.mkdirSync(OUT, {recursive: true});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: {width: 1440, height: 1000},
  deviceScaleFactor: 1,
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
page.on('pageerror', (e) => pageErrors.push(String(e).slice(0, 200)));

await page.goto(BASE_URL, {waitUntil: 'domcontentloaded'});
await page.waitForSelector('button[aria-pressed]');
await sleep(1200);
// Enable the built-in fictional Demo mode ("Simulate live (Demo)").
await page.locator('button[aria-pressed]').first().click();
await page.waitForFunction(() => document.body.innerText.includes('demo-crm'));
await page.evaluate(() => document.fonts?.ready);
await sleep(500);

const guard = await page.locator('body').innerText();
if (!guard.includes('demo-crm') || /musicker|alibaba-token|deskcommcrm/i.test(guard)) {
  throw new Error('Refusing to capture: demo snapshot is not active/clean');
}

const nav = async (label) => {
  await page.locator('nav button', {hasText: label}).first().click();
  await sleep(700);
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(350);
};

const shot = async (name, opts = {}) => {
  const file = path.join(OUT, name);
  await page.screenshot({path: file, ...opts});
  const kb = Math.round(fs.statSync(file).size / 1024);
  console.log(`saved ${name} (${kb} KB)`);
};

const screens = [
  ['Overview', 'overview-light.png'],
  ['Queue Board', 'queue-light.png'],
  ['Sessions', 'sessions-light.png'],
  ['Needs-Me Inbox', 'needs-me-light.png'],
  ['Replay & Ops', 'history-light.png'],
  ['Tokens & Cost', 'tokens-light.png'],
  ['Reports', 'reports-light.png'],
  ['Metrics & Graphs', 'metrics-light.png'],
  ['Control & MCP', 'control-light.png'],
  ['Settings', 'settings-light.png'],
];

for (const [label, file] of screens) {
  await nav(label);
  await sleep(450);
  await shot(file, {fullPage: true});
}

// Detail: queue card drawer with claims, verification and card summary.
await nav('Queue Board');
await sleep(350);
const openedCard = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('main button')].find(
    (b) => b.innerText.includes('Contact timeline pagination') && b.innerText.includes('demo-crm')
  );
  if (!btn) return false;
  btn.click();
  return true;
});
if (!openedCard) throw new Error('Queue card not found for detail screenshot');
await sleep(700);
await shot('queue-detail-light.png', {fullPage: false});
await page.keyboard.press('Escape');
await sleep(350);

// Detail: session drawer with context composition.
await nav('Sessions');
await sleep(350);
const openedSession = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('main button')].find(
    (b) => b.innerText.includes('Inspect playwright trace snapshots')
  );
  if (!btn) return false;
  btn.click();
  return true;
});
if (!openedSession) throw new Error('Session row not found for detail screenshot');
await sleep(700);
await page.evaluate(() => {
  const dlg = document.querySelector('[role="dialog"]');
  if (!dlg) return;
  const sc = [...dlg.querySelectorAll('*')].find((e) => e.scrollHeight > e.clientHeight + 20);
  if (sc) sc.scrollTop = 215;
});
await sleep(450);
await shot('sessions-detail-light.png', {fullPage: false});
await page.keyboard.press('Escape');
await sleep(350);

// Detail: Control & MCP confirmation modal (not confirmed; demo only).
await nav('Control & MCP');
await sleep(350);
await page.getByRole('button', {name: /Arm v2 Control/i}).click();
await sleep(350);
await page.getByRole('button', {name: /Toggle STOP Kill Switch/i}).click();
await sleep(500);
await shot('control-confirm-light.png', {fullPage: false});
await page.keyboard.press('Escape');

const guardAfter = await page.locator('body').innerText();
if (!guardAfter.includes('demo-crm') || /musicker|alibaba-token|deskcommcrm/i.test(guardAfter)) {
  throw new Error('Demo guard failed after capture');
}
if (pageErrors.length) {
  throw new Error(`Page errors during capture: ${pageErrors.join('; ')}`);
}
await browser.close();
console.log('done: 10 screen screenshots + 3 detail screenshots (English, demo data only)');
