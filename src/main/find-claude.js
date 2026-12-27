'use strict';
// The installed app does not contain Claude Code. It uses the copy the user installed and signed in to.
const fs = require('fs');
const path = require('path');
const os = require('os');

const realProgram = (f) => { try { const s = fs.statSync(f); return s.isFile() && s.size > 1e6; } catch { return false; } };

function findClaude({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  const win = platform === 'win32', exe = win ? 'claude.exe' : 'claude';
  const pathVar = Object.keys(env).find((k) => k.toLowerCase() === 'path');
  const dirs = String(env[pathVar] || '').split(win ? ';' : ':').map((d) => d.replace(/^"|"$/g, '')).filter((d) => path.isAbsolute(d) || (win && /^[a-z]:[\\/]/i.test(d)));
  // An app opened before Claude Code was installed still has the old PATH, so look in the usual places too.
  const npm = win && env.APPDATA ? [path.join(env.APPDATA, 'npm')] : [];
  const tries = [path.join(home, '.local', 'bin', exe)];
  for (const d of [...dirs, ...npm]) {
    tries.push(path.join(d, exe));
    // npm puts a small claude.cmd in PATH; the program itself is next to it. A .cmd cannot be started safely.
    if (win) tries.push(path.join(d, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
  }
  return tries.find(realProgram) || null;
}

module.exports = { findClaude };
