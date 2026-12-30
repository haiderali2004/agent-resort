import { World } from './world.js';
import { BINS } from '../main/file-kinds.js';
import { betterAgent, joinDrafts } from '../main/better-agent.js';
import { openBin, refresh, setupFiles } from './files.js';
import { saveTask, setupRoutines } from './routines.js';
import { drawTabs, membersOf, openDept, pickTab, setupDepartments, shown } from './departments.js';
import { openQueue, placeText, queueCards, refreshQueue, setupQueue } from './queue.js';
import { waitingTasks } from '../main/queue.js';
import { filesCard } from './use-files.js';
import { openChanges, refreshChanges, setupChanges } from './changes.js';
import { refreshUsage, setupUsage } from './usage.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
const TEST = location.hash === '#test';
const LIVE = new Set(['queued', 'running', 'waiting']);
const STATUS = { queued: 'Waiting for a turn', running: 'Working', waiting: 'Needs your OK', done: 'Done', failed: 'Did not finish', stopped: 'Stopped', interrupted: 'Cut off' };
let state, world, selected, drafts = {}, openLogs = new Set(), tags = new Map(), signs = [];

let freeModels = null;
async function loadFree() { if (freeModels || !state.services.find((s) => s.id === 'openrouter').hasKey) return; try { freeModels = await window.resort.freeModels(); drawWho(); } catch { /* offline: the automatic choice still works */ } }

let attached = []; const clips = {};
const fileName = (f) => f.split(/[\\/]/).pop();
function drawAttached() { $('#attached').replaceChildren(...attached.map((f) => el('button', { type: 'button', textContent: `${fileName(f)}  ×`, title: `Remove ${f}`, onclick: () => { attached = attached.filter((x) => x !== f); drawAttached(); drawFit(); } }))); }
const thumbs = new Map();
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
  const queued = ts.filter((t) => t.status === 'queued' && !t.hold);
  if (queued.length) return { kind: 'queued', text: state.paused[id] && !queued.some((t) => t.parentId) ? 'Tasks paused' : 'Waiting for a turn' };
  const last = ts.reduce((a, t) => ((t.endedAt || 0) > (a?.endedAt || 0) ? t : a), null);
  if (last && Date.now() - last.endedAt < 25000) {
    if (last.status === 'done') return { kind: 'done', text: 'Finished' };
    if (last.status === 'failed') return { kind: 'failed', text: 'Hit a problem' };
  }
  const a = agentOf(id);
  return { kind: 'idle', text: a?.lead ? 'Riding the duck' : a?.keeper ? 'Watching the logs' : 'By the pool' };
}

function select(id, follow = true) {
  drafts[selected] = $('#prompt').value; clips[selected] = attached; attached = clips[id] || []; drawAttached();
  selected = id; $('#prompt').value = drafts[id] || ''; if (shown && agentOf(id).dept !== shown) pickTab(null, false);
  world.select(id, follow); draw(true);
  $(`#crew [data-id="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const kept = new Set(); let fitKey = ''; // kept: agents whose current text stays with them
/** The line under the task box when another agent suits the text better. It only advises; sending never waits for it. */
function drawFit() {
  const text = $('#prompt').value; if (!text.trim()) kept.delete(selected);
  const fit = betterAgent({ text, current: agentOf(selected), agents: active(), files: attached }), to = kept.has(selected) ? null : fit?.to;
  const key = to ? `${selected}|${to.id}|${to.name}` : fit?.newVideo ? 'video' : ''; if (key === fitKey) return; fitKey = key;
  $('#fit').replaceChildren(...(to ? [el('p', { title: `${to.name}, ${to.job}` }, el('b', { textContent: to.name }), el('span', { textContent: 'is a better fit' })),
    el('button', { type: 'button', id: 'fit-switch', textContent: 'Switch', onclick: act(() => moveTo(to.id)) }), el('button', { type: 'button', id: 'fit-keep', textContent: 'Keep', onclick: () => { kept.add(selected); drawFit(); $('#prompt').focus(); } })]
    : key ? [el('p', { textContent: 'No agent can make a new video yet.' })] : []));
}
/** Take the text and files to another agent, without sending. */
function moveTo(id) {
  const box = $('#prompt'), both = joinDrafts({ text: box.value, files: attached }, { text: drafts[id] || '', files: clips[id] || [] });
  drafts[id] = both.text; clips[id] = both.files; box.value = ''; attached = []; kept.delete(selected);
  select(id); $('#ask-note').textContent = `Moved to ${agentOf(id).name}. Not sent yet.`; box.focus();
}

function dot(a) { const d = el('span', { className: 'dot', textContent: a.name[0] }); d.style.background = a.color; d.setAttribute('aria-hidden', 'true'); return d; }

function drawCrew() {
  const nav = $('#crew'), all = active(), many = all.length > 7, find = $('#find');
  drawTabs(); nav.classList.toggle('many', many); $('#stage').classList.toggle('many', many); find.hidden = !many; if (!many) find.value = '';
  const q = find.value.trim().toLowerCase(), show = q ? all.filter((a) => `${a.name} ${a.job}`.toLowerCase().includes(q)) : shown ? all.filter((a) => a.dept === shown) : all;
  const ids = show.map((a) => a.id + a.color).join() || 'none';
  if (nav.dataset.ids !== ids) { nav.dataset.ids = ids; nav.replaceChildren(...show.map((a) => { const b = el('button', { onclick: () => select(a.id) }, dot(a), el('span', { className: 'name' }), el('small')); b.dataset.id = a.id; return b; })); if (!show.length) nav.append(el('p', { className: 'none', textContent: 'No agent matches that.' })); }
  for (const b of nav.querySelectorAll('button')) {
    const a = agentOf(b.dataset.id), d = doing(a.id);
    b.className = d.kind; b.setAttribute('aria-pressed', a.id === selected);
    b.children[0].textContent = a.name[0]; b.children[1].textContent = a.name; b.children[2].textContent = d.text;
  }
}

let approvalKey = '';
function drawApprovals() {
  const cards = queueCards(), key = [...state.approvals.map((a) => a.id), ...cards.map((c) => c.key)].join('|'); if (key === approvalKey) return; approvalKey = key;
  $('#approvals').replaceChildren(...state.approvals.map((p) => {
    if (p.ask?.files) return filesCard(p, el, act((d, picks) => window.resort.answer(p.id, d, picks)));
    const a = agentOf(p.agentId), command = /^(Bash|PowerShell)$/.test(p.tool);
    const say = (d) => act(async () => { await window.resort.answer(p.id, d); });
    const pretend = state.tasks.find((t) => t.id === p.taskId)?.mode === 'practice';
    const ask = p.ask || {}, why = pretend ? 'Practice only. Nothing will really run.' : ask.why ? ask.why : command ? 'This will run on your computer.' : ['Read', 'Glob', 'Grep'].includes(p.tool) ? `This is outside ${a.name}'s own folder.` : ['Write', 'Edit'].includes(p.tool) ? `This would change something outside ${a.name}'s normal files.` : `${a.name} wants to use ${p.tool}.`;
    return el('div', { className: 'approval' },
      el('h2', { textContent: ask.title ? ask.title : command ? `${a.name} wants to run a command` : ['Read', 'Glob', 'Grep'].includes(p.tool) ? `${a.name} wants to read this` : ['Write', 'Edit'].includes(p.tool) ? `${a.name} wants to change this` : `${a.name} needs your OK` }),
      el('p', { textContent: why }), el('pre', { textContent: p.detail, tabIndex: 0 }),
      el('div', { className: 'row' }, el('button', { className: 'go', textContent: ask.yes || 'Allow once', onclick: say('allow') }), el('button', { textContent: 'No', onclick: say('deny') }),
        ask.once ? null : el('button', { textContent: ask.more ? ask.more : command ? 'Allow all commands for this task' : 'Allow all like this for this task', onclick: say('allow-task') })));
  }), ...cards.map((c) => c.make()));
}

function drawWho() {
  const a = agentOf(selected), w = $('#who'), shown = [a.id, a.job, a.color].join('|');
  if (w.dataset.id !== shown) {
    w.dataset.id = shown;
    const name = el('input', { value: a.name, maxLength: 30, title: 'Click to rename' }); name.setAttribute('aria-label', 'Agent name');
    name.onchange = async () => { if (await act(() => window.resort.rename(a.id, name.value).then(() => true))() !== true) name.value = agentOf(a.id).name; };
    name.onkeydown = (e) => { if (e.key === 'Enter') name.blur(); };
    w.replaceChildren(el('div', { className: 'head' }, dot(a), name, el('span', { className: 'job', textContent: a.job })),
      el('div', { className: 'row' }, el('button', { textContent: 'Open folder', onclick: act(() => window.resort.openFolder(a.id)) }),
        el('button', { textContent: 'Fresh start', title: 'Forget the conversation so far. Files stay.', onclick: act(async () => { await window.resort.newConversation(a.id); $('#ask-note').textContent = 'Next task starts with a clean memory.'; }) }),
        a.custom ? el('button', { textContent: 'Edit', onclick: () => openMaker(agentOf(a.id)) }) : null,
        a.builder ? el('button', { id: 'who-changes', textContent: 'App changes', onclick: openChanges }) : null),
      el('div', { className: 'in-dept' }), el('div', { className: 'brain' }));
    const box = el('textarea', { rows: 5, maxLength: 6000, value: state.notes[a.id] || '', placeholder: 'Your brand, your style, things to always or never do' });
    box.setAttribute('aria-label', `Standing notes for ${a.name}`);
    box.onchange = act(() => window.resort.notes(a.id, box.value));
    w.append(el('details', { className: 'notes' }, el('summary', { textContent: 'Standing notes, sent with every task' }), box));
  }
  const dp = w.querySelector('.in-dept'), dKey = JSON.stringify([a.id, a.dept, state.departments]);
  if (dp.dataset.key !== dKey) {
    dp.dataset.key = dKey; const sel = el('select', { id: 'in-dept' }, ...state.departments.map((d) => el('option', { value: d.id, textContent: d.name }))); sel.value = a.dept;
    sel.onchange = async () => { if (await act(() => window.resort.setDepartment(a.id, sel.value).then(() => true))() !== true) sel.value = a.dept; };
    dp.replaceChildren(el('label', { htmlFor: 'in-dept', textContent: 'Department' }), sel);
  }
  const b = w.querySelector('.brain'), br = a.brain, cur = br.provider === 'claude' ? 'claude' : `${br.provider}|${br.model}`, bKey = `${a.id}|${cur}|${freeModels?.length || 0}|${a.web}|${a.commands}`;
  if (b.dataset.key !== bKey) {
    b.dataset.key = bKey;
    if (a.claudeOnly) b.replaceChildren(el('b', { textContent: 'Brain' }), el('p', { textContent: a.builder ? 'Claude only' : 'Claude only, for web search' }));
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
      if (a.custom && cur !== 'claude' && (a.web || a.commands)) b.append(el('p', { className: 'wide', textContent: 'On a free model it cannot search the web or run commands.' }));
    }
  }
  const title = w.querySelector('.head input'); if (document.activeElement !== title) title.value = a.name;
  w.querySelector('.dot').textContent = a.name[0];
  $('#prompt').placeholder = a.hint; $('#ask-label').textContent = `Give ${a.name} a task`;
}

function duration(t) { const s = Math.max(0, Math.round(((t.endedAt || Date.now()) - t.startedAt) / 1000)); return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`; }

function taskView(t) {
  const live = LIVE.has(t.status), meta = el('div', { className: 'meta' }, el('span', { className: 'status ' + t.status, textContent: t.status === 'queued' ? placeText(state, t) : STATUS[t.status] }));
  if (t.startedAt && t.status !== 'interrupted') { const d = el('span', { textContent: duration(t) }); if (live) d.dataset.live = t.id; meta.append(d); }
  if (t.askedBy) meta.append(el('span', { textContent: `Asked by ${t.askedBy}` }));
  if (t.mode === 'practice') meta.append(el('span', { textContent: 'Practice' }));
  else if (t.brain && t.brain.provider !== 'claude') meta.append(el('span', { textContent: 'Free model' }));
  const hold = t.status === 'queued' && !t.parentId ? el('button', { textContent: t.hold ? 'Release' : 'Hold', onclick: act(() => window.resort.queue(t.hold ? 'releaseTask' : 'holdTask', t.id)) }) : null;
  meta.append(live ? el('span', { className: 'pair' }, hold, el('button', { textContent: t.status === 'queued' ? 'Cancel' : 'Stop', onclick: act(() => window.resort.stop(t.id)) }))
    : t.status !== 'done' ? el('button', { textContent: 'Try again', onclick: act(() => window.resort.submit(t.agentId, t.prompt, t.attached || [])) }) : el('button', { className: 'save-routine', textContent: 'Save as routine', onclick: () => saveTask(t) }));
  const box = el('article', { className: 'task' }, el('h3', { textContent: t.prompt }), t.attached?.length ? el('p', { className: 'with', textContent: `With ${t.attached.map(fileName).join(', ')}` }) : '', meta);
  const log = () => el('ul', { className: 'log' }, ...t.log.map((l) => el('li', { className: l.kind, textContent: l.text })));
  if (t.result) box.append(el('p', { className: 'result', textContent: t.result }));
  if (t.error) box.append(el('p', { className: 'result bad', textContent: t.error }));
  const pics = LIVE.has(t.status) ? [] : (t.files || []).filter((f) => /\.(png|jpe?g|mp4)$/i.test(f)).slice(0, 8);
  if (pics.length) box.append(el('div', { className: 'pics' }, ...pics.map((f) => {
    const b = el('button', { className: /mp4$/i.test(f) ? 'film' : '', title: `Open ${f}`, onclick: act(() => window.resort.openFile(t.agentId, f)) }), img = el('img', { alt: f }); b.append(img);
    const key = `${t.agentId}/${f}/${t.endedAt}`, show = (src) => { if (src) img.src = src; else b.remove(); };
    if (thumbs.has(key)) show(thumbs.get(key)); else window.resort.thumb(t.agentId, f).catch(() => null).then((src) => { thumbs.set(key, src); show(src); });
    return b;
  })));
  if (t.files?.length) box.append(el('div', { className: 'files' }, ...t.files.map((f) => el('button', { textContent: f, title: 'Open this file', onclick: act(() => window.resort.openFile(t.agentId, f)) }))));
  if (t.used?.length) box.append(el('p', { className: 'with', textContent: `Used from the bins: ${[...new Set(t.used.map((u) => u.name))].join(', ')}` }));
  if (live) box.append(log());
  else if (t.log.length) {
    const d = el('details', { open: openLogs.has(t.id) }, el('summary', { textContent: `What happened (${t.log.length} steps)` }), log());
    d.ontoggle = () => { d.open ? openLogs.add(t.id) : openLogs.delete(t.id); }; box.append(d);
  }
  return box;
}

let feedKey = '';
function drawFeed(jump) {
  // What waits comes last, in the order it will start. The rest is in the order it started.
  const mine = tasksOf(selected).slice().reverse(), at = (t) => t.startedAt || t.endedAt || t.createdAt, ts = [...mine.filter((t) => t.status !== 'queued').sort((a, b) => at(a) - at(b)), ...mine.filter((t) => t.status === 'queued')];
  const key = selected + agentOf(selected).name + ts.map((t) => t.id + (t.status === 'queued' ? placeText(state, t) + t.prompt : t.status) + (t.log.at(-1)?.at || '') + t.log.length).join();
  if (key === feedKey && !jump) return; feedKey = key;
  const f = $('#feed'), atEnd = f.scrollHeight - f.scrollTop - f.clientHeight < 60, a = agentOf(selected);
  f.replaceChildren(...(ts.length ? ts.map(taskView) : [el('p', { className: 'empty', textContent: `${a.name} has no tasks yet. ${a.hint}, and watch the island.` })]));
  if (atEnd || jump) f.scrollTop = f.scrollHeight;
}

/** The name boxes in Settings, built fresh each time it opens. */
function drawNames() {
  const note = $('#names-note'); note.textContent = 'Click a name and type. It saves when you press Enter or click away.';
  $('#names').replaceChildren(...active().map((a) => {
    const box = el('input', { value: a.name, maxLength: 30, autocomplete: 'off', spellcheck: false });
    box.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } };
    box.onchange = async () => {
      const old = agentOf(a.id).name;
      try { await window.resort.rename(a.id, box.value); box.value = box.value.trim(); note.textContent = `${old} is now ${box.value}.`; }
      catch (e) { box.value = old; note.textContent = e.message; }
    };
    return el('label', {}, a.job, box);
  }));
}

function cloudflareBox() {
  const mk = (id, label, type) => { const i = el('input', { id, type, autocomplete: 'off', spellcheck: false, placeholder: label }); i.setAttribute('aria-label', `Cloudflare ${label}`); return i; };
  const account = mk('cf-account', 'Account ID', 'text'), token = mk('cf-token', 'API token', 'password');
  const note = el('p', { className: 'hint', id: 'cf-note', textContent: state.imagesReady ? 'Saved.' : 'Both are on the Workers AI page at dash.cloudflare.com, under Use REST API.' }); note.setAttribute('aria-live', 'polite');
  const save = el('button', { className: 'go', id: 'cf-save', textContent: 'Save' }), remove = el('button', { textContent: 'Remove', hidden: !state.imagesReady });
  save.onclick = async () => {
    save.disabled = true; note.textContent = 'Checking...';
    try { note.textContent = (await window.resort.saveCloudflare(account.value, token.value)).note; account.value = token.value = ''; remove.hidden = false; } catch (e) { note.textContent = e.message; }
    save.disabled = false;
  };
  remove.onclick = async () => { try { await window.resort.removeKey('cloudflare'); note.textContent = 'Removed.'; remove.hidden = true; } catch (e) { note.textContent = e.message; } };
  return [el('label', { htmlFor: 'cf-account', textContent: 'Cloudflare, for pictures and captions' }), el('div', { className: 'cf' }, account, token), el('div', { className: 'row' }, save, remove), note];
}

const KEY_PAGE = { zai: 'z.ai/manage-apikey/apikey-list', openrouter: 'openrouter.ai/settings/keys' };
/** One key box per free service, built fresh each time Settings opens. */
function drawKeys() {
  $('#keys').replaceChildren(...cloudflareBox(), ...state.services.flatMap((s) => {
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

/** What to say about updates, and the button that goes with it: text, button, what it calls. */
function updateView(u) {
  return {
    off: [`Version ${u.version}. This copy is not connected to GitHub, so it cannot update itself.`],
    idle: [`Version ${u.version}`, 'Check for updates', 'updateCheck'],
    latest: [`Version ${u.version}. You have the newest one.`, 'Check again', 'updateCheck'],
    checking: ['Checking...'],
    available: [`Version ${u.next} is ready to download.`, 'Download', 'updateDownload'],
    downloading: [`Downloading, ${u.percent || 0}%`],
    ready: [`Version ${u.next} is downloaded.`, 'Restart and update', 'updateInstall'],
    error: [u.error, 'Try again', 'updateCheck'],
  }[u.status];
}
function drawUpdate() {
  const u = state.update, go = $('#update-go'), view = updateView(u);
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

/** Match the characters and name tags to the roster. */
function syncPeople() {
  const now = active();
  for (const a of now) {
    if (world.people.get(a.id)?.look !== a.color + a.hat) world.add(a);
    if (!tags.has(a.id)) { const n = el('div', { className: 'tag' }, el('span'), el('b')); tags.set(a.id, n); $('#labels').append(n); }
  }
  for (const id of [...world.people.keys()]) if (!now.some((a) => a.id === id)) { world.remove(id); tags.get(id)?.remove(); tags.delete(id); delete drafts[id]; }
  world.seat(state.departments.map((d) => ({ id: d.id, color: d.color, agents: now.filter((a) => a.dept === d.id).map((a) => a.id) })));
  if (!agentOf(selected)) { selected = now[0].id; $('#prompt').value = drafts[selected] || ''; world.select(selected, false); }
}

function draw(jump) { syncPeople(); drawTop(); drawCrew(); drawApprovals(); drawWho(); drawFit(); drawFeed(jump); for (const a of active()) world.go(a.id, state.stations[a.id]?.station || 'pool'); carryFiles(); flyDrones(); flyPigeons(); refresh(state.bins.rev); drawQueue(); refreshChanges(); refreshUsage(); }

let keepTag = null, said = '', noted = null; // noted: the task just sent, while the line under the box says where it stands
function drawQueue() {
  const ids = waitingTasks(state.tasks).map((t) => t.id), n = ids.length;
  world.keeper.show(ids, (id) => { const t = state.tasks.find((x) => x.id === id); return t?.startedAt && t.agentId; });
  keepTag?.setAttribute('aria-label', `Queue keeper, ${n} waiting ${n === 1 ? 'task' : 'tasks'}`); refreshQueue();
  if (!noted) return; const note = $('#ask-note'), t = state.tasks.find((x) => x.id === noted), on = t?.status === 'queued' && t.agentId === selected;
  if (note.textContent && note.textContent !== said) { noted = null; return; } // something newer is written there
  note.textContent = said = on ? placeText(state, t) : ''; if (!on) noted = null;
}

let lastDelivery = null; const onTheWay = {}, binTags = new Map(), calm = matchMedia('(prefers-reduced-motion: reduce)');
/** The files are already on record. Each bin's number waits for the pigeon, and is simply right after a restart. */
function flyPigeons() {
  const newest = state.deliveries.at(-1)?.n || 0;
  if (lastDelivery !== null) for (const d of state.deliveries) if (d.n > lastDelivery) {
    if (calm.matches) { for (const f of d.files) world.delivery.bump(f.bin); continue; }
    for (const f of d.files) if (f.isNew) onTheWay[f.bin] = (onTheWay[f.bin] || 0) + 1;
    world.delivery.send(d.agentId, d.files);
  }
  lastDelivery = newest; drawBins();
}
function drawBins() {
  for (const { id, title } of BINS) { const n = Math.max(0, (state.bins.counts[id] || 0) - (onTheWay[id] || 0)), b = binTags.get(id); if (b && b.count.textContent !== String(n)) { b.count.textContent = n; b.name.setAttribute('aria-label', `${title}, ${n} ${n === 1 ? 'file' : 'files'}`); } }
}
function setupBins() {
  BINS.forEach(({ id, title, color }, i) => {
    const name = el('button', { className: 'bin-name', textContent: title, onclick: () => pickBin(id) }), count = el('span', { className: 'bin-count' }); name.style.setProperty('--c', color);
    name.onpointerenter = name.onfocus = () => world.delivery.hover(id); name.onpointerleave = name.onblur = () => world.delivery.hover(null);
    $('#bins').append(name, count); const at = world.delivery.bins[i].at; binTags.set(id, { name, count, top: at.clone().add({ x: 0.1, y: 0, z: i % 2 ? 2.95 : 1.2 }), low: at.clone().add({ x: 0.62, y: 1.45, z: 0.5 }) });
  });
  world.delivery.onArrive = (f) => { if (!f.isNew) return; onTheWay[f.bin]--; drawBins(); const c = binTags.get(f.bin).count; c.classList.remove('up'); void c.offsetWidth; c.classList.add('up'); };
  world.setStill(calm.matches); calm.onchange = () => world.setStill(calm.matches);
}
const pickBin = act((id) => openBin(id));

let lastCarry = null;
/** The user approved files from the bins: the agent carries one to the workshop. */
function carryFiles() {
  const newest = state.carries.at(-1)?.n || 0;
  if (lastCarry !== null) for (const c of state.carries) if (c.n > lastCarry) world.carry(c.agentId, c.bin);
  lastCarry = newest;
}

let lastPickup = null;
/** One flight for each log the app really saved since the last look. */
function flyDrones() {
  const newest = state.pickups.at(-1)?.n || 0;
  if (lastPickup !== null) for (const p of state.pickups) if (p.n > lastPickup) world.fetch(p.agentId);
  lastPickup = newest;
}

function drawList() {
  const have = new Set(active().map((a) => a.preset)), full = !state.canAdd;
  const add = (a) => el('button', { className: 'go', textContent: 'Add', disabled: full, onclick: act(async () => { const id = await window.resort.addPreset(a.id); await arrived(id); $('#list').close(); }) });
  const groups = [['click', 'Ready-made', 'Added with one click, and you can edit them afterwards.'], ['claude', 'Coming later', 'These need more building first.'], ['service', 'Need an outside service', 'You would sign up and add a key. Most charge for use.'], ['guard', 'Need safety rules first', 'They touch money, your disk or live sites.']];
  $('#list-body').replaceChildren(
    el('div', { className: 'own' }, el('p', { textContent: full ? 'The island is full. Remove an agent you added to make room.' : 'Make your own: name it, write its instructions and choose what it may do.' }), el('button', { className: 'go', textContent: 'Make your own', disabled: full, onclick: () => { $('#list').close(); openMaker(); } })),
    ...groups.filter(([k]) => state.agents.some((a) => !a.active && a.needs === k && !have.has(a.id))).flatMap(([k, title, note]) => [el('h3', { textContent: title }), el('p', { className: 'hint', textContent: note }),
    el('ul', {}, ...state.agents.filter((a) => !a.active && a.needs === k && !have.has(a.id)).map((a) => el('li', { className: k === 'click' ? 'can' : '' }, el('b', { textContent: a.job }), el('span', { textContent: a.note }), el('small', { textContent: [k === 'click' && (a.free ? 'Uses the free Z.ai model' : 'Uses Claude'), a.covers && `From your list: ${a.covers}`].filter(Boolean).join('. ') }), k === 'click' ? add(a) : null)))]));
}

/** Wait for the state that holds the new agent, then walk the camera over. */
async function arrived(id) { state = await window.resort.state(); draw(); select(id); }

const COLORS = [['#e4577b', 'Pink'], ['#ff7a59', 'Coral'], ['#e8954a', 'Orange'], ['#f5b82e', 'Yellow'], ['#6fbf73', 'Green'], ['#4fc0b5', 'Teal'], ['#5fa8e0', 'Blue'], ['#9a86f0', 'Purple'], ['#c58be0', 'Lilac'], ['#a9b7bd', 'Grey']];
function openMaker(a) {
  $('#m-dept').replaceChildren(...(a ? [] : [el('option', { value: '', textContent: 'Choose for me, from the job' })]), ...state.departments.map((d) => el('option', { value: d.id, textContent: d.name }))); $('#m-dept').value = a?.dept || '';
  const color = a?.color || COLORS[Math.floor(Math.random() * COLORS.length)][0], colors = COLORS.some(([c]) => c === color) ? COLORS : [...COLORS, [color, 'Current']];
  $('#maker-title').textContent = a ? `Edit ${a.name}` : 'Make an agent'; $('#m-save').textContent = a ? 'Save changes' : 'Add to the island';
  $('#m-name').value = a?.name || ''; $('#m-job').value = a?.job || ''; $('#m-role').value = a?.role || ''; $('#m-hat').value = a?.hat || 'cap';
  $('#m-web').checked = !!a?.web; $('#m-commands').checked = !!a?.commands; $('#m-error').textContent = '';
  $('#m-colors').replaceChildren(...colors.map(([c, label]) => { const i = el('input', { type: 'radio', name: 'm-color', value: c, checked: c === color, title: label }); i.style.background = c; i.setAttribute('aria-label', label); return i; }));
  const cur = !a || a.brain.provider === 'claude' ? 'claude' : `${a.brain.provider}|${a.brain.model}`, brain = $('#m-brain');
  brain.replaceChildren(el('option', { value: 'claude', textContent: 'Claude (your account)' }), ...state.services.flatMap((s) => s.models.map((m) => el('option', { value: `${s.id}|${m.id}`, textContent: `${s.label}: ${m.name}, free` }))));
  if (![...brain.options].some((o) => o.value === cur)) brain.append(el('option', { value: cur, textContent: a.brain.model }));
  brain.value = cur;
  const limit = () => { const free = brain.value !== 'claude'; $('#m-web').disabled = $('#m-commands').disabled = free; $('#m-limit').textContent = free ? 'Free models cannot do these. Choose Claude to use them.' : 'It can always read and write files in its own folder.'; };
  brain.onchange = limit; limit();
  const remove = $('#m-remove'); remove.hidden = !a; remove.textContent = 'Remove agent';
  remove.onclick = async () => {
    if (remove.textContent === 'Remove agent') { remove.textContent = 'Yes, remove it'; $('#m-error').textContent = `${a.name} and its task history will go. Files in its folder stay${waitingTasks(state.tasks, a.id).length ? ', and its waiting tasks are held for another agent' : ''}. Its numbers on the Usage page stay for a month.${a.builder ? ' The App changes list stays too.' : ''}`; return; }
    try { await window.resort.removeAgent(a.id); $('#maker').close(); } catch (e) { $('#m-error').textContent = e.message; remove.textContent = 'Remove agent'; }
  };
  $('#maker-form').onsubmit = async (e) => {
    e.preventDefault();
    const [provider, model] = brain.value.split('|');
    const form = { name: $('#m-name').value, job: $('#m-job').value, role: $('#m-role').value, hat: $('#m-hat').value, dept: $('#m-dept').value, color: $('#m-colors input:checked').value, web: $('#m-web').checked, commands: $('#m-commands').checked };
    try {
      if (a) await window.resort.editAgent(a.id, form, { provider, model }); else await arrived(await window.resort.addAgent(form, { provider, model }));
      $('#maker').close();
    } catch (err) { $('#m-error').textContent = err.message; }
  };
  $('#maker-form').oninput = () => { $('#m-error').textContent = ''; };
  $('#maker').showModal(); $('#m-name').focus();
}

const put = (n, p, dy) => { n.style.display = p.on ? '' : 'none'; if (p.on) n.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, ${dy})`; };
function drawLabels() {
  for (const [n, s] of signs) put(n, world.project(s.at), '-50%');
  const placed = []; drawAreas(placed);
  for (const b of binTags.values()) { const at = world.project(b.top); put(b.name, at, '-50%'); if (at.on) placed.push({ x: at.x, y: at.y + 13, half: b.name.textContent.length * 4 + 10, h: 26 }); put(b.count, world.project(b.low), '-50%'); }
  put(keepTag, world.project(world.keeper.top), '-50%');
  // From far away a full island shows only the names that matter now. The rest appear on pointing at someone, or on coming closer.
  const quiet = active().length > 12 && world.camera.position.distanceTo(world.controls.target) > 36;
  for (const a of active()) {
    const n = tags.get(a.id), d = doing(a.id), p = world.project(world.headOf(a.id));
    if (quiet && d.kind === 'idle' && a.id !== pointed && a.id !== selected) p.on = false;
    // Tags that would cover each other are stacked. Sizes are estimated, so no layout work per frame.
    const half = Math.max(a.name.length * 8 + 22, d.kind === 'idle' ? 0 : Math.min(232, d.text.length * 7.4 + 22)) / 2, h = d.kind === 'idle' ? 26 : 56;
    for (let hit; p.on && (hit = placed.find((q) => Math.abs(q.x - p.x) < q.half + half && p.y > q.y - q.h && q.y > p.y - h));) p.y = hit.y - hit.h - 2;
    if (p.on) placed.push({ x: p.x, y: p.y, half, h });
    put(n, p, '-100%');
    n.className = 'tag ' + d.kind; if (n.children[1].textContent !== a.name) n.children[1].textContent = a.name;
    n.children[0].hidden = d.kind === 'idle'; if (n.children[0].textContent !== d.text) n.children[0].textContent = d.text;
  }
}

let pointed = null; // the agent under the pointer
const areaTags = [];
/** The name of each department on the ground beside its chairs. */
function drawAreas(placed) {
  const areas = world.areas || [];
  while (areaTags.length < areas.length) { const n = el('button', { className: 'area' }, el('span'), el('small')); n.onclick = () => openDept(n.dataset.id); areaTags.push(n); $('#bins').append(n); }
  areaTags.forEach((n, i) => {
    const g = areas[i], d = g && state.departments.find((x) => x.id === g.id); if (!d) { n.style.display = 'none'; return; }
    if (n.dataset.id !== d.id) n.dataset.id = d.id; if (n.children[0].textContent !== d.name) n.children[0].textContent = d.name; n.style.setProperty('--c', d.color);
    const who = new Set(membersOf(d.id).map((a) => a.id)), w = state.tasks.filter((t) => who.has(t.agentId) && (t.status === 'running' || t.status === 'waiting')).length, text = w ? `${w} working` : ''; if (n.children[1].textContent !== text) n.children[1].textContent = text; n.children[1].hidden = !w;
    const at = world.project(g.at); put(n, at, '-50%'); if (at.on) placed.push({ x: at.x, y: at.y + 14, half: d.name.length * 4.2 + (w ? 44 : 14), h: 28 }); // name tags step aside
  });
}

async function start() {
  state = await window.resort.state();
  world = new World($('#island'), active());
  for (const s of world.signs) { const n = el('div', { className: 'sign', textContent: s.title }); signs.push([n, s]); $('#labels').append(n); }
  const reload = async () => { state = await window.resort.state(); draw(); };
  setupBins(); setupFiles(); setupRoutines({ el, state: () => state, reload, show: arrived }); setupQueue({ el, state: () => state, reload, toast }); setupChanges({ el, state: () => state, updateView }); setupUsage({ el, state: () => state });
  keepTag = el('button', { className: 'bin-name', id: 'open-queue', textContent: 'Queue keeper', onclick: openQueue }); keepTag.style.setProperty('--c', '#2fb35f'); $('#bins').append(keepTag);
  setupDepartments({ el, dot, doing, state: () => state, reload, select, redraw: () => drawCrew(), fly: (id) => { if (!id) world.overview(); else if (!world.visit(id)) { const one = membersOf(id)[0]; if (one) world.select(one.id, true); } } });
  selected = active()[0].id; world.select(selected, false); draw(true);
  window.resort.onState((s) => { state = s; draw(); });

  const canvas = $('#island'); let down;
  canvas.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; });
  canvas.addEventListener('pointerup', (e) => { if (down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 5) { const { agent, bin, queue } = world.pick(e.clientX, e.clientY); if (agent) select(agent); else if (bin) pickBin(bin); else if (queue) openQueue(); } });
  canvas.addEventListener('pointermove', (e) => { const { agent, bin, queue } = e.buttons ? {} : world.pick(e.clientX, e.clientY); pointed = agent; canvas.classList.toggle('over', !!(agent || bin || queue)); world.delivery.hover(bin); });
  canvas.addEventListener('pointerleave', () => { pointed = null; world.delivery.hover(null); });
  new ResizeObserver(() => { world.resize(); world.render(); drawLabels(); }).observe($('#stage'));
  $('#depts').addEventListener('wheel', (e) => { if (!e.deltaX) { $('#depts').scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

  $('#attach').onclick = act(async () => { const got = await window.resort.pickFiles(); attached = [...new Set([...attached, ...got])].slice(0, 10); drawAttached(); drawFit(); $('#prompt').focus(); });
  $('#prompt').oninput = drawFit;
  $('#find').oninput = drawCrew;
  $('#find').onkeydown = (e) => { if (e.key === 'Enter') $('#crew button')?.click(); if (e.key === 'Escape') { e.target.value = ''; drawCrew(); } };
  $('#crew').addEventListener('wheel', (e) => { if (!e.deltaX) { $('#crew').scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  $('#overview').onclick = () => pickTab(null);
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
  const send = async (hold) => {
    const box = $('#prompt'), text = box.value.trim(); if (!text) { box.focus(); return; }
    const id = await act(() => window.resort.submit(selected, text, attached, hold))();
    if (id) { box.value = ''; attached = []; drawAttached(); $('#ask-note').textContent = ''; drawFit(); noted = id; await reload(); }
  };
  $('#ask').onsubmit = (e) => { e.preventDefault(); send(false); };
  $('#hold').onclick = () => send(true);
  $('#prompt').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('#ask').requestSubmit(); } };
  setInterval(() => { drawCrew(); for (const n of document.querySelectorAll('[data-live]')) { const t = state.tasks.find((x) => x.id === n.dataset.live); if (t) n.textContent = duration(t); } }, 1000);

  window.islandPhoto = () => world.photo(); // for the island planner
  if (TEST) { window.__t = { world, frame: (n = 1, dt = 1 / 30) => { for (let i = 0; i < n; i++) world.step(dt); world.render(); drawLabels(); } }; window.__t.frame(); return; }
  let last = performance.now();
  const loop = (now) => { requestAnimationFrame(loop); const dt = Math.min(0.1, (now - last) / 1000); last = now; world.step(dt); world.render(); drawLabels(); };
  requestAnimationFrame(loop);
}
start().catch((e) => { document.body.replaceChildren(el('p', { className: 'result bad', textContent: `The resort could not open: ${e.message}` })); });
