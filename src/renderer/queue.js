// The Queue keeper's panel, and the questions about paused tasks.
import { placeOf, waitingTasks } from '../main/queue.js';

const $ = (s) => document.querySelector(s);
let app, el, editing = null, shown = '';

/** `o` gives the state, a way to load it again, and the element maker. */
export function setupQueue(o) { app = o; el = o.el; $('#queue').addEventListener('close', () => { editing = null; shown = ''; }); }

const agentOf = (id) => app.state().agents.find((a) => a.active && a.id === id);
const fileName = (f) => f.split(/[\\/]/).pop();
const tasks = (n) => `${n} ${n === 1 ? 'task' : 'tasks'}`;

/** "Waiting: number 2 for App builder", as shown under the task box, in the task list and in the panel. */
export function placeText(state, t) {
  if (t.parentId) return 'Waiting for a turn';
  if (t.lost) return `Held. ${t.lost} was removed`;
  if (t.hold) return 'Held until you press Release';
  return `Waiting: number ${placeOf(state.tasks, t)} for ${state.agents.find((a) => a.id === t.agentId)?.name}${state.paused[t.agentId] ? ' (paused)' : ''}`;
}

const WHY = {
  restart: () => 'Paused since the app was closed.',
  failed: () => 'Paused: the task before did not finish.',
  stopped: () => 'Paused: the task before was stopped.',
  next: (a) => (a.builder ? 'Paused: the last change may still need publishing or updating.' : 'Paused.'),
};
const go = (what, ...args) => async () => {
  const bad = $('#queue-bad'); bad.textContent = '';
  try { if (what === 'stop') await window.resort.stop(...args); else await window.resort.queue(what, ...args); } catch (e) { if ($('#queue').open) bad.textContent = e.message; else app.toast(e.message); }
  await app.reload();
};

/** Questions that go with the other approvals. Returns what to show and a key that changes with it. */
export function queueCards() {
  const s = app.state(), out = [], old = Object.entries(s.paused).filter(([id, p]) => p.why === 'restart' && agentOf(id));
  const card = (key, title, text, detail, ...buttons) => out.push({ key, make: () => el('div', { className: 'approval' }, el('h2', { textContent: title }), el('p', { textContent: text }), detail ? el('pre', { textContent: detail, tabIndex: 0 }) : null, el('div', { className: 'row' }, ...buttons.map((b) => b()))) });
  if (old.length) {
    const n = old.reduce((sum, [id]) => sum + waitingTasks(s.tasks, id).length, 0);
    card(`restart${n}`, `${tasks(n)} from last time`, 'Paused since the app was closed. Nothing starts until you press Resume.', '', () => el('button', { className: 'go', id: 'queue-resume', textContent: 'Resume', onclick: go('resumeQueue') }), () => el('button', { textContent: 'Show them', onclick: openQueue }));
  }
  for (const [id, p] of Object.entries(s.paused)) {
    const a = agentOf(id), line = waitingTasks(s.tasks, id).filter((t) => !t.hold); if (!a || p.why === 'restart' || p.quiet || !line.length) continue;
    const title = p.why === 'next' ? `Start ${a.name}'s next task?` : `${a.name}'s last task ${p.why === 'failed' ? 'did not finish' : 'was stopped'}`;
    const text = a.builder ? `If the last change still needs publishing or updating, do that first. Next${line.length > 1 ? ` of ${line.length} tasks` : ''}:` : `Go on with the ${line.length === 1 ? 'task' : `${line.length} tasks`} waiting? Next:`;
    card([id, a.name, p.why, line.length, line[0].id, line[0].prompt].join(), title, text, line[0].prompt, () => el('button', { className: 'go queue-continue', textContent: 'Continue', onclick: go('continueQueue', id) }), () => el('button', { className: 'queue-keep', textContent: 'Keep waiting', onclick: go('keepWaiting', id) }));
  }
  return out;
}

export function openQueue() { editing = null; shown = ''; $('#queue-bad').textContent = ''; if (!$('#queue').open) $('#queue').showModal(); refreshQueue(); }

/** Called on every update. Leaves the panel alone while a text is being changed. */
export function refreshQueue() {
  if (!$('#queue').open) return;
  const s = app.state(), all = waitingTasks(s.tasks), now = s.tasks.filter((t) => t.status === 'running' || t.status === 'waiting');
  if (editing && all.some((t) => t.id === editing.id)) return;
  if (editing) { $('#queue-bad').textContent = 'That task has started or was cancelled, so your change was not saved. Your text:'; $('#queue-bad').append(el('pre', { textContent: editing.box.value })); editing = null; shown = ''; }
  const key = JSON.stringify([all.map((t) => [t.id, t.hold, t.lost, t.prompt, t.agentId]), s.paused, now.map((t) => t.id), s.agents.filter((a) => a.active).map((a) => [a.id, a.name])]);
  if (key === shown) return; shown = key;
  const focus = document.activeElement?.dataset?.k, body = $('#queue-body'), top = body.scrollTop;
  const lost = [...new Set(all.filter((t) => t.lost).map((t) => t.agentId))];
  body.replaceChildren(...(all.length ? [...s.agents.filter((a) => a.active).map((a) => [a, waitingTasks(s.tasks, a.id)]).filter(([, l]) => l.length).map(([a, l]) => agentGroup(s, a, l, now.find((t) => t.agentId === a.id))),
    ...lost.map((id) => lostGroup(s, waitingTasks(s.tasks, id)))] : [el('p', { className: 'hint', textContent: 'No tasks are waiting. Send a task to a busy agent, or press Hold, and it will lie here.' })]));
  body.scrollTop = top; if (focus) body.querySelector(`[data-k="${focus}"]`)?.focus();
}

function agentGroup(s, a, line, now) {
  const p = s.paused[a.id], d = el('span', { className: 'dot', textContent: a.name[0] }); d.style.background = a.color; d.setAttribute('aria-hidden', 'true');
  return el('section', {}, el('div', { className: 'q-head' }, d, el('h3', { textContent: a.name }), el('small', { textContent: now ? `Working on: ${now.prompt}` : 'Not working now' })),
    p ? el('div', { className: 'q-pause' }, el('p', { textContent: WHY[p.why](a) }), el('button', { className: 'go q-go', textContent: p.why === 'restart' ? 'Resume' : 'Continue', onclick: go('continueQueue', a.id) })) : null,
    el('ol', {}, ...line.map((t, i) => row(s, t, i, line.length))));
}
function lostGroup(s, line) {
  return el('section', {}, el('div', { className: 'q-head' }, el('h3', { textContent: `${line[0].lost} was removed` }), el('small', { textContent: 'Pick another agent for each task, then release it.' })), el('ol', {}, ...line.map((t, i) => row(s, t, i, line.length))));
}

function row(s, t, i, n) {
  const btn = (name, what, args, props = {}) => { const b = el('button', { textContent: name, onclick: go(what, t.id, ...args), ...props }); b.dataset.k = `${t.id}-${name}`; return b; };
  const li = el('li', {}), cancel = el('button', { className: 'q-cancel', textContent: 'Cancel' });
  cancel.onclick = () => { if (cancel.textContent === 'Cancel') cancel.textContent = 'Yes, cancel it'; else go('stop', t.id)(); };
  let pick = null;
  if (t.lost) { pick = el('select', {}, el('option', { value: '', textContent: 'Pick another agent' }), ...s.agents.filter((a) => a.active).map((a) => el('option', { value: a.id, textContent: a.name }))); pick.setAttribute('aria-label', 'Agent for this task'); pick.onchange = () => { if (pick.value) go('assignTask', t.id, pick.value)(); }; }
  li.append(el('small', { className: t.hold ? 'held' : '', textContent: `${placeText(s, t)}${t.mode === 'practice' ? '. Practice' : ''}` }), el('pre', { textContent: t.prompt, tabIndex: 0 }));
  if (t.attached?.length) li.append(el('small', { textContent: `With ${t.attached.map(fileName).join(', ')}` }));
  li.append(el('div', { className: 'row' }, pick, el('button', { className: 'q-edit', textContent: 'Edit', onclick: () => edit(t, li) }), btn('Move up', 'moveTask', [-1], { disabled: i === 0 }), btn('Move down', 'moveTask', [1], { disabled: i === n - 1 }),
    t.lost ? null : t.hold ? btn('Release', 'releaseTask', [], { className: 'go' }) : btn('Hold', 'holdTask', []), cancel));
  return li;
}

function edit(t, li) {
  if (editing) { editing.box.focus(); return; }
  const box = el('textarea', { rows: 6, maxLength: 20000, value: t.prompt }); box.setAttribute('aria-label', 'Task text'); editing = { id: t.id, box }; $('#queue-bad').textContent = '';
  const end = () => { editing = null; shown = ''; refreshQueue(); };
  li.replaceChildren(box, el('div', { className: 'row' }, el('button', { className: 'go', textContent: 'Save', onclick: async () => { try { await window.resort.queue('editTask', t.id, box.value); } catch (e) { $('#queue-bad').textContent = e.message; await app.reload(); return; } editing = null; shown = ''; await app.reload(); } }), el('button', { textContent: 'Do not change', onclick: end })));
  box.focus();
}
