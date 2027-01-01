'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { Engine } = require('../src/main/engine');
const { createPracticeRunner } = require('../src/main/practice-runner');
const { autoAllowed } = require('../src/main/claude-runner');
const agents = require('../src/main/agents');

const named = (e, preset, name) => { const id = e.addPreset(preset); e.rename(id, name); return id; };
const until = async (fn, ms = 4000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 5)); } };
const make = (dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-')), runner = createPracticeRunner({ stepMs: 10 })) =>
  ({ dir, e: new Engine({ agents, dataFile: path.join(dir, 'd.json'), workspace: path.join(dir, 'w'), runners: { practice: runner, live: runner } }) });
const task = (e, id) => e.tasks.find((t) => t.id === id);

test('a task runs to the end, writes its file and lists it', async () => {
  const { e, dir } = make();
  const id = e.submit('research', 'hello');
  await until(() => task(e, id).status === 'done');
  assert.deepEqual(task(e, id).files, ['practice-report.md']);
  assert.ok(fs.existsSync(path.join(dir, 'w/research/practice-report.md')));
  assert.equal(e.stations.research, undefined);
});

test('never more than maxParallel at once, and one task per agent', async () => {
  let now = 0, peak = 0; const per = {};
  const { e } = make(undefined, async ({ agent }) => {
    now++; peak = Math.max(peak, now); per[agent.id] = (per[agent.id] || 0) + 1; assert.equal(per[agent.id], 1);
    await new Promise((r) => setTimeout(r, 15)); now--; per[agent.id]--; return { text: 'ok' };
  });
  for (let i = 0; i < 3; i++) for (const a of ['web', 'posts', 'research']) e.submit(a, 't' + i);
  await until(() => e.tasks.every((t) => t.status === 'done'));
  assert.equal(peak, 2);
});

test('approval holds the task; yes, no and yes-for-this-task all work', async () => {
  const got = [];
  const { e } = make(undefined, async ({ on }) => {
    got.push(await on.approve('Bash', { command: 'a' }, 'a'));
    got.push(await on.approve('Bash', { command: 'b' }, 'b'));
    got.push(await on.approve('Bash', { command: 'c' }, 'c'));
    return { text: 'ok' };
  });
  const id = e.submit('web', 'x');
  const answer = async (d) => { await until(() => e.approvals.size === 1); assert.equal(task(e, id).status, 'waiting'); assert.equal(e.stations.web.station, 'desk'); e.answer([...e.approvals.keys()][0], d); };
  await answer('deny'); await answer('allow-task');
  await until(() => task(e, id).status === 'done');
  assert.deepEqual(got, [false, true, true]);
});

test('stop works while queued, running and waiting', async () => {
  const { e } = make();
  const a = e.submit('web', 'x'), b = e.submit('web', 'y');
  e.stop(b); assert.equal(task(e, b).status, 'stopped');
  await until(() => task(e, a).status === 'waiting');
  e.stop(a); await until(() => task(e, a).status === 'stopped');
  assert.equal(e.approvals.size, 0);
  const c = e.submit('posts', 'z'); e.stop(c);
  await until(() => task(e, c).status === 'stopped');
});

test('a failing agent does not block the queue', async () => {
  let n = 0;
  const { e } = make(undefined, async () => { if (n++ === 0) throw new Error('boom'); return { text: 'ok' }; });
  const a = e.submit('web', 'x'), b = e.submit('web', 'y'), c = e.submit('posts', 'z');
  await until(() => task(e, c).status === 'done'); // others go on
  assert.equal(task(e, a).status, 'failed'); assert.equal(task(e, a).error, 'boom'); assert.equal(task(e, b).status, 'queued');
  e.continueQueue('web'); await until(() => task(e, b).status === 'done');
});

/** An engine whose tasks run until the test ends them. */
const byHand = (dir) => {
  const open = {}, order = [];
  const r = make(dir, ({ task: t, controller }) => new Promise((done, fail) => { order.push(t.prompt); open[t.prompt] = { done: () => done({ text: 'ok' }), fail: () => fail(new Error('boom')) }; controller.signal.addEventListener('abort', () => fail(new Error('stopped'))); }));
  const { waitingTasks } = require('../src/main/queue');
  return { ...r, open, order, line: (id) => waitingTasks(r.e.tasks, id).map((t) => t.prompt), end: async (p, how = 'done') => { const t = r.e.tasks.find((x) => x.prompt === p); open[p][how](); await until(() => t.endedAt); await new Promise((ok) => setImmediate(ok)); } };
};

test('queue: a busy agent takes tasks in order, with their text and files, and they can be moved, edited and cancelled', async () => {
  const { placeOf } = require('../src/main/queue'), q = byHand(), { e } = q;
  const [, b, c, d] = ['a', 'b  two\nlines', 'c', 'd'].map((p) => e.submit('web', p, p === 'c' ? ['/x/one.txt'] : []));
  assert.deepEqual(q.order, ['a']); assert.equal(placeOf(e.tasks, task(e, c)), 2); assert.deepEqual(task(e, c).attached, ['/x/one.txt']); assert.equal(task(e, b).prompt, 'b  two\nlines');
  e.moveTask(d, -1); e.moveTask(d, -1); e.moveTask(d, -1); assert.deepEqual(q.line('web'), ['d', 'b  two\nlines', 'c']); e.moveTask(d, 1); e.moveTask(c, 1); assert.deepEqual(q.line('web'), ['b  two\nlines', 'd', 'c']);
  e.editTask(b, ' B '); assert.throws(() => e.editTask(b, ' '), /empty/); assert.throws(() => e.editTask(b, 'x'.repeat(20001)), /too long/); e.stop(d); assert.equal(task(e, d).status, 'stopped');
  await q.end('a'); assert.deepEqual(q.order, ['a', 'B']); assert.throws(() => e.editTask(b, 'late'), /has started/); assert.throws(() => e.holdTask(b), /has started/);
  await q.end('B'); await q.end('c'); assert.deepEqual(q.order, ['a', 'B', 'c']); assert.deepEqual(e.paused, {});
});

test('queue: the limit in Settings still counts, and waiting tasks do not', async () => {
  const q = byHand(), { e } = q; e.setSettings({ maxParallel: 1 });
  e.submit('web', 'a'); e.submit('web', 'b'); e.submit('posts', 'c', [], true); e.submit('research', 'd');
  assert.deepEqual(q.order, ['a']); await q.end('a'); assert.deepEqual(q.order, ['a', 'b']); await q.end('b'); assert.deepEqual(q.order, ['a', 'b', 'd']); await q.end('d');
  assert.equal(e.busy(), null); assert.deepEqual(q.line(), ['c']); // a held task does not block an update
});

test('queue: a held task never starts until it is released, and the others pass it', async () => {
  const { placeOf } = require('../src/main/queue'), q = byHand(), { e } = q, h = e.submit('web', 'held', [], true);
  assert.equal(task(e, h).status, 'queued'); const a = e.submit('web', 'a'), b = e.submit('web', 'b'); assert.equal(task(e, a).status, 'running'); assert.equal(placeOf(e.tasks, task(e, h)), 0); assert.equal(placeOf(e.tasks, task(e, b)), 1);
  e.holdTask(b); await q.end('a'); e.setSettings({ maxParallel: 4 }); assert.deepEqual(q.order, ['a']);
  e.releaseTask(b); assert.deepEqual(q.order, ['a', 'b']); await q.end('b'); e.releaseTask(h); assert.deepEqual(q.order, ['a', 'b', 'held']); await q.end('held');
});

test('queue: after a failed or stopped task the rest waits for Continue', async () => {
  const q = byHand(), { e } = q; let told = 0; e.on('paused', () => told++);
  const a = e.submit('web', 'a'); e.submit('web', 'b'); e.submit('web', 'c'); const p = e.submit('posts', 'p'); void p;
  await q.end('a', 'fail'); assert.equal(e.snapshot().paused.web.why, 'failed'); assert.equal(told, 1); assert.deepEqual(q.order, ['a', 'p']);
  e.keepWaiting('web'); assert.equal(e.paused.web.quiet, true); await q.end('p'); assert.deepEqual(q.line('web'), ['b', 'c']); // still waiting
  e.submit('web', 'd'); assert.equal(e.paused.web.quiet, false); assert.deepEqual(q.order, ['a', 'p']);
  e.continueQueue('web'); assert.equal(q.order.at(-1), 'b'); e.stop(e.tasks.find((t) => t.prompt === 'b').id); await until(() => e.paused.web); assert.equal(e.paused.web.why, 'stopped');
  for (const t of e.tasks.filter((x) => x.status === 'queued')) e.stop(t.id); assert.deepEqual(e.paused, {}); // nothing left to ask about
  e.submit('web', 'fresh'); assert.equal(q.order.at(-1), 'fresh'); await q.end('fresh', 'fail'); assert.deepEqual(e.paused, {}); assert.equal(task(e, a).status, 'failed');
});

test('queue: the App builder asks before every next task', async () => {
  const q = byHand(), { e } = q, id = e.addPreset('builder');
  for (const p of ['a', 'b', 'c']) e.submit(id, p);
  await q.end('a'); assert.equal(e.paused[id].why, 'next'); assert.deepEqual(q.order, ['a']);
  e.continueQueue(id); await q.end('b'); assert.equal(e.paused[id].why, 'next'); assert.deepEqual(q.order, ['a', 'b']);
  e.continueQueue(id); await q.end('c'); assert.deepEqual(e.paused, {}); e.submit(id, 'd'); assert.equal(q.order.at(-1), 'd'); await q.end('d');
});

test('queue: after a restart everything is still there, paused, and nothing starts before Resume', async () => {
  const q = byHand(), { e, dir } = q, builder = e.addPreset('builder');
  const a = e.submit('web', 'a'); e.submit('web', 'b', ['/x/one.txt']); e.submit('web', 'c'); e.submit('posts', 'h', [], true); e.submit(builder, 'x'); e.submit(builder, 'y'); e.close();
  const r = byHand(dir), f = r.e; assert.equal(task(f, a).status, 'interrupted'); assert.deepEqual(r.line('web'), ['b', 'c']); assert.deepEqual(r.e.tasks.find((t) => t.prompt === 'b').attached, ['/x/one.txt']); assert.equal(f.tasks.find((t) => t.prompt === 'h').hold, true);
  assert.deepEqual(Object.values(f.paused).map((p) => p.why), ['restart', 'restart', 'restart']); f.setSettings({ maxParallel: 4 }); f.submit('web', 'd'); assert.deepEqual(r.order, []);
  f.submit('research', 'other'); assert.deepEqual(r.order, ['other']); // an agent with nothing waiting works as always
  f.resumeQueue(); assert.deepEqual(r.order, ['other', 'b']); assert.equal(f.paused[builder].why, 'next'); assert.equal(f.tasks.find((t) => t.prompt === 'h').status, 'queued');
  await r.end('b', 'fail'); assert.equal(f.paused.web.why, 'failed'); f.close();
  const g = byHand(dir); assert.deepEqual(g.e.paused.web, { why: 'restart', then: 'failed' }); g.e.resumeQueue('web'); assert.equal(g.e.paused.web.why, 'failed'); assert.deepEqual(g.order, []); g.e.continueQueue('web'); assert.deepEqual(g.order, ['c']); g.e.close();
});

test('queue: tasks of a removed agent are kept as held until another agent is picked', async () => {
  const q = byHand(), { e, dir } = q, id = e.addPreset('exams'); e.submit(id, 'a'); const b = e.submit(id, 'b', ['/x/one.txt']), c = e.submit(id, 'c');
  assert.throws(() => e.removeAgent(id), /still has work/); await q.end('a', 'fail'); e.removeAgent(id); assert.deepEqual(e.paused, {});
  assert.deepEqual([task(e, b).hold, task(e, b).lost], [true, 'Exam and quiz maker']); assert.throws(() => e.releaseTask(b), /Pick another agent/); assert.equal(e.tasks.length, 2);
  const f = byHand(dir), g = f.e; assert.equal(g.tasks.length, 2); assert.deepEqual(g.paused, {}); assert.throws(() => g.assignTask(b, 'nobody'));
  g.assignTask(b, 'posts'); assert.deepEqual([task(g, b).agentId, task(g, b).hold, task(g, b).lost, task(g, b).brain.provider], ['posts', true, undefined, 'claude']); assert.deepEqual(task(g, b).attached, ['/x/one.txt']); assert.deepEqual(f.order, []);
  g.releaseTask(b); assert.deepEqual(f.order, ['b']); await f.end('b'); g.stop(c); assert.equal(task(g, c), undefined); assert.throws(() => g.assignTask(b, 'web'), /not waiting/);
});

test('queue: jobs from the Instructor pass pauses and holds, and cannot be held themselves', async () => {
  let fail = true, reply; const seen = [];
  const { e } = make(undefined, async ({ agent, task: t, on }) => { if (agent.lead) { reply = await on.handOut([{ agent: 'Zara', task: 'job 1' }, { agent: 'Zara', task: 'job 2' }]); return { text: 'ok' }; } seen.push(t.prompt); if (fail) { fail = false; throw new Error('boom'); } return { text: `did ${t.prompt}` }; });
  const boss = e.addPreset('boss'); e.submit('web', 'first'); const mine = e.submit('web', 'mine'); await until(() => e.paused.web);
  const id = e.submit(boss, 'go'); await until(() => e.tasks.some((t) => t.prompt === 'job 2')); const kid = e.tasks.find((t) => t.prompt === 'job 2');
  if (kid.status === 'queued') assert.throws(() => e.holdTask(kid.id), /not waiting/);
  await until(() => task(e, id).status === 'done'); assert.match(reply, /did job 1[^]*did job 2/); assert.deepEqual(seen, ['first', 'job 1', 'job 2']); assert.equal(task(e, mine).status, 'queued');
  e.continueQueue('web'); await until(() => task(e, mine).status === 'done');
});

test('restart keeps history and names, and marks cut-off work without rerunning it', async () => {
  const { e, dir } = make();
  e.rename('web', '  Mason ');
  assert.throws(() => e.rename('posts', 'mason'), /already called/);
  assert.throws(() => e.rename('posts', '  '), /needed/);
  const id = e.submit('web', 'x');
  const { e: e2 } = make(dir);
  assert.equal(task(e2, id).status, 'interrupted');
  assert.equal(e2.agent('web').name, 'Mason');
  e.close();
});

test('a damaged save file is kept aside, not lost', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-'));
  fs.writeFileSync(path.join(dir, 'd.json'), '{oops');
  const { e } = make(dir);
  assert.equal(e.tasks.length, 0);
  assert.ok(fs.readdirSync(dir).some((f) => f.includes('.broken-')));
});

test('files are free only inside the agent folder', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-')); const cwd = path.join(root, 'web'); fs.mkdirSync(cwd);
  fs.symlinkSync(root, path.join(cwd, 'link'), 'junction');
  const w = (p) => autoAllowed('Write', { file_path: p }, cwd);
  assert.equal(w('a/b.html'), true);
  assert.equal(w(path.join(cwd, 'x.html')), true);
  assert.equal(w('..foo.txt'), true);
  assert.equal(w('../x'), false);
  assert.equal(w(cwd + '-evil/x'), false);
  assert.equal(w('link/x'), false);
  assert.equal(w('.claude/settings.json'), false);
  assert.equal(autoAllowed('Read', { file_path: '/etc/passwd' }, cwd), false);
  assert.equal(autoAllowed('Bash', { command: 'ls' }, cwd), false);
});

test('brains: only free models, Nova stays on Claude, choice survives a restart, no key no run', () => {
  const { e, dir } = make();
  assert.deepEqual(e.agent('helper').brain, { provider: 'zai', model: 'glm-4.7-flash' });
  assert.deepEqual(e.agent('web').brain, { provider: 'claude' });
  assert.throws(() => e.setBrain('helper', { provider: 'openrouter', model: 'openai/gpt-5' }), /Only free/);
  assert.throws(() => e.setBrain('helper', { provider: 'openrouter', model: 'a/b:free/../../x' }), /Only free/);
  for (const model of ['glm-5.3-flash', 'glm-4.7', 'glm-4.7-flashx', 'GLM-4.7-Flash', '', undefined]) assert.throws(() => e.setBrain('helper', { provider: 'zai', model }), /Only free/);
  for (const provider of ['constructor', 'nope', undefined]) assert.throws(() => e.setBrain('helper', { provider, model: 'glm-4.7-flash' }), /Only free/);
  assert.throws(() => e.setBrain('research', { provider: 'openrouter', model: 'openrouter/free' }), /web search/);
  e.setBrain('posts', { provider: 'openrouter', model: 'qwen/qwen3-coder:free' });
  const { e: e2 } = make(dir);
  assert.equal(e2.agent('posts').brain.model, 'qwen/qwen3-coder:free');
  e2.hasKey = (id) => id === 'zai'; e2.setSettings({ mode: 'live' });
  assert.throws(() => e2.submit('posts', 'x'), /OpenRouter key/);
  e2.hasKey = () => false; assert.throws(() => e2.submit('helper', 'x'), /Z\.ai key/);
  assert.equal(e2.tasks.length, 0);
});

test('four agents can work at the same time', async () => {
  let now = 0, peak = 0;
  const { e } = make(undefined, async () => { peak = Math.max(peak, ++now); await new Promise((r) => setTimeout(r, 20)); now--; return { text: 'ok' }; });
  e.setSettings({ maxParallel: 4 });
  for (const a of e.active()) e.submit(a.id, 'x');
  await until(() => e.tasks.every((t) => t.status === 'done'));
  assert.equal(peak, 4);
});

test('finds the real Claude program, not the npm shortcut or the empty placeholder', () => {
  const { findClaude } = require('../src/main/find-claude');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-')), home = path.join(root, 'home');
  const put = (f, size) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.alloc(size)); return f; };
  const look = () => findClaude({ platform: 'win32', home, env: { Path: `relative;${path.join(root, 'none')}`, APPDATA: root } });
  assert.equal(look(), null);
  put(path.join(root, 'npm/claude.cmd'), 300);
  const real = path.join(root, 'npm/node_modules/@anthropic-ai/claude-code/bin/claude.exe');
  put(real, 1000); assert.equal(look(), null);
  put(real, 2e6); assert.equal(look(), real);
  const native = put(path.join(home, '.local/bin/claude.exe'), 2e6); assert.equal(look(), native);
});

test('updates: check, download, refuse while busy, install; quiet failures stay quiet', async () => {
  const { Updater } = require('../src/main/updater'); const { EventEmitter } = require('events');
  const auto = new EventEmitter(); let installed = 0, busy = 'Zara', fail = false;
  auto.checkForUpdates = async () => { if (fail) throw new Error('net::ERR_INTERNET_DISCONNECTED'); auto.emit('update-available', { version: '9.0.0' }); };
  auto.downloadUpdate = async () => { auto.emit('download-progress', { percent: 41.7 }); auto.emit('update-downloaded', { version: '9.0.0' }); };
  auto.quitAndInstall = () => installed++;
  const u = new Updater({ auto, version: '1.0.0', busy: () => busy });
  assert.equal(auto.autoDownload, false);
  fail = true; await u.check({ quiet: true }); assert.equal(u.state.status, 'idle');
  await u.check(); assert.match(u.state.error, /internet/);
  fail = false; await u.check(); assert.equal(u.state.status, 'available'); assert.equal(u.state.error, undefined);
  await u.download(); assert.equal(u.state.status, 'ready');
  assert.throws(() => u.install(), /Zara is still working/); busy = null; u.install(); assert.equal(installed, 1);
  assert.equal(new Updater({ auto: null, version: '1', busy }).state.status, 'off');
});

test('service errors are explained, and a refused key is never kept', async () => {
  const { providerError, checkKey, PROVIDERS } = require('../src/main/providers');
  const z = (t) => providerError('zai', t);
  assert.match(z('API Error: 429 {"error":{"code":"1113","message":"Insufficient balance or no resource package. Please recharge."}}'), /do not add money/);
  assert.match(z('API Error: 429 {"error":{"code":"1302","message":"Rate limit reached for requests"}}'), /busy/);
  assert.match(z('API Error: 400 {"error":{"code":"1211","message":"Unknown Model"}}'), /other one/);
  assert.match(z('API Error: 401 token expired'), /did not accept the key/);
  assert.equal(z('something else'), 'something else');
  const server = require('http').createServer((q, r) => {
    const k = q.headers.authorization; r.setHeader('content-type', 'application/json');
    if (k.includes('good')) return r.end('{"type":"message","content":[]}');
    if (k.includes('soft')) return r.end('{"code":401,"msg":"token expired","success":false}'); // an error dressed as 200
    if (k.includes('poor')) { r.statusCode = 429; return r.end('{"error":{"code":"1113","message":"Insufficient balance"}}'); }
    r.statusCode = 401; r.end('{"error":{"code":"1000","message":"Authentication Failed"}}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await checkKey('zai', base, 'good')).ok, true);
  await assert.rejects(checkKey('zai', base, 'bad'), /not saved/);
  await assert.rejects(checkKey('zai', base, 'soft'), /not saved/);
  const poor = await checkKey('zai', base, 'poor'); assert.equal(poor.ok, false); assert.match(poor.note, /do not add money/);
  server.close();
  assert.match((await checkKey('zai', 'http://127.0.0.1:1', 'x')).note, /could not be reached/);
  assert.equal(PROVIDERS.zai.keyOk('0123456789abcdef0123456789abcdef.AbCdEfGhIjKlMnOp'), true);
  assert.equal(PROVIDERS.zai.keyOk('sk-or-v1-abcdefabcdefabcdef'), false);
});

test('add, edit and remove an agent; it survives a restart and keeps its files', async () => {
  const { e, dir } = make();
  const form = { name: 'Sana', job: 'Email writer!', role: 'You write short friendly emails.', color: '#5fa8e0', hat: 'cap', web: true, commands: false, readAll: true, tools: ['Bash'], id: '../../x' };
  for (const bad of [{ name: '' }, { name: 'zara' }, { role: 'x' }, { color: 'red;}' }, { hat: 'sombrero' }]) assert.throws(() => e.addAgent({ ...form, ...bad }));
  const id = e.addAgent({ ...form, readAll: false }, { provider: 'zai', model: 'glm-4.5-flash' });
  assert.match(id, /^email-writer-[0-9a-f]{4}$/);
  assert.deepEqual(e.agent(id).tools, ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'WebSearch', 'WebFetch']);
  const t = e.submit(id, 'hello'); assert.throws(() => e.removeAgent(id), /still has work/);
  await until(() => task(e, t).status === 'done'); assert.deepEqual(task(e, t).files, ['practice-note.md']);
  e.rename(id, 'Sara');
  e.editAgent(id, { ...form, name: 'Sara', job: 'Letter writer', commands: true }, { provider: 'claude' });
  assert.equal(e.agent(id).readAll, false); // the form cannot grant this
  const { e: e2 } = make(dir), a = e2.agent(id);
  assert.equal(a.name, 'Sara'); assert.equal(a.job, 'Letter writer'); assert.equal(a.brain.provider, 'claude'); assert.ok(a.tools.includes('Bash'));
  assert.throws(() => e2.removeAgent('web'), /you added/); assert.throws(() => e2.editAgent('web', form), /you added/);
  e2.removeAgent(id);
  assert.throws(() => e2.agent(id)); assert.ok(!e2.tasks.some((x) => x.agentId === id)); assert.ok(fs.existsSync(path.join(dir, 'w', id, 'practice-note.md')));
  assert.equal(make(dir).e.custom.length, 0);
});

test('ready-made agents: all work, none twice, and the island has a limit', () => {
  const { e } = make(); const ids = agents.filter((a) => a.needs === 'click').map((a) => a.id);
  assert.equal(ids.length, 17);
  for (const id of ids) { const one = make().e, a = one.agent(one.addPreset(id)); assert.equal(a.brain.provider === 'zai', !!agents.find((x) => x.id === id).free); assert.ok(a.brain.provider === 'claude' || !(a.web || a.commands)); }
  for (const id of ids) e.addPreset(id);
  assert.throws(() => e.addPreset('bugs'), /already/); assert.throws(() => e.addPreset('trading'), /not ready/); assert.throws(() => e.addPreset('constructor'), /not ready/);
  const f = { job: 'x', role: 'You do something.', color: '#5fa8e0', hat: 'cap' };
  for (let i = 0; i < 3; i++) e.addAgent({ ...f, name: 'Agent ' + i });
  assert.throws(() => e.addAgent({ ...f, name: 'C' }), /full/);
  assert.equal(new Set(e.active().map((a) => a.name)).size, 24);
});

test('the reporter gets a fresh summary and may read, not write, the other folders', async () => {
  let seen;
  const { e, dir } = make(undefined, async ({ agent, cwd }) => { if (agent.readAll) seen = fs.readFileSync(path.join(cwd, 'recent-work.md'), 'utf8'); return { text: 'Built the menu page' }; });
  const a = e.submit('web', 'make a menu'); await until(() => task(e, a).status === 'done');
  const id = e.addPreset('reporter'), b = e.submit(id, 'report'); await until(() => task(e, b).status === 'done');
  assert.match(seen, /Zara \(Website builder\): done, practice/); assert.match(seen, /Built the menu page/); assert.deepEqual(task(e, b).files, []);
  const cwd = path.join(dir, 'w', id), all = path.join(dir, 'w');
  assert.equal(autoAllowed('Read', { file_path: '../web/index.html' }, cwd, all), true);
  assert.equal(autoAllowed('Read', { file_path: '../../d.json' }, cwd, all), false);
  assert.equal(autoAllowed('Write', { file_path: '../web/index.html' }, cwd, all), false);
  assert.equal(autoAllowed('Read', { file_path: '../web/index.html' }, cwd), false);
});

test('the instructor: hands out work side by side, passes files on, and never blocks itself', async () => {
  let reply; const seen = {};
  const { e, dir } = make(undefined, async ({ agent, task, cwd, on }) => {
    if (agent.lead) {
      const one = await on.handOut([{ agent: 'iris', task: 'Write a prompt' }, { agent: 'Website builder', task: 'Make a page' }, { agent: 'Pixel', task: 'Draw' }]);
      const two = await on.handOut([{ agent: 'Rex', task: 'Check it', files: ['Iris/out/p.md'] }, { agent: 'Rio', task: 'x', files: ['Iris/../../d.json'] }, { agent: 'Rio', task: 'y', files: ['Iris/none.md'] }]);
      reply = [one, two]; return { text: 'ok' };
    }
    seen[agent.name] = task.prompt;
    if (agent.name === 'Iris') { fs.mkdirSync(path.join(cwd, 'out'), { recursive: true }); fs.writeFileSync(path.join(cwd, 'out/p.md'), 'PROMPT'); }
    if (agent.name === 'Rex') { assert.equal(fs.readFileSync(path.join(cwd, task.handed[0]), 'utf8'), 'PROMPT'); throw new Error('found a bug'); }
    return { text: `${agent.name} says hi` };
  });
  e.setSettings({ maxParallel: 1 });
  const boss = named(e, 'boss', 'Adam'); named(e, 'prompts', 'Iris'); named(e, 'bugs', 'Rex');
  assert.throws(() => e.addPreset('boss'), /already/);
  const id = e.submit(boss, 'go'); await until(() => task(e, id).status === 'done');
  assert.match(reply[0], /### Iris \(Prompt engineer\) finished\nIris says hi\nFiles: Iris\/out\/p\.md/);
  assert.match(reply[0], /Zara says hi/); assert.match(reply[0], /Pixel: nobody has that name\. The team is: Zara/); assert.ok(!/Adam \(/.test(reply[0]));
  assert.match(reply[1], /Rex \(Bug hunter\) did not finish\nfound a bug\nFiles: none/);
  assert.equal((reply[1].match(/Rio: could not start/g) || []).length, 2);
  assert.match(seen.Rex, /Files for this task: from-/);
  const kid = e.tasks.find((t) => t.prompt === 'Write a prompt'); assert.equal(kid.askedBy, 'Adam'); assert.equal(kid.parentId, id);
  assert.equal(e.waiters.size, 0); assert.ok(fs.existsSync(path.join(dir, 'd.json')));
});

test('the instructor: stop stops everyone, stopping a helper is reported, and jobs are capped', async () => {
  let n = 0, last;
  const { e } = make(undefined, async ({ agent, on, controller }) => {
    if (agent.lead) { for (let i = 0; i < 5; i++) last = await on.handOut([{ agent: 'Zara', task: 't' }, { agent: 'Rio', task: 't' }, { agent: 'Nova', task: 't' }]); return { text: 'ok' }; }
    n++; if (hold) await new Promise((r, x) => controller.signal.addEventListener('abort', () => x(new Error('stopped'))));
    return { text: 'ok' };
  });
  let hold = true; e.setSettings({ maxParallel: 2 }); const boss = named(e, 'boss', 'Adam');
  const a = e.submit(boss, 'go'); await until(() => e.tasks.filter((t) => t.parentId === a && t.status === 'running').length === 2);
  e.stop(a); await until(() => e.tasks.every((t) => t.status === 'stopped')); assert.equal(e.waiters.size, 0);
  const b = e.submit(boss, 'go'); await until(() => e.tasks.some((t) => t.parentId === b && t.status === 'running'));
  hold = false; e.stop(e.tasks.find((t) => t.parentId === b && t.status === 'running').id);
  for (const t of e.tasks.filter((x) => x.parentId === b && x.status === 'running')) e.stop(t.id);
  await until(() => task(e, b).status === 'done');
  assert.equal(e.tasks.filter((t) => t.parentId === b).length, 12); assert.match(last, /12 jobs at most/);
});

test('the log keeper: gets old and new logs, live ones too, and never his own', async () => {
  const { e, dir } = make(undefined, async ({ agent, on }) => {
    on.tool('Bash', { command: 'npm test' }); on.say('step two'); await new Promise((r) => setTimeout(r, 30)); on.say('step three');
    await new Promise((r) => setTimeout(r, 30));
    if (agent.id === 'posts') throw new Error('disk on fire'); return { text: 'All good' };
  });
  const old = e.submit('web', 'before he came'); await until(() => task(e, old).status === 'done'); assert.equal(e.pickups.length, 0);
  const id = named(e, 'logs', 'Zain'), root = path.join(dir, 'w', id), index = () => fs.readFileSync(path.join(root, 'index.md'), 'utf8');
  assert.match(index(), /Zara \| done, practice \| before he came \| logs\/\d{4}-\d\d-\d\d\/\d{4}-web-/); assert.equal(e.pickups.length, 0);
  e.collectEvery = 10; const b = e.submit('posts', 'write'); await until(() => e.pickups.length > 0); assert.equal(task(e, b).status, 'running');
  await until(() => task(e, b).status === 'failed');
  const { logPath } = require('../src/main/log-keeper'); const text = fs.readFileSync(path.join(root, logPath(task(e, b))), 'utf8');
  assert.match(text, /Status: failed/); assert.match(text, /tool: Running npm test/); assert.match(text, /## Problem\n\ndisk on fire/); assert.equal((index().match(/Rio/g) || []).length, 1);
  const n = e.pickups.at(-1).n, c = e.submit(id, 'what failed?'); await until(() => task(e, c).status === 'done');
  assert.equal(e.pickups.at(-1).n, n); assert.deepEqual(task(e, c).files, []); assert.ok(!/what failed/.test(index()));
  fs.rmSync(path.join(root, 'logs'), { recursive: true }); fs.writeFileSync(path.join(root, 'logs'), 'in the way');
  const d = e.submit('web', 'still fine'); await until(() => task(e, d).status === 'done');
});

const JPG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==', 'base64');
test('pictures: right request, clear errors, and only one model', async () => {
  const { paint, checkCloudflare, SHAPES, accountOk } = require('../src/main/images');
  for (const s of Object.values(SHAPES)) { assert.ok(s.width * s.height <= 1024 * 1024); assert.equal(s.width % 16 + s.height % 16, 0); }
  let mode = 'ok', hits = 0, got;
  const server = require('http').createServer((q, r) => { let b = ''; q.on('data', (d) => (b += d.toString('latin1'))).on('end', () => {
    hits++; got = { url: q.url, auth: q.headers.authorization, type: q.headers['content-type'], b }; r.setHeader('content-type', 'application/json');
    const bad = (s, code, message) => { r.statusCode = s; r.end(JSON.stringify({ success: false, errors: [{ code, message }], result: null })); };
    if (mode === 'quota') return bad(429, 3036, 'you have used up your daily free allocation'); if (mode === 'paid') return bad(403, 5035, 'x');
    if (mode === 'busy' && hits === 1) return bad(429, 3040, 'capacity'); if (mode === 'token') return bad(401, 10000, 'Authentication error'); if (mode === 'junk') return r.end('{"success":true,"result":{"image":"aGVsbG8="}}');
    r.end(JSON.stringify({ success: true, result: { image: JPG.toString('base64') } })); }); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const o = { account: 'a'.repeat(32), token: 't'.repeat(40), base: `http://127.0.0.1:${server.address().port}`, prompt: 'a red chair', shape: 'pin', waitMs: 5 };
  const pic = await paint(o); assert.equal(pic.ext, 'jpg'); assert.deepEqual([pic.width, pic.height], [832, 1248]);
  assert.match(got.url, /^\/accounts\/a{32}\/ai\/run\/@cf\/black-forest-labs\/flux-2-klein-4b$/); assert.match(got.type, /multipart\/form-data/); assert.match(got.b, /name="width"\r\n\r\n832/); assert.equal(got.auth, `Bearer ${o.token}`);
  mode = 'busy'; hits = 0; await paint(o); assert.equal(hits, 2);
  mode = 'quota'; hits = 0; await assert.rejects(paint(o), /free Cloudflare allowance is used up/); assert.equal(hits, 1);
  mode = 'paid'; await assert.rejects(paint(o), /Do not upgrade/); mode = 'junk'; await assert.rejects(paint(o), /not with a picture/);
  mode = 'token'; await assert.rejects(checkCloudflare(o), /not saved/); mode = 'ok'; assert.equal((await checkCloudflare(o)).ok, true); assert.match(got.url, /models\/search/);
  server.close(); assert.equal((await checkCloudflare(o)).ok, false); assert.equal(accountOk('xyz'), false);
});

test('image maker needs its key in live mode, names files safely and never overwrites', async () => {
  let names, over;
  const { e, dir } = make(undefined, async ({ on }) => { names = ['../../Red Chair!.png', 'red chair', ''].map((n) => on.saveFile(n, 'jpg', JPG)); for (let i = 0; i < 9; i++) over = on.canPaint(); return { text: 'ok' }; });
  const id = named(e, 'images', 'Layla'); e.hasKey = (k) => k !== 'cloudflare'; e.setSettings({ mode: 'live' });
  assert.throws(() => e.submit(id, 'x'), /Cloudflare details/); e.hasKey = () => true;
  const t = e.submit(id, 'x'); await until(() => task(e, t).status === 'done');
  assert.deepEqual(names, ['red-chair.jpg', 'red-chair-2.jpg', 'file.jpg']); assert.match(over, /8 pictures/); assert.equal(task(e, t).files.length, 3);
  assert.match(e._team().find((a) => a.name === 'Layla').can, /make pictures/); assert.ok(!fs.existsSync(path.join(dir, 'Red Chair!.png')));
});

test('names: ready-made agents use their job, 30 letters fit, and old cut names are repaired', () => {
  const { e, dir } = make(); const id = e.addPreset('listings'); assert.equal(e.agent(id).name, 'Product listing writer');
  e.rename(id, 'Product listing writ'); const c = e.addPreset('clips'); e.rename(c, 'My own name');
  const { e: e2 } = make(dir); assert.equal(e2.agent(id).name, 'Product listing writer'); assert.equal(e2.agent(c).name, 'My own name');
});

test('video helpers: finds FFmpeg from Chocolatey, reads times, groups captions safely', () => {
  const V = require('../src/main/video'), dir = 'C:\\ProgramData\\chocolatey\\lib\\ffmpeg\\tools\\ffmpeg\\bin\\';
  assert.equal(V.findFfmpeg({ platform: 'win32', env: { ProgramData: 'C:\\ProgramData', Path: '' }, exists: (f) => f.startsWith(dir) }).ffmpeg, `${dir}ffmpeg.exe`);
  assert.equal(V.findFfmpeg({ platform: 'win32', env: {}, exists: () => false }), null);
  assert.equal(V.seconds('1:02:03.5'), 3723.5); assert.equal(V.seconds('83'), 83); assert.throws(() => V.seconds('soon'), /not a time/); assert.throws(() => V.seconds(-1));
  const w = ['One', 'two.', 'Three'].map((text, i) => ({ text, start: 10 + i, end: 10.5 + i }));
  assert.deepEqual(V.cues(w, 10, 20, 4).map((g) => g.map((x) => x.text).join(' ')), ['One two.', 'Three']);
  assert.match(V.toSrt(w, 10, 20), /00:00:10,000 --> 00:00:11,500\nOne two/);
  assert.doesNotMatch(V.subtitles({ width: 1080, height: 1920, hook: '{\\p1}x', length: 5 }), /\{\\p1/);
});

test('documents: raw HTML and unsafe links never become live', async () => {
  const D = require('../src/main/documents');
  const h = await D.toHtml('# A\n\n<script>x()</script>\n\n[a](javascript:x) [b](https://b.com) ![p](http://t.co/x.png)', 'A');
  assert.doesNotMatch(h, /<script|javascript:|<img/); assert.match(h, /href="https:\/\/b\.com"/);
  assert.equal((await D.toDocx('# A\n\n| a | b |\n|---|---|\n| 1 | 2 |')).subarray(0, 2).toString(), 'PK');
});

test('file bins: old files, one entry per file, survives restarts, agents keep their own lists', async () => {
  const fs = require('fs'), os = require('os'), path = require('path'), { Engine } = require('../src/main/engine');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-bins-')), w = path.join(dir, 'w'), put = (f, text = 'x') => { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.writeFileSync(path.join(w, f), text); };
  put('web/old.PNG'); put('web/from-research/copy.md'); put('web/node_modules/a.js'); put('image-maker-ab12/kept.jpg'); put('log-keeper-ab12/logs/x.md'); put('log-keeper-ab12/index.md');
  let make = () => {};
  const open = () => new Engine({ agents: require('../src/main/agents'), dataFile: path.join(dir, 'd.json'), workspace: w, runners: { practice: async () => { make(); return { text: 'ok' }; } } });
  const run = async (e, id) => { const n = e.submit(id, 'go'), t = e.tasks.find((x) => x.id === n); while (t.status !== 'done') await new Promise((r) => setTimeout(r, 5)); return t; };
  let e = open(); assert.deepEqual(e.bins.counts(), { pictures: 2 }); assert.equal(e.deliveries.length, 0);
  assert.equal(e.bins.list('pictures').find((f) => f.file === 'kept.jpg').agent, 'Image maker');
  make = () => { for (const f of ['a.mp4', 'b.mp3', 'site/index.html', 'c.docx', 'd.zip']) put(`helper/${f}`); };
  const t = await run(e, 'helper'); assert.equal(t.files.length, 5);
  assert.deepEqual(e.bins.counts(), { pictures: 2, videos: 1, audio: 1, websites: 1, documents: 1, other: 1 }); assert.equal(e.deliveries.length, 1); assert.equal(e.deliveries[0].files.length, 5);
  e._deliver(e.agent('helper'), t.files); assert.equal(e.deliveries.length, 1); // told twice
  make = () => put('helper/c.docx', 'longer now'); await run(e, 'helper'); assert.equal(e.bins.counts().documents, 1); assert.deepEqual(e.deliveries[1].files, [{ bin: 'documents', isNew: false }]);
  make = () => {}; await run(e, 'research'); assert.equal(e.deliveries.length, 2); // no file, no pigeon
  e.close(); e = open(); assert.equal(e.bins.counts().documents, 1); assert.equal(e.deliveries.length, 0);
  fs.unlinkSync(path.join(w, 'helper/d.zip')); assert.equal(e.bins.list('other')[0].missing, true); assert.throws(() => e.bins.pathOf('helper/d.zip'), /not found/i); assert.throws(() => e.bins.pathOf('web/../d.json'));
  e.close(); fs.writeFileSync(path.join(dir, 'files.json'), '{broken'); e = open(); assert.equal(e.bins.counts().pictures, 2); e.close();
});

test('showing files in the window: parts of files work, and nothing outside the agent folders is served', async () => {
  const fs = require('fs'), os = require('os'), path = require('path'), { serve } = require('../src/main/file-scheme');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-show-')), workspace = path.join(dir, 'w'); fs.mkdirSync(path.join(workspace, 'web/.transcripts'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'secret.txt'), 's'); fs.writeFileSync(path.join(workspace, 'web/.transcripts/x'), 's'); fs.writeFileSync(path.join(workspace, "web/my clip #1.mp4"), '0123456789'); fs.writeFileSync(path.join(workspace, 'web/p.html'), '<p>');
  const get = (u, headers) => serve(new Request(`http://${u}`, { headers }), { workspace, small: async () => null });
  let r = await get('web/my%20clip%20%231.mp4', { range: 'bytes=2-4' }); assert.equal(r.status, 206); assert.equal(await r.text(), '234'); assert.equal(r.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal((await get('web/my%20clip%20%231.mp4', { range: 'bytes=50-' })).status, 416);
  assert.match((await get('web/p.html')).headers.get('content-security-policy'), /^sandbox allow-scripts; connect-src https:/);
  for (const u of ['web/..%2F..%2Fsecret.txt', 'web/..%5C..%5Csecret.txt', 'web/.transcripts/x', 'web/', 'web/none.txt']) assert.equal((await get(u)).status, 404, u);
});

test('better agent hint: clear requests find the right job type, and doubtful ones show nothing', () => {
  const { betterAgent } = require('../src/main/better-agent'), { e } = make();
  for (const p of ['images', 'editor', 'boss', 'ideas', 'builder', 'exams']) e.addPreset(p);
  const by = (type) => e.active().find((a) => a.id === type || a.preset === type);
  const ask = (text, from = 'helper', files = []) => { const r = betterAgent({ text, current: by(from), agents: e.active(), files }); return r?.newVideo ? 'new-video' : r ? r.to.preset || r.to.id : null; };
  const cases = {
    images: ['Make a picture of a red chair', 'a photo of a cat on a roof', 'Can you create an image for my website?', 'Draw a cat', 'please draw me a sunset', 'I need a thumbnail for my channel', 'Make an image for an Instagram post', 'Create a website image'],
    editor: ['Cut this video into 3 parts', 'clip the best moments of my video', 'Caption this video', 'Add captions to my video for TikTok', 'trim C:\\films\\a.mp4 to 20 seconds', 'Make 3 clips from this recording'],
    research: ['Research the best cafes in Lahore', 'Compare Canva and Figma', 'I want to compare phone plans', 'do some research on solar panels'],
    web: ['Build a website for a salon', 'make me a landing page with pictures', 'I need a website', 'Update my website'],
    posts: ['Write a post about our sale', 'Make 3 Instagram posts', 'write a caption for social media', 'Caption for Instagram', 'Write an Instagram caption for this video', 'Make an instagram post with a picture'],
    'new-video': ['Create a video of a flying cat', 'make a 30 second video about my shop', 'Generate a video from scratch', 'I want an animation of a robot'],
  };
  for (const [want, texts] of Object.entries(cases)) for (const text of texts) assert.equal(ask(text), want, text);
  const silent = ['', 'hello', 'picture', 'Write a poem', 'Cut the second paragraph', 'Draw a conclusion from this', 'How do I make a website?', 'Do not make a picture', 'Make the picture brighter', 'Write a prompt to make a picture', 'Write code that can create an image', 'Write a video script', 'Compare these two files',
    'Research cafes and write a post about them', 'Write a blog post about tea', 'Where is the post office?', 'I want to sell my website', 'Make this video funnier', 'Edit the text about the movie', 'Find the best clips from this transcript of my video'];
  for (const text of silent) assert.equal(ask(text), null, text);
  // An attached video says what "trim" and "make a video" are about.
  assert.equal(ask('Trim the first 10 seconds', 'helper', ['C:\\v\\a.MP4']), 'editor'); assert.equal(ask('Trim the first 10 seconds'), null); assert.equal(ask('Make a short video', 'helper', ['a.mp4']), null);
  // Never for the agent that already does the job, the Instructor, or agents that talk about the others' work.
  for (const [type, texts] of Object.entries(cases)) if (by(type)) for (const text of texts) assert.equal(ask(text, type), null, `${type}: ${text}`);
  for (const text of Object.values(cases).flat()) for (const from of ['boss', 'builder']) assert.equal(ask(text, from), null, text);
  assert.equal(ask('Compare Canva and Figma', 'ideas'), null);
  // Slow patterns would delay typing.
  const t = Date.now(); for (const w of ['make a ', 'and ', 'cut the ', 'a', 'please ']) ask(w.repeat(20000 / w.length)); assert.ok(Date.now() - t < 500);
});

test('better agent hint: goes by job type, not name; needs the agent on the island; moving loses nothing', () => {
  const { betterAgent, joinDrafts } = require('../src/main/better-agent'), { e } = make();
  const ask = (text, id) => betterAgent({ text, current: e.agent(id), agents: e.active() });
  assert.equal(ask('Make a picture of a cat', 'helper'), null); // nobody here makes pictures
  const id = named(e, 'images', 'Layla'); e.rename('posts', 'Picture person');
  assert.equal(ask('Make a picture of a cat', 'helper').to.name, 'Layla');
  assert.equal(ask('Leo, make a picture of a cat', 'helper'), null); assert.equal(ask('Free helper: make a picture of a cat', 'helper'), null);
  assert.equal(ask('Make a picture of Leopards', 'helper').to.id, id); // "Leo" inside a longer word is not a name
  const own = e.addAgent({ name: 'Sana (1+1', job: 'Website maker', role: 'You make small websites.', color: '#5fa8e0', hat: 'cap' });
  assert.equal(ask('Build a website for a salon', own), null); assert.equal(ask('Make a picture of a cat', own).to.id, id);
  assert.deepEqual(joinDrafts({ text: 'new', files: ['a', 'b'] }, { text: '', files: [] }), { text: 'new', files: ['a', 'b'] });
  assert.deepEqual(joinDrafts({ text: 'new', files: ['a', 'b'] }, { text: 'old', files: ['b'] }), { text: 'old\n\nnew', files: ['b', 'a'] });
  assert.throws(() => joinDrafts({ text: 'x', files: ['a'] }, { text: '', files: [...'0123456789'] }), /Nothing was moved/);
  assert.throws(() => joinDrafts({ text: 'x'.repeat(15000), files: [] }, { text: 'y'.repeat(15000), files: [] }), /Nothing was moved/);
});

test('routines: blanks are found once each and filled exactly as typed', () => {
  const { blanksOf, fillBlanks } = require('../src/main/routines'), fill = (text, o) => fillBlanks(text, new Map(Object.entries(o)));
  const text = 'A post for a [business] in [City name]. Say [Business] twice. See [site](https://a.b), [] and [ ].';
  assert.deepEqual(blanksOf(text), [{ key: 'business', label: 'business' }, { key: 'city name', label: 'City name' }]); assert.deepEqual(blanksOf('no blanks'), []);
  assert.equal(fill(text, { business: ' bakery ', 'city name': 'Lahore' }), 'A post for a bakery in Lahore. Say bakery twice. See [site](https://a.b), [] and [ ].');
  assert.equal(fill('[a] and [b]', { a: '[b] $& $1', b: 'two' }), '[b] $& $1 and two'); // an answer is never filled again
  assert.throws(() => fill('[a] [b] [c]', { a: 'x', b: '  ' }), /Fill in: b, c\./); assert.throws(() => fill('[constructor]', {}), /Fill in: constructor/);
  assert.throws(() => fill('[a]', { a: 'x'.repeat(20001) }), /too long/); assert.equal(fill('plain', {}), 'plain');
});

test('routines: save, edit and delete survive a restart, and nothing runs by itself', () => {
  const { e, dir } = make(), form = { name: ' Weekly post ', agentId: 'posts', text: 'Write about [topic]', extra: 1 };
  for (const bad of [{ name: ' ' }, { name: 'x'.repeat(61) }, { text: '' }, { text: 'x'.repeat(20001) }, { agentId: '' }, { agentId: 'nobody' }, { agentId: 'trading' }, { id: 'nope' }]) assert.throws(() => e.saveRoutine({ ...form, ...bad }));
  assert.throws(() => e.saveRoutine(undefined)); assert.equal(e.routineList().length, 0);
  const id = e.saveRoutine(form), other = e.saveRoutine({ ...form, name: 'Second' });
  assert.throws(() => e.saveRoutine({ ...form, name: 'weekly POST' }), /already called/);
  assert.equal(e.saveRoutine({ id, name: 'Weekly post', agentId: 'research', text: 'Look up [topic]' }), id);
  const e2 = make(dir).e; assert.deepEqual(e2.snapshot().routines[0], { id, name: 'Weekly post', agentId: 'research', text: 'Look up [topic]' }); assert.equal(e2.routines.length, 2);
  e2.deleteRoutine(id); assert.throws(() => e2.saveRoutine({ ...form, id }), /no longer there/);
  const e3 = make(dir).e; assert.deepEqual(e3.routineList().map((r) => r.id), [other]); assert.equal(e3.tasks.length, 0);
  for (let i = e3.routines.length; i < 50; i++) e3.saveRoutine({ ...form, name: `R${i}` }); assert.throws(() => e3.saveRoutine({ ...form, name: 'one more' }), /Delete one first/);
});

test('routines: kept when their agent is removed, and the starter follows the Instructor', () => {
  const { e, dir } = make(), helper = e.addPreset('exams'), id = e.saveRoutine({ name: 'Quiz', agentId: helper, text: 'A quiz on [topic]' });
  e.removeAgent(helper); const kept = make(dir).e; assert.equal(kept.routineList()[0].agentId, helper);
  assert.throws(() => kept.saveRoutine({ id, name: 'Quiz', agentId: helper, text: 'x' }), /Pick an agent/); kept.saveRoutine({ id, name: 'Quiz', agentId: 'helper', text: 'x' }); assert.equal(kept.routineList()[0].agentId, 'helper');
  const s = make(), boss = s.e.addPreset('boss'), starter = () => s.e.routineList().find((r) => r.id === 'starter');
  assert.equal(starter().agentId, boss); assert.equal(starter().text, 'Ask the Prompt engineer to write a prompt for a [business] poster background, then give it to the Image maker to make as a Pinterest pin');
  s.e.removeAgent(boss); assert.equal(starter(), undefined); const again = s.e.addPreset('boss'); assert.equal(starter().agentId, again);
  s.e.saveRoutine({ ...starter(), name: 'My poster' }); assert.deepEqual(s.e.routineList().map((r) => r.name), ['My poster']); assert.deepEqual(make(s.dir).e.routineList().map((r) => r.name), ['My poster']);
  const t = make(); t.e.addPreset('boss'); t.e.deleteRoutine('starter'); assert.equal(make(t.dir).e.routineList().length, 0);
});

test('work places: half a second to light up, two seconds lit at least, no flicker', () => {
  const { Presence } = require('../src/main/presence'), dt = 1 / 100, near = (a, b) => assert.ok(Math.abs(a - b) < 0.03, `${a} is not ${b}`);
  const go = (p, here, s) => { let low = 1, high = 0; for (let i = 0; i < Math.round(s / dt); i++) { const v = p.step(here, dt); low = Math.min(low, v); high = Math.max(high, v); } return { low, high }; };
  const p = new Presence(); assert.equal(go(p, false, 5).high, 0); // nobody there, no light
  go(p, true, 0.25); near(p.level, 0.5); go(p, true, 0.27); assert.equal(p.level, 1); assert.equal(go(p, true, 30).low, 1);
  go(p, false, 0.25); near(p.level, 0.5); go(p, false, 0.3); assert.equal(p.level, 0); assert.equal(go(p, false, 5).high, 0);
  const q = new Presence(); q.step(true, dt); go(q, false, 0.52); assert.equal(q.level, 1); assert.equal(go(q, false, 1.9).low, 1); go(q, false, 0.7); assert.equal(q.level, 0); // a very short visit
  const r = new Presence(); go(r, true, 3); let low = 1; for (let i = 0; i < 20; i++) low = Math.min(low, go(r, i % 2 === 1, 0.1).low); assert.ok(low > 0.75); // in and out quickly
  const slow = new Presence(); for (let i = 0; i < 40; i++) { const v = slow.step(i < 20, 0.1); assert.ok(v >= 0 && v <= 1); } assert.equal(slow.level, 0);
});

test('work places: only agents who have arrived count, and only a wait for an OK leads to the front desk', async () => {
  const { agentsAt } = require('../src/main/presence'), { stationForTool } = require('../src/main/engine'), at = (o) => ({ place: 'library', path: [], ...o });
  assert.equal(agentsAt([at()], 'library').length, 1); assert.equal(agentsAt([at({ path: [{}] })], 'library').length, 0); // on the way, or already leaving
  assert.equal(agentsAt([at({ place: 'pool' })], 'library').length, 0); assert.equal(agentsAt([at({ fixed: 'duck' })], 'library').length, 0); assert.equal(agentsAt(new Map([[1, at()], [2, at()]]).values(), 'library').length, 2);
  for (const tool of ['Read', 'Write', 'Bash', 'WebSearch', 'AnythingElse', 'mcp__resort__make_image']) assert.notEqual(stationForTool(tool), 'desk');
  const { e } = make(undefined, async ({ on }) => { await on.approve('Bash', { command: 'a' }, 'a'); return { text: 'ok' }; }), id = e.submit('web', 'x');
  await until(() => e.approvals.size === 1); assert.equal(e.stations.web.station, 'desk'); e.answer([...e.approvals.keys()][0], 'allow'); assert.notEqual(e.stations.web?.station, 'desk');
  await until(() => task(e, id).status === 'done'); assert.equal(e.stations.web, undefined);
});

/** An App builder whose real check_app and publish_app tools run against a stand-in for the source and GitHub. */
const builderAt = (play, dir) => {
  const { agentTools } = require('../src/main/agent-tools'), { statusOf } = require('../src/main/app-changes');
  const b = { changes: async () => [], check: async () => Buffer.from('x'), plan: async () => ({ version: '0.13.0', files: [], safety: [] }), publish: async () => {} };
  const r = make(dir, async (o) => {
    const tools = agentTools({ ...o, tool: (name, _about, _shape, fn) => ({ name, fn }), signal: o.controller.signal, builder: b }), use = (name, a = {}) => tools.find((t) => t.name === name).fn(a);
    await play({ use, b, on: o.on, cwd: o.cwd }); return { text: 'All done. Published in version 9.9.9 and installed!' };
  });
  r.e.setSettings({ mode: 'live' }); const id = r.e.active().find((a) => a.builder)?.id || r.e.addPreset('builder');
  const see = (version = '0.12.0') => { const c = r.e.changes[0], t = task(r.e, c.id); return statusOf(c, ['running', 'waiting'].includes(t?.status) ? t.status : undefined, version); };
  const say = async (d) => { await until(() => r.e.approvals.size === 1); r.e.answer([...r.e.approvals.keys()][0], d); };
  return { ...r, b, id, see, say, start: (p = 'Add a thing\nwith details') => r.e.submit(id, p), ended: () => until(() => r.e.changes[0].ended) };
};

test('app changes: Working, Needs my OK, Published in version X and Installed follow the real steps', async () => {
  let sent; const q = builderAt(async ({ use, b }) => { b.publish = () => new Promise((r) => { sent = r; }); await use('check_app'); await use('publish_app', { summary: 'New things' }); });
  q.start(); assert.equal(q.e.changes[0].title, 'Add a thing'); assert.equal(q.see().label, 'Working');
  await until(() => q.e.approvals.size); assert.equal(q.see().label, 'Needs my OK'); await q.say('allow'); await until(() => q.e.changes[0].step?.kind === 'check-passed');
  await until(() => q.e.approvals.size); assert.equal(q.see().label, 'Needs my OK'); await q.say('allow'); await until(() => sent); assert.equal(q.see().label, 'Working'); assert.equal(q.e.changes[0].version, undefined);
  sent(); await q.ended(); assert.deepEqual([q.see().label, q.see().update], ['Published in version 0.13.0', true]);
  for (const v of ['0.13.0', '0.13.1', '0.100.0', '1.0.0']) assert.deepEqual([q.see(v).label, q.see(v).update], ['Installed', false]);
  const f = make(q.dir).e; assert.deepEqual(f.changes, q.e.changes); f.removeAgent(q.id); assert.equal(make(q.dir).e.changes.length, 1); // saved, and it outlives the agent
});

test('app changes: Not published gives the reason, whatever the agent says', async () => {
  const cases = [
    [async () => {}, [], /No file was edited/],
    [async ({ on }) => { on.tool('Edit', { file_path: 'notes.md' }); }, [], /No file was edited/],
    [async ({ on }) => { on.tool('Edit', { file_path: 'app/src/a.js' }); }, [], /Files were changed, but no check/],
    [async ({ use }) => { await use('check_app'); }, ['deny'], /no to running the test copy/],
    [async ({ use, b }) => { b.check = async () => { throw new Error('The tests failed:\nlots of output'); }; await use('check_app'); }, ['allow'], /did not pass: The tests failed\.$/],
    [async ({ use }) => { await use('check_app'); }, ['allow'], /check passed, but publishing was never started/],
    [async ({ use }) => { await use('publish_app', { summary: 'New' }); }, ['deny'], /You said no to publishing/],
    [async ({ use, b }) => { b.plan = async () => { throw new Error('Run check_app first.'); }; await use('publish_app', { summary: 'New' }); }, [], /did not work: Run check_app first\.$/],
    [async ({ use, b }) => { b.publish = async () => { throw new Error('GitHub cannot be reached.'); }; await use('publish_app', { summary: 'New' }); }, ['allow'], /did not work: GitHub cannot be reached/],
    [async () => { throw new Error('No more credit'); }, [], /did not finish: No more credit/],
  ];
  for (const [play, answers, want] of cases) { const q = builderAt(play); q.start(); for (const a of answers) await q.say(a); await q.ended(); const s = q.see(); assert.equal(s.label, 'Not published'); assert.match(s.note, /^Ended without publishing\. /); assert.match(s.note, want); }
  const stop = builderAt(async ({ use }) => { await use('publish_app', { summary: 'New' }); }), id = stop.start(); await until(() => stop.e.approvals.size); stop.e.stop(id); await stop.ended(); assert.match(stop.see().note, /was stopped/);
  const p = builderAt(async () => {}); p.e.setSettings({ mode: 'practice' }); p.start(); await p.ended(); assert.match(p.see().note, /practice task/);
  p.e.submit('web', 'x'); assert.equal(p.e.changes.length, 1); // other agents are not listed
});

test('app changes: Unknown when there is no record, and after a restart nothing is guessed', async () => {
  const { statusOf, laterVersion, newer } = require('../src/main/app-changes'), file = (dir) => path.join(dir, 'd.json'), edit = (dir, fn) => { const d = JSON.parse(fs.readFileSync(file(dir), 'utf8')); fn(d); fs.writeFileSync(file(dir), JSON.stringify(d)); };
  const q = builderAt(async () => {}); q.start('Old work'); await q.ended(); q.start('Waiting'); await until(() => q.e.changes[0].ended && q.e.changes.length === 2); edit(q.dir, (d) => { delete d.changes; });
  const old = make(q.dir).e.changes; assert.deepEqual(old.map((c) => [c.title, statusOf(c, undefined, '1.0.0').label]).sort(), [['Old work', 'Unknown'], ['Waiting', 'Unknown']]);
  // Closed in the middle: of the work, and of the sending.
  const w = builderAt(() => new Promise(() => {})); w.start(); const a = make(w.dir).e.changes[0]; assert.match(statusOf(a, undefined, '0.12.0').note, /app closed before/); assert.equal(statusOf(a, undefined, '0.12.0').label, 'Not published');
  const s = builderAt(async ({ use, b }) => { b.publish = () => new Promise(() => {}); await use('publish_app', { summary: 'New' }); }); s.start(); await s.say('allow'); await until(() => s.e.changes[0].step?.kind === 'sending');
  const c = make(s.dir).e.changes[0]; assert.deepEqual([statusOf(c, undefined, '0.13.0').label, /0\.13\.0 was being sent/.test(statusOf(c, undefined, '0.13.0').note)], ['Unknown', true]);
  edit(q.dir, (d) => { d.changes = [null, { id: 1 }, { id: 'x', title: 'Fine', at: 5, version: 'soon' }]; }); assert.equal(make(q.dir).e.changes.find((x) => x.id === 'x').version, undefined); // damaged rows
  // Work left over can go out with a later task, and the panel says no more than that.
  const left = { id: 'l', endedAt: 5, edited: true }, out = { id: 'o', version: '0.13.0', publishedAt: 9, endedAt: 9 }; assert.equal(laterVersion([out, left], left), '0.13.0'); assert.equal(laterVersion([out, left], { ...left, endedAt: 10 }), null); assert.equal(laterVersion([out], { id: 'q', endedAt: 5 }), null);
  assert.ok(newer('0.10.0', '0.9.9')); assert.ok(!newer('0.9.0', '0.9.0')); assert.ok(!newer('x', '0.1.0'));
});

// What the SDK's final message looks like. The cost in it must never be kept.
const report = (n, more = {}) => ({ type: 'result', duration_ms: 1000 * n, total_cost_usd: 9.99, usage: { input_tokens: n, cache_creation_input_tokens: 2 * n, cache_read_input_tokens: 30 * n, output_tokens: 4 * n }, modelUsage: { 'claude-big': { inputTokens: 5000, outputTokens: 5000, costUSD: 9.99 } }, ...more });
const usageAt = (play, dir) => {
  const q = make(dir, async (o) => { o.on.model('claude-big'); await play(o); return { text: 'ok' }; }); q.e.setSettings({ mode: 'live', maxParallel: 4 });
  q.run = async (id, p = 'Do it') => { const t = task(q.e, q.e.submit(id, p)); await until(() => t.endedAt); return q.e.usage.find((r) => r.id === t.id); }; return q;
};

test('usage: reads tokens, cache and time from the final report, and no money', () => {
  const { addReport, summarize } = require('../src/main/usage'), read = (...all) => { const r = {}; for (const m of all) addReport(r, m); return r; };
  assert.deepEqual(read(report(10)), { tokens: { in: 10, write: 20, read: 300, out: 40 }, ms: 10000 });
  assert.deepEqual(read({ usage: { input_tokens: 5, cache_read_input_tokens: 7, output_tokens: 2 } }), { tokens: { in: 5, write: 0, read: 7, out: 2 } });
  for (const none of [undefined, {}, { usage: {} }, { usage: { input_tokens: 0, output_tokens: 0 } }, { usage: { input_tokens: 'x' }, duration_ms: -1 }]) assert.deepEqual(read(none), {});
  const twice = read(report(1), report(2)); assert.deepEqual(twice, { tokens: { in: 3, write: 6, read: 90, out: 12 }, ms: 3000 });
  const [t] = summarize([{ ...twice, id: 'a', agentId: 'web', name: 'Zara', title: 't', at: Date.now(), free: false, ended: 'done', endedAt: Date.now() }], 1).claude.tasks; assert.deepEqual([t.in, t.cached, t.out], [9, 90, 12]); // text put into the cache was new, text read from it was not
});

test('usage: failed, stopped and cut off tasks are kept, with not known when nothing was reported; practice is left out', async () => {
  const { summarize } = require('../src/main/usage'); let end = 'done';
  const q = usageAt(async ({ on, controller }) => { if (end === 'hang' || end === 'stop') return new Promise((_, no) => controller.signal.addEventListener('abort', () => no(new Error('stopped')))); if (end !== 'silent') on.usage(report(1)); if (end !== 'done') throw new Error('boom'); });
  const done = await q.run('web'); assert.deepEqual([done.ended, done.ms, done.tokens.out], ['done', 1000, 4]);
  end = 'failed'; const failed = await q.run('posts'); assert.deepEqual([failed.ended, failed.tokens.out], ['failed', 4]);
  end = 'silent'; const silent = await q.run('research'); assert.deepEqual([silent.ended, silent.tokens, silent.ms, silent.model], ['failed', undefined, undefined, 'claude-big']);
  end = 'stop'; const id = q.e.submit('web', 'x'); await until(() => q.e.usage.length === 4); assert.equal(summarize(q.e.usage, 1).claude.total.tasks, 3); q.e.stop(id); await until(() => q.e.usage[0].ended); assert.deepEqual([q.e.usage[0].ended, q.e.usage[0].tokens], ['stopped', undefined]);
  q.e.stop(q.e.submit('web', 'never', [], true)); assert.equal(q.e.usage.length, 4); // it never started
  end = 'done'; q.e.setSettings({ mode: 'practice' }); q.e.submit('web', 'pretend'); await until(() => !q.e.busy()); assert.equal(q.e.usage.length, 4);
  const { total } = summarize(q.e.snapshot().usage, 1).claude; assert.deepEqual(total, { tasks: 4, unknown: 2, in: 6, cached: 60, out: 8 });
  // The app closes while one is working.
  end = 'hang'; q.e.setSettings({ mode: 'live' }); q.e.submit('helper', 'cut'); await until(() => q.e.usage.length === 5); q.e.close(); const saved = fs.readFileSync(path.join(q.dir, 'd.json'), 'utf8'); assert.doesNotMatch(saved, /cost|usd|9\.99/i);
  const f = make(q.dir).e; assert.equal(f.usage.length, 5); assert.equal(f.usage[0].ended, 'interrupted'); assert.deepEqual(f.usage.at(-1), done); f.close();
  // Real tasks from before there was a record are listed without numbers.
  const d = JSON.parse(saved); delete d.usage; fs.writeFileSync(path.join(q.dir, 'd.json'), JSON.stringify(d)); const old = make(q.dir).e; assert.equal(old.usage.length, 5); assert.ok(old.usage.every((r) => !r.tokens && r.ended)); old.close();
});

test('usage: a job from the Instructor counts once, under the agent that did it, also after that agent is removed', async () => {
  const { summarize } = require('../src/main/usage');
  const q = usageAt(async ({ agent, on }) => { if (agent.lead) await on.handOut([{ agent: 'Iris', task: 'one' }, { agent: 'Leo', task: 'two' }]); on.usage(report(agent.lead ? 1 : 100)); });
  const boss = named(q.e, 'boss', 'Adam'), iris = named(q.e, 'prompts', 'Iris'); q.e.setBrain('helper', { provider: 'zai', model: 'glm-4.7-flash' }); await q.run(boss); await q.run(iris, 'my own');
  const see = () => summarize(q.e.usage, 7), { claude, free } = see(); const of = (g, id) => g.agents.find((a) => a.agentId === id);
  assert.deepEqual([of(claude, boss).tasks, of(claude, boss).in, of(claude, iris).tasks, of(claude, iris).in], [1, 3, 2, 600]); assert.deepEqual([claude.total.tasks, claude.total.in], [3, 603]);
  assert.deepEqual([free.total.tasks, free.total.in, free.agents.map((a) => a.agentId)], [1, 300, ['helper']]); assert.equal(claude.tasks.find((t) => t.title === 'one').by, 'Adam'); assert.equal(claude.tasks.find((t) => t.agentId === boss).gave, true);
  q.e.removeAgent(iris); assert.equal(see().claude.total.in, 603); assert.equal(of(see().claude, iris).name, 'Iris'); q.e.close();
});

test('usage: today starts at midnight, 7 days include today, and old records go after a month', () => {
  const { summarize, trim, cleanUsage } = require('../src/main/usage'), now = new Date(2026, 2, 10, 9, 0).getTime(), at = (...a) => new Date(2026, 2, ...a).getTime();
  const r = (id, endedAt, more) => ({ id, agentId: 'web', name: 'Zara', title: id, at: endedAt - 5, free: false, ended: 'done', endedAt, tokens: { in: 1, write: 0, read: 0, out: 1 }, ...more }), list = [r('a', at(10, 0, 0)), r('b', at(9, 23, 59)), r('c', at(4, 0, 0)), r('d', at(3, 23, 59)), r('night', at(10, 1), { at: at(9, 22) })];
  const ids = (days) => summarize(list, days, now).claude.tasks.map((t) => t.id).sort(); assert.deepEqual(ids(1), ['a', 'night']); assert.deepEqual(ids(7), ['a', 'b', 'c', 'night']);
  assert.deepEqual(trim([r('new', now), r('old', now - 32 * 864e5)], now).map((x) => x.id), ['new']); assert.equal(cleanUsage({ id: 'x' }), null); assert.equal(cleanUsage({ ...r('x', now), tokens: 'broken' }).tokens, undefined);
});

/** The website agent with its real find_files and use_files tools, and files that other agents made earlier. */
const siteAt = (put = {}) => {
  const { agentTools } = require('../src/main/agent-tools'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-site-')), w = path.join(dir, 'w'); let play;
  const write = (f, text = f) => { fs.mkdirSync(path.dirname(path.join(w, f)), { recursive: true }); fs.writeFileSync(path.join(w, f), text); }; for (const [f, t] of Object.entries(put)) write(f, t);
  const open = () => make(dir, async (o) => {
    const tools = agentTools({ ...o, tool: (name, _about, _shape, fn) => ({ name, fn }), signal: o.controller.signal }), use = async (name, a = {}) => (await tools.find((t) => t.name === name).fn(a)).content[0].text;
    const code = async (name) => new RegExp(`\\[([0-9a-f]{8})\\] ${name.replace(/\./g, '\\.')} `).exec(await use('find_files', { text: name }))?.[1];
    const want = async (folder, ...names) => use('use_files', { folder, files: await Promise.all(names.map(async (n) => ({ code: await code(n), why: `For ${n}` }))) });
    await play({ ...o, use, code, want, names: tools.map((t) => t.name) }); return { text: 'ok' };
  }).e;
  const s = { dir, w, write, e: open(), again: () => { s.e.close(); s.e = open(); return s.e; }, read: (f) => fs.readFileSync(path.join(w, f), 'utf8'), has: (f) => fs.existsSync(path.join(w, f)) };
  s.ask = async () => { await until(() => s.e.approvals.size === 1); return [...s.e.approvals.values()][0]; };
  s.pick = async (...names) => { const a = await s.ask(); s.e.answer(a.id, names.length ? 'allow' : 'deny', a.ask.files.filter((f) => names.includes(f.name)).map((f) => f.key)); return a; };
  s.run = async (fn, answers = async () => {}, id = 'web') => { play = fn; const t = task(s.e, s.e.submit(id, 'Build a site')); await answers(); await until(() => t.endedAt); assert.equal(t.status, 'done', t.error); return t; };
  return s;
};

test('bin files: search gives names and facts, never paths or contents, skips deleted files, and is only for the website agent', async () => {
  const s = siteAt({ 'posts/launch/hero.png': 'SECRET PIXELS', 'research/menu.pdf': 'SECRET WORDS', 'research/gone.png': 'x' }); let out;
  s.e.bins.record({ id: 'posts', name: 'Rio' }, []); s.write('posts/new.png', 'n'); s.e.bins.record(s.e.agent('posts'), ['new.png'], { title: 'Pictures for the tea shop' }); fs.unlinkSync(path.join(s.w, 'research/gone.png')); s.e.rename('posts', 'Omar');
  await s.run(async ({ use }) => { out = [await use('find_files'), await use('find_files', { type: 'documents' }), await use('find_files', { text: 'tea shop' }), await use('find_files', { text: 'gone' }), await use('find_files', { text: 'zebra' })]; });
  assert.match(out[0], /^\[[0-9a-f]{8}\] hero\.png \| picture \| 13 bytes \| \d+ \w+ \d{4} \| made by Omar$/m); assert.equal(out[0].split('\n').length, 3); for (const t of out) assert.doesNotMatch(t, /SECRET|launch|posts\/|gone|[\\/]/);
  assert.match(out[1], /^\[\w+\] menu\.pdf \| document/); assert.match(out[2], /new\.png .*task: Pictures for the tea shop$/); assert.match(out[3], /No file/); assert.match(out[4], /No file/); assert.equal(s.e.approvals.size, 0);
  s.e.rename('web', 'Somebody else'); const seen = {}; for (const id of ['web', 'posts', s.e.addAgent({ name: 'Zara', job: 'Website builder', role: 'You make small websites.', color: '#5fa8e0', hat: 'cap' })]) await s.run(async ({ names }) => { seen[id] = names.includes('find_files') && names.includes('use_files'); }, undefined, id);
  assert.deepEqual(Object.values(seen), [true, false, false]); s.e.close();
});

test('bin files: approve, untick, and the copies are not listed again, also after a restart', async () => {
  const s = siteAt({ 'posts/Hero Bild!.PNG': 'a', 'research/menu.pdf': 'b', 'helper/clip.mp4': 'c' }); let said, twice;
  const counts = s.e.bins.counts(), before = ['posts/Hero Bild!.PNG', 'research/menu.pdf', 'helper/clip.mp4'].map((f) => [f, s.read(f), fs.statSync(path.join(s.w, f)).mtimeMs]);
  const t = await s.run(async ({ want, on, cwd }) => {
    fs.mkdirSync(path.join(cwd, 'cafe')); fs.writeFileSync(path.join(cwd, 'cafe/index.html'), '<p>'); said = await want('cafe', 'Hero Bild!.PNG', 'menu.pdf', 'clip.mp4'); twice = await want('cafe', 'menu.pdf', 'Hero Bild!.PNG');
  }, async () => {
    const a = await s.ask(); assert.equal(s.e.stations.web.station, 'desk'); assert.equal(s.has('web/cafe/assets'), false); assert.deepEqual(a.ask.files.map((f) => [f.name, f.type, f.size, f.why, f.heavy]), [['Hero Bild!.PNG', 'picture', 1, 'For Hero Bild!.PNG', false], ['menu.pdf', 'document', 1, 'For menu.pdf', false], ['clip.mp4', 'video', 1, 'For clip.mp4', false]]);
    s.e.answer(a.id, 'allow', [a.ask.files[0].key, a.ask.files[2].key, 'made-up', '../../d.json']); await until(() => s.e.carries.length);
  });
  assert.deepEqual(fs.readdirSync(path.join(s.w, 'web/cafe/assets')).sort(), ['clip.mp4', 'hero-bild.png']); assert.equal(s.read('web/cafe/assets/hero-bild.png'), 'a');
  assert.match(said, /<img src="assets\/hero-bild\.png" alt=/); assert.match(said, /<video src="assets\/clip\.mp4" controls/); assert.doesNotMatch(said, /autoplay/); assert.match(said, /said no to: menu\.pdf/);
  assert.match(twice, /said no to: menu\.pdf/); assert.match(twice, /assets\/hero-bild\.png/); // neither is asked again
  assert.deepEqual(t.used.map((u) => u.name), ['Hero Bild!.PNG', 'clip.mp4']); assert.deepEqual(t.files.map((f) => f.split(path.sep).join('/')), ['cafe/index.html']); assert.deepEqual(s.e.carries, [{ n: 1, agentId: 'web', bin: 'pictures' }]);
  for (const [f, text, at] of before) { assert.equal(s.read(f), text); assert.equal(fs.statSync(path.join(s.w, f)).mtimeMs, at); }
  assert.deepEqual(s.e.bins.counts(), { ...counts, websites: 1 }); assert.deepEqual(s.again().bins.counts(), { ...counts, websites: 1 }); s.e.close();
});

test('bin files: Use none copies nothing and is not asked again in that task, and no other OK covers it', async () => {
  const s = siteAt({ 'posts/a.png': 'a' }), said = [];
  const t = await s.run(async ({ want, on }) => { await on.approve('Bash', { command: 'x' }, 'x'); said.push(await want('site', 'a.png'), await want('site', 'a.png'), await want('other', 'a.png')); }, async () => { s.e.answer((await s.ask()).id, 'allow-task'); const a = await s.ask(); assert.equal(a.tool, 'use-bin-files'); await s.pick(); });
  for (const x of said) assert.match(x, /said no to: a\.png\. Go on without/); assert.equal(s.has('web/site'), false); assert.equal(t.used, undefined); assert.equal(s.e.carries.length, 0);
  // A new task may ask again, and even "for this task" covers one list only. A yes without ticks is a no.
  s.write('posts/b.png', 'b'); s.e.bins.record(s.e.agent('posts'), ['b.png']);
  await s.run(async ({ want }) => { await want('site', 'a.png'); said.push(await want('site', 'b.png')); }, async () => { let a = await s.ask(); s.e.answer(a.id, 'allow-task', [a.ask.files[0].key]); await until(() => s.e.approvals.size === 1 && ![...s.e.approvals.keys()].includes(a.id)); a = await s.ask(); s.e.answer(a.id, 'allow'); });
  assert.match(said[3], /said no to: b\.png/); assert.deepEqual(fs.readdirSync(path.join(s.w, 'web/site/assets')), ['a.png']); s.e.close();
});

test('bin files: the same name never replaces another file, and names are made safe', async () => {
  const { safeName } = require('../src/main/site-files'), doc = { one: 'document' }, n = (x) => { const r = safeName(x, doc); return r.stem + r.ext; };
  assert.deepEqual(['Über uns (1).PDF', 'قائمة.pdf', 'CON.txt', '..%2F..x.pdf', 'a"><script>.pdf', 'no ending'].map(n), ['uber-uns-1.pdf', 'document.pdf', 'file-con.txt', '2f-x.pdf', 'a-script.pdf', 'no-ending']);
  const s = siteAt({ 'posts/logo.png': 'one', 'research/logo.png': 'two', 'helper/x/logo.png': 'three', 'web/site/assets/logo.png': 'mine' }); let said;
  await s.run(async ({ use }) => { const codes = [...(await use('find_files', { text: 'logo.png' })).matchAll(/\[(\w{8})\].*made by (\w+)/g)].filter((m) => m[2] !== 'Zara').map((m) => m[1]); assert.equal(codes.length, 3); said = await use('use_files', { folder: 'site', files: [...codes, codes[0]].map((code) => ({ code, why: 'logo' })) }); }, () => s.pick('logo.png'));
  assert.equal(s.read('web/site/assets/logo.png'), 'mine'); assert.deepEqual(['-2', '-3', '-4'].map((x) => s.read(`web/site/assets/logo${x}.png`)).sort(), ['one', 'three', 'two']); assert.equal((said.match(/<img/g) || []).length, 3);
  await s.run(async ({ use, want }) => { said = await want('site', 'logo.png'); }, () => s.pick('logo.png')); assert.equal(fs.readdirSync(path.join(s.w, 'web/site/assets')).length, 4); s.e.close(); // the same file again is not copied twice
});

test('bin files: only files in the bins, only into the website, and only as the user saw them', async () => {
  const s = siteAt({ 'posts/a.png': 'a', 'posts/b.png': 'b', 'posts/c.png': 'c' }), out = []; fs.writeFileSync(path.join(s.dir, 'secret.png'), 's');
  s.e.bins.items.set('posts/../../secret.png', { agentId: 'posts', rel: '../../secret.png', name: 'Rio', at: 1, size: 1 }); // a record that was tampered with
  await s.run(async ({ use, code }) => {
    out.push(await use('find_files', { text: 'secret' })); const evil = require('crypto').createHash('sha256').update('posts/../../secret.png').digest('hex').slice(0, 8), a = await code('a.png');
    for (const c of [evil, path.join(s.dir, 'secret.png'), '../../secret.png', 'posts/a.png', '']) out.push(await use('use_files', { folder: 'site', files: [{ code: c, why: 'why' }] }));
    for (const folder of ['..', '../posts', s.dir, '.claude', 'site/.git/x']) out.push(await use('use_files', { folder, files: [{ code: a, why: 'why' }] }));
  });
  assert.match(out[0], /No file/); for (const x of out.slice(1, 6)) assert.match(x, /^Not in the bins any more/); for (const x of out.slice(6)) assert.match(x, /must be inside your own folder/); assert.equal(s.has('web/site'), false); assert.equal(s.has('posts/assets'), false);
  // Changed or deleted while the question was open.
  await s.run(async ({ want }) => { out.push(await want('site', 'a.png', 'b.png', 'c.png')); }, async () => { await s.ask(); s.write('posts/a.png', 'swapped'); fs.unlinkSync(path.join(s.w, 'posts/b.png')); await s.pick('a.png', 'b.png', 'c.png'); });
  assert.deepEqual(fs.readdirSync(path.join(s.w, 'web/site/assets')), ['c.png']); assert.match(out.at(-1), /a\.png \(it changed/); s.e.close();
});

test('bin files: warnings for large files, and for documents on a free model', async () => {
  const s = siteAt({ 'posts/big.png': '', 'posts/fine.png': '', 'posts/big.mp4': '', 'posts/fine.mp4': '', 'posts/menu.pdf': 'm' }), size = (f, n) => fs.truncateSync(path.join(s.w, 'posts', f), n);
  size('big.png', 2000001); size('fine.png', 2000000); size('big.mp4', 25000001); size('fine.mp4', 25000000); let said, a; const all = ['big.png', 'fine.png', 'big.mp4', 'fine.mp4', 'menu.pdf'];
  await s.run(async ({ want }) => { said = await want('site', ...all); }, async () => { a = await s.pick('big.png'); }); assert.deepEqual(a.ask.files.map((f) => f.heavy), [true, false, true, false, false]); assert.equal(a.ask.warn, ''); assert.match(said, /big\.png.*2\.0 MB, slow to load/);
  s.e.setBrain('web', { provider: 'zai', model: 'glm-4.7-flash' });
  await s.run(async ({ want }) => { await want('site', 'menu.pdf'); await want('site', 'fine.png'); }, async () => { a = await s.pick(); assert.match(a.ask.warn, /free model.*may keep any document text/); await until(() => [...s.e.approvals.keys()].some((k) => k !== a.id)); assert.equal((await s.pick()).ask.warn, ''); }); s.e.close();
});

test('website preview: pictures and videos beside a page are served, links are reported, and it stays boxed in', async () => {
  const { serve } = require('../src/main/file-scheme'), s = siteAt({ 'web/site/index.html': '<img src="assets/a.png">', 'web/site/assets/a.png': 'pic', 'web/site/assets/v.mp4': '0123456789' });
  const get = (u, headers) => serve(new Request(`http://web/${u}`, { headers }), { workspace: s.w, small: async () => null }), page = await get('site/index.html'), html = await page.text();
  assert.equal(page.headers.get('content-security-policy'), 'sandbox allow-scripts; connect-src https: wss: data: blob:'); assert.equal(Number(page.headers.get('content-length')), html.length); assert.ok(html.startsWith('<img src="assets/a.png">')); assert.match(html, /postMessage\(\{resortLink/); assert.equal(s.read('web/site/index.html'), '<img src="assets/a.png">');
  assert.equal((await get('site/assets/a.png')).headers.get('content-type'), 'image/png'); const v = await get('site/assets/v.mp4', { range: 'bytes=0-3' }); assert.deepEqual([v.status, v.headers.get('content-type'), await v.text()], [206, 'video/mp4', '0123']); s.e.close();
});

/** The real island code without a screen: just the chairs and the people on them. */
let islandCode;
const islandWith = (n) => {
  if (!islandCode) {
    const { outputFiles } = require('esbuild').buildSync({ stdin: { contents: "export { World } from './src/renderer/world.js'; export * as THREE from 'three';", resolveDir: path.join(__dirname, '..') }, bundle: true, format: 'cjs', platform: 'node', write: false, logLevel: 'silent' });
    const mod = { exports: {} }; new Function('module', 'exports', 'require', outputFiles[0].text)(mod, mod.exports, require); islandCode = mod.exports;
  }
  const { World, THREE } = islandCode, w = Object.create(World.prototype), hats = ['none', 'hardhat', 'beret', 'explorer', 'cap', 'crown', 'headset'];
  Object.assign(w, { scene: new THREE.Scene(), people: new Map(), still: false });
  for (let i = 0; i < n; i++) w.add({ id: `a${i}`, color: '#5fa8e0', skin: '#c98d62', hair: '#2b1d1a', hat: hats[i % hats.length] });
  const people = [...w.people.values()]; let t = 0;
  const run = (seconds, each = () => {}) => { for (let i = 0; i < seconds * 60; i++) { t += 1 / 60; for (const p of people) w._person(p, 1 / 60, t); each(); } };
  /** Every corner of a shape, seen from a part of the chair: y is the height over the middle of that part. */
  const seen = (o, part) => { o.updateWorldMatrix(true, true); part.updateWorldMatrix(true, false); const out = []; o.traverse((x) => { const at = x.visible && x.geometry?.attributes.position; if (at) for (let i = 0; i < at.count; i++) out.push(part.worldToLocal(new THREE.Vector3().fromBufferAttribute(at, i).applyMatrix4(x.matrixWorld))); }); return out; };
  const over = (o, part) => { const { width, height, depth } = part.geometry.parameters; return Math.min(...seen(o, part).filter((v) => Math.abs(v.x) < width / 2 && Math.abs(v.z) < depth / 2).map((v) => v.y - height / 2)); };
  const gaps = (p) => { const [seat, back] = p.chair[0].children, [torso] = p.m.body.children, r = (n) => Math.round(n * 1000) / 1000; return { hips: r(over(torso, seat)), back: r(over(torso, back)), heelL: r(over(p.m.legL.children[1], seat)), heelR: r(over(p.m.legR.children[1], seat)), calves: r(Math.min(over(p.m.legL.children[0], seat), over(p.m.legR.children[0], seat))) }; };
  return { w, THREE, people, run, seen, gaps };
};

test('chairs: hips, back and heels touch the chair on all 24, whatever the idle movement, and hats stay clear', () => {
  const { people, run, seen, gaps } = islandWith(24); assert.equal(new Set(people.map((p) => p.seat)).size, 24);
  const check = () => { for (const p of people) { const g = gaps(p); for (const [part, gap] of Object.entries(g)) assert.ok(gap <= 0.03 && gap >= -0.02, `chair ${p.seat}, ${part}: ${JSON.stringify(g)}`); } };
  run(2); check(); for (let i = 0; i < 6; i++) { run(0.7); check(); }
  for (const p of people) {
    const [seat, back] = p.chair[0].children, inside = (v, { width, height, depth }) => Math.abs(v.x) < width / 2 && Math.abs(v.z) < depth / 2 && Math.abs(v.y) < height / 2 - 0.02;
    assert.ok(Math.abs(p.m.body.rotation.x - (back.rotation.x - Math.PI / 2)) < 0.01, 'the back leans like the backrest');
    for (const part of [seat, back]) assert.ok(!seen(p.m.body, part).some((v) => inside(v, part.geometry.parameters)), `someone sinks into chair ${p.seat}`);
    assert.ok(!seen(p.m.head, back).some((v) => inside(v, { ...back.geometry.parameters, height: 0.18 })), 'the head and hat stay clear of the backrest');
    assert.ok(seen(p.m.head, p.chair[1]).every((v) => Math.hypot(v.x, v.z) > 0.15), 'the hat stays clear of the pole');
  }
});

test('chairs: sitting down and standing up is smooth, and with fewer animations people are straight in the pose', () => {
  const { w, THREE, people: [p, lawn], run, seen, gaps } = islandWith(13); const last = w.people.get('a12'); assert.ok(lawn && last.sit.turn, 'the 13th sits on the lawn'); run(0.1); assert.ok(gaps(p).hips <= 0.03, 'in the pose from the first moment');
  for (const who of [p, last]) {
    const hip = () => { who.m.root.updateWorldMatrix(true, true); return new THREE.Vector3(0, 0.74, 0).applyMatrix4(who.m.body.matrixWorld); }, seat = who.chair[0].children[0], { width, height, depth } = seat.geometry.parameters;
    let was = hip(), jump = 0, sunk = 0, lean = who.m.body.rotation.x, turn = 0, where = '';
    const watch = () => { const now = hip(); jump = Math.max(jump, now.distanceTo(was)); was = now; turn = Math.max(turn, Math.abs(who.m.body.rotation.x - lean)); lean = who.m.body.rotation.x; if (who.lie) /* the walk past the chair is not part of this */ for (const leg of [who.m.legL, who.m.legR]) for (const v of seen(leg, seat)) if (Math.abs(v.x) < width / 2 && Math.abs(v.z) < depth / 2 && v.y > -height / 2 && height / 2 - v.y > sunk) { sunk = height / 2 - v.y; where = `lie ${who.lie.toFixed(4)}, heading ${who.heading}`; } };
    run(1, watch); w.go(who.id, 'library'); run(12, watch); assert.equal(who.place, 'library'); assert.ok(Math.abs(who.m.body.position.y) < 0.02 && Math.abs(who.m.body.rotation.x) < 0.02, 'stands upright again');
    w.go(who.id, 'pool'); run(14, watch); assert.equal(who.place, 'pool'); assert.ok(gaps(who).hips <= 0.03);
    assert.ok(jump < 0.16, `a jump of ${jump}`); assert.ok(turn < 0.12, `a sudden lean of ${turn}`); assert.ok(sunk < 0.05, `legs go ${sunk} into the seat on the way (${where})`);
  }
  w.still = true; w.go(p.id, 'library'); run(12); w.go(p.id, 'pool'); let first = null; run(14, () => { if (!first && p.place === 'pool' && !p.path.length) first = gaps(p); }); assert.ok(first && Object.values(first).every((g) => g <= 0.03 && g >= -0.02), JSON.stringify(first));
});

test('one OK for publishing covers one time only, and the planner gets facts without its own tasks', async () => {
  const fs = require('fs'), os = require('os'), path = require('path'), { Engine } = require('../src/main/engine'), { islandFacts } = require('../src/main/island-facts');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-once-')); let asked = 0;
  const e = new Engine({ agents: require('../src/main/agents'), dataFile: path.join(dir, 'd.json'), workspace: path.join(dir, 'w'), runners: { live: async ({ on }) => { for (let i = 0; i < 2; i++) await on.approve('publish-app', {}, 'x', { once: true, title: 'Publish?' }); return { text: 'ok' }; } } });
  e.setSettings({ mode: 'live' }); e.on('approval', () => { asked++; setImmediate(() => e.answer([...e.approvals.keys()][0], 'allow-task')); });
  const id = e.submit('web', 'make a pink page'), t = e.tasks.find((x) => x.id === id); while (t.status !== 'done') await new Promise((r) => setTimeout(r, 5));
  assert.equal(asked, 2);
  const facts = islandFacts(e, { version: '1.2.3', docs: [['Notes', '# Hi']] }, 'none'); assert.match(facts, /Version 1\.2\.3/); assert.match(facts, /1 real tasks, 0 failed/); assert.match(facts, /pink page/); assert.doesNotMatch(islandFacts(e, { version: '1' }, 'web'), /pink page/);
  const b = e.addPreset('builder'); assert.throws(() => e.setBrain(b, { provider: 'zai', model: 'glm-4.7-flash' }), /only with Claude/);
  e.close();
});

test('departments: everyone lands somewhere sensible, moves are kept, and only empty ones can go', async () => {
  const fs = require('fs'), os = require('os'), path = require('path'), { Engine } = require('../src/main/engine'), { PRESETS } = require('../src/main/custom'), D = require('../src/main/departments');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-dept-')), open = () => new Engine({ agents: require('../src/main/agents'), dataFile: path.join(dir, 'd.json'), workspace: path.join(dir, 'w'), runners: { practice: async () => ({ text: 'ok' }) } });
  let e = open(); const of = (id) => e.snapshot().agents.find((a) => a.id === id).dept;
  assert.deepEqual(['web', 'posts', 'research', 'helper'].map(of), ['build', 'studio', 'ideas', 'office']);
  for (const id of Object.keys(PRESETS)) assert.ok(D.DEPARTMENTS.some((d) => d.id === D.departmentOf({ id: 'x', preset: id, job: '' }, {}, D.DEPARTMENTS)));
  const mk = (job, dept) => e.addAgent({ name: job, job, role: 'You do this job well.', hat: 'cap', color: '#6fbf73', dept }, { provider: 'claude' });
  assert.equal(of(mk('Logo designer')), 'studio'); assert.equal(of(mk('Maths tutor', 'sales')), 'sales'); assert.throws(() => mk('Nobody', 'gone'), /gone/); assert.ok(!e.agents.some((a) => a.job === 'Nobody'));
  const id = e.addDepartment(); e.renameDepartment(id, '  Shop  floor '); e.setDepartment('web', id); assert.equal(of('web'), id);
  assert.throws(() => e.renameDepartment(id, 'sales'), /already/); assert.throws(() => e.renameDepartment(id, ' '), /name/); assert.throws(() => e.setDepartment('web', 'nope'), /gone/); assert.throws(() => e.removeDepartment(id), /Move its agents/);
  assert.equal(e._team().find((a) => a.name === 'Zara').dept, 'Shop floor');
  e.close(); e = open(); assert.equal(of('web'), id); assert.equal(e.departments.find((d) => d.id === id).name, 'Shop floor');
  e.setDepartment('web', 'build'); e.removeDepartment(id); assert.ok(!e.departments.some((d) => d.id === id));
  e.setDepartment('web', 'sales'); e.setDepartment('research', 'sales'); e.removeDepartment('build'); assert.equal(of('web'), 'sales'); // a type whose own department is gone
  while (e.snapshot().canAddDepartment) e.addDepartment(); assert.throws(() => e.addDepartment(), /at most/);
  const lead = e.addPreset('boss'), t = { id: 't', agentId: lead, log: [], mode: 'practice' }; assert.match(await e._handOut(t, [{ agent: 'Sales department', task: 'x' }], new AbortController().signal), /is a department.*Zara/s);
  e.close();
});

test('seating: departments sit together, nobody loses a chair, and a big one is split only when it must be', () => {
  const { seatPlan } = require('../src/main/departments');
  const look = (sizes) => { const p = seatPlan(sizes), used = new Set(), got = sizes.map(() => 0); for (const g of p) { assert.equal(g.first, got[g.team]); got[g.team] += g.size; for (let i = 0; i < g.size; i++) { const k = g.row + (g.from + i); assert.ok(g.from + i < 12 && !used.has(k), k); used.add(k); } } assert.deepEqual(got, sizes); return p; };
  assert.equal(look([1, 1, 1, 1]).every((g) => g.row === 'pool'), true); assert.deepEqual(look([]), []);
  assert.equal(look([2, 4, 4, 3, 4, 2]).length, 6); assert.equal(look([12, 12]).length, 2); assert.equal(look([24]).length, 2); assert.equal(look([9, 9, 6]).length, 4); assert.equal(look([0, 5, 0, 7]).length, 2);
  assert.ok(look([2, 4, 4, 4, 4, 1]) && seatPlan([2, 4, 4, 4, 4, 1], ['lawn', 'pool', 'pool', 'lawn', 'pool', 'lawn']).find((g) => g.team === 3).row === 'lawn'); // one move does not send others across the island
  let n = 1; for (let i = 0; i < 400; i++) { const s = []; let left = 24; for (let k = 0; k < 10; k++) { n = (n * 16807) % 2147483647; const x = Math.min(left, n % 7); s.push(x); left -= x; } look(s); }
});

test('changing chairs: a resting agent is moved, a working one stays at work and goes to the new chair later', () => {
  const { w, people, run } = islandWith(6), ids = people.map((p) => p.id), at = (p) => p.m.root.position, near = (p, v) => Math.hypot(at(p).x - v.x, at(p).z - v.z);
  const teams = (a, b) => w.seat([{ id: 'one', color: '#ff0000', agents: a }, { id: 'two', color: '#00ff00', agents: b }]);
  run(0.1); w.go(ids[0], 'library'); run(20); w.go(ids[1], 'desk'); run(1); // one at work, one walking
  const before = at(people[0]).clone(); teams([ids[3], ids[0], ids[1]], [ids[2], ids[4], ids[5]]); assert.ok(near(people[0], before) < 0.01);
  for (const i of [2, 3, 4, 5]) assert.ok(near(people[i], people[i].chairAt) < 0.01);
  w.go(ids[0], 'pool'); run(3); teams([ids[0]], ids.slice(1)); w.go(ids[1], 'pool'); run(40);
  for (const p of people) { assert.ok(near(p, p.chairAt) < 0.05, p.id); assert.equal(p.place, 'pool'); } assert.equal(new Set(people.map((p) => p.seat)).size, 6); assert.equal(w.areas.length, 2);
});

test('OpenRouter: a busy model is not called your own limit', () => {
  const { PROVIDERS } = require('../src/main/providers'), say = (t) => PROVIDERS.openrouter.error(t);
  assert.match(say('API Error: Request rejected (429) · Provider returned error'), /model is busy.*not your own limit/);
  assert.match(say('429 {"error":{"message":"Provider returned error","metadata":{"raw":"x:free is temporarily rate-limited upstream"}}}'), /busy/);
  assert.match(say('API Error: 529 overloaded_error'), /busy/);
  assert.match(say('API Error: 429 Rate limit exceeded: free-models-per-day. Add 10 credits'), /today are used up.*start again at .*\d/);
  assert.match(say('429 Rate limit exceeded: free-models-per-min'), /one minute/);
  const plain = say('API Error: 429 Rate limit exceeded'); assert.match(plain, /may be used up/); assert.doesNotMatch(plain, /busy/);
  assert.match(say('401 invalid api key'), /did not accept the key/); assert.equal(say('something else'), null);
});

test('right-click: the menu fits the spot, and is empty where there is nothing to do', () => {
  const { menuFor } = require('../src/main/right-click'), names = (p, ...more) => menuFor({ editFlags: {}, selectionText: '', mediaType: 'none', dictionarySuggestions: [], ...p }, {}, ...more).map((i) => i.label || '-');
  const flags = { canCut: false, canCopy: false, canPaste: true };
  assert.deepEqual(names({ isEditable: true, editFlags: flags }), ['Undo', 'Redo', '-', 'Cut', 'Copy', 'Paste', 'Select all']);
  assert.equal(menuFor({ isEditable: true, editFlags: flags, dictionarySuggestions: [] }, {}).find((i) => i.label === 'Copy').enabled, false);
  assert.deepEqual(names({ isEditable: true, misspelledWord: 'laptp', dictionarySuggestions: ['laptop'] }).slice(0, 2), ['laptop', '-']);
  assert.deepEqual(names({ selectionText: 'hi' }, 'whole'), ['Copy']); assert.deepEqual(names({}, 'whole'), ['Copy all of this text']); assert.deepEqual(names({}), []);
  assert.deepEqual(names({ mediaType: 'image', hasImageContents: true }), ['Copy picture']);
});
