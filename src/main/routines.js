'use strict';
// Saved routines: a task text with [blanks], for one agent. Used by the app and by its window.
// Nothing here starts a task. Only the Send button in the preview does.
const MAX_ROUTINES = 50, MAX_NAME = 60, MAX_TEXT = 20000;

// [business], but not a markdown link like [site](https://...)
const BLANK = /\[([^[\]\n]{1,60})\](?!\()/g;
const keyOf = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase();

/** The blanks in a text, in order. The same blank twice counts once. */
function blanksOf(text) {
  const found = new Map();
  for (const [, label] of text.matchAll(BLANK)) if (label.trim() && !found.has(keyOf(label))) found.set(keyOf(label), label.trim());
  return [...found].map(([key, label]) => ({ key, label }));
}

/** Put the answers in, in one pass, so brackets inside an answer stay as typed. `values` is a Map from key to answer. */
function fillBlanks(text, values) {
  const answer = (key) => String(values.get(key) ?? '').trim();
  const missing = blanksOf(text).filter((b) => !answer(b.key));
  if (missing.length) throw new Error(`Fill in: ${missing.map((b) => b.label).join(', ')}.`);
  const full = text.replace(BLANK, (all, label) => (label.trim() ? answer(keyOf(label)) : all)).trim();
  if (full.length > MAX_TEXT) throw new Error('The text is too long with these answers.');
  return full;
}

/** Check a routine and keep only known fields. Throws a readable reason. */
function cleanRoutine(r, id) {
  const name = String(r?.name ?? '').trim(), text = String(r?.text ?? '').trim(), agentId = String(r?.agentId ?? '');
  if (!name) throw new Error('Give the routine a name.');
  if (name.length > MAX_NAME) throw new Error(`The name can have ${MAX_NAME} letters at most.`);
  if (!text) throw new Error('Write the task text.');
  if (text.length > MAX_TEXT) throw new Error('The task text is too long.');
  if (!/^[a-z0-9-]{1,50}$/.test(agentId)) throw new Error('Pick an agent.');
  return { id, name, agentId, text };
}

// Shown only while the Instructor is on the island. Once edited or deleted it does not come back.
const STARTER = { id: 'starter', name: 'Poster background for Pinterest', text: 'Ask the Prompt engineer to write a prompt for a [business] poster background, then give it to the Image maker to make as a Pinterest pin' };

module.exports = { MAX_ROUTINES, MAX_NAME, MAX_TEXT, STARTER, blanksOf, fillBlanks, cleanRoutine };
