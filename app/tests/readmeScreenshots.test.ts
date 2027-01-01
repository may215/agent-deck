import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, '..', '..');
const README_PATH = path.join(REPO_ROOT, 'README.md');

const EXPECTED_SCREENSHOTS = [
  'overview-light.png',
  'queue-light.png',
  'sessions-light.png',
  'tokens-light.png',
  'reports-light.png',
  'needs-me-light.png',
  'metrics-light.png',
  'settings-light.png',
  'history-light.png',
  'control-light.png',
  'queue-detail-light.png',
  'sessions-detail-light.png',
  'control-confirm-light.png',
];
const EXPECTED_QUEUE_ANIMATION = 'queue-flow.gif';

function readReadme(): string {
  return fs.readFileSync(README_PATH, 'utf8');
}

function extractImageTargets(markdown: string): string[] {
  const targets: string[] = [];
  const markdownImages = /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  const htmlImages = /<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/gi;
  for (const match of markdown.matchAll(markdownImages)) targets.push(match[1]);
  for (const match of markdown.matchAll(htmlImages)) targets.push(match[1]);
  return targets;
}

function extractMarkdownLinks(markdown: string): string[] {
  const targets: string[] = [];
  const markdownLinks = /(?<!!)\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+["'][^"']*["'])?\s*\)/g;
  for (const match of markdown.matchAll(markdownLinks)) targets.push(match[1]);
  return targets;
}

function resolveLocalTarget(target: string): string | null {
  if (/^(https?:|data:|mailto:|#)/i.test(target)) return null;
  const clean = decodeURIComponent(target.split('#')[0].split('?')[0]);
  return path.resolve(REPO_ROOT, clean);
}

function readPngDimensions(filePath: string): {width: number; height: number} {
  const buf = fs.readFileSync(filePath);
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.ok(buf.subarray(0, 8).equals(signature), `${filePath} must be a valid PNG`);
  assert.equal(buf.subarray(12, 16).toString('ascii'), 'IHDR', `${filePath} missing IHDR chunk`);
  return {width: buf.readUInt32BE(16), height: buf.readUInt32BE(20)};
}

test('regression: every image and local link referenced by README exists on disk', () => {
  const readme = readReadme();
  const targets = [...extractImageTargets(readme), ...extractMarkdownLinks(readme)];
  assert.ok(targets.length > 0, 'README must reference images and links');
  for (const target of targets) {
    const resolved = resolveLocalTarget(target);
    if (!resolved) continue;
    assert.ok(fs.existsSync(resolved), `README local reference is broken: ${target}`);
    assert.ok(fs.statSync(resolved).isFile(), `README local reference is not a file: ${target}`);
    assert.ok(fs.statSync(resolved).size > 0, `README local reference is empty: ${target}`);
  }
});

test('regression: README screenshot section references all required English demo screenshots', () => {
  const readme = readReadme();
  assert.match(readme, /^## Screenshots$/m, 'README must contain a Screenshots section');
  assert.match(readme, /English UI/, 'README screenshots section must state the screenshots are English');
  assert.match(readme, /Demo mode with fictional data only/i, 'README screenshots must state demo-only fictional data');
  const targets = extractImageTargets(readme);
  for (const file of EXPECTED_SCREENSHOTS) {
    const rel = `docs/screenshots/${file}`;
    assert.ok(
      targets.some((target) => target.replace(/^\.\//, '') === rel),
      `README must reference ${rel}`
    );
    const abs = path.join(REPO_ROOT, rel);
    assert.ok(fs.existsSync(abs), `missing screenshot file: ${rel}`);
    const {width, height} = readPngDimensions(abs);
    assert.ok(width >= 1000 && width <= 4000, `${rel} width ${width} outside expected range`);
    assert.ok(height >= 1000 && height <= 8000, `${rel} height ${height} outside expected range`);
    assert.ok(fs.statSync(abs).size >= 50_000, `${rel} looks unexpectedly small`);
  }

  const gifRel = `docs/screenshots/${EXPECTED_QUEUE_ANIMATION}`;
  assert.ok(
    targets.some((target) => target.replace(/^\.\//, '') === gifRel),
    `README must reference the queue flow animation ${gifRel}`
  );
  const gifAbs = path.join(REPO_ROOT, gifRel);
  assert.ok(fs.existsSync(gifAbs), `missing queue flow animation: ${gifRel}`);
  const gifHead = fs.readFileSync(gifAbs).subarray(0, 6).toString('ascii');
  assert.ok(gifHead === 'GIF89a' || gifHead === 'GIF87a', `${gifRel} must be a valid GIF`);
  assert.ok(fs.statSync(gifAbs).size >= 50_000, `${gifRel} looks unexpectedly small`);
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'docs/screenshots/queue-flow.mp4')), 'missing queue flow MP4');
  assert.ok(fs.existsSync(path.join(REPO_ROOT, 'docs/screenshots/queue-flow.srt')), 'missing queue flow captions');
});

test('regression: README screenshot captions are present and non-empty', () => {
  const readme = readReadme();
  const section = readme.split('## Screenshots')[1]?.split('\n## ')[0] ?? '';
  const captions = [...section.matchAll(/!\[([^\]]*)\]\(docs\/screenshots\/[^)]+\)/g)].map((m) => m[1].trim());
  assert.equal(captions.length, EXPECTED_SCREENSHOTS.length + 1);
  for (const caption of captions) {
    assert.ok(caption.length >= 10, `screenshot caption too short: "${caption}"`);
  }
});
