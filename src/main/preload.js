'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = async (name, ...args) => {
  const r = await ipcRenderer.invoke(name, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};
contextBridge.exposeInMainWorld('resort', {
  state: () => call('state'),
  submit: (agentId, prompt, attached, hold) => call('submit', agentId, prompt, attached, hold),
  queue: (what, ...args) => call('queue', what, ...args),
  pickFiles: () => call('pick-files'),
  stop: (taskId) => call('stop', taskId),
  answer: (id, decision, picks) => call('answer', id, decision, picks),
  settings: (patch) => call('settings', patch),
  rename: (agentId, name) => call('rename', agentId, name),
  notes: (agentId, text) => call('notes', agentId, text),
  saveRoutine: (form) => call('save-routine', form),
  deleteRoutine: (id) => call('delete-routine', id),
  updateCheck:() => call('update-check'),
  updateDownload: () => call('update-download'),
  updateInstall: () => call('update-install'),
  addAgent: (form, brain) => call('add-agent', form, brain),
  addPreset: (id) => call('add-preset', id),
  editAgent: (id, form, brain) => call('edit-agent', id, form, brain),
  removeAgent: (id) => call('remove-agent', id),
  brain: (agentId, brain) => call('brain', agentId, brain),
  freeModels: () => call('free-models'),
  saveKey: (service, key) => call('save-key', service, key),
  saveCloudflare: (account, token) => call('save-cloudflare', account, token),
  thumb: (agentId, rel) => call('thumb', agentId, rel),
  removeKey: (service) => call('remove-key', service),
  arena: (text) => call('arena', text),
  newConversation: (agentId) => call('new-conversation', agentId),
  openFolder: (agentId) => call('open-folder', agentId),
  openFile: (agentId, rel) => call('open-file', agentId, rel),
  bin: (id) => call('bin', id),
  binOpen: (id) => call('bin-open', id),
  binShow: (id) => call('bin-show', id),
  binText: (id) => call('bin-text', id),
  onEscape: (fn) => { ipcRenderer.on('escape', () => fn()); },
  setDepartment: (agentId, id) => call('set-department', agentId, id),
  department: (what, ...args) => call('department', what, ...args),
  onState: (fn) => { ipcRenderer.on('state', (_e, s) => fn(s)); },
});
