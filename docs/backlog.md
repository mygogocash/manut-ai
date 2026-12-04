# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 9, ready to build 47, waiting on another item 13, waiting on the owner 35, later 15, parked 4.

## In flight (9)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 186 | `docs/deletion-rules-options` | Deletion: whether a shop mid-deletion still counts in the pilot gate, and whether a deletion run through the session route keeps a pilot deletion record (left by item ... | Opus |
| 234b | `` | The asking rules' remaining holes, second slice (item 234's first slice put the everyday reads on option allow-lists; docs/decisions/234-ask-holes.md): a push read by ... | Opus |
| 235 | `fix/workflow-holes` | Workflows' two safety holes (`docs/code-editor.md:3304-3306`): the workflow allowance kept where only the app writes it (the shell's own file or the keychain), not in ... | Opus |
| 251e | `` | Kit's work on the Code page in the owner's view: item 167g's "What should Kit build?" over the project's lanes as rows of work (the title, the one mark in words, the ... | Sonnet |
| 251g | `` | What the host has said of one request, kept as said (`docs/code-editor.md`, "The owner's view of Kit's work", "The one button"): a read-only read of one request by ... | Sonnet |
| 255 | `` | The editor's tree and saving (`docs/paradev-parity.md:169`, `:174`): a tree of folders with git's added, modified and untracked marks; a file compared with its saved ... | Sonnet |
| 278d | `` | A slow answer keeps the session (`session.ts`, part 13): a request's wait starts again at each frame from the machine, up to 2 minutes in all; 20 seconds with no frame ... | Sonnet |
| 298b | `feat/mcp-servers-b` | Manut AI's own MCP servers, slice b: the list handed to every agent when a chat starts (Claude Code through `--mcp-config`, Codex through `-c`, ACP agents through ... | Opus |
| 299 | `chore/ci-runner` | CI on Blacksmith (the owner, 4 Dec 2026): `ci.yml`'s Linux jobs run on the repository variable `CI_LINUX_RUNNER`, falling back to `ubuntu-latest`; the owner installs ... | Opus |

## Ready to build (47)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 205a | What 205 left in masking (`docs/decisions/205-mask-in-rust.md`): key blocks with `\r\n` line ends, which both the package and the core show unmasked today (with the ... | Opus |
| 213 | Adopt, do not reset: chats (item 207): a page that loads takes up the chats the app's process still runs instead of stopping them (`chat_close_all` in `reset()`). The ... | Opus |
| 215 | approval-core's rules in Rust, with one case file (item 207): a script exports `packages/approval-core`'s contract suite (`test/store-contract.ts`) and model check ... | Opus |
| 224 | A Seatbelt profile around a lane's agent (item 207; a study and a spike behind a switch that stays off): codex-rs's `sandboxing/src/seatbelt.rs` and its `.sbpl` profiles ... | Opus |
| 237 | The design canvas against this list: the lead, or a helper given the canvas, reads each board and adds as rows what it draws that no document promises, with this ... | Opus |
| 237a | The job page's three buttons that answer "not yet" (the canvas's Job.dc.html, "A job, two depths"; `src/pages/JobPage.tsx:24`, `:143-155`, `:218`, `job.notYet`) ... | Opus |
| 237b | The activity log's Download CSV saves the file (the canvas's Activity.dc.html; `src/pages/saveFile.ts:1-12`: `saveCsv` answers `not_yet` because ... | Sonnet |
| 237c | The canvas brought to what the app does on purpose (standing permission 3; the lead, or a helper given the canvas, each board backed up first as row 168 did): Main ... | Sonnet |
| 237d | The rest of row 237: the boards no document quotes, read with the canvas open. Row 237 could not open the canvas (the Artifact tool is refused in a helper's session, and ... | Opus |
| 237e | The AI team's members as templates the owner adds, not made for them (the owner, 4 Dec 2026: "ok for agent just make it as template to let user spawn so not prebuilt for ... | Opus |
| 237f | Night replies (the canvas's Brain.dc.html routine "Every night after 21:00: Answer order-status questions", `docs/handoff.md`, "Night replies"): it reads as Nam replying ... |  |
| 237i | The People board's promises for human helpers the app leaves out (`docs/people.md`; split from 237e, whose 4 Dec answer settled only the AI team). The owner kept them on ... | Opus |
| 237j | Night replies on, end to end (stacks on 237f): the owner's grant and revoke from the owner's session with exact bodies (`POST /v1/routines/allowance`, `/revoke`; a ... | Opus |
| 238b | Removing a routine takes the shared removal approval (2): `POST /v1/routines/removal` with `{ routineId, name }`, `/removal/decision` with `{ approval, seenRevision ... | Opus |
| 238d | Text files in Buddy's chat (3): `POST /v1/chat/messages` takes an optional `file`, exactly `{ name, text }` (20,000 characters, one a message, ten a conversation) ... | Opus |
| 238e | Stop a job, the API (4): `POST /v1/jobs/stop` with exactly `{ taskId }`, an owner session, ending the task's newest live attempt through `cancelAttempt` with the owner ... | Opus |
| 238h | A member's name and face (6): `POST /v1/team/name` (64 characters, one line, masked), `POST /v1/team/face` (PNG, JPEG or WebP by their first bytes, never SVG, 320 KiB) ... | Sonnet |
| 239 | Pause everyone on Connected stops at the next safe point, as the canvas draws it (`docs/runtime-adapter.md:539-543`, `:1316-1317`): today it holds routines only and a ... | Opus |
| 247 | What each runtime reports, drawn where the canvas puts it: the chat header's Answer, Used and Steps tabs and its cost line (row 85f, "Not built"), a lane's trace with ... | Opus |
| 248 | The rest of the chat box (rows 80 and 95): Home's ask box drawn as the chat's box, Buddy's choices kept past a restart, and one prompt history across chats ... | Sonnet |
| 250 | Test results as the canvas draws them (`docs/code-editor.md:25`, `:71`, `:157`, `:1316`, `:1359`, `:3348-3349`): the last run's output kept (masked, bounded) with the ... | Sonnet |
| 251b | A lane in the owner's view, its header and body: `LaneSplit` draws the chat alone, with no pane and no `PaneEdge`; the header keeps the title, Kit's state and the one ... | Sonnet |
| 251f | Asking Kit from Home on Connected (open question 3): Home's Make mode offered on Connected while this Mac has the project and a signed-in agent chosen on Code's first ... | Sonnet |
| 252 | A lane's row as the canvas draws it (`docs/code-editor.md:20`, `:27`, `:134`, `:141`, `:3351`): the dial's level beside the agent; Ask Kit to fix it, with its effort ... | Sonnet |
| 253 | Main moving under a lane, the rest (`docs/code-editor.md:1326`, `:3360-3364`): the note for a lane whose folder has left its branch (a branch argument in Rust); the ... | Sonnet |
| 254 | Review, the rest (`docs/paradev-parity.md:158`, `docs/code-editor.md:1258`): lines selected on a request's own diff sent as a note to a lane, making one when there is ... | Sonnet |
| 256 | Kept lane folders, the rest (`docs/code-editor.md:3339-3345`, `docs/paradev-parity.md:91`): a lane's folder removed from its own row while the session is listed, and ... | Sonnet |
| 258 | Starting and arranging sessions (`docs/code-editor.md:132`; `docs/paradev-parity.md:86-87`, `:127`): a coding chat with no project, in a scratch folder with git; an ... | Sonnet |
| 260 | Sign-in marks, meters and versions for every agent (`docs/code-editor.md:143`, `:680`, `:918`, `:3352`; `docs/paradev-parity.md:135`, `:138`): "Not signed in" on the + ... | Sonnet |
| 262 | Titles and words by a model, the rest of row 96: commit messages, and agents other than Claude Code for titles and pull request words (`src-tauri/src/title_run.rs`). ... | Sonnet |
| 268 | Kept lanes for oh-my-pi, the ACP agents and custom agents (`docs/terminal-daemon.md:810-813`): a replay of how each is made proved first, then each kept in the helper as ... | Opus |
| 269 | The lane preview, the rest (`docs/code-editor.md:3368-3374`): the shell's hook telling the frame from the window, so the window loads only the app's own pages and the ... | Opus |
| 270 | What keeps running, the rest (`docs/code-editor.md:2848`, `:3365-3368`): shown inside an open session; commands an agent runs other than by `sh -c` (OpenCode, the ACP ... | Sonnet |
| 271 | A form to write a workflow (row 77b, "Open"): today a workflow is a JSON file in the folder the page names (`wf.folder.hint`); the form writes that same file and checks ... | Sonnet |
| 272 | A workflow run that survives a restart (row 77b, "Open"): today `src/workflows/history.ts` ends it as `app_closed`; a run resumes at its last finished step, and a step ... | Opus |
| 274 | Webhooks without the relay, and late redelivery (row 109, "Left"): a webhook-only mode, and a delivery more than a day after a pull request opened. Size M | Opus |
| 275 | The outpost's smaller slices (`docs/browser-control.md`, "Next slices" 4): a live row for a step while it runs, then sign-in forms inside frames, typed only on the ... | Opus |
| 276 | Customize › Connections' left pane (`docs/browser-control.md`, "Next slices" 3): the shop's AI models and renaming a sign-in's site now; the shop's channels when LINE ... | Sonnet |
| 277 | Another machine's phone simulators on the desktop client, and a machine's status naming its tools, Xcode and Android (`docs/multi-machine.md:1607` ... | Sonnet |
| 278b | The chat in front, on the machine (part 13): every event only for the chat a channel's newest `open` or `catchup` named, `state` for its other chats, every event still ... | Opus |
| 278c | Switching from kept chats, in the shared client (part 13): up to 8 chats a machine in memory with their cursors, shown at once "As of" a time with their asks waiting for ... | Sonnet |
| 278f | Picking by role, in both clients (part 14): `pickMachine` leaves out a machine kept for other projects or for picking by name and puts first one kept for this project ... | Sonnet |
| 278i | Saving from afar (part 15): `file_save` with Work and Terminal and the session's passkey, whole UTF-8 text up to 256 KiB with the opened hash, through ... | Opus |
| 278k | Open on that machine, in an editor there (part 15): `editor_open` with Work and Terminal and a passkey each time, naming a chat or a listed project and an editor id the ... | Opus |
| 280 | An editor chosen for one project (`docs/backlog-notes.md:23-24`, `docs/t3code-parity.md:125`): Settings › Developer › Editor holds one choice for all projects ... | Sonnet |
| 281 | The look's leftovers (`docs/design-audit.md:15`, `:82`, `:94`, `:146`; `docs/motion.md:75`): the 196 font sizes of 10 to 11.5px in 31 stylesheets, and the eleven under ... | Sonnet |
| 282 | Lane review, Viewed and project-command words in ko, ja and zh (`docs/code-editor.md:1534`; rows 145, 146, 167h): the English copies left in those dictionaries ... | Sonnet |

## Waiting on another item (13)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 214 | Adopt, do not reset: terminals the page started (item 207): `session_close_all` on load gives way to an adoption, with a ring of each terminal's output and its modes ... | 213 | Sonnet |
| 216 | Asks in the core (item 207): each agent ask (`approval.request`, `clarify.request`) is opened as an approval-core record in the core when its adapter emits it, decided ... | 213, 215 | Opus |
| 238c | The Automations page on Connected (2): New draws Customize's routine form (`RoutineFormView`, `routine.create`), `automations.remove` finds the row's routine as ... | 238b | Sonnet |
| 238f | Stop a job, the desktop (4): `jobs.stop` in `MissionOps`, Stop on the job view while it runs at a shop the person owns, `chat.interrupt` on a task's thread the same and ... | 238e | Sonnet |
| 238g | Steer is "Do it again" with a note (5): `POST /v1/jobs/redo` with exactly `{ taskId, note }` runs the job again as a new attempt of its member on the same task, the note ... | 238e | Opus |
| 251c | Kit's note: in the owner's view a lane's finished turn is one line that does not open (no commands, file diffs, thinking or todo list drawn), saying what it did as row ... | 251b | Sonnet |
| 251d | The owner's one button: in the owner's view the top bar's button is `nextStep`'s, pressed through `pressStep` and settled by `answerReviewAsk` as today, in an owner's ... | 251b, 251g | Opus |
| 257 | What comes into a new lane's folder (`docs/code-editor.md:3319-3320`, `:3334`): the developer's uncommitted changes, or an ask first; other agents' project files ... | 233 | Opus |
| 264 | Grok, OpenCode and pi beside the others (rows 101d, 106b): use outside Manut AI read for each (Grok's fields once real files show whether they are per turn or running ... | 184 | Sonnet |
| 273 | Richer workflows (`docs/code-editor.md:3310-3311`): steps that branch, wait or ask the person, and a run on another project's lane settings (a level per workflow, which ... | 271 | Opus |
| 278m | Closing the save's last window (follow-up to 278i's review): `lane_file_write.rs`'s `save` exchanges the draft with the file (`renameatx_np` `RENAME_SWAP` on macOS ... | 278i | Sonnet |
| 279 | Manut AI's MCP server past threads (`docs/paradev-parity.md:200`, row 103): tools for terminals, tasks and hosts, each held to the same asks as the app's own buttons. ... | 285 | Opus |
| 298c | Program servers after a session in the home folder (#321's folder rule, `docs/decisions/2026-12-03-mcp-servers.md`): a chat with no recent folder starts in a scratch ... | 298b | Sonnet |

## Waiting on the owner (35)

| Item | What | Waits for |
| --- | --- | --- |
| 99 | The person's own keys, and settings for one project (`docs/t3code-parity.md`, the owner's list of 26 Nov): a page to set every shortcut, kept on this Mac; more of ... | the owner |
| 111e | Left of the old 111 (the owner, 3 Dec, chose for the phone: a native iPhone app with Tauri 2's iOS target and small Swift parts, a Live Activity on the Dynamic Island ... | the owner |
| 141b | Signing apart from the build (the sixth read's M3, its first fix): the release and the nightly build with `tauri build --no-sign` and no secret, then one job on a fresh ... | the first signed release |
| 153j | Hardening and the owner's check: the code requirement on a peer's audit token on signed builds (`SecCode`), the keychain's access list (no longer a gate: the owner, 30 ... | a signed build |
| 181 | (the protected `release` environment, the owner as its reviewer, and `nightly` were made on 3 Dec at the owner's yes; the owner moves the keys into `release`, then the ... | the owner |
| 183 | Confirm the dev console behind Cloudflare Access: open the console's `/ops` on dev, sign in with the emailed code, paste the operator key; the shop list should load | the owner |
| 184 | The coding agents on the owner's Mac for item 101's checks: Grok signed in with `permission_mode = "ask"` under `[ui]` in `~/.grok/config.toml`, Muse Code's CLI ... | the owner |
| 185 | The Notion Agent Brief: authorize the Notion connector so agents can read and update the brief, and say whether `CLAUDE.md`'s link to it goes into the repository (it ... | the owner |
| 187 | The cloud outpost, once the owner approves its cost (`docs/browser-control.md`) | the owner |
| 191 | Turn on the second window: run `docs/second-window-checks.md` on a Mac (focus, VoiceOver, IME, Reduce Motion, reload, crash, quit, run as a machine, a pane coming back ... | the owner |
| 193 | Phone simulators on a real Mac (item 110's checks, pull request #131): the band lists the devices with no window or prompt; an iPhone simulator starts with Simulator.app ... | the owner |
| 198 | (the protected `release` environment, the owner as its reviewer, and `nightly` were made on 3 Dec at the owner's yes; the owner moves the keys into `release`, then the ... | the owner |
| 199 | A person's review of every change to `.github/` before it reaches `main` (CodeRabbit's last point on #145, 2 Dec): a pull request that edits CI can shape the very check ... | the owner |
| 233 | Project files the other coding agents read, held to asks as Claude Code's are (`docs/code-editor.md:2676-2689`): a project's servers, hooks, rules or allow lists in ... | 184 to try each with a real sign-in |
| 238i | Buddy's model for each shop (7): `GET /v1/chat/model` and `POST /v1/chat/model` with exactly `{ model }`, a model the gateway prices; the chat calls the shop's model ... | the owner's yes to dearer models |
| 238j | Pictures and PDFs to Buddy (3): first a short design of the gateway carrying the provider's image and document blocks and holding their worst cost against the cap before ... | 238d; the owner's yes |
| 243 | Apple accounts and keys for the iPhone app (the owner joined the Apple Developer Program, 3 Dec): the App ID `xyz.manut.ios` with Push Notifications and Associated ... | the owner |
| 263 | The ACP agents, the rest (row 101c, `docs/t3code-parity.md:47`, `docs/code-editor.md:953`): registry entries that need environment variables offered with a card for ... | 293 for the variables |
| 265 | The second window answers everything main's card does (`docs/second-window.md:255-256`, `:352`): an agent's question (today refused with no effect), Allow for the ... | 191 to try it |
| 266 | A TERMINALS terminal shown in the second window (`docs/second-window.md:660-664`, "a later item"): a placeholder in main instead of a terminal whose keys are refused ... | 191 to try it |
| 267 | The terminal daemon reconnecting in the same run (`docs/terminal-daemon.md:831`): after its connection to the helper dies, the app reconnects and replays instead of ... | 153j to turn it on |
| 278g | Changing a role from afar (part 14, question 10): `set_role` with Work and Manage and a passkey each time naming the new role, added to `REQUEST_TABLE` with its ... | and the owner's yes to question 10 |
| 278j | The browser page's editor (part 15, question 11): CodeMirror 6 in `apps/web`, pinned as 165's is, for 278i's saves, with the same banner and words | and the owner's yes to question 11, 278i |
| 283 | The real checks of Manut AI on more than one machine (items 108a to 108n, all switched off): an hour of the app hidden with the relay steady ... | the owner |
| 284 | Computer use on a real Mac: the owner's hands-on steps 1 to 18 (`docs/computer-use.md:355-408`), the suggested keys, and which agents get it beyond Claude Code chats ... | the owner |
| 285 | Manut AI's threads MCP server with a real MCP program (items 103a to 103d, off): the switch on, one program listed, a read and a message card answered. | the owner |
| 286 | One small round of two helpers on this Mac (`docs/several-agents.md`, 102h and 102j), and the owner's yes or no to the lead's provisional answers (row 102). | the owner |
| 287 | The asking questions the security reviews left for the owner: at "edits alone" an agent may edit a test and run it alone (88); running the scripts in an agent's drawing ... | the owner |
| 288 | Three first runs only a person can make: a workflow with a real agent (77b), Open in an editor on a real Mac (107), and Design pressed in a real lane's preview (156). | the owner |
| 289 | The outpost's supervised trial on a real site (`officeExternalWrites`; `docs/browser-control.md`, "Next slices" 1). | the owner |
| 290 | iPhone simulator taps and keys: the computer-use permission, or Apple's private frameworks (`docs/phone-simulators.md:218-235`; row 110's "Left"). | the owner |
| 291 | The phone link's words and cost: the consent sheet's marked sentence on who runs the relay (78b), the relay's Workers Paid cost, and the Tailscale road's words (78f-2). | the owner |
| 292 | The coding agents' open questions, answered with real sign-ins on the owner's Mac (`docs/code-editor.md:1258`, `:1278`, `:2435`, `:2629`, `:2668-2678`, `:2749`, `:2771` ... | the owner |
| 293 | Product calls the documents leave to the owner with no row (`docs/code-editor.md:72`, `:124`, `:142`, `:166`, `:510`, `:3325`, `:3385`): where a developer's secrets live ... | the owner |
| 294 | A Windows machine, or a Windows runner in CI, for the Windows work waiting on one (row 190's reason; the builds of 111b and 111c never run in a release nor tried): added ... | the owner |

## Later (15)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |
| 206 | The phone session host in the desktop's Rust core (the owner, 2 Dec): `remote/serve.ts` and `remote/host.ts` (about 1,900 lines in the page) beside `remote_door.rs`, so ... |
| 210 | Containers and Linux on the Mac with Colima (the owner, 2 Dec, on OrbStack, which needs a paid licence for a business: "skip it maybe if u need to use docker let's use ... |
| 217 | The journal (item 207): every event of a session kept by the core with its sequence and a cursor across sessions, bounded in memory and written to a file of its own per ... |
| 218 | The session list in the core (item 207): the records `sessions.ts` keeps (agent, folder, account, mode, model, conversation id, lane, status, the kept flag) held and ... |
| 219 | A turn's end in the core (item 207): the steer queue (held messages sent one per turn), the trigger of a turn's Rewind point (`turn_files.rs` is Rust already) and the ... |
| 221 | The second window reads the core (item 207): a window subscribes to the core for the sessions it shows and sends their commands to it; main's drain and publish stay for ... |
| 222 | The phone's host reads the core (items 206 and 207): list, open and catch-up from the core's summaries and journal (the cursor is the journal's), Allow and answers ... |
| 223 | Kit's dial, its cases shared (item 207): the dial's decisions from `code/kitAsks.ts` and the command reader's tests (`code/command/`) exported as one case file, so a ... |
| 237g | Customize's third tab, Budget and plan (the canvas's Brain.dc.html and Connections.dc.html top bar; `src/pages/CustomizePage.tsx:530-531`): the shop's plan and its AI ... |
| 237h | The People board's LINE and sending pieces (`docs/people.md:283-289`): an invite sent for the owner by LINE or email (today the owner sends the link), an invite made for ... |
| 244 | Android from the same Tauri code (the owner, 3 Dec: iPhone first): Tauri 2's Android target with the same pages and channel, and an ongoing notification in place of the ... |

## Parked by the owner (4)

| Item | What |
| --- | --- |
| 64 | Sign in with Apple's precondition (`docs/turning-on.md`): Apple sessions (`apple:`) refused on the lifted routes a person outside any shop does not need, as email ... |
| 65 | A Thai dictionary for the desktop (`th`), wired in as the fifth language with English for every word not yet written, checked by the dictionaries' own tests, so the ... |
| 188 | LINE: the owner cards and the morning brief on `feat/owner-line-cards` (not reviewed or merged), and the dry run on dev with a test LINE Official Account ... |
| 189 | Payments: the owner's billing page and anything new about payments, slips or refunds. Parked by the owner, 23 Nov |

## Checks left on merged items (13)

What a merged row says was not verified or is left, usually a real device, account or signed build.

| Item | Left |
| --- | --- |
| 78d | the owner's try on an iPhone (`docs/remote-access.md`, step 10) |
| 99c | 99d |
| 108e | a real pairing, relay and sheet; a Secure Enclave key once builds are signed |
| 108f | the browser's terminal (the owner's yes to `@xterm/xterm` in apps/web), a real shell from afar |
| 108h | a real update and a real pairing from afar |
| 108i | a real second Mac, the relay at 256 MiB, the browser page's screen |
| 109 | a webhook-only mode, and a redelivery more than a day after a pull request opened |
| 109a | 109b |
| 110 | another machine's simulators on the desktop, and iPhone taps |
| 110a | 110b |
| 163e | a question's answer from a window, Look first focusing it |
| 203 | a comment in `secrets.test.ts` and two sentences of its decisions file lost their escape text |
| 211 | `no-unnecessary-type-assertion` (968 casts) |
