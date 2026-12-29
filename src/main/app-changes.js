'use strict';
// What became of each App builder task. Goes only by what the check and publish steps recorded and the version
// that is running, never by what the agent wrote. Shared by the engine and the window.
const MAX_CHANGES = 200;
const STEPS = ['test-refused', 'check-failed', 'check-passed', 'publish-refused', 'publish-failed', 'sending', 'published'];
const LABEL = { working: 'Working', ok: 'Needs my OK', unpublished: 'Not published', published: 'Published in version', installed: 'Installed', unknown: 'Unknown' };

const parts = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v || '')?.slice(1).map(Number);
/** True when version a is newer than version b. */
function newer(a, b) { const x = parts(a), y = parts(b); if (!x || !y) return false; const i = [0, 1, 2].find((n) => x[n] !== y[n]); return i !== undefined && x[i] > y[i]; }

/** The first line of a text, cut at a word. */
function shortLine(text, max = 70) {
  const line = String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
  return line.length > max ? `${line.slice(0, max).replace(/\s+\S*$/, '')}…` : line;
}
const why = (text) => shortLine(text, 200).replace(/[:.]$/, '');

/** Why nothing went out, as far as the record tells. */
function reason(c) {
  if (c.practice) return 'This was a practice task, so nothing real was changed.';
  if (c.ended === 'stopped') return 'The task was stopped.';
  if (c.ended === 'interrupted') return 'The app closed before the task finished.';
  if (c.ended === 'failed') return `The task did not finish${c.error ? `: ${why(c.error)}` : ''}.`;
  const { kind, text } = c.step || {};
  if (kind === 'publish-refused') return 'You said no to publishing.';
  if (kind === 'publish-failed') return `Publishing did not work: ${why(text)}.`;
  if (kind === 'test-refused') return 'You said no to running the test copy.';
  if (kind === 'check-failed') return `The last check did not pass: ${why(text)}.`;
  if (kind === 'check-passed') return 'The check passed, but publishing was never started.';
  return c.edited ? 'Files were changed, but no check was started.' : 'No file was edited, and no check or publishing was started.';
}

/**
 * @param c        the record of one task
 * @param live     that task's status while it is still going: 'running' or 'waiting'
 * @param version  the version of the app that is running
 * @returns {{status: string, label: string, note: string, update: boolean}}
 */
function statusOf(c, live, version) {
  const is = (status, note = '', more = '') => ({ status, label: LABEL[status] + more, note, update: status === 'published' });
  if (live === 'waiting') return is('ok');
  if (live === 'running') return is('working');
  if (c.unknown) return is('unknown', 'This task is from before the app kept a record.');
  if (c.version) return newer(c.version, version) ? is('published', '', ` ${c.version}`) : is('installed', `Came with version ${c.version}.`);
  if (c.step?.kind === 'sending') return is('unknown', `The task ended while version ${c.step.version} was being sent, so the result is not known.`);
  return is('unpublished', `Ended without publishing. ${reason(c)}`);
}

/** The first version another task published after this one ended with work left over. It may hold that work, which is all the record can tell. */
function laterVersion(all, c) {
  if (c.version || c.unknown || c.practice || !c.endedAt || !(c.edited || c.step)) return null;
  return all.filter((x) => x.version && x.publishedAt > c.endedAt).sort((a, b) => a.publishedAt - b.publishedAt)[0]?.version || null;
}

/** Read a saved record, or null when it is damaged. */
function cleanChange(c) {
  if (typeof c?.id !== 'string' || typeof c.title !== 'string' || !Number.isFinite(c.at)) return null;
  const r = { id: c.id, title: c.title, at: c.at }; if (c.unknown === true) return { ...r, unknown: true };
  for (const k of ['practice', 'edited']) if (c[k] === true) r[k] = true;
  if (STEPS.includes(c.step?.kind)) r.step = { kind: c.step.kind, ...(c.step.text && { text: String(c.step.text) }), ...(parts(c.step.version) && { version: c.step.version }) };
  if (parts(c.version)) { r.version = c.version; r.publishedAt = Number(c.publishedAt) || c.at; }
  r.ended = ['done', 'failed', 'stopped'].includes(c.ended) ? c.ended : 'interrupted'; // no ending saved: the app closed
  r.endedAt = Number(c.endedAt) || Date.now(); if (c.error) r.error = String(c.error);
  return r;
}

module.exports = { MAX_CHANGES, newer, shortLine, statusOf, laterVersion, cleanChange };
