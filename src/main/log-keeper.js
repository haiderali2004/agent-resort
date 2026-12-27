'use strict';
// Writes the log keeper's archive: one readable file per task plus an index. Plain code, so it uses no AI.
const fs = require('fs');
const path = require('path');

const two = (n) => String(n).padStart(2, '0');
const day = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
const clock = (d, sec) => `${two(d.getHours())}:${two(d.getMinutes())}${sec ? `:${two(d.getSeconds())}` : ''}`;
const oneLine = (s, n) => { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

/** Same task, same file, however often it is written. */
const logPath = (task) => { const d = new Date(task.createdAt); return path.join('logs', day(d), `${clock(d).replace(':', '')}-${task.agentId}-${task.id.slice(0, 4)}.md`); };

function writeLog(root, task, agent) {
  const file = path.join(root, logPath(task)), at = (ms) => { const d = new Date(ms); return `${day(d)} ${clock(d, true)}`; };
  const head = [
    `# ${agent.name} (${agent.job}): ${oneLine(task.prompt, 80)}`, '',
    `- Status: ${task.status}${task.mode === 'practice' ? ' (practice, not real work)' : ''}`,
    `- Started: ${at(task.startedAt || task.createdAt)}`, task.endedAt && `- Ended: ${at(task.endedAt)}`,
    task.askedBy && `- Asked by: ${task.askedBy}`, `- Files: ${(task.files || []).map((f) => `${task.agentId}/${f}`).join(', ') || 'none'}`,
    '', '## Task', '', task.prompt, '', '## Steps', '',
  ].filter((x) => x !== undefined && x !== false && x !== null);
  const steps = task.log.map((l) => `- ${clock(new Date(l.at), true)} ${l.kind}: ${l.text.replace(/\n/g, '\n  ')}`);
  const tail = task.error || task.result ? ['', task.error ? '## Problem' : '## Result', '', task.error || task.result] : [];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [...head, ...steps, ...tail, ''].join('\n'));
}

function indexLine(task, agent) {
  const d = new Date(task.endedAt || task.createdAt);
  return `- ${day(d)} ${clock(d)} | ${agent.name} | ${task.status}${task.mode === 'practice' ? ', practice' : ''} | ${oneLine(task.prompt, 90)} | ${logPath(task).split(path.sep).join('/')}\n`;
}

function addToIndex(root, task, agent) {
  const file = path.join(root, 'index.md');
  if (!fs.existsSync(file)) { fs.mkdirSync(root, { recursive: true }); fs.writeFileSync(file, '# All tasks, oldest first\n\nWhen | Who | How it ended | Task | Full log\n\n'); }
  fs.appendFileSync(file, indexLine(task, agent));
}

module.exports = { writeLog, addToIndex, logPath };
