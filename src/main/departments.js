'use strict';
// Departments: which agents belong together, and where each group sits on the island. Pure rules, used by the app and its window.
const DEPARTMENTS = [
  { id: 'office', name: 'Head office', color: '#ffd34d' },
  { id: 'build', name: 'Websites and apps', color: '#6bb8ee' },
  { id: 'studio', name: 'Creative studio', color: '#ff8fa8' },
  { id: 'sales', name: 'Sales', color: '#7fd08a' },
  { id: 'ideas', name: 'Ideas and research', color: '#b3a2f7' },
  { id: 'numbers', name: 'Numbers and exams', color: '#ffab6b' },
];
const SPARE = ['#5fd0c5', '#d9b38c', '#e3a0e8', '#b8d65c'];
const MAX_DEPARTMENTS = DEPARTMENTS.length + SPARE.length;

// By ready-made type or built-in id.
const HOME = { boss: 'office', logs: 'office', reporter: 'office', helper: 'office', web: 'build', bugs: 'build', pos: 'build', builder: 'build', posts: 'studio', images: 'studio', editor: 'studio', clips: 'studio', clients: 'sales', listings: 'sales', deals: 'sales', research: 'ideas', ideas: 'ideas', planner: 'ideas', prompts: 'ideas', exams: 'numbers', maths: 'numbers' };
const WORDS = [['build', /\b(web|site|app|code|coder|coding|develop\w*|program\w*|software|database|devops|bug)/i], ['studio', /\b(design\w*|photo\w*|video\w*|image|picture|post|social|caption|content|logo|music|thumbnail|reel|story|blog|script)/i], ['sales', /\b(sale|sales|sell\w*|client|customer|market\w*|email|shop|price|product|lead|ads?)\b/i], ['numbers', /\b(math\w*|number|exam|quiz|teach\w*|lesson|calculat\w*|account\w*|budget|book-?keep\w*)/i], ['ideas', /\b(idea|research\w*|trend|study|analy\w*|plan\w*)/i]];

/** The department an agent is in: the user's choice first, then its type, then its job title. */
function departmentOf(agent, chosen, list) {
  const ok = (id) => list.some((d) => d.id === id);
  if (ok(chosen?.[agent.id])) return chosen[agent.id];
  const guess = HOME[agent.preset || agent.id] || WORDS.find(([, re]) => re.test(agent.job))?.[0] || 'office';
  return ok(guess) ? guess : list[0].id;
}

/** Keep only a list that makes sense from the save file. */
function cleanDepartments(list) {
  const seen = new Set(), out = (Array.isArray(list) ? list : []).filter((d) => /^[a-z0-9-]{2,30}$/.test(d?.id) && !seen.has(d.id) && seen.add(d.id) && typeof d.name === 'string' && d.name.trim() && /^#[0-9a-f]{6}$/i.test(d.color)).slice(0, MAX_DEPARTMENTS).map(({ id, name, color }) => ({ id, name: name.trim().slice(0, 24), color }));
  return out.length ? out : DEPARTMENTS.map((d) => ({ ...d }));
}

const SIDE = 12; // chairs around the pool, and as many on the lawn
/** Place groups side by side in one row of 12, with an empty chair between them while there is room. */
function row(groups, shift = 0) {
  const n = groups.reduce((s, g) => s + g.size, 0); let gaps = Math.min(Math.max(0, groups.length - 1), SIDE - n);
  let at = Math.max(0, Math.min(SIDE - n - gaps, Math.round((SIDE - 1) / 2 - (n + gaps - 1) / 2 - 0.25) + shift));
  return groups.map((g) => { const from = at; at += g.size + (gaps-- > 0 ? 1 : 0); return { ...g, from }; });
}
/**
 * Where each department sits. `sizes` holds how many chairs each needs.
 * Returns pieces { team, first, size, row: 'pool'|'lawn', from }: `first` is the first member of that piece.
 * A department stays in one piece whenever the chairs allow it, and on the side it was on (`before`: 'pool' or 'lawn' for each) when that works out.
 */
function seatPlan(sizes, before = []) {
  const groups = sizes.map((size, team) => ({ team, size, first: 0 })).filter((g) => g.size), total = groups.reduce((s, g) => s + g.size, 0);
  let best = null; const score = (n, pool) => n + groups.reduce((s, g) => s + (before[g.team] === (pool.includes(g) ? 'pool' : 'lawn') ? 4 : 0), 0);
  if (total <= SIDE) best = { pool: groups, lawn: [] };
  else for (let bits = 0; bits < 1 << groups.length; bits++) {
    const pool = groups.filter((_, i) => bits & (1 << i)), n = pool.reduce((s, g) => s + g.size, 0);
    if (n <= SIDE && total - n <= SIDE && (!best || score(n, pool) > best.s)) best = { s: score(n, pool), pool, lawn: groups.filter((g) => !pool.includes(g)) };
  }
  if (!best) { // no way to keep all whole: fill the pool in order and carry on on the lawn
    best = { pool: [], lawn: [] }; let left = SIDE;
    for (const g of groups) { const here = Math.min(left, g.size); if (here) best.pool.push({ ...g, size: here }); if (g.size > here) best.lawn.push({ team: g.team, size: g.size - here, first: here }); left -= here; }
    let room = SIDE; best.lawn = best.lawn.flatMap((g) => { const size = Math.min(room, g.size); room -= size; return size ? [{ ...g, size }] : []; });
  }
  return [...row(best.pool).map((g) => ({ ...g, row: 'pool' })), ...row(best.lawn, 1).map((g) => ({ ...g, row: 'lawn' }))];
}

module.exports = { DEPARTMENTS, SPARE, MAX_DEPARTMENTS, departmentOf, cleanDepartments, seatPlan };
