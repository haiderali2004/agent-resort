'use strict';
// The app's own tools, offered to agents beside Claude Code's file tools.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { z } = require('zod');
const { isInside } = require('./inside');
const { SHAPES } = require('./images');
const V = require('./video');
const docs = require('./documents');

const say = (text, ...more) => ({ content: [{ type: 'text', text }, ...more] });
const pic = (data, ext = 'jpg') => ({ type: 'image', data: data.toString('base64'), mimeType: { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[ext] });

/**
 * @param {object} c  { tool, agent, cwd, task, on, signal, free, paint, hear, pdf, ffmpeg }
 * @returns the tools this agent may use, ready for createSdkMcpServer
 */
function agentTools(c) {
  const { agent, on, signal, free, cwd } = c, list = [];
  const add = (name, about, shape, fn) => list.push(c.tool(name, about, shape, async (a) => { try { return await fn(a); } catch (e) { return { isError: true, ...say(e.message) }; } }));

  add('save_document', 'Save text as a real Word or PDF file. Use it for anything the user will read, print, send or hand in. Write the content in markdown: headings, lists, tables, bold, links and code all work. Pictures are not placed in the file.',
    { content: z.string().min(1).max(400000).describe('The whole document in markdown'), title: z.string().max(200), format: z.enum(['word', 'pdf', 'both']), file_name: z.string().describe('A short name without an ending') },
    async ({ content, title, format, file_name: name }) => {
      const made = [];
      if (format !== 'pdf') made.push(on.saveFile(name, 'docx', await docs.toDocx(content, title)));
      if (format !== 'word') { if (!c.pdf) throw new Error('PDF files cannot be made here. Use word.'); made.push(on.saveFile(name, 'pdf', await c.pdf(await docs.toHtml(content, title)))); }
      return say(`Saved ${made.join(' and ')}.`);
    });

  if (agent.lead) {
    const job = z.object({
      agent: z.string().describe('The name from your team list'),
      task: z.string().min(1).describe('A complete instruction. The agent cannot see this conversation or the other agents\' answers, so include every detail it needs, word for word where it matters'),
      files: z.array(z.string()).optional().describe('Files to hand over: Name/file exactly as in earlier results, or the full path of a file the user attached'),
    });
    add('ask_agents', 'Give one or more agents a job and wait until all of them finish. Jobs in one call run side by side, so use separate calls when one job needs the result of another. Returns each agent\'s answer and its files.',
      { jobs: z.array(job).min(1).max(6) }, async ({ jobs }) => say(await on.handOut(jobs)));
  }

  if (agent.images) {
    add('make_image', `Make one picture and save it in your folder. Shapes: ${Object.entries(SHAPES).map(([k, s]) => `${k} (${s.use})`).join('; ')}.`,
      { prompt: z.string().min(3).max(2048).describe('The full description, in English'), shape: z.enum(Object.keys(SHAPES)), file_name: z.string().describe('A short name for the file, without an ending') },
      async ({ prompt, shape, file_name: name }) => {
        const full = on.canPaint(); if (full) throw new Error(full);
        const p = await c.paint({ prompt, shape, signal }), file = on.saveFile(name, p.ext, p.data);
        return say(`Saved ${file}, ${p.width}x${p.height}.${free ? ' You cannot see it, so say it is unchecked.' : ' Look at it before you answer.'}`, ...(free ? [] : [pic(p.data, p.ext)]));
      });
  }

  if (agent.video) {
    const bins = () => { const b = c.ffmpeg(); if (!b) throw new Error('FFmpeg is not installed on this computer. The user can install it with "choco install ffmpeg -y" in an administrator Command Prompt.'); return b; };
    /** Turn what the agent wrote into a real media file the user allows it to read. */
    const media = async (p) => {
      const full = path.resolve(cwd, String(p)), ext = path.extname(full).toLowerCase();
      if (!V.VIDEO.has(ext) && !V.AUDIO.has(ext)) throw new Error(`${path.basename(full)} is not a video or sound file.`);
      if (/^\\\\/.test(full) && !isInside(cwd, full)) throw new Error('Files on a network address are not supported. Copy it to this computer first.');
      if (!isInside(cwd, full) && !on.attached(full) && !(await on.approve('Read', { file_path: full }, full))) throw new Error('The user said no to opening this file.');
      if (!fs.existsSync(full)) throw new Error(`There is no file at ${full}.`);
      return full;
    };
    const range = (info, from, to) => {
      const start = from === undefined ? 0 : V.seconds(from), end = Math.min(info.duration, to === undefined ? info.duration : V.seconds(to));
      if (start >= info.duration) throw new Error(`That starts after the end. The video is ${V.clock(info.duration)} long.`);
      if (end - start < 0.3) throw new Error('The end must come after the start.');
      return [start, end];
    };
    /** Spoken words, remembered on disk so the same minute is never paid for twice. */
    const words = async (file, info, start, end, language) => {
      if (!info.audio) return [];
      const st = fs.statSync(file), dir = path.join(cwd, '.transcripts'), id = createHash('sha256').update(`${file}|${st.size}|${st.mtimeMs}|${language || ''}`).digest('hex').slice(0, 20), at = path.join(dir, `${id}.json`);
      let saved = []; try { saved = JSON.parse(fs.readFileSync(at, 'utf8')); } catch { /* first time */ }
      const hit = saved.find((s) => s.start <= start + 0.05 && s.end >= end - 0.05); if (hit) return hit.words;
      if (!c.hear) throw new Error('Captions and transcripts need the Cloudflare details in Settings.');
      const got = await V.wordsIn({ bins: bins(), file, start, end, hear: c.hear, language, signal, onProgress: (n) => on.progress('engine', `Listening, ${n}%`) });
      fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(at, JSON.stringify([...saved, { start, end, words: got }]));
      return got;
    };
    const time = z.union([z.string(), z.number()]), lang = z.string().regex(/^[a-z]{2}$/).optional().describe('Two-letter language code when you know it, such as en, ur or hi');

    add('video_info', 'Length, size and format of a video or sound file.', { file: z.string() }, async ({ file }) => {
      const full = await media(file), i = await V.probe(bins(), full, signal);
      return say(`${path.basename(full)}: ${V.clock(i.duration)} long, ${i.video ? `${i.width}x${i.height}, ${i.fps.toFixed(0)} frames a second` : 'no picture'}, ${i.audio ? 'has sound' : 'no sound'}, ${(i.bytes / 1e6).toFixed(1)} MB.`);
    });
    add('get_transcript', 'Write down what is said, with times. Also saves it as a subtitle file. Uses the user\'s free daily allowance, so ask only for the part you need when the video is long.', { file: z.string(), start: time.optional(), end: time.optional(), language: lang }, async ({ file, start: a, end: b, language }) => {
      const full = await media(file), i = await V.probe(bins(), full, signal), [start, end] = range(i, a, b), w = await words(full, i, start, end, language);
      const text = V.toLines(w, start, end); if (!text) return say('No speech was found in that part.');
      const saved = on.saveFile(`${path.parse(full).name}-transcript`, 'srt', V.toSrt(w, start, end));
      return say(`Saved ${saved}.\n\n${text.slice(0, 60000)}${text.length > 60000 ? '\n[cut here: ask for a later part]' : ''}`);
    });
    add('make_clip', 'Cut one part of a video into a new file. It can also change the shape, burn in captions that follow the voice, and show a short title at the start. The sound is evened out. The original is never changed.', {
      file: z.string(), start: time.describe('Such as 1:23.5'), end: time,
      shape: z.enum(Object.keys(V.SHAPES)).describe('vertical is 9:16 for Reels, TikTok and Shorts'), fit: z.enum(['crop', 'blur']).default('crop').describe('crop fills the frame and loses the sides; blur keeps the whole picture on a soft background'),
      focus: z.enum(['left', 'center', 'right']).default('center').describe('Which side to keep when cropping'), captions: z.boolean().default(false), language: lang,
      title: z.string().max(80).optional().describe('Text shown at the top for the first 3 seconds'), file_name: z.string(),
    }, async (a) => {
      const full = await media(a.file), b = bins(), i = await V.probe(b, full, signal);
      if (!i.video) throw new Error('This file has no picture, so it cannot be a clip.');
      const [start, end] = range(i, a.start, a.end); if (end - start > 3600) throw new Error('A clip can be one hour at most.');
      const w = a.captions ? await words(full, i, start, end, a.language) : null, place = on.reserve(a.file_name, 'mp4');
      try {
        const r = await V.makeClip({ bins: b, file: full, info: i, start, end, shape: a.shape, fit: a.fit, focus: a.focus, words: w, hook: a.title, out: place.full, signal, onProgress: (n) => on.progress('engine', `Cutting ${place.rel}, ${n}%`) });
        const text = `Saved ${place.rel}, ${V.clock(r.length)} long, ${r.width}x${r.height}.${a.captions ? (r.captions ? ' Captions added.' : ' No speech was found, so there are no captions.') : ''}`;
        if (free) return say(`${text} You cannot see it, so say it is unchecked.`);
        return say(`${text} This is a frame from the middle: check it.`, pic(await V.frame({ bins: b, file: place.full, at: r.length / 2, signal })));
      } catch (e) { fs.rmSync(place.full, { force: true }); throw e; }
    });
    add('look_at', 'See one frame of a video, to choose how to crop it.', { file: z.string(), time }, async ({ file, time: t }) => {
      if (free) throw new Error('You cannot see pictures on this model. Use fit blur when you are not sure what is at the sides.');
      const full = await media(file), i = await V.probe(bins(), full, signal), [at] = range(i, t); return say(`At ${V.clock(at)}:`, pic(await V.frame({ bins: bins(), file: full, at, signal })));
    });
    add('check_audio', 'Measure how loud a video or sound file is and list its silent gaps.', { file: z.string() }, async ({ file }) => {
      const full = await media(file), i = await V.probe(bins(), full, signal); if (!i.audio) return say('This file has no sound.');
      on.progress('engine', 'Checking the sound'); const r = await V.audioReport({ bins: bins(), file: full, signal });
      return say(`Average loudness ${r.loudness} LUFS (social media aims for about -14). Loudest peak ${r.peak} dB (above -1 can distort). Loudness range ${r.range} LU.\nSilent gaps over 1.5 seconds: ${r.gaps.slice(0, 60).map(([x, y]) => `${V.clock(x)} to ${V.clock(y)}`).join(', ') || 'none'}.`);
    });
  }
  return list;
}

module.exports = { agentTools };
