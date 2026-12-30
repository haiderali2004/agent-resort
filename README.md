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

Leo works on a free model instead of your Claude account.

1. Make a key at https://z.ai/manage-apikey/apikey-list (or https://openrouter.ai/settings/keys)
2. In the app: Settings > Keys for free models > Save key
3. Switch to Live and give Leo a task

- "Brain", under an agent's name, picks its model. Nova is Claude only because she needs web search.
- Only zero-price models are accepted, so this cannot spend money: GLM-4.7-Flash and GLM-4.5-Flash from Z.ai, and free models from OpenRouter.
- On a free model an agent can write files but cannot run commands or search the web.
- Free models may keep what you send. Leave out client and private data.

**Copy and open Arena** copies your text and opens arena.ai. You paste and send it there yourself.

## What the places mean

| Place | The agent is |
|---|---|
| Pool | free, or waiting for a turn |
| Thinking spot | thinking |
| Library | reading files or the web |
| File bins | looking for a file to use in a website |
| Workshop | writing files |
| Engine room | running a command |
| Front desk | waiting for your OK |

## What agents can do without asking

- Read and change files inside their own folder: `Documents/Agent Resort/<agent>`
- Search and read the web
- The website agent: see the names of files in the bins (not what is in them)

Commands, and files anywhere else, always need your OK. A command you allow runs with your own Windows
permissions, so read it first. "Allow all commands for this task" skips that check until the task ends.

## Add, edit or remove an agent

Press **Add agent**. Pick a ready-made one, or make your own: name, job, colour, instructions, model and what it may do.
You can add 20, and up to 4 work at the same time. **Edit** under an agent's name changes or removes it; its files stay in its folder.

- Running commands always asks you first. Web search and commands need Claude.
- The Reporter may read, but not change, the other agents' folders. The app also gives it a list of finished tasks.

## The Instructor

Add him from **Add agent**. Tell him what you want and, if you like, who should do it:
"Ask the Prompt engineer for a landing page prompt, give it to the Website maker, then have the Bug hunter check the page."

- He passes text and files from one agent to the next and reports back at the end.
- One instruction can give out 12 jobs at most. Every job uses that agent's own model and limits.
- Helpers still ask you before running a command. Stopping him stops the work he gave out.

## The Image maker

1. At dash.cloudflare.com open Workers AI > Use REST API, make a token, and copy the Account ID
2. In the app: Settings > Cloudflare, for pictures and captions
3. Add the Image maker from **Add agent** and describe a picture

- Shapes: square, portrait (4:5), pin (2:3), story (9:16) and wide (16:9)
- Stay on Cloudflare's free plan: past the daily allowance it gives an error, not a bill. On their paid plan, extra pictures cost money.
- 8 pictures per task at most. The model is FLUX.2 klein 4B, which writes text badly, so add words afterwards.
- On a free brain she cannot see her own pictures. Switch her to Claude if you want them checked.

## The Log keeper

Once he is on the island, the app saves every agent's log to his folder: one file per task and an `index.md`.
Saving uses no AI. Each drone flight is a log that was really saved. Ask him questions about what happened; that does use his model.
The logs stay on this computer and are never deleted by the app, so clear old ones from his folder if it grows large.

## Work on the code

- `npm install`, then `npm start`
- `npm test` runs all tests. No account is needed.
- To release: raise the version in `package.json`, push to `main`, then on GitHub open Actions > Release > Run workflow.
  GitHub builds the installer and publishes it.

## The Video editor

1. Install FFmpeg: open Command Prompt as administrator and run `choco install ffmpeg -y`
2. Add the Video editor from **Add agent**, press **Attach**, pick a video and say which clips you want

- It cuts clips, makes them vertical or square, adds captions and a short title, and evens out the sound. It never changes the original.
- Captions and transcripts send the sound of that part to Cloudflare, using the same free daily allowance as pictures. Cutting without captions stays on your PC.
- It cannot download from links, join clips or add music yet.

## Word and PDF files

Every agent can save Word and PDF files. Attached files can be read without a question; any other file outside the agent's folder still needs your OK.

## File bins and pigeons

Every file your agents make also shows in one of six bins beside the library: Pictures, Videos, Audio, Websites, Documents and Other. Click a bin, or its name, to search, filter by agent, preview and open files.

- The bins only point at the files in each agent's folder. Nothing is moved, copied or deleted.
- A file is on record as soon as its task ends. The pigeon only shows it arriving.
- If your computer is set to show fewer animations, the pigeons sit on the library roof and files go straight in.

### Files from the bins in your websites

The website agent (Zara, whatever you rename her to) can use files your agents made earlier. Mention one, such as "use the coffee shop picture", or ask for a site that needs pictures, video or documents.

- Before anything is copied you get one list with previews, names, sizes and why each file is wanted. Untick what you do not want, then press **Use these** or **Use none**. "Allow all" never skips this.
- Files you refuse are not asked for again in that task.
- Your files are copied into the `assets` folder of the website. The originals stay as they are, a different file is never replaced, and the copies are not listed in the bins again.
- Documents carry a note that they may hold private information. On a free model, the service may keep any document text the agent reads.
- You are warned about pictures over 2 MB and videos over 25 MB.
- In the preview, a link to a file shows an **Open file** button, because a previewed page may not open anything by itself.

## Usage

**Settings > Usage** shows the tokens and time of your real tasks, today and in the last 7 days, per agent and per task. Claude and the free models are apart.

- The numbers are the ones Claude Code reports when a task ends. "Not known" means it reported none, for example because the task was stopped.
- **New input** was sent for the first time. **Cached input** is earlier text that was read again; it is listed, but not in the bars.
- A job from the Instructor counts once, under the agent that did it. The Instructor's time includes waiting for the others.
- Not counted: Practice tasks, small helper requests Claude Code makes beside the conversation, and pictures and captions made by Cloudflare.
- It shows no prices and cannot tell how much of your limit is left. The record stays on this computer and goes back a month.

## Improving the app from inside

**Island planner** looks at a fresh picture of your island and at how you use it, then suggests improvements. Each idea ends with a message you can paste to the App builder.

**App builder** changes the app itself.

1. Install Git once: open Command Prompt as administrator and run `choco install git -y`, then restart the app. Node.js is needed too.
2. Add the App builder from **Add agent** and tell it what to change.
3. It asks before it tests the changed app, and again before it publishes. The first time, Git opens a window where you sign in to GitHub.
4. GitHub builds the new version in about 5 to 10 minutes. The app then shows **Update available**.

- It works on a separate copy of the code, so the app you are using cannot break while it works.
- Only code that builds, passes its tests and really starts can be published.
- To undo an update, ask it to bring back an earlier version. If the app ever does not open, install an older one from the Releases page on GitHub.
- The code is public, so keep names, keys and client details out of your requests.

## Departments

Agents work in departments, such as Creative studio or Sales. Each department sits together on its own coloured area, and new agents join the one that fits their job.

- The tabs above the agent cards show one department at a time and move the camera there.
- Click a department's name on the island, or **Open department**, to see who is working, rename it, move agents, or make a new one.
- **Give this department a task** sends it to the Instructor, who shares it out using only that department.
- When the whole island is in view, only the names of busy agents show. Point at someone to see their name.
