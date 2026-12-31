// Original royalty-free score for the Agent Deck 45s demo video.
// Procedurally synthesized from scratch (no samples, no third-party recordings).
import fs from 'node:fs';

const SR = 48000;
const DUR = 45.0;
const N = Math.round(SR * DUR);
const L = new Float32Array(N);
const R = new Float32Array(N);
const TAU = Math.PI * 2;
const BPM = 112;
const BEAT = 60 / BPM;           // 0.535714s
const BAR = BEAT * 4;            // 2.142857s
const BARS = 21;                 // 21 bars = 45.0s exactly
const midi = (m) => 440 * Math.pow(2, (m - 69) / 12);

// deterministic noise
let seed = 20261231;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const noise = () => rand() * 2 - 1;

// chord progression: Am7 | Fmaj7 | Cmaj7 | G6 (voiced) — cycles 4 bars, resolves to Am7 on final bar
const CHORDS = [
  {root: 45, notes: [57, 60, 64, 67]}, // Am7
  {root: 41, notes: [53, 57, 60, 64]}, // Fmaj7
  {root: 48, notes: [55, 59, 64, 67]}, // Cmaj7 (G B E G)
  {root: 43, notes: [55, 59, 62, 64]}, // G6 (G B D E)
];
const chordForBar = (bar) => (bar >= BARS - 1 ? CHORDS[0] : CHORDS[bar % 4]);

const addSample = (bufL, bufR, i, l, r) => { if (i >= 0 && i < N) { bufL[i] += l; bufR[i] += r; } };

// Pad: warm additive tone, slow attack/release, stereo detune
for (let bar = 0; bar < BARS; bar++) {
  const ch = chordForBar(bar);
  const start = bar * BAR;
  const dur = bar === BARS - 1 ? BAR + 0.25 : BAR + 0.55;
  const level = bar === BARS - 1 ? 0.072 : 0.05;
  const notes = bar >= 18 && bar < BARS - 1 ? [...ch.notes, ch.notes[0] + 12] : ch.notes;
  for (const m of notes) {
    const f = midi(m);
    const i0 = Math.floor(start * SR);
    const len = Math.floor(dur * SR);
    const att = 0.55, rel = 0.7;
    for (let k = 0; k < len; k++) {
      const t = k / SR;
      let env = 1;
      if (t < att) env = t / att;
      if (t > dur - rel) env = Math.min(env, Math.max(0, (dur - t) / rel));
      env = env * env * (3 - 2 * env);
      const wl = TAU * f * 0.9985 * t;
      const wr = TAU * f * 1.0015 * t;
      const sl = Math.sin(wl) + 0.28 * Math.sin(2 * wl + 0.4) + 0.12 * Math.sin(3 * wl + 1.1);
      const sr = Math.sin(wr) + 0.28 * Math.sin(2 * wr + 0.9) + 0.12 * Math.sin(3 * wr + 1.6);
      const a = level * env * 0.5;
      addSample(L, R, i0 + k, sl * a, sr * a);
    }
  }
}

// Pluck arpeggio (8th notes), with light stereo pan + single ping-pong echo
const pluck = (m, start, amp, pan, bright = 1) => {
  const f = midi(m);
  const i0 = Math.floor(start * SR);
  const len = Math.floor(1.1 * SR);
  const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
  const echoStart = i0 + Math.floor(BEAT * 0.75 * SR);
  for (let k = 0; k < len; k++) {
    const t = k / SR;
    const env = Math.min(1, t / 0.004) * Math.exp(-t / (0.16 + 0.02 * bright));
    const w = TAU * f * t;
    const s = Math.sin(w) + 0.42 * bright * Math.sin(2 * w + 0.2) + 0.16 * bright * Math.sin(3 * w + 0.7);
    const v = s * env * amp;
    addSample(L, R, i0 + k, v * gl, v * gr);
    if (k < Math.floor(0.9 * SR)) {
      const e = env * 0.24;
      addSample(L, R, echoStart + k, -s * e * amp * gr, s * e * amp * gl);
    }
  }
};
const ARP = [0, 2, 1, 3, 2, 1, 3, 2];
for (let bar = 0; bar < BARS; bar++) {
  const ch = chordForBar(bar);
  const full = bar >= 6 && bar < BARS - 1;
  for (let s = 0; s < 8; s++) {
    const start = bar * BAR + s * (BEAT / 2);
    if (bar === BARS - 1 && s > 3) continue;
    const note = ch.notes[ARP[s]] + (s === 3 || s === 7 ? 12 : 0) + (full && s % 2 === 1 ? 0 : 0);
    const amp = (bar < 2 ? 0.075 : full ? 0.092 : 0.08) * (s % 2 === 0 ? 1 : 0.82);
    pluck(note, start, amp, s % 2 === 0 ? -0.28 : 0.28, full ? 1.15 : 0.9);
    if (bar >= 14 && bar < BARS - 1 && (s === 2 || s === 6)) {
      pluck(note + 12, start + BEAT / 4, amp * 0.42, s === 2 ? 0.5 : -0.5, 1.3);
    }
  }
}

// Bass: warm sub on beats 1 & 3 (and light pickup), enters bar 2
for (let bar = 2; bar < BARS; bar++) {
  if (bar === BARS - 1) {
    const i0 = Math.floor(bar * BAR * SR);
    const len = Math.floor((DUR - bar * BAR - 0.05) * SR);
    const f = midi(45 - 12);
    for (let k = 0; k < len; k++) {
      const t = k / SR;
      const env = Math.min(1, t / 0.02) * Math.exp(-t / 1.5) * Math.max(0, 1 - t / (DUR - bar * BAR));
      const w = TAU * f * t;
      const v = (Math.sin(w) + 0.18 * Math.sin(2 * w)) * env * 0.18;
      addSample(L, R, i0 + k, v, v);
    }
    continue;
  }
  const ch = chordForBar(bar);
  const f = midi(ch.root - 12);
  for (const [beatOff, amp, len] of [[0, 0.17, 0.95], [2, 0.14, 0.85], [3.5, 0.075, 0.42]]) {
    const start = bar * BAR + beatOff * BEAT;
    if (start >= DUR - 0.4) continue;
    const i0 = Math.floor(start * SR);
    const n = Math.floor(len * SR);
    for (let k = 0; k < n; k++) {
      const t = k / SR;
      const env = Math.min(1, t / 0.012) * Math.exp(-t / (len * 0.48)) * Math.max(0, 1 - t / len);
      const w = TAU * f * t;
      const v = (Math.sin(w) + 0.22 * Math.sin(2 * w + 0.1)) * env * amp;
      addSample(L, R, i0 + k, v, v);
    }
  }
}

// Kick: soft four-on-floor pulse, enters bar 4
const addKick = (start, amp = 0.26) => {
  const i0 = Math.floor(start * SR);
  const n = Math.floor(0.32 * SR);
  let phase = 0;
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const f = 44 + 78 * Math.exp(-t / 0.035);
    phase += TAU * f / SR;
    const env = Math.exp(-t / 0.11) * Math.min(1, t / 0.002);
    const click = k < 220 ? (1 - k / 220) * 0.12 : 0;
    const v = (Math.sin(phase) * env + click * noise()) * amp;
    addSample(L, R, i0 + k, v, v);
  }
};
for (let bar = 4; bar < BARS - 1; bar++) {
  for (let b = 0; b < 4; b++) {
    const start = bar * BAR + b * BEAT;
    const amp = (bar >= 10 ? 0.27 : 0.22) * (b === 0 || b === 2 ? 1 : 0.86);
    addKick(start, amp);
  }
}

// Clap/snap on 2 & 4 + closed hats on 8ths, from bar 6
const addNoiseHit = (start, amp, decay, highpass = true, pan = 0) => {
  const i0 = Math.floor(start * SR);
  const n = Math.floor(Math.min(0.5, decay * 6) * SR);
  let prev = 0;
  const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const x = noise();
    let s = x;
    if (highpass) { s = x - prev; prev = x; }
    const env = Math.exp(-t / decay) * Math.min(1, t / 0.002);
    const v = s * env * amp;
    addSample(L, R, i0 + k, v * gl, v * gr);
  }
};
for (let bar = 6; bar < BARS - 1; bar++) {
  for (let b = 0; b < 4; b++) {
    const t = bar * BAR + b * BEAT;
    if (b === 1 || b === 3) {
      addNoiseHit(t, 0.045, 0.07, true, 0.08);
      addNoiseHit(t + 0.012, 0.03, 0.06, true, -0.08);
    }
  }
  for (let s = 0; s < 8; s++) {
    const t = bar * BAR + s * (BEAT / 2);
    const amp = (s % 2 === 1 ? 0.036 : 0.022) * (bar >= 10 ? 1.15 : 0.9);
    addNoiseHit(t, amp, 0.022, true, s % 2 ? 0.32 : -0.32);
  }
}

// Sparkle bells: high chord tones on off-beats from bar 8
const addBell = (m, start, amp, pan) => {
  const f = midi(m);
  const i0 = Math.floor(start * SR);
  const n = Math.floor(1.8 * SR);
  const gl = Math.cos((pan + 1) * Math.PI / 4), gr = Math.sin((pan + 1) * Math.PI / 4);
  for (let k = 0; k < n; k++) {
    const t = k / SR;
    const env = Math.min(1, t / 0.006) * Math.exp(-t / 0.55);
    const w = TAU * f * t;
    const s = Math.sin(w) + 0.35 * Math.sin(2.76 * w) * Math.exp(-t / 0.18) + 0.16 * Math.sin(5.4 * w) * Math.exp(-t / 0.09);
    const v = s * env * amp;
    addSample(L, R, i0 + k, v * gl, v * gr);
  }
};
for (let bar = 8; bar < BARS - 1; bar++) {
  const ch = chordForBar(bar);
  const positions = bar >= 14 ? [1.5, 2.5, 3.5, 5.5, 6.75] : [2.75, 5.5, 6.75];
  positions.forEach((pos, idx) => {
    const note = ch.notes[(idx + bar) % ch.notes.length] + 24;
    addBell(note, bar * BAR + pos * BEAT, bar >= 14 ? 0.042 : 0.034, idx % 2 ? 0.45 : -0.45);
  });
}

// Gentle riser noise into bar 14 and final resolution
const addRiser = (start, dur, amp) => {
  const i0 = Math.floor(start * SR);
  const n = Math.floor(dur * SR);
  let lp = 0;
  for (let k = 0; k < n; k++) {
    const p = k / n;
    const x = noise();
    lp += (x - lp) * (0.02 + 0.25 * p);
    const env = p * p * (1 - p) * 4;
    const v = lp * env * amp;
    addSample(L, R, i0 + k, v, v);
  }
};
addRiser(14 * BAR - 1.6, 1.6, 0.14);
addRiser(18 * BAR - 1.4, 1.4, 0.1);

// Final bar: soft bell arpeggio resolving Am7
for (const [pos, m] of [[0, 69], [0.5, 72], [1, 76], [1.5, 79], [2, 76], [2.5, 72], [3, 69]]) {
  addBell(m, (BARS - 1) * BAR + pos * BEAT, 0.04, pos % 2 ? 0.35 : -0.35);
}

// Master: fade in/out, gentle highpass? no; normalize to peak 0.88 with soft knee
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  let g = 1;
  if (t < 0.25) g *= t / 0.25;
  const fo = 1.6;
  if (t > DUR - fo) { const p = (DUR - t) / fo; g *= p * p * (3 - 2 * p); }
  L[i] *= g; R[i] *= g;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const gain = 0.88 / peak;
let sumSq = 0;
for (let i = 0; i < N; i++) {
  L[i] = Math.tanh(L[i] * gain * 1.08) / 1.08;
  R[i] = Math.tanh(R[i] * gain * 1.08) / 1.08;
  sumSq += L[i] * L[i] + R[i] * R[i];
}
const rms = Math.sqrt(sumSq / (2 * N));
console.log('peak', (peak * gain).toFixed(3), 'rms', rms.toFixed(3), 'approx dBFS', (20 * Math.log10(rms)).toFixed(1));

// Write 16-bit stereo WAV
const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8);
buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34);
buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const l = Math.max(-1, Math.min(1, L[i]));
  const r = Math.max(-1, Math.min(1, R[i]));
  buf.writeInt16LE(Math.round(l * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(r * 32767), 44 + i * 4 + 2);
}
fs.writeFileSync('/Users/may215/agent-deck/demo-video/assets/music.wav', buf);
console.log('wrote music.wav', (buf.length / 1024 / 1024).toFixed(1) + 'MB');
