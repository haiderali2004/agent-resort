'use strict';
// The agent engine: one queue, a cap on parallel runs, approvals, stop, history.
// It knows nothing about Electron or 3D, so it can be tested on its own.
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { PROVIDERS } = require('./providers');
const { isInside } = require('./inside');
const { FileBins } = require('./file-bins');
const { writeLog, addToIndex } = require('./log-keeper');
const { SPARE, MAX_DEPARTMENTS, departmentOf, cleanDepartments } = require('./departments');
const { MAX_CUSTOM, PRESETS, cleanDef, toAgent } = require('./custom');
const { MAX_ROUTINES, STARTER, cleanRoutine } = require('./routines');
const { REASONS, waitingTasks } = require('./queue');
const { MAX_CHANGES, cleanChange, shortLine } = require('./app-changes');
const { SiteFiles } = require('./site-files');
const U = require('./usage');

const MAX_LOG = 300;
const MAX_TASKS = 200;
const MAX_PICTURES = 8; // per task, so one unclear request cannot use up the day
const MAX_HANDOUTS = 12; // jobs one instruction may give out, so a confused plan cannot burn through the limits
const ACTIVE = new Set(['queued', 'running', 'waiting']);

// Which place on the island a tool belongs to.
function stationForTool(tool) {
  if (['Write', 'Edit', 'NotebookEdit', 'mcp__resort__make_image', 'mcp__resort__save_document', 'use-bin-files'].includes(tool)) return 'workshop';
  if (['mcp__resort__find_files', 'mcp__resort__use_files'].includes(tool)) return 'bins';
  if (/^mcp__resort__(make_clip|get_transcript|video_info|look_at|check_audio|check_app|see_app|open_test_copy)$|^test-app$/.test(tool)) return 'engine';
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
    case 'mcp__resort__save_document': return `Writing ${cut(input.title || input.file_name, 60)}`;
    case 'mcp__resort__make_clip': return `Cutting ${cut(input.file_name, 50)}`;
    case 'mcp__resort__get_transcript': return `Listening to ${base(input.file)}`;
    case 'mcp__resort__video_info': case 'mcp__resort__look_at': return `Looking at ${base(input.file)}`;
    case 'mcp__resort__check_audio': return `Checking the sound of ${base(input.file)}`;
    case 'mcp__resort__check_app': case 'test-app': return 'Testing the changed app';
    case 'mcp__resort__see_app': return 'Looking at the test copy';
    case 'mcp__resort__open_test_copy': return 'Opening the test copy';
    case 'mcp__resort__get_latest': return 'Getting the newest code';
    case 'mcp__resort__go_back': return `Going back to ${input.version || 'the published version'}`;
    case 'mcp__resort__publish_app': case 'publish-app': return 'Publishing a new version';
    case 'mcp__resort__make_image': return `Painting: ${cut(input.prompt, 60)}`;
    case 'mcp__resort__ask_agents': return 'Giving out work';
    case 'mcp__resort__find_files': return input.text ? `Looking in the bins for ${cut(input.text, 50)}` : 'Looking in the bins';
    case 'mcp__resort__use_files': return 'Choosing files from the bins';
    case 'use-bin-files': return 'Using files from the bins';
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
    this.waiters = new Map(); // task id -> called when that task ends
    this.stations = {};
    this.pickups = []; // the last few logs collected, so the window can fly a drone for each
    this.deliveries = []; // the last few tasks that made files, so the window can fly a pigeon for each
    this.carries = []; // the last few times bin files were approved, so the window can show one being carried
    this.collectEvery = 8000;
    this.settings = { mode: 'practice', maxParallel: 2, model: '' };
    this.tasks = [];
    this.sessions = {};
    this.names = {};
    this.brains = {};
    this.notes = {};
    this.custom = [];
    this.departments = cleanDepartments();
    this.inDept = {}; // agent id -> department, only where the user chose it
    this.paused = {}; // agent id -> { why, quiet, then }: its waiting tasks start only after the user says so
    this.changes = []; // what became of each App builder task, newest first
    this.usage = []; // the numbers the SDK reported for each real task, newest first
    this.routines = [];
    this.starterGone = false; // the starter routine was edited or deleted
    this.briefs = {}; // which version of its instructions each conversation has seen
    this.closed = false;
    this._load();
    // Names were once cut at 20 letters. Put back the ones that were a job title.
    for (const a of [...agents, ...this.custom]) if (a.job?.length > 20 && this.names[a.id] === a.job.slice(0, 20).trim()) this.names[a.id] = a.job;
    this.agents = [...agents, ...this.custom.map(toAgent)].map((a) => ({ ...a, name: this.names[a.id] || a.name }));
    for (const a of this.active()) a.brain = this._validBrain(a, this.brains[a.id]) || (PROVIDERS[a.brain] ? { provider: a.brain, model: PROVIDERS[a.brain].defaultModel } : { provider: 'claude' });
    for (const a of this.active()) fs.mkdirSync(this.cwd(a.id), { recursive: true });
    this._pauseRestored(); this._findOldChanges(); this._findOldUsage();
    this.bins = new FileBins({ file: path.join(path.dirname(dataFile), 'files.json'), workspace });
    this._findOldFiles();
  }

  /** App builder tasks from before there was a record. What became of them is not known, so nothing is guessed. */
  _findOldChanges() {
    const have = new Set(this.changes.map((c) => c.id)), builders = new Set(this.active().filter((a) => a.builder).map((a) => a.id));
    const old = this.tasks.filter((t) => builders.has(t.agentId) && t.startedAt && !have.has(t.id)).map((t) => ({ id: t.id, title: shortLine(t.prompt), at: t.startedAt, unknown: true }));
    if (old.length) this.changes = [...this.changes, ...old].sort((a, b) => b.at - a.at).slice(0, MAX_CHANGES);
  }

  /** Real tasks from before the numbers were kept: listed, with nothing guessed. */
  _findOldUsage() {
    const have = new Set(this.usage.map((r) => r.id)), old = this.tasks.filter((t) => t.mode === 'live' && t.startedAt && t.endedAt && !have.has(t.id));
    if (old.length) this.usage = U.trim([...this.usage, ...old.map((t) => ({ ...this._usageOf(t), ended: t.status, endedAt: t.endedAt }))].sort((a, b) => b.at - a.at));
  }
  _usageOf(t) { return { id: t.id, agentId: t.agentId, name: this.agents.find((a) => a.id === t.agentId)?.name || 'An agent', title: shortLine(t.prompt), at: t.startedAt, free: !!t.brain && t.brain.provider !== 'claude', ...(t.askedBy && { by: t.askedBy }) }; }

  /** Files from before the bins existed, or from a run that was cut off. Quietly, with no pigeons. */
  _findOldFiles() {
    let dirs = []; try { dirs = fs.readdirSync(this.workspace, { withFileTypes: true }).filter((d) => d.isDirectory() && /^[a-z0-9-]+$/.test(d.name)); } catch { return; }
    for (const { name: id } of dirs) {
      const title = id.replace(/-[0-9a-f]{4}$/, '').replace(/-/g, ' '); // an agent that was removed
      const agent = this.agents.find((a) => a.id === id) || { id, name: title[0].toUpperCase() + title.slice(1) };
      const files = changedFiles(this.cwd(id), 0, Infinity).filter((f) => this._made(agent, f) && !/^from-[a-z0-9-]+[\\/]/.test(f)); // from-... holds copies of another agent's files
      try { this.bins.record(agent, files, { onlyNew: true }); } catch (e) { this.emit('collect-error', e); }
    }
  }

  /** False for the files the app itself writes into an agent's folder. */
  _made(agent, f) {
    const keeper = agent.keeper || (agent.id.startsWith('log-keeper-') && !this.agents.includes(agent)), reader = agent.readAll || !this.agents.includes(agent);
    if ((agent.planner || (/^island-planner-/.test(agent.id) && !this.agents.includes(agent))) && /^island\.(md|png)$/.test(f)) return false;
    if ((agent.builder || (/^app-builder-/.test(agent.id) && !this.agents.includes(agent))) && /^app(-old-\d+)?[\\/]/.test(f)) return false; // the app's own source
    if (this.bins.copies.has(`${agent.id}/${f.split(path.sep).join('/')}`)) return false; // came from the bins
    return !(reader && f === 'recent-work.md') && !(keeper && (f === 'index.md' || f.startsWith('logs' + path.sep)));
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
      this.departments = cleanDepartments(d.departments); this.inDept = d.inDept || {};
      this.brains = d.brains || {};
      this.notes = d.notes || {};
      this.briefs = d.briefs || {};
      this.custom = (d.custom || []).filter((c) => /^[a-z0-9-]{3,50}$/.test(c?.id)).flatMap((c) => { try { return [cleanDef(c, c.id)]; } catch { return []; } });
      for (const [id, p] of Object.entries(d.paused || {})) if (REASONS.includes(p?.why)) this.paused[id] = { why: p.why, ...(REASONS.includes(p.then) && { then: p.then }) };
      this.changes = (Array.isArray(d.changes) ? d.changes : []).map(cleanChange).filter(Boolean);
      this.usage = U.trim((Array.isArray(d.usage) ? d.usage : []).map(U.cleanUsage).filter(Boolean));
      this.starterGone = d.starterGone === true;
      this.routines = (Array.isArray(d.routines) ? d.routines : []).filter((r) => /^[0-9a-f-]{36}$/.test(r?.id)).flatMap((r) => { try { return [cleanRoutine(r, r.id)]; } catch { return []; } });
    } catch {
      // Keep the damaged file for inspection instead of overwriting it.
      try { fs.renameSync(this.dataFile, `${this.dataFile}.broken-${Date.now()}`); } catch {}
    }
    // Nothing survives a restart mid-run. Never restart work (and spend usage) silently.
    // The user's waiting tasks are kept; _pauseRestored makes them wait for Resume.
    for (const t of this.tasks) if (ACTIVE.has(t.status) && (t.status !== 'queued' || t.parentId)) {
      t.status = 'interrupted'; t.endedAt = t.endedAt || Date.now();
      t.error = 'The app closed before this finished.'; delete t.delegating;
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const tmp = this.dataFile + '.tmp';
    const { settings, sessions, names, brains, notes, custom, briefs, routines, starterGone, paused, changes, usage, departments, inDept } = this;
    fs.writeFileSync(tmp, JSON.stringify({ settings, sessions, names, brains, notes, custom, briefs, routines, starterGone, paused, changes, usage, departments, inDept, tasks: this.tasks }));
    fs.renameSync(tmp, this.dataFile);
  }

  _changed(persist = false) {
    for (const id of Object.keys(this.paused)) if (!waitingTasks(this.tasks, id).length) delete this.paused[id]; // nothing left to pause
    if (persist) this.save(); this.emit('change');
  }

  snapshot() {
    const perAgent = {};
    const tasks = this.tasks.filter((t) => ACTIVE.has(t.status) || (perAgent[t.agentId] = (perAgent[t.agentId] || 0) + 1) <= 15);
    return {
      agents: this.agents.map((a) => (a.active ? { ...a, dept: this.deptOf(a) } : a)),
      departments: this.departments,
      canAddDepartment: this.departments.length < MAX_DEPARTMENTS,
      canAdd: this.custom.length < MAX_CUSTOM,
      tasks,
      settings: this.settings,
      imagesReady: this.hasKey('cloudflare'),
      services: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, models: p.models, hasKey: this.hasKey(id) })),
      notes: this.notes,
      routines: this.routineList(),
      paused: this.paused,
      changes: this.changes,
      usage: U.inDays(this.usage, 7),
      workspace: this.workspace,
      stations: { ...this.stations },
      pickups: this.pickups,
      bins: { counts: this.bins.counts(), rev: this.bins.rev },
      deliveries: this.deliveries,
      carries: this.carries,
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

  deptOf(agent) { return departmentOf(agent, this.inDept, this.departments); }
  _dept(id) { const d = this.departments.find((x) => x.id === id); if (!d) throw new Error('That department is gone.'); return d; }
  /** Move an agent to another department. */
  setDepartment(agentId, id) { this.agent(agentId); this.inDept[agentId] = this._dept(id).id; this._changed(true); }
  renameDepartment(id, name) {
    const d = this._dept(id); name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 24); if (!name) throw new Error('Give the department a name.');
    if (this.departments.some((x) => x !== d && x.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a department called ${name}.`);
    d.name = name; this._changed(true);
  }
  addDepartment() {
    if (this.departments.length >= MAX_DEPARTMENTS) throw new Error(`There can be ${MAX_DEPARTMENTS} departments at most.`);
    const used = new Set(this.departments.map((d) => d.color)), has = (n) => this.departments.some((d) => d.name.toLowerCase() === n.toLowerCase());
    let name = 'New department'; for (let i = 2; has(name); i++) name = `New department ${i}`;
    const d = { id: `d-${randomUUID().slice(0, 8)}`, name, color: SPARE.find((c) => !used.has(c)) || SPARE[0] }; this.departments.push(d); this._changed(true); return d.id;
  }
  /** Only an empty one can go, so nobody is moved without the user seeing it. */
  removeDepartment(id) {
    this._dept(id); if (this.departments.length < 2) throw new Error('One department has to stay.');
    if (this.active().some((a) => this.deptOf(a) === id)) throw new Error('Move its agents to another department first.');
    this.departments = this.departments.filter((d) => d.id !== id); for (const [a, d] of Object.entries(this.inDept)) if (d === id) delete this.inDept[a]; this._changed(true);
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
    this.brains[def.id] = agent.brain; if (form.dept) this.inDept[def.id] = this._dept(form.dept).id;
    this.custom.push(def); this.agents.push(agent);
    if (agent.keeper) for (const t of [...this.tasks].reverse()) if (!ACTIVE.has(t.status)) this._collect(t, true, true); // start with the history there is
    this._changed(true);
    return def.id;
  }

  /** Add a ready-made agent from the list. */
  addPreset(presetId) {
    if (!Object.hasOwn(PRESETS, presetId)) throw new Error('That agent is not ready yet.');
    if (this.custom.some((c) => c.preset === presetId)) throw new Error('That agent is already on the island.');
    const p = PRESETS[presetId], taken = (n) => this.active().some((a) => a.name.toLowerCase() === n.toLowerCase());
    let name = p.job; for (let i = 2; taken(name); i++) name = `${p.job} ${i}`;
    return this.addAgent({ ...p, name, preset: presetId }, p.brain);
  }

  /** Change an agent the user added. A task that is already running keeps its old instructions. */
  editAgent(agentId, form, brain) {
    const a = this.agent(agentId), i = this.custom.findIndex((c) => c.id === agentId);
    if (i < 0) throw new Error('Only agents you added can be edited.');
    const old = this.custom[i], def = cleanDef({ ...form, readAll: old.readAll, lead: old.lead, keeper: old.keeper, planner: old.planner, builder: old.builder, images: old.images, video: old.video, preset: old.preset, hint: old.hint }, agentId);
    this._nameFree(def.name, agentId);
    if (form.dept) this.inDept[agentId] = this._dept(form.dept).id;
    this.custom[i] = def; delete this.names[agentId];
    Object.assign(a, toAgent(def));
    if (brain && JSON.stringify(brain) !== JSON.stringify(a.brain)) this.setBrain(agentId, brain); else this._changed(true);
  }

  /** Take an agent off the island. Its folder and files stay on disk, and its waiting tasks stay as held. */
  removeAgent(agentId) {
    const a = this.agent(agentId);
    if (!a.custom) throw new Error('Only agents you added can be removed.');
    const keep = new Set(waitingTasks(this.tasks, agentId));
    if (this.tasks.some((t) => t.agentId === agentId && ACTIVE.has(t.status) && !keep.has(t))) throw new Error(`${a.name} still has work. Stop it first.`);
    for (const t of keep) { t.hold = true; t.lost = a.name; }
    this.custom = this.custom.filter((c) => c.id !== agentId);
    this.agents = this.agents.filter((x) => x.id !== agentId);
    this.tasks = this.tasks.filter((t) => t.agentId !== agentId || keep.has(t));
    for (const k of Object.keys(this.sessions)) if (k === agentId || k.startsWith(`${agentId}:`)) delete this.sessions[k];
    for (const m of [this.names, this.brains, this.notes, this.stations, this.paused, this.inDept]) delete m[agentId];
    for (const k of Object.keys(this.briefs)) if (k === agentId || k.startsWith(`${agentId}:`)) delete this.briefs[k];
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
    name = String(name || '').trim().slice(0, 30);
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

  /** Saved routines, with the starter first while the Instructor is here. */
  routineList() {
    const lead = this.active().find((a) => a.lead);
    return [...(lead && !this.starterGone ? [{ ...STARTER, agentId: lead.id }] : []), ...this.routines];
  }

  /** Save a new routine, or change the one with this id. Never starts a task. Returns its id. */
  saveRoutine(form) {
    const starter = form?.id === STARTER.id, i = this.routines.findIndex((r) => r.id === form?.id);
    if (form?.id && !starter && i < 0) throw new Error('That routine is no longer there.');
    const r = cleanRoutine(form, i < 0 ? randomUUID() : form.id);
    if (!this.active().some((a) => a.id === r.agentId)) throw new Error('Pick an agent.');
    if (this.routineList().some((x) => x.id !== form.id && x.name.toLowerCase() === r.name.toLowerCase())) throw new Error(`Another routine is already called ${r.name}.`);
    if (i < 0 && this.routines.length >= MAX_ROUTINES) throw new Error(`You can save ${MAX_ROUTINES} routines. Delete one first.`);
    if (i < 0) this.routines.push(r); else this.routines[i] = r;
    if (starter) this.starterGone = true; // from now on it is the user's own
    this._changed(true); return r.id;
  }

  deleteRoutine(id) {
    if (id === STARTER.id) this.starterGone = true; else this.routines = this.routines.filter((r) => r.id !== id);
    this._changed(true);
  }

  /** The name of someone who is working now, if anyone. Waiting tasks are saved, so they do not stand in the way of an update. */
  busy() { const t = this.tasks.find((x) => x.status === 'running' || x.status === 'waiting'); return t ? this.agent(t.agentId).name : null; }

  /** Choose which model an agent thinks with. Tasks already queued keep the one they were given. */
  setBrain(agentId, brain) {
    const a = this.agent(agentId), ok = this._validBrain(a, brain);
    if (!ok) throw new Error(a.builder ? `${a.name} works only with Claude, because it changes the app itself.` : a.claudeOnly ? `${a.name} needs web search, which only works with Claude here.` : 'Only free models can be used.');
    a.brain = this.brains[agentId] = ok;
    delete this.sessions[`${agentId}:${ok.provider}`]; // a different free model should not inherit half a conversation
    this._changed(true);
  }

  /** Forget the conversation so the next task starts fresh. Files stay. */
  newConversation(agentId) { this.agent(agentId); delete this.sessions[agentId]; for (const p of Object.keys(PROVIDERS)) delete this.sessions[`${agentId}:${p}`]; this._changed(true); }

  /** `attached` are full paths the user picked. The agent may read those without asking again. With `hold` it waits for Release. */
  submit(agentId, prompt, attached = [], hold = false) {
    if (this.paused[agentId]) this.paused[agentId].quiet = false; // ask again, now that there is one more
    return this._enqueue(agentId, prompt, this.settings.mode, { attached: attached.slice(0, 10), ...(hold && { hold: true }) }).id;
  }

  // The user's part of the queue. A held task waits for Release, and a paused agent waits for the user's word.
  // Jobs from the Instructor pass both by: he is waiting for their answers.

  /** After a restart: keep what was waiting, and start none of it. */
  _pauseRestored() {
    for (const t of waitingTasks(this.tasks)) {
      if (!this.active().some((a) => a.id === t.agentId)) { t.hold = true; t.lost ||= 'An agent'; continue; }
      const p = this.paused[t.agentId]; if (p?.why !== 'restart') this.paused[t.agentId] = { why: 'restart', ...(p && { then: p.why }) };
    }
  }

  /** One of the user's tasks that has not started. */
  _queued(taskId) {
    const t = waitingTasks(this.tasks).find((x) => x.id === taskId);
    if (!t) throw new Error('That task is not waiting any more: it has started or was cancelled.');
    return t;
  }
  holdTask(taskId) { this._queued(taskId).hold = true; this._changed(true); }
  releaseTask(taskId) {
    const t = this._queued(taskId); if (t.lost) throw new Error('Pick another agent for this task first.');
    delete t.hold; if (this.paused[t.agentId]) this.paused[t.agentId].quiet = false;
    this._changed(true); this._pump();
  }
  editTask(taskId, text) {
    const t = this._queued(taskId); text = String(text || '').trim();
    if (!text) throw new Error('The task is empty'); if (text.length > 20000) throw new Error('The task is too long.');
    t.prompt = text; this._changed(true);
  }
  /** Swap places with the one before (-1) or after (1) in the same agent's line. */
  moveTask(taskId, by) {
    const t = this._queued(taskId), line = waitingTasks(this.tasks, t.agentId), other = line[line.indexOf(t) + (by < 0 ? -1 : 1)]; if (!other) return;
    const i = this.tasks.indexOf(t), j = this.tasks.indexOf(other); this.tasks[i] = other; this.tasks[j] = t; this._changed(true);
  }
  /** Give the task of a removed agent to another one, last in line and still held. */
  assignTask(taskId, agentId) {
    const t = this._queued(taskId), a = this.agent(agentId); if (!t.lost) throw new Error('This task already has an agent.');
    this._ready(a, t.mode);
    t.agentId = a.id; t.brain = { ...a.brain }; t.hold = true; delete t.lost;
    this.tasks.splice(this.tasks.indexOf(t), 1); this.tasks.unshift(t); this._changed(true);
  }
  /** Resume after a restart, for one agent or for all. If there was still a question to answer, ask that now. */
  resumeQueue(agentId) {
    for (const [id, p] of Object.entries(this.paused)) if (p.why === 'restart' && (!agentId || id === agentId)) {
      const why = p.then || (this.active().find((a) => a.id === id)?.builder && 'next');
      if (why) this.paused[id] = { why }; else delete this.paused[id];
    }
    this._changed(true); this._pump();
  }
  continueQueue(agentId) { if (this.paused[agentId]?.why === 'restart') return this.resumeQueue(agentId); delete this.paused[agentId]; this._changed(true); this._pump(); }
  keepWaiting(agentId) { if (this.paused[agentId]) this.paused[agentId].quiet = true; this._changed(true); }

  /** A task ended: decide if the next one may follow by itself. */
  _pauseAfter(task, agent) {
    if (this.closed || this.paused[agent.id]) return;
    const line = waitingTasks(this.tasks, agent.id), ready = line.some((t) => !t.hold), bad = task.status !== 'done';
    // The app builder always asks: the last change may still need publishing or updating.
    if (!(bad && ready) && !(agent.builder && line.length)) return;
    this.paused[agent.id] = { why: bad ? task.status : 'next' };
    if (ready) this.emit('paused', { agent });
  }

  /** Throws when an agent lacks a key it needs. */
  _ready({ brain, name, images }, mode) {
    if (mode === 'live' && images && !this.hasKey('cloudflare')) throw new Error(`${name} needs your Cloudflare details first. Add them in Settings.`);
    if (mode === 'live' && brain.provider !== 'claude' && !this.hasKey(brain.provider)) throw new Error(`${name} needs a ${PROVIDERS[brain.provider].label} key first. Add it in Settings.`);
  }

  _enqueue(agentId, prompt, mode, extra = {}) {
    if (!extra.attached?.length) delete extra.attached;
    const agent = this.agent(agentId), { brain } = agent;
    prompt = String(prompt || '').trim();
    if (!prompt) throw new Error('The task is empty');
    this._ready(agent, mode);
    const task = { id: randomUUID(), agentId, prompt, brain: { ...brain }, mode, status: 'queued', createdAt: Date.now(), log: [], files: [], ...extra };
    this.tasks.unshift(task);
    if (this.tasks.length > MAX_TASKS) this.tasks = this.tasks.filter((t, i) => i < MAX_TASKS || ACTIVE.has(t.status));
    this._changed(true);
    this._pump();
    return task;
  }

  _ended(task) { const w = this.waiters.get(task.id); this.waiters.delete(task.id); w?.(); }

  /** Who the instructor can give work to. */
  _team() {
    return this.active().filter((a) => !a.lead).map((a) => ({
      name: a.name, job: a.job, dept: this._dept(this.deptOf(a)).name,
      can: ['write files', a.images && 'make pictures', a.video && 'cut videos and add captions', a.planner && 'suggest improvements for this app', a.sites && 'use files from the file bins in websites', a.builder && 'change this app', 'save Word and PDF files', a.tools.includes('WebSearch') && a.brain.provider === 'claude' && 'search the web', a.tools.includes('Bash') && a.brain.provider === 'claude' && 'run commands'].filter(Boolean).join(', '),
    }));
  }

  /** Copy "Name/file" into another agent's folder. Returns the new relative paths. */
  _handOver(refs, to, lead) {
    return (refs || []).slice(0, 20).filter((r) => !lead.attached?.includes(String(r))).map((ref) => {
      const [, who, rel] = /^([^/\\]+)[/\\](.+)$/.exec(String(ref)) || [];
      const from = who && this.active().find((a) => a.name.toLowerCase() === who.trim().toLowerCase());
      if (!from) throw new Error(`"${ref}" is not a known file. Write it as Name/file, with the agent's name.`);
      const src = path.resolve(this.cwd(from.id), rel);
      if (!isInside(this.cwd(from.id), src) || !fs.existsSync(src) || !fs.statSync(src).isFile()) throw new Error(`${from.name} has no file called ${rel}.`);
      if (fs.statSync(src).size > 50e6) throw new Error(`${rel} is too big to hand over.`);
      if (from.id === to.id) return path.relative(this.cwd(to.id), src);
      const dest = path.join(`from-${from.id}`, path.relative(this.cwd(from.id), src)), full = path.join(this.cwd(to.id), dest);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      if (!isInside(this.cwd(to.id), full)) throw new Error('That file cannot be handed over.');
      fs.copyFileSync(src, full); const now = new Date(); fs.utimesSync(full, now, now);
      return dest;
    });
  }

  /** Run jobs for the instructor and wait for all of them. Problems come back as text it can act on. */
  async _handOut(lead, jobs, signal) {
    if (signal.aborted || this.closed) throw new Error('stopped');
    const leadName = this.agent(lead.agentId).name, kids = [];
    const reports = jobs.map((job) => {
      const want = String(job.agent || '').trim().toLowerCase();
      const to = this.active().find((a) => !a.lead && a.name.toLowerCase() === want) || this.active().find((a) => !a.lead && a.job.toLowerCase() === want);
      const group = !to && this._team().filter((a) => a.dept.toLowerCase() === want.replace(/ department$/, ''));
      if (group?.length) return async () => `### ${job.agent} is a department, and a job needs one agent. Its agents are: ${group.map((a) => `${a.name} (${a.job})`).join(', ')}.`;
      if (!to) return async () => `### ${job.agent}: nobody has that name. The team is: ${this._team().map((a) => `${a.name} (${a.job})`).join(', ')}.`;
      if ((lead.handouts = (lead.handouts || 0) + 1) > MAX_HANDOUTS) return async () => `### ${to.name}: not started. One instruction can give out ${MAX_HANDOUTS} jobs at most. Report what is done and what is left.`;
      let kid;
      try {
        const got = this._handOver(job.files, to, lead);
        const extra = got.length ? `\n\nFiles for this task: ${got.join(', ')}` : '';
        kid = this._enqueue(to.id, `${String(job.task || '').trim()}${extra}`, lead.mode, { parentId: lead.id, askedBy: leadName, handed: got, attached: (lead.attached || []).filter((f) => job.files?.includes(f)) });
      } catch (e) { return async () => `### ${to.name}: could not start. ${e.message}`; }
      kids.push(to.name);
      this._log(lead, 'tool', `Asked ${to.name}: ${kid.prompt.slice(0, 300)}`);
      return async () => {
        if (ACTIVE.has(kid.status)) await new Promise((r) => this.waiters.set(kid.id, r));
        const how = { done: 'finished', failed: 'did not finish', stopped: 'was stopped by the user, so do not ask again' }[kid.status] || kid.status;
        this._log(lead, kid.status === 'done' ? 'allowed' : 'problem', `${to.name} ${kid.status === 'done' ? 'finished' : kid.status === 'stopped' ? 'was stopped' : 'did not finish'}`); this._changed();
        const text = kid.result || kid.error || '', files = kid.files.map((f) => `${to.name}/${f.split(path.sep).join('/')}`);
        return `### ${to.name} (${to.job}) ${how}\n${text.slice(0, 8000)}${text.length > 8000 ? '\n[cut here]' : ''}\nFiles: ${files.join(', ') || 'none'}`;
      };
    });
    if (kids.length) {
      // While waiting, the instructor gives up its place in the queue. Otherwise "1 at a time" would wait for itself.
      lead.delegating = true;
      this._place(lead.agentId, 'gazebo', `Waiting for ${kids.length > 2 ? `${kids.length} agents` : kids.join(' and ')}`);
      this._changed(true); this._pump();
    }
    const out = await Promise.all(reports.map((r) => r()));
    delete lead.delegating;
    if (!signal.aborted) this._place(lead.agentId, 'gazebo', 'Thinking');
    this._changed();
    return out.join('\n\n');
  }

  stop(taskId) {
    const t = this.tasks.find((x) => x.id === taskId);
    if (!t || !ACTIVE.has(t.status)) return false;
    if (t.lost) { this.tasks = this.tasks.filter((x) => x !== t); this._changed(true); return true; } // its agent is gone, so there is no history to keep it in
    if (t.status === 'queued') { delete t.hold; t.status = 'stopped'; t.endedAt = Date.now(); this._collect(t, true); this._changed(true); this._ended(t); return true; }
    t.stopRequested = true;
    this.controllers.get(taskId)?.abort();
    for (const k of this.tasks.filter((x) => x.parentId === taskId)) this.stop(k.id); // stopping the instructor stops what it started
    return true;
  }

  /** `picks` are the ticked files, for an approval that lists files. */
  answer(approvalId, decision, picks) {
    const a = this.approvals.get(approvalId);
    if (!a) return false;
    if (!['allow', 'allow-task', 'deny'].includes(decision)) throw new Error('Unknown answer');
    a.resolve(decision, picks);
    return true;
  }

  _pump() {
    if (this.closed) return;
    const busy = this.tasks.filter((t) => t.status === 'running' || t.status === 'waiting');
    const busyAgents = new Set(busy.map((t) => t.agentId));
    let free = this.settings.maxParallel - busy.filter((t) => !t.delegating).length;
    // Oldest first; an agent does one task at a time so it never fights itself over files.
    for (const t of this.tasks.filter((x) => x.status === 'queued').reverse()) {
      if (free <= 0) break;
      if (busyAgents.has(t.agentId)) continue;
      if (!t.parentId && (t.hold || this.paused[t.agentId])) continue;
      busyAgents.add(t.agentId); free--;
      this._run(t);
    }
  }

  /** Put finished files on record first, then tell the window, which sends a pigeon. */
  _deliver(agent, files, title) {
    try {
      const got = this.bins.record(agent, files, { title }); if (!got.length) return;
      this.deliveries = [...this.deliveries, { n: (this.deliveries.at(-1)?.n || 0) + 1, agentId: agent.id, files: got.map(({ bin, isNew }) => ({ bin, isNew })) }].slice(-60);
    } catch (e) { this.emit('collect-error', e); }
  }

  /** Save a task's log to the log keeper's folder, if there is one. Never lets a full disk or locked file break the task. */
  _collect(task, final = false, silent = false) {
    const keeper = this.agents.find((a) => a.keeper), who = this.agents.find((a) => a.id === task.agentId);
    if (!keeper || !who || who === keeper) return;
    try {
      writeLog(this.cwd(keeper.id), task, who);
      if (final) addToIndex(this.cwd(keeper.id), task, who);
      if (!silent) this.pickups = [...this.pickups, { n: (this.pickups.at(-1)?.n || 0) + 1, agentId: task.agentId }].slice(-8);
    } catch (e) { this.emit('collect-error', e); }
  }

  _log(task, kind, text) {
    const now = Date.now(); this.lastPickup ??= new Map();
    if (now - (this.lastPickup.get(task.id) ?? task.startedAt ?? now) > this.collectEvery) { this.lastPickup.set(task.id, now); setImmediate(() => { if (ACTIVE.has(task.status)) this._collect(task); }); }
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
    const change = agent.builder ? { id: task.id, title: shortLine(task.prompt), at: task.startedAt, ...(task.mode === 'practice' && { practice: true }) } : null;
    if (change) this.changes = [change, ...this.changes].slice(0, MAX_CHANGES);
    const usage = task.mode === 'live' ? this._usageOf(task) : null; // practice work uses nothing
    if (usage) this.usage = U.trim([usage, ...this.usage]);
    this._changed(true);

    const on = {
      say: (text) => { this._log(task, 'say', text); this._place(agent.id, 'gazebo', 'Thinking'); this._changed(); },
      tool: (tool, input) => {
        const label = describeTool(tool, input);
        this._log(task, 'tool', label);
        if (change && ['Write', 'Edit'].includes(tool) && input?.file_path && isInside(path.join(cwd, 'app'), path.resolve(cwd, input.file_path))) change.edited = true;
        // An approval may already be on screen for this very call; keep them at the desk.
        if (task.status === 'running') this._place(agent.id, stationForTool(tool), label);
        this._changed();
      },
      /** The app's own check and publish steps report here how they went. Sending can end after the task did, and still counts. */
      step: (kind, more = {}) => {
        if (!change) return;
        change.step = { kind, ...more }; if (kind === 'published') { change.version = more.version; change.publishedAt = Date.now(); }
        this._changed(true);
      },
      model: (name) => { if (usage && name) usage.model = String(name); },
      /** The SDK's final message. It covers this agent's own run only: a job given out is a task of its own, with its own report. */
      usage: (final) => { if (usage) U.addReport(usage, final); },
      team: () => this._team(),
      handOut: (jobs) => this._handOut(task, jobs, ctrl.signal),
      canPaint: () => { task.pictures = (task.pictures || 0) + 1; return task.pictures <= MAX_PICTURES ? null : `This task already made ${MAX_PICTURES} pictures, which is the most for one task.`; },
      saveFile: (name, ext, data) => { const p = on.reserve(name, ext); fs.writeFileSync(p.full, data); return p.rel; },
      findFiles: (q) => site.search(q),
      useFiles: (o) => site.use(o),
      attached: (full) => !!task.attached?.some((f) => path.resolve(f) === full),
      progress: (station, label) => { if (task.status === 'running') { this._place(agent.id, station, label); this._changed(); } },
      /** Claim a free file name in the agent's own folder, so nothing is ever overwritten. */
      reserve: (name, ext) => {
        const clean = String(name || 'file').toLowerCase().replace(/\.[a-z0-9]{1,4}$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'file';
        fs.mkdirSync(cwd, { recursive: true });
        for (let i = 1; ; i++) {
          const file = `${clean}${i > 1 ? `-${i}` : ''}.${ext}`;
          try { fs.writeFileSync(path.join(cwd, file), '', { flag: 'wx' }); return { rel: file, full: path.join(cwd, file) }; } catch (e) { if (e.code !== 'EEXIST') throw e; }
        }
      },
      problem: (text) => { this._log(task, 'problem', text); this._changed(); },
      briefMark: (mark) => { if (mark) this.briefs[sessionKey] = mark; return this.briefs[sessionKey]; },
      session: (id) => { if (task.mode === 'live') this.sessions[sessionKey] = id; },
      forgetSession: () => { delete this.sessions[sessionKey]; },
      /** `ask` can hold a title, a reason and button texts. With once, one OK covers one time only. With files, the answer is the list of ticked ones. */
      approve: (tool, input, detail, ask = {}) => {
        if (!ask.once && allowedForTask.has(tool)) return Promise.resolve(true);
        if (ctrl.signal.aborted) return Promise.resolve(ask.files ? [] : false);
        return new Promise((done) => {
          const id = randomUUID();
          const label = describeTool(tool, input);
          const before = this.stations[agent.id];
          const finish = (decision, picks) => {
            if (!this.approvals.delete(id)) return;
            ctrl.signal.removeEventListener('abort', onAbort);
            const chosen = ask.files && (decision !== 'deny' && Array.isArray(picks) ? ask.files.map((f) => f.key).filter((k) => picks.includes(k)) : []);
            const ok = decision !== 'deny' && (!chosen || chosen.length > 0);
            if (decision === 'allow-task' && !ask.once) allowedForTask.add(tool);
            const stillWaiting = [...this.approvals.values()].some((a) => a.taskId === task.id);
            if (!stillWaiting && task.status === 'waiting') {
              task.status = 'running';
              if (ok) this._place(agent.id, stationForTool(tool), label);
              else this._place(agent.id, 'gazebo', 'Thinking');
            }
            this._log(task, ok ? 'allowed' : 'denied', `${ok ? 'You allowed' : 'You said no to'}: ${label}`);
            this._changed(true);
            done(chosen || ok);
          };
          const onAbort = () => finish('deny');
          ctrl.signal.addEventListener('abort', onAbort);
          this.approvals.set(id, { id, taskId: task.id, agentId: agent.id, tool, label, detail, ask, at: Date.now(), resolve: finish, from: before?.station });
          task.status = 'waiting';
          this._place(agent.id, 'desk', 'Needs your OK');
          this._changed(true);
          this.emit('approval', { agent, label });
        });
      },
    };

    const site = agent.sites ? new SiteFiles({
      bins: this.bins, agent, cwd, free: brain.provider !== 'claude', who: (id) => this.agents.find((a) => a.id === id),
      titleOf: (r) => shortLine(this.tasks.find((t) => t.agentId === r.agentId && t.files?.some((f) => f.split(path.sep).join('/') === r.rel))?.prompt),
      approve: (files, ask) => on.approve('use-bin-files', {}, files.map((f) => f.name).join('\n'), { ...ask, once: true, files }),
      onUse: ({ start, name, path: at }) => {
        if (start) this.carries = [...this.carries, { n: (this.carries.at(-1)?.n || 0) + 1, agentId: agent.id, bin: start }].slice(-8);
        else { task.used = [...(task.used || []), { name, path: at }]; this._log(task, 'tool', `Copied ${name} from the bins to ${at}`); }
        this._changed(true);
      },
    }) : null;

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
    delete task.stopRequested; delete task.delegating;
    task.endedAt = Date.now();
    if (change) Object.assign(change, { ended: this.closed ? 'interrupted' : task.status, endedAt: task.endedAt, ...(task.error && { error: shortLine(task.error, 300) }) });
    if (usage) Object.assign(usage, { ended: this.closed ? 'interrupted' : task.status, endedAt: task.endedAt, ...(task.handouts && { gave: true }) });
    const files = changedFiles(cwd, task.startedAt, Infinity).filter((f) => this._made(agent, f) && !task.handed?.includes(f));
    task.files = files.slice(0, 40);
    this._deliver(agent, files, shortLine(task.prompt));
    this.controllers.delete(task.id);
    delete this.stations[agent.id];
    this.lastPickup?.delete(task.id); this._collect(task, true);
    this._pauseAfter(task, agent);
    this._ended(task);
    this._changed(!this.closed);
    if (!this.closed && !task.parentId) this.emit('finished', { agent, task });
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
        try { const m = fs.statSync(p).mtimeMs; if (m >= since - 20) out.push({ path: path.relative(root, p), m }); } catch {}
      }
    }
  };
  walk(root, 0);
  return out.sort((a, b) => b.m - a.m).slice(0, limit).map((f) => f.path);
}

module.exports = { Engine, stationForTool, describeTool, changedFiles };
