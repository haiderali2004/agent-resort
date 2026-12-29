'use strict';
// Lets one agent change this app. It works on a separate copy of the source, never on the running app.
// The agent only edits files. Every command here is fixed, and nothing runs or goes out without the user's OK.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { createHash } = require('crypto');

// Changes here can weaken approvals, keys, updates or file limits, so the user is told before anything goes out.
const SAFETY = /^(src\/main\/(engine|claude-runner|agent-tools|app-builder|inside|key-store|providers|main|preload|updater|find-claude|file-scheme|site-files|pdf)\.js|src\/renderer\/index\.html|package(-lock)?\.json)$/;
const SECRET = /sk-ant-[\w-]{20}|sk-or-[\w-]{20}|gh[pousr]_\w{30}|github_pat_\w{30}|AKIA[0-9A-Z]{16}|AIza[\w-]{30}|-----BEGIN [A-Z ]*PRIVATE KEY/;

function onPath(name, { env = process.env, platform = process.platform, exists = fs.existsSync } = {}) {
  const win = platform === 'win32', p = win ? path.win32 : path, key = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const extra = win ? [p.join(env.ProgramFiles || 'C:\\Program Files', name === 'git' ? 'Git\\cmd' : 'nodejs')] : [];
  return [...String(env[key] || '').split(win ? ';' : ':').map((d) => d.replace(/^"|"$/g, '')).filter((d) => p.isAbsolute(d)), ...extra].map((d) => p.join(d, win ? `${name}.exe` : name)).find((f) => exists(f)) || null;
}

function run(bin, args, { cwd, env, signal, ms = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('stopped'));
    const clean = { ...process.env, ...env }; for (const k of ['ELECTRON_RUN_AS_NODE', 'NODE_TEST_CONTEXT', 'NODE_OPTIONS']) delete clean[k];
    const c = spawn(bin, args, { cwd, env: clean, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    let out = '', all = '', late = false;
    const kill = () => { if (process.platform === 'win32') spawn('taskkill', ['/pid', String(c.pid), '/T', '/F'], { windowsHide: true }).on('error', () => c.kill()); else try { process.kill(-c.pid, 'SIGKILL'); } catch { c.kill('SIGKILL'); } };
    const timer = setTimeout(() => { late = true; kill(); }, ms);
    signal?.addEventListener('abort', kill, { once: true });
    c.stdout.on('data', (d) => { out = (out + d).slice(-2e6); all = (all + d).slice(-60000); }); c.stderr.on('data', (d) => { all = (all + d).slice(-60000); });
    c.on('error', (e) => { clearTimeout(timer); reject(e); });
    c.on('close', (code) => { clearTimeout(timer); signal?.removeEventListener('abort', kill); if (signal?.aborted) reject(new Error('stopped')); else resolve({ code: late ? -1 : code, out, all: late ? `${all}\nThis took too long and was stopped.` : all }); });
  });
}

const next = (v, big) => { const [a, b, c] = v.split('.').map(Number); return big ? `${a}.${b + 1}.0` : `${a}.${b}.${c + 1}`; };

class AppBuilder {
  /** @param {{home:string, remote:string|null, electronArgs?:string[], onPublished?:(version:string)=>void}} o  home holds the history, away from the agent */
  constructor({ home, remote, electronArgs = [], onPublished = () => {} }) { Object.assign(this, { home, remote, electronArgs, onPublished }); this.gitDir = path.join(home, 'history.git'); this.checked = null; }

  async git(args, { ok = false, env, signal, ms } = {}) {
    const bin = onPath('git'); if (!bin) throw new Error('Git is not installed on this computer. Open Command Prompt as administrator, run "choco install git -y", then try again.');
    fs.mkdirSync(path.join(this.home, 'no-hooks'), { recursive: true });
    const fixed = { 'core.hooksPath': path.join(this.home, 'no-hooks'), 'core.autocrlf': 'false', 'core.fsmonitor': 'false', 'core.longpaths': 'true', 'commit.gpgsign': 'false', 'tag.gpgsign': 'false', 'user.name': 'Agent Resort App builder', 'user.email': 'app-builder@agent-resort.invalid' };
    const r = await run(bin, [...Object.entries(fixed).flatMap(([k, v]) => ['-c', `${k}=${v}`]), ...args], { cwd: this.dir, signal, ms, env: { GIT_DIR: this.gitDir, GIT_WORK_TREE: this.dir, GIT_TERMINAL_PROMPT: '0', ...env } });
    if (r.code && !ok) throw new Error(this._explain(r.all)); return ok ? r : r.out.trim();
  }
  _explain(t) {
    if (/could not resolve host|unable to access|timed out|network/i.test(t) && !/40[13]/.test(t)) return 'GitHub cannot be reached. Check the internet connection.';
    if (/authentication|could not read username|403|401|permission|denied/i.test(t)) return 'GitHub did not accept the sign-in. The user needs to sign in to GitHub in the window that Git opens, with the account that owns the app, then try again.';
    return `Git could not do this: ${t.trim().split('\n').slice(-3).join(' ').slice(0, 400)}`;
  }

  /** Get the newest source and keep changes that are not published yet. Returns what the agent should know. */
  async prepare({ cwd, signal, progress = () => {} }) {
    if (!this.remote) throw new Error('This copy of the app did not come from GitHub, so it has no source to change.');
    this.dir = path.join(cwd, 'app'); fs.mkdirSync(this.home, { recursive: true });
    const fresh = !fs.existsSync(this.gitDir) || (await this._try(['rev-parse', '-q', '--verify', 'HEAD'])) === null;
    if (fresh) {
      progress('Getting the app\'s code');
      if (fs.existsSync(this.dir) && fs.readdirSync(this.dir).length) fs.renameSync(this.dir, `${this.dir}-old-${Date.now()}`);
      fs.mkdirSync(this.dir, { recursive: true });
      await this.git(['init', '-q', '-b', 'main']); await this.git(['config', 'remote.origin.url', this.remote]); await this.git(['config', 'remote.origin.fetch', '+refs/heads/*:refs/remotes/origin/*']);
      await this.git(['fetch', '-q', '--tags', 'origin'], { signal }); await this.git(['reset', '-q', '--hard', 'origin/main']); return this._where();
    }
    fs.mkdirSync(this.dir, { recursive: true });
    try { await this.git(['fetch', '-q', '--tags', '--force', 'origin'], { signal, ms: 60000 }); } catch (e) { if (signal?.aborted) throw e; return `${await this._where()} The newest version could not be fetched: ${e.message}`; }
    if (await this.git(['rev-parse', 'HEAD']) === await this.git(['rev-parse', 'origin/main'])) return this._where();
    if (!(await this.changes()).length) { await this.git(['reset', '-q', '--hard', 'origin/main']); return this._where(); }
    await this.git(['stash', 'push', '-q', '-u']); await this.git(['reset', '-q', '--hard', 'origin/main']);
    const r = await this.git(['stash', 'pop', '-q'], { ok: true }); await this.git(['reset', '-q'], { ok: true });
    return `${await this._where()} The app on GitHub changed in the meantime.${r.code ? ' Some of the unpublished changes clash with it: look for <<<<<<< in the files and settle each one.' : ''}`;
  }
  async _try(args) { const r = await this.git(args, { ok: true }).catch(() => ({ code: 1 })); return r.code ? null : r.out.trim(); }
  _version() { return JSON.parse(fs.readFileSync(path.join(this.dir, 'package.json'), 'utf8')).version; }
  async _baseVersion() { return JSON.parse(await this.git(['show', 'HEAD:package.json'])).version; }
  async _where() { const c = await this.changes(); return `The source is in the folder "app", version ${await this._baseVersion()}. ${c.length ? `Not published yet: ${c.map((x) => x.file).slice(0, 30).join(', ')}.` : 'No unpublished changes.'}`; }

  /** Files that differ from the published source. */
  async changes() {
    const z = (s) => s.split('\0').filter(Boolean), list = new Map(), tree = await this._tree();
    const rows = z((await this.git(['diff-tree', '-r', '-z', '--no-renames', '--numstat', 'HEAD', tree], { ok: true })).out);
    for (const r of rows) { const [plus, minus, file] = r.split('\t'); list.set(file, { file, plus, minus }); } return [...list.values()];
  }
  /** One id for the exact contents of the working copy. */
  async _tree() { const env = { GIT_INDEX_FILE: path.join(this.home, 'look.index') }; await this.git(['read-tree', 'HEAD'], { env }); await this.git(['add', '-A'], { env }); return this.git(['write-tree'], { env }); }

  _npm() {
    const node = onPath('node'); if (!node) throw new Error('Node.js is not installed on this computer. The user can install it with "choco install nodejs -y" in an administrator Command Prompt.');
    const d = path.dirname(fs.realpathSync(node)), cli = [path.join(d, 'node_modules/npm/bin/npm-cli.js'), path.join(d, '../lib/node_modules/npm/bin/npm-cli.js')].find((f) => fs.existsSync(f));
    if (!cli) throw new Error('npm was not found next to Node.js. Reinstalling Node.js fixes this.'); return { node, cli };
  }

  /** Install what the app needs and build its window. */
  async _build({ signal, progress }) {
    const { node, cli } = this._npm(), stampFile = path.join(this.home, 'deps'), stamp = () => createHash('sha256').update(fs.readFileSync(path.join(this.dir, 'package.json'), 'utf8').replace(/"version": "[^"]*"/, '')).update(fs.readFileSync(path.join(this.dir, 'package-lock.json'), 'utf8').replace(/"version": "[^"]*"/, '').replace(/"version": "[^"]*"/, '')).digest('hex');
    const step = async (label, args, ms) => { progress(label); const r = await run(node, args, { cwd: this.dir, signal, ms }); if (r.code) throw new Error(`${label} failed:\n${r.all.slice(-5000)}`); };
    if (!fs.existsSync(path.join(this.dir, 'node_modules/electron/path.txt')) || !fs.existsSync(stampFile) || fs.readFileSync(stampFile, 'utf8') !== stamp()) { await step('Installing the parts', [cli, 'install', '--no-audit', '--no-fund'], 1800000); fs.writeFileSync(stampFile, stamp()); }
    await step('Building', [cli, 'run', 'build'], 300000); return node;
  }
  _electron() { const d = path.join(this.dir, 'node_modules/electron'); return path.join(d, 'dist', fs.readFileSync(path.join(d, 'path.txt'), 'utf8').trim()); }

  /** Start a test copy with its own empty data, click through it, and take its picture. */
  async picture({ clicks = [], signal, progress = () => {} }) {
    progress('Starting a test copy'); const work = fs.mkdtempSync(path.join(os.tmpdir(), 'resort-try-')), out = path.join(work, 'app.png');
    try {
      const r = await run(this._electron(), [...this.electronArgs, this.dir], { cwd: this.dir, signal, ms: 120000, env: { AGENT_RESORT_TEST: '1', AGENT_RESORT_HOME: path.join(work, 'home'), AGENT_RESORT_SNAP: out, AGENT_RESORT_CLICKS: JSON.stringify(clicks) } });
      let note = null; try { note = JSON.parse(fs.readFileSync(`${out}.json`, 'utf8')); } catch { /* it never got that far */ }
      if (!note) throw new Error(`The test copy did not start:\n${r.all.slice(-3000)}`);
      if (note.problems.length) throw new Error(`The test copy started, but with problems:\n${note.problems.join('\n').slice(0, 3000)}`);
      return fs.readFileSync(out);
    } finally { fs.rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
  }

  /** The full check: build, tests, a real start. Only exactly this version of the files may then be published. */
  async check({ clicks, signal, progress = () => {} }) {
    this.checked = null; const node = await this._build({ signal, progress }), before = await this._tree();
    progress('Running the tests'); const t = await run(node, ['--test', 'test/engine.test.js'], { cwd: this.dir, signal, ms: 600000 });
    if (t.code) throw new Error(`The tests failed:\n${t.all.split('\n').filter((l) => !/^\s*(✔|ok \d)/.test(l)).join('\n').slice(0, 5000)}`);
    if (!/^\S+ pass [1-9]/m.test(t.all)) throw new Error('No tests ran. test/engine.test.js must hold working tests.');
    const png = await this.picture({ clicks, signal, progress });
    if (await this._tree() !== before) throw new Error('Files changed while the check was running. Check again.');
    this.checked = before; return png;
  }

  /** Open a test copy for the user to click around in. It has its own data. */
  async tryIt() {
    if (!this.checked || await this._tree() !== this.checked) throw new Error('Run check_app first.');
    const env = { ...process.env, AGENT_RESORT_HOME: path.join(this.home, 'try-out') }; delete env.ELECTRON_RUN_AS_NODE; delete env.AGENT_RESORT_TEST;
    spawn(this._electron(), [...this.electronArgs, this.dir], { cwd: this.dir, env, detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
  }

  /** Put the working copy back to an earlier version, or to the published one. What was there is kept in a stash. */
  async goBack(version) {
    const tag = version ? `v${String(version).replace(/^v/, '')}` : 'HEAD';
    if (!/^(HEAD|v\d+\.\d+\.\d+)$/.test(tag) || (await this._try(['rev-parse', '-q', '--verify', `${tag}^{commit}`])) === null) throw new Error(`There is no version ${version}. There are: ${(await this.versions()).join(', ')}.`);
    if ((await this.changes()).length) await this.git(['stash', 'push', '-q', '-u']);
    if (version) { await this.git(['restore', `--source=${tag}`, '--staged', '--worktree', '--', '.']); await this.git(['restore', '--source=HEAD', '--staged', '--worktree', '--', '.github'], { ok: true }); await this.git(['reset', '-q']); }
    this.checked = null; return this._where();
  }
  async versions() { return (await this.git(['tag', '-l', 'v*', '--sort=-v:refname'])).split('\n').filter(Boolean).slice(0, 15).map((t) => t.slice(1)); }

  /** What the user has to see before a new version goes out. Throws when it must not go out at all. */
  async plan({ big }) {
    await this.git(['fetch', '-q', '--tags', '--force', 'origin'], { ms: 60000 });
    if (await this.git(['rev-parse', 'HEAD']) !== await this.git(['rev-parse', 'origin/main'])) throw new Error('The app on GitHub is newer than this copy. Call get_latest, then check_app again.');
    const files = await this.changes(), tree = await this._tree(); if (!files.length) throw new Error('Nothing was changed, so there is nothing to publish.');
    if (tree !== this.checked) throw new Error('Run check_app first. Only files that passed the check can be published.');
    if (files.some((f) => f.file.startsWith('.github/'))) throw new Error('The files in .github build and publish the app, and cannot be changed from here. Put them back.');
    const diff = (await this.git(['diff-tree', '-p', '--no-renames', 'HEAD', tree], { ok: true })).out.split('\n').filter((l) => l.startsWith('+')).join('\n');
    if (SECRET.test(diff)) throw new Error('There is something that looks like a secret key in the changes. The code is public, so remove it.');
    if (/^\+(<{7}|>{7}) /m.test(diff)) throw new Error('A clash is not settled yet: look for <<<<<<< in the files.');
    let version = next(await this._baseVersion(), big); const taken = new Set(await this.versions()); while (taken.has(version)) version = next(version, false);
    return { version, files, tree, safety: files.map((f) => f.file).filter((f) => SAFETY.test(f)) };
  }

  /** Send it to GitHub, which builds the installer. If that fails, the changes are simply unpublished again. */
  async publish({ version, tree }, summary) {
    if (await this._tree() !== tree) throw new Error('The files changed after the user looked at them. Check and ask again.');
    const old = {}; for (const f of ['package.json', 'package-lock.json']) { const p = path.join(this.dir, f); old[p] = fs.readFileSync(p, 'utf8'); const j = JSON.parse(old[p]); j.version = version; if (j.packages?.['']) j.packages[''].version = version; fs.writeFileSync(p, `${JSON.stringify(j, null, 2)}\n`); }
    const base = await this.git(['rev-parse', 'HEAD']);
    try {
      await this.git(['add', '-A']); await this.git(['commit', '-q', '-m', `${version}: ${summary.replace(/\s+/g, ' ').slice(0, 200)}`]); await this.git(['tag', `v${version}`]);
      await this.git(['push', '-q', '--atomic', 'origin', 'HEAD:refs/heads/main', `refs/tags/v${version}`], { ms: 600000 }); // long: the first time, the user signs in
    } catch (e) { await this.git(['tag', '-d', `v${version}`], { ok: true }); await this.git(['reset', '-q', base], { ok: true }); for (const [p, s] of Object.entries(old)) fs.writeFileSync(p, s); throw e; }
    await this.git(['update-ref', 'refs/remotes/origin/main', 'HEAD']); this.checked = null; this.onPublished(version);
  }
}
module.exports = { AppBuilder, onPath };
