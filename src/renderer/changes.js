// The App changes panel: what became of each App builder task.
import { laterVersion, statusOf } from '../main/app-changes.js';
import { waitingTasks } from '../main/queue.js';

const $ = (s) => document.querySelector(s);
let app, el, shown = '';

/** `o` gives the state, the element maker, and what the update line in Settings says and does. */
export function setupChanges(o) { app = o; el = o.el; $('#open-changes').onclick = openChanges; }

export function openChanges() { shown = ''; $('#changes-bad').textContent = ''; if (!$('#changes').open) $('#changes').showModal(); refreshChanges(); }

const date = (at) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Called on every update. Draws only when something in the list is different. */
export function refreshChanges() {
  if (!$('#changes').open) return;
  const s = app.state(), u = s.update, live = new Map(s.tasks.filter((t) => t.status === 'running' || t.status === 'waiting').map((t) => [t.id, t.status]));
  const rows = s.changes.map((c) => ({ c, ...statusOf(c, live.get(c.id), u.version), later: live.has(c.id) ? null : laterVersion(s.changes, c) }));
  const waiting = s.agents.filter((a) => a.active && a.builder).reduce((n, a) => n + waitingTasks(s.tasks, a.id).length, 0);
  const key = JSON.stringify([rows, u, waiting]); if (key === shown) return; shown = key;
  const body = $('#changes-body'), top = body.scrollTop, focus = document.activeElement?.dataset?.k;
  body.replaceChildren(el('p', { className: 'hint', textContent: `You have version ${u.version}.${waiting ? ` ${waiting} more ${waiting === 1 ? 'task is' : 'tasks are'} waiting with the Queue keeper.` : ''}` }),
    rows.length ? el('ul', {}, ...rows.map((r) => row(r, u))) : el('p', { className: 'hint', textContent: 'The App builder has not started a task yet.' }));
  body.scrollTop = top; if (focus) body.querySelector(`[data-k="${focus}"]`)?.focus();
}

function row({ c, status, label, note, update, later }, u) {
  return el('li', {}, el('b', { textContent: c.title }), el('span', { className: `c-status ${status}`, textContent: label }), el('time', { textContent: date(c.at) }),
    note ? el('p', { textContent: note }) : null, later ? el('p', { textContent: `Version ${later} was published after this and may include the change.` }) : null, update ? getIt(c, u) : null);
}

function getIt(c, u) {
  const [text, name, what] = app.updateView(u), go = name ? el('button', { className: 'go', textContent: name }) : null;
  if (go) { go.dataset.k = c.id; go.onclick = async () => { const bad = $('#changes-bad'); bad.textContent = ''; try { await window.resort[what](); } catch (e) { bad.textContent = e.message; } }; }
  // "You have the newest one" would be wrong here: this version was sent, but its installer is not there yet.
  const say = u.status === 'latest' ? 'The installer is not on GitHub yet. It usually takes 5 to 10 minutes.' : u.status === 'idle' ? '' : text;
  return el('div', { className: 'c-update' }, el('p', {}, el('b', { textContent: 'Update to get this' }), say ? el('span', { textContent: say }) : null), go);
}
