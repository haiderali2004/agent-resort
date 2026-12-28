// The Routines window: the list, the form, the blanks and the preview.
import { MAX_NAME, MAX_TEXT, blanksOf, fillBlanks } from '../main/routines.js';

const $ = (s) => document.querySelector(s);
let app, el;

/** `o` gives the state, a way to load it again, a way to show an agent, and the element maker. */
export function setupRoutines(o) { app = o; el = o.el; $('#open-routines').onclick = () => list(); }

const agents = () => app.state().agents.filter((a) => a.active);
const agentOf = (id) => agents().find((a) => a.id === id);
const problem = () => el('p', { className: 'bad', role: 'alert' });

function show(title, ...kids) {
  $('#routines-title').textContent = title; $('#routines-body').replaceChildren(...kids.filter(Boolean));
  if (!$('#routines').open) $('#routines').showModal();
}

function picker(id) {
  const there = agentOf(id);
  const s = el('select', { id: 'r-agent' }, there ? null : el('option', { value: '', textContent: 'Pick an agent' }), ...agents().map((a) => el('option', { value: a.id, textContent: a.name === a.job ? a.name : `${a.name}, ${a.job}` })));
  s.value = there ? id : ''; return s;
}

function list() {
  const all = app.state().routines, bad = problem();
  show('Routines', el('p', { className: 'hint', textContent: all.length ? 'You see the full text before anything is sent.' : 'No routines yet. Press "Save as routine" on a finished task to make one.' }), bad,
    el('ul', {}, ...all.map((r) => {
      const a = agentOf(r.agentId), remove = el('button', { className: 'r-delete', textContent: 'Delete' });
      remove.onclick = async () => {
        if (remove.textContent === 'Delete') { remove.textContent = 'Yes, delete it'; return; }
        try { await window.resort.deleteRoutine(r.id); await app.reload(); list(); } catch (e) { bad.textContent = e.message; }
      };
      return el('li', { className: 'routine' }, el('b', { textContent: r.name }), el('small', { className: a ? '' : 'gone', textContent: a ? `For ${a.name}` : 'Its agent was removed' }), el('p', { textContent: r.text }),
        el('div', { className: 'row' }, el('button', { className: 'go r-run', textContent: 'Run', onclick: () => run(r) }), el('button', { className: 'r-edit', textContent: 'Edit', onclick: () => edit(r) }), remove));
    })));
}

/** From a finished task. Its attached files stay behind. */
export function saveTask(t) {
  const line = t.prompt.split('\n')[0].replace(/[[\]]/g, '').trim(), name = line.length > MAX_NAME ? line.slice(0, MAX_NAME).replace(/\s+\S*$/, '') : line;
  edit({ name, agentId: t.agentId, text: t.prompt }, !!t.attached?.length);
}

function edit(r, hadFiles = false) {
  const name = el('input', { id: 'r-name', maxLength: MAX_NAME, autocomplete: 'off', value: r.name }), who = picker(r.agentId), text = el('textarea', { id: 'r-text', rows: 7, maxLength: MAX_TEXT, value: r.text });
  const blanks = el('p', { className: 'hint' }), bad = problem();
  const count = () => { const b = blanksOf(text.value); blanks.textContent = b.length ? `Blanks to fill in each time: ${b.map((x) => x.label).join(', ')}` : 'To make a blank, use square brackets, such as [business].'; };
  text.oninput = count; count();
  const form = el('form', { className: 'r-form', noValidate: true }, el('label', {}, 'Routine name', name), el('label', {}, 'Agent', who), el('label', {}, 'Task text', text), blanks,
    hadFiles ? el('p', { className: 'hint', textContent: 'The files attached to that task are not saved with the routine.' }) : null, bad,
    el('div', { className: 'row' }, el('button', { type: 'submit', className: 'go', id: 'r-save', textContent: 'Save routine' }), el('button', { type: 'button', textContent: 'Back to the list', onclick: list })));
  form.onsubmit = async (e) => {
    e.preventDefault(); bad.textContent = '';
    try { await window.resort.saveRoutine({ id: r.id, name: name.value, agentId: who.value, text: text.value }); await app.reload(); list(); } catch (err) { bad.textContent = err.message; }
  };
  show(r.id ? 'Edit routine' : 'Save as routine', form); name.focus(); name.select();
}

function run(r, values = new Map(), agentId = r.agentId) {
  const blanks = blanksOf(r.text), there = agentOf(agentId), bad = problem();
  if (!blanks.length && there) return preview(r, values, agentId);
  const who = there ? null : picker(agentId);
  const boxes = blanks.map((b) => [b.key, el('input', { maxLength: 2000, autocomplete: 'off', value: values.get(b.key) || '' }), b.label]);
  const form = el('form', { className: 'r-form', noValidate: true }, who ? el('label', {}, 'The agent for this routine was removed. Pick another', who) : null, ...boxes.map(([, box, label]) => el('label', {}, label, box)), bad,
    el('div', { className: 'row' }, el('button', { type: 'submit', className: 'go', id: 'r-preview', textContent: 'Preview' }), el('button', { type: 'button', textContent: 'Back to the list', onclick: list })));
  form.onsubmit = (e) => {
    e.preventDefault(); const got = new Map(boxes.map(([key, box]) => [key, box.value])), to = who ? who.value : agentId;
    if (!to) { bad.textContent = 'Pick an agent.'; return; }
    try { fillBlanks(r.text, got); } catch (err) { bad.textContent = err.message; return; }
    preview(r, got, to);
  };
  show(r.name, form); form.querySelector('select, input').focus();
}

function preview(r, values, agentId) {
  const a = agentOf(agentId); if (!a) { run(r, values, agentId); return; }
  let full; try { full = fillBlanks(r.text, values); } catch (e) { list(); $('#routines-body .bad').textContent = e.message; return; }
  const text = el('pre', { textContent: full, tabIndex: 0 }), bad = problem(), send = el('button', { className: 'go', id: 'r-send', textContent: 'Send' });
  send.onclick = async () => {
    if (!agentOf(agentId)) { run(r, values, agentId); return; } // removed while this was open
    send.disabled = true; bad.textContent = '';
    try { await window.resort.submit(agentId, full); } catch (e) { bad.textContent = e.message; send.disabled = false; return; }
    $('#routines').close();
    if (agentId !== r.agentId) await window.resort.saveRoutine({ ...r, agentId }).catch(() => {}); // remember the new agent; the task is already on its way
    await app.show(agentId);
  };
  const back = blanksOf(r.text).length ? el('button', { textContent: 'Back', onclick: () => run(r, values, agentId) }) : el('button', { textContent: 'Back to the list', onclick: list });
  show(r.name, el('p', { className: 'hint', textContent: `This goes to ${a.name}${app.state().settings.mode === 'live' ? '' : ' as Practice, so no real work is done'}. Nothing is sent until you press Send.` }), text, bad, el('div', { className: 'row' }, send, back));
  text.focus(); // not Send, so pressing Enter twice cannot send
}
