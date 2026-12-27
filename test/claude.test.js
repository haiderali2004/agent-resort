'use strict';
// Drives the real Claude Code program against a fake local API: no account, no usage.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { Engine } = require('../src/main/engine');
const { createClaudeRunner } = require('../src/main/claude-runner');
const agents = require('../src/main/agents');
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
      ev('message_start', { message: { id: 'msg_' + Math.random().toString(36).slice(2), type: 'message', role: 'assistant', model: j.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      ev('content_block_start', { index: 0, content_block: tool ? { type: 'tool_use', id: 'toolu_' + Math.random().toString(36).slice(2), name: block.name, input: {} } : { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } : { type: 'text_delta', text: block.text } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
      ev('message_stop', {}); res.end();
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, all, url: `http://127.0.0.1:${server.address().port}` })));
}

const painted = [], PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function setup(reply) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resort-live-')));
  const api = await fakeApi((j, n) => reply(j, n, dir));
  const env = { ANTHROPIC_BASE_URL: api.url, ANTHROPIC_API_KEY: 'fake', ANTHROPIC_AUTH_TOKEN: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined, CLAUDE_CONFIG_DIR: path.join(dir, 'cfg'),
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1', CLAUDE_CODE_MAX_RETRIES: '0' };
  const e = new Engine({ agents, dataFile: path.join(dir, 'd.json'), workspace: path.join(dir, 'w'), runners: { live: createClaudeRunner({ env, paint: async (o) => { painted.push(o); if (/fail/.test(o.prompt)) throw new Error('Today is used up'); return { data: PNG, ext: 'png', width: 1024, height: 1024 }; }, getKey: (id) => `${id}-test-key-123456`, serviceBase: { openrouter: api.url, zai: api.url }, serviceDir: (id) => path.join(dir, id) }) } });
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
    const two = await run(boss, 'two'); assert.equal(times(two, 'instructions changed'), 1); assert.match(two, /Layla, Image maker\\?\. Can: write files, make pictures/);
    assert.equal(times(await run(boss, 'three'), 'instructions changed'), 1);
    e.setNotes(boss, 'Always answer in Urdu.'); assert.match(await run(boss, 'four'), /Always answer in Urdu/);
    delete e.briefs[boss]; assert.equal(times(await run(boss, 'five'), 'instructions changed'), 3); // conversations from before this fix
    e.newConversation(boss); assert.equal(times(await run(boss, 'six'), 'instructions changed'), 0);
  } finally { e.close(); api.server.close(); }
});
