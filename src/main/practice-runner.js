'use strict';
// Practice mode: a scripted run that costs nothing. It writes one clearly marked sample file.
const fs = require('fs');
const path = require('path');

const SCRIPTS = {
  web: [
    ['say', 'I will check the folder, then build the page.'],
    ['tool', 'Glob', { pattern: '**/*' }],
    ['tool', 'Write', { file_path: 'practice-page.html' }],
    ['approve', 'Bash', { command: 'npx serve . --listen 4173' }],
    ['tool', 'Edit', { file_path: 'practice-page.html' }],
  ],
  posts: [
    ['say', 'I will look at what similar pages post, then draft yours.'],
    ['tool', 'WebSearch', { query: 'barbershop website template posts' }],
    ['tool', 'Write', { file_path: 'practice-posts.md' }],
    ['tool', 'Edit', { file_path: 'practice-posts.md' }],
  ],
  helper: [
    ['say', 'I will plan it, then write it down.'],
    ['tool', 'Glob', { pattern: '**/*' }],
    ['tool', 'Write', { file_path: 'practice-note.md' }],
  ],
  research: [
    ['say', 'I will search first, then read the best sources.'],
    ['tool', 'WebSearch', { query: 'topic overview' }],
    ['tool', 'WebFetch', { url: 'https://example.com/source' }],
    ['tool', 'Write', { file_path: 'practice-report.md' }],
  ],
};
const FILES = { web: 'practice-page.html', posts: 'practice-posts.md', research: 'practice-report.md', helper: 'practice-note.md' };

function createPracticeRunner({ stepMs = 4500 } = {}) {
  return async function run({ agent, task, cwd, controller, on }) {
    const wait = () => new Promise((res, rej) => {
      const { signal } = controller;
      if (signal.aborted) return rej(new Error('stopped'));
      const stop = () => { clearTimeout(t); rej(new Error('stopped')); };
      const t = setTimeout(() => { signal.removeEventListener('abort', stop); res(); }, stepMs);
      signal.addEventListener('abort', stop, { once: true });
    });
    if (agent.lead) {
      await wait(); on.say('I will ask two agents, then report back.'); await wait();
      const named = on.team().filter((a) => task.prompt.toLowerCase().includes(a.name.toLowerCase())), team = (named.length ? named : on.team()).slice(-2);
      if (team.length) await on.handOut(team.map((a) => ({ agent: a.name, task: `Practice job from ${agent.name}` })));
      if (controller.signal.aborted) throw new Error('stopped');
      return { text: `This was a practice run. ${team.map((a) => a.name).join(' and ') || 'Nobody'} pretended to work for me. Switch to Live to get the real thing.` };
    }
    for (const [kind, a, b] of SCRIPTS[agent.id] || SCRIPTS.helper) {
      await wait();
      if (kind === 'say') on.say(a);
      else if (kind === 'tool') on.tool(a, b);
      else if (await on.approve(a, b, b.command)) on.tool(a, b);
      else on.say('No problem, I will finish without that.');
    }
    await wait();
    const file = FILES[agent.id] || FILES.helper;
    const safe = task.prompt.replace(/[<>&]/g, ' ');
    const text = `PRACTICE FILE. No AI was used to make this.\n\nTask given to ${agent.name}: ${safe}\n`;
    fs.writeFileSync(path.join(cwd, file), file.endsWith('.html') ? `<!doctype html><meta charset="utf-8"><title>Practice file</title><pre>${text}</pre>` : text);
    return { text: `This was a practice run, so no real work was done. I left a sample file, ${file}. Switch to Live to get the real thing.` };
  };
}

module.exports = { createPracticeRunner };
