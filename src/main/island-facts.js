'use strict';
// What the island planner looks at before it gives ideas. Written fresh by the app before each of its tasks.
const fs = require('fs');
const path = require('path');

function islandFacts(engine, { version, docs = [] }, except) {
  const done = engine.tasks.filter((t) => t.mode === 'live' && t.agentId !== except && t.endedAt), name = (id) => engine.agents.find((a) => a.id === id)?.name || id;
  const of = (id) => done.filter((t) => t.agentId === id), day = (t) => new Date(t).toLocaleDateString('en-GB');
  const crew = engine.active().map((a) => { const ts = of(a.id), bad = ts.filter((t) => t.status === 'failed').length; return `- ${a.name} (${a.job}, in ${engine.departments.find((d) => d.id === engine.deptOf(a)).name}): ${ts.length} real tasks, ${bad} failed, ${ts.length ? `last used ${day(ts[0].endedAt)}` : 'never used'}. Brain: ${a.brain.provider === 'claude' ? 'Claude' : 'free model'}. Look: ${a.color}, hat ${a.hat}.`; });
  const have = new Set(engine.active().map((a) => a.preset)), rest = engine.agents.filter((a) => !a.active && !have.has(a.id)).map((a) => `- ${a.job}: ${a.note} (${a.needs === 'click' ? 'can be added now' : 'not built yet'})`);
  const asks = done.slice(0, 40).map((t) => `- ${name(t.agentId)}, ${t.status}: ${t.prompt.replace(/\s+/g, ' ').slice(0, 200)}${t.error ? ` | Problem: ${t.error.replace(/\s+/g, ' ').slice(0, 200)}` : ''}`);
  return `# The island today\n\nWritten by the app. Version ${version}. Files in the bins: ${JSON.stringify(engine.bins.counts())}.\n\n## Agents on the island\n${crew.join('\n')}\n\n## Agents not on the island\n${rest.join('\n') || '- none'}\n\n## The last real tasks, newest first\n${asks.join('\n') || '- none yet'}\n\n${docs.map(([t, x]) => `## ${t}\n\n${x.slice(0, 24000).replace(/^#/gm, '###')}\n`).join('\n')}`;
}
/** `shot` returns a PNG of the island, or null when the window is not showing. */
async function writeIsland(engine, cwd, about, shot, except) {
  fs.mkdirSync(cwd, { recursive: true }); fs.writeFileSync(path.join(cwd, 'island.md'), islandFacts(engine, about, except));
  const png = await shot().catch(() => null), p = path.join(cwd, 'island.png'); if (png?.length) fs.writeFileSync(p, png); else fs.rmSync(p, { force: true });
}
module.exports = { islandFacts, writeIsland };
