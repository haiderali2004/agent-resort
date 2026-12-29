// The Usage page: tokens per agent and per task, as the Claude Agent SDK reported them. No money and no guesses.
import { summarize } from '../main/usage.js';

const $ = (s) => document.querySelector(s), FEW = 8;
let app, el, days = 1, all = new Set(), shown = '';

export function setupUsage(o) {
  app = o; el = o.el;
  $('#open-usage').onclick = () => { shown = ''; days = 1; all.clear(); if (!$('#usage').open) $('#usage').showModal(); refreshUsage(); };
  for (const [id, n] of [['#usage-today', 1], ['#usage-week', 7]]) $(id).onclick = () => { days = n; all.clear(); refreshUsage(); };
}

const num = (n) => n.toLocaleString('en-GB'), many = (n) => `${num(n)} ${n === 1 ? 'task' : 'tasks'}`;
const time = (ms) => { const s = Math.max(1, Math.round(ms / 1000)), m = Math.floor(s / 60); return s < 60 ? `${s}s` : m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`; };
const took = (x) => (x.ms ? `Time ${time(x.ms)}${x.gave ? ', with the wait for others' : ''}` : 'Time not known');

/** Called on every update. Draws only when something on the page is different. */
export function refreshUsage() {
  if (!$('#usage').open) return;
  const s = app.state(), names = new Map(s.agents.map((a) => [a.id, a.name])), got = summarize(s.usage, days);
  $('#usage-today').setAttribute('aria-pressed', days === 1); $('#usage-week').setAttribute('aria-pressed', days === 7);
  const key = JSON.stringify([days, [...all], got, [...names]]); if (key === shown) return; shown = key;
  const body = $('#usage-body'), top = body.scrollTop;
  body.replaceChildren(section('claude', 'Claude', got.claude, names), section('free', 'Free models', got.free, names),
    el('p', { className: 'hint', textContent: 'Tokens are pieces of text, as reported by Claude Code when a task ends. New input was sent for the first time. Cached input is earlier text that was read again; it is not in the bars. "Not known" means no numbers were reported, for example because the task was stopped. Those tasks are missing from the totals. Not counted: Practice tasks, small helper requests Claude Code makes beside the conversation, and pictures and captions made by Cloudflare.' }));
  body.scrollTop = top;
}

function section(id, title, { total, agents, tasks }, names) {
  const box = el('section', {}, el('h3', { textContent: title })), nameOf = (r) => names.get(r.agentId) || r.name;
  if (!tasks.length) { box.append(el('p', { className: 'hint', textContent: `No ${id === 'claude' ? 'tasks with Claude' : 'tasks with a free model'} ${days === 1 ? 'today' : 'in the last 7 days'}.` })); return box; }
  box.append(el('div', { className: 'u-total' }, ...[['New input', total.in], ['Output', total.out], ['Cached input', total.cached]].map(([name, n]) => el('div', {}, el('b', { textContent: said(total, n, name) }), el('span', { textContent: name }))),
    el('div', {}, el('b', { textContent: num(total.tasks) }), el('span', { textContent: total.unknown ? `${total.tasks === 1 ? 'task' : 'tasks'}, ${num(total.unknown)} not known` : total.tasks === 1 ? 'task' : 'tasks' }))));
  if (agents.length) { const most = Math.max(...agents.map((a) => a.in + a.out)); box.append(el('h4', { textContent: 'By agent' }), el('ul', {}, ...agents.map((a) => row(nameOf(a), many(a.tasks), a, most, [a.unknown && a.unknown < a.tasks ? `${num(a.unknown)} not known` : '', took(a)])))); }
  const most = Math.max(...tasks.map((t) => t.in + t.out)), few = all.has(id) ? tasks : tasks.slice(0, FEW);
  box.append(el('h4', { textContent: 'By task' }), el('ul', {}, ...few.map((t) => {
    const name = `${nameOf(t)}${t.by ? `, asked by ${t.by}` : ''}`; if (!t.ended) return el('li', {}, el('b', { textContent: t.title }), el('span', { textContent: name }), el('p', { textContent: 'Still working. The numbers come when it ends.' }));
    const how = { failed: 'Did not finish', stopped: 'Stopped', interrupted: 'Cut off' }[t.ended];
    return row(t.title, name, t, most, [took(t), t.model || 'Model not known', how]);
  })));
  if (few.length < tasks.length) box.append(el('button', { className: 'more', textContent: `Show all ${tasks.length} tasks`, onclick: () => { all.add(id); refreshUsage(); } }));
  return box;
}

/** No answer uses zero input or output, so a zero there was not reported. Zero cached input is normal. */
const said = (x, n, name) => ((x.unknown === undefined ? x.known : x.unknown < x.tasks) && (n || name === 'Cached input') ? num(n) : 'Not known');

function row(title, side, x, most, more) {
  const part = (cls, n) => { const p = el('i', { className: cls }); p.style.width = `${most ? (n / most) * 100 : 0}%`; return p; }, known = x.unknown === undefined ? x.known : x.unknown < x.tasks;
  const bar = el('div', { className: 'u-bar' }, x.in ? part('in', x.in) : null, x.out ? part('out', x.out) : null); bar.setAttribute('aria-hidden', 'true');
  return el('li', {}, el('b', { textContent: title }), el('span', { textContent: side }), known ? bar : null,
    el('p', {}, ...(known ? [['New input', x.in, 'in'], ['Output', x.out, 'out'], ['Cached input', x.cached, '']].map(([name, n, cls]) => el('span', { className: cls, textContent: `${name} ${said(x, n, name).toLowerCase()}` })) : [el('span', { textContent: 'Tokens not known' })]), ...more.filter(Boolean).map((textContent) => el('span', { textContent }))));
}
