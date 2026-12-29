// The question about files from the bins: one list with previews, and a tick for each file.
import { bytes, icon, url } from './files.js';

const off = new Map(); // approval id -> unticked files, so the ticks stay when the cards are drawn again

/** `answer` sends the decision with the ticked files. */
export function filesCard(p, el, answer) {
  const { files, title, why, warn } = p.ask; if (!off.has(p.id)) off.set(p.id, new Set()); const not = off.get(p.id);
  const go = el('button', { className: 'go use-these', onclick: () => answer('allow', files.filter((f) => !not.has(f.key)).map((f) => f.key)) });
  const count = () => { const n = files.length - not.size; go.textContent = n === files.length ? 'Use these' : `Use these (${n})`; go.disabled = !n; }; count();
  return el('div', { className: 'approval' }, el('h2', { textContent: title }), el('p', { textContent: why }), warn ? el('p', { className: 'use-warn', textContent: warn }) : null,
    el('div', { className: 'use-list' }, ...files.map((f) => {
      const tick = el('input', { type: 'checkbox', checked: !not.has(f.key), onchange: () => { if (tick.checked) not.delete(f.key); else not.add(f.key); count(); } });
      const note = (textContent) => el('small', { className: 'use-note', textContent });
      return el('label', {}, tick, preview(f, el), el('span', {}, el('b', { textContent: f.name }), el('small', { textContent: `${f.type}, ${bytes(f.size)}` }), el('span', { textContent: f.why }),
        f.bin === 'documents' ? note('May contain private information') : null, f.heavy ? note(`Large ${f.type}: it can make the site slow`) : null));
    })),
    el('div', { className: 'row' }, go, el('button', { className: 'use-none', textContent: 'Use none', onclick: () => answer('deny') })));
}

function preview(f, el) {
  const pic = el('span', { className: 'pic' }, icon(f.bin)); if (f.bin !== 'pictures' && f.bin !== 'videos') return pic;
  const small = /\.(png|jpe?g|mp4|mov|m4v|webm)$/i.test(f.rel); if (f.bin === 'videos' && !small) return pic;
  const img = el('img', { alt: '' }); img.onload = () => pic.replaceChildren(img); img.src = `${url(f)}?${small ? 'small&' : ''}v=${f.at}`; pic.append(img); img.onerror = () => img.remove(); return pic;
}
