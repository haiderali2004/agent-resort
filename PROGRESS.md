# Agent Resort - progress

Last updated: 2026-12-27

## Built
- Electron desktop app with a 3D island (Three.js), four characters, five work places and a pool
- Agents: Zara (websites), Rio (social posts, drafts only), Nova (research)
- Movement comes from real events: every tool the agent uses maps to a place on the island
- Queue (2 at once by default, 1-4 in Settings), one task per agent at a time
- Approvals (allow once, no, allow for this task), stop, try again
- History, names and settings saved; files made by each task listed and openable
- Conversation memory per agent, with "Fresh start" to clear it
- Practice mode (scripted, free) and Live mode (Claude Code through the Claude Agent SDK)
- Waiting list screen: the 28 ideas merged into 19 agents (3 active, 16 waiting). Leo is extra
- v0.2: Leo (free helper on OpenRouter), a "Brain" choice per agent, encrypted OpenRouter key, up to 4 at once
- v0.2: "Copy and open Arena" button (copies the text and opens the site, nothing automated)
- v0.3: installed Windows app with icon and shortcuts, Check for updates, standing notes per agent
- v0.3.2: rename agents in Settings; two agents cannot share a name
- v0.3.2: Z.ai as a second free service, now Leo's default. Services live in `src/main/providers.js`

## Tested
- v0.3 packaged app on Linux: a full task through the real Claude Code program, update check, damaged and good downloads
- `npm test`: 16 tests. Three of them drive the real Claude Code program against a fake local API
- The full app in Practice mode on Linux, checked with screenshots
- The owner started v0.1 on Windows 10 with Node 26

## Not tested
- The Windows installer on a real PC, and a real update from GitHub to a newer version
- Real Z.ai and OpenRouter keys and models (tested against a fake server only)
- Live mode with a real signed-in Claude account
- On Windows: key encryption, notifications, opening files
- Speed on a real graphics card or a weak PC

## Left to do
0. Confirm an in-app update on the owner's PC (v0.3.1 is published, v0.3.2 is next). The v0.3.0 release has no update file: its upload failed halfway
1. Run Live on the owner's PC and fix what shows up
2. Next agents: Bug hunter, Scout, Reporter (Claude Code alone is enough)
3. Boss agent that splits a goal between the others
4. Agents passing work to each other
5. Character creator in the app (today: edit `src/main/agents.js`)
6. Outside services: images, video, 3D models, posting

## Decisions
- Updates use electron-updater with public GitHub Releases. A private repo would need a secret inside the app
- Claude Code is not inside the installer: its license does not allow handing it out. The app finds the installed copy
- Brand details live in standing notes on the PC, never in this repo
- The installer is not code-signed (certificates cost money), so Windows shows a warning
- Claude Code is the engine: it already edits files, runs commands and reads the web
- Rio only drafts. Posting needs approved access from each platform
- Arena's free site is not automated: its terms ban programmatic use. Its paid API could be added later
- Z.ai was added because OpenRouter's sign-up check blocked the owner. Local models are out: they need far more graphics memory than this PC has
- Free services accept only zero-price models, get no commands, and use a separate Claude Code folder so the Claude sign-in is never involved
- Trading stays demo only, and fixed tested code places orders, not a chat agent
- File organiser must move, never delete, and keep an undo list
- The user's own Claude Code settings are not loaded, so old "always allow" rules cannot skip approvals
- Work cut off by closing the app is never restarted by itself, because that would spend usage silently

## Known gaps
- Each place has room for 4 characters and the pool for 6
- Closing the app stops running agents
- Web pages are read without asking; treat what agents bring back as unchecked
