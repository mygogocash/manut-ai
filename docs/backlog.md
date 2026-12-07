# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 14, ready to build 31, waiting on another item 3, waiting on the owner 24, later 31, parked 4.

## In flight (14)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 263b | `feat/leftovers-263` | The ACP agents, what #555 left (row 263): Gemini CLI's `auto_edit` added to `acp_chat::SKIPS_ASKS`, so a person's own Gemini agent that opens in it is sent nothing ... | Sonnet |
| 298b | `feat/mcp-servers-b` | Manut AI's own MCP servers, slice b: the list handed to every agent when a chat starts (Claude Code through `--mcp-config`, Codex through `-c`, ACP agents through ... | Opus |
| 299f | `chore/stacked-prs` | Stacked pull requests (the owner, 6 Dec 2026: "please maximize github stack pr if it help us to speedup development and not have code conflict"): `start-item.sh` takes a ... | Opus |
| 300d | `feat/samples-leftovers` | The last of the old sample world (the owner, 4 Dec; what 300c left): every on-screen or sample use of Baan Mali moves to Northlight Studio (the desktop's code-room spec ... | Sonnet |
| 309 | `feat/plain-approvals` | Approval cards in one plain sentence (the lead's UX cross-check, 4 Dec 2026, for anyone who already uses ChatGPT for work): a coding agent's ask says the business action ... | Opus |
| 310c | `fix/import-parse-shop` | `writesCode` in `importPast/offer.ts` reads `manut.shop` through `parseShop` (#463), now that 300 is on alpha (`docs/decisions/310c-import-parse-shop.md`). Size S | Haiku |
| 331b | `` | "Open in the web app" made real, a link to one chat (`docs/design/redesign/flows/weblinks.md`, `#webapp-link`; decisions `docs/decisions/331b-chat-link.md`): a chat link ... | Opus |
| 333 | `` | Manut's update feed on the Manut page (redesign; needs proactive updates in the runtime, and a decision on where its items come from). |  |
| 341 | `` | Dual Cloud Shop Bridge (mobile redesign Phase 2): Swift `URLSession` `manut-api` plugin (`apps/phone/src-tauri/api/`) mirroring `api_link.rs` allowlist, zero-redirect ... | Opus |
| 342 | `feat/companion-ui` | Lift `answerOnly.ts`, companion rollover and unified timeline (mobile redesign Phase 2, Gate G4): replace watch-and-answer cap with grant-aware composer in ... | Opus |
| 344 | `feat/live-controls` | Live `More` and `Settings` controls (mobile redesign Phase 2): wire Workspace switcher, `Scheduled` routines (including night `order_status_reply` allowance via ... | Sonnet |
| 346 | `feat/mobile-voice` | Mobile voice dictation, Voice Mode and Call UI (mobile redesign Phase 3, Gate G6, `docs/voice.md`): Swift `manut-voice` (`SFSpeechRecognizer` and `AVSpeechSynthesizer` ... | Opus |
| 348 | `feat/search-api` | Full-text global search API (mobile redesign Phase 3): `POST /v1/search` and `POST /v1/web/search` (the words in a body, never a URL; rate-limited, tenant and role ... | Opus |
| 350 | `` | Mobile roadmap convergence (mobile redesign Phase 3): wire proactive Morning Brief (333) into Home Card Deck and `Manut`; load approved Thai dictionary (334) and ... | Opus |

## Ready to build (31)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 99 | The person's own keys, and settings for one project (`docs/t3code-parity.md`, the owner's list of 26 Nov): a page to set every shortcut, kept on this Mac; more of ... | Sonnet |
| 205f | What 205c (#585) and 205d (#590) left (`docs/decisions/205f-leftovers.md`): on the alternate screen a run drawn straight after masked cells, and a row ending in them ... | Opus |
| 206b-f | The passkey review's fixes (the lead's security review of #643): the docs say plainly that only Work's grace is out of the page's reach, and that Allow and answers still ... | Opus |
| 206d | The phone's roads, the API origin and the simulator acts in the desktop's Rust core (after 206c): the relay's socket (its hello signed by the relay key the shell already ... | Opus |
| 237l | A team member's own page, and Add a member from ⌘K (237d; the canvas's Member and Search boards, `docs/design/redesign/flows/team.md:16`): a tile on the Team page opens ... | Sonnet |
| 237m | A member's power set to Never, and back to Asks first (237d; the canvas's Member board, `docs/design/redesign/flows/team.md:61`): the other answers are drawn and cannot ... | Opus |
| 237n | The approval card's Change and Ask again (237d; the canvas's StatesApproval, `docs/design/redesign/flows/approvals.md:61`, `:145`): Change edits the words of a waiting ... | Opus |
| 237o | What a job offers after it fails, stops part-way or is cancelled, and quick picks in Something was wrong (237d; the canvas's StatesJob and Mistake boards ... | Opus |
| 237p | A member's allowance offer on the Manut page (237d; the canvas's "earned trust" on Team, KitApproval and Map; `docs/design/redesign/flows/approvals.md:163-181`, "An ... | Opus |
| 237q | Artifacts as everything the team made (237d; the canvas's Artifacts board, `docs/design/redesign/flows/more.md:31`): the page lists only the public links today ... | Opus |
| 237r | Each check named on a lane's row (237d; the canvas's StatesCodeDev, "Pull request 12: lint failed. Tests passed."; left by row 252, `docs/decisions/252-lane-row.md:5`) ... | Sonnet |
| 237s | Kit asks for a secret mid-turn, and a key found in the code is moved out (237d; the canvas's StatesCodeDev; left by row 293 as "each its own design"): a block Kit writes ... | Opus |
| 237t | A routine said in the owner's own words, and each routine's last run (237d; the canvas's Brain and StatesCustomize boards, `docs/design/redesign/flows/more.md:255-264`) ... | Opus |
| 237u | Settings: the owner's workspace and their own devices (237d; the canvas's Settings and Security boards, `docs/design/redesign/flows/account.md:50`, `:410` ... | Opus |
| 237v | Four small states (237d; the canvas's StatesSystem, StatesOutside, StatesStress and Activity boards): the server-trouble state told apart from offline ("Manut AI is ... | Sonnet |
| 237w | Memory's doubts (237d; the canvas's StatesSafety board, `docs/design/redesign/flows/more.md:111`): two facts that disagree are shown together with "Which is right?", and ... | Opus |
| 237x | Settings › How Manut answers (237d; the canvas's KitForms "Reply language" and BrandVoice's voice the owner picks; `docs/design/redesign/flows/account.md:160`; left with ... | Sonnet |
| 237y | The canvas fixes 237d found (`docs/decisions/237d-canvas-rest.md`, "Canvas fixes"; standing permission 3; the lead, or a helper given the canvas, each board backed up ... | Sonnet |
| 238h | A member's name and face (6): `POST /v1/team/name` (64 characters, one line, masked), `POST /v1/team/face` (PNG, JPEG or WebP by their first bytes, never SVG, 320 KiB) ... | Sonnet |
| 247b | What #382 (item 247) left: the side menu's budget pill on Connected (`budget.read` over `GET /v1/budget`, item 237i's shop-session route, with the session of the shop ... | Opus |
| 271d | Stop a workflow's webhook address when its file is deleted or renamed (item 271c leaves it listed with the addresses that have no workflow, for the person to stop): the ... | Sonnet |
| 278p | What 278o left: the browser page's Open on that machine for a project the machine lists, not only an open chat's lane (the shared client's `openInEditor({ project })` ... | Sonnet |
| 293b | What item 293 (#632) left, Kit needing a secret and a key moved out of the code, designed first (`docs/code-editor.md`, "Kit needing a secret, and a key moved out of the ... | Opus |
| 302b | History search over past Claude Code and Codex conversations and jobs, which are searched by title only (#437), and the time to read 3,000 chats from a real runtime ... | Sonnet |
| 304c | The rest of Buddy's roads (304b): where the allowance answers in Connected, whose Buddy chat is the workspace's kept conversation on `/v1/chat/messages` (the owner's ... | Opus |
| 308d | One vocabulary, the outposts page (after 308c): the `outposts.*` page still says outposts beside 308c's "Work computers" box, and `vault.*` says vault; rename both in ... | Haiku |
| 311c | An imported chat opens at the message a search found (311b's History row shows the matching line, but the read-only reader opens at the top): scroll the reader to that ... | Sonnet |
| 324b | The chat column's states the flows draw and the code lacks (#479): the "1 / 2" flip between a regenerated answer and the one before it (the store keeps no earlier ... | Sonnet |
| 331d | Share a chat as a read-only link, the rest (#550): the phone's share sheet, and a helper sharing a chat they made (Buddy's chats are all the owner's, so a helper is ... | Sonnet |
| 331f | A live receipt read (what 331c left): an API route that reads a payment back for the receipt page, and the page drawn for `mode === "live"` instead of sample data only ... | Sonnet |
| 331h | The desktop's lost answer to a share's decision (#718, `docs/decisions/331f-share-ask.md`): when the decision's response is lost the desktop says "Couldn't create the ... |  |

## Waiting on another item (3)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 218b | What 218 and 219 left (`docs/decisions/218b-leftovers.md`): a pull request's link in the outbox, built (the recorder keeps a turn's `gh pr create` and `glab mr create` ... | 218, 219 | Opus |
| 264 | Grok, OpenCode and pi beside the others (rows 101d, 106b): use outside Manut AI read for each (Grok's fields once real files show whether they are per turn or running ... | 184 | Sonnet |
| 279 | Manut AI's MCP server past threads (`docs/paradev-parity.md:200`, row 103): tools for terminals, tasks and hosts, each held to the same asks as the app's own buttons. ... | 285 | Opus |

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
| 237z | The To review boards no row builds (237d; `docs/decisions/237d-canvas-rest.md`, its first decision): Away, Welcome back, Privacy, Pim's posts calendar, a live page's ... | the owner |
| 243 | Apple accounts and keys for the iPhone app (the owner joined the Apple Developer Program, 3 Dec): the App ID `co.gogocash.gogocode` (team `N66J8AA6TA`, shipping as the ... | the owner |
| 260c | The Codex usage meter on Settings › Accounts (row 260's last piece, `docs/decisions/260b-agent-signin-rest.md`): read Codex's limits in the shell once their shape is ... | 184 to see the shape |
| 263 | The ACP agents, the rest (row 101c, `docs/t3code-parity.md:47`, `docs/code-editor.md:953`): registry entries that need environment variables offered with a card for ... | 293 for the variables |
| 283 | The real checks of Manut AI on more than one machine (items 108a to 108n, all switched off): an hour of the app hidden with the relay steady ... | the owner |
| 284 | Computer use on a real Mac: the owner's hands-on steps 1 to 18 (`docs/computer-use.md:355-408`), the suggested keys, and which agents get it beyond Claude Code chats ... | the owner |
| 285 | Manut AI's threads MCP server with a real MCP program (items 103a to 103d, off): the switch on, one program listed, a read and a message card answered. | the owner |
| 286 | One small round of two helpers on this Mac (`docs/several-agents.md`, 102h and 102j), and the owner's yes or no to the lead's provisional answers (row 102). | the owner |
| 288 | Three first runs only a person can make: a workflow with a real agent (77b), Open in an editor on a real Mac (107), and Design pressed in a real lane's preview (156). | the owner |
| 290 | iPhone simulator taps and keys: the computer-use permission, or Apple's private frameworks (`docs/phone-simulators.md:218-235`; row 110's "Left"). | the owner |
| 291 | The phone link's words and cost: the consent sheet's marked sentence on who runs the relay (78b), the relay's Workers Paid cost, and the Tailscale road's words (78f-2). ... | the owner |
| 292 | The coding agents' open questions, answered with real sign-ins on the owner's Mac (`docs/code-editor.md:1258`, `:1278`, `:2435`, `:2629`, `:2668-2678`, `:2749`, `:2771` ... | the owner |
| 305d | Turn the free cap and sign-ups on, once the owner sets the launch date and the free cap's number (the design proposes 2,000 satang, ฿20, a Bangkok month ... | the owner |
| 326b | Settings as one window, the owner's calls (#478): whether a restart from Settings comes back to the session behind it or stays as it is and says so in the confirm ... | the owner |
| 331e | Chat links need the owner (#550, #570): turn on `chatLinks` (`PUT /v1/admin/flags`) and set `WEB_ORIGIN` per environment, settle the words of use for sharing a chat and ... | the owner |
| 332b | The operator console and what the API still sends (#485): four reads the console makes still answer with customers' names and words (`GET /v1/admin/pilot/actions` ... | the owner |

## Later (31)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 187 | The cloud outpost, once the owner approves its cost (`docs/browser-control.md`). The owner, 6 Dec: not now, after the pilot (`docs/decisions/2026-12-06-owner-answers.md`) |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |
| 205e | Showing keys on purpose, only if the owner wants it: an approval that shows one terminal's keys for a time. Size S |
| 210 | Containers and Linux on the Mac with Colima (the owner, 2 Dec, on OrbStack, which needs a paid licence for a business: "skip it maybe if u need to use docker let's use ... |
| 214b | Adopt, do not reset, the rest (#399): a kept terminal whose row the person closes before the new page's adoption runs is not ended by that page (it ends on the next ... |
| 218 | The session list in the core (item 207): the records `sessions.ts` keeps (agent, folder, account, mode, model, conversation id, lane, status, the kept flag) held and ... |
| 219 | A turn's end in the core (item 207): the steer queue (held messages sent one per turn), the trigger of a turn's Rewind point (`turn_files.rs` is Rust already) and the ... |
| 221 | The second window reads the core (item 207): a window subscribes to the core for the sessions it shows and sends their commands to it; main's drain and publish stay for ... |
| 222 | The phone's host reads the core (items 206 and 207): list, open and catch-up from the core's summaries and journal (the cursor is the journal's), Allow and answers ... |
| 234c | Checking 234b's holes on a Mac that has the tools: podman, nerdctl, OpenTofu, git-annex, OpenCode 2.3.0 and `help.format=html` were not installed where 234b was built ... |
| 237g | Customize's third tab, Budget and plan (the canvas's Brain.dc.html and Connections.dc.html top bar; `src/pages/CustomizePage.tsx:530-531`): the shop's plan and its AI ... |
| 237h | The People board's LINE and sending pieces (`docs/people.md:283-289`): an invite sent for the owner by LINE or email (today the owner sends the link), an invite made for ... |
| 237ya | The Thai canvas boards (237d, "Canvas fixes", item 25): MainTH and ApprovalsTH redrawn as 237c's Main and Approvals, with item 1 of "Canvas fixes" (item 323's side menu) ... |
| 239b | "Nothing expires while the team is paused" as the canvas draws it (#384): a request keeps its own expiry today. Holding expiry changes `packages/approval-core`'s rule ... |
| 244 | Android from the same Tauri code (the owner, 3 Dec: iPhone first; 4 Dec: not a priority yet): Tauri 2's Android target with the same pages and channel, and an ongoing ... |
| 258b | Starting and arranging sessions, the rest (#526): Add project lists the person's repositories (needs `gh` signed in), clone progress in git's percentages and not a ... |
| 269b | The lane preview, the rest (#383): a pane for a lane that runs in its own terminal, a preview kept through a reload or restart (decide who owns the process once the page ... |
| 270b | What keeps running, the rest (#377): list commands an agent runs other than by `sh -c` (OpenCode, the ACP agents), keep a long-lived agent `sh -c` and a shell ... |
| 275b | The outpost, the rest (#388): a frame-aware sign-in hook on Windows and Linux (macOS only today), and a step never reported, or whose report is taken back, keeps a ... |
| 289 | The outpost's supervised trial on a real site (`officeExternalWrites`; `docs/browser-control.md`, "Next slices" 1). The owner, 6 Dec: not now, after the pilot ... |
| 294 | (the owner, 4 Dec 2026: Windows and Android are not a priority yet, so this waits until the owner asks for Windows) A Windows machine, or a Windows runner in CI, for the ... |
| 325b | The canvas beside the chat, the rest (#527): Replay as a step-by-step scrubber, Stop queued while offline and "Trying again…" after a failed stop, later steps drawn ... |
| 326c | The fourth text size, Largest at 125% (#547): decision 326 chose three sizes and made the fourth its own item. Size S |
| 327b | My team, the rest (#483), each drawn but not built: the invite's approval card, a plan limit on Add, Add pre-filled from chat, a persistent "Needs LINE" line on a tile ... |
| 329b | First run, the rest (#506): Manut asking the skipped questions in chat and keeping the answers (a runtime feature; the hello shows one line today), and a window closed ... |
| 331g | The phone's share entry in a chat's row menu (#550): opens the same ask as the share sheet (`chatLinkAsk`, `chatLinkDecide` in `packages/mobile-ui`), from a row of the ... |
| 334 | The Thai dictionary for the app, from `docs/design/redesign/flows/words.html` after the owner's read as a Thai speaker (redesign). |
| 339b | Remove on a chat in More and the drawer (#513): no removal path exists (Mac chats have none, `/app/` lists no chats yet); it goes through the shared removal approval. It ... |

## Parked by the owner (4)

| Item | What |
| --- | --- |
| 64 | Sign in with Apple's precondition (`docs/turning-on.md`): Apple sessions (`apple:`) refused on the lifted routes a person outside any shop does not need, as email ... |
| 65 | A Thai dictionary for the desktop (`th`), wired in as the fifth language with English for every word not yet written, checked by the dictionaries' own tests, so the ... |
| 188 | LINE: the owner cards and the morning brief on `feat/owner-line-cards` (not reviewed or merged), and the dry run on dev with a test LINE Official Account ... |
| 189 | Payments: the owner's billing page and anything new about payments, slips or refunds. Parked by the owner, 23 Nov |

## Checks left on merged items (33)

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
| 206b | the channel and simulator acts (row 206c) |
| 206c | the roads, the API origin and the simulator acts (row 206d) |
| 211 | `no-unnecessary-type-assertion` (968 casts) |
| 233 | Kimi Code, Copilot CLI, Cline and Antigravity project files, Grok's project allow rules, DeepSeek Harness and a person's own agent, one slice each, and each tried with a real sign-in (item 184, the ... |
| 258 | OpenCode, Grok and Gemini still start a fresh terminal view when switching (`docs/decisions/258-start-sessions.md`) |
| 265 | multi-pick questions and multi-question interviews (the window shows them as words; main's card answers them) |
| 271 | a browser spec (the rest merged as 271b) |
| 271c | a webhook address made for a deleted or renamed workflow stays listed for the person to stop, as 271d.) |
| 272b | telling a harmless ask from a risky one by Kit's verdict |
| 281 | the picture-and-measure pass in a real window, in light and dark (the type floor, the switch and the progress bar are done in 281b) |
| 287 | lists for grep, rg, ag, sort, jq and yq and for the commands that go alone only at the higher levels; tree and fd, not installed here, take no option; Claude Code's "ultracode" keyword in a typed ... |
| 293 | Kit asking for a secret mid-turn and "Move it out" for a key found in the code (each its own design: a new block and card, a value that reaches a command but not Kit's context); bringing the chat ... |
| 299c | the lead restarts the queue so it runs the merged `pipeline-q.sh` |
| 300b | the web's own sample data (Baan Mali, Thai candle messages) and the Code page's sample project (`docs/decisions/300b-general-words-rest.md`) |
| 300c | the shop templates' catalog (`packages/shop-templates`), the Rust fixtures, the helper-access labels ("See sales") (`docs/decisions/300c-general-samples.md`) |
| 310b | the first-launch ChatGPT step of row 311 |
| 311 | the first-launch ChatGPT import step waits for 310 |
| 311b | opening a found chat does not scroll to the message that matched (311c) |
| 331f | the phone's share sheet, which stays in 331d; its row-menu entry is 331g |
| 348b | wiring debounced results and scope chips into the Search overlay (Screen 6) is not done here and stays with 340 (`docs/decisions/348b-mac-search.md`). |
