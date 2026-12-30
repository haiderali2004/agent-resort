// Department tabs above the agent cards, and the page of one department.
import { waitingTasks } from '../main/queue.js';

const $ = (s) => document.querySelector(s), LIVE = new Set(['running', 'waiting']);
let c, open = null, key = '', armed = false; // open: the department on the page. armed: Remove was pressed once
export let shown = null; // the tab that is on, or null for everyone

const dept = (id) => c.state().departments.find((d) => d.id === id);
export const membersOf = (id) => c.state().agents.filter((a) => a.active && a.dept === id);
const busy = (id) => { const who = new Set(membersOf(id).map((a) => a.id)); return c.state().tasks.filter((t) => who.has(t.agentId) && LIVE.has(t.status)); };
/** Departments with someone in them, in order. */
const staffed = () => c.state().departments.filter((d) => membersOf(d.id).length);

/** Show one department: its cards, and the camera over its place. */
export function pickTab(id, fly = true) { shown = id; c.redraw(); if (fly) c.fly(id); }

export function drawTabs() {
  if (shown && !membersOf(shown).length) shown = null;
  const list = staffed(), tab = (id, name, color, n, need) => {
    const b = c.el('button', { onclick: () => pickTab(id) }, color ? c.el('i') : null, c.el('span', { textContent: name }), n ? c.el('b', { className: need ? 'need' : '', textContent: need ? 'Needs your OK' : `${n} working` }) : null);
    b.setAttribute('aria-pressed', shown === id); if (color) b.style.setProperty('--c', color); return b;
  };
  const k = JSON.stringify([shown, list.map((d) => [d, membersOf(d.id).length, busy(d.id).map((t) => t.status)])]);
  if (k !== key) {
    key = k;
    $('#depts').replaceChildren(tab(null, 'Everyone'), ...list.map((d) => { const b = busy(d.id); return tab(d.id, d.name, d.color, b.length, b.some((t) => t.status === 'waiting')); }));
    $('#dept-open').hidden = !shown; if (shown) $('#dept-open').setAttribute('aria-label', `Open ${dept(shown).name}`);
  }
  if ($('#dept').open) drawPage();
}

export function openDept(id) { open = id; armed = false; $('#dept-task').value = ''; $('#dept-bad').textContent = ''; $('#dept').dataset.key = ''; drawPage(); if (!$('#dept').open) $('#dept').showModal(); $('#dept-task').focus(); }

const doIt = async (fn) => { $('#dept-bad').textContent = ''; try { await fn(); await c.reload(); return true; } catch (e) { $('#dept-bad').textContent = e.message; return false; } };

/** Who takes a task for the whole department: its only agent, or the Instructor who shares it out. */
function taker(id) { const m = membersOf(id), work = m.filter((a) => !a.lead); return work.length === 1 ? work[0] : c.state().agents.find((a) => a.active && a.lead) || null; }

function drawPage() {
  const d = dept(open); if (!d) { $('#dept').close(); return; }
  const s = c.state(), m = membersOf(d.id), ids = new Set(m.map((a) => a.id)), live = busy(d.id), day = new Date().setHours(0, 0, 0, 0);
  const done = s.tasks.filter((t) => ids.has(t.agentId) && t.status === 'done' && t.endedAt >= day).length, who = taker(d.id);
  const k = JSON.stringify([d, m.map((a) => [a.id, a.name, a.color, c.doing(a.id).text]), s.departments, live.length, done, who?.name, s.agents.filter((a) => a.active).map((a) => [a.name, a.dept]), armed]);
  if ($('#dept').dataset.key === k || (document.activeElement?.matches?.('#dept select'))) return; $('#dept').dataset.key = k;
  const name = $('#dept-name'); if (document.activeElement !== name) name.value = d.name; $('#dept').style.setProperty('--c', d.color);
  const n = (count, one, many) => c.el('li', {}, c.el('b', { textContent: count }), c.el('span', { textContent: count === 1 ? one : many }));
  $('#dept-stats').replaceChildren(n(m.length, 'agent', 'agents'), n(live.length, 'working now', 'working now'), n(waitingTasks(s.tasks).filter((t) => ids.has(t.agentId)).length, 'task waiting', 'tasks waiting'), n(done, 'finished today', 'finished today'));
  $('#dept-people').replaceChildren(...(m.length ? m.map((a) => {
    const to = c.el('select', {}, ...s.departments.map((x) => c.el('option', { value: x.id, textContent: x.name }))); to.value = a.dept; to.setAttribute('aria-label', `Department of ${a.name}`);
    to.onchange = async () => { to.blur(); await doIt(() => window.resort.setDepartment(a.id, to.value)); };
    const x = c.doing(a.id);
    return c.el('li', {}, c.el('button', { className: 'person', title: `Open ${a.name}`, onclick: () => { $('#dept').close(); c.select(a.id); } }, c.dot(a), c.el('span', { className: 'name', textContent: a.name }), c.el('small', { className: x.kind, textContent: x.kind === 'idle' ? a.job : x.text })), to);
  }) : [c.el('li', { className: 'none', textContent: 'Nobody is in this department yet. Choose someone below.' })]));
  const add = $('#dept-add'); add.replaceChildren(c.el('option', { value: '', textContent: 'Choose an agent' }), ...s.agents.filter((a) => a.active && a.dept !== d.id).map((a) => c.el('option', { value: a.id, textContent: `${a.name} (${dept(a.dept).name})` }))); add.value = '';
  $('#dept-send').disabled = !who || !m.some((a) => !a.lead);
  $('#dept-note').textContent = !m.some((a) => !a.lead) ? 'There is nobody here to do a task.' : !who ? 'Add the Instructor to share tasks out to a department. Until then, give tasks to one agent at a time.' : who.lead ? `${who.name} gets it and shares it out, using only this department.` : `${who.name} gets it.`;
  $('#dept-new').hidden = !s.canAddDepartment; const rm = $('#dept-remove'); rm.hidden = m.length > 0 || s.departments.length < 2; rm.textContent = armed ? 'Yes, remove it' : 'Remove department';
}

export function setupDepartments(tools) {
  c = tools; const name = $('#dept-name');
  $('#dept-open').onclick = () => openDept(shown);
  name.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); name.blur(); } };
  name.onchange = async () => { if (!await doIt(() => window.resort.department('rename', open, name.value))) name.value = dept(open).name; };
  $('#dept-add').onchange = async (e) => { const id = e.target.value; e.target.blur(); if (id) await doIt(() => window.resort.setDepartment(id, open)); };
  $('#dept-new').onclick = async () => { let id; if (await doIt(async () => { id = await window.resort.department('add'); })) { openDept(id); $('#dept-name').select(); } };
  $('#dept-remove').onclick = async () => { if (!armed) { armed = true; drawPage(); return; } const id = open; if (await doIt(() => window.resort.department('remove', id))) $('#dept').close(); };
  $('#dept-form').onsubmit = async (e) => {
    e.preventDefault(); const text = $('#dept-task').value.trim(), who = taker(open), d = dept(open); if (!text) { $('#dept-task').focus(); return; } if (!who) return;
    const team = membersOf(open).filter((a) => !a.lead).map((a) => a.name).join(', ');
    if (await doIt(() => window.resort.submit(who.id, who.lead ? `${text}\n\nUse only the ${d.name} department: ${team}.` : text, [], false))) { $('#dept').close(); c.select(who.id); }
  };
  $('#dept').addEventListener('close', () => { if (!$('#dept').open) open = null; });
}
