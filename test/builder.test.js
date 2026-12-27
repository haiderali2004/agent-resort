'use strict';
// The App builder against a small made-up project and a local stand-in for GitHub.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const { AppBuilder, onPath } = require('../src/main/app-builder');

function setup() {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'resort-builder-'))), up = path.join(dir, 'github.git'), seed = path.join(dir, 'seed');
  const git = (cwd, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(seed, f)), { recursive: true }); fs.writeFileSync(path.join(seed, f), s); };
  fs.mkdirSync(seed); put('package.json', '{\n  "name": "x",\n  "version": "0.8.0"\n}\n'); put('package-lock.json', '{\n  "version": "0.8.0",\n  "packages": {\n    "": {\n      "version": "0.8.0"\n    }\n  }\n}\n'); put('.gitignore', 'node_modules\n'); put('a.txt', 'one\n'); put('src/main/engine.js', '// x\n'); put('test/engine.test.js', "require('node:test')('ok', () => { if (require('fs').readFileSync('a.txt', 'utf8').includes('BREAK')) throw new Error('broken on purpose'); });\n"); put('.github/workflows/release.yml', 'x\n');
  git(seed, 'init', '-q', '-b', 'main'); git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'first'); git(seed, 'tag', 'v0.8.0'); git(dir, 'clone', '-q', '--bare', seed, up); git(seed, 'remote', 'add', 'origin', up);
  const sent = [], b = new AppBuilder({ home: path.join(dir, 'home'), remote: up, onPublished: (v) => sent.push(v) }), cwd = path.join(dir, 'agent'); fs.mkdirSync(cwd);
  b._build = async () => onPath('node'); b.picture = async () => Buffer.from('png');
  return { dir, up, b, cwd, sent, seed, put, git, w: (f, s) => { fs.mkdirSync(path.dirname(path.join(cwd, 'app', f)), { recursive: true }); fs.writeFileSync(path.join(cwd, 'app', f), s); }, r: (f) => fs.readFileSync(path.join(cwd, 'app', f), 'utf8') };
}

test('App builder: only checked files go out, as a new version with its tag', async () => {
  const { b, cwd, sent, w, r, up, git } = setup();
  assert.match(await b.prepare({ cwd }), /version 0\.8\.0\. No unpublished/); assert.equal(fs.existsSync(path.join(cwd, 'app/.git')), false);
  await assert.rejects(b.plan({}), /Nothing was changed/);
  w('a.txt', 'BREAK\n'); await assert.rejects(b.check({}), /broken on purpose/); await assert.rejects(b.plan({}), /Run check_app first/);
  w('a.txt', 'two\n'); w('new.txt', 'n\n'); w('src/main/engine.js', '// y\n'); await b.check({});
  const p = await b.plan({ big: true }); assert.equal(p.version, '0.9.0'); assert.deepEqual(p.files.map((f) => f.file).sort(), ['a.txt', 'new.txt', 'src/main/engine.js']); assert.deepEqual(p.safety, ['src/main/engine.js']);
  w('a.txt', 'sneaky\n'); await assert.rejects(b.publish(p, 's'), /changed after/); await assert.rejects(b.plan({}), /Run check_app first/); w('a.txt', 'two\n');
  await b.publish(p, 'New things'); assert.deepEqual(sent, ['0.9.0']);
  assert.equal(git(up, 'show', 'main:a.txt'), 'two'); assert.equal(git(up, 'rev-parse', 'main'), git(up, 'rev-parse', 'v0.9.0^{commit}')); assert.equal(JSON.parse(git(up, 'show', 'main:package.json')).version, '0.9.0'); assert.equal(JSON.parse(r('package-lock.json')).packages[''].version, '0.9.0');
  assert.deepEqual(await b.changes(), []);
  // An earlier version can be brought back, and goes out as a newer one.
  await b.goBack('0.8.0'); assert.equal(r('a.txt'), 'one\n'); assert.equal(fs.existsSync(path.join(cwd, 'app/new.txt')), false); await b.check({}); const q = await b.plan({}); assert.equal(q.version, '0.9.1'); await b.publish(q, 'Back'); assert.equal(git(up, 'show', 'main:a.txt'), 'one');
  await assert.rejects(b.goBack('9.9.9'), /no version/); await assert.rejects(b.goBack('--force'), /no version/);
});

test('App builder: keeps unpublished work when GitHub moves on, and survives a failed upload', async () => {
  const { b, cwd, w, r, put, seed, git, up } = setup(); await b.prepare({ cwd });
  w('mine.txt', 'mine\n'); put('other.txt', 'theirs\n'); git(seed, 'add', '-A'); git(seed, 'commit', '-qm', 'second'); git(seed, 'push', '-q', 'origin', 'main');
  await b.check({}); await assert.rejects(b.plan({}), /newer than this copy/);
  assert.match(await b.prepare({ cwd }), /changed in the meantime/); assert.equal(r('mine.txt'), 'mine\n'); assert.equal(r('other.txt'), 'theirs\n');
  await b.check({}); const p = await b.plan({}); fs.writeFileSync(path.join(up, 'hooks/pre-receive'), '#!/bin/sh\necho 403 denied >&2\nexit 1\n', { mode: 0o755 });
  await assert.rejects(b.publish(p, 's'), /did not accept/); assert.equal(JSON.parse(r('package.json')).version, '0.8.0'); assert.deepEqual((await b.changes()).map((f) => f.file), ['mine.txt']);
  fs.rmSync(path.join(up, 'hooks/pre-receive')); await b.check({}); await b.publish(await b.plan({}), 's'); assert.equal(git(up, 'show', 'main:mine.txt'), 'mine');
  // Clashing edits are kept and marked, never dropped.
  w('a.txt', 'mine\n'); git(seed, 'pull', '-q', 'origin', 'main'); put('a.txt', 'theirs\n'); git(seed, 'commit', '-qam', 'third'); git(seed, 'push', '-q', 'origin', 'main');
  assert.match(await b.prepare({ cwd }), /clash/); assert.match(r('a.txt'), /<<<<<<<[\s\S]*theirs[\s\S]*mine/); await b.check({}); await assert.rejects(b.plan({}), /not settled/);
});

test('App builder: refuses secrets and changes to the release steps', async () => {
  const { b, cwd, w } = setup(); await b.prepare({ cwd });
  w('k.js', `const k = '${'sk-ant-'}${'a1'.repeat(20)}';\n`); await b.check({}); await assert.rejects(b.plan({}), /secret key/); await b.goBack();
  w('.github/workflows/release.yml', 'y\n'); await b.check({}); await assert.rejects(b.plan({}), /cannot be changed/);
  await assert.rejects(new AppBuilder({ home: path.join(cwd, 'h'), remote: null }).prepare({ cwd }), /no source/);
});
