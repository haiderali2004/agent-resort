'use strict';
// Lets the website agent find files in the bins and use the ones the user approves. One of these is made for each task.
// The agent sees names and short codes, never paths, and nothing is copied before the user has ticked it.
const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { BINS, binOf, extOf } = require('./file-kinds');
const { isInside } = require('./inside');

const MAX_HITS = 30, HEAVY = { pictures: 2e6, videos: 25e6 };
const codeOf = (id) => createHash('sha256').update(id).digest('hex').slice(0, 8);
const nameOf = (rel) => rel.split('/').pop();
const kindOf = (rel) => BINS.find((b) => b.id === binOf(rel));
const sizeText = (n) => (n < 1000 ? `${n} bytes` : n < 1e6 ? `${(n / 1e3).toFixed(0)} KB` : `${(n / 1e6).toFixed(1)} MB`);
const plain = (s) => String(s || '').replace(/[\s\p{Cc}]+/gu, ' ').trim();

/** A name that works in a link and on every computer. */
function safeName(name, kind) {
  const ext = extOf(name), stem = (ext ? name.slice(0, -ext.length - 1) : name).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-|-$/g, '') || kind.one.replace(/ /g, '-');
  return { stem: /^(con|prn|aux|nul|com\d|lpt\d)$/.test(stem) ? `file-${stem}` : stem, ext: ext ? `.${ext}` : '' };
}

async function sameBytes(a, b) {
  let x, y;
  try {
    [x, y] = [await fs.promises.open(a), await fs.promises.open(b)];
    if ((await x.stat()).size !== (await y.stat()).size) return false;
    const p = Buffer.alloc(1 << 20), q = Buffer.alloc(1 << 20);
    for (;;) { const n = (await x.read(p, 0, p.length)).bytesRead, m = (await y.read(q, 0, q.length)).bytesRead; if (n !== m || !p.subarray(0, n).equals(q.subarray(0, m))) return false; if (!n) return true; }
  } catch { return false; } finally { await x?.close(); await y?.close(); }
}

/** Copy into `dir` without ever replacing a different file. The same file already there is simply used. */
async function copyIn(src, dir, { stem, ext }) {
  for (let i = 1; ; i++) {
    const file = `${stem}${i > 1 ? `-${i}` : ''}${ext}`, full = path.join(dir, file);
    try { await fs.promises.copyFile(src, full, fs.constants.COPYFILE_EXCL); return { file, isNew: true }; }
    catch (e) { if (e.code !== 'EEXIST') throw e; if (await sameBytes(src, full)) return { file, isNew: false }; }
  }
}

class SiteFiles {
  /** @param {object} o  { bins, agent, cwd, free, who, titleOf, approve, onUse }: approve shows the list and returns the ticked codes */
  constructor(o) { Object.assign(this, o); this.refused = new Set(); this.done = new Map(); }

  _there(id) { try { const full = this.bins.pathOf(id), st = fs.statSync(full); return st.isFile() ? { full, size: st.size, at: st.mtimeMs } : null; } catch { return null; } }

  /** Files in the bins that fit the words, best first. Deleted ones are left out. */
  search({ text = '', type } = {}) {
    const words = plain(text).toLowerCase().split(' ').filter(Boolean), hits = [];
    for (const [id, r] of this.bins.items) {
      if (type && binOf(r.rel) !== type) continue;
      const row = { id, r, agent: plain(this.who(r.agentId)?.name || r.name), title: plain(r.title || this.titleOf(r)) }, all = `${nameOf(r.rel)} ${row.agent} ${row.title} ${kindOf(r.rel).one}`.toLowerCase();
      row.fit = words.filter((w) => all.includes(w)).length; if (!words.length || row.fit) hits.push(row);
    }
    hits.sort((a, b) => b.fit - a.fit || b.r.at - a.r.at); const out = []; let more = false;
    for (const h of hits) { const st = this._there(h.id); if (!st) continue; if (out.length === MAX_HITS) { more = true; break; } out.push({ code: codeOf(h.id), name: plain(nameOf(h.r.rel)), type: kindOf(h.r.rel).one, size: sizeText(st.size), date: new Date(h.r.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }), agent: h.agent, title: h.title }); }
    return { files: out, more };
  }

  /** Ask for files, then copy the ticked ones into the website's assets folder. One request at a time, so a no counts for the next one too. */
  use(o) { const go = () => this._use(o); return (this.turn = (this.turn || Promise.resolve()).then(go, go)); }

  async _use({ folder, files }) {
    const site = path.resolve(this.cwd, String(folder ?? '')), dir = path.join(site, 'assets');
    if (!isInside(this.cwd, dir) || path.relative(this.cwd, site).split(path.sep).some((p) => p.startsWith('.'))) throw new Error('The website folder must be inside your own folder.');
    const byCode = new Map([...this.bins.items.keys()].map((id) => [codeOf(id), id])), out = { used: [], refused: [], missing: [] }, ask = [], seen = new Set();
    for (const { code, why } of files) {
      const id = byCode.get(String(code)); if (!id) { out.missing.push(plain(code).slice(0, 40)); continue; }
      if (seen.has(id)) continue; seen.add(id);
      const r = this.bins.items.get(id), name = plain(nameOf(r.rel)), st = this._there(id), kind = kindOf(r.rel);
      if (this.done.has(`${dir}|${id}`)) out.used.push(this.done.get(`${dir}|${id}`));
      else if (this.refused.has(id)) out.refused.push(name);
      else if (!st) out.missing.push(name);
      else ask.push({ id, st, kind, row: { key: codeOf(id), name, bin: kind.id, type: kind.one, size: st.size, why: plain(why).slice(0, 200), heavy: st.size > (HEAVY[kind.id] ?? Infinity), agentId: r.agentId, rel: r.rel, at: r.at } });
    }
    if (!ask.length) return out;
    const n = ask.length, picks = await this.approve(ask.map((a) => a.row), { title: `${this.agent.name} wants to use ${n === 1 ? 'a file' : `${n} files`} from the bins`, why: 'Ticked files are copied into the website. The originals stay as they are.', warn: this.free && ask.some((a) => a.kind.id === 'documents') ? 'This agent runs on a free model. The service may keep any document text it reads.' : '' });
    const ok = ask.filter((a) => picks.includes(a.row.key)); for (const a of ask) if (!ok.includes(a)) { this.refused.add(a.id); out.refused.push(a.row.name); }
    if (!ok.length) return out;
    this.onUse({ start: ok[0].kind.id }); if (!isInside(this.cwd, dir)) throw new Error('The website folder must be inside your own folder.'); fs.mkdirSync(dir, { recursive: true });
    for (const a of ok) {
      const now = this._there(a.id); if (!now || now.size !== a.st.size || now.at !== a.st.at) { out.missing.push(`${a.row.name} (it changed or went away after the user looked at it)`); continue; }
      const { file, isNew } = await copyIn(now.full, dir, safeName(a.row.name, a.kind)), rel = path.relative(this.cwd, path.join(dir, file)).split(path.sep).join('/');
      if (isNew) this.bins.addCopy(`${this.agent.id}/${rel}`); // so the bins never list it a second time
      const got = { name: a.row.name, link: `assets/${file}`, bin: a.kind.id, heavy: a.row.heavy, size: sizeText(a.st.size) }; this.done.set(`${dir}|${a.id}`, got); out.used.push(got); this.onUse({ name: a.row.name, path: rel });
    }
    return out;
  }
}

/** What the agent is told, with a ready piece of HTML for each file. */
function useText({ used, refused, missing }) {
  const html = { pictures: (l) => `<img src="${l}" alt="SAY WHAT IT SHOWS">`, videos: (l) => `<video src="${l}" controls preload="metadata"></video>`, audio: (l) => `<audio src="${l}" controls></audio>`, documents: (l) => `<a href="${l}" download>Download NAME IT</a>` };
  return [
    used.length && `Copied. Links are relative to the website's folder; from a page in a subfolder, start with ../\n${used.map((u) => `- ${u.name}: ${html[u.bin]?.(u.link) || u.link}${u.heavy ? ` (${u.size}, slow to load: tell the user)` : ''}`).join('\n')}\nList these files by name at the end of your answer.`,
    refused.length && `The user said no to: ${refused.join(', ')}. Go on without them and do not ask for them again in this task.`,
    missing.length && `Not in the bins any more: ${missing.join(', ')}. Search again if you need something like it.`,
  ].filter(Boolean).join('\n\n') || 'No files were asked for.';
}

module.exports = { SiteFiles, safeName, useText };
