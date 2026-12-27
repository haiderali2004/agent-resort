'use strict';
// Updates come from the project's GitHub releases. Nothing downloads or installs without a click.
const { EventEmitter } = require('events');

class Updater extends EventEmitter {
  /** @param {{auto: object|null, version: string, busy: () => string|null}} o  auto is electron-updater's autoUpdater, or null when this copy has no update source */
  constructor({ auto, version, busy }) {
    super();
    this.auto = auto; this.busy = busy;
    this.state = { status: auto ? 'idle' : 'off', version };
    if (!auto) return;
    auto.autoDownload = false;
    auto.autoInstallOnAppQuit = true;
    auto.on('update-available', (i) => this._set({ status: 'available', next: i.version }));
    auto.on('update-not-available', () => this._set({ status: 'latest' }));
    auto.on('download-progress', (p) => this._set({ status: 'downloading', percent: Math.floor(p.percent) }));
    auto.on('update-downloaded', (i) => this._set({ status: 'ready', next: i.version }));
    auto.on('error', () => {}); // the promises below carry the same error
  }
  _set(s) { this.state = { ...this.state, error: undefined, ...s }; this.emit('change'); }

  async check({ quiet = false, again = false } = {}) {
    if (!this.auto || ['checking', 'downloading', 'ready'].includes(this.state.status) || (quiet && this.state.status !== 'idle' && !(again && this.state.status === 'latest'))) return;
    this._set({ status: 'checking' });
    try { await this.auto.checkForUpdates(); }
    catch (e) { this._set(quiet ? { status: 'idle' } : { status: 'error', error: explain(e) }); }
  }
  async download() {
    if (this.state.status !== 'available') return;
    this._set({ status: 'downloading', percent: 0 });
    try { await this.auto.downloadUpdate(); }
    catch (e) { this._set({ status: 'error', error: explain(e) }); }
  }
  install() {
    if (this.state.status !== 'ready') return;
    const who = this.busy();
    if (who) throw new Error(`${who} is still working. Update when the work is finished, or stop it first.`);
    this.auto.quitAndInstall(true, true);
  }
}

function explain(e) {
  const m = String(e?.message || e);
  if (/ENOTFOUND|ETIMEDOUT|ECONN|ERR_INTERNET|ERR_NAME|net::/i.test(m)) return 'Could not reach GitHub. Check your internet connection.';
  if (/404|no published versions|latest\.yml/i.test(m)) return 'No published update was found on GitHub yet.';
  if (/sha512|checksum|signature/i.test(m)) return 'The download was damaged, so it was thrown away. Try again.';
  return m.split('\n')[0].slice(0, 200);
}

module.exports = { Updater, explain };
