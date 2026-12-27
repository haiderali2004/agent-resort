# Agent Resort

A desktop app where your AI agents live on a 3D island and do real work.

## Install (Windows)

1. Download `Agent-Resort-Setup-....exe` from this project's Releases page and open it.
2. Windows may warn that the publisher is unknown, because the app is not code-signed. Choose More info > Run anyway.
3. Start it from the Agent Resort icon on the desktop.

For Live work with Claude, install Claude Code too: `npm install -g @anthropic-ai/claude-code`

## Updates

The app looks for a new version when it starts, and when you press Settings > Check for updates.
It downloads and installs only after you click. History, notes and work files are kept.

## Practice and Live

- **Practice** (the default) is pretend work. It costs nothing and is only for seeing the app move.
- **Live** gives the task to Claude Code. Sign in once first: open a terminal, run `claude`, and follow it.
  It uses your own Claude account and its limits.

## Leo and the free models

Leo works on free OpenRouter models instead of your Claude account.

1. Make a free account and key at https://openrouter.ai/settings/keys
2. In the app: Settings > OpenRouter key > Save key
3. Switch to Live and give Leo a task

- "Brain", under an agent's name, picks its model. Nova is Claude only because she needs web search.
- Only zero-price models are accepted, so this cannot spend OpenRouter credit.
- Free limit: 20 requests a minute, and 50 a day (1,000 after buying $10 of credit). One task uses several.
- On a free model an agent can write files but cannot run commands or search the web.
- Free models may keep what you send. Leave out client and private data.

**Copy and open Arena** copies your text and opens arena.ai. You paste and send it there yourself.

## What the places mean

| Place | The agent is |
|---|---|
| Pool | free, or waiting for a turn |
| Thinking spot | thinking |
| Library | reading files or the web |
| Workshop | writing files |
| Engine room | running a command |
| Front desk | waiting for your OK |

## What agents can do without asking

- Read and change files inside their own folder: `Documents/Agent Resort/<agent>`
- Search and read the web

Commands, and files anywhere else, always need your OK. A command you allow runs with your own Windows
permissions, so read it first. "Allow all commands for this task" skips that check until the task ends.

## Change or add an agent

Edit `src/main/agents.js`. An entry with `active: true` gets a character, a folder and a task box.

## Work on the code

- `npm install`, then `npm start`
- `npm test` runs all tests. No account is needed.
- To release: raise the version in `package.json`, push to `main`, then on GitHub open Actions > Release > Run workflow.
  GitHub builds the installer and publishes it.
