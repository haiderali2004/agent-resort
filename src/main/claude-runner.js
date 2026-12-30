'use strict';
// Live mode: runs one task on Claude Code through the Claude Agent SDK.
const path = require('path');
const { createHash } = require('crypto');
const { isInside } = require('./inside');
const { agentTools } = require('./agent-tools');
const { provider, providerEnv, providerError } = require('./providers');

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

// Handing out work, cutting video and waiting for the user's OK can all take long.
const HOURS = String(12 * 3600 * 1000);
const WAIT_LONG = { MCP_TOOL_TIMEOUT: HOURS, CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT: HOURS, CLAUDE_CODE_SDK_MCP_TOOL_IDLE_TIMEOUT: HOURS, CLAUDE_CODE_STREAM_CLOSE_TIMEOUT: HOURS };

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

function createClaudeRunner({ env, maxTurns = 80, getKey = () => '', findProgram = () => undefined, paint = null, hear = null, pdf = null, ffmpeg = () => null, builder = null, island = null, serviceBase = {}, serviceDir = () => undefined } = {}) {
  return async function run({ agent, notes, task, cwd, sessionId, model, brain, controller, on }) {
    const { query, tool, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk');

    const free = brain && brain.provider !== 'claude' ? brain.provider : null; // the free service's id, if any
    const key = free ? getKey(free) : '';
    if (free && !key) throw new Error(`The ${provider(free).label} key is missing. Add it in Settings.`);
    const role = `Your name is ${agent.name}. ${agent.role}\n\nWork only in the current folder. Finish with a short, plain summary of what you made and which file to open first. When the user will read, print, send or hand in a text, save it with save_document as Word or PDF, not as .md, unless they ask for another format.${notes ? `\n\nStanding notes from the user:\n${notes}` : ''}`;
    // Free models vary a lot, so they never get commands. Web search is run by Anthropic and does not exist there.
    const tools = free ? agent.tools.filter((t) => ['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(t)) : agent.tools;

    if (agent.planner && island) await island(cwd, agent.id);
    const source = agent.builder ? await builder.prepare({ cwd, signal: controller.signal, progress: (l) => on.progress('library', l) }) : ''; // the newest code, before it starts
    const steps = agent.builder ? 300 : maxTurns;

    const team = agent.lead ? `\n\nYour team:\n${on.team().map((a) => `- ${a.name}, ${a.job}, in ${a.dept}. Can: ${a.can}.`).join('\n')}\n\nThe agents work in departments. When the user names a department, use only its agents. Always give a job to one agent by name, never to a department.` : '';
    const special = agentTools({ tool, agent, cwd, task, on, signal: controller.signal, free, paint, hear, pdf, ffmpeg, builder });
    const mcpServers = { resort: createSdkMcpServer({ name: 'resort', alwaysLoad: true, tools: special }) };

    const program = findProgram(); // undefined: let the SDK use its own copy (running from source)
    if (program === null) throw new Error('Claude Code is not installed on this computer. Open Command Prompt, run "npm install -g @anthropic-ai/claude-code", then try again.');

    // Claude Code keeps the instructions a conversation started with. When the role, notes or team have changed
    // since then, the change has to travel in the message itself or the agent never hears of it.
    const brief = role + team, mark = createHash('sha256').update(brief).digest('hex').slice(0, 16);
    const news = `[From the app: your instructions changed since this conversation began. These replace the old ones, also where you said something different earlier.]\n\n${brief}\n\n[The user's new message:]\n`;

    const ask = source ? `${task.prompt}\n\n[From the app: ${source}]` : task.prompt;
    const message = task.attached?.length ? `${ask}\n\nFiles the user attached:\n${task.attached.map((f) => `- ${f}`).join('\n')}` : ask;

    const attempt = async (resume) => {
      let stderr = '';
      let final = null;
      const q = query({
        prompt: resume && on.briefMark() !== mark ? news + message : message,
        options: {
          abortController: controller,
          pathToClaudeCodeExecutable: program,
          cwd,
          resume,
          model: model || undefined,
          maxTurns: steps,
          systemPrompt: free
            ? `${role}${team}\n\nThe current folder is ${cwd}. Use full paths inside it for files. Your only tools are ${[...tools, ...special.map((s) => s.name)].join(', ')}.`
            : { type: 'preset', preset: 'claude_code', append: role + team },
          tools,
          permissionMode: 'default',
          settingSources: [], // the user's own allow-rules must not skip this app's approvals
          strictMcpConfig: true,
          mcpServers,
          env: { ...process.env, ...env, ...WAIT_LONG, ...(free && providerEnv({ id: free, key, model, base: serviceBase[free], configDir: serviceDir(free) })) },
          stderr: (d) => { stderr = (stderr + d).slice(-4000); },
          canUseTool: async (tool, input) => {
            if (special.some((s) => tool === `mcp__resort__${s.name}`)) return { behavior: 'allow', updatedInput: input };
            if (tool === 'Read' && input.file_path && on.attached(path.resolve(cwd, input.file_path))) return { behavior: 'allow', updatedInput: input };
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
          if (m.type === 'system' && m.subtype === 'init') { on.session(m.session_id); on.model(m.model); }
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
      finally { if (final) on.usage(final); } // also for a task that failed or was stopped, if the report still came
      if (!final) throw new Error(stderr.trim() || 'Claude Code ended without an answer.');
      if (final.is_error || final.subtype !== 'success') {
        const why = {
          error_max_turns: `Stopped after ${steps} steps without finishing. Send "continue" to carry on.`,
        }[final.subtype];
        throw new Error(why || final.result || (final.errors || []).join('\n') || final.subtype);
      }
      on.briefMark(mark);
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
