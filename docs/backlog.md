# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 18, ready to build 44, waiting on another item 9, waiting on the owner 24, later 32, parked 4.

## In flight (18)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 260b | `feat/agent-signin-rest` | Sign-in marks, meters and versions for every agent, slice 2 (row 260, #362's "Left"): one-press sign-in for Claude Code and Codex when a session needs one (a Rust ... | Opus |
| 298b | `feat/mcp-servers-b` | Manut AI's own MCP servers, slice b: the list handed to every agent when a chat starts (Claude Code through `--mcp-config`, Codex through `-c`, ACP agents through ... | Opus |
| 299f | `chore/stacked-prs` | Stacked pull requests (the owner, 6 Dec 2026: "please maximize github stack pr if it help us to speedup development and not have code conflict"): `start-item.sh` takes a ... | Opus |
| 300b | `feat/general-words-rest` | No "shop" left anywhere a person looks (the owner, 4 Dec; the rest of item 300): the web app's owner pages, invite and deletion pages, phone web app and operator console ... | Sonnet |
| 300c | `feat/general-samples` | The last shop stories (the owner, 4 Dec; the rest of item 300b): the web app's own sample data (`api/fake.ts`, `practiceOwner.ts`: Northlight Studio and Noi Photography ... | Sonnet |
| 308 | `feat/one-vocabulary` | One vocabulary and plain errors (the lead's UX cross-check, 4 Dec 2026): the everyday words are chat, team member, job and Manut, never bot, thread, teammate or agent ... | Sonnet |
| 309 | `feat/plain-approvals` | Approval cards in one plain sentence (the lead's UX cross-check, 4 Dec 2026, for anyone who already uses ChatGPT for work): a coding agent's ask says the business action ... | Opus |
| 310 | `feat/less-too-early` | Less offered too early (the lead's UX cross-check of 4 Dec 2026 for anyone who works with ChatGPT): Settings › Sharing and access and Machines move under Under the hood ... | Sonnet |
| 331b | `` | "Open in the web app" made real, a link to one chat (`docs/design/redesign/flows/weblinks.md`, `#webapp-link`; decisions `docs/decisions/331b-chat-link.md`): a chat link ... | Opus |
| 333 | `` | Manut's update feed on the Manut page (redesign; needs proactive updates in the runtime, and a decision on where its items come from). |  |
| 341 | `` | Dual Cloud Shop Bridge (mobile redesign Phase 2): Swift `URLSession` `manut-api` plugin (`apps/phone/src-tauri/api/`) mirroring `api_link.rs` allowlist, zero-redirect ... | Opus |
| 342 | `feat/companion-ui` | Lift `answerOnly.ts`, companion rollover and unified timeline (mobile redesign Phase 2, Gate G4): replace watch-and-answer cap with grant-aware composer in ... | Opus |
| 343 | `` | Attachments (`+` sheet), server `pinned` metadata and honest `Seen` receipts (mobile redesign Phase 2): wire Cloud text attachments (up to 20k chars, masked via ... | Opus |
| 344 | `feat/live-controls` | Live `More` and `Settings` controls (mobile redesign Phase 2): wire Workspace switcher, `Scheduled` routines (including night `order_status_reply` allowance via ... | Sonnet |
| 346 | `feat/mobile-voice` | Mobile voice dictation, Voice Mode and Call UI (mobile redesign Phase 3, Gate G6, `docs/voice.md`): Swift `manut-voice` (`SFSpeechRecognizer` and `AVSpeechSynthesizer` ... | Opus |
| 347 | `` | Native iOS haptics and camera QR scanner (mobile redesign Phase 3): Swift `manut-haptics` (`UIImpactFeedbackGenerator`, respecting `prefers-reduced-motion`, zero haptics ... | Sonnet |
| 348 | `feat/search-api` | Full-text global search API (mobile redesign Phase 3): `POST /v1/search` and `POST /v1/web/search` (the words in a body, never a URL; rate-limited, tenant and role ... | Opus |
| 349 | `feat/cloud-push` | Cloud shop push notifications and notification prefs (mobile redesign Phase 3): extend APNs and Web Push from `RelayObject` (Macs) to `TenantObject` shop events ... | Opus |

## Ready to build (44)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 99 | The person's own keys, and settings for one project (`docs/t3code-parity.md`, the owner's list of 26 Nov): a page to set every shortcut, kept on this Mac; more of ... | Sonnet |
| 199 | A person's review of every change to `.github/` before it reaches `main` (CodeRabbit's last point on #145, 2 Dec): a pull request that edits CI can shape the very check ... | Sonnet |
| 206b | The rest of the phone session host in the desktop's Rust core (after 206's first slice, #429): move the passkey check, the channel, device control and simulator acts ... | Opus |
| 237c | The canvas brought to what the app does on purpose (standing permission 3; the lead, or a helper given the canvas, each board backed up first as row 168 did): Main ... | Sonnet |
| 237d | The rest of row 237: the boards no document quotes, read with the canvas open. Row 237 could not open the canvas (the Artifact tool is refused in a helper's session, and ... | Opus |
| 237e2 | Team members as templates, the rest (#420): Add buttons in the first run's "Your team" step once the first run holds the workspace and its owner session (today a new ... | Sonnet |
| 237k | A helper's usual hours and the owner's Security page (part of 237i; `docs/decisions/237k-helper-hours-security.md`): one grant per helper, `hours`, off until the owner ... | Opus |
| 238b | Removing a routine takes the shared removal approval (2): `POST /v1/routines/removal` with `{ routineId, name }`, `/removal/decision` with `{ approval, seenRevision ... | Opus |
| 238c2 | The Automations page's "Watch a channel" form on Connected (#402): it still sends `automations.add`, which Connected refuses, so hide it there or say plainly that it is ... | Sonnet |
| 238d2 | A conversation read back shows a kept file's name under its message (#394): the API already answers `file: { name, chars }`, drawing it needs a `files` field on ... | Sonnet |
| 238g2 | Redo for a reply job that failed before any draft (#400): `jobs-redo.ts` answers `not_redoable` because the job's inputs are not kept, so store them on its task. Size S | Sonnet |
| 238h | A member's name and face (6): `POST /v1/team/name` (64 characters, one line, masked), `POST /v1/team/face` (PNG, JPEG or WebP by their first bytes, never SVG, 320 KiB) ... | Sonnet |
| 238ib | Connected's `models` capability for Buddy at a team the person owns, and the menu with each model's price (`GET /v1/chat/model` answers `inputSatangPerMillion` and ... | Sonnet |
| 238j2 | The gateway and the Anthropic provider carry one file (`docs/buddy-files.md`): `attachment` `{ measure, mediaType, data }` on the newest user message only, `sendable` ... | Sonnet |
| 247 | What each runtime reports, drawn where the canvas puts it: the chat header's Answer, Used and Steps tabs and its cost line (row 85f, "Not built"), a lane's trace with ... | Opus |
| 251p | GitLab's `detailed_merge_status` words in `code/ownerStep.ts` were mapped without reading GitLab's documentation (#404): read it and fix the mapping. Only `mergeable` ... | Sonnet |
| 251q | The owner's view of a lane, the rest (#396): the lane's own window still draws 251b's snapshot with no activity line, and `e2e/lane-owner.spec.ts` gains a turn case and ... | Sonnet |
| 268b | The approved MCP servers of a kept ACP lane (left by #389, `docs/decisions/268-kept-lanes-acp.md`): they stay out of the seed, so the lane's first `session/new` carries ... | Opus |
| 271c | The workflow form, the rest (#408, #405): delete a workflow from the page, rename a workflow's file, and write ask, wait, if and level steps in the form (it writes ... | Sonnet |
| 273b | A waiting ask step of a workflow listed in Needs you (#405): it shows on the card and in the lane's chat only. Size S | Sonnet |
| 278g | Changing a role from afar (part 14, question 10): `set_role` with Work and Manage and a passkey each time naming the new role, added to `REQUEST_TABLE` with its ... | Opus |
| 278j | The browser page's editor (part 15, question 11): CodeMirror 6 in `apps/web`, pinned as 165's is, for 278i's saves, with the same banner and words. The owner said yes to ... | Sonnet |
| 278o | Open on that machine, the rest (#379): the browser page offers the control (a small card on the shared client's `openInEditor`), and R3's frame scan in ... | Sonnet |
| 287 | The asking questions the security reviews left for the owner, answered on 6 Dec (`docs/decisions/2026-12-06-owner-answers.md`). To build, each in the asking table with ... | Opus |
| 293 | Product calls the documents leave to the owner with no row (`docs/code-editor.md:72`, `:124`, `:142`, `:166`, `:510`, `:3325`, `:3385`), answered on 6 Dec ... | Opus |
| 298d | Program servers, the rest (#398): the bottom-panel login shell (`shell_start`) still starts at home when no thread folder is open and may note the home folder, and a ... | Sonnet |
| 299g | `.coderabbit.yaml` (#605): set `reviews.auto_review.auto_incremental_review: false` and add `!docs/backlog.md` to `path_filters` (neither is in the file on alpha). Size S | Haiku |
| 300d | Server messages of `apps/api` that the desktop shows as they come (refusal texts) may still say "shop" (#439); text that goes only to the AI (`jobs/reachMarks.ts` ... | Sonnet |
| 301b | Item 301's New chat key hint (#479, a review finding of #438): it can show Cmd+N after a person saved New session on Cmd+N (`app/keys.ts`). Size S | Sonnet |
| 302b | History search over past Claude Code and Codex conversations and jobs, which are searched by title only (#437), and the time to read 3,000 chats from a real runtime ... | Sonnet |
| 302c | Two review findings of #437 (#479): a History hit on an older page of a thread opens the chat at its newest messages, and a match offset indexes the lower-cased text ... | Sonnet |
| 304b | Buddy's hosted road in the desktop (#441): `pick()` never takes hosted yet (`runtime/ownKey.ts`), so ask `GET /v1/buddy/hosted` in Connected, send Buddy's messages ... | Opus |
| 305b | Self-serve sign-up, the owner's calls (`docs/decisions/305-self-serve-signup.md`), answered on 6 Dec (`docs/decisions/2026-12-06-owner-answers.md`): a release build ... | Opus |
| 308c | One vocabulary, the rest (#464): add `conn`, `outpost`, `rt` and `reach` to `EVERYDAY` in `i18n/vocabulary.test.ts` and sweep the keys other branches held back ... | Haiku |
| 310c | `writesCode` in `importPast/offer.ts` reads `manut.shop` as JSON (#463): use `parseShop` now that 300 is on alpha. Size S | Haiku |
| 311b | Bring over from ChatGPT, the rest (#467): search inside every message of an imported chat (302's index covers runtime threads only) and remove imported chats through a ... | Sonnet |
| 324b | The chat column's states the flows draw and the code lacks (#479): the "1 / 2" flip between a regenerated answer and the one before it (the store keeps no earlier ... | Sonnet |
| 331c | Web link pages, the rest (#474, #570): real routes for a payment's receipt and the hand-off (`apps/api/scripts/one-origin-contract.mjs` extended with them), and the ... | Sonnet |
| 331d | Share a chat as a read-only link, the rest (#550): the phone's share sheet, and a helper sharing a chat they made (Buddy's chats are all the owner's, so a helper is ... | Sonnet |
| 333c | Manut's daily summary, the rest (#535): the desktop sends the owner's language (`runtime/http/updates.ts:118` sends it only when a caller passes one; the API keeps `en` ... | Sonnet |
| 335e | The Mac message form's send button in the phone's box has an inline `minHeight: 44` (`OWNER_TAP`, `packages/ui-kit/src/owner.tsx:12`), which CSS cannot raise to 48 ... | Haiku |
| 341g | The phone reads the workspace, the rest (#571): replying to a task chat from the phone, what a feed post opens and older pages of the feed. Size M | Sonnet |
| 343c | Attachments, the rest (#537): the phone's composer sends a file with no words (the wire allows it; the composer still needs words). Size S | Sonnet |
| 344c | Keep the active workspace across a reload on `/app/` (#519): no pref for it in 335c's store yet. Size S | Sonnet |

## Waiting on another item (9)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 238ic | The `/v1/web/chat/model` proxy for the phone and `/app/`, so the model menu with prices (238ib) reaches them (#626). Size S | 238ib | Sonnet |
| 238j3 | `POST /v1/chat/messages` takes a picture or a PDF (`docs/buddy-files.md`): `file` as exactly `{ name, mediaType, data }`, each 400 refusal before anything is counted ... | 238j2 | Opus |
| 238j4 | The desktop sends a picture or a PDF on Connected (`docs/buddy-files.md`): `chat.attach` takes PNG, JPEG, WebP and PDF by their first bytes and refuses the rest in words ... | 238j3 | Sonnet |
| 264 | Grok, OpenCode and pi beside the others (rows 101d, 106b): use outside Manut AI read for each (Grok's fields once real files show whether they are per turn or running ... | 184 | Sonnet |
| 279 | Manut AI's MCP server past threads (`docs/paradev-parity.md:200`, row 103): tools for terminals, tasks and hosts, each held to the same asks as the app's own buttons. ... | 285 | Opus |
| 308b | The rename of `./thread` to `./chat` (the owner, 6 Dec, `docs/decisions/2026-12-06-owner-answers.md`, a question raised inside row 308): the everyday word is chat, so ... | 308 | Sonnet |
| 309b | What an agent may read without asking (the owner, 6 Dec, `docs/decisions/2026-12-06-owner-answers.md`, a question raised inside row 309): no ask for an agent's reads ... | 309 | Opus |
| 310b | The old-profile import (the owner, 6 Dec, `docs/decisions/2026-12-06-owner-answers.md`, a question raised inside row 310): offered once, and data comes over only on the ... | 310 | Sonnet |
| 350 | Mobile roadmap convergence (mobile redesign Phase 3): wire proactive Morning Brief (333) into Home Card Deck and `Manut`; load approved Thai dictionary (334) and ... | 333, 334, 243, 244, 346, 347, 348, 349 | Opus |

## Waiting on the owner (24)

| Item | What | Waits for |
| --- | --- | --- |
| 141b | Signing apart from the build (the sixth read's M3, its first fix): the release and the nightly build with `tauri build --no-sign` and no secret, then one job on a fresh ... | the first signed release |
| 153j | Hardening and the owner's check: the code requirement on a peer's audit token on signed builds (`SecCode`), the keychain's access list (no longer a gate: the owner, 30 ... | a signed build |
| 181 | (the protected `release` environment, the owner as its reviewer, and `nightly` were made on 3 Dec at the owner's yes; the owner moves the keys into `release`, then the ... | the owner |
| 183 | Confirm the dev console behind Cloudflare Access: open the console's `/ops` on dev, sign in with the emailed code, paste the operator key; the shop list should load | the owner |
| 184 | The coding agents on the owner's Mac for item 101's checks: Grok signed in with `permission_mode = "ask"` under `[ui]` in `~/.grok/config.toml`, Muse Code's CLI ... | the owner |
| 191 | Turn on the second window: run `docs/second-window-checks.md` on a Mac (focus, VoiceOver, IME, Reduce Motion, reload, crash, quit, run as a machine, a pane coming back ... | the owner |
| 193 | Phone simulators on a real Mac (item 110's checks, pull request #131): the band lists the devices with no window or prompt; an iPhone simulator starts with Simulator.app ... | the owner |
| 198 | (the protected `release` environment, the owner as its reviewer, and `nightly` were made on 3 Dec at the owner's yes; the owner moves the keys into `release`, then the ... | the owner |
| 243 | Apple accounts and keys for the iPhone app (the owner joined the Apple Developer Program, 3 Dec): the App ID `co.gogocash.gogocode` (team `N66J8AA6TA`, shipping as the ... | the owner |
| 247b | A workspace-session route for the month's AI spend and cap, owner only (for example `GET /v1/model/month`; today only the operator route `GET /v1/admin/model/usage` has ... | the owner |
| 260c | The Codex usage meter on Settings › Accounts (row 260's last piece, `docs/decisions/260b-agent-signin-rest.md`): read Codex's limits in the shell once their shape is ... | 184 to see the shape |
| 263 | The ACP agents, the rest (row 101c, `docs/t3code-parity.md:47`, `docs/code-editor.md:953`): registry entries that need environment variables offered with a card for ... | 293 for the variables |
| 267 | The terminal daemon reconnecting in the same run (`docs/terminal-daemon.md:831`): after its connection to the helper dies, the app reconnects and replays instead of ... | 153j to turn it on |
| 283 | The real checks of Manut AI on more than one machine (items 108a to 108n, all switched off): an hour of the app hidden with the relay steady ... | the owner |
| 284 | Computer use on a real Mac: the owner's hands-on steps 1 to 18 (`docs/computer-use.md:355-408`), the suggested keys, and which agents get it beyond Claude Code chats ... | the owner |
| 285 | Manut AI's threads MCP server with a real MCP program (items 103a to 103d, off): the switch on, one program listed, a read and a message card answered. | the owner |
| 286 | One small round of two helpers on this Mac (`docs/several-agents.md`, 102h and 102j), and the owner's yes or no to the lead's provisional answers (row 102). | the owner |
| 288 | Three first runs only a person can make: a workflow with a real agent (77b), Open in an editor on a real Mac (107), and Design pressed in a real lane's preview (156). | the owner |
| 290 | iPhone simulator taps and keys: the computer-use permission, or Apple's private frameworks (`docs/phone-simulators.md:218-235`; row 110's "Left"). | the owner |
| 291 | The phone link's words and cost: the consent sheet's marked sentence on who runs the relay (78b), the relay's Workers Paid cost, and the Tailscale road's words (78f-2). ... | the owner |
| 292 | The coding agents' open questions, answered with real sign-ins on the owner's Mac (`docs/code-editor.md:1258`, `:1278`, `:2435`, `:2629`, `:2668-2678`, `:2749`, `:2771` ... | the owner |
| 326b | Settings as one window, the owner's calls (#478): whether a restart from Settings comes back to the session behind it or stays as it is and says so in the confirm ... | the owner |
| 331e | Chat links need the owner (#550, #570): turn on `chatLinks` (`PUT /v1/admin/flags`) and set `WEB_ORIGIN` per environment, settle the words of use for sharing a chat and ... | the owner |
| 332b | The operator console and what the API still sends (#485): four reads the console makes still answer with customers' names and words (`GET /v1/admin/pilot/actions` ... | the owner |

## Later (32)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 187 | The cloud outpost, once the owner approves its cost (`docs/browser-control.md`). The owner, 6 Dec: not now, after the pilot (`docs/decisions/2026-12-06-owner-answers.md`) |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |
| 205e | Showing keys on purpose, only if the owner wants it: an approval that shows one terminal's keys for a time. Size S |
| 205f | The terminal masker, the rest (#585, #590): carry the scanner state in the handover record (a successor's maskers start empty, so a sequence cut at that instant is read ... |
| 210 | Containers and Linux on the Mac with Colima (the owner, 2 Dec, on OrbStack, which needs a paid licence for a business: "skip it maybe if u need to use docker let's use ... |
| 214b | Adopt, do not reset, the rest (#399): a kept terminal whose row the person closes before the new page's adoption runs is not ended by that page (it ends on the next ... |
| 218 | The session list in the core (item 207): the records `sessions.ts` keeps (agent, folder, account, mode, model, conversation id, lane, status, the kept flag) held and ... |
| 219 | A turn's end in the core (item 207): the steer queue (held messages sent one per turn), the trigger of a turn's Rewind point (`turn_files.rs` is Rust already) and the ... |
| 221 | The second window reads the core (item 207): a window subscribes to the core for the sessions it shows and sends their commands to it; main's drain and publish stay for ... |
| 222 | The phone's host reads the core (items 206 and 207): list, open and catch-up from the core's summaries and journal (the cursor is the journal's), Allow and answers ... |
| 223 | Kit's dial, its cases shared (item 207): the dial's decisions from `code/kitAsks.ts` and the command reader's tests (`code/command/`) exported as one case file, so a ... |
| 234c | Checking 234b's holes on a Mac that has the tools: podman, nerdctl, OpenTofu, git-annex, OpenCode 2.3.0 and `help.format=html` were not installed where 234b was built ... |
| 237g | Customize's third tab, Budget and plan (the canvas's Brain.dc.html and Connections.dc.html top bar; `src/pages/CustomizePage.tsx:530-531`): the shop's plan and its AI ... |
| 237h | The People board's LINE and sending pieces (`docs/people.md:283-289`): an invite sent for the owner by LINE or email (today the owner sends the link), an invite made for ... |
| 239b | "Nothing expires while the team is paused" as the canvas draws it (#384): a request keeps its own expiry today. Holding expiry changes `packages/approval-core`'s rule ... |
| 244 | Android from the same Tauri code (the owner, 3 Dec: iPhone first; 4 Dec: not a priority yet): Tauri 2's Android target with the same pages and channel, and an ongoing ... |
| 258b | Starting and arranging sessions, the rest (#526): Add project lists the person's repositories (needs `gh` signed in), clone progress in git's percentages and not a ... |
| 263b | Gemini CLI's `auto_edit` on the skip list of 263's asking modes (#555): no Gemini CLI was installed to read it from. Size S |
| 269b | The lane preview, the rest (#383): a pane for a lane that runs in its own terminal, a preview kept through a reload or restart (decide who owns the process once the page ... |
| 270b | What keeps running, the rest (#377): list commands an agent runs other than by `sh -c` (OpenCode, the ACP agents), keep a long-lived agent `sh -c` and a shell ... |
| 275b | The outpost, the rest (#388): a frame-aware sign-in hook on Windows and Linux (macOS only today), and a step never reported, or whose report is taken back, keeps a ... |
| 289 | The outpost's supervised trial on a real site (`officeExternalWrites`; `docs/browser-control.md`, "Next slices" 1). The owner, 6 Dec: not now, after the pilot ... |
| 294 | (the owner, 4 Dec 2026: Windows and Android are not a priority yet, so this waits until the owner asks for Windows) A Windows machine, or a Windows runner in CI, for the ... |
| 325b | The canvas beside the chat, the rest (#527): Replay as a step-by-step scrubber, Stop queued while offline and "Trying again…" after a failed stop, later steps drawn ... |
| 326c | The fourth text size, Largest at 125% (#547): decision 326 chose three sizes and made the fourth its own item. Size S |
| 327b | My team, the rest (#483), each drawn but not built: the invite's approval card, a plan limit on Add, Add pre-filled from chat, a persistent "Needs LINE" line on a tile ... |
| 329b | First run, the rest (#506): Manut asking the skipped questions in chat and keeping the answers (a runtime feature; the hello shows one line today), and a window closed ... |
| 334 | The Thai dictionary for the app, from `docs/design/redesign/flows/words.html` after the owner's read as a Thai speaker (redesign). |
| 339b | Remove on a chat in More and the drawer (#513): no removal path exists (Mac chats have none, `/app/` lists no chats yet); it goes through the shared removal approval. ... |

## Parked by the owner (4)

| Item | What |
| --- | --- |
| 64 | Sign in with Apple's precondition (`docs/turning-on.md`): Apple sessions (`apple:`) refused on the lifted routes a person outside any shop does not need, as email ... |
| 65 | A Thai dictionary for the desktop (`th`), wired in as the fifth language with English for every word not yet written, checked by the dictionaries' own tests, so the ... |
| 188 | LINE: the owner cards and the morning brief on `feat/owner-line-cards` (not reviewed or merged), and the dry run on dev with a test LINE Official Account ... |
| 189 | Payments: the owner's billing page and anything new about payments, slips or refunds. Parked by the owner, 23 Nov |

## Checks left on merged items (22)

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
| 206 | the passkey check, channel, device control and simulator acts move into the shell (row 206b) |
| 211 | `no-unnecessary-type-assertion` (968 casts) |
| 258 | OpenCode, Grok and Gemini still start a fresh terminal view when switching (`docs/decisions/258-start-sessions.md`) |
| 265 | multi-pick questions and multi-question interviews (the window shows them as words; main's card answers them) |
| 271 | a browser spec (the rest merged as 271b) |
| 272b | telling a harmless ask from a risky one by Kit's verdict |
| 281 | the picture-and-measure pass in a real window, in light and dark (the type floor, the switch and the progress bar are done in 281b) |
| 299c | the lead restarts the queue so it runs the merged `pipeline-q.sh` |
| 310b | the first-launch ChatGPT step of row 311 |
| 311 | the first-launch ChatGPT import step waits for 310 |
