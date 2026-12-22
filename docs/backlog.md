# Backlog

Everything left in [`plan.md`](plan.md), grouped by what it waits on. This file is written by
`.claude/skills/lead-merge/scripts/backlog.py`: edit and mark the plan, then run the script, never this file by hand.
An item's row in the plan and the design document it names are its spec; `docs/briefs/` holds the lead's brief for
an item in flight. Each item is also a GitHub issue titled `[id]`, labelled `backlog: ...` and `area: ...`, on the
project [Manut AI backlog](https://github.com/orgs/mygogocash/projects/20), kept in step by `github-backlog.py`.

In flight 9, ready to build 26, waiting on another item 6, waiting on the owner 26, later 23, parked 4.

## In flight (9)

Started on a branch and not merged; the lead reviews each before it merges.

| Item | Branch | What | Model |
| --- | --- | --- | --- |
| 362 | `fix/needs-you-states` | Needs you's states (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/approvals.md`): a skeleton, "Couldn't load what's waiting" with Try again, grouping over 20 ... | Sonnet |
| 365 | `feat/routines-states` | Routines as `flows/more.md` draws them (`docs/decisions/2026-12-10-redesign-audit.md`): an opened routine's last 10 runs (the API keeps 30); Waiting for you, Paused with ... | Sonnet |
| 366 | `feat/rename-chat` | Rename a chat (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/chat.md`, the chat row): Rename in place and F2 where the menu greys "Not available yet", and a ... | Sonnet |
| 367 | `feat/diff-file-column` | The diff as an editor's (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/code.md`, Read the diff): a file column with M, A and D marks in the Diff tab, and added ... | Sonnet |
| 369 | `fix/weblinks-truth` | Web links say what is true (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/weblinks.md`): the delete page's 24 hours and "The Manut AI team asked" where the link ... | Sonnet |
| 372 | `feat/simple-owner-preview` | An owner's preview in the Simple view (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/code.md`, Ready for you): the Simple view draws no preview, so an owner can ... | Sonnet |
| 376 | `chore/lead-tools-376` | The lead's own tools after 14 Dec: the opening of `.claude/skills/lead-merge/SKILL.md` still says alpha goes to main when the owner decides, where the Promote alpha ... | Sonnet |
| 377 | `fix/signout-clears-drafts` | Signing out on purpose clears what is half done on that computer (the owner, 15 Dec 2026, `docs/decisions/2026-12-15-owner-answers.md`; CodeRabbit's major point on ... | Opus |
| 379 | `docs/align-offline-approvals` | Two documents corrected to what the product does (the owner, 15 Dec 2026, `docs/decisions/2026-12-15-owner-answers.md`; both found by the cross-check of the UX roadmap's ... | Sonnet |

## Ready to build (26)

Everything each depends on is done, and nothing waits on the owner.

| Item | What | Model |
| --- | --- | --- |
| 109d | Webhook leftovers from row 109: a webhook-only mode and handling redelivery more than a day after a pull request opened, with signature and replay tests. Lane C. Size S | Opus |
| 163q | Second-window Look first focus (left by 163e): clicking Look first focuses the window holding the waiting question or ask. Lane G. Size S | Sonnet |
| 203b | Restore missing escape text in `secrets.test.ts` comment and `docs/decisions/203-*.md` (left by 203). Lane G. Size S | Sonnet |
| 205g | Carry a lane's stderr secret-masking scanner across a terminal daemon handover (left by 205f; the >8 ms tail rule stays with the owner). Lane C. Size M | Opus |
| 221l | What 221k left (`docs/decisions/221k-window-helper-turns.md`): the window's Stop for a kept lane's running turn, which has no turn number to stop it by, so Stop there ... | Opus |
| 237y | The canvas fixes 237d found (`docs/decisions/237d-canvas-rest.md`, "Canvas fixes"; standing permission 3; the lead, or a helper given the canvas, each board backed up ... | Sonnet |
| 247c | One trace row per model call on a lane's trace (left by 247b; baht display for coding agent tokens waits on the owner). Lane G. Size S | Sonnet |
| 258d | Preserve session context when switching OpenCode, Grok and Gemini between chat and terminal instead of starting a fresh terminal view (left by 258). Lane G. Size M | Sonnet |
| 263c | Card for ACP registry entries needing environment variables, stored through item 293's keychain vault (left by 263b). Lane C. Size M | Opus |
| 265b | Multi-pick questions and multi-question interviews in the second window (left by 265). Lane G. Size S | Sonnet |
| 272c | Distinguish harmless asks from risky ones by Kit's verdict in workflow runs (left by 272b). Lane C. Size M | Opus |
| 287b | Command option allow-lists for `grep`, `rg`, `ag`, `sort`, `jq`, `yq` and higher-level commands (left by 287). Lane C. Size M | Opus |
| 293c | Extend "Move it out" to Go, `.env` and JSON files (and multiple keys at once), and pass kept secrets to non-preview commands (left by 293b). Lane C. Size M | Opus |
| 300e | Clean up remaining old sample ids (`shop_baanmali`, `pilot:baan-mali`), git-host test URLs, API/packages tests and Rust fixtures (left by 300d). Lane G. Size M | Sonnet |
| 359b | What 359 left (`docs/decisions/359-team-pages.md`): the connected app's invite field refuses the owner's own address, which needs the API to keep the owner's verified ... | Opus |
| 360b | What 360 left (`docs/decisions/360-activity-story.md`): the job's stage reads an action whose outcome is not known as failed (`actionStage`), where Activity now says ... | Opus |
| 361b | What 361 left (`docs/decisions/361-drafts-by-workspace.md`): the limits that file lists, what the lead found at the merge gate, and the five minor points of CodeRabbit's ... | Sonnet |
| 363 | The approval card's honest states (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/approvals.md`, Answer and Ends): Sending… and Still sending after 10 seconds; a ... | Opus |
| 364b | What 364 left (`docs/decisions/364-memory-no-secrets.md`): a password of several plain words written without quotes is kept, because it reads as a sentence ("Wifi ... | Opus |
| 368 | Delete a chat with Undo (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/chat.md`): an 8-second Undo, and a running turn asked to stop first. Size M | Opus |
| 370 | Sign out and sign in as `flows/account.md` draws them (`docs/decisions/2026-12-10-redesign-audit.md`): Sign out asks "Sign out, or Stay" and says Kit's builds on this ... | Sonnet |
| 371 | The workspace's name and switcher (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/account.md`): the name typed at first run reaches the workspace, not this Mac ... | Sonnet |
| 373 | A removed member's asks end (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/approvals.md`, Ends): the API leaves a removed member's pending asks open ... | Opus |
| 374 | Night replies (`docs/decisions/2026-12-10-redesign-audit.md`; `flows/more.md:345-365`): a window across midnight may be up to 23 hours 59 where the spec allows 12 ... | Opus |
| 375 | A send during a workspace switch (found at the merge gate of #1096, 15 Dec): a message with files goes out after its files are checked, which is later than Send was ... | Opus |
| 378 | The team stops using a fact kept before item 364 that looks like it holds a password or PIN, a card number or a full Thai ID number (the owner, 15 Dec 2026 ... | Opus |

## Waiting on another item (6)

| Item | What | Waits for | Model |
| --- | --- | --- | --- |
| 233b | Project-file guards for Kimi Code, Copilot CLI, Cline, Antigravity, Grok allow rules, DeepSeek Harness and custom agents (left by 233; real sign-ins wait on 184). Lane ... | 184 | Opus |
| 264 | Grok, OpenCode and pi beside the others (rows 101d, 106b): use outside Manut AI read for each (Grok's fields once real files show whether they are per turn or running ... | 184 | Sonnet |
| 279 | Manut AI's MCP server past threads (`docs/paradev-parity.md:200`, row 103): tools for terminals, tasks and hosts, each held to the same asks as the app's own buttons. ... | 285 | Opus |
| 331i | The phone app opening a chat link (what 331b left, `docs/decisions/331b-chat-link.md`): the iPhone app handles `/open/chat/<workspace>/<chat>` universal links and shows ... | 243, 331e | Sonnet |
| 341h | Apple sign-in on the phone (the part of 341 left over): the phone's sign-in card (`packages/mobile-ui/src/cloud/CloudAccount.tsx`) takes the email code only, and Apple ... | 243 | Opus |
| 350 | Mobile roadmap convergence (mobile redesign Phase 3): wire proactive Morning Brief (333) into Home Card Deck and `Manut`; load approved Thai dictionary (334) and ... | 334, 243, 244 | Opus |

## Waiting on the owner (26)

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
| 237p2 | What 237p (#860) left: on a real workspace a routine with no allowance opens no counted asks, so the allowance offer never appears there ... | the owner |
| 237z | The To review boards no row builds (237d; `docs/decisions/237d-canvas-rest.md`, its first decision): Away, Welcome back, Privacy, Pim's posts calendar, a live page's ... | the owner |
| 243 | Apple accounts and keys for the iPhone app (the owner joined the Apple Developer Program, 3 Dec): the App ID `co.gogocash.gogocode` (team `N66J8AA6TA`, shipping as the ... | the owner |
| 258c | Whether a scratch folder may be deleted from the disk (`docs/decisions/258-start-sessions.md`, 5 Dec; 258b did not decide it): today Remove from list never touches ... | the owner |
| 260c | The Codex usage meter on Settings › Accounts (row 260's last piece, `docs/decisions/260b-agent-signin-rest.md`): read Codex's limits in the shell once their shape is ... | 184 to see the shape |
| 283 | The real checks of Manut AI on more than one machine (items 108a to 108n, all switched off): an hour of the app hidden with the relay steady ... | the owner |
| 284 | Computer use on a real Mac: the owner's hands-on steps 1 to 18 (`docs/computer-use.md:355-408`), the suggested keys, and which agents get it beyond Claude Code chats ... | the owner |
| 285 | Manut AI's threads MCP server with a real MCP program (items 103a to 103d, off): the switch on, one program listed, a read and a message card answered. | the owner |
| 286 | One small round of two helpers on this Mac (`docs/several-agents.md`, 102h and 102j), and the owner's yes or no to the lead's provisional answers (row 102). | the owner |
| 288 | Three first runs only a person can make: a workflow with a real agent (77b), Open in an editor on a real Mac (107), and Design pressed in a real lane's preview (156). | the owner |
| 290 | iPhone simulator taps and keys: the computer-use permission, or Apple's private frameworks (`docs/phone-simulators.md:218-235`; row 110's "Left"). | the owner |
| 291 | The phone link's words and cost: the consent sheet's marked sentence on who runs the relay (78b), the relay's Workers Paid cost, and the Tailscale road's words (78f-2). ... | the owner |
| 292 | The coding agents' open questions, answered with real sign-ins on the owner's Mac (`docs/code-editor.md:1258`, `:1278`, `:2435`, `:2629`, `:2668-2678`, `:2749`, `:2771` ... | the owner |
| 304e | Which road Connected's Buddy chat takes (304c left it): it stays the workspace's kept conversation on `/v1/chat/messages`, or moves to the allowance's route, which drops ... | the owner |
| 305d | Turn the free cap and sign-ups on, once the owner sets the launch date and the free cap's number (the design proposes 2,000 satang, ฿20, a Bangkok month ... | the owner |
| 326b | Settings as one window, the owner's calls (#478): whether a restart from Settings comes back to the session behind it or stays as it is and says so in the confirm ... | the owner |
| 331e | Chat links need the owner (#550, #570): turn on `chatLinks` (`PUT /v1/admin/flags`) and set `WEB_ORIGIN` per environment, settle the words of use for sharing a chat and ... | the owner |
| 332b | The operator console and what the API still sends (#485): four reads the console makes still answer with customers' names and words (`GET /v1/admin/pilot/actions` ... | the owner |

## Later (23)

| Item | What |
| --- | --- |
| 78e | From the same list and not in the first version, each for the reason `docs/remote-access.md` gives: guest links, linked environments, a preview a paired phone can open ... |
| 79 | Not planned from that list: a pool of device simulators (another company's alpha service), and Jujutsu (not shipped in T3 Code either) |
| 153k | A daemon key outside the keychain, so an update between unsigned builds keeps terminals: a 0600 file, and only with a defense for threat 2 (a program a lane runs must ... |
| 187 | The cloud outpost, once the owner approves its cost (`docs/browser-control.md`). The owner, 6 Dec: not now, after the pilot (`docs/decisions/2026-12-06-owner-answers.md`) |
| 190 | The keychain's part on Windows and Linux, for the session and the sealed cache; CI has no Windows runner, so it would be built untested there (the first release is Mac ... |
| 205e | Showing keys on purpose, only if the owner wants it: an approval that shows one terminal's keys for a time. Size S |
| 210 | Containers and Linux on the Mac with Colima (the owner, 2 Dec, on OrbStack, which needs a paid licence for a business: "skip it maybe if u need to use docker let's use ... |
| 211b | Enable `no-unnecessary-type-assertion` in `.oxlintrc.json` and clean up the ~968 unnecessary casts across the workspace (left by 211). Lane G. Size M |
| 218 | The session list in the core (item 207): the records `sessions.ts` keeps (agent, folder, account, mode, model, conversation id, lane, status, the kept flag) held and ... |
| 219 | A turn's end in the core (item 207): the steer queue (held messages sent one per turn), the trigger of a turn's Rewind point (`turn_files.rs` is Rust already) and the ... |
| 234c | Checking 234b's holes on a Mac that has the tools: podman, nerdctl, OpenTofu, git-annex, OpenCode 2.3.0 and `help.format=html` were not installed where 234b was built ... |
| 237g | Customize's third tab, Budget and plan (the canvas's Brain.dc.html and Connections.dc.html top bar; `src/pages/CustomizePage.tsx:530-531`): the shop's plan and its AI ... |
| 237h | The People board's LINE and sending pieces (`docs/people.md:283-289`): an invite sent for the owner by LINE or email (today the owner sends the link), an invite made for ... |
| 237ya | The Thai canvas boards (237d, "Canvas fixes", item 25): MainTH and ApprovalsTH redrawn as 237c's Main and Approvals, with item 1 of "Canvas fixes" (item 323's side menu) ... |
| 239b | "Nothing expires while the team is paused" as the canvas draws it (#384): a request keeps its own expiry today. Holding expiry changes `packages/approval-core`'s rule ... |
| 244 | Android from the same Tauri code (the owner, 3 Dec: iPhone first; 4 Dec: not a priority yet): Tauri 2's Android target with the same pages and channel, and an ongoing ... |
| 270b | What keeps running, the rest (#377): list commands an agent runs other than by `sh -c` (OpenCode, the ACP agents), keep a long-lived agent `sh -c` and a shell ... |
| 289 | The outpost's supervised trial on a real site (`officeExternalWrites`; `docs/browser-control.md`, "Next slices" 1). The owner, 6 Dec: not now, after the pilot ... |
| 294 | (the owner, 4 Dec 2026: Windows and Android are not a priority yet, so this waits until the owner asks for Windows) A Windows machine, or a Windows runner in CI, for the ... |
| 304g | The model menu 304d left (`docs/decisions/304d-buddy-stream-shell.md`, its first row; CodeRabbit on #1030): a menu of the allowance's models in Settings, built only once ... |
| 326c | The fourth text size, Largest at 125% (#547): decision 326 chose three sizes and made the fourth its own item. Size S |
| 334 | The Thai dictionary for the app, from `docs/design/redesign/flows/words.html` after the owner's read as a Thai speaker (redesign). |
| 339c | Remove on a chat in More (339b, `docs/decisions/339b-drawer-chat-remove.md`): 339b shipped removal in the mobile drawer only, because More has no chat list. Draw the ... |

## Parked by the owner (4)

| Item | What |
| --- | --- |
| 64 | Sign in with Apple's precondition (`docs/turning-on.md`): Apple sessions (`apple:`) refused on the lifted routes a person outside any shop does not need, as email ... |
| 65 | A Thai dictionary for the desktop (`th`), wired in as the fifth language with English for every word not yet written, checked by the dictionaries' own tests, so the ... |
| 188 | LINE: the owner cards and the morning brief on `feat/owner-line-cards` (not reviewed or merged), and the dry run on dev with a test LINE Official Account ... |
| 189 | Payments: the owner's billing page and anything new about payments, slips or refunds. Parked by the owner, 23 Nov |

## Checks left on merged items (30)

What a merged row says was not verified or is left, usually a real device, account or signed build.

| Item | Left |
| --- | --- |
| 78d | the owner's try on an iPhone (`docs/remote-access.md`, step 10) |
| 108e | a real pairing, relay and sheet; a Secure Enclave key once builds are signed |
| 108f | the browser's terminal (the owner's yes to `@xterm/xterm` in apps/web), a real shell from afar |
| 108h | a real update and a real pairing from afar |
| 108i | a real second Mac, the relay at 256 MiB, the browser page's screen |
| 109 | a webhook-only mode, and a redelivery more than a day after a pull request opened |
| 110 | another machine's simulators on the desktop, and iPhone taps |
| 163e | a question's answer from a window, Look first focusing it |
| 203 | a comment in `secrets.test.ts` and two sentences of its decisions file lost their escape text |
| 205f | a tail drawn more than 8 ms before its head (the owner: mask text that only looks like a key's tail?), hyperlinks, blink and strike-through on the alternate screen (vt100 keeps none), a lane's stderr ... |
| 206c | the roads, the API origin and the simulator acts (row 206d) |
| 211 | `no-unnecessary-type-assertion` (968 casts) |
| 233 | Kimi Code, Copilot CLI, Cline and Antigravity project files, Grok's project allow rules, DeepSeek Harness and a person's own agent, one slice each, and each tried with a real sign-in (item 184, the ... |
| 247b | the Answer, Used and Steps tabs (the chat-first redesign draws none, and nothing reports "Used"), one trace row per model call, and whether a coding agent's tokens are ever shown as baht (the owner's) |
| 258 | OpenCode, Grok and Gemini still start a fresh terminal view when switching (`docs/decisions/258-start-sessions.md`) |
| 263b | the card for registry entries that need an environment variable (waits on row 293, where secrets live), and a real run of a registry agent or of Antigravity's level switch (sends real messages; the ... |
| 265 | multi-pick questions and multi-question interviews (the window shows them as words; main's card answers them) |
| 271c | a webhook address made for a deleted or renamed workflow stays listed for the person to stop, done as 271d.) |
| 272b | telling a harmless ask from a risky one by Kit's verdict |
| 281 | the picture-and-measure pass in a real window, in light and dark (the type floor, the switch and the progress bar are done in 281b) |
| 287 | lists for grep, rg, ag, sort, jq and yq and for the commands that go alone only at the higher levels; tree and fd, not installed here, take no option; Claude Code's "ultracode" keyword in a typed ... |
| 293 | Kit asking for a secret mid-turn and "Move it out" for a key found in the code (each its own design: a new block and card, a value that reaches a command but not Kit's context); bringing the chat ... |
| 293b | moving a key out of other kinds of file (Go, `.env`, JSON) or several at once; a kept secret for commands other than the preview; a real keychain and a real agent's change tried on the owner's Mac ... |
| 299c | the lead restarts the queue so it runs the merged `pipeline-q.sh` |
| 300b | the web's own sample data (Baan Mali, Thai candle messages) and the Code page's sample project (`docs/decisions/300b-general-words-rest.md`) |
| 300c | the shop templates' catalog (`packages/shop-templates`), the Rust fixtures, the helper-access labels ("See sales") (`docs/decisions/300c-general-samples.md`) |
| 300d | ids (`shop_baanmali`, `pilot:baan-mali`), git-host test URLs, the API's and packages' tests, the Rust fixtures (`docs/decisions/300d-samples-leftovers.md`) |
| 311b | opening a found chat does not scroll to the message that matched (311c) |
| 361 | what a deliberate sign-out clears (377), which workspace a send made during a switch reaches (375), and the rest in 361b |
| 364 | facts kept before this that look private (378), and the rest in 364b |
