'use strict';
// Free model services that speak the same language as Claude Code. To add one, add an entry here.
//   isFree : the only guard against spending money, so it must accept zero-price models and nothing else
//   error  : turns the service's own error text into something a person can act on

const get = (url, key, more = {}) => fetch(url, { signal: AbortSignal.timeout(15000), ...more, headers: { Authorization: `Bearer ${key}`, ...more.headers } });
const code = (text, ...codes) => new RegExp(`\\b(${codes.join('|')})\\b`).test(text);

/** OpenRouter's day ends at midnight UTC. Shown in this computer's own time. */
const resetAt = () => new Date(new Date().setUTCHours(24, 0, 0, 0)).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const ZAI_FREE = [{ id: 'glm-4.7-flash', name: 'GLM-4.7-Flash' }, { id: 'glm-4.5-flash', name: 'GLM-4.5-Flash' }];

const PROVIDERS = {
  zai: {
    label: 'Z.ai',
    base: 'https://api.z.ai/api/anthropic',
    defaultModel: 'glm-4.7-flash',
    models: ZAI_FREE,
    retries: '4',
    // Exact names only: other models with "flash" in the name cost money.
    isFree: (m) => ZAI_FREE.some((f) => f.id === m),
    keyOk: (k) => /^[\w-]{16,80}\.[\w-]{8,80}$/.test(k),
    keyHint: 'It is two parts joined by a dot.',
    error(text) {
      if (code(text, 1113) || /insufficient balance|recharge/i.test(text)) return 'Z.ai asked for a paid balance. The app only uses its free models, so do not add money: the free offer may have changed.';
      if (code(text, 1211, 1220, 1221, 1311)) return 'Z.ai does not offer this free model to your account now. Pick the other one under the agent\'s name.';
      if (code(text, 1315)) return 'This key belongs to a different Z.ai product. Make a normal API key and save it in Settings.';
      if (code(text, 1000, 1001, 1003, 1005, 401) || /authenticat|api key|login/i.test(text)) return 'Z.ai did not accept the key. Save it again in Settings.';
      if (code(text, 1308, 1310, 1313)) return 'The free limit at Z.ai was reached. The text below may say when it resets.';
      if (code(text, 1302, 1305, 429, 529) || /rate.?limit|overload/i.test(text)) return 'Z.ai is busy, or the free model was asked too much at once. Wait a minute, then press Try again.';
      return null;
    },
    /** A one-token question to a free model: the only check that proves the key works for what the app does. */
    async check(base, key) {
      const r = await get(`${base}/v1/messages`, key, {
        method: 'POST', headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model: 'glm-4.7-flash', max_tokens: 1, messages: [{ role: 'user', content: 'Hi' }] }),
      });
      const text = await r.text();
      return r.ok && /"type"\s*:\s*"message"/.test(text) ? null : `${r.status} ${text}`;
    },
  },

  openrouter: {
    label: 'OpenRouter',
    base: 'https://openrouter.ai/api',
    defaultModel: 'openrouter/free',
    models: [{ id: 'openrouter/free', name: 'Picked automatically' }],
    retries: '2', // failed tries count toward the free daily limit
    isFree: (m) => /^(openrouter\/free|[\w.-]+\/[\w.-]+:free)$/.test(m),
    keyOk: (k) => /^sk-or-[\w-]{10,200}$/.test(k),
    keyHint: 'It starts with sk-or-',
    error(text) {
// Its own limits are named in the text. "Provider returned error" is the company running the model, and is not about this account.
      if (/free-models-per-day/i.test(text)) return `Your free OpenRouter requests for today are used up (50 a day without buying credit). They start again at ${resetAt()}. Until then, choose Z.ai or Claude in the Brain menu.`;
      if (/free-models-per-min/i.test(text)) return 'That was more than 20 free requests in one minute. Wait a minute, then press Try again.';
      if (/provider returned error|upstream|overloaded|\b(502|503|529)\b/i.test(text)) return 'This free model is busy right now. It is not your own limit. Choose Picked automatically or another model in the Brain menu, then press Try again. Failed tries can also count toward your free requests.';
      if (/\b429\b|rate.?limit/i.test(text)) return 'OpenRouter is limiting requests right now. Wait a few minutes, then press Try again. If it keeps happening, your free requests for today may be used up.';
      if (/\b402\b|insufficient|negative balance/i.test(text)) return 'OpenRouter says the account balance is below zero, which also blocks free models.';
      if (/data policy|privacy/i.test(text)) return 'Your OpenRouter privacy settings block this free model. Check openrouter.ai/settings/privacy.';
      if (/\b401\b|\b403\b|api key|authenticat|login/i.test(text)) return 'OpenRouter did not accept the key. Save it again in Settings.';
      if (/\b404\b|no endpoints|model.*(not|exist)/i.test(text)) return 'This free model is not available now. Pick another one under the agent\'s name.';
      return null;
    },
    async check(base, key) {
      const r = await get(`${base}/v1/key`, key);
      return r.ok ? null : `${r.status} ${await r.text()}`;
    },
    /** Free models that can use tools, by name. */
    async list(base) {
      const r = await fetch(`${base}/v1/models`, { signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('OpenRouter did not send its model list.');
      const { data } = await r.json();
      return data
        .filter((m) => /^[\w.-]+\/[\w.-]+:free$/.test(m.id) && m.supported_parameters?.includes('tools'))
        .map((m) => ({ id: m.id, name: String(m.name || m.id).slice(0, 80) }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },
  },
};

const provider = (id) => { if (!Object.hasOwn(PROVIDERS, id)) throw new Error('Unknown service'); return PROVIDERS[id]; };

/**
 * Settings that send Claude Code to a free service instead of Anthropic. Every model slot is set, because
 * Claude Code also makes small background calls and those would otherwise ask for a paid model.
 */
function providerEnv({ id, key, model, base, configDir }) {
  const p = provider(id);
  if (!p.isFree(model)) throw new Error('Only free models can be used.');
  const env = {
    ANTHROPIC_BASE_URL: base || p.base, ANTHROPIC_AUTH_TOKEN: key, ANTHROPIC_API_KEY: '', CLAUDE_CODE_OAUTH_TOKEN: undefined,
    ANTHROPIC_MODEL: model, ANTHROPIC_SMALL_FAST_MODEL: model, CLAUDE_CODE_SUBAGENT_MODEL: model,
    CLAUDE_CONFIG_DIR: configDir, // keeps the user's own Claude sign-in completely out of these runs
    CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS: '1',
    CLAUDE_CODE_MAX_RETRIES: p.retries,
  };
  for (const n of ['FABLE', 'OPUS', 'SONNET', 'HAIKU']) env[`ANTHROPIC_DEFAULT_${n}_MODEL`] = model;
  return env;
}

function providerError(id, text) {
  const nice = provider(id).error(text);
  return nice ? `${nice} (${text.slice(0, 240)})` : text;
}

/** Try a key. Throws when it is refused; otherwise says whether it was proven to work. */
async function checkKey(id, base, key) {
  const p = provider(id);
  let problem;
  try { problem = await p.check(base || p.base, key); } catch { return { ok: false, note: `Key saved, but ${p.label} could not be reached to check it.` }; }
  if (!problem) return { ok: true, note: `Key saved, and ${p.label} accepted it.` };
  const why = p.error(problem) || `${p.label} answered: ${problem.slice(0, 160)}`;
  if (/did not accept the key|different Z\.ai product/.test(why)) throw new Error(why.replace(' Save it again in Settings.', ' It was not saved.'));
  return { ok: false, note: `Key saved, but the test did not pass. ${why}` };
}

module.exports = { PROVIDERS, provider, providerEnv, providerError, checkKey };
