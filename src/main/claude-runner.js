'use strict';
// Live mode: runs one task on Claude Code through the Claude Agent SDK.
const path = require('path');
const { createHash } = require('crypto');
const { isInside } = require('./inside');
const { SHAPES } = require('./images');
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

// Other agents can work for a long time, and wait for the user's OK, before a hand-out returns.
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

function createClaudeRunner({ env, maxTurns = 80, getKey = () => '', findProgram = () => undefined, paint = null, serviceBase = {}, serviceDir = () => undefined } = {}) {
  return async function run({ agent, notes, task, cwd, sessionId, model, brain, controller, on }) {
    const { query, tool, createSdkMcpServer } = await import('@anthropic-ai/claude-agent-sdk');

    const free = brain && brain.provider !== 'claude' ? brain.provider : null; // the free service's id, if any
    const key = free ? getKey(free) : '';
    if (free && !key) throw new Error(`The ${provider(free).label} key is missing. Add it in Settings.`);
    const role = `Your name is ${agent.name}. ${agent.role}\n\nWork only in the current folder. Finish with a short, plain summary of what you made and which file to open first.${notes ? `\n\nStanding notes from the user:\n${notes}` : ''}`;
    // Free models vary a lot, so they never get commands. Web search is run by Anthropic and does not exist there.
    const tools = free ? agent.tools.filter((t) => ['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(t)) : agent.tools;

    const { z } = require('zod'), special = [];
    let team = '';
    // The instructor's special tool: give work to other agents and wait for the results.
    if (agent.lead) {
      team = `\n\nYour team:\n${on.team().map((a) => `- ${a.name}, ${a.job}. Can: ${a.can}.`).join('\n')}`;
      const job = z.object({
        agent: z.string().describe('The name from your team list'),
        task: z.string().min(1).describe('A complete instruction. The agent cannot see this conversation or the other agents\' answers, so include every detail it needs, word for word where it matters'),
        files: z.array(z.string()).optional().describe('Files to hand over, written as Name/file exactly as they appear in earlier results'),
      });
      special.push(
        tool('ask_agents', 'Give one or more agents a job and wait until all of them finish. Jobs in one call run side by side, so use separate calls when one job needs the result of another. Returns each agent\'s answer and its files.',
          { jobs: z.array(job).min(1).max(6) }, async ({ jobs }) => ({ content: [{ type: 'text', text: await on.handOut(jobs) }] })),
      );
    }
    if (agent.images) {
      special.push(tool('make_image', `Make one picture and save it in your folder. Shapes: ${Object.entries(SHAPES).map(([k, s]) => `${k} (${s.use})`).join('; ')}.`,
        { prompt: z.string().min(3).max(2048).describe('The full description, in English'), shape: z.enum(Object.keys(SHAPES)), file_name: z.string().describe('A short name for the file, without an ending') },
        async ({ prompt, shape, file_name: name }) => {
          try {
            const full = on.canPaint(); if (full) throw new Error(full);
            const pic = await paint({ prompt, shape, signal: controller.signal });
            const file = on.savePicture(name, pic), content = [{ type: 'text', text: `Saved ${file}, ${pic.width}x${pic.height}.${free ? ' You cannot see it, so say it is unchecked.' : ' Look at it before you answer.'}` }];
            if (!free) content.push({ type: 'image', data: pic.data.toString('base64'), mimeType: { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[pic.ext] });
            return { content };
          } catch (e) { return { isError: true, content: [{ type: 'text', text: e.message }] }; }
        }));
    }
    const mcpServers = special.length ? { resort: createSdkMcpServer({ name: 'resort', alwaysLoad: true, tools: special }) } : undefined;

    const program = findProgram(); // undefined: let the SDK use its own copy (running from source)
    if (program === null) throw new Error('Claude Code is not installed on this computer. Open Command Prompt, run "npm install -g @anthropic-ai/claude-code", then try again.');

    // Claude Code keeps the instructions a conversation started with. When the role, notes or team have changed
    // since then, the change has to travel in the message itself or the agent never hears of it.
    const brief = role + team, mark = createHash('sha256').update(brief).digest('hex').slice(0, 16);
    const news = `[From the app: your instructions changed since this conversation began. These replace the old ones, also where you said something different earlier.]\n\n${brief}\n\n[The user's new message:]\n`;

    const attempt = async (resume) => {
      let stderr = '';
      let final = null;
      const q = query({
        prompt: resume && on.briefMark() !== mark ? news + task.prompt : task.prompt,
        options: {
          abortController: controller,
          pathToClaudeCodeExecutable: program,
          cwd,
          resume,
          model: model || undefined,
          maxTurns,
          systemPrompt: free
            ? `${role}${team}\n\nThe current folder is ${cwd}. Use full paths inside it for files. Your only tools are ${[...tools, agent.lead && 'ask_agents', agent.images && 'make_image'].filter(Boolean).join(', ')}.`
            : { type: 'preset', preset: 'claude_code', append: role + team },
          tools,
          permissionMode: 'default',
          settingSources: [], // the user's own allow-rules must not skip this app's approvals
          strictMcpConfig: true,
          mcpServers,
          env: { ...process.env, ...env, ...(agent.lead && WAIT_LONG), ...(free && providerEnv({ id: free, key, model, base: serviceBase[free], configDir: serviceDir(free) })) },
          stderr: (d) => { stderr = (stderr + d).slice(-4000); },
          canUseTool: async (tool, input) => {
            if (special.some((s) => tool === `mcp__resort__${s.name}`)) return { behavior: 'allow', updatedInput: input };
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
