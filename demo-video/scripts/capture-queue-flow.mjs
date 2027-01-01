// Records an English demo-only queue-flow animation (GIF + MP4) from the Queue Board.
// Uses the built-in deterministic "Simulate live (Demo)" cycle (4 phases, 2.6s each)
// so cards visibly move waiting -> running -> done / parked. No real data is recorded.
// Usage: node scripts/capture-queue-flow.mjs [baseUrl]
import {chromium} from 'playwright';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = path.join(ROOT, 'docs', 'screenshots');
const FRAMES = path.join(ROOT, 'demo-video', 'clips', 'queue-flow-frames');
const BASE_URL = process.argv[2] || 'http://127.0.0.1:4322';
const FPS = 8;
const CYCLE_SEC = 4 * 2.6; // deterministic demo cycle length
fs.mkdirSync(OUT, {recursive: true});
fs.rmSync(FRAMES, {recursive: true, force: true});
fs.mkdirSync(FRAMES, {recursive: true});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await chromium.launch({
  headless: true,
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'],
});
const ctx = await browser.newContext({
  viewport: {width: 1440, height: 900},
  deviceScaleFactor: 1,
  locale: 'en-US',
  colorScheme: 'light',
  reducedMotion: 'no-preference',
  serviceWorkers: 'block',
});
const page = await ctx.newPage();
await page.addInitScript(() => {
  localStorage.setItem('agent_deck_settings_v2', JSON.stringify({locale: 'en', theme: 'light'}));
  localStorage.setItem('agent_deck_ui_state_v1', JSON.stringify({version: 1, activeScreen: 'queue', locale: 'en'}));
});
await page.goto(BASE_URL, {waitUntil: 'domcontentloaded'});
await page.waitForSelector('button[aria-pressed]');
await sleep(1200);
await page.locator('button[aria-pressed]').first().click();
await page.waitForFunction(() => document.body.innerText.includes('demo-crm'));
await page.evaluate(() => document.fonts?.ready);
await page.locator('nav button', {hasText: 'Queue Board'}).first().click();
await sleep(900);
await page.evaluate(() => window.scrollTo(0, 0));
await sleep(300);

const guard = await page.locator('body').innerText();
if (!guard.includes('demo-crm') || /musicker|alibaba-token|deskcommcrm/i.test(guard)) {
  throw new Error('Refusing to record: demo snapshot is not active/clean');
}

// Restart the deterministic simulation cycle at phase 1 so the clip loops cleanly.
const liveBtn = page.locator('button[aria-pressed]').first();
await liveBtn.click();
await sleep(250);
await liveBtn.click();
await sleep(250);

const clip = {x: 240, y: 16, width: 1200, height: 884};
const started = Date.now();
const totalMs = CYCLE_SEC * 1000;
let i = 0;
while (true) {
  const elapsed = Date.now() - started;
  if (elapsed >= totalMs) break;
  await page.screenshot({path: path.join(FRAMES, `f${String(i).padStart(4, '0')}.png`), clip});
  i++;
  const nextAt = started + i * (1000 / FPS);
  const wait = nextAt - Date.now();
  if (wait > 0) await sleep(wait);
}

const guardEnd = await page.locator('body').innerText();
if (!guardEnd.includes('demo-crm') || /musicker|alibaba-token|deskcommcrm/i.test(guardEnd)) {
  throw new Error('Demo guard failed at end of capture');
}
await browser.close();

const gif = path.join(OUT, 'queue-flow.gif');
const mp4 = path.join(OUT, 'queue-flow.mp4');
const palette = path.join(FRAMES, 'palette.png');
const input = ['-y', '-framerate', String(FPS), '-i', path.join(FRAMES, 'f%04d.png')];
execFileSync('ffmpeg', [...input, '-vf', 'fps=8,scale=1000:-1:flags=lanczos,palettegen=stats_mode=diff', palette], {stdio: 'ignore'});
execFileSync('ffmpeg', [
  ...input, '-i', palette, '-lavfi',
  'fps=8,scale=1000:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle',
  '-loop', '0', gif,
], {stdio: 'ignore'});
execFileSync('ffmpeg', [
  ...input, '-vf', 'fps=8,scale=1000:-2:flags=lanczos,format=yuv420p',
  '-c:v', 'libx264', '-preset', 'slow', '-crf', '23', '-movflags', '+faststart', '-an', mp4,
], {stdio: 'ignore'});

const srt = path.join(OUT, 'queue-flow.srt');
const phases = [
  ['0.0', 'Demo queue: Widget position choice is running, next cards are waiting'],
  ['2.6', 'Demo queue: Widget position choice finishes verified; invoice card starts running'],
  ['5.2', 'Demo queue: verified card moves to Done; running card keeps updating'],
  ['7.8', 'Demo queue: Debounce customer search filter moves to Parked; cycle repeats'],
];
fs.writeFileSync(srt, phases.map(([t, text], idx) => {
  const sec = Number(t);
  const fmt = (v) => `00:00:${String(Math.floor(v)).padStart(2, '0')},000`;
  return `${idx + 1}\n${fmt(sec)} --> ${fmt(sec + 2.6)}\n${text}\n`;
}).join('\n'));
fs.rmSync(FRAMES, {recursive: true, force: true});
console.log(`saved queue-flow.gif (${Math.round(fs.statSync(gif).size / 1024)} KB), queue-flow.mp4 (${Math.round(fs.statSync(mp4).size / 1024)} KB), queue-flow.srt (${i} frames)`);
