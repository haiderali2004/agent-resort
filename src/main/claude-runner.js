'use strict';
// Live mode: runs one task on Claude Code through the Claude Agent SDK.
const fs = require('fs');
const path = require('path');
const { provider, providerEnv, providerError } = require('./providers');

/** True when `target` really sits inside `root`, following symlinks of whatever already exists. */
function isInside(root, target) {
  const real = (p) => {
    let head = path.resolve(p); const tail = [];
    for (;;) {
      try { return path.join(fs.realpathSync(head), ...tail); }
      catch {
        const up = path.dirname(head);
        if (up === head) return path.resolve(p);
        tail.unshift(path.basename(head)); head = up;
      }
    }
  };
  const rel = path.relative(real(root), real(target));
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

/** Files may be written freely in the agent's own folder. Everything else needs the user. */
function autoAllowed(tool, input, cwd, readRoot = cwd) {
  const p = input.file_path || input.notebook_path || input.path;
  if (['Write', 'Edit', 'NotebookEdit'].includes(tool)) {
    if (!p) return false;
    const full = path.resolve(cwd, p);
    if (!isInside(cwd, full)) return false;
    // These can change how later runs behave, so they are never silent.
    return !path.relative(cwd, full).split(path.sep).some((s) => ['.claude', '.git', '.vscode'].includes(s.toLowerCase()));
  }
  if (['Read', 'Glob', 'Grep'].includes(tool)) return isInside(readRoot, path.resolve(cwd, p || '.'));
  return ['WebSearch', 'WebFetch', 'TodoWrite'].includes(tool);
}

function detailFor(tool, input) {
  if (input.command) return String(input.command);
  const p = input.file_path || input.notebook_path || input.path;
  if (p) return String(p);
  return JSON.stringify(input, null, 2).slice(0, 2000);
}

function friendlyError(text) {
  if (/login|api key|authenticat|401|oauth/i.test(text)) {
    return `Claude Code is not signed in on this computer. Open a terminal, run "claude", sign in, then try again. (${text.slice(0, 200)})`;
  }
  return text;
}

function createClaudeRunner({ env, maxTurns = 80, getKey = () => '', findProgram = () => undefined, serviceBase = {}, serviceDir = () => undefined } = {}) {
  return async function run({ agent, notes, task, cwd, sessionId, model, brain, controller, on }) {
    const { query } = await import('@anthropic-ai/claude-agent-sdk');

    const free = brain && brain.provider !== 'claude' ? brain.provider : null; // the free service's id, if any
    const key = free ? getKey(free) : '';
    if (free && !key) throw new Error(`The ${provider(free).label} key is missing. Add it in Settings.`);
    const role = `Your name is ${agent.name}. ${agent.role}\n\nWork only in the current folder. Finish with a short, plain summary of what you made and which file to open first.${notes ? `\n\nStanding notes from the user:\n${notes}` : ''}`;
    // Free models vary a lot, so they never get commands. Web search is run by Anthropic and does not exist there.
    const tools = free ? agent.tools.filter((t) => ['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(t)) : agent.tools;

    const program = findProgram(); // undefined: let the SDK use its own copy (running from source)
    if (program === null) throw new Error('Claude Code is not installed on this computer. Open Command Prompt, run "npm install -g @anthropic-ai/claude-code", then try again.');

    const attempt = async (resume) => {
      let stderr = '';
      let final = null;
      const q = query({
        prompt: task.prompt,
        options: {
          abortController: controller,
          pathToClaudeCodeExecutable: program,
          cwd,
          resume,
          model: model || undefined,
          maxTurns,
          systemPrompt: free
            ? `${role}\n\nThe current folder is ${cwd}. Use full paths inside it for files. Your only tools are ${tools.join(', ')}.`
            : { type: 'preset', preset: 'claude_code', append: role },
          tools,
          permissionMode: 'default',
          settingSources: [], // the user's own allow-rules must not skip this app's approvals
          strictMcpConfig: true,
          env: { ...process.env, ...env, ...(free && providerEnv({ id: free, key, model, base: serviceBase[free], configDir: serviceDir(free) })) },
          stderr: (d) => { stderr = (stderr + d).slice(-4000); },
          canUseTool: async (tool, input) => {
            if (autoAllowed(tool, input, cwd, agent.readAll ? path.dirname(cwd) : cwd)) return { behavior: 'allow', updatedInput: input };
            const ok = await on.approve(tool, input, detailFor(tool, input));
            return ok
              ? { behavior: 'allow', updatedInput: input }
              : { behavior: 'deny', message: 'The user said no to this. Do not try it another way; carry on without it or explain what is blocked.' };
          },
        },
      });
      try {
        for await (const m of q) {
          if (m.parent_tool_use_id) continue;
          if (m.type === 'system' && m.subtype === 'init') on.session(m.session_id);
          else if (m.type === 'assistant') {
            for (const b of m.message.content) {
              if (b.type === 'text' && b.text.trim()) on.say(b.text.trim());
              else if (b.type === 'tool_use') on.tool(b.name, b.input);
            }
          } else if (m.type === 'user' && Array.isArray(m.message.content)) {
            for (const b of m.message.content) {
              if (b.type === 'tool_result' && b.is_error) {
                const t = typeof b.content === 'string' ? b.content : (b.content || []).map((c) => c.text || '').join(' ');
                on.problem(t.slice(0, 600));
              }
            }
          } else if (m.type === 'result') final = m;
        }
      } catch (e) {
        if (!final) throw new Error(`${e.message}${stderr ? `\n${stderr.trim()}` : ''}`);
      }
      if (!final) throw new Error(stderr.trim() || 'Claude Code ended without an answer.');
      if (final.is_error || final.subtype !== 'success') {
        const why = {
          error_max_turns: `Stopped after ${maxTurns} steps without finishing. Send "continue" to carry on.`,
        }[final.subtype];
        throw new Error(why || final.result || (final.errors || []).join('\n') || final.subtype);
      }
      return { text: final.result };
    };

    try {
      return await attempt(sessionId);
    } catch (e) {
      if (controller.signal.aborted) throw e;
      if (sessionId && /no conversation found|session.*not found/i.test(e.message)) {
        on.forgetSession();
        on.problem('The earlier conversation is gone, so this started a new one.');
        return attempt(undefined);
      }
      throw new Error((free ? providerError(free, e.message) : friendlyError(e.message)).replaceAll(key || '\0', '[key]'));
    }
  };
}

module.exports = { createClaudeRunner, autoAllowed, isInside, friendlyError };
