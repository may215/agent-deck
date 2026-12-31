// Assemble the final 45s vertical Agent Deck demo video from captured frames + assets.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = '/Users/may215/agent-deck/demo-video';
const OUT = path.join(ROOT, 'out');
fs.mkdirSync(OUT, {recursive: true});
const run = (args) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], {stdio: 'inherit'});

// 1) concat list with real timestamps (30fps resample in ffmpeg), exactly 41.000s
const log = JSON.parse(fs.readFileSync(path.join(ROOT, 'clips', 'take-log.json'), 'utf8'));
const frames = log.frames.filter((f) => f.ms <= 41000);
const lines = ['ffconcat version 1.0'];
for (let i = 0; i < frames.length; i++) {
  const f = frames[i];
  const nextMs = i + 1 < frames.length ? frames[i + 1].ms : 41000;
  const dur = Math.max(0.001, (nextMs - f.ms) / 1000);
  lines.push(`file 'take-frames/${f.file}'`, `duration ${dur.toFixed(4)}`);
}
lines.push(`file 'take-frames/${frames[frames.length - 1].file}'`);
fs.writeFileSync(path.join(ROOT, 'clips', 'frames.ffconcat'), lines.join('\n') + '\n');

// 2) app footage composited into branded canvas (1080x1920), persistent DEMO header baked in
run([
  '-f', 'concat', '-safe', '0', '-i', path.join(ROOT, 'clips', 'frames.ffconcat'),
  '-loop', '1', '-i', path.join(ROOT, 'assets', 'canvas-header.png'),
  '-loop', '1', '-i', path.join(ROOT, 'assets', 'app-mask.png'),
  '-filter_complex', [
    '[0:v]fps=30,scale=1000:1778:flags=lanczos,format=rgba[fg]',
    '[2:v]fps=30,format=rgba,alphaextract[mask]',
    '[fg][mask]alphamerge[app]',
    '[1:v]fps=30[bg]',
    '[bg][app]overlay=40:200:format=auto[base]',
    '[base]fade=t=in:st=0:d=0.25:color=white,fade=t=out:st=40.75:d=0.25:color=white,format=yuv420p[v]',
  ].join(';'),
  '-map', '[v]', '-t', '41', '-r', '30', '-c:v', 'libx264', '-preset', 'fast', '-crf', '15',
  '-movflags', '+faststart', path.join(ROOT, 'clips', 'base-41s.mp4'),
]);

// 3) end card (4.0s, subtle zoom, fade from white)
run([
  '-i', path.join(ROOT, 'assets', 'endcard.png'),
  '-filter_complex', "[0:v]scale=1188:2112:flags=lanczos,zoompan=z='min(zoom+0.00035,1.042)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=120:s=1080x1920:fps=30,fade=t=in:st=0:d=0.3:color=white,format=yuv420p[v]",
  '-map', '[v]', '-t', '4', '-r', '30', '-c:v', 'libx264', '-preset', 'fast', '-crf', '15',
  '-movflags', '+faststart', path.join(ROOT, 'clips', 'endcard-4s.mp4'),
]);

// 4) final: concat 41s + 4s, burn English captions, add original music (loudness normalized)
const finalMp4 = path.join(OUT, 'agent-deck-demo-45s-vertical-1080x1920.mp4');
run([
  '-i', path.join(ROOT, 'clips', 'base-41s.mp4'),
  '-i', path.join(ROOT, 'clips', 'endcard-4s.mp4'),
  '-i', path.join(ROOT, 'assets', 'music.wav'),
  '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[vid];[vid]ass=' + path.join(ROOT, 'assets', 'captions.ass') + ',scale=in_range=full:out_range=tv,format=yuv420p[v];[2:a]loudnorm=I=-16:TP=-1.5:LRA=7[a]',
  '-map', '[v]', '-map', '[a]', '-t', '45',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-r', '30',
  '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-movflags', '+faststart', finalMp4,
]);

// 5) poster frame
run(['-ss', '0.55', '-i', finalMp4, '-frames:v', '1', '-q:v', '2', path.join(OUT, 'poster.jpg')]);
// 6) sanitized metadata (strip container metadata)
const tmp = finalMp4 + '.clean.mp4';
run(['-i', finalMp4, '-map_metadata', '-1', '-c', 'copy', '-movflags', '+faststart', tmp]);
fs.renameSync(tmp, finalMp4);
console.log('built', finalMp4);
