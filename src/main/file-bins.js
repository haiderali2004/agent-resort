'use strict';
// The record behind the file bins. It only points at files in the agents' own folders: nothing is moved, copied or deleted.
const fs = require('fs');
const path = require('path');
const { binOf, previewOf } = require('./file-kinds');
const { isInside } = require('./inside');

class FileBins {
  constructor({ file, workspace }) {
    this.file = file; this.workspace = workspace; this.rev = 0;
    this.items = new Map(); // "agent/path" -> { agentId, rel, name, at, size, title }
    this.copies = new Set(); // "agent/path" of files copied out of the bins into a website, never listed again
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8')); for (const c of Array.isArray(saved.copies) ? saved.copies : []) if (typeof c === 'string') this.copies.add(c);
      for (const r of saved.files) if (typeof r?.agentId === 'string' && typeof r.rel === 'string') this.items.set(`${r.agentId}/${r.rel}`, r);
    } catch (e) {
      if (e.code !== 'ENOENT') try { fs.renameSync(file, `${file}.broken-${Date.now()}`); } catch { /* the folders are read again below */ }
    }
  }

  _save() {
    this.rev++; this._counts = null;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify({ files: [...this.items.values()], copies: [...this.copies] }));
    fs.renameSync(`${this.file}.tmp`, this.file);
  }

  addCopy(id) { this.copies.add(id); this._save(); }

  /** Save files an agent made, with a short title of the task. Returns the ones that are new or changed, so telling it twice changes nothing. */
  record(agent, files, { onlyNew = false, title = '' } = {}) {
    const out = [];
    for (const f of files) {
      const rel = f.split(path.sep).join('/'), id = `${agent.id}/${rel}`, old = this.items.get(id);
      if ((old && onlyNew) || this.copies.has(id)) continue;
      let st; try { st = fs.statSync(path.join(this.workspace, agent.id, f)); } catch { continue; }
      const at = Math.round(st.mtimeMs);
      if (old && old.at === at && old.size === st.size) continue;
      this.items.set(id, { agentId: agent.id, rel, name: agent.name, at, size: st.size, ...(title && { title }) });
      out.push({ id, bin: binOf(rel), isNew: !old });
    }
    if (out.length) this._save();
    return out;
  }

  counts() {
    if (!this._counts) { this._counts = {}; for (const r of this.items.values()) { const b = binOf(r.rel); this._counts[b] = (this._counts[b] || 0) + 1; } }
    return this._counts;
  }

  /** One bin, newest first. `who` gives the agent as it is called today, if it is still on the island. */
  list(bin, who = () => null) {
    return [...this.items].filter(([, r]) => binOf(r.rel) === bin).sort(([, a], [, b]) => b.at - a.at).map(([id, r]) => {
      const a = who(r.agentId); let size = r.size, missing = false;
      try { size = fs.statSync(path.join(this.workspace, r.agentId, r.rel)).size; } catch { missing = true; }
      return { id, file: r.rel.split('/').pop(), rel: r.rel, agentId: r.agentId, agent: a?.name || r.name, color: a?.color || null, at: r.at, size, missing, preview: previewOf(r.rel) };
    });
  }

  /** The real path of a recorded file. */
  pathOf(id) {
    const r = this.items.get(id); if (!r) throw new Error('That file is not in the bins.');
    const root = path.join(this.workspace, r.agentId), full = path.resolve(root, r.rel);
    if (!isInside(root, full) || !fs.existsSync(full)) throw new Error('File not found. It was moved or deleted.');
    return full;
  }
}
module.exports = { FileBins };
