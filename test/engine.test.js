'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { Engine } = require('../src/main/engine');
const { createPracticeRunner } = require('../src/main/practice-runner');
const { autoAllowed } = require('../src/main/claude-runner');
const agents = require('../src/main/agents');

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
  const a = e.submit('web', 'x'), b = e.submit('web', 'y');
  await until(() => task(e, b).status === 'done');
  assert.equal(task(e, a).status, 'failed'); assert.equal(task(e, a).error, 'boom');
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
  assert.deepEqual(e.agent('helper').brain, { provider: 'openrouter', model: 'openrouter/free' });
  assert.deepEqual(e.agent('web').brain, { provider: 'claude' });
  assert.throws(() => e.setBrain('helper', { provider: 'openrouter', model: 'openai/gpt-5' }), /Only free/);
  assert.throws(() => e.setBrain('helper', { provider: 'openrouter', model: 'a/b:free/../../x' }), /Only free/);
  assert.throws(() => e.setBrain('research', { provider: 'openrouter', model: 'openrouter/free' }), /web search/);
  e.setBrain('posts', { provider: 'openrouter', model: 'qwen/qwen3-coder:free' });
  const { e: e2 } = make(dir);
  assert.equal(e2.agent('posts').brain.model, 'qwen/qwen3-coder:free');
  e2.hasKey = () => false; e2.setSettings({ mode: 'live' });
  assert.throws(() => e2.submit('posts', 'x'), /OpenRouter key/);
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
