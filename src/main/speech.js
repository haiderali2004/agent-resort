'use strict';
// Speech to text with Cloudflare's Whisper. Shares the free daily allowance with pictures (about 47 units a minute).
const { call, explain, BASE } = require('./images');
const MODEL = '@cf/openai/whisper-large-v3-turbo';

/** Returns [{ text, start, end }] for each spoken word, in seconds from the start of this piece of audio. */
async function transcribe({ account, token, audio, language, signal, base = BASE }) {
  const r = await call(`${base}/accounts/${account}/ai/run/${MODEL}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ audio: audio.toString('base64'), task: 'transcribe', vad_filter: true, condition_on_previous_text: false, ...(language && { language }) }),
  }, signal);
  if (!r.ok) throw new Error(explain(r.status, r.body));
  const words = [];
  for (const s of r.body?.result?.segments || []) {
    if (s.words?.length) for (const w of s.words) words.push({ text: String(w.word).trim(), start: Number(w.start), end: Number(w.end) });
    else { // no word times: spread them evenly over the sentence
      const parts = String(s.text || '').trim().split(/\s+/).filter(Boolean), step = (s.end - s.start) / Math.max(1, parts.length);
      parts.forEach((text, i) => words.push({ text, start: s.start + i * step, end: s.start + (i + 1) * step }));
    }
  }
  return words.filter((w) => w.text && Number.isFinite(w.start) && Number.isFinite(w.end));
}
module.exports = { transcribe, SPEECH_MODEL: MODEL };
