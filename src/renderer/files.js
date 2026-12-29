// The panel that opens from a bin: a list with search and filter, and a viewer.
import { BINS } from '../main/file-kinds.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k != null)); return n; };
export function icon(id, size = 24) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', BINS.find((b) => b.id === id).icon); s.append(p); return s;
}
const when = (at) => new Date(at).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const bytes = (n) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1e3).toFixed(0)} KB` : `${(n / 1e6).toFixed(1)} MB`);
export const url = (f) => `resort-file://${f.agentId}/${f.rel.split('/').map(encodeURIComponent).join('/')}`;
const PAGE = 80;

let bin = null, items = [], open = null, shown = PAGE, rev = -1, load = 0;

export async function openBin(id) {
  bin = BINS.find((b) => b.id === id); open = null; shown = PAGE; items = null; rev = -1; $('#files-find').value = '';
  $('#files-icon').replaceChildren(icon(id)); $('#files-icon').style.background = bin.color; $('#files-title').textContent = bin.title;
  $('#files-who').replaceChildren(el('option', { value: '', textContent: 'All agents' })); $('#files-list').replaceChildren(); show();
  if (!$('#files').open) $('#files').showModal();
  await refresh();
}

/** Called on every update. Reads the bin again only when a file was added or changed. */
export async function refresh(newest = rev + 1) {
  if (!bin || !$('#files').open || newest === rev) return;
  rev = newest; const mine = ++load, asked = bin.id;
  let got; try { got = await window.resort.bin(asked); } catch (e) { got = []; $('#files-note').textContent = e.message; }
  if (mine !== load || bin?.id !== asked) return;
  items = got;
  const sel = $('#files-who'), was = sel.value, who = new Map(items.map((f) => [f.agentId, f.agent]));
  sel.replaceChildren(el('option', { value: '', textContent: 'All agents' }), ...[...who].sort((a, b) => a[1].localeCompare(b[1])).map(([value, textContent]) => el('option', { value, textContent }))); sel.value = who.has(was) ? was : '';
  if (!open) list(); // a file being looked at is never pulled away
}

const tell = async (note, fn) => { try { await fn(); } catch (e) { note.textContent = e.message; } };

function list() {
  const q = $('#files-find').value.trim().toLowerCase(), who = $('#files-who').value, hits = items.filter((f) => (!who || f.agentId === who) && (!q || `${f.rel} ${f.agent}`.toLowerCase().includes(q)));
  const word = (n) => `${n} ${n === 1 ? bin.one : `${bin.one}s`}`;
  $('#files-note').textContent = !items.length ? '' : hits.length === items.length ? word(items.length) : `${hits.length} of ${word(items.length)}`;
  $('#files-tools').hidden = !items.length;
  const box = $('#files-list'), top = box.scrollTop;
  box.replaceChildren(...(hits.length ? hits.slice(0, shown).map(row) : [el('div', { className: 'none' }, icon(bin.id, 44), el('p', { textContent: items.length ? 'No file matches that.' : bin.empty }))]));
  if (hits.length > shown) box.append(el('button', { className: 'more', textContent: `Show ${Math.min(PAGE, hits.length - shown)} more`, onclick: () => { shown += PAGE; list(); } }));
  box.scrollTop = top;
}

function row(f) {
  const pic = el('span', { className: 'pic' }, icon(bin.id));
  if (!f.missing && (f.preview === 'picture' || f.preview === 'video')) {
    const quick = /\.(png|jpe?g|mp4|mov|m4v|webm)$/i.test(f.file), img = el('img', { loading: 'lazy', alt: '' }); // others are shown as they are
    img.onload = () => pic.replaceChildren(img); img.onerror = () => img.remove(); img.src = quick ? `${url(f)}?small&v=${f.at}` : url(f); pic.append(img);
  }
  const folder = f.rel.includes('/') ? f.rel.slice(0, f.rel.lastIndexOf('/')) : '';
  const main = el('button', { className: 'file', title: f.rel, onclick: () => view(f) }, pic, el('span', { className: 'fname' }, el('b', { textContent: f.file }), folder ? el('small', { textContent: `in ${folder}` }) : null, f.missing ? el('small', { className: 'gone', textContent: 'File not found' }) : null),
    el('span', { className: 'by' }, dot(f), el('span', { textContent: f.agent })), el('time', { textContent: when(f.at) }));
  const go = el('button', { textContent: 'Open', disabled: f.missing, onclick: () => tell($('#files-note'), () => window.resort.binOpen(f.id)) }); go.setAttribute('aria-label', `Open ${f.file}`);
  return el('div', { className: 'filerow' }, main, go);
}
function dot(f) { const d = el('i', { className: 'who-dot' }); d.style.background = f.color || '#a9b7bd'; return d; }

function show() { $('#files-view').hidden = !open; $('#files-list').hidden = !!open; $('#files-back').hidden = !open; $('#files-tools').hidden = !!open || !items?.length; $('#files-note').textContent = ''; }

function view(f) {
  open = f; show();
  const stage = el('div', { className: `stage ${f.missing ? 'plain' : f.preview || 'plain'}` }), note = el('p', { className: 'bad' }); note.setAttribute('role', 'alert');
  const plain = (text) => { stage.className = 'stage plain'; stage.replaceChildren(icon(bin.id, 64), el('p', { textContent: text })); };
  if (f.missing) plain('File not found. It was moved or deleted from its folder.');
  else if (f.preview === 'picture') stage.append(el('img', { src: `${url(f)}?v=${f.at}`, alt: f.file, onerror: () => plain('This picture cannot be shown here. Open it instead.') }));
  else if (f.preview === 'video' || f.preview === 'audio') { const m = el(f.preview, { src: url(f), controls: true, preload: 'metadata', onerror: () => plain('This file cannot be played here. Open it instead.') }); m.setAttribute('controlslist', 'nodownload nofullscreen noremoteplayback'); stage.append(m); }
  else if (f.preview === 'page') { const w = el('iframe', { src: url(f), title: `Preview of ${f.file}` }); w.setAttribute('sandbox', 'allow-scripts'); stage.append(w); }
  else if (f.preview === 'pdf') stage.append(el('iframe', { src: url(f), title: f.file }));
  else if (f.preview === 'text') window.resort.binText(f.id).then((r) => { if (open === f) stage.replaceChildren(el('pre', { tabIndex: 0, textContent: r.text + (r.cut ? '\n\n[Only the start is shown here. Open the file to see the rest.]' : '') })); }, (e) => { if (open === f) plain(e.message); });
  else plain('No preview for this kind of file.');
  const act = (textContent, className, fn) => el('button', { textContent, className, disabled: f.missing, onclick: () => tell(note, fn) });
  $('#files-view').replaceChildren(stage, el('div', { className: 'about' }, el('div', {}, el('b', { textContent: f.file }), el('p', {}, dot(f), ` ${f.agent}, ${when(f.at)}, ${bytes(f.size)}`)),
    el('div', { className: 'row' }, act('Open', 'go', () => window.resort.binOpen(f.id)), act('Show in folder', '', () => window.resort.binShow(f.id)))), note);
  $('#files-back').focus();
}

/** A link to a file inside a previewed page. The page cannot open it; the user can, with this button. */
function linkFrom(e) {
  const frame = $('#files-view iframe'); if (open?.preview !== 'page' || !frame || e.source !== frame.contentWindow || typeof e.data?.resortLink !== 'string') return;
  let rel; try { const u = new URL(e.data.resortLink); if (u.protocol !== 'resort-file:' || u.hostname !== open.agentId) return; rel = decodeURIComponent(u.pathname).replace(/^\/+/, ''); } catch { return; }
  const agentId = open.agentId, bad = el('span', { className: 'bad' }); $('#files-view .link-ask')?.remove();
  $('#files-view .stage').after(el('div', { className: 'link-ask row' }, el('span', { textContent: `This link opens ${rel.split('/').pop()}` }), el('button', { className: 'go', textContent: 'Open file', onclick: () => tell(bad, () => window.resort.openFile(agentId, rel)) }), bad));
}

export function setupFiles() {
  window.addEventListener('message', linkFrom);
  const d = $('#files'); let downOutside = false;
  const outside = (e) => { const r = d.getBoundingClientRect(); return e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom); };
  d.addEventListener('pointerdown', (e) => { downOutside = outside(e); });
  d.addEventListener('click', (e) => { if (downOutside && outside(e)) d.close(); });
  window.resort.onEscape(() => { if (d.open && document.activeElement?.tagName === 'IFRAME') d.close(); });
  d.addEventListener('close', () => { if (d.open) return; /* already opened for another bin */ bin = open = null; load++; $('#files-view').replaceChildren(); }); // also stops a playing video
  $('#files-back').onclick = () => { open = null; $('#files-view').replaceChildren(); show(); list(); };
  $('#files-find').oninput = $('#files-who').onchange = () => { shown = PAGE; if (items) list(); };
}
