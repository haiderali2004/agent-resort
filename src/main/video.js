'use strict';
// Video work with FFmpeg on this computer. Arguments go straight to the program, never through a command line,
// and results are always new files: the original video is only read.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const VIDEO = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.wmv', '.flv', '.ts', '.mpg', '.mpeg', '.3gp']);
const AUDIO = new Set(['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.wma']);

/** Find FFmpeg, also when it was installed after the app started and PATH is still old. */
function findFfmpeg({ env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const win = platform === 'win32', ext = win ? '.exe' : '', p = win ? path.win32 : path;
  const pathVar = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const choco = env.ChocolateyInstall || p.join(env.ProgramData || 'C:\\ProgramData', 'chocolatey');
  const dirs = [
    ...(win ? [p.join(choco, 'lib', 'ffmpeg', 'tools', 'ffmpeg', 'bin')] : []), // the program itself, not the shortcut
    ...String(env[pathVar] || '').split(win ? ';' : ':').map((d) => d.replace(/^"|"$/g, '')).filter((d) => p.isAbsolute(d)),
    ...(win ? [p.join(choco, 'bin'), 'C:\\ffmpeg\\bin'] : []),
  ];
  const dir = dirs.find((d) => exists(p.join(d, `ffmpeg${ext}`)) && exists(p.join(d, `ffprobe${ext}`)));
  return dir ? { ffmpeg: p.join(dir, `ffmpeg${ext}`), ffprobe: p.join(dir, `ffprobe${ext}`) } : null;
}

function run(bin, args, { cwd, signal, onTime } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'));
    const c = spawn(bin, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    const kill = () => { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true }).on('error', () => c.kill()); else c.kill('SIGKILL'); };
    signal?.addEventListener('abort', kill, { once: true });
    c.stdout.on('data', (d) => { out += d; if (onTime) { const m = [...String(d).matchAll(/out_time_us=(\d+)/g)].at(-1); if (m) onTime(Number(m[1]) / 1e6); out = out.slice(-200000); } });
    c.stderr.on('data', (d) => { err = (err + d).slice(-60000); });
    c.on('error', (e) => reject(new Error(`Could not start ${path.basename(bin)}: ${e.message}`)));
    c.on('close', (code) => {
      signal?.removeEventListener('abort', kill);
      if (signal?.aborted) return reject(new Error('stopped'));
      if (code) return reject(new Error(`FFmpeg could not do this: ${err.trim().split('\n').slice(-3).join(' ').slice(0, 400)}`));
      resolve({ out, err });
    });
  });
}

/** "83.5", "1:23.5" or "1:02:03" to seconds. */
function seconds(t) {
  if (typeof t === 'number') { if (Number.isFinite(t) && t >= 0) return t; }
  else if (/^\d+(\.\d+)?$|^(\d+:)?\d{1,2}:\d{1,2}(\.\d+)?$/.test(String(t).trim())) return String(t).trim().split(':').reduce((s, x) => s * 60 + Number(x), 0);
  throw new Error(`"${t}" is not a time. Use 1:23 or 0:01:23.5.`);
}
const clock = (s) => { s = Math.max(0, s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = (s % 60).toFixed(1).padStart(4, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };

async function probe(bins, file, signal) {
  const { out } = await run(bins.ffprobe, ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', file], { signal });
  const j = JSON.parse(out), v = j.streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic), a = j.streams.find((s) => s.codec_type === 'audio');
  const turned = Math.abs(Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation || v?.tags?.rotate || 0)) % 180 === 90;
  const [n, d] = String(v?.avg_frame_rate || '0/1').split('/').map(Number);
  return { duration: Number(j.format.duration || v?.duration || a?.duration || 0), width: v ? (turned ? v.height : v.width) : 0, height: v ? (turned ? v.width : v.height) : 0, fps: d ? n / d : 0, video: v?.codec_name || null, audio: a?.codec_name || null, bytes: Number(j.format.size || 0) };
}

const SHAPES = { original: null, vertical: [1080, 1920], square: [1080, 1080], portrait: [1080, 1350], wide: [1920, 1080] };

/** Caption lines: short groups that break at pauses and sentence ends. Times are relative to the clip. */
function cues(words, start, end, maxWords) {
  const list = [];
  for (const w of words) {
    if (w.end <= start || w.start >= end) continue;
    const word = { text: w.text, start: Math.max(0, w.start - start), end: Math.min(end - start, w.end - start) }, cur = list.at(-1), last = cur?.at(-1);
    const fresh = !cur || cur.length >= maxWords || word.start - last.end > 0.6 || /[.!?۔؟।]$/.test(last.text) || cur.reduce((n, x) => n + x.text.length + 1, 0) + word.text.length > maxWords * 7;
    if (fresh) list.push([word]); else cur.push(word);
  }
  return list;
}

const assTime = (s) => { const c = Math.round(Math.max(0, s) * 100); return `${Math.floor(c / 360000)}:${String(Math.floor(c / 6000) % 60).padStart(2, '0')}:${String(Math.floor(c / 100) % 60).padStart(2, '0')}.${String(c % 100).padStart(2, '0')}`; };
const assText = (s) => String(s).replace(/\\/g, '/').replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
const RTL = /[\u0590-\u08FF\uFB1D-\uFEFC]/;

function subtitles({ width, height, groups = [], hook, hookSeconds = 3, length }) {
  const size = Math.round(Math.min(width, height) * 0.078), tall = height > width, side = Math.round(width * 0.08);
  const head = `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n`
    + `Style: Cap,Arial,${size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(size * 0.09))},${Math.round(size * 0.03)},2,${side},${side},${Math.round(height * (tall ? 0.24 : 0.07))},1\n`
    + `Style: Hook,Arial,${Math.round(size * 0.82)},&H00101010,&H00101010,&H00FFFFFF,&H00FFFFFF,-1,0,0,0,100,100,0,0,3,${Math.round(size * 0.22)},0,8,${side},${side},${Math.round(height * (tall ? 0.14 : 0.06))},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n`;
  const lines = [];
  if (hook) lines.push(`Dialogue: 1,${assTime(0)},${assTime(Math.min(hookSeconds, length))},Hook,,0,0,0,,${assText(hook)}`);
  groups.forEach((g, gi) => {
    const next = groups[gi + 1]?.[0].start ?? length, stop = Math.min(next, g.at(-1).end + 0.35), plain = g.map((w) => assText(w.text));
    // The word being spoken lights up. Right-to-left scripts keep one colour, so their letters stay joined.
    if (RTL.test(plain.join(''))) { lines.push(`Dialogue: 0,${assTime(g[0].start)},${assTime(stop)},Cap,,0,0,0,,${plain.join(' ')}`); return; }
    g.forEach((w, i) => { const to = i + 1 < g.length ? g[i + 1].start : stop; if (to > w.start) lines.push(`Dialogue: 0,${assTime(w.start)},${assTime(to)},Cap,,0,0,0,,${plain.map((x, k) => (k === i ? `{\\c&H3DD3FF&}${x}{\\c&HFFFFFF&}` : x)).join(' ')}`); });
  });
  return `${head}${lines.join('\n')}\n`;
}

/** Cut one clip into `out`. `words` are absolute times in the source video. */
async function makeClip({ bins, file, info, start, end, shape = 'original', fit = 'crop', focus = 'center', words, hook, out, signal, onProgress }) {
  const length = end - start, size = SHAPES[shape] || [Math.floor(info.width / 2) * 2, Math.floor(info.height / 2) * 2], [w, h] = size;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-clip-'));
  try {
    const groups = words ? cues(words, start, end, h > w ? 4 : 7) : [], sub = groups.length || hook;
    if (sub) fs.writeFileSync(path.join(work, 'text.ass'), subtitles({ width: w, height: h, groups, hook, length }), 'utf8');
    const at = { left: '0', center: '(iw-ow)/2', right: 'iw-ow' }[focus] || '(iw-ow)/2', end2 = `setsar=1${sub ? ',ass=text.ass' : ''},format=yuv420p[v]`;
    const graph = !SHAPES[shape] ? `[0:v]scale=${w}:${h},${end2}`
      : fit === 'blur' ? `[0:v]split[a][b];[a]scale=${w / 4}:${h / 4}:force_original_aspect_ratio=increase,crop=${Math.floor(w / 8) * 2}:${Math.floor(h / 8) * 2},boxblur=10:2,scale=${w}:${h},eq=brightness=-0.08[bg];[b]scale=${w}:${h}:force_original_aspect_ratio=decrease[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2,${end2}`
        : `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:${at}:(ih-oh)/2,${end2}`;
    const tmp = path.join(work, 'clip.mp4');
    await run(bins.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-progress', 'pipe:1', '-ss', String(start), '-t', String(length), '-i', file, '-filter_complex', graph, '-map', '[v]',
      ...(info.audio ? ['-map', '0:a:0', '-af', 'loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000', '-c:a', 'aac', '-b:a', '160k'] : []),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-movflags', '+faststart', '-map_metadata', '-1', 'clip.mp4'], { cwd: work, signal, onTime: (t) => onProgress?.(Math.min(99, Math.round((t / length) * 100))) });
    fs.copyFileSync(tmp, out);
    return { width: w, height: h, length, captions: groups.length };
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
}

async function frame({ bins, file, at, signal }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-frame-'));
  try { await run(bins.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', "scale='min(720,iw)':-2", '-q:v', '4', 'f.jpg'], { cwd: work, signal }); return fs.readFileSync(path.join(work, 'f.jpg')); }
  finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
}

const PIECE = 300;
/** Words spoken between start and end, sent to `hear` in five-minute pieces. */
async function wordsIn({ bins, file, start, end, hear, language, signal, onProgress }) {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-audio-')), words = [];
  try {
    for (let t = start; t < end; t += PIECE) {
      onProgress?.(Math.round(((t - start) / (end - start)) * 100));
      await run(bins.ffmpeg, ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-ss', String(t), '-t', String(Math.min(PIECE, end - t)), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', 'a.mp3'], { cwd: work, signal });
      for (const w of await hear({ audio: fs.readFileSync(path.join(work, 'a.mp3')), language, signal })) words.push({ text: w.text, start: w.start + t, end: w.end + t });
    }
    return words;
  } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
}

/** Loudness and silent gaps, for the audio check. */
async function audioReport({ bins, file, signal }) {
  const { err } = await run(bins.ffmpeg, ['-hide_banner', '-nostdin', '-i', file, '-vn', '-af', 'silencedetect=noise=-35dB:d=1.5,loudnorm=print_format=json', '-f', 'null', '-'], { signal });
  const j = JSON.parse(/\{[^{}]*"input_i"[^{}]*\}/.exec(err)[0]);
  const gaps = [...err.matchAll(/silence_start: (-?[\d.]+)[\s\S]*?silence_end: ([\d.]+)/g)].map((m) => [Math.max(0, Number(m[1])), Number(m[2])]);
  return { loudness: Number(j.input_i), peak: Number(j.input_tp), range: Number(j.input_lra), gaps };
}

const srtTime = (s) => { const ms = Math.round(s * 1000); return `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${String(Math.floor(ms / 60000) % 60).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`; };
const toSrt = (words, start, end) => cues(words, start, end, 8).map((g, i) => `${i + 1}\n${srtTime(start + g[0].start)} --> ${srtTime(start + g.at(-1).end)}\n${g.map((w) => w.text).join(' ')}\n`).join('\n');
const toLines = (words, start, end) => cues(words, start, end, 14).map((g) => `[${clock(start + g[0].start)} - ${clock(start + g.at(-1).end)}] ${g.map((w) => w.text).join(' ')}`).join('\n');

module.exports = { VIDEO, AUDIO, SHAPES, findFfmpeg, probe, seconds, clock, cues, subtitles, makeClip, frame, wordsIn, audioReport, toSrt, toLines };
