'use strict';
// How many tokens each real task used, only as the Claude Agent SDK reports it. Nothing is estimated, and its cost
// figure is never kept. Shared by the engine and the window.
const KEEP_DAYS = 31, MAX_USAGE = 1000, DAY = 24 * 3600 * 1000;
const PARTS = { in: 'input_tokens', write: 'cache_creation_input_tokens', read: 'cache_read_input_tokens', out: 'output_tokens' }; // write: new input that is also stored in the cache

const count = (v) => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
/** The four numbers, or null when there are none: a real answer never uses zero. */
function tokens(u, keys = PARTS) { const t = Object.fromEntries(Object.keys(PARTS).map((k) => [k, count(u?.[keys[k]])])); return Object.values(t).some(Boolean) ? t : null; }
const SAME = { in: 'in', write: 'write', read: 'read', out: 'out' };

/** Add the SDK's final message to a task's record. A task that had to start again has two.
 *  Its modelUsage field is not used: in a continued conversation that one holds the earlier tasks again. */
function addReport(r, final) {
  const t = tokens(final?.usage), ms = count(final?.duration_ms);
  if (t) { r.tokens ||= { in: 0, write: 0, read: 0, out: 0 }; for (const k of Object.keys(PARTS)) r.tokens[k] += t[k]; }
  if (ms) r.ms = (r.ms || 0) + ms;
}

/** Read a saved record, or null when it is damaged. One without an ending was cut off when the app closed. */
function cleanUsage(r) {
  if (![r?.id, r?.agentId, r?.name, r?.title].every((v) => typeof v === 'string') || !Number.isFinite(r.at)) return null;
  const t = tokens(r.tokens, SAME);
  return { id: r.id, agentId: r.agentId, name: r.name, title: r.title, at: r.at, free: r.free === true, ...(typeof r.by === 'string' && { by: r.by }), ...(typeof r.model === 'string' && { model: r.model }), ...(r.gave === true && { gave: true }),
    ...(t && { tokens: t }), ...(count(r.ms) && { ms: count(r.ms) }), ended: ['done', 'failed', 'stopped'].includes(r.ended) ? r.ended : 'interrupted', endedAt: Number(r.endedAt) || r.at };
}

const trim = (list, now = Date.now()) => list.filter((r) => r.at > now - KEEP_DAYS * DAY).slice(0, MAX_USAGE);
/** Midnight at the start of the first of the last `days` days, today included. */
const since = (days, now = Date.now()) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days + 1).getTime(); };
/** A task counts on the day it ended, because that is when its numbers came. */
const inDays = (list, days, now) => list.filter((r) => !r.ended || r.endedAt >= since(days, now));

/** Totals, agents and tasks, with Claude and the free models apart. Each task is counted once, under the agent that did it. */
function summarize(list, days, now) {
  const group = (rows) => {
    const blank = () => ({ tasks: 0, unknown: 0, in: 0, cached: 0, out: 0 }), total = blank(), agents = new Map();
    const tasks = rows.map((r) => ({ ...r, known: !!r.tokens, in: r.tokens ? r.tokens.in + r.tokens.write : 0, cached: r.tokens?.read || 0, out: r.tokens?.out || 0 })).sort((a, b) => (b.endedAt || Infinity) - (a.endedAt || Infinity) || b.at - a.at);
    for (const t of tasks) if (t.ended) {
      if (!agents.has(t.agentId)) agents.set(t.agentId, { agentId: t.agentId, name: t.name, ms: 0, gave: false, ...blank() }); const a = agents.get(t.agentId);
      for (const x of [total, a]) { x.tasks++; if (!t.known) x.unknown++; for (const k of ['in', 'cached', 'out']) x[k] += t[k]; }
      a.ms += t.ms || 0; a.gave ||= !!t.gave;
    }
    return { total, agents: [...agents.values()].sort((a, b) => b.in + b.out - a.in - a.out), tasks };
  };
  const rows = inDays(list, days, now); return { claude: group(rows.filter((r) => !r.free)), free: group(rows.filter((r) => r.free)) };
}

module.exports = { addReport, cleanUsage, trim, inDays, summarize };
