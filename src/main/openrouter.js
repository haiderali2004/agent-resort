'use strict';
// The OpenRouter key and the two small lookups the window needs.
const fs = require('fs');

class KeyStore {
  constructor(file, { allowPlain = false } = {}) { this.file = file; this.allowPlain = allowPlain; this.safe = require('electron').safeStorage; if (allowPlain && process.platform === 'linux') this.safe.setUsePlainTextEncryption(true); }
  has() { return fs.existsSync(this.file); }
  get() {
    try { return this.safe.decryptString(fs.readFileSync(this.file)); }
    catch { throw new Error('The saved OpenRouter key could not be read. Save it again in Settings.'); }
  }
  set(key) {
    // On some Linux systems "encryption" is only a fixed password. Refuse rather than pretend.
    const weak = process.platform === 'linux' && this.safe.getSelectedStorageBackend() === 'basic_text';
    if (!this.safe.isEncryptionAvailable() || (weak && !this.allowPlain)) throw new Error('This computer cannot encrypt the key, so it was not saved.');
    fs.writeFileSync(this.file, this.safe.encryptString(key), { mode: 0o600 });
  }
  clear() { fs.rmSync(this.file, { force: true }); }
}

/** Ask OpenRouter about the key. This does not use up a model request. */
async function checkKey(base, key) {
  let r;
  try { r = await fetch(`${base}/v1/key`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10000) }); }
  catch { return { ok: false }; }
  if (r.status === 401 || r.status === 403) throw new Error('OpenRouter did not accept this key, so it was not saved.');
  return { ok: r.ok };
}

/** Free models that can use tools, by name. */
async function listFreeModels(base) {
  const r = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error('OpenRouter did not send its model list.');
  const { data } = await r.json();
  return data
    .filter((m) => /^[\w.-]+\/[\w.-]+:free$/.test(m.id) && m.supported_parameters?.includes('tools'))
    .map((m) => ({ id: m.id, name: String(m.name || m.id).slice(0, 80) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

module.exports = { KeyStore, checkKey, listFreeModels };
