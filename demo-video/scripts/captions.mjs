// Writes out/agent-deck-demo-45s-vertical.srt and assets/captions.ass (burned-in English captions).
import fs from 'node:fs';
const ROOT = '/Users/may215/agent-deck/demo-video';
// [start, end, SRT text, ASS text (2 lines, \N)]
const captions = [
  [0.0, 3.2, "Your AI agents are working.\nSee exactly what they're doing.", "Your AI agents are working.\\NSee exactly what they're doing."],
  [3.2, 7.6, "Watch work flow live — from collector\nto queue to every subagent.", "Watch work flow live — from collector\\Nto queue to every subagent."],
  [7.6, 10.6, "Stuck cards, mismatches and permissions\nland in one Needs-Me inbox.", "Stuck cards, mismatches and permissions\\Nland in one Needs-Me inbox."],
  [10.6, 13.5, "Quota warnings show burn rate\nbefore you hit the limit.", "Quota warnings show burn rate\\Nbefore you hit the limit."],
  [13.5, 17.1, "Cards move live: waiting, running,\nparked and verified done.", "Cards move live: waiting, running,\\Nparked and verified done."],
  [17.1, 20.9, "Inspect read-only diffs, commits, CI checks\nand the PR before you trust \"done\".", "Inspect read-only diffs, commits, CI checks\\Nand the PR before you trust \"done\"."],
  [20.9, 24.3, "Every session shows where context is going.", "Every session shows where\\Ncontext is going."],
  [24.3, 26.8, "Context over 80%? Get a warning\nand a compaction forecast.", "Context over 80%? Get a warning\\Nand a compaction forecast."],
  [26.8, 31.0, "Replay overnight work with stored snapshots\nand side-by-side reports.", "Replay overnight work with stored snapshots\\Nand side-by-side reports."],
  [31.0, 34.15, "Jump anywhere with ⌘K — straight to\nthe guarded v2 control plane.", "Jump anywhere with ⌘K — straight to\\Nthe guarded v2 control plane."],
  [34.15, 37.0, "Arming v2 is explicit. Every action\nneeds a recorded reason.", "Arming v2 is explicit. Every action\\Nneeds a recorded reason."],
  [37.0, 41.0, "Audited, reversible for 15 seconds,\nand read-only by default.", "Audited, reversible for 15 seconds,\\Nand read-only by default."],
  [41.0, 45.0, "Open source · Read-only by default\nDemo — simulated data only.", "Open source · Read-only by default\\NDemo — simulated data only."],
];
const tsSrt = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const ss = Math.floor(s), ms = Math.round((s - ss) * 1000);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(ss).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
};
let srt = '';
captions.forEach(([a, b, plain], i) => { srt += `${i + 1}\n${tsSrt(a)} --> ${tsSrt(b)}\n${plain}\n\n`; });
fs.mkdirSync(`${ROOT}/out`, {recursive: true});
fs.writeFileSync(`${ROOT}/out/agent-deck-demo-45s-vertical.srt`, srt);
const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1080
PlayResY: 1920
WrapStyle: 2
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.601

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Caption,Helvetica Neue,54,&H00FFFFFF,&H00FFFFFF,&H001E140B,&H001E140B,-1,0,0,0,100,100,0.2,0,3,14,0,2,70,70,132,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
const tsAss = (sec) => {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return `${h}:${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`;
};
let ass = header;
captions.forEach(([a, b, , rich]) => { ass += `Dialogue: 0,${tsAss(a)},${tsAss(b)},Caption,,0,0,0,,{\\fad(220,220)}\\h${rich}\\h\n`; });
fs.writeFileSync(`${ROOT}/assets/captions.ass`, ass);
console.log('captions:', captions.length, 'SRT bytes', srt.length);
