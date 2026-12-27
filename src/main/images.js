'use strict';
// Makes pictures with Cloudflare Workers AI. One fixed model, so nothing here can pick a dearer one.
// On Cloudflare's free plan, going past the daily allowance gives an error, not a bill.
const BASE = 'https://api.cloudflare.com/client/v4';
const MODEL = '@cf/black-forest-labs/flux-2-klein-4b'; // Apache 2.0, up to 1 megapixel costs the same

// Every shape stays under 1 megapixel, which is the cheapest step.
const SHAPES = {
  square: { width: 1024, height: 1024, use: 'Instagram post, product picture' },
  portrait: { width: 896, height: 1120, use: 'Instagram portrait, 4:5' },
  pin: { width: 832, height: 1248, use: 'Pinterest pin, 2:3' },
  story: { width: 768, height: 1360, use: 'story, reel or TikTok cover, 9:16' },
  wide: { width: 1360, height: 768, use: 'website banner or YouTube thumbnail, 16:9' },
};

const accountOk = (a) => /^[0-9a-f]{32}$/i.test(a);
const tokenOk = (t) => /^[\w-]{30,300}$/.test(t);

function explain(status, body) {
  const first = body?.errors?.[0] || {}, code = Number(first.code), text = String(first.message || '').slice(0, 200), raw = text ? ` (${text})` : '';
  if (code === 3036) return 'Today\'s free Cloudflare allowance is used up. It starts again at 00:00 UTC, which is 5 in the morning in Pakistan.';
  if (code === 3040) return 'Cloudflare is busy right now. Try again in a minute.';
  if (code === 5035) return 'Cloudflare now wants a paid plan for this picture model. Do not upgrade for this; the free offer may have changed.';
  if (code === 5007 || code === 3042) return `Cloudflare no longer has this picture model.${raw}`;
  if (status === 401 || status === 403 || [9109, 10000, 6003, 6111].includes(code)) return `Cloudflare did not accept the token for this account.${raw}`;
  if (/nsfw|safety|flagged|moderat/i.test(text)) return `Cloudflare refused this picture for safety reasons.${raw}`;
  if (status === 429) return `Cloudflare is limiting requests right now. Try again in a minute.${raw}`;
  return `Cloudflare could not make the picture. It answered ${status}.${raw}`;
}

const kindOf = (b) => (b[0] === 0xff && b[1] === 0xd8 ? 'jpg' : b.subarray(1, 4).toString() === 'PNG' ? 'png' : b.subarray(8, 12).toString() === 'WEBP' ? 'webp' : null);

async function call(url, options, signal) {
  const timeout = AbortSignal.timeout(120000);
  let r;
  try { r = await fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout, redirect: 'error' }); }
  catch (e) { if (signal?.aborted) throw new Error('stopped'); throw new Error(timeout.aborted ? 'Cloudflare took too long.' : 'Could not reach Cloudflare. Check your internet connection.'); }
  let body = null; try { body = await r.json(); } catch { /* handled below */ }
  return { status: r.status, body, ok: r.ok && body?.success !== false };
}

/** Returns { data, ext, width, height }. */
async function paint({ account, token, prompt, shape = 'square', signal, base = BASE, waitMs = 3000 }) {
  const size = SHAPES[shape] || SHAPES.square;
  for (let turn = 0; ; turn++) {
    const form = new FormData();
    form.append('prompt', String(prompt).slice(0, 2048)); form.append('width', String(size.width)); form.append('height', String(size.height));
    const r = await call(`${base}/accounts/${account}/ai/run/${MODEL}`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }, signal);
    if (!r.ok) {
      if (turn === 0 && Number(r.body?.errors?.[0]?.code) === 3040) { await new Promise((s) => setTimeout(s, waitMs)); continue; }
      throw new Error(explain(r.status, r.body));
    }
    const data = Buffer.from(String(r.body?.result?.image || ''), 'base64'), ext = kindOf(data);
    if (!ext) throw new Error('Cloudflare answered, but not with a picture.');
    return { data, ext, width: size.width, height: size.height };
  }
}

/** Check the account and token by reading the model list. Uses none of the daily allowance. */
async function checkCloudflare({ account, token, base = BASE }) {
  let r;
  try { r = await call(`${base}/accounts/${account}/ai/models/search?per_page=1`, { headers: { Authorization: `Bearer ${token}` } }); }
  catch { return { ok: false, note: 'Saved, but Cloudflare could not be reached to check it.' }; }
  if (r.ok) return { ok: true, note: 'Saved, and Cloudflare accepted it.' };
  if (r.status === 429 || r.status >= 500) return { ok: false, note: 'Saved, but Cloudflare was too busy to check it.' };
  throw new Error('Cloudflare did not accept this pair, so it was not saved. Check that the token was made on the Workers AI page of the same account.');
}

module.exports = { MODEL, SHAPES, paint, checkCloudflare, accountOk, tokenOk, explain };
