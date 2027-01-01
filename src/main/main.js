'use strict';
const { app, BrowserWindow, ipcMain, shell, Notification, session, clipboard, nativeImage, dialog, protocol, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { Engine } = require('./engine');
const { KeyStore } = require('./key-store');
const { paint, checkCloudflare, accountOk, tokenOk } = require('./images');
const { transcribe } = require('./speech');
const { findFfmpeg } = require('./video');
const { htmlToPdf } = require('./pdf');
const { PROVIDERS, provider, checkKey } = require('./providers');
const { createClaudeRunner } = require('./claude-runner');
const { isInside } = require('./inside');
const { findClaude } = require('./find-claude');
const { BINS } = require('./file-kinds');
const { SCHEME, serve } = require('./file-scheme');
const { AppBuilder } = require('./app-builder');
const { writeIsland } = require('./island-facts');
const { menuFor } = require('./right-click');
const { Updater } = require('./updater');
const { createPracticeRunner } = require('./practice-runner');

const TEST = !app.isPackaged && process.env.AGENT_RESORT_TEST === '1';
if (process.env.AGENT_RESORT_HOME) app.setPath('userData', process.env.AGENT_RESORT_HOME);
app.setAppUserModelId('app.agentresort.desktop'); // Windows needs this for notifications
if (!app.requestSingleInstanceLock()) app.quit();

protocol.registerSchemesAsPrivileged([{ scheme: SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);

let win, engine;
// Opening these runs nothing by itself. Anything else is only shown in its folder.
const SAFE_TO_OPEN = new Set(['.html', '.htm', '.md', '.txt', '.csv', '.json', '.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf', '.css', '.docx', '.srt', '.mp4', '.mov', '.webm', '.mkv', '.mp3', '.wav', '.m4a', '.xlsx', '.pptx']);

function createWindow() {
  win = new BrowserWindow({
    width: 1360, height: 840, minWidth: 940, minHeight: 620,
    title: 'Agent Resort', icon: app.isPackaged ? undefined : path.join(__dirname, '../../build/icon.png'), backgroundColor: '#8fd6de', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, plugins: true }, // plugins: the built-in PDF viewer
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // Esc also has to work while the keyboard is inside a previewed page.
  win.webContents.on('context-menu', async (_e, p) => {
    const page = win.webContents, spot = `document.elementFromPoint(${Number(p.x)}, ${Number(p.y)})?.closest('.result, .task h3')?.innerText || ''`;
    const whole = p.isEditable || p.selectionText || p.frame !== page.mainFrame ? '' : await page.executeJavaScript(spot).catch(() => '');
    const items = menuFor(p, page, whole, (t) => clipboard.writeText(t)); if (items.length && !win.isDestroyed()) Menu.buildFromTemplate(items).popup({ window: win, frame: p.frame });
  });
  win.webContents.on('before-input-event', (_e, k) => { if (k.type === 'keyDown' && k.key === 'Escape') win.webContents.send('escape'); });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.loadFile(path.join(__dirname, '../renderer/index.html'), { hash: TEST ? 'test' : '' });
}

/** For the app builder: open, click, take a picture, note any problem, close. Test copies only. */
async function snap(file) {
  const problems = [], js = (c) => win.webContents.executeJavaScript(c), wait = (ms) => new Promise((r) => setTimeout(r, ms));
  win.webContents.on('console-message', (e) => { if (e.level === 'error') problems.push(e.message); });
  try {
    for (let i = 0; ; i++) { if (await js('!!window.__t').catch(() => false)) break; if (i > 200) throw new Error(`The window did not open: ${await js('document.body.innerText.slice(0, 300)').catch(() => '')}`); await wait(200); }
    await js('window.__t.frame(60)');
    for (const s of JSON.parse(process.env.AGENT_RESORT_CLICKS || '[]')) { if (!await js(`(() => { const n = document.querySelector(${JSON.stringify(s)}); n?.click(); return !!n; })()`)) throw new Error(`There is nothing to click at ${s}`); await wait(500); await js('window.__t.frame(30)'); }
    // Wait until the window has really drawn the last change, then throw away one picture: the first can be an older frame.
    await js('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))'); await wait(400); await win.webContents.capturePage(); win.webContents.invalidate(); await wait(300);
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
  } catch (e) { problems.push(e.message); }
  fs.writeFileSync(`${file}.json`, JSON.stringify({ problems })); app.exit(0);
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  const home = process.env.AGENT_RESORT_HOME;
  const inData = (name) => path.join(app.getPath('userData'), name);
  const keys = {}, serviceBase = {};
  for (const [id, p] of Object.entries(PROVIDERS)) {
    keys[id] = new KeyStore(inData(`${id}.key`), p.label, { allowPlain: TEST });
    serviceBase[id] = (TEST && process.env.AGENT_RESORT_SERVICE) || p.base;
  }
  keys.cloudflare = new KeyStore(inData('cloudflare.key'), 'Cloudflare', { allowPlain: TEST });
  const cloudBase = (TEST && process.env.AGENT_RESORT_SERVICE) || undefined;
  const paintWithKey = (o) => { const saved = keys.cloudflare.get(); if (!saved) throw new Error('The Cloudflare details are missing. The user can add them in Settings.'); return paint({ ...o, ...JSON.parse(saved), base: cloudBase }); };
  const hear = (o) => { const saved = keys.cloudflare.get(); if (!saved) throw new Error('Captions and transcripts need the Cloudflare details in Settings.'); return transcribe({ ...o, ...JSON.parse(saved), base: cloudBase }); };
  // The source this app was built from. Only an installed copy that updates from GitHub knows it.
  const source = () => {
    if (TEST) return process.env.AGENT_RESORT_SOURCE || null;
    try { const y = fs.readFileSync(path.join(process.resourcesPath, 'app-update.yml'), 'utf8'), get = (k) => new RegExp(`^${k}: *['"]?([\\w.-]+)`, 'm').exec(y)?.[1]; return get('provider') === 'github' ? `https://github.com/${get('owner')}/${get('repo')}.git` : null; } catch { return null; }
  };
  const builder = new AppBuilder({ home: inData('app-builder'), remote: source(), electronArgs: TEST ? JSON.parse(process.env.AGENT_RESORT_ARGS || '[]') : [], onPublished: (v) => watchFor(v) });
  const doc = (f) => { try { return fs.readFileSync(path.join(app.getAppPath(), f), 'utf8'); } catch { return ''; } };
  /** The whole island as it looks now. */
  const shot = async () => {
    if (!win || win.isDestroyed()) return null;
    const img = nativeImage.createFromDataURL(await win.webContents.executeJavaScript('window.islandPhoto()'));
    return img.isEmpty() ? null : (img.getSize().width > 1400 ? img.resize({ width: 1400 }) : img).toPNG();
  };
  const island = (cwd, id) => writeIsland(engine, cwd, { version: app.getVersion(), docs: [['What the app can do', doc('README.md')], ['What is built, planned and known to be missing', doc('PROGRESS.md')]] }, shot, id);
  engine = new Engine({
    hasKey: (id) => keys[id].has(),
    agents: require('./agents'),
    dataFile: path.join(app.getPath('userData'), 'resort.json'),
    workspace: home ? path.join(home, 'workspace') : path.join(app.getPath('documents'), 'Agent Resort'),
    runners: { practice: createPracticeRunner({ stepMs: Number(process.env.AGENT_RESORT_STEP) || 4500 }), live: createClaudeRunner({ builder, island, paint: paintWithKey, hear, pdf: htmlToPdf, ffmpeg: () => findFfmpeg(), findProgram: () => (app.isPackaged ? findClaude() : undefined), getKey: (id) => keys[id].get(), serviceBase, serviceDir: (id) => inData(`${id}-sessions`) }) },
  });

  /** A small JPEG of a picture or video, or null when this computer cannot make one. */
  const small = async (full) => {
    try {
      const img = /\.(mp4|mov|m4v|webm)$/i.test(full) ? await nativeImage.createThumbnailFromPath(full, { width: 460, height: 460 }) : /\.(png|jpe?g)$/i.test(full) ? nativeImage.createFromPath(full) : null;
      return !img || img.isEmpty() ? null : (img.getSize().width > 460 ? img.resize({ width: 460, quality: 'good' }) : img).toJPEG(82);
    } catch { return null; }
  };
  protocol.handle(SCHEME, (request) => serve(request, { workspace: engine.workspace, small }));

  // Only an installer made for a GitHub release carries an update address.
  const canUpdate = app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  const updater = new Updater({ auto: canUpdate ? require('electron-updater').autoUpdater : null, version: app.getVersion(), busy: () => engine.busy() });
  const snapshot = () => ({ ...engine.snapshot(), update: updater.state });
  updater.on('change', () => engine.emit('change'));
  setTimeout(() => updater.check({ quiet: true }), 8000);
  /** After a new version was sent off, look for it until GitHub has built it. */
  const watchFor = (version) => { let left = 30; const t = setInterval(() => { if (updater.state.next === version || !left--) clearInterval(t); else updater.check({ quiet: true, again: true }); }, 60000); };

  let timer = null;
  engine.on('change', () => {
    timer ??= setTimeout(() => { timer = null; if (win && !win.isDestroyed()) win.webContents.send('state', snapshot()); }, 60);
  });
  const notify = (title, body) => {
    if (!win || win.isDestroyed() || win.isFocused() || !Notification.isSupported()) return;
    const n = new Notification({ title, body });
    n.on('click', () => { win.show(); win.focus(); });
    n.show();
  };
  engine.on('approval', ({ agent, label }) => notify(`${agent.name} needs your OK`, label));
  engine.on('paused', ({ agent }) => notify(`${agent.name} has tasks waiting`, 'They start when you press Continue.'));
  engine.on('finished', ({ agent, task }) => {
    if (task.status === 'done') notify(`${agent.name} finished`, task.prompt.slice(0, 100));
    if (task.status === 'failed') notify(`${agent.name} hit a problem`, (task.error || '').slice(0, 140));
  });

  // Every handler answers {ok, value|error} so the window can show the real reason.
  const handle = (name, fn) => ipcMain.handle(name, async (e, ...args) => {
    if (e.senderFrame !== win?.webContents.mainFrame) return { ok: false, error: 'Not allowed' };
    try { return { ok: true, value: await fn(...args) }; } catch (err) { return { ok: false, error: err.message }; }
  });
  handle('state', () => snapshot());
  handle('notes', (agentId, text) => engine.setNotes(agentId, text));
  handle('save-routine', (form) => engine.saveRoutine(form));
  handle('delete-routine', (id) => engine.deleteRoutine(id));
  handle('update-check', () => updater.check());
  handle('update-download', () => { updater.download(); });
  handle('update-install', () => updater.install());
  // Only files picked in the system's own window, or attached to an earlier task, can be attached.
  const picked = new Set();
  handle('pick-files', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Attach files', properties: ['openFile', 'multiSelections'] });
    if (r.canceled) return [];
    const files = r.filePaths.slice(0, 10).map((f) => path.resolve(f)); files.forEach((f) => picked.add(f)); return files;
  });
  const QUEUE = new Set(['holdTask', 'releaseTask', 'editTask', 'moveTask', 'assignTask', 'resumeQueue', 'continueQueue', 'keepWaiting']);
  handle('queue', (what, ...args) => { if (!QUEUE.has(what)) throw new Error('Not allowed'); engine[what](...args); });
  handle('submit', (agentId, prompt, attached = [], hold = false) => {
    const ok = (f) => typeof f === 'string' && (picked.has(f) || engine.tasks.some((t) => t.attached?.includes(f)));
    if (!Array.isArray(attached) || !attached.every(ok)) throw new Error('Attach the file again with the Attach button.');
    for (const f of attached) if (!fs.existsSync(f)) throw new Error(`${path.basename(f)} is no longer there.`);
    return engine.submit(agentId, prompt, attached, hold === true);
  });
  handle('stop', (taskId) => engine.stop(taskId));
  handle('answer', (id, decision, picks) => engine.answer(id, decision, picks));
  handle('settings', (patch) => engine.setSettings(patch || {}));
  handle('rename', (agentId, name) => engine.rename(agentId, name));
  handle('set-department', (agentId, id) => engine.setDepartment(agentId, id));
  const DEPT = { add: 'addDepartment', rename: 'renameDepartment', remove: 'removeDepartment' };
  handle('department', (what, ...args) => { if (!Object.hasOwn(DEPT, what)) throw new Error('Not allowed'); return engine[DEPT[what]](...args); });
  handle('add-agent', (form, brain) => engine.addAgent(form, brain));
  handle('add-preset', (id) => engine.addPreset(id));
  handle('edit-agent', (id, form, brain) => engine.editAgent(id, form, brain));
  handle('remove-agent', (id) => engine.removeAgent(id));
  handle('brain', (agentId, brain) => engine.setBrain(agentId, brain));
  handle('free-models', () => PROVIDERS.openrouter.list(serviceBase.openrouter));
  // The key goes in and never comes back out to the window.
  handle('save-key', async (id, key) => {
    key = String(key || '').trim();
    const p = provider(id);
    if (!p.keyOk(key)) throw new Error(`That does not look like a ${p.label} key. ${p.keyHint}`);
    const checked = await checkKey(id, serviceBase[id], key);
    keys[id].set(key); engine.emit('change');
    return checked;
  });
  handle('save-cloudflare', async (account, token) => {
    account = String(account || '').trim(); token = String(token || '').trim();
    if (accountOk(token) && !accountOk(account)) [account, token] = [token, account]; // pasted the wrong way round
    if (!accountOk(account)) throw new Error('The Account ID should be 32 letters and numbers.');
    if (!tokenOk(token)) throw new Error('That does not look like an API token.');
    const checked = await checkCloudflare({ account, token, base: cloudBase });
    keys.cloudflare.set(JSON.stringify({ account, token })); engine.emit('change');
    return checked;
  });
  // A small preview for the task list. Only pictures inside the agent's own folder.
  handle('thumb', async (agentId, rel) => {
    engine.agent(agentId);
    const root = engine.cwd(agentId), full = path.resolve(root, String(rel));
    if (!isInside(root, full)) return null;
    if (/\.mp4$/i.test(full)) { try { const v = await nativeImage.createThumbnailFromPath(full, { width: 460, height: 460 }); return v.isEmpty() ? null : `data:image/jpeg;base64,${v.toJPEG(82).toString('base64')}`; } catch { return null; } }
    if (!/\.(png|jpe?g)$/i.test(full)) return null;
    const img = nativeImage.createFromPath(full);
    return img.isEmpty() ? null : `data:image/jpeg;base64,${img.resize({ width: 460, quality: 'good' }).toJPEG(82).toString('base64')}`;
  });
  handle('remove-key', (id) => { if (id !== 'cloudflare') provider(id); keys[id].clear(); engine.emit('change'); });
  // Arena: copy the text and open the site. The person pastes and sends it; nothing is automated there.
  handle('arena', async (text) => {
    clipboard.writeText(String(text));
    if (!TEST) await shell.openExternal('https://arena.ai/');
  });
  handle('new-conversation', (agentId) => engine.newConversation(agentId));
  handle('open-folder', async (agentId) => {
    engine.agent(agentId);
    const err = await shell.openPath(engine.cwd(agentId));
    if (err) throw new Error(err);
  });
  const openSafely = async (full) => {
    if (!SAFE_TO_OPEN.has(path.extname(full).toLowerCase())) return shell.showItemInFolder(full);
    const err = await shell.openPath(full);
    if (err) throw new Error(err);
  };
  handle('bin', (id) => { if (!BINS.some((b) => b.id === id)) throw new Error('No such bin'); return engine.bins.list(id, (a) => engine.agents.find((x) => x.id === a)); });
  handle('bin-open', (id) => openSafely(engine.bins.pathOf(id)));
  handle('bin-show', (id) => { shell.showItemInFolder(engine.bins.pathOf(id)); });
  handle('bin-text', async (id) => {
    const h = await fs.promises.open(engine.bins.pathOf(id)), max = 200000;
    try { const { size } = await h.stat(), b = Buffer.alloc(Math.min(size, max)); await h.read(b, 0, b.length, 0); return { text: b.toString('utf8'), cut: size > max }; } finally { await h.close(); }
  });
  handle('open-file', async (agentId, rel) => {
    engine.agent(agentId);
    const root = engine.cwd(agentId);
    const full = path.resolve(root, String(rel));
    if (!isInside(root, full)) throw new Error('That file is outside the agent\'s folder');
    if (!fs.existsSync(full)) throw new Error('That file is no longer there');
    return openSafely(full);
  });

  createWindow();
  if (TEST && process.env.AGENT_RESORT_SNAP) snap(process.env.AGENT_RESORT_SNAP);
  app.on('activate', () => { if (!BrowserWindow.getAllWindows().length) createWindow(); });
});

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => engine?.close());
