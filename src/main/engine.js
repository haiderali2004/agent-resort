'use strict';
// The agent engine: one queue, a cap on parallel runs, approvals, stop, history.
// It knows nothing about Electron or 3D, so it can be tested on its own.
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { PROVIDERS } = require('./providers');
const { MAX_CUSTOM, PRESETS, cleanDef, toAgent } = require('./custom');

const MAX_LOG = 300;
const MAX_TASKS = 200;
const ACTIVE = new Set(['queued', 'running', 'waiting']);

// Which place on the island a tool belongs to.
function stationForTool(tool) {
  if (['Write', 'Edit', 'NotebookEdit'].includes(tool)) return 'workshop';
  if (['Read', 'Glob', 'Grep', 'WebSearch', 'WebFetch'].includes(tool)) return 'library';
  if (/^(Bash|PowerShell|KillShell|BashOutput|TaskOutput|TaskStop)$/.test(tool)) return 'engine';
  return 'gazebo';
}

function describeTool(tool, input = {}) {
  const base = (p) => (p ? String(p).split(/[\\/]/).pop() : 'a file');
  const cut = (s, n = 90) => { s = String(s || '').replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  switch (tool) {
    case 'Write': return `Writing ${base(input.file_path)}`;
    case 'Edit': return `Editing ${base(input.file_path)}`;
    case 'NotebookEdit': return `Editing ${base(input.notebook_path)}`;
    case 'Read': return `Reading ${base(input.file_path)}`;
    case 'Glob': return `Looking for ${cut(input.pattern, 50)}`;
    case 'Grep': return `Searching files for "${cut(input.pattern, 40)}"`;
    case 'WebSearch': return `Searching the web: ${cut(input.query, 60)}`;
    case 'WebFetch': return `Reading ${cut(input.url, 60)}`;
    case 'Bash': case 'PowerShell': return `Running ${cut(input.command, 70)}`;
    default: return `Using ${tool}`;
  }
}

class Engine extends EventEmitter {
  /**
   * @param {object} o
   * @param {Array}  o.agents     roster entries (only active ones can take tasks)
   * @param {string} o.dataFile   where history and settings are saved
   * @param {string} o.workspace  parent of every agent's own folder
   * @param {object} o.runners    { practice, live } - async ({agent, task, cwd, sessionId, signal, on}) => result
   */
  constructor({ agents, dataFile, workspace, runners, hasKey = () => true }) {
    super();
    this.dataFile = dataFile;
    this.workspace = workspace;
    this.runners = runners;
    this.hasKey = hasKey;
    this.approvals = new Map();
    this.controllers = new Map();
    this.stations = {};
    this.settings = { mode: 'practice', maxParallel: 2, model: '' };
    this.tasks = [];
    this.sessions = {};
    this.names = {};
    this.brains = {};
    this.notes = {};
    this.custom = [];
    this.closed = false;
    this._load();
    this.agents = [...agents, ...this.custom.map(toAgent)].map((a) => ({ ...a, name: this.names[a.id] || a.name }));
    for (const a of this.active()) a.brain = this._validBrain(a, this.brains[a.id]) || (PROVIDERS[a.brain] ? { provider: a.brain, model: PROVIDERS[a.brain].defaultModel } : { provider: 'claude' });
    for (const a of this.active()) fs.mkdirSync(this.cwd(a.id), { recursive: true });
  }

  active() { return this.agents.filter((a) => a.active); }
  agent(id) {
    const a = this.active().find((x) => x.id === id);
    if (!a) throw new Error(`No active agent called "${id}"`);
    return a;
  }
  cwd(agentId) { return path.join(this.workspace, agentId); }

  _load() {
    let raw;
    try { raw = fs.readFileSync(this.dataFile, 'utf8'); } catch { return; }
    try {
      const d = JSON.parse(raw);
      Object.assign(this.settings, d.settings);
      this.tasks = Array.isArray(d.tasks) ? d.tasks : [];
      this.sessions = d.sessions || {};
      this.names = d.names || {};
      this.brains = d.brains || {};
      this.notes = d.notes || {};
      this.custom = (d.custom || []).filter((c) => /^[a-z0-9-]{3,50}$/.test(c?.id)).flatMap((c) => { try { return [cleanDef(c, c.id)]; } catch { return []; } });
    } catch {
      // Keep the damaged file for inspection instead of overwriting it.
      try { fs.renameSync(this.dataFile, `${this.dataFile}.broken-${Date.now()}`); } catch {}
    }
    // Nothing survives a restart mid-run. Never restart work (and spend usage) silently.
    for (const t of this.tasks) if (ACTIVE.has(t.status)) {
      t.status = 'interrupted'; t.endedAt = t.endedAt || Date.now();
      t.error = 'The app closed before this finished.';
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const tmp = this.dataFile + '.tmp';
    const { settings, sessions, names, brains, notes, custom } = this;
    fs.writeFileSync(tmp, JSON.stringify({ settings, sessions, names, brains, notes, custom, tasks: this.tasks }));
    fs.renameSync(tmp, this.dataFile);
  }

  _changed(persist = false) { if (persist) this.save(); this.emit('change'); }

  snapshot() {
    const perAgent = {};
    const tasks = this.tasks.filter((t) => ACTIVE.has(t.status) || (perAgent[t.agentId] = (perAgent[t.agentId] || 0) + 1) <= 15);
    return {
      agents: this.agents,
      canAdd: this.custom.length < MAX_CUSTOM,
      tasks,
      settings: this.settings,
      services: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, models: p.models, hasKey: this.hasKey(id) })),
      notes: this.notes,
      workspace: this.workspace,
      stations: { ...this.stations },
      approvals: [...this.approvals.values()].map(({ resolve, ...a }) => a),
    };
  }

  setSettings(patch) {
    if (patch.mode === 'practice' || patch.mode === 'live') this.settings.mode = patch.mode;
    if (patch.maxParallel !== undefined) {
      const n = Math.round(Number(patch.maxParallel));
      if (n >= 1 && n <= 4) this.settings.maxParallel = n;
    }
    if (typeof patch.model === 'string') this.settings.model = patch.model.trim().slice(0, 80);
    this._changed(true);
    this._pump();
  }

  _nameFree(name, exceptId) {
    if (this.active().some((a) => a.id !== exceptId && a.name.toLowerCase() === name.toLowerCase())) throw new Error(`Another agent is already called ${name}.`);
  }

  /** Make a new agent from the form. Returns its id. */
  addAgent(form, brain) {
    if (this.custom.length >= MAX_CUSTOM) throw new Error(`The island is full. You can add ${MAX_CUSTOM} agents; remove one first.`);
    const slug = String(form?.job || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
    const def = cleanDef(form, `${slug || 'agent'}-${randomUUID().slice(0, 4)}`);
    this._nameFree(def.name);
    if (this.agents.some((a) => a.id === def.id) || fs.existsSync(this.cwd(def.id))) throw new Error('Please try that again.');
    const agent = toAgent(def);
    agent.brain = this._validBrain(agent, brain) || { provider: 'claude' };
    fs.mkdirSync(this.cwd(def.id), { recursive: true });
    this.brains[def.id] = agent.brain;
    this.custom.push(def); this.agents.push(agent);
    this._changed(true);
    return def.id;
  }

  /** Add a ready-made agent from the list. */
  addPreset(presetId) {
    if (!Object.hasOwn(PRESETS, presetId)) throw new Error('That agent is not ready yet.');
    if (this.custom.some((c) => c.preset === presetId)) throw new Error('That agent is already on the island.');
    const p = PRESETS[presetId], taken = (n) => this.active().some((a) => a.name.toLowerCase() === n.toLowerCase());
    let name = p.name; for (let i = 2; taken(name); i++) name = `${p.name} ${i}`;
    return this.addAgent({ ...p, name, preset: presetId }, p.brain);
  }

  /** Change an agent the user added. A task that is already running keeps its old instructions. */
  editAgent(agentId, form, brain) {
    const a = this.agent(agentId), i = this.custom.findIndex((c) => c.id === agentId);
    if (i < 0) throw new Error('Only agents you added can be edited.');
    const old = this.custom[i], def = cleanDef({ ...form, readAll: old.readAll, preset: old.preset, hint: old.hint }, agentId);
    this._nameFree(def.name, agentId);
    this.custom[i] = def; delete this.names[agentId];
    Object.assign(a, toAgent(def));
    if (brain && JSON.stringify(brain) !== JSON.stringify(a.brain)) this.setBrain(agentId, brain); else this._changed(true);
  }

  /** Take an agent off the island. Its folder and files stay on disk. */
  removeAgent(agentId) {
    const a = this.agent(agentId);
    if (!a.custom) throw new Error('Only agents you added can be removed.');
    if (this.tasks.some((t) => t.agentId === agentId && ACTIVE.has(t.status))) throw new Error(`${a.name} still has work. Stop it first.`);
    this.custom = this.custom.filter((c) => c.id !== agentId);
    this.agents = this.agents.filter((x) => x.id !== agentId);
    this.tasks = this.tasks.filter((t) => t.agentId !== agentId);
    for (const k of Object.keys(this.sessions)) if (k === agentId || k.startsWith(`${agentId}:`)) delete this.sessions[k];
    for (const m of [this.names, this.brains, this.notes, this.stations]) delete m[agentId];
    this._changed(true);
  }

  /** What the reporter reads: finished tasks from everyone else, newest first. */
  _recentWork(exceptId) {
    const name = (id) => this.agents.find((a) => a.id === id);
    const rows = this.tasks.filter((t) => t.agentId !== exceptId && !ACTIVE.has(t.status)).slice(0, 40).map((t) => {
      const a = name(t.agentId);
      return `## ${a ? `${a.name} (${a.job})` : t.agentId}: ${t.status}${t.mode === 'practice' ? ', practice' : ''}\n- When: ${new Date(t.endedAt || t.createdAt).toLocaleString('en-GB')}\n- Task: ${t.prompt.slice(0, 500)}\n- Folder: ../${t.agentId}\n- Files: ${(t.files || []).slice(0, 15).join(', ') || 'none'}\n- ${t.error ? 'Problem' : 'Result'}: ${(t.error || t.result || 'none').slice(0, 1200)}\n`;
    });
    return `# Recent work\n\nWritten by the app at ${new Date().toLocaleString('en-GB')}.\n\n${rows.join('\n') || 'Nobody has finished a task yet.'}\n`;
  }

  rename(agentId, name) {
    name = String(name || '').trim().slice(0, 20);
    if (!name) throw new Error('A name is needed');
    this._nameFree(name, agentId);
    this.agent(agentId).name = name;
    this.names[agentId] = name;
    this._changed(true);
  }

  _validBrain(agent, b) {
    if (b?.provider === 'claude') return { provider: 'claude' };
    // Only zero-price models get through, so an agent on a free service can never spend money.
    if (!agent.claudeOnly && Object.hasOwn(PROVIDERS, b?.provider ?? '') && PROVIDERS[b.provider].isFree(b.model)) return { provider: b.provider, model: b.model };
    return null;
  }

  /** Standing notes go with every task this agent gets. They stay on this computer. */
  setNotes(agentId, text) { this.agent(agentId); this.notes[agentId] = String(text || '').trim().slice(0, 6000); this._changed(true); }

  /** The name of someone who is working now, if anyone. */
  busy() { const t = this.tasks.find((x) => ACTIVE.has(x.status)); return t ? this.agent(t.agentId).name : null; }

  /** Choose which model an agent thinks with. Tasks already queued keep the one they were given. */
  setBrain(agentId, brain) {
    const a = this.agent(agentId), ok = this._validBrain(a, brain);
    if (!ok) throw new Error(a.claudeOnly ? `${a.name} needs web search, which only works with Claude here.` : 'Only free models can be used.');
    a.brain = this.brains[agentId] = ok;
    delete this.sessions[`${agentId}:${ok.provider}`]; // a different free model should not inherit half a conversation
    this._changed(true);
  }

  /** Forget the conversation so the next task starts fresh. Files stay. */
  newConversation(agentId) { this.agent(agentId); delete this.sessions[agentId]; for (const p of Object.keys(PROVIDERS)) delete this.sessions[`${agentId}:${p}`]; this._changed(true); }

  submit(agentId, prompt) {
    const { brain, name } = this.agent(agentId);
    prompt = String(prompt || '').trim();
    if (!prompt) throw new Error('The task is empty');
    if (this.settings.mode === 'live' && brain.provider !== 'claude' && !this.hasKey(brain.provider)) throw new Error(`${name} needs a ${PROVIDERS[brain.provider].label} key first. Add it in Settings.`);
    const task = { id: randomUUID(), agentId, prompt, brain: { ...brain }, mode: this.settings.mode, status: 'queued', createdAt: Date.now(), log: [], files: [] };
    this.tasks.unshift(task);
    if (this.tasks.length > MAX_TASKS) this.tasks = this.tasks.filter((t, i) => i < MAX_TASKS || ACTIVE.has(t.status));
    this._changed(true);
    this._pump();
    return task.id;
  }

  stop(taskId) {
    const t = this.tasks.find((x) => x.id === taskId);
    if (!t || !ACTIVE.has(t.status)) return false;
    if (t.status === 'queued') { t.status = 'stopped'; t.endedAt = Date.now(); this._changed(true); return true; }
    t.stopRequested = true;
    this.controllers.get(taskId)?.abort();
    return true;
  }

  answer(approvalId, decision) {
    const a = this.approvals.get(approvalId);
    if (!a) return false;
    if (!['allow', 'allow-task', 'deny'].includes(decision)) throw new Error('Unknown answer');
    a.resolve(decision);
    return true;
  }

  _pump() {
    if (this.closed) return;
    const busy = this.tasks.filter((t) => t.status === 'running' || t.status === 'waiting');
    const busyAgents = new Set(busy.map((t) => t.agentId));
    let free = this.settings.maxParallel - busy.length;
    // Oldest first; an agent does one task at a time so it never fights itself over files.
    for (const t of this.tasks.filter((x) => x.status === 'queued').reverse()) {
      if (free <= 0) break;
      if (busyAgents.has(t.agentId)) continue;
      busyAgents.add(t.agentId); free--;
      this._run(t);
    }
  }

  _log(task, kind, text) {
    task.log.push({ at: Date.now(), kind, text: String(text).slice(0, 6000) });
    if (task.log.length > MAX_LOG) task.log.splice(0, task.log.length - MAX_LOG);
  }

  _place(agentId, station, label) { this.stations[agentId] = { station, label, at: Date.now() }; }

  async _run(task) {
    const agent = this.agent(task.agentId);
    const cwd = this.cwd(agent.id);
    const ctrl = new AbortController();
    this.controllers.set(task.id, ctrl);
    const brain = task.brain || { provider: 'claude' };
    const sessionKey = brain.provider === 'claude' ? agent.id : `${agent.id}:${brain.provider}`;
    const allowedForTask = new Set();
    task.status = 'running';
    task.startedAt = Date.now();
    this._place(agent.id, 'gazebo', 'Thinking');
    this._changed(true);

    const on = {
      say: (text) => { this._log(task, 'say', text); this._place(agent.id, 'gazebo', 'Thinking'); this._changed(); },
      tool: (tool, input) => {
        const label = describeTool(tool, input);
        this._log(task, 'tool', label);
        // An approval may already be on screen for this very call; keep them at the desk.
        if (task.status === 'running') this._place(agent.id, stationForTool(tool), label);
        this._changed();
      },
      problem: (text) => { this._log(task, 'problem', text); this._changed(); },
      session: (id) => { if (task.mode === 'live') this.sessions[sessionKey] = id; },
      forgetSession: () => { delete this.sessions[sessionKey]; },
      approve: (tool, input, detail) => {
        if (allowedForTask.has(tool)) return Promise.resolve(true);
        if (ctrl.signal.aborted) return Promise.resolve(false);
        return new Promise((done) => {
          const id = randomUUID();
          const label = describeTool(tool, input);
          const before = this.stations[agent.id];
          const finish = (decision) => {
            if (!this.approvals.delete(id)) return;
            ctrl.signal.removeEventListener('abort', onAbort);
            const ok = decision !== 'deny';
            if (decision === 'allow-task') allowedForTask.add(tool);
            const stillWaiting = [...this.approvals.values()].some((a) => a.taskId === task.id);
            if (!stillWaiting && task.status === 'waiting') {
              task.status = 'running';
              if (ok) this._place(agent.id, stationForTool(tool), label);
              else this._place(agent.id, 'gazebo', 'Thinking');
            }
            this._log(task, ok ? 'allowed' : 'denied', `${ok ? 'You allowed' : 'You said no to'}: ${label}`);
            this._changed(true);
            done(ok);
          };
          const onAbort = () => finish('deny');
          ctrl.signal.addEventListener('abort', onAbort);
          this.approvals.set(id, { id, taskId: task.id, agentId: agent.id, tool, label, detail, at: Date.now(), resolve: finish, from: before?.station });
          task.status = 'waiting';
          this._place(agent.id, 'desk', 'Needs your OK');
          this._changed(true);
          this.emit('approval', { agent, label });
        });
      },
    };

    try {
      if (agent.readAll) { fs.mkdirSync(cwd, { recursive: true }); fs.writeFileSync(path.join(cwd, 'recent-work.md'), this._recentWork(agent.id)); }
      const runner = this.runners[task.mode];
      const result = await runner({ agent, notes: this.notes[agent.id], task, cwd, sessionId: this.sessions[sessionKey], model: brain.model || this.settings.model, brain, controller: ctrl, on });
      if (ctrl.signal.aborted) throw new Error('stopped');
      task.status = 'done';
      task.result = result.text || 'Finished.';
    } catch (e) {
      if (ctrl.signal.aborted) { task.status = 'stopped'; }
      else { task.status = 'failed'; task.error = e.message || String(e); }
    }
    for (const a of [...this.approvals.values()]) if (a.taskId === task.id) a.resolve('deny');
    if (ctrl.signal.aborted) task.status = 'stopped';
    delete task.stopRequested;
    task.endedAt = Date.now();
    task.files = changedFiles(cwd, task.startedAt).filter((f) => !(agent.readAll && f === 'recent-work.md'));
    this.controllers.delete(task.id);
    delete this.stations[agent.id];
    this._changed(!this.closed);
    if (!this.closed) this.emit('finished', { agent, task });
    this._pump();
  }

  close() {
    this.closed = true;
    for (const c of this.controllers.values()) c.abort();
    this.save();
  }
}

/** Files in the agent's folder touched since `since`, newest first. */
function changedFiles(root, since, limit = 40) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 6 || out.length > 2000) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (e.isFile()) {
        try { const m = fs.statSync(p).mtimeMs; if (m >= since - 1000) out.push({ path: path.relative(root, p), m }); } catch {}
      }
    }
  };
  walk(root, 0);
  return out.sort((a, b) => b.m - a.m).slice(0, limit).map((f) => f.path);
}

module.exports = { Engine, stationForTool, describeTool, changedFiles };
