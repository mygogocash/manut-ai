# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 23, ready to build 40, waiting on another item 23, waiting on the owner 34, later 18, parked 4.

## In flight (23)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 111f | `` | An opt-in Alpha channel (the owner, 4 Dec 2026: "offer users to use alpha version as well ... as opt-in"): Settings > General > Updates offers Stable and "Alpha (early ... | Opus |
| 234b | `` | The asking rules' remaining holes, second slice (item 234's first slice put the everyday reads on option allow-lists; docs/decisions/234-ask-holes.md): a push read by ... | Opus |
| 235 | `fix/workflow-holes` | Workflows' two safety holes (`docs/code-editor.md:3304-3306`): the workflow allowance kept where only the app writes it (the shell's own file or the keychain), not in ... | Opus |
| 258 | `feat/start-sessions` | Starting and arranging sessions (`docs/code-editor.md:132`; `docs/paradev-parity.md:86-87`, `:127`): a coding chat with no project, in a scratch folder with git; an ... | Sonnet |
| 260b | `feat/agent-signin-rest` | Sign-in marks, meters and versions for every agent, slice 2 (row 260, #362's "Left"): one-press sign-in for Claude Code and Codex when a session needs one (a Rust ... | Opus |
| 298b | `feat/mcp-servers-b` | Manut AI's own MCP servers, slice b: the list handed to every agent when a chat starts (Claude Code through `--mcp-config`, Codex through `-c`, ACP agents through ... | Opus |
| 299b | `chore/ci-spend` | CI that spends minutes only on what merges (the lead's CI review, 4 Dec: 61% of a morning's 6,341 job-minutes went to helpers' push runs later cancelled, 14% to alpha ... | Opus |
| 299c | `chore/queue-lookahead` | The merge queue runs ahead (CI on Depot since #491, about 7 minutes a run and already paid for, while the queue took one entry at a time: about 45 entries at 20 to 30 ... | Opus |
| 303 | `feat/text-size-all` | Text size for the whole app, and chat text that meets contrast (the lead's UX cross-check, 4 Dec 2026): Settings > Look > Text size moves every font size from 9px to ... | Sonnet |
| 304 | `feat/buddy-built-in-ai` | Buddy answers out of the box (the owner, 4 Dec: "Both", a hosted free allowance first and "use your own key" in Settings, the coding agents a third choice for ... | Opus |
| 305 | `feat/self-serve-signup` | Sign up on your own (the UX cross-check, 4 Dec: no self-serve path to real use; the owner chose "Email sign-in, workspace made"): a release or nightly build carries its ... | Opus |
| 307 | `feat/pages-polish` | The pages and Settings tidied (the lead's visual UI review of 4 Dec 2026, Practice, light and dark, 1280 and 900 wide): Artifacts' empty page with its one action and a ... | Sonnet |
| 335a | `feat/mobile-tokens` | Plan sync, shared mobile design tokens, motion and hover hygiene (mobile redesign Phase 0, Gate G1 approved 5 Dec 2026 in ... | Opus |
| 335b | `feat/mobile-ui` | Extract `@manut/mobile-ui` and the `MobileHost` adapter (mobile redesign Phase 0, Gate G3): create `packages/mobile-ui` with zero `apps/*` imports and no `fonts.css` ... | Opus |
| 335d | `feat/shell-css` | Evolve `frameCss.test.ts` into `shellCss.test.ts` (mobile redesign Phase 0): enforce zero hex literals, allowed tokens only, zero custom `@keyframes`, motionless ... | Sonnet |
| 336 | `feat/mobile-shell` | Floating liquid-glass chrome, 3-tab bottom bar and dual-host mount (mobile redesign Phase 1, Gates G2 and G3): floating top buttons, strict 3-tab bar (`Home`, `Manut` ... | Opus |
| 337 | `feat/mobile-home` | Mobile Screen 1: Home (mobile redesign Phase 1): time-of-day greeting, stationary non-dismissible `Needs you` Card #1 when approvals wait, stacked swipeable proactive ... | Sonnet |
| 338 | `feat/mobile-chat` | Mobile Screen 2: persistent `Manut` companion thread and task chats (mobile redesign Phase 1, Gate G7): floating `@manut/faces` `MANUT_LOOK` rounded-square avatar and ... | Opus |
| 339 | `feat/mobile-more` | Mobile Screens 3 and 4: `More` 2-column bento hub and slide-over `Drawer` (mobile redesign Phase 1): 2-column rounded bento grid (3 to 4 columns on tablet) with synced ... | Sonnet |
| 342 | `feat/companion-thread` | Lift `answerOnly.ts`, companion rollover and unified timeline (mobile redesign Phase 2, Gate G4): replace watch-and-answer cap with grant-aware composer in ... | Opus |
| 346 | `feat/mobile-voice` | Mobile voice dictation, Voice Mode and Call UI (mobile redesign Phase 3, Gate G6, `docs/voice.md`): Swift `manut-voice` (`SFSpeechRecognizer` and `AVSpeechSynthesizer` ... | Opus |
| 347 | `feat/haptics-scanner` | Native iOS haptics and camera QR scanner (mobile redesign Phase 3): Swift `manut-haptics` (`UIImpactFeedbackGenerator`, respecting `prefers-reduced-motion`, zero haptics ... | Sonnet |
| 348 | `feat/search-api` | Full-text global search API (mobile redesign Phase 3): `POST /v1/search` and `POST /v1/web/search` (the words in a body, never a URL; rate-limited, tenant and role ... | Opus |

## Ready to build (40)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 205a | What 205 left in masking (`docs/decisions/205-mask-in-rust.md`): key blocks with `\r\n` line ends, which both the package and the core show unmasked today (with the ... | Opus |
| 206 | The phone session host in the desktop's Rust core (the owner, 2 Dec): `remote/serve.ts` and `remote/host.ts` (about 1,900 lines in the page) beside `remote_door.rs`, so ... | Opus |
| 214 | Adopt, do not reset: terminals the page started (item 207): `session_close_all` on load gives way to an adoption, with a ring of each terminal's output and its modes ... | Sonnet |
| 237b | The activity log's Download CSV saves the file (the canvas's Activity.dc.html; `src/pages/saveFile.ts:1-12`: `saveCsv` answers `not_yet` because ... | Sonnet |
| 237c | The canvas brought to what the app does on purpose (standing permission 3; the lead, or a helper given the canvas, each board backed up first as row 168 did): Main ... | Sonnet |
| 237d | The rest of row 237: the boards no document quotes, read with the canvas open. Row 237 could not open the canvas (the Artifact tool is refused in a helper's session, and ... | Opus |
| 237e | The AI team's members as templates the owner adds, not made for them (the owner, 4 Dec 2026: "ok for agent just make it as template to let user spawn so not prebuilt for ... | Opus |
| 237f | Night replies (the canvas's Brain.dc.html routine "Every night after 21:00: Answer order-status questions", `docs/handoff.md`, "Night replies"): it reads as Nam replying ... |  |
| 238b | Removing a routine takes the shared removal approval (2): `POST /v1/routines/removal` with `{ routineId, name }`, `/removal/decision` with `{ approval, seenRevision ... | Opus |
| 238d | Text files in Buddy's chat (3): `POST /v1/chat/messages` takes an optional `file`, exactly `{ name, text }` (20,000 characters, one a message, ten a conversation) ... | Opus |
| 238e | Stop a job, the API (4): `POST /v1/jobs/stop` with exactly `{ taskId }`, an owner session, ending the task's newest live attempt through `cancelAttempt` with the owner ... | Opus |
| 238h | A member's name and face (6): `POST /v1/team/name` (64 characters, one line, masked), `POST /v1/team/face` (PNG, JPEG or WebP by their first bytes, never SVG, 320 KiB) ... | Sonnet |
| 239 | Pause everyone on Connected stops at the next safe point, as the canvas draws it (`docs/runtime-adapter.md:539-543`, `:1316-1317`): today it holds routines only and a ... | Opus |
| 247 | What each runtime reports, drawn where the canvas puts it: the chat header's Answer, Used and Steps tabs and its cost line (row 85f, "Not built"), a lane's trace with ... | Opus |
| 248 | The rest of the chat box (rows 80 and 95): Home's ask box drawn as the chat's box, Buddy's choices kept past a restart, and one prompt history across chats ... | Sonnet |
| 251c | Kit's note: in the owner's view a lane's finished turn is one line that does not open (no commands, file diffs, thinking or todo list drawn), saying what it did as row ... | Sonnet |
| 251d | The owner's one button: in the owner's view the top bar's button is `nextStep`'s, pressed through `pressStep` and settled by `answerReviewAsk` as today, in an owner's ... | Opus |
| 251f | Asking Kit from Home on Connected (open question 3): Home's Make mode offered on Connected while this Mac has the project and a signed-in agent chosen on Code's first ... | Sonnet |
| 253 | Main moving under a lane, the rest (`docs/code-editor.md:1326`, `:3360-3364`): the note for a lane whose folder has left its branch (a branch argument in Rust); the ... | Sonnet |
| 254 | Review, the rest (`docs/paradev-parity.md:158`, `docs/code-editor.md:1258`): lines selected on a request's own diff sent as a note to a lane, making one when there is ... | Sonnet |
| 256 | Kept lane folders, the rest (`docs/code-editor.md:3339-3345`, `docs/paradev-parity.md:91`): a lane's folder removed from its own row while the session is listed, and ... | Sonnet |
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
| 278k | Open on that machine, in an editor there (part 15): `editor_open` with Work and Terminal and a passkey each time, naming a chat or a listed project and an editor id the ... | Opus |
| 280 | An editor chosen for one project (`docs/backlog-notes.md:23-24`, `docs/t3code-parity.md:125`): Settings › Developer › Editor holds one choice for all projects ... | Sonnet |
| 281 | The look's leftovers (`docs/design-audit.md:15`, `:82`, `:94`, `:146`; `docs/motion.md:75`): the 196 font sizes of 10 to 11.5px in 31 stylesheets, and the eleven under ... | Sonnet |
| 281b | The rest of 281 (stacks on 281, branch `feat/look-switch`): one 28px segmented switch (`ui/Modes.tsx`) for the model picker, Automations and Settings in place of their ... | Sonnet |
| 282 | Lane review, Viewed and project-command words in ko, ja and zh (`docs/code-editor.md:1534`; rows 145, 146, 167h): the English copies left in those dictionaries ... | Sonnet |
| 324 | The chat column and the full box (the chat-first redesign the owner approved on 4 Dec 2026, "ok good let's continue implement"; spec `docs/design/redesign/README.md` ... | Opus |
| 326 | Settings as one window (the chat-first redesign the owner approved on 4 Dec 2026, "ok good let's continue implement"; spec `docs/design/redesign/README.md`, brief ... | Sonnet |
| 327 | My team and people on one page (the chat-first redesign the owner approved on 4 Dec 2026, "ok good let's continue implement"; spec `docs/design/redesign/README.md` ... | Sonnet |

## Waiting on another item (23)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 238c | The Automations page on Connected (2): New draws Customize's routine form (`RoutineFormView`, `routine.create`), `automations.remove` finds the row's routine as ... | 238b | Sonnet |
| 238f | Stop a job, the desktop (4): `jobs.stop` in `MissionOps`, Stop on the job view while it runs at a shop the person owns, `chat.interrupt` on a task's thread the same and ... | 238e | Sonnet |
| 238g | Steer is "Do it again" with a note (5): `POST /v1/jobs/redo` with exactly `{ taskId, note }` runs the job again as a new attempt of its member on the same task, the note ... | 238e | Opus |
| 257 | What comes into a new lane's folder (`docs/code-editor.md:3319-3320`, `:3334`): the developer's uncommitted changes, or an ask first; other agents' project files ... | 233 | Opus |
| 264 | Grok, OpenCode and pi beside the others (rows 101d, 106b): use outside Manut AI read for each (Grok's fields once real files show whether they are per turn or running ... | 184 | Sonnet |
| 271b | The rest of the workflow form (row 271, "Left"): editing an existing workflow in the form (the shell replaces the file only while it is still the text the card was drawn ... | 271 | Sonnet |
| 272b | A run's step that asked, the rest (item 272, "Left"): a "Go on from the next step" button on a run that stopped because its step had asked, which the person chooses and ... | 272 | Sonnet |
| 273 | Richer workflows (`docs/code-editor.md:3310-3311`): steps that branch, wait or ask the person, and a run on another project's lane settings (a level per workflow, which ... | 271 | Opus |
| 274b | The webhook-only link on Settings › Sharing and access (the rest of 274): shown there when it is on, with the same turn-off as the webhook card. Size S | 274 | Sonnet |
| 277b | The rest of 277 (its helper's "Left"; `docs/multi-machine.md:1607`): the simulator tools' versions in a machine's status (Xcode's, the Android SDK's emulator and ... | 277 | Sonnet |
| 278l | What the review of 278k left: a replay test (the passkey proof of a successful `editor_open`, sent again, is refused and opens nothing); a sentence in ... | 278k | Sonnet |
| 279 | Manut AI's MCP server past threads (`docs/paradev-parity.md:200`, row 103): tools for terminals, tasks and hosts, each held to the same asks as the app's own buttons. ... | 285 | Opus |
| 298c | Program servers after a session in the home folder (#321's folder rule, `docs/decisions/2026-12-03-mcp-servers.md`): a chat with no recent folder starts in a scratch ... | 298b | Sonnet |
| 325 | The canvas beside the chat, for drafts and jobs (the chat-first redesign the owner approved on 4 Dec 2026, "ok good let's continue implement"; spec ... | 324, 238f, 238g | Opus |
| 329 | First run: a link, one question, the chat (the chat-first redesign the owner approved on 4 Dec 2026, "ok good let's continue implement"; spec ... | 324 | Sonnet |
| 335c | Non-secret `MobilePrefsStore` and Swift `manut-prefs` plugin (mobile redesign Phase 0): strictly allowlisted non-secret UI prefs (`theme`, `oledDark`, `textSize` ... | 335b | Sonnet |
| 340 | Mobile Screens 5 and 6: iOS inset-grouped `Settings` modal sheet and bottom-anchored `Search` overlay (mobile redesign Phase 1): `.pf-modal-sheet` Settings (`Workspace` ... | 335c, 336, 339 | Sonnet |
| 341 | Dual Cloud Shop Bridge (mobile redesign Phase 2): Swift `URLSession` `manut-api` plugin (`apps/phone/src-tauri/api/`) mirroring `api_link.rs` allowlist, zero-redirect ... | 336, 337, 338, 339, 340 | Opus |
| 343 | Attachments (`+` sheet), server `pinned` metadata and honest `Seen` receipts (mobile redesign Phase 2): wire Cloud text attachments (up to 20k chars, masked via ... | 341, 342 | Opus |
| 344 | Live `More` and `Settings` controls (mobile redesign Phase 2): wire Workspace switcher, `Scheduled` routines (including night `order_status_reply` allowance via ... | 341 | Sonnet |
| 348b | Mac remote-channel `search` RPC (mobile redesign Phase 3, the second slice of 348): `search` (`watch`, `passkey: none` in `remote_gate_table.json`), wiring debounced ... | 348 | Opus |
| 349 | Cloud shop push notifications and notification prefs (mobile redesign Phase 3): extend APNs and Web Push from `RelayObject` (Macs) to `TenantObject` shop events ... | 341, 243 | Opus |
| 350 | Mobile roadmap convergence (mobile redesign Phase 3): wire proactive Morning Brief (333) into Home Card Deck and `Manut`; load approved Thai dictionary (334) and ... | 333, 334, 243, 206, 244, 346, 347, 348, 348b, 349 | Opus |

## Waiting on the owner (34)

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
| 243 | Apple accounts and keys for the iPhone app (the owner joined the Apple Developer Program, 3 Dec): the App ID `co.gogocash.gogocode` (team `N66J8AA6TA`, shipping as the ... | the owner |
| 263 | The ACP agents, the rest (row 101c, `docs/t3code-parity.md:47`, `docs/code-editor.md:953`): registry entries that need environment variables offered with a card for ... | 293 for the variables |
| 265 | The second window answers everything main's card does (`docs/second-window.md:255-256`, `:352`): an agent's question (today refused with no effect), Allow for the ... | 191 to try it |
| 266 | A TERMINALS terminal shown in the second window (`docs/second-window.md:660-664`, "a later item"): a placeholder in main instead of a terminal whose keys are refused ... | 191 to try it |
| 267 | The terminal daemon reconnecting in the same run (`docs/terminal-daemon.md:831`): after its connection to the helper dies, the app reconnects and replays instead of ... | 153j to turn it on |
| 278g | Changing a role from afar (part 14, question 10): `set_role` with Work and Manage and a passkey each time naming the new role, added to `REQUEST_TABLE` with its ... | and the owner's yes to question 10 |
| 278j | The browser page's editor (part 15, question 11): CodeMirror 6 in `apps/web`, pinned as 165's is, for 278i's saves, with the same banner and words | and the owner's yes to question 11 |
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

## Later (18)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |
| 210 | Containers and Linux on the Mac with Colima (the owner, 2 Dec, on OrbStack, which needs a paid licence for a business: "skip it maybe if u need to use docker let's use ... |
| 217 | The journal (item 207): every event of a session kept by the core with its sequence and a cursor across sessions, bounded in memory and written to a file of its own per ... |
| 218 | The session list in the core (item 207): the records `sessions.ts` keeps (agent, folder, account, mode, model, conversation id, lane, status, the kept flag) held and ... |
| 219 | A turn's end in the core (item 207): the steer queue (held messages sent one per turn), the trigger of a turn's Rewind point (`turn_files.rs` is Rust already) and the ... |
| 221 | The second window reads the core (item 207): a window subscribes to the core for the sessions it shows and sends their commands to it; main's drain and publish stay for ... |
| 222 | The phone's host reads the core (items 206 and 207): list, open and catch-up from the core's summaries and journal (the cursor is the journal's), Allow and answers ... |
| 223 | Kit's dial, its cases shared (item 207): the dial's decisions from `code/kitAsks.ts` and the command reader's tests (`code/command/`) exported as one case file, so a ... |
| 237g | Customize's third tab, Budget and plan (the canvas's Brain.dc.html and Connections.dc.html top bar; `src/pages/CustomizePage.tsx:530-531`): the shop's plan and its AI ... |
| 237h | The People board's LINE and sending pieces (`docs/people.md:283-289`): an invite sent for the owner by LINE or email (today the owner sends the link), an invite made for ... |
| 244 | Android from the same Tauri code (the owner, 3 Dec: iPhone first; 4 Dec: not a priority yet): Tauri 2's Android target with the same pages and channel, and an ongoing ... |
| 294 | (the owner, 4 Dec 2026: Windows and Android are not a priority yet, so this waits until the owner asks for Windows) A Windows machine, or a Windows runner in CI, for the ... |
| 333 | Manut's update feed on the Manut page (redesign; needs proactive updates in the runtime, and a decision on where its items come from). |
| 334 | The Thai dictionary for the app, from `docs/design/redesign/flows/words.html` after the owner's read as a Thai speaker (redesign). |
| 345 | Optional Keychain-sealed mobile offline cache (mobile redesign Phase 2, Gate G5 Option A keeps chats RAM-only for Phases 1 and 2; revisit here if Option B is chosen) ... |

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
