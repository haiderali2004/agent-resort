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
const { BINS } = require('./file-kinds');
const { useText } = require('./site-files');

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

  if (agent.sites) {
    add('find_files', 'Search the file bins: files the agents made earlier. Gives the code, name, type, size, date, agent and task of each file, not what is in it.',
      { text: z.string().max(200).default('').describe('Words from the file name, the task or the agent. Leave empty for the newest'), type: z.enum(BINS.map((b) => b.id)).optional() },
      async (q) => {
        const { files, more } = on.findFiles(q); if (!files.length) return say('No file in the bins matches that.');
        return say(`${files.map((f) => `[${f.code}] ${f.name} | ${f.type} | ${f.size} | ${f.date} | made by ${f.agent}${f.title ? ` | task: ${f.title}` : ''}`).join('\n')}${more ? '\nThere are more. Use other words or a type to narrow it down.' : ''}`);
      });
    add('use_files', 'Ask the user for files from the bins. They see one list and tick what you may use. Those are copied into the "assets" folder of the website, and you get the links. Put all files you need in one request.',
      { folder: z.string().max(300).describe('The website\'s folder inside yours, such as salon-site'), files: z.array(z.object({ code: z.string().describe('The code from find_files'), why: z.string().min(3).max(200).describe('Why this file is wanted, in plain words for the user') })).min(1).max(20) },
      async (a) => say(useText(await on.useFiles(a))));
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
  if (agent.builder) {
    const b = c.builder, go = { signal, progress: (l) => on.progress('engine', l) };
    const clicks = z.array(z.string().max(200)).max(8).optional().describe('CSS selectors to click, in order, before the picture is taken, such as #open-settings');
    const files = async () => (await b.changes()).map((f) => `${f.file}  +${f.plus} -${f.minus}`).join('\n') || 'No changes';
    // Running changed code is running a command, so it is asked like one.
    const mayRun = async () => { if (!(await on.approve('test-app', {}, await files(), { title: `${agent.name} wants to test the changed app`, why: 'This runs the changed code on your computer, in a test copy with its own data. Your island is not touched.', more: 'Allow all tests for this task' }))) { on.step('test-refused'); throw new Error('The user said no to running the changed app. Do not try another way.'); } };
    /** Put on record how a step really went, for the App changes panel. */
    const orNote = async (kind, work) => { try { return await work; } catch (e) { on.step(kind, { text: e.message }); throw e; } };
    add('check_app', 'Build the changed app, run its tests, start a test copy and get its picture. Needed before publishing. The first time takes several minutes.', { clicks }, async ({ clicks: k }) => { await mayRun(); const png = await orNote('check-failed', b.check({ clicks: k, ...go })); on.step('check-passed'); return say('Everything passed: it builds, the tests pass and it starts without errors. This is the test copy:', pic(png, 'png')); });
    add('see_app', 'Get another picture of the test copy after clicking somewhere. Use it after check_app.', { clicks }, async ({ clicks: k }) => { await mayRun(); await b._build(go); return say('The test copy:', pic(await b.picture({ clicks: k, ...go }), 'png')); });
    add('open_test_copy', 'Open the test copy on the user\'s screen so they can try it. Only after check_app passed.', {}, async () => { await b.tryIt(); return say('It is open on the user\'s screen. It has its own empty data, so their agents and files are not in it.'); });
    add('get_latest', 'Get the newest published source again and keep the unpublished changes.', {}, async () => say(await b.prepare({ cwd, signal })));
    add('go_back', 'Put the source back. Leave version out to drop all unpublished changes, or give an earlier version to bring that one back. It still has to be checked and published.', { version: z.string().max(20).optional() }, async ({ version }) => say(`${await b.goBack(version)} Versions: ${(await b.versions()).join(', ')}.`));
    add('publish_app', 'Ask the user to publish the checked changes as a new version. They see the summary and the list of files.', { summary: z.string().min(5).max(800).describe('What is new, in plain words for someone who does not read code'), big: z.boolean().default(false).describe('true for a new feature, false for a fix or small change') }, async ({ summary, big }) => {
      const p = await orNote('publish-failed', b.plan({ big }));
      const ok = await on.approve('publish-app', {}, `${summary}\n\n${p.files.map((f) => `${f.file}  +${f.plus} -${f.minus}`).join('\n')}`, { once: true, title: `Publish version ${p.version} of this app?`, why: `The code goes to your public GitHub page and becomes the next update.${p.safety.length ? ` Careful: this also changes parts that keep you safe or start the app (${p.safety.join(', ')}). Ask what changed there if you are not sure.` : ''}`, yes: 'Publish' });
      if (!ok) { on.step('publish-refused'); throw new Error('The user said no. Nothing was published and the changes are kept. Ask what they want different.'); }
      on.progress('desk', `Sending version ${p.version}`); on.step('sending', { version: p.version });
      await orNote('publish-failed', b.publish(p, summary)); on.step('published', { version: p.version });
      return say(`Version ${p.version} is on GitHub, which now builds the installer. That takes about 5 to 10 minutes. The app then shows "Update available" by itself.`);
    });
  }
  return list;
}

module.exports = { agentTools };
