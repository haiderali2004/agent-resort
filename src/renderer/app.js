import { World } from './world.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
const TEST = location.hash === '#test';
const LIVE = new Set(['queued', 'running', 'waiting']);
const STATUS = { queued: 'Waiting for a turn', running: 'Working', waiting: 'Needs your OK', done: 'Done', failed: 'Did not finish', stopped: 'Stopped', interrupted: 'Cut off' };
let state, world, selected, drafts = {}, openLogs = new Set(), tags = new Map(), signs = [];

let freeModels = null;
async function loadFree() { if (freeModels || !state.services.find((s) => s.id === 'openrouter').hasKey) return; try { freeModels = await window.resort.freeModels(); drawWho(); } catch { /* offline: the automatic choice still works */ } }

let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('on'), 6000); }
const act = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message); return undefined; } };

const active = () => state.agents.filter((a) => a.active);
const agentOf = (id) => state.agents.find((a) => a.id === id);
const tasksOf = (id) => state.tasks.filter((t) => t.agentId === id);

/** The one line that says what an agent is up to, used on cards and over heads. */
function doing(id) {
  const ts = tasksOf(id), now = ts.find((t) => t.status === 'running' || t.status === 'waiting');
  if (now) return { kind: now.status, text: state.stations[id]?.label || 'Working' };
  const queued = ts.filter((t) => t.status === 'queued').length;
  if (queued) return { kind: 'queued', text: 'Waiting for a turn' };
  const last = ts[0];
  if (last && Date.now() - last.endedAt < 25000) {
    if (last.status === 'done') return { kind: 'done', text: 'Finished' };
    if (last.status === 'failed') return { kind: 'failed', text: 'Hit a problem' };
  }
  return { kind: 'idle', text: 'Relaxing by the pool' };
}

function select(id, follow = true) {
  drafts[selected] = $('#prompt').value;
  selected = id; $('#prompt').value = drafts[id] || '';
  world.select(id, follow); draw(true);
}

function dot(a) { const d = el('span', { className: 'dot', textContent: a.name[0] }); d.style.background = a.color; d.setAttribute('aria-hidden', 'true'); return d; }

function drawCrew() {
  const nav = $('#crew');
  if (nav.children.length !== active().length) nav.replaceChildren(...active().map((a) => { const b = el('button', { onclick: () => select(a.id) }, dot(a), el('span', { className: 'name' }), el('small')); b.dataset.id = a.id; return b; }));
  for (const b of nav.children) {
    const a = agentOf(b.dataset.id), d = doing(a.id);
    b.className = d.kind; b.setAttribute('aria-pressed', a.id === selected);
    b.children[0].textContent = a.name[0]; b.children[1].textContent = a.name; b.children[2].textContent = d.text;
  }
}

let approvalKey = '';
function drawApprovals() {
  const key = state.approvals.map((a) => a.id).join(); if (key === approvalKey) return; approvalKey = key;
  $('#approvals').replaceChildren(...state.approvals.map((p) => {
    const a = agentOf(p.agentId), command = /^(Bash|PowerShell)$/.test(p.tool);
    const say = (d) => act(async () => { await window.resort.answer(p.id, d); });
    const pretend = state.tasks.find((t) => t.id === p.taskId)?.mode === 'practice';
    const why = pretend ? 'Practice only. Nothing will really run.' : command ? 'This will run on your computer.' : ['Read', 'Glob', 'Grep'].includes(p.tool) ? `This is outside ${a.name}'s own folder.` : ['Write', 'Edit'].includes(p.tool) ? `This would change something outside ${a.name}'s normal files.` : `${a.name} wants to use ${p.tool}.`;
    return el('div', { className: 'approval' },
      el('h2', { textContent: command ? `${a.name} wants to run a command` : ['Read', 'Glob', 'Grep'].includes(p.tool) ? `${a.name} wants to read this` : ['Write', 'Edit'].includes(p.tool) ? `${a.name} wants to change this` : `${a.name} needs your OK` }),
      el('p', { textContent: why }), el('pre', { textContent: p.detail, tabIndex: 0 }),
      el('div', { className: 'row' }, el('button', { className: 'go', textContent: 'Allow once', onclick: say('allow') }), el('button', { textContent: 'No', onclick: say('deny') }),
        el('button', { textContent: command ? 'Allow all commands for this task' : 'Allow all like this for this task', onclick: say('allow-task') })));
  }));
}

function drawWho() {
  const a = agentOf(selected), w = $('#who');
  if (w.dataset.id !== a.id) {
    w.dataset.id = a.id;
    const name = el('input', { value: a.name, maxLength: 20, title: 'Click to rename' }); name.setAttribute('aria-label', 'Agent name');
    name.onchange = async () => { if (await act(() => window.resort.rename(a.id, name.value).then(() => true))() !== true) name.value = agentOf(a.id).name; };
    name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
    w.replaceChildren(el('div', { className: 'head' }, dot(a), name, el('span', { className: 'job', textContent: a.job })),
      el('div', { className: 'row' }, el('button', { textContent: 'Open folder', onclick: act(() => window.resort.openFolder(a.id)) }),
        el('button', { textContent: 'Fresh start', title: 'Forget the conversation so far. Files stay.', onclick: act(async () => { await window.resort.newConversation(a.id); $('#ask-note').textContent = 'Next task starts with a clean memory.'; }) })),
      el('div', { className: 'brain' }));
    const box = el('textarea', { rows: 5, maxLength: 6000, value: state.notes[a.id] || '', placeholder: 'Your brand, your style, things to always or never do' });
    box.setAttribute('aria-label', `Standing notes for ${a.name}`);
    box.onchange = act(() => window.resort.notes(a.id, box.value));
    w.append(el('details', { className: 'notes' }, el('summary', { textContent: 'Standing notes, sent with every task' }), box));
  }
  const b = w.querySelector('.brain'), br = a.brain, cur = br.provider === 'claude' ? 'claude' : `${br.provider}|${br.model}`, bKey = cur + (freeModels?.length || 0);
  if (b.dataset.key !== bKey) {
    b.dataset.key = bKey;
    if (a.claudeOnly) b.replaceChildren(el('b', { textContent: 'Brain' }), el('p', { textContent: 'Claude only, for web search' }));
    else {
      const opt = (value, textContent) => el('option', { value, textContent });
      const sel = el('select', { id: 'brain' }, opt('claude', 'Claude (your account)'), ...state.services.map((s) => {
        const models = [...s.models, ...(s.id === 'openrouter' && freeModels ? freeModels : [])];
        if (br.provider === s.id && !models.some((m) => m.id === br.model)) models.push({ id: br.model, name: br.model });
        return el('optgroup', { label: `Free from ${s.label}` }, ...models.map((m) => opt(`${s.id}|${m.id}`, m.name)));
      }));
      sel.value = cur; sel.onpointerdown = sel.onfocus = loadFree;
      sel.onchange = async () => { const [provider, model] = sel.value.split('|'); if (await act(() => window.resort.brain(a.id, { provider, model }).then(() => true))() !== true) sel.value = cur; };
      b.replaceChildren(el('label', { htmlFor: 'brain', textContent: 'Brain' }), sel);
    }
  }
  const title = w.querySelector('.head input'); if (document.activeElement !== title) title.value = a.name;
  w.querySelector('.dot').textContent = a.name[0];
  $('#prompt').placeholder = a.hint; $('#ask-label').textContent = `Give ${a.name} a task`;
}

function duration(t) { const s = Math.max(0, Math.round(((t.endedAt || Date.now()) - t.startedAt) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; }

function taskView(t) {
  const live = LIVE.has(t.status), meta = el('div', { className: 'meta' }, el('span', { className: 'status ' + t.status, textContent: STATUS[t.status] }));
  if (t.startedAt && t.status !== 'interrupted') { const d = el('span', { textContent: duration(t) }); if (live) d.dataset.live = t.id; meta.append(d); }
  if (t.mode === 'practice') meta.append(el('span', { textContent: 'Practice' }));
  else if (t.brain && t.brain.provider !== 'claude') meta.append(el('span', { textContent: 'Free model' }));
  meta.append(live ? el('button', { textContent: t.status === 'queued' ? 'Cancel' : 'Stop', onclick: act(() => window.resort.stop(t.id)) })
    : t.status !== 'done' ? el('button', { textContent: 'Try again', onclick: act(() => window.resort.submit(t.agentId, t.prompt)) }) : '');
  const box = el('article', { className: 'task' }, el('h3', { textContent: t.prompt }), meta);
  const log = () => el('ul', { className: 'log' }, ...t.log.map((l) => el('li', { className: l.kind, textContent: l.text })));
  if (t.result) box.append(el('p', { className: 'result', textContent: t.result }));
  if (t.error) box.append(el('p', { className: 'result bad', textContent: t.error }));
  if (t.files?.length) box.append(el('div', { className: 'files' }, ...t.files.map((f) => el('button', { textContent: f, title: 'Open this file', onclick: act(() => window.resort.openFile(t.agentId, f)) }))));
  if (live) box.append(log());
  else if (t.log.length) {
    const d = el('details', { open: openLogs.has(t.id) }, el('summary', { textContent: `What happened (${t.log.length} steps)` }), log());
    d.ontoggle = () => { d.open ? openLogs.add(t.id) : openLogs.delete(t.id); }; box.append(d);
  }
  return box;
}

let feedKey = '';
function drawFeed(jump) {
  const ts = tasksOf(selected).slice().reverse(), key = selected + agentOf(selected).name + ts.map((t) => t.id + t.status + (t.log.at(-1)?.at || '') + t.log.length).join();
  if (key === feedKey && !jump) return; feedKey = key;
  const f = $('#feed'), atEnd = f.scrollHeight - f.scrollTop - f.clientHeight < 60, a = agentOf(selected);
  f.replaceChildren(...(ts.length ? ts.map(taskView) : [el('p', { className: 'empty', textContent: `${a.name} has no tasks yet. ${a.hint}, and watch the island.` })]));
  if (atEnd || jump) f.scrollTop = f.scrollHeight;
}

/** The name boxes in Settings, built fresh each time it opens. */
function drawNames() {
  const note = $('#names-note'); note.textContent = 'Click a name and type. It saves when you press Enter or click away.';
  $('#names').replaceChildren(...active().map((a) => {
    const box = el('input', { value: a.name, maxLength: 20, autocomplete: 'off', spellcheck: false });
    box.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } };
    box.onchange = async () => {
      const old = agentOf(a.id).name;
      try { await window.resort.rename(a.id, box.value); box.value = box.value.trim(); note.textContent = `${old} is now ${box.value}.`; }
      catch (e) { box.value = old; note.textContent = e.message; }
    };
    return el('label', {}, a.job, box);
  }));
}

const KEY_PAGE = { zai: 'z.ai/manage-apikey/apikey-list', openrouter: 'openrouter.ai/settings/keys' };
/** One key box per free service, built fresh each time Settings opens. */
function drawKeys() {
  $('#keys').replaceChildren(...state.services.flatMap((s) => {
    const id = `key-${s.id}`, box = el('input', { id, type: 'password', autocomplete: 'off', spellcheck: false, placeholder: 'Paste the key here' });
    const note = el('p', { className: 'hint', textContent: s.hasKey ? 'A key is saved.' : `Make a free key at ${KEY_PAGE[s.id]}` }); note.setAttribute('aria-live', 'polite');
    const remove = el('button', { textContent: 'Remove', hidden: !s.hasKey }), save = el('button', { className: 'go', textContent: 'Save key' });
    save.onclick = async () => {
      save.disabled = true; note.textContent = 'Checking...';
      try { note.textContent = (await window.resort.saveKey(s.id, box.value)).note; box.value = ''; remove.hidden = false; } catch (e) { note.textContent = e.message; }
      save.disabled = false;
    };
    remove.onclick = async () => { try { await window.resort.removeKey(s.id); note.textContent = 'Key removed.'; remove.hidden = true; } catch (e) { note.textContent = e.message; } };
    return [el('label', { htmlFor: id, textContent: s.label }), el('div', { className: 'row key' }, box, save, remove), note];
  }));
}

function drawUpdate() {
  const u = state.update, go = $('#update-go');
  const view = {
    off: [`Version ${u.version}. This copy is not connected to GitHub, so it cannot update itself.`],
    idle: [`Version ${u.version}`, 'Check for updates', 'updateCheck'],
    latest: [`Version ${u.version}. You have the newest one.`, 'Check again', 'updateCheck'],
    checking: ['Checking...'],
    available: [`Version ${u.next} is ready to download.`, 'Download', 'updateDownload'],
    downloading: [`Downloading, ${u.percent || 0}%`],
    ready: [`Version ${u.next} is downloaded.`, 'Restart and update', 'updateInstall'],
    error: [u.error, 'Try again', 'updateCheck'],
  }[u.status];
  $('#update-text').textContent = view[0]; go.hidden = !view[1]; go.textContent = view[1] || '';
  go.onclick = async () => { try { await window.resort[view[2]](); } catch (e) { $('#update-text').textContent = e.message; } };
  const pill = $('#update-pill'); pill.hidden = !['available', 'ready'].includes(u.status); pill.textContent = u.status === 'ready' ? 'Update ready' : 'Update available';
}

function drawTop() {
  drawUpdate();
  const live = state.settings.mode === 'live';
  $('#mode-practice').setAttribute('aria-pressed', !live); $('#mode-live').setAttribute('aria-pressed', live);
  $('#mode-note').textContent = live ? 'Real work, uses your account limits' : 'Pretend work, costs nothing';
  if (document.activeElement !== $('#model')) $('#model').value = state.settings.model;
  $('#parallel').value = state.settings.maxParallel; $('#workspace').textContent = state.workspace;
}

function draw(jump) { drawTop(); drawCrew(); drawApprovals(); drawWho(); drawFeed(jump); for (const a of active()) world.go(a.id, state.stations[a.id]?.station || 'pool'); }

function drawList() {
  const groups = [['claude', 'Ready to add next', 'These only need Claude Code.'], ['service', 'Need an outside service', 'You would sign up and add a key. Most charge for use.'], ['guard', 'Need safety rules first', 'They touch money, your disk or live sites.']];
  $('#list-body').replaceChildren(...groups.flatMap(([k, title, note]) => [el('h3', { textContent: title }), el('p', { className: 'hint', textContent: note }),
    el('ul', {}, ...state.agents.filter((a) => !a.active && a.needs === k).map((a) => el('li', {}, el('b', { textContent: a.job }), el('span', { textContent: a.note }), el('small', { textContent: 'From your list: ' + a.covers }))))]));
}

const put = (n, p, dy) => { n.style.display = p.on ? '' : 'none'; if (p.on) n.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, ${dy})`; };
function drawLabels() {
  for (const [n, s] of signs) put(n, world.project(s.at), '-50%');
  const placed = [];
  for (const a of active()) {
    const n = tags.get(a.id), d = doing(a.id), p = world.project(world.headOf(a.id));
    // Tags that would cover each other are stacked. Sizes are estimated, so no layout work per frame.
    const half = Math.max(a.name.length * 8 + 22, d.kind === 'idle' ? 0 : Math.min(232, d.text.length * 7.4 + 22)) / 2, h = d.kind === 'idle' ? 26 : 56;
    for (let hit; p.on && (hit = placed.find((q) => Math.abs(q.x - p.x) < q.half + half && p.y > q.y - q.h && q.y > p.y - h));) p.y = hit.y - hit.h - 2;
    if (p.on) placed.push({ x: p.x, y: p.y, half, h });
    put(n, p, '-100%');
    n.className = 'tag ' + d.kind; if (n.children[1].textContent !== a.name) n.children[1].textContent = a.name;
    n.children[0].hidden = d.kind === 'idle'; if (n.children[0].textContent !== d.text) n.children[0].textContent = d.text;
  }
}

async function start() {
  state = await window.resort.state();
  world = new World($('#island'), active());
  for (const s of world.signs) { const n = el('div', { className: 'sign', textContent: s.title }); signs.push([n, s]); $('#labels').append(n); }
  for (const a of active()) { const n = el('div', { className: 'tag' }, el('span'), el('b')); tags.set(a.id, n); $('#labels').append(n); }
  selected = active()[0].id; world.select(selected, false); draw(true);
  window.resort.onState((s) => { state = s; draw(); });

  const canvas = $('#island'); let down;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) { const id = world.pick(e.clientX, e.clientY); if (id) select(id); } });
  canvas.addEventListener('pointermove', (e) => canvas.classList.toggle('over', !e.buttons && !!world.pick(e.clientX, e.clientY)));
  new ResizeObserver(() => { world.resize(); world.render(); drawLabels(); }).observe($('#stage'));

  $('#overview').onclick = () => world.overview();
  $('#mode-practice').onclick = act(() => window.resort.settings({ mode: 'practice' }));
  $('#mode-live').onclick = act(() => window.resort.settings({ mode: 'live' }));
  $('#open-list').onclick = () => { drawList(); $('#list').showModal(); };
  $('#open-settings').onclick = () => { drawNames(); drawKeys(); $('#settings').showModal(); };
  $('#parallel').onchange = act((e) => window.resort.settings({ maxParallel: Number(e.target.value) }));
  $('#model').onchange = act((e) => window.resort.settings({ model: e.target.value }));
  $('#update-pill').onclick = () => $('#open-settings').click();
  $('#arena').onclick = act(async () => {
    const text = $('#prompt').value.trim(); if (!text) { $('#ask-note').textContent = 'Type your question first.'; $('#prompt').focus(); return; }
    await window.resort.arena(text); $('#ask-note').textContent = 'Copied. Press Ctrl+V in Arena. Chats there can become public.';
  });
  $('#ask').onsubmit = async (e) => {
    e.preventDefault(); const box = $('#prompt'), text = box.value.trim(); if (!text) { box.focus(); return; }
    if (await act(() => window.resort.submit(selected, text))()) { box.value = ''; $('#ask-note').textContent = ''; }
  };
  $('#prompt').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#ask').requestSubmit(); } };
  setInterval(() => { drawCrew(); for (const n of document.querySelectorAll('[data-live]')) { const t = state.tasks.find((x) => x.id === n.dataset.live); if (t) n.textContent = duration(t); } }, 1000);

  if (TEST) { window.__t = { world, frame: (n = 1, dt = 1 / 30) => { for (let i = 0; i < n; i++) world.step(dt); world.render(); drawLabels(); } }; window.__t.frame(); return; }
  let last = performance.now();
  const loop = (now) => { requestAnimationFrame(loop); const dt = Math.min(0.1, (now - last) / 1000); last = now; world.step(dt); world.render(); drawLabels(); };
  requestAnimationFrame(loop);
}
start().catch((e) => { document.body.replaceChildren(el('p', { className: 'result bad', textContent: `The resort could not open: ${e.message}` })); });
