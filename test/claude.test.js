'use strict';
// Drives the real Claude Code program against a fake local API: no account, no usage.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { Engine } = require('../src/main/engine');
const { createClaudeRunner } = require('../src/main/claude-runner');
const agents = require('../src/main/agents');
const { findFfmpeg, probe } = require('../src/main/video');
const named = (e, preset, name) => { const id = e.addPreset(preset); e.rename(id, name); return id; };
const until = async (fn, ms = 60000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 20)); } };

function fakeApi(reply) {
  const seen = [], all = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', (d) => (body += d)).on('end', () => {
      if (!/\/v1\/messages(\?|$)/.test(req.url) || req.method !== 'POST') { res.writeHead(404, { 'content-type': 'application/json' }); return res.end('{}'); }
      const j = JSON.parse(body); 
      const main = (j.tools || []).some((t) => t.name === 'Write');
      all.push({ model: j.model, auth: req.headers.authorization, xkey: req.headers['x-api-key'] });
      if (main) seen.push(j);
      const block = main ? reply(j, seen.length) : { type: 'text', text: 'ok' };
      if (block.status) { res.writeHead(block.status, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ type: 'error', error: { type: block.kind, message: block.message } })); }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const ev = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
      const tool = block.type === 'tool_use';
      ev('message_start', { message: { id: 'msg_' + Math.random().toString(36).slice(2), type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, ...block.usage, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: tool ? { type: 'tool_use', id: 'toolu_' + Math.random().toString(36).slice(2), name: block.name, input: {} } : { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: block.usage?.output_tokens || 1 } });
      ev('message_stop', {}); res.end();
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, all, url: `http://127.0.0.1:${server.address().port}` })));
}

const heard = [], painted = [], PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function setup(reply) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resort-live-')));
  const api = await fakeApi((j, n) => reply(j, n, dir));
  const env = { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: 'fake', ANTHROPIC_AUTH_TOKEN: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined, CLAUDE_CONFIG_DIR: path.join(dir, 'cfg'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', CLAUDE_CODE_MAX_RETRIES: '0' };
  const extra = { hear: async (o) => { heard.push(o); return 'This is the best moment of the stream.'.split(' ').map((text, i) => ({ text, start: 0.2 + i * 0.3, end: 0.45 + i * 0.3 })); }, pdf: async (html) => Buffer.from(`%PDF ${html.length}`), ffmpeg: () => findFfmpeg() };
  const e = new Engine({ agents, dataFile: path.join(dir, 'd.json'), workspace: path.join(dir, 'w'), runners: { live: createClaudeRunner({ ...extra, env, paint: async (o) => { painted.push(o); if (/fail/.test(o.prompt)) throw new Error('Today is used up'); return { data: PNG, ext: 'png', width: 1024, height: 1024 }; }, getKey: (id) => `${id}-test-key-123456`, serviceBase: { openrouter: api.url, zai: api.url }, serviceDir: (id) => path.join(dir, id) }) } });
  e.setSettings({ mode: 'live' });
  return { dir, api, e };
}

test('live agent: writes in its folder freely, asks for commands, obeys no, keeps the conversation', { timeout: 120000 }, async () => {
  const { dir, api, e } = await setup((j, n, d) => ({
    1: { type: 'tool_use', name: 'Write', input: { file_path: path.join(d, 'w/web/site/index.html'), content: '<h1>Real file</h1>' } },
    2: { type: 'tool_use', name: 'Bash', input: { command: 'touch no.txt', description: 'x' } },
    3: { type: 'tool_use', name: 'Bash', input: { command: 'touch yes.txt', description: 'x' } },
    4: { type: 'tool_use', name: 'Write', input: { file_path: path.join(d, 'outside.txt'), content: 'x' } },
  })[n] || { type: 'text', text: 'All done. Open site/index.html.' });
  try {
    e.setNotes('web', 'Always use the brand Blue Comb.');
    const id = e.submit('web', 'make a page'); const t = e.tasks.find((x) => x.id === id);
    const ans = async (want, d) => { await until(() => e.approvals.size === 1 || t.status === 'failed'); assert.notEqual(t.status, 'failed', t.error); const a = [...e.approvals.values()][0]; assert.match(a.detail, want); e.answer(a.id, d); };
    await ans(/no\.txt/, 'deny'); await ans(/yes\.txt/, 'allow'); await ans(/outside\.txt/, 'deny');
    await until(() => !['running', 'waiting'].includes(t.status));
    assert.equal(t.status, 'done', t.error);
    const w = path.join(dir, 'w/web');
    assert.equal(fs.readFileSync(path.join(w, 'site/index.html'), 'utf8'), '<h1>Real file</h1>');
    assert.equal(fs.existsSync(path.join(w, 'no.txt')), false);
    assert.equal(fs.existsSync(path.join(w, 'yes.txt')), true);
    assert.equal(fs.existsSync(path.join(dir, 'outside.txt')), false);
    assert.match(t.result, /All done/);
    assert.match(JSON.stringify(api.seen[0].system), /Your name is Zara/); assert.match(JSON.stringify(api.seen[0].system), /Blue Comb/);
    const id2 = e.submit('web', 'and now blue'); const t2 = e.tasks.find((x) => x.id === id2);
    await until(() => !['running', 'waiting'].includes(t2.status));
    assert.equal(t2.status, 'done', t2.error);
    assert.match(JSON.stringify(api.seen.at(-1).messages), /make a page/);
    // A lost conversation starts fresh rather than failing.
    e.sessions.web = '00000000-0000-4000-8000-000000000000';
    const id3 = e.submit('web', 'third'); const t3 = e.tasks.find((x) => x.id === id3);
    await until(() => !['running', 'waiting'].includes(t3.status));
    assert.equal(t3.status, 'done', t3.error);
  } finally { e.close(); api.server.close(); }
});

test('live agent: a sign-in failure is explained, and stop kills a run', { timeout: 120000 }, async () => {
  let mode = 'auth';
  const { api, e } = await setup(() => mode === 'auth' ? { status: 401, kind: 'authentication_error', message: 'invalid x-api-key' } : { type: 'tool_use', name: 'Bash', input: { command: 'touch q', description: 'x' } });
  try {
    const a = e.submit('web', 'x'); const t = e.tasks.find((x) => x.id === a);
    await until(() => t.status === 'failed'); assert.match(t.error, /not signed in/);
    mode = 'wait';
    const b = e.submit('web', 'y'); const u = e.tasks.find((x) => x.id === b);
    await until(() => u.status === 'waiting' || u.status === 'failed'); assert.equal(u.status, 'waiting', u.error);
    e.stop(u.id); await until(() => u.status === 'stopped');
  } finally { e.close(); api.server.close(); }
});

test('free agent: every request uses the free model and the right key, no commands, clear limit message', { timeout: 120000 }, async () => {
  let limit = false;
  const { dir, api, e } = await setup((j, n, d) => limit ? { status: 429, kind: 'rate_limit_error', message: 'Rate limit exceeded: free-models-per-day' }
    : n === 1 ? { type: 'tool_use', name: 'Write', input: { file_path: path.join(d, 'w/helper/note.md'), content: 'hi' } } : { type: 'text', text: 'Saved note.md' });
  try {
    const a = e.submit('helper', 'write a note'); const t = e.tasks.find((x) => x.id === a);
    await until(() => !['running', 'waiting'].includes(t.status));
    assert.equal(t.status, 'done', t.error); assert.deepEqual(t.files, ['note.md']);
    // Zara on a free model loses her command tools.
    e.setBrain('web', { provider: 'openrouter', model: 'openrouter/free' });
    const b = e.submit('web', 'x'); const u = e.tasks.find((x) => x.id === b);
    await until(() => !['running', 'waiting'].includes(u.status)); assert.equal(u.status, 'done', u.error);
    assert.deepEqual(api.seen.at(-1).tools.map((x) => x.name).filter((x) => /Bash|PowerShell|Web/.test(x)), []);
    assert.ok(api.all.length >= 3);
    const pair = { 'glm-4.7-flash': 'Bearer zai-test-key-123456', 'openrouter/free': 'Bearer openrouter-test-key-123456' };
    for (const r of api.all) { assert.ok(pair[r.model], r.model); assert.equal(r.auth, pair[r.model]); assert.ok(!r.xkey); }
    assert.equal(new Set(api.all.map((r) => r.model)).size, 2);
    limit = true;
    const c = e.submit('helper', 'again'); const v = e.tasks.find((x) => x.id === c);
    await until(() => !['running', 'waiting'].includes(v.status), 90000);
    assert.equal(v.status, 'failed'); assert.match(v.error, /Z\.ai is busy/);
    assert.ok(!fs.readFileSync(path.join(dir, 'd.json'), 'utf8').includes('test-key'));
  } finally { e.close(); api.server.close(); }
});

test('live instructor: Claude Code really calls the other agents and gets their answers', { timeout: 400000 }, async () => {
  const wait = Number(process.env.SLOW_MS) || 1500; let answer = '';
  const { api, e } = await setup((j) => {
    const sys = JSON.stringify(j.system), msgs = JSON.stringify(j.messages);
    if (!/You are the instructor/.test(sys)) return { type: 'text', text: 'PROMPT: a red barber chair' };
    if (/tool_result/.test(msgs)) { answer = msgs; return { type: 'text', text: 'Iris wrote it.' }; }
    assert.match(sys, /Iris, Prompt engineer/);
    return { type: 'tool_use', name: 'mcp__resort__ask_agents', input: { jobs: [{ agent: 'Iris', task: 'Write an image prompt for a barbershop' }, { agent: 'Leo', task: 'hi' }] } };
  });
  const live = e.runners.live; e.runners.live = async (o) => { if (!o.agent.lead) await new Promise((r) => setTimeout(r, wait)); return live(o); };
  try {
    e.setSettings({ maxParallel: 1 }); const boss = named(e, 'boss', 'Adam'); named(e, 'prompts', 'Iris');
    const id = e.submit(boss, 'Ask Iris for a prompt'); const t = e.tasks.find((x) => x.id === id);
    await until(() => !['queued', 'running', 'waiting'].includes(t.status), 390000);
    assert.equal(t.status, 'done', t.error); assert.equal(t.result, 'Iris wrote it.');
    assert.match(answer, /Iris \(Prompt engineer\) finished/); assert.match(answer, /a red barber chair/); assert.match(answer, /Leo \(Free helper\) finished/);
    assert.equal(e.approvals.size, 0);
  } finally { e.close(); api.server.close(); }
});

test('usage: what the real program reports, for a continued conversation, a stop, a free model and the Instructor', { timeout: 240000 }, async () => {
  const usage = { input_tokens: 1000, cache_creation_input_tokens: 2000, cache_read_input_tokens: 30000, output_tokens: 400 }; let mode = 'text';
  const { api, e } = await setup((j) => {
    if (/You are the instructor/.test(JSON.stringify(j.system))) return /tool_result/.test(JSON.stringify(j.messages.at(-1))) ? { type: 'text', text: 'ok' } : { type: 'tool_use', name: 'mcp__resort__ask_agents', input: { jobs: [{ agent: 'Zara', task: 'job' }] } };
    return mode === 'wait' ? { type: 'tool_use', name: 'Bash', input: { command: 'touch q', description: 'x' }, usage } : { type: 'text', text: 'ok', usage };
  });
  try {
    const run = async (id, p) => { const i = e.submit(id, p), t = e.tasks.find((x) => x.id === i); if (mode === 'wait') { await until(() => t.status === 'waiting' || t.error); e.stop(i); } await until(() => t.endedAt); return e.usage.find((r) => r.id === i); };
    const near = (r, [i, write, read, out]) => assert.deepEqual(r.tokens, { in: i, write, read, out });
    const one = await run('web', 'one'); near(one, [1000, 2000, 30000, 400]); assert.ok(one.ms > 0); assert.ok(one.model); assert.equal(one.free, false);
    near(await run('web', 'two'), [1000, 2000, 30000, 400]); // the second report does not hold the first again
    const free = await run('helper', 'x'); near(free, [1000, 2000, 30000, 400]); assert.equal(free.free, true); assert.equal(free.model, 'glm-4.7-flash');
    const lead = await run(named(e, 'boss', 'Adam'), 'go'), kid = e.usage.find((r) => r.by === 'Adam'); near(lead, [2, 0, 0, 2]); near(kid, [1000, 2000, 30000, 400]); assert.equal(kid.agentId, 'web');
    mode = 'wait'; const cut = await run('web', 'stop me'); assert.equal(cut.ended, 'stopped'); 
    if (cut.tokens) { const n = cut.tokens.read / 30000; near(cut, [1000 * n, 2000 * n, 30000 * n, 400 * n]); } // the report may still come while the program shuts down, and then it counts
    mode = 'text'; near(await run('web', 'after the stop'), [1000, 2000, 30000, 400]); // nor does it hold what the stopped task used
    assert.doesNotMatch(JSON.stringify(e.usage), /cost|usd/i);
  } finally { e.close(); api.server.close(); }
});

test('live image maker: Claude Code makes a picture, sees it on Claude, and reports a failure', { timeout: 120000 }, async () => {
  const last = [];
  const { dir, api, e } = await setup((j) => {
    const msgs = JSON.stringify(j.messages); last.push(msgs);
    if (/tool_result/.test(JSON.stringify(j.messages.at(-1)))) return { type: 'text', text: 'Here is chair.png' };
    return { type: 'tool_use', name: 'mcp__resort__make_image', input: { prompt: /second/.test(msgs) ? 'fail' : 'a red barber chair', shape: 'square', file_name: 'chair' } };
  });
  try {
    const id = named(e, 'images', 'Layla'); e.setBrain(id, { provider: 'claude' });
    const run = async (p) => { const i = e.submit(id, p), t = e.tasks.find((x) => x.id === i); await until(() => !['queued', 'running', 'waiting'].includes(t.status)); assert.equal(t.status, 'done', t.error); return t; };
    const t = await run('a chair'); assert.deepEqual(t.files, ['chair.png']); assert.ok(fs.readFileSync(path.join(dir, 'w', id, 'chair.png')).equals(PNG));
    assert.equal(painted[0].prompt, 'a red barber chair'); assert.match(last.at(-1), /"type":"image"/); assert.equal(e.approvals.size, 0);
    e.setBrain(id, { provider: 'zai', model: 'glm-4.7-flash' }); last.length = 0; await run('another chair'); assert.ok(!/"type":"image"/.test(last.at(-1))); assert.match(last.at(-1), /unchecked/);
    const bad = await run('second one'); assert.deepEqual(bad.files, []); assert.match(last.at(-1), /Today is used up/);
  } finally { e.close(); api.server.close(); }
});

test('a continued conversation hears about new team members, notes and roles, once', { timeout: 120000 }, async () => {
  const { api, e } = await setup(() => ({ type: 'text', text: 'ok' }));
  const run = async (id, p) => { const i = e.submit(id, p), t = e.tasks.find((x) => x.id === i); await until(() => !['queued', 'running', 'waiting'].includes(t.status)); assert.equal(t.status, 'done', t.error); assert.equal(t.prompt, p); return JSON.stringify(api.seen.at(-1).messages); };
  const times = (s, w) => s.split(w).length - 1;
  try {
    const boss = named(e, 'boss', 'Adam');
    assert.equal(times(await run(boss, 'one'), 'instructions changed'), 0);
    named(e, 'images', 'Layla');
    const two = await run(boss, 'two'); assert.equal(times(two, 'instructions changed'), 1); assert.match(two, /Layla, Image maker, in Creative studio\\?\. Can: write files, make pictures/);
    assert.equal(times(await run(boss, 'three'), 'instructions changed'), 1);
    e.setNotes(boss, 'Always answer in Urdu.'); assert.match(await run(boss, 'four'), /Always answer in Urdu/);
    delete e.briefs[boss]; assert.equal(times(await run(boss, 'five'), 'instructions changed'), 3); // conversations from before this fix
    e.newConversation(boss); assert.equal(times(await run(boss, 'six'), 'instructions changed'), 0);
  } finally { e.close(); api.server.close(); }
});

test('every agent can save Word and PDF files, and reads attached files without asking', { timeout: 120000 }, async () => {
  const { dir, api, e } = await setup((j, n, d) => ({
    1: { type: 'tool_use', name: 'Read', input: { file_path: path.join(d, 'mine.txt') } },
    2: { type: 'tool_use', name: 'mcp__resort__save_document', input: { content: '# Hi\n\n- a\n- b', title: 'Hi', format: 'both', file_name: 'my report' } },
    3: { type: 'tool_use', name: 'Read', input: { file_path: path.join(d, 'other.txt') } },
  })[n] || { type: 'text', text: 'done' });
  try {
    fs.writeFileSync(path.join(dir, 'mine.txt'), 'attached words'); fs.writeFileSync(path.join(dir, 'other.txt'), 'private words');
    const i = e.submit('research', 'use my file', [path.join(dir, 'mine.txt')]), t = e.tasks.find((x) => x.id === i);
    await until(() => e.approvals.size || t.status === 'failed'); assert.equal(e.approvals.size, 1, t.error);
    assert.match(JSON.stringify(api.seen[1].messages), /attached words/);
    const a = [...e.approvals.values()][0]; assert.match(a.detail, /other\.txt/); e.answer(a.id, 'deny');
    await until(() => !['running', 'waiting'].includes(t.status)); assert.equal(t.status, 'done', t.error);
    assert.equal(t.prompt, 'use my file'); assert.deepEqual([...t.files].sort(), ['my-report.docx', 'my-report.pdf']);
    assert.equal(fs.readFileSync(path.join(dir, 'w/research/my-report.docx')).subarray(0, 2).toString(), 'PK');
    assert.doesNotMatch(JSON.stringify(api.seen.at(-1).messages), /private words/);
  } finally { e.close(); api.server.close(); }
});

test('Video editor: asks before opening a file, cuts with captions, pays for each minute once', { timeout: 180000, skip: !findFfmpeg() && 'FFmpeg is not here' }, async () => {
  let call = () => ({ type: 'text', text: 'done' });
  const { dir, api, e } = await setup((j) => /tool_result/.test(JSON.stringify(j.messages.at(-1))) ? { type: 'text', text: 'done' } : call());
  try {
    const src = path.join(dir, "it's a [test], 100%.mp4"), bins = findFfmpeg();
    require('child_process').execFileSync(bins.ffmpeg, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=6', '-f', 'lavfi', '-i', 'sine=d=6', '-shortest', src]);
    const before = fs.readFileSync(src), id = named(e, 'editor', 'Video editor'); e.setBrain(id, { provider: 'claude' });
    const run = async (name, input, files, decide) => { call = () => ({ type: 'tool_use', name: `mcp__resort__${name}`, input }); const i = e.submit(id, 'go', files), t = e.tasks.find((x) => x.id === i);
      if (decide) { await until(() => e.approvals.size || t.status === 'failed'); e.answer([...e.approvals.values()][0].id, decide); }
      await until(() => !['queued', 'running', 'waiting'].includes(t.status)); assert.equal(t.status, 'done', t.error); assert.equal(e.approvals.size, 0); return [t, JSON.stringify(api.seen.at(-1).messages.at(-1))]; };
    const clip = { file: src, start: '0:01', end: '0:04.5', shape: 'vertical', captions: true, title: 'Wait for it', file_name: 'best' };
    let [t, said] = await run('make_clip', clip, [], 'deny'); assert.deepEqual(t.files, []); assert.match(said, /said no/); assert.equal(heard.length, 0);
    [t, said] = await run('get_transcript', { file: src }, [src]); assert.match(said, /best moment/); assert.equal(heard.length, 1); assert.equal(t.files.length, 1); assert.match(t.files[0], /transcript\.srt$/);
    [t, said] = await run('make_clip', clip, [src]); assert.deepEqual(t.files, ['best.mp4']); assert.match(said, /Captions added/); assert.match(said, /"type":"image"/); assert.equal(heard.length, 1);
    const i = await probe(bins, path.join(dir, 'w', id, 'best.mp4')); assert.deepEqual([i.width, i.height, Math.round(i.duration * 10)], [1080, 1920, 35]);
    [t] = await run('make_clip', { ...clip, captions: false }, [src]); assert.notEqual(t.files[0], 'best.mp4');
    [t, said] = await run('make_clip', { ...clip, start: '9:00', end: '9:30' }, [src]); assert.match(said, /starts after the end/); assert.deepEqual(t.files, []);
    [t, said] = await run('check_audio', { file: src }, [src]); assert.match(said, /LUFS/);
    [t, said] = await run('video_info', { file: path.join(dir, 'd.json') }, []); assert.match(said, /not a video/);
    assert.ok(before.equals(fs.readFileSync(src)));
  } finally { e.close(); api.server.close(); }
});
