# Agent Resort - progress

Last updated: 2027-01-02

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
- v0.4: add, edit and remove agents in the app (`src/main/custom.js`), six ready-made ones, room for 12
- v0.4.1: five more ready-made agents: client finder, listing writer, clip planner, PC deal checker, exam maker
- Right-click menu: cut, copy, paste, spelling, copy a picture or a whole answer (`right-click.js`)
- OpenRouter errors say whether the model is busy or the user's own free limit is used up (`providers.js`)
- Departments (`departments.js` for who belongs where and the seat plan, `renderer/departments.js` for tabs and page, `seat`, `visit` and the mats in `renderer/world.js`). Kept in `resort.json` as `departments` and `inDept`; `inDept` holds only what the user chose
- Usage page (`usage.js` for the rules, `renderer/usage.js` for the page, opened from Settings): the runner passes the SDK's final message on through `on.usage`, and the engine keeps `usage` and `duration_ms` per real task in `resort.json`
- Bin files in websites (`site-files.js` for search, the request and the copying; `renderer/use-files.js` for the question): only agents with `sites` in `agents.js` get `find_files` and `use_files`. `files.json` also keeps the copies, so they are never listed, and a short task title for new files
- App changes (`app-changes.js` for the rules, `renderer/changes.js` for the panel): what became of each App builder task. `check_app` and `publish_app` in `agent-tools.js` report each step through `on.step`, and the engine keeps it in `resort.json`
- Queue keeper: the user's side of the one queue in `engine.js` (order, hold, pause, restart, removed agent; shared rules in `queue.js`). Panel and questions in `renderer/queue.js`, the character, table, sign and slips in `renderer/queue-keeper.js`. He is not an agent: no model, no place in the queue, not on the roster
- Work places light up while an agent stands there (`renderer/place-effects.js`; the timing and who counts as there are in `presence.js`). With fewer animations set they only have a steady light. The lights are glowing shapes, not real 3D lights, to stay cheap to draw
- Saved routines (`routines.js` for blanks and checks, `renderer/routines.js` for the window): kept in `resort.json`, filled in, previewed, and sent only by the Send button. One starter, shown while the Instructor is on the island
- "Better agent" hint under the task box (`better-agent.js`): word rules on this PC, no AI. Goes by job type (`preset` or built-in id), says nothing when unsure, and never holds up sending
- v0.9: Island planner (`island-facts.js`, gets facts and a photo of the island) and App builder (`app-builder.js`: own copy of the source, fixed check and publish steps)
- v0.8: file bins (`file-bins.js`, `file-kinds.js`, record in `files.json`), previews over `resort-file://` (`file-scheme.js`), panel (`renderer/files.js`), bins and pigeons (`renderer/delivery.js`)
- v0.7: Video editor (`video.js` runs FFmpeg, `speech.js` gets words from Cloudflare Whisper), captions that follow the voice
- v0.7: Word and PDF files for every agent (`documents.js`, `pdf.js`), Attach button. The app's own agent tools live in `agent-tools.js`
- v0.6.1: fixed: a continued conversation kept its first instructions, so the Instructor missed agents added later and edited notes were ignored (`briefMark`)
- v0.6.1: new agents are named after their job; names up to 30 letters
- v0.6: Image maker on Cloudflare Workers AI (`images.js`), picture previews in the task list
- v0.5: Instructor (`_handOut` in `engine.js`, `ask_agents` tool in `claude-runner.js`), rides the duck in the pool
- v0.5: Log keeper (`log-keeper.js`) with drones; every flight matches a log that was saved
- v0.4.2: room for 24 agents (second row of chairs on the lawn), smaller cards and a search box

## Tested
- v0.3 packaged app on Linux: a full task through the real Claude Code program, update check, damaged and good downloads
- `npm test`: 75 tests, of which the App builder's check runs the 63 in `engine.test.js`. Nine others of them drive the real Claude Code program against a fake local API
- The full app in Practice mode on Linux, checked with screenshots
- The owner started v0.1 on Windows 10 with Node 26, and confirmed v0.3.2 works

## Not tested
- App builder on Windows, with a real GitHub sign-in and a real model
- A real OpenRouter key (tested against a fake server only)
- Real speech through Cloudflare Whisper (the words were made up in tests)
- FFmpeg 9.1 on Windows (tested with 6.1 on Linux), video previews and Urdu captions on Windows
- (Works on the owner's PC: Cloudflare pictures, and Instructor to Prompt engineer to Image maker)
- The ready-made agents on real tasks, including how well the Instructor plans with a real model
- Live mode with a real signed-in Claude account
- On Windows: key encryption, notifications, opening files
- Speed on a real graphics card or a weak PC

## Left to do
1. Run Live on the owner's PC and fix what shows up
2. Try the ready-made agents on real work and tune their instructions
6. Next, in this order: 3D modeller (coded shapes), auto-poster (platform approvals), video maker (paid)

## Decisions
- Departments: a task for a department goes to the Instructor with the names in the text, so there is still one queue and one way to share work. That limit is an instruction, not a lock. Only an empty department can be removed
- Seat plan: a department stays on the side it was on (pool or lawn) when it fits, so one move does not reshuffle the island
- The App builder has no command tool. Its git history sits outside its folder, only checked contents can be published, and every publish needs its own OK. It pushes main and the version tag together, and the tag starts the release
- The file record is the truth and pigeons are only animation: bin numbers wait for the bird, the panel does not
- Previewed web pages run boxed in: their scripts cannot reach the app or read files
- Copies handed between agents (`from-...` folders) stay out of the bins, so a file shows once
- Updates use electron-updater with public GitHub Releases. A private repo would need a secret inside the app
- Claude Code is not inside the installer: its license does not allow handing it out. The app finds the installed copy
- Brand details live in standing notes on the PC, never in this repo
- The installer is not code-signed (certificates cost money), so Windows shows a warning
- Claude Code is the engine: it already edits files, runs commands and reads the web
- Rio only drafts. Posting needs approved access from each platform
- Arena's free site is not automated: its terms ban programmatic use. Its paid API could be added later
- Z.ai was added because OpenRouter's sign-up check blocked the owner. Local models are out: they need far more graphics memory than this PC has
- Free services accept only zero-price models, get no commands, and use a separate Claude Code folder so the Claude sign-in is never involved
- The Instructor waits inside one tool call and gives up his queue place meanwhile, so "1 at a time" cannot lock up. Tested with a 5 minute wait
- Only one Instructor, and he cannot give work to himself: no loops
- Pictures use one fixed model with an Apache 2.0 licence, always under 1 megapixel (the cheapest step)
- Trading stays demo only, and fixed tested code places orders, not a chat agent
- File organiser must move, never delete, and keep an undo list
- The user's own Claude Code settings are not loaded, so old "always allow" rules cannot skip approvals
- Work cut off by closing the app is never restarted by itself, because that would spend usage silently. The user's waiting tasks are kept, but paused until Resume
- After a failed or stopped task the agent's waiting tasks pause until the user says Continue. The App builder pauses after every task that has another behind it
- Jobs from the Instructor pass by hold and pause, because he is waiting for their answers. A restart cuts them off, as before
- Waiting tasks are saved, so they do not hold up an app update. Running ones still do
- The chair (`CHAIR` in `renderer/world.js`) and the resting pose (`REST`) come from the same numbers, so a changed chair changes the pose with it. Sitting down follows the last step beside the chair (`lie`, 0 to 1). A test measures the gaps on all 24 chairs with the real shapes
- Usage takes the SDK's `usage`, never `modelUsage`: in a continued conversation `modelUsage` holds the earlier tasks again (seen in a test with the real program). Cost is never kept, and nothing is guessed: no numbers means "not known"
- Bin files: the agent sees codes, not paths. The list of ticks goes through the normal approvals with `once`, so no other OK covers it, and only files on the list can be answered. A file that changed after the user looked at it is not copied
- A previewed page only reports which file a link points at (`LINKS` in `file-scheme.js`). The window shows a button and the user opens it, so the box around the page stays as it was
- App changes never reads the agent's own words. "Installed" means the running version is the published one or newer. When the app closes while a version is being sent, the result is "Unknown"

## Known gaps
- Walking away from a chair, a swinging foot can brush the edge of the seat for a moment, because the path runs close beside it
- Usage: a stopped task often has no numbers, and small helper requests beside the conversation are not in `usage`. Keeps a month, at most 1000 tasks. Not yet seen with a real account or a real free service
- After Stop, Claude Code may go on for a few seconds before it closes, with every approval refused
- Bin files: not tried with a real model. Files on record from before have a task title only while their task is in the history. Agents the user made for websites do not get the two tools, only the built-in website type. The website agent can still ask to read a file elsewhere in the normal way
- App changes: keeps the last 200 tasks. Tasks that have not started are only with the Queue keeper. Work left over from one task can go out with a later one; the panel then says that version "may include" it, because the record cannot prove it
- The test copy's picture sometimes hangs until its two minutes are up, and the same clicks then work on a retry. The cause is not found
- Queue keeper: at most 10 slips on the table (the sign has the full number). Slips, sign and "number 2" leave out Instructor jobs. Files can not be changed on a waiting task, only its text. Waiting tasks keep the brain and the Practice or Live mode they were sent with
- The Instructor and the Log keeper never leave their seats, so they do not light up a work place, not even the front desk
- Routines: up to 50, never on a schedule, and attached files are not saved with them
- Better agent hint: English only, reads the first 600 letters, and stays quiet for the Instructor, Log keeper, Island planner, App builder, Reporter and Prompt engineer
- Bins: Word, Excel and PowerPoint files open in their own program, with no preview. A deleted file stays listed as "File not found"
- Video editor: no links, joining, music or face tracking; clips up to 1 hour
- PDF and Word files hold no pictures
- Room for 24 agents, and 4 at one place
- Closing the app stops running agents
- Web pages are read without asking; treat what agents bring back as unchecked
