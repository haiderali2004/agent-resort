'use strict';
// One encrypted file per service key. On Windows the encryption is tied to the user's Windows account.
const fs = require('fs');

class KeyStore {
  constructor(file, label, { allowPlain = false } = {}) {
    this.file = file; this.label = label; this.allowPlain = allowPlain;
    this.safe = require('electron').safeStorage;
    if (allowPlain && process.platform === 'linux') this.safe.setUsePlainTextEncryption(true);
  }
  has() { return fs.existsSync(this.file); }
  get() {
    if (!this.has()) return '';
    try { return this.safe.decryptString(fs.readFileSync(this.file)); }
    catch { throw new Error(`The saved ${this.label} key could not be read. Save it again in Settings.`); }
  }
  set(key) {
    // On some Linux systems "encryption" is only a fixed password. Refuse rather than pretend.
    const weak = process.platform === 'linux' && this.safe.getSelectedStorageBackend() === 'basic_text';
    if (!this.safe.isEncryptionAvailable() || (weak && !this.allowPlain)) throw new Error('This computer cannot encrypt the key, so it was not saved.');
    fs.writeFileSync(this.file, this.safe.encryptString(key), { mode: 0o600 });
  }
  clear() { fs.rmSync(this.file, { force: true }); }
}

module.exports = { KeyStore };
