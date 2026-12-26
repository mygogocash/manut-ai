# Desktop feature coverage (item 220)

What the desktop app promises, whether the code has it, and what is left to build, written on 3 Dec 2026 for the lead
after the owner's word that day: "please continue development for other features until cover all desktop feature".
Nothing here changes the plan. The rows proposed at the end are for the lead to copy, change or drop.

## Sources and method

- **Promises.** Every desktop row of `docs/plan.md`, whatever its state, with `docs/backlog.md`; `README.md`'s feature
  list and `apps/desktop/README.md`; and the documents that promise desktop behaviour: `docs/t3code-parity.md`,
  `docs/paradev-parity.md`, `docs/paradev-ux.md`, `docs/code-editor.md`, `docs/several-agents.md`,
  `docs/mcp-threads.md`, `docs/computer-use.md`, `docs/browser-control.md` (this Mac as the shop's outpost),
  `docs/multi-machine.md`, `docs/phone-simulators.md`, `docs/remote-access.md`, `docs/second-window.md` and
  `docs/second-window-checks.md`, `docs/terminal-daemon.md`, `docs/runtime-adapter.md`, `docs/connected-chat.md`,
  `docs/several-shops.md`, `docs/people.md`, `docs/sign-in-options.md`, `docs/connectors.md`, `docs/turning-on.md`,
  `docs/owner-setup.md`, `docs/releasing.md`, `docs/app-store.md`, `docs/backlog-notes.md`, `docs/keys.md`,
  `docs/motion.md`, `docs/sounds.md`, `docs/voice.md` and `docs/design-audit.md`. `docs/model-gateway.md`,
  `docs/cloud-routine.md` and `docs/gortex.md` promise nothing of the desktop app.
- **States.** Each one was checked in the code by a search for the feature's command, page, setting, words or test, and
  the file is named. The code is alpha as this branch started from it (`e4e9dbaa`, 3 Dec), and the line numbers were
  checked again against alpha's `20822654` when it was merged in; the rows alpha gained that day (195 merged; 220 and
  240 to 245 added) are counted as the plan now has them.
- **Paths.** A path is under `apps/desktop/` unless it starts with `docs/`, `apps/`, `packages/`, `.github/` or is a root
  file such as `README.md`.
- **Not read: the design canvas** (https://claude.ai/artifact/Qd8PtNKK48ji7cFU4SpTsG). It is a claude.ai artifact that
  a helper cannot read from its worktree, so nothing below comes from it except where the code or a document quotes it.
  Comparing its boards with this list is one of the proposed rows. Row 237 (4 Dec) compared the boards the documents
  and the code quote and added plan rows 237a to 237h (`docs/decisions/237-canvas-audit.md`); the boards no document
  quotes are row 237d's. Its two finds here were the job page and the activity log; row 237a (4 Dec) added the job page's three answers to "not yet" under Sessions and history, and the activity log is not in the tables yet.
  Row 237d (7 Dec) read every board with the canvas open, against these tables, the code and the chat-first redesign:
  its gaps are plan rows 237l to 237x, the canvas's own fixes are row 237y and the To review boards no row builds are
  the owner's row 237z (`docs/decisions/237d-canvas-rest.md`). The tables' counts are not changed, as row 237 left them.

## How to read it

| State | Means |
| --- | --- |
| done | Merged and reachable in the app, with its row. |
| partly | Built, with part of the promise not built; "Left" says what, in one sentence. A row still in flight counts here. |
| missing | Promised and not built, and no row covers it. |
| owner | Built, or ready to build, and waiting on the owner: a switch, a secret, an account, a decision or a check on a real Mac. The row is named, or the proposed owner row when no row tracks it. |
| later | Left for later on purpose (by a document, a row or the owner), or parked by the owner, with the reason. |

A feature here is about one plan row or one promise of a document. A row that was split into slices is one feature,
unless a slice left something. A security review's fix is not a feature: it is evidence under the feature it hardens.

The Row column names the plan row; "proposed N" names the row at the end of this document that would close the
gap, or the owner row that collects the check or decision.

## Counts

485 of the 746 features are done, 47 partly, 73 missing, 63 wait on the owner and 78 are left for later.

| Area | done | partly | missing | owner | later | All |
| --- | --- | --- | --- | --- | --- | --- |
| Chat and Buddy | 41 | 5 | 2 | 4 | 7 | 59 |
| Agents and lanes | 68 | 17 | 15 | 19 | 15 | 134 |
| The code editor and source control | 83 | 4 | 7 | 4 | 10 | 108 |
| Terminals | 24 | 1 | 2 | 2 | 10 | 39 |
| Sessions and history | 112 | 9 | 15 | 3 | 9 | 148 |
| Settings and keys | 81 | 5 | 4 | 4 | 5 | 99 |
| The second window | 0 | 1 | 2 | 2 | 2 | 7 |
| Other machines and the phone | 10 | 2 | 8 | 8 | 7 | 35 |
| Previews and simulators | 28 | 0 | 5 | 5 | 7 | 45 |
| Workflows and webhooks | 16 | 1 | 7 | 2 | 2 | 28 |
| Updates and release | 7 | 1 | 0 | 5 | 0 | 13 |
| Accounts and shops | 9 | 1 | 6 | 4 | 3 | 23 |
| Accessibility and languages | 6 | 0 | 0 | 1 | 1 | 8 |
| **All** | **485** | **47** | **73** | **63** | **78** | **746** |

## Where documents disagree

Places where a document and the code, or two documents, say different things. The code was taken as the truth for the
states below; item 236 settled each one, as the note at the end of each says (the plan's own rows 18, 33, 102l-3 and 152 are the lead's, and their new words are in `docs/decisions/236-docs-to-code.md`).

- `README.md:139` says there is no licence file yet; `LICENSE` (MIT, "Copyright (c) 2026 Manut AI") came with row 111a. Settled in `7c0d83ee`.
- `README.md:38` lists pi among the agents Kit drives; row 170 (`docs/plan.md:367`) has the app start pi and OmO nowhere
  until an asking path exists. A person may still type `pi` in a shell. Settled in `7c0d83ee`.
- `README.md:39` calls LINE, PromptPay and Thai baht home turf; LINE (188) and payments (189) are parked, and Thai is not
  one of the app's languages (65, parked). Baht formatting is built. Settled in `7c0d83ee`.
- `apps/desktop/README.md:35` and `:42-44` call Connected read-only ("Connected only reads"); rows 20 and 46 gave it the
  owner's everyday writes, and routines' writes. `:43-44` also says "do not ship this build to an owner", while the pilot
  of 7 Dec signs owners in by email (`docs/turning-on.md:37`). Settled in `c80d89f7`.
- `apps/desktop/README.md:64-66` says the updater was removed and `UPDATER_ENABLED` is false; it is true
  (`src/sidebar/updater.ts:48`), with the key and feed in `tauri.conf.json:89-91` (row 63). Settled in `c80d89f7`.
- `apps/desktop/README.md:172-173` says there is no signing identity, notarisation or release workflow;
  `.github/workflows/release-desktop.yml` signs and notarises when the secrets are there (rows 63, 141). `:177` counts
  about 270 spec files (there are 279), and `:181` says Rust tests were not run (CI runs them on Linux and macOS). Settled in `c80d89f7`.
- `docs/t3code-parity.md`'s "Today" column predates what was built: `:36-38` (Linux and Windows builds are in the release
  draft, 111b and 111c; a nightly channel exists, 111d), `:56` and `:58` (several agents, 102), `:60` (the threads MCP
  server, 103), `:68-72`, `:74-78` and `:80-81` (other machines, 108a to 108n and 78f-2: a server mode, a machine
for a thread, the Tailscale road, a terminal from a machine, Update all, permissions for each connection, moving a
project, pictures of a preview), and `:126` (Report a problem, 105). `:73` is still true, and `:79` is now only partly true, because item 107 opens a folder or a file in an editor on this Mac. Settled in `9561b619`.
- `docs/plan.md:109` (row 33) says the first run's connected path asks for an email and its code; the first run has no
  sign-in (`src/onboarding/Onboarding.tsx:8-9`, the Welcome's "Signing in comes later"), `docs/sign-in-options.md:65-67`
  agrees with the code, and the email screen is drawn only by `src/settings/DeveloperPage.tsx`. Words for the lead in `94df6d7f` (`docs/decisions/236-docs-to-code.md`); the plan row is the lead's to edit.
- `docs/backlog.md:97` lists 102l-3's checks as left, which row 102l-5 fixed (`docs/plan.md:224`). The backlog is
  written from the plan by a script, so the plan row's words are where to fix it. Words for the lead in `94df6d7f`; the backlog line is 162 after later merges.
- `docs/releasing.md:71`, `:79` and `:178` have the nightly build `pilot/week-1`; since row 195 (merged 3 Dec) it builds
  alpha (`.github/workflows/nightly-desktop.yml`, `BRANCH: alpha`). Settled in `3b672799`; a schedule still runs `main`'s copy, which reads `pilot/week-1` until the first release pull request.
- `docs/remote-access.md:38-41` lists sending messages among what the first version left out; 108c sends at the Work
  level and 108j opened a desktop-only local road, so that list is older than item 108. Settled in `d168b289`.
- The canvas and the app differ on purpose in three places the code records: Needs you has no Approve (row 85g,
  `docs/plan.md:179`: "the board and the promise disagreed", and the promise won); the first run's Welcome draws LINE,
  Google and email sign-in, and its channel step draws Connect buttons, which the app replaces with words
  (`src/onboarding/Onboarding.tsx:6-13`); and the canvas offers Thai beside English (same file, `:13`). Recorded in `94df6d7f` as on purpose: no document changes, and the canvas is row 237's.
- `docs/paradev-parity.md` says more is built than its rows built, in six places: `:87` says the sidebar has pin and
  drag to reorder, and there is no drag code in `src/sidebar` or `src/code` (pin is built); `:128` says an agent in a
  terminal never needs you, while row 152 gives Claude Code's terminal sessions Needs you through its hooks; `:151`
  and `:169` put opening a file at a diff line and a file tree under row 149, which built a flat list from
  `git ls-files` and an editor open from the Files list only; `:174` puts compare and auto save under row 165, which
  names editing, saving, the banner and file operations; `:203` says issues come from GitHub and Linear, while
  `src/tasks/types.ts:12-15` offers GitHub and GitLab and says why Linear waits; and `:212` says no host is left running
  on a server or a Mac with no window, while row 108a built one (its real hour not yet run). Settled in `719b4d83`; `src/sessions` does have drag, for a terminal folder's header.
- `docs/paradev-ux.md:193-194` puts the open lane's editor, the pane's chips and Put up for review in the palette; the
  palette's lane group has the editor row only (`src/palette/groups.ts:28`). Settled in `61bbaf45`.
- `docs/motion.md:75` says no budget pill exists yet; `docs/design-audit.md:57-58` and `src/sidebar/Sidebar.tsx:293`
  have `BudgetPill`, drawn only when a runtime reports numbers, which none does yet. Settled in `61bbaf45`.
- `docs/design-audit.md:15` says nothing is under 12px; 196 declarations of 10 to 11.5px remain in 31 stylesheets
  outside Settings (row 85h raised Settings' only). Settled in `61bbaf45`.
- `docs/code-editor.md:72` says the Artifacts page is empty; row 83 (`docs/plan.md:169`) built its list of links with
  copy and remove, switched off. Settled in `765fab24`.
- Row 18 (`docs/plan.md:98`) lists "secrets to the vault" among the states built that need nothing from the owner;
  `docs/code-editor.md:124` and `:166` list the vault as missing and the owner's, and `:3385` puts real secrets under
  "Left for later (no owner needed)" (`:3302`) while saying that they need the owner. Settled in `765fab24` for `docs/code-editor.md`, whose heading no longer says no owner is needed; the plan row's words for the lead are in `94df6d7f`.
- `docs/code-editor.md:134` says the lane does not show a pull request's checks; `:24` says the row names them beside
  Merge. The row shows a count of them (`src/code/LaneStep.tsx:78`), not each check by name. Settled in `765fab24`.
- `docs/code-editor.md:144` marks MCP servers for an added Claude Code account as built (item 72); row 72
  (`docs/plan.md:148`) says that part is still open. Settled in `765fab24`.
- `docs/code-editor.md:22` marks "Checked: 14 tests passed" as one tag built; `:157-159` say it is partly built (a tag,
  and the count in the line under the row). Settled in `765fab24`.
- `docs/code-editor.md:684-685` says Grok's "Not signed in" follows the bridge's state; `src/sessions/signedOut.ts:5`
  reads whether the account's own folder holds Grok's `auth.json`. Settled in `765fab24`.
- `docs/code-editor.md:2529` and `:3316` list Grok's added accounts as left; row 101d (`docs/plan.md:204`) merged
  several accounts for Grok and pi on 27 Nov, not tried with a real sign-in. Settled in `765fab24`.
- Row 152 waits for Codex's terminal Needs you "once its own documentation is read"; `docs/code-editor.md:3491-3492`
  records that Codex documents no idle notification, so there is nothing to read it from yet. Words for the lead in `94df6d7f`; `docs/code-editor.md` was right and is unchanged.

## Features by area

### Chat and Buddy

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| An agent asking to share a file | missing | row 83 ("Open"), `src/runtime/artifactAsks.ts:9-10` | `askToShare` has one caller, `src/pages/ArtifactsPage.tsx:418` | proposed 246 |  |
| Connected chat: steer, stop, answer a question, change the model, attach a file | partly | `docs/runtime-adapter.md:166`, `:537` | `src/runtime/http/questions.ts` and `host.ts` `answerQuestion` (answering a question); the rest answer `not_yet` in `src/runtime/http/host.ts` | 238a; proposed 238 | answering Buddy's first-week questions is built (238a); steer, stop, the model and attaching a file each need an API route first, designed in `docs/connected-writes.md` (item 238), rows 238d to 238g, 238i and 238j |
| The chat header's Answer, Used and Steps tabs and its cost line | partly | row 85f ("Not built") | `CostLine` in `src/chat/parts/Header.tsx`, from `turn.end`'s `usage` (`src/state/usage.ts`) | 85f; 247; 247b | the cost line is built (247): Connected's cost and the coding agents' tokens since the chat was opened. The tabs are not built (247b): the chat-first redesign draws none, and "Used" needs a field no runtime reports (`docs/decisions/247b-leftovers.md`) |
| "Your Claude Code plan" named in the composer | partly | `docs/code-editor.md:27` | `src/sessions/SessionView.tsx` (SessionModel:789); `src/chat/box/ModelMenu.tsx` | proposed 252 | Name the developer's own plan in the box beside the model and effort. |
| Pause everyone with one button | partly | `README.md:53`, `docs/runtime-adapter.md:539-543` | `src/pages/pause.ts`, `src/runtime/http/shop.ts` | 20; proposed 239 | on Connected it holds routines only: a running job finishes, and the canvas's "stop at the next safe point" needs a way in the API (`docs/runtime-adapter.md:1316-1317`), which is row 238e (`docs/connected-writes.md`, "Row 239") |
| Reuse an earlier prompt from a history | partly | `docs/paradev-parity.md:85` | `src/chat/parts/promptHistory.ts` | 95; proposed 248 | One prompt history across chats. |
| The chat box for Buddy and Kit | partly | row 80 | `src/chat/` | 80; proposed 248 | Home's ask box is unchanged, and Buddy's choices last only until the app closes (row 80's left) |
| Artifacts shared by a link, asked first every time | owner | row 83 | `src/pages/ArtifactsPage.tsx`, `src/runtime/artifactAsks.ts` | 83 | the `artifactLinks` switch, `ARTIFACT_ORIGIN` and the Mac's switch (`docs/turning-on.md`) |
| Buddy's chat on the owner's session (Connected) | owner | `docs/connected-chat.md` | `buddyChat` switch, `src/runtime/http/` | 102l-1 to 102l-6; 102l-4 in flight | the owner adds the Anthropic key for dev (`docs/owner-setup.md`, step 4; capped at $100 a month and ฿3,500 a shop), then 102l-4 turns Buddy on in dev |
| Skills shared and installed by a link | owner | row 84 | `src/settings/mcp/InstallSkills.tsx`, `src-tauri/src/skill_links.rs` | 84 | the `skillLinks` switch |
| Voice on a real Mac: the hands-on steps (Settings › Voice, English and Thai words, voice mode, an approval card stopping the reading, the one-minute stop, the permission off, an unsigned update) | owner | `docs/voice.md:137-155` | `src/voice/`, `src-tauri/src/voice.rs` | 81 | a person runs the nine steps on the built app; the Thai words and the Thai voice need the owner's ear |
| A summary by a model for another chat's context | later | `docs/code-editor.md:3296` | `src/chat/box/threadContext.ts` (buildContext builds with no model) | 96 | A model run feeding First message and Last answer |
| Buddy starting the team's work from a chat | later | `docs/connected-chat.md:271-281` (question 4) | none | none | a card through approval-core, left for a later item |
| Buddy's chat shows no suggestion | later | `docs/code-editor.md:1279` | unchecked | none |  |
| Fast mode and Ultracode | later | `docs/code-editor.md:27` | none found (by design) | none | The docs wait until an agent reports a fast mode; no reason is given for Ultracode. |
| LINE, PromptPay and Thai baht as home turf | later | `README.md:39` | `packages/promptpay`, `packages/format` | 188, 189 | LINE and payments are parked; baht formatting is built |
| Mention a teammate in a coding session's box | later | `docs/code-editor.md:26` | none found (by design) | none | The docs rule it out: a coding agent knows no team. |
| Paradev's ping on needs input and failed dots | later | `docs/paradev-ux.md:93` | none found (`src/theme/motion.css` loops only for work) | 167b |  |
| "Ultrathink this message" in a Claude Code chat's effort card | done | `docs/code-editor.md:27` | `src/chat/box/ultrathink.ts` | 132 |  |
| A card before audio leaves the Mac (Thai goes through Apple) | done | `docs/voice.md:27-29` | `src/chat/box/Voice.tsx`, `src/voice/voice.ts` (`decide`), `src-tauri/src/voice.rs` (`may_listen`) | 81 |  |
| A model writes a chat's title after a turn ends | done | `docs/code-editor.md:1248` | `src/sessions/titleWords.ts`; `src/sessions/sessions.ts` writeTitle rewriteTitle:2773 | 96 |  |
| A note on a selection becomes a chip above the box (Cmd+Shift+N) | done | `docs/code-editor.md:3270` | `src/chat/box/SelectionNote.tsx` (isNoteKey); `src/chat/box/carry.ts` (CARRY_KEY); `src/chat/box/quote.ts` (QUOTE_MAX) | 97 |  |
| A note on selected diff lines carries file and line range | done | `docs/code-editor.md:1496` | `src/chat/activity/diffNote.ts` | 97, 146 |  |
| A status capsule for an agent at work | done | `docs/paradev-ux.md:238,` `docs/motion.md:127-149` | `src/ui/capsule.ts` (`CAPSULE_STATES`), `src/ui/StatusCapsule.tsx`, `src/ui/capsule.css`, `e2e/status-capsule.spec.ts` | 168 |  |
| A wait looks waiting: no ring turns, the face wears the Needs you look | done | `docs/paradev-ux.md:231-232,` `docs/motion.md:117-119` | `src/ui/Avatar.tsx` (`WaitingFace`), `e2e/lane-mark.spec.ts` | 167b |  |
| A waiting card shows a still amber frame, no ring or spinner | done | `docs/code-editor.md:1181` | `src/chat/parts/liveFace.ts` turnWaits:9; `src/ui/Avatar.tsx` WaitingFace:179 | 167b |  |
| An approval card shows a command whole with its line breaks and masks only keys | done | `docs/code-editor.md:286` | `packages/mask-secrets/src/index.ts` (maskCommand:402); `src/code/KitCardParts.tsx`; `src/chat/cards/Cards.slot.tsx` | 117, 121 |  |
| An approval's card: the kit's card, its main choice the one filled button, black but for the act that sends, posts or pays | done | `docs/design-audit.md:67-70` | `src/chat/cards/cards.css`, `src/chat/cards/teamAsk.ts` | 85g, 380b, 380c |  |
| An ask is never answered by voice | done | `docs/voice.md:23-26` | `src/voice/mode.ts`, `e2e/voice.spec.ts` (approval card it waits on) | 81 |  |
| Another chat's context as a chip (drag a row or Bring context from...), built without a model | done | `docs/code-editor.md:3277` | `src/chat/box/threadContext.ts` (CONTEXT_MAX); `src/chat/box/contextReader.ts`; `src/chat/box/Bring.tsx`; `e2e/thread-context.spec.ts` | 97 |  |
| Buddy and the team in one chat, each member with a job and a face | done | `README.md:53` | `src/pages/TeamPage.tsx`, `src/ui/Avatar.tsx` | 9, 85e |  |
| Buddy answers through the person's own coding agent | done | row 67 | `src-tauri/src/buddy_chat.rs` | 67 | Codex is not offered for Buddy, on purpose: its careful policy runs commands it counts safe without asking (row 67) |
| Cursor's own questions become a question card with its answers | done | `docs/code-editor.md:945` | `src-tauri/src/acp_chat.rs` (symbol unchecked) | 101a |  |
| Effort ticks and an impact when the effort slider crosses a level | done | `docs/sounds.md:14` | `src/chat/box/effort.ts` (`stopTracker`, `keyStep` call `effortTick`), `src/chat/box/EffortCard.tsx` | 131, 132 |  |
| Find in a chat (Command+F) | done | `docs/paradev-parity.md:126` | `src/chat/find/paint.ts` (CSS.highlights), `src/app/keys.ts` (`find`) | 150 |  |
| Light and dark, full themes and chat width | done | `README.md:59` | `src/theme/` | 99b |  |
| Listening through the Speech framework from the shell | done | `docs/voice.md:84-91` | `src-tauri/src/voice.rs` (`voice_status`, `voice_listen`, `voice_stop`; th-TH and en-US only) | 81 |  |
| Memory and routines on Connected | done | `docs/runtime-adapter.md` | `src/pages/memory.ts`, `src/pages/routines.ts` | 46, 70 |  |
| Messages written while the agent works wait their turn | done | `docs/paradev-parity.md:123` | `src/chat/box/LaterRows.tsx`, `src/chat/box/keys.ts` | 95 |  |
| Model and effort pickers | done | `docs/paradev-parity.md:133` | `src/chat/box/effort.ts`, `src/chat/box/EffortCard.tsx` | 132 |  |
| Needs you and the approval card from the canvas | done | `README.md:54`, row 85g | `src/pages/NeedsPage.tsx` | 85g | the board drew Approve in Needs you and the promise won (see "Where documents disagree") |
| Needs you: Kit asks a question, with Answer Kit | done | `docs/code-editor.md:68` | `src/chat/cards/Cards.slot.tsx`; `src/pages/NeedsPage.tsx`; `src/code/Lanes.tsx` | none |  |
| Practice mode with a demo team | done | `README.md:58` | `src/runtime/mock/` | early rows |  |
| Reading answers aloud with the Mac's own voices | done | `docs/voice.md:94-95` | `src/voice/engine.ts`, `src/voice/voice.ts` (`speakable`) | 81 |  |
| Report a problem | done | `README.md:57` | `src/report/`, `src-tauri/src/report_system.rs` | 105 |  |
| Row menu: Write the title again | done | `docs/code-editor.md:1250` | `src/sessions/SessionsSection.tsx` termMenuItems:1330 retitle:1334 handler:1560; `src/sessions/sessions.ts` rewriteTitle:2773 | 96 |  |
| Shop and account guard: a chat of another shop or account is refused, also through earlier shops | done | `docs/code-editor.md:3284` | `src/chat/box/carry.ts` (THROUGH_KEY) | 97, 121 |  |
| Sounds | done | row 131, `docs/sounds.md` | `src/sound/` | 131 |  |
| Subagents under their parent | done | `docs/paradev-parity.md:132` | `src/chat/parts/Timeline.tsx` | none |  |
| Suggest in the review draft fills a pull request's words | done | `docs/code-editor.md:1252` | `src/code/Review.tsx`; `src/sessions/titleWords.ts` | 96, 117 |  |
| Suggested next message in grey, Tab takes it, off by default | done | `docs/code-editor.md:1263` | `src/lib/suggest.ts` SUGGEST_KEY; `src/chat/parts/Composer.tsx`:579; `src/sessions/sessions.ts`:522; `src/settings/Settings.slot.tsx`:679 | 76 |  |
| Tell Kit what to change: the lane's composer with Add context, agent, model, approval level and Send | done | `docs/code-editor.md:26` | `src/sessions/SessionView.tsx`; `src/chat/box/AgentBox.tsx`; `src/chat/box/ApprovalMenu.tsx` | 80 |  |
| The chat reads like the board | done | row 85f | `src/chat/` | 85f |  |
| The chat reads like the board: serif answer at 17px, no bubble | done | `docs/design-audit.md:37-38` | `src/theme/tokens.css` (`--font-read`, `--thread-w` 696px), `src/theme/fonts.css` | 85f |  |
| The microphone and voice mode in the lane's composer | done | `docs/code-editor.md:26` | `src/chat/box/Voice.tsx`; `src/voice/`; `src-tauri/src/voice.rs` | 81 |  |
| The microphone puts heard words in the message box; nothing is sent by itself | done | `docs/voice.md:15-18` | `src/voice/mic.ts`, `src/chat/box/Voice.tsx` | 81 |  |
| The model chip opens the effort card with levels, model list, Reset and a slider | done | `docs/code-editor.md:27` | `src/chat/box/EffortCard.tsx`; `src/chat/box/effort.ts`; `src/chat/box/ModelMenu.tsx` | 131, 132 |  |
| Voice mode: listens, sends on a pause, reads the answer aloud | done | `docs/voice.md:19-22` | `src/voice/mode.ts` (`PAUSE_MS = 1_800`), `src/chat/box/Voice.tsx` | 81 |  |
| Voice only in the Mac app, and only in a box with the agent's controls | done | `docs/voice.md:34-35` | `src/chat/box/Voice.tsx` (`useBoxVoice` used by `src/chat/parts/Composer.tsx`) | 81 |  |

### Agents and lanes

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A push is read by what the person's own git settings make it send | done | `docs/code-editor.md:542` | `src-tauri/src/git_settings.rs` (item 234b: the push remote, `push.default` with `branch.<b>.merge`, `remote.<name>.push`, a mirror, `push.followTags`, `push.recurseSubmodules`, `push.pushOption`), read by `push` in `src/code/command/git.ts`; the reads they make run a program and the remote addresses that hold a key with it | 234b | A remote kept only in the old `.git/remotes` files is not read, so a push that names it asks. |
| A row's usage meter in Accounts without a bridge | missing | `docs/code-editor.md:918` | none found (`src/settings/accounts/AccountsPage.tsx` and `useAccounts.ts` mention usage; `src-tauri/src/claude_usage.rs` feeds the sidebar meter) | proposed 260 | Read usage in the shell for Accounts rows, as claude_usage.rs does for the sidebar. |
| A sign-in mark the app cannot read for oh-my-pi, OpenCode, DeepSeek Harness and the ACP agents | missing | `docs/code-editor.md:3352` | `src-tauri/src/accounts.rs` (fixed_args has a status step for claude and codex only; grok has Login and Version) | proposed 260 | A status command per agent in the shell's fixed list |
| ACP MCP guard cases not ruled out (a program that reads its folder by itself, unknown or copied agent CLIs, SDK-built servers) | done | `docs/code-editor.md:2568` | `src-tauri/src/acp_mcp.rs` (item 234b: `runs_the_lane` holds in a lane every stdio server but a container's, `contained`; the words' own reading is `reaches_the_lane`) | 234b | podman's and nerdctl's `run`, not checked here, are held too. |
| Antigravity's thinking level (thought_level) switch | missing | `docs/code-editor.md:953` | none found (thought_level appears only in a test fixture in `src-tauri/src/acp_chat.rs`) | proposed 263 | Add a thinking-level switch for ACP agents that report thought_level. |
| Cline: project hooks and rules | missing | `docs/code-editor.md:2682` | `src-tauri/src/acp_agents.rs:84` (no settings check) | proposed 233 | Find a switch or refuse |
| Codex plugins' servers and skills on that page, and whether Codex connected a server | missing | `docs/code-editor.md:3318` | `src-tauri/src/agent_config.rs` (Codex config.toml and skills only) | proposed 261 | Plugin readers; a connected status needs Codex to report it (doc 2586: not known) |
| Codex: a project the person trusted in Codex still starts its MCP servers and hooks | missing | `docs/code-editor.md:2676` | `src-tauri/src/agent_chat/codex.rs:148-193` sets only approval policy and sandbox; no project-layer switch | proposed 233 | A refusal or -c keys; doc says no switch leaves out the project layer |
| Copilot CLI: project settings, hooks and MCP files | missing | `docs/code-editor.md:2681` | `src-tauri/src/acp_agents.rs:83` (no settings check) | proposed 233 | Read Copilot's docs; add a check |
| DeepSeek Harness and a person's own agent: project files read | missing | `docs/code-editor.md:2689` | unchecked | proposed 233 | Per-agent reading cannot cover a person's own agent |
| Kimi Code: project MCP and permission files | missing | `docs/code-editor.md:2680` | `src-tauri/src/acp_agents.rs:82` (no settings check) | proposed 233 | Read Kimi's docs; add a check |
| Mocha and Python 3.12 summaries checked against real runs | done | `docs/code-editor.md:1478` | `src/code/__fixtures__/test-output/` (`mocha-*`, `python312-*`: mocha 12.0.3 and Python 3.12.16, run and saved as they came); `src/code/testRun.test.ts` | 250 |  |
| More reads moved onto option allow-lists (cat, ls, git, gh, docker, kubectl, terraform, helm, jq, yq) | missing | `docs/code-editor.md:469` | none found | proposed 234 | Read each program's own manual and move those reads onto option allow-lists like the checkers' KNOWN. |
| OpenCode 2.3.0 Code Mode execute and its own schedules held to asks | missing | `docs/code-editor.md:2630` | the rule probe covers shell and edits per doc 2618; code unchecked for execute | proposed 234 | Ask rules for execute and schedules |
| Other agents' project files (.gemini, opencode) copied into a lane | missing | `docs/code-editor.md:3319` | `src-tauri/src/lane_config.rs` (PROJECT_FILES: Claude Code and Codex only) | proposed 257 | Add the names; OpenCode's would be inert in app chats because project config is off |
| Qwen Code: a project's .qwen/settings.json | missing | `docs/code-editor.md:2679` | `src-tauri/src/acp_agents.rs:81` (no settings check) | proposed 233 | Read Qwen's docs and add a settings check like Cursor's; verify with a real Qwen |
| "Not signed in" on the + menu row before the first message | partly | `docs/code-editor.md:680` | `src/sessions/signedOut.ts` (agentSignedOut:30; Claude Code, Codex and Grok only); `src/sessions/SessionsSection.tsx` (agentSignedOut:486) | 68; proposed 260 | Show Not signed in for Cursor and Antigravity too, from the sign-in reads Providers already makes (item 101a). |
| Added accounts for Grok and oh-my-pi | partly | `docs/code-editor.md:3315` | `src-tauri/src/accounts.rs:164` (grok shares `AGENTS.md`, skills, commands, personas), :794 (LISTED_CLIS: claude, codex, grok) | 101d, 170; proposed 264 | Grok's MCP servers in its config.toml are not shared; oh-my-pi has no listed accounts (omp is only in ACCOUNT_CLIS:28) |
| An MCP server for workspaces, agents, terminals, tasks and hosts | partly | `docs/paradev-parity.md:200` | `src-tauri/src/threads_mcp/` (`door.rs`, `mod.rs`, `relay.rs`), `src/threadsMcp/` | 103; proposed 279 | Tools for terminals, tasks and hosts. |
| Antigravity: project hooks, MCP and project pages | partly | `docs/code-editor.md:2684` | `src-tauri/src/acp_agents.rs:86` (held to the default mode only) | 101a; proposed 233 | Project files not read; --include-default-customizations=false untested |
| Cursor: a project's .cursor/cli.json, hooks and MCP file | partly | `docs/code-editor.md:2683` | `src-tauri/src/acp_agents.rs:96-100` (CURSOR_SETTINGS: the person's approvalMode must be allowlist); modes held to agent, plan, ask | 101a; proposed 233 | Project permissions.allow, hooks and MCP file are not guarded |
| Each agent's minimum version, with the line that upgrades it | partly | `docs/paradev-parity.md:138` | `src/settings/providers/ProvidersPage.tsx` | proposed 260 | A minimum version for each agent and the line that upgrades it. |
| Grok: a project's own allow rules | partly | `docs/code-editor.md:2685` | `src-tauri/src/acp_chat.rs:346-400` (GROK_SETTINGS, 13 checks, defaultMode refused) | 101b, 184; proposed 233 | A project's [permission] allow rules and .claude permissions.allow are not guarded |
| Kit's dial for Grok: the card reads the tool, but the dial asks for every Grok call | partly | `docs/code-editor.md:982` | `src-tauri/src/acp_chat.rs` (x.ai/tool read at :1137 for the card and step) | 101b; proposed 234 | Let the dial read Grok's x.ai/tool name so a safe Grok step can go alone at the higher levels. |
| MCP servers and Skills, read from the agents' own files | partly | row 72 | `src/settings/mcp/McpSkillsPage.tsx`, `src-tauri/src/agent_config.rs` | 72; proposed 261 | reads Claude Code and Codex only; servers added with `claude mcp add` do not reach an added Claude Code account |
| Needs you for an agent in a terminal | partly | row 152, `docs/paradev-parity.md:128` | `src-tauri/src/terminal_status.rs`, `e2e/terminal-needs-you.spec.ts` | 152 | Claude Code only: Codex documents prompt, tool, permission and stop hooks but no idle notification (`docs/code-editor.md:3491-3492`), and Windows and AppImage terminals keep the relay's limit |
| Quota meters for each account | partly | `docs/paradev-parity.md:135` | `src/sidebar/usageFormat.ts`, `src-tauri/src/claude_usage.rs`, `src/sidebar/Usage.tsx` | proposed 260 | Meters for the other agents, which show no record. |
| Several accounts for Grok and pi | partly | row 101d | `src-tauri/src/accounts.rs` | 101d; proposed 264 | no usage reader for either; not tried with a real sign-in (184) |
| Test results read for agents other than Claude Code and Codex | partly | `docs/code-editor.md:1375` | `src-tauri/src/agent_chat/pi.rs` (`tool_execution_end`), `src-tauri/src/acp_chat.rs` (`tool_call_update`, `call_output`) and `agent_chat/subagents.rs` (`command_end`) hand on a command, its output tail and `declined`; `src-tauri/src/dsh_chat.rs`:119 (a tool end with none) | 250 | DeepSeek Harness's tool ends carry no command or output, so its test runs are Not confirmed. |
| The ACP registry's agents on Settings › Providers | partly | row 101c, `docs/t3code-parity.md:47` | `src-tauri/src/acp_registry.rs` | 101c; 263; 263c | entries that need environment variables are offered with a card that keeps each value in the keychain (263c); a real run of a registry agent has not been tried |
| Titles and words by a model | partly | row 96 | `src-tauri/src/title_run.rs` | 96; proposed 262 | Claude Code only; commit messages not done |
| Use outside Manut AI | partly | row 106, 106b | `src-tauri/src/outside_use.rs`, `src/usage/OutsideUse.tsx` | 106, 106b; proposed 264 | Grok, OpenCode (SQLite) and pi are not read |
| Your plan needs a sign-in: the session says so and points to Settings, Providers | partly | `docs/code-editor.md:143` | `src/sessions/sessionErrors.ts` (signedOutSaid:37); `src/sessions/SessionsSection.tsx` | 74, 101a; proposed 260 | Offer a one-press sign-in for Claude Code and Codex (ACP agents get Open in Terminal); the refusal text of a signed-out Claude Code or Codex was never seen. |
| A forked lane checked with a real Claude Code and Codex | owner | `docs/code-editor.md:1858` | none found (stand-ins only) | 157 | The owner forks a lane with a real Claude Code and a real Codex to see each resume. |
| A real Grok turn, its cards and permission options | owner | `docs/code-editor.md:987` | `src-tauri/tests/fixtures/acp/grok-signed-out.jsonl` | 184 | Row 184: Grok signed in with permission_mode = "ask" under [ui] in ~/.grok/config.toml. |
| A suggestion seen from a real multi-turn Claude Code chat | owner | `docs/code-editor.md:1278` | none found (mock host `__manutMockSuggestion` only) | 76; proposed 292 | The owner chats a few turns with a real Claude Code and sees a suggestion. |
| An OpenCode 2.3.0 chat itself, never exercised | owner | `docs/code-editor.md:2629` | rules probe tested on recorded fixtures (tests/fixtures/acp/opencode2-`rules.json` per doc 2625); a real chat unchecked | proposed 292 | One real OpenCode 2.3.0 chat on a signed-in Mac |
| Are output styles and Claude Code workflows in the project held by the source list | owner | `docs/code-editor.md:2669` | unchecked (needs a real Claude Code run) | proposed 292 | One real run |
| Codex in a lane: git commit inside the workspace sandbox may be refused | owner | `docs/code-editor.md:3336` | `src-tauri/src/agent_chat/codex.rs:153,193` (sandboxPolicy workspaceWrite, no extra writable root) | proposed 292 | A real Codex run; widening the sandbox to the lane's git data is a safety decision |
| Computer use | owner | `docs/computer-use.md` | `src-tauri/src/computer/` | 82, 104; proposed 284 | the owner's hands-on steps 1 to 18 (`docs/computer-use.md:355-408`), with no owner row |
| Computer use for Codex, the ACP agents and terminal sessions | owner | `docs/computer-use.md:410-419` | only Claude Code chats get it | proposed 284 | the owner decides which agents get it |
| Cursor's ask path checked against a real tool call | owner | `docs/code-editor.md:954` | `src-tauri/tests/fixtures/acp/cursor-1-plan-limit.jsonl` | 184 | Row 184: Cursor's approval mode set to Allowlist and a plan with messages left. |
| Do a folder's local-scope MCP servers in ~/.claude.json still connect in an app Claude Code chat | owner | `docs/code-editor.md:2668` | unchecked (needs a real Claude Code run) | proposed 292 | One real chat in a folder with a local-scope server |
| Does Claude Code read the appended instructions file again after a compaction | owner | `docs/code-editor.md:2771` | unchecked (needs a real long Claude Code chat) | proposed 292 | One real compaction |
| Does OpenCode fill {env:} and {file:} inside an instructions file | owner | `docs/code-editor.md:2749` | `src-tauri/src/project_notes.rs` (inert_for_opencode puts a space after the brace) | 118; proposed 292 | A real OpenCode chat |
| Gemini CLI: a project's .gemini/settings.json (tools.allowed, approval mode, MCP, hooks) in an app chat | owner | `docs/code-editor.md:2678` | `src-tauri/src/acp_agents.rs:80` (gemini entry has no mode list and no settings check) | proposed 292 | A real Gemini CLI run under --acp, then a guard |
| Manut AI as an MCP server for its threads | owner | `docs/mcp-threads.md` | `src/threadsMcp/`, `src-tauri/src/threads_mcp/` | 103, 103a to 103d; proposed 285 | off; never run with a real MCP program; the cards are also added to Needs you later (`docs/mcp-threads.md:255-266`) |
| Muse Code as an agent | owner | `docs/code-editor.md:992` | none found | 184 | Row 184: an install of the muse CLI, or its documentation for MSP's approvals. |
| Real Claude Code answers titles and Suggest as expected | owner | `docs/code-editor.md:1258` | none found (stand-in tests only) | proposed 292 | The owner runs a hands-on pass with real Claude Code tokens. |
| Several agents on one job: ask several, helper lanes, landings, reports | owner | `docs/several-agents.md` | `src/jobs/` (`AskSeveralPanel.tsx`, `SideBySide.tsx`), `src-tauri/src/lane_helper.rs` | 102a to 102k; proposed 286 | the owner's round of two helpers on this Mac (102h, 102j) and the provisional answers to confirm |
| terraform plan, pulumi preview, go list -m all and a fetching check stay reads | owner | `docs/code-editor.md:510` | `src/code/command/deploy.ts` (terraform:44, pulumi:54) | proposed 293 | no row; the owner decides whether commands that run the project's own code or reach the network with the person's sign-ins should ask. |
| Your plan is at its limit: Wait, or use the AI budget for this job | owner | `docs/code-editor.md:142` | none found in a lane (`src/settings/accounts/AccountsPage.tsx` has Limited until and auto-switch; `src-tauri/src/claude_usage.rs` feeds the sidebar meter) | proposed 293 | no row; using the AI budget needs the owner's word on money, and a real plan at its limit to see it. |
| A CLI and a TypeScript SDK that drive the app | later | `docs/paradev-parity.md:201` | none found | none |  |
| A command an agent runs without asking is never read, so its cd is not carried | later | `docs/code-editor.md:503` | none found (inherent) | none | The agent never asks, so nothing can be read; Claude Code no longer carries a cd past one command. |
| Added accounts on Windows | later | `docs/code-editor.md:2529` | `src-tauri/src/accounts.rs:321,371` (links are cfg(unix)) | proposed 294 | Needs a Windows machine; CI has no Windows runner (row 190's reason) |
| Fuzzer, recorded not fixed: a quoted here-document asks though its body is literal | later | `docs/code-editor.md:588` | none found (recorded in `docs/decisions/177-command-fuzzer.md`) | 177 | Recorded, not fixed: it errs toward asking. |
| Fuzzer, recorded not fixed: after a trailing backslash zsh hands on an empty word the reader drops | later | `docs/code-editor.md:588` | none found (recorded in `docs/decisions/177-command-fuzzer.md`) | 177 | Recorded, not fixed. |
| Grok's own project settings, subagent permissionMode and device management | later | `docs/code-editor.md:988` | none found | none | Not checked; device management and a default Grok's servers send are held by no file (:990). |
| Helpers started from a helper, a workflow, Buddy, a clock, a webhook or a phone; helpers on other machines | later | `docs/several-agents.md:581-595` | none | none | by design for now |
| Inline Reply on a notification | later | `docs/paradev-ux.md:298-299` | `src/lib/notify.ts` (the narrower path stays) | 6 |  |
| Pages: an agent publishes HTML for a team to comment on | later | `docs/paradev-parity.md:204` | none found | none |  |
| pi and OmO started by the app | later | row 170, `docs/code-editor.md:778`, `:2686` | the app starts neither anywhere (row 170) | 170 | until each has its own way to ask that the app can carry as a card; `README.md:38` still lists pi |
| ScreenCaptureKit when the window capture stops working | later | `docs/computer-use.md:410-419` | none | none |  |
| Skills that teach agents to drive the app | later | `docs/paradev-parity.md:202` | none found | none |  |
| Still left out of the instruction text: folders above the top, subfolder CLAUDE.md, rules with paths, @path imports, AGENTS.md beside CLAUDE | later | `docs/code-editor.md:2763` | `src-tauri/src/project_notes.rs` (each case unchecked) | 93 | none designed |
| Suggested next message from Codex and other agents | later | `docs/code-editor.md:1274` | none found (only CLAUDE_SUGGEST_ARGS) | 76 |  |
| Token costs at API prices from the agents' logs | later | `docs/paradev-parity.md:136` | `src/sidebar/usageFormat.ts` (tokens; prices unchecked) | 106, 106b |  |
| A Codex thread starts with the chat mode's approval policy and sandbox | done | `docs/code-editor.md:2609` | `src-tauri/src/agent_chat/codex.rs:148-193` | 89 |  |
| A command's step hands on the end of its output with tool.end, or says declined | done | `docs/code-editor.md:241` | `src-tauri/src/agent_chat/claude.rs` (tool.end and declined, tests at :1903-1939); `src-tauri/src/agent_chat/codex.rs` | none |  |
| A Cursor chat starts only when cli-config.json leaves approvalMode absent or allowlist | done | `docs/code-editor.md:936` | `src-tauri/src/acp_agents.rs` (`cli-config.json` check:90-99) | 101a |  |
| A differential fuzzer checks the command reader against zsh's own tokenizer | done | `docs/code-editor.md:548` | `src/code/command.fuzz.test.ts`; `src/code/command/fuzz.ts`; `src/code/command/fuzz-oracle.zsh` | 177 |  |
| A Grok chat is held to default mode; /always-approve, /auto-review, /auto and /yolo are never sent | done | `docs/code-editor.md:977` | `src-tauri/src/acp_chat.rs` (x.ai/yolo_mode_changed:1519) | 101b |  |
| A Grok chat starts only when every file Grok reads leaves it asking | done | `docs/code-editor.md:963` | `src-tauri/src/acp_chat.rs` (GROK_SETTINGS:400) | 101b |  |
| A key in Kit's changes is found and named; a commit or push then asks at every level | done | `docs/code-editor.md:125` | `src/code/secrets.ts`; `src/code/kitAsks.ts`; `packages/mask-secrets/src/index.ts` (maskSecrets:331, maskCommand:402); `src-tauri/src/lane_diff.rs` | 18, 113, 117, 120, 121 |  |
| A loaded Cursor conversation's replay is not shown as a reply | done | `docs/code-editor.md:948` | `src-tauri/src/acp_chat.rs` (symbol unchecked) | 101a |  |
| A person's own MCP servers and skills load wherever an agent runs (Claude Code and Codex) | done | `docs/code-editor.md:2479` | `docs/plan.md:148` (row 72 done); the start environment itself unchecked in code | 72 |  |
| A project's own oh-my-pi extensions, hooks, tools, plugins and PI_ variables are held out or refuse the chat | done | `docs/code-editor.md:740` | `src-tauri/src/omp_asks.rs` (own_files:204, project_code:340) | 139b |  |
| A prompt template for tasks, for each agent | done | `docs/paradev-parity.md:141` | `src/settings/providers/IssueTemplate.tsx`, `src/tasks/lanes.ts` (`issueTemplate`), `src/tasks/message.ts` | 161 |  |
| A provider for Claude Code through environment variables | done | `docs/paradev-parity.md:139` | `src/settings/providers/ProvidersPage.tsx`, `src/settings/providers/argRules.json` | none |  |
| A test run counts as the lane's only when it runs in its folder | done | `docs/code-editor.md:1950` | `src/code/testRun.ts` testsRunOutside | 47, 51 |  |
| A test run is read from a command step: the counts, the failures, the lines the runner said were wrong and the masked end of its output | done | `docs/code-editor.md:1350` | `src/code/testRun.ts` runsTests Runner; `src/code/lane.ts` laneTests keptOutput declined | 27, 51, 250 |  |
| Accounts in every mode: the shell lists, adds, switches and removes accounts | done | `docs/code-editor.md:915` | `src-tauri/src/accounts.rs` (list_here:1051, LISTED_CLIS:794); `src/settings/accounts/AccountsPage.tsx` | 74, 101d |  |
| Agents drive native apps | done | `docs/paradev-parity.md:205` | `src-tauri/src/computer/` (`mod.rs`, `snap.rs`, `stand.rs`, `room.rs`), `src/settings/ComputerPage.tsx` | 82 |  |
| Agents start in a mode that asks | done | `docs/paradev-parity.md:34` | `src/settings/providers/argRules.json` | none |  |
| An ACP agent that is not signed in says so after the first message, with Open in Terminal | done | `docs/code-editor.md:688` | `src/sessions/sessionErrors.ts` (signedOutSaid:37); `src-tauri/src/acp_chat.rs` | 101a, 101b |  |
| An added account shares the person's own config (links; credential-free copies of settings.json and config.toml) | done | `docs/code-editor.md:2505` | `src-tauri/src/accounts.rs` (shared_names:157, share:294, prepare:384, NEVER_SHARED) | 72 |  |
| An agent asks before it reads files outside its workspace | done | `docs/paradev-parity.md:124` | `src/code/kitAsks.ts` | none |  |
| An agent shown as a chat, its asks answered with a click | done | `docs/paradev-parity.md:122` | `src/code/kitAsks.ts`, `src/chat/cards/cards.css` | none |  |
| An MCP tool's ask says the tool and its server and carries its whole input | done | `docs/code-editor.md:699` | `src-tauri/src/agent_chat/claude.rs`; `src/lib/protocol.ts` (:726-727) | none |  |
| An oh-my-pi chat refuses to start when a settings layer would let a tool run unasked | done | `docs/code-editor.md:731` | `src-tauri/src/omp_asks.rs` (ASKING:92) | 139 |  |
| Buddy's chat runs Claude Code in ~/.manut/buddy/chat, never in a project, with no dial | done | `docs/code-editor.md:696` | `src-tauri/src/buddy_chat.rs` (BUDDY_MODES: default, plan, auto, bypassPermissions, item 356) | 67, 80 |  |
| Claude Code chats read no project settings, hooks or .mcp.json and always start with a named permission mode | done | `docs/code-editor.md:2597` | `src-tauri/src/sessions.rs:112` (CLAUDE_CHAT_ARGS); `src-tauri/src/agent_chat/mod.rs:118` (start_mode); `src-tauri/src/agent_chat/live.rs:453` | 89 |  |
| Claude Code suggestion requested only when the setting is on | done | `docs/code-editor.md:1269` | `src-tauri/src/sessions.rs` CLAUDE_SUGGEST_ARGS:131; `src-tauri/src/agent_chat/live.rs` suggest_args:244; `src-tauri/src/agent_chat/claude.rs`:747 | 76 |  |
| Continue with another agent, with the session's context | done | `docs/paradev-parity.md:107` | `src/chat/box/threadContext.ts` (`CONTEXT_MAX = 6_000`), `src/lib/secrets.ts` | 97 |  |
| CPU and memory for each workspace and terminal | done | `docs/paradev-parity.md:137` | `src-tauri/src/running.rs` (`proc_pid_rusage`), `src/running/RunningPanel.tsx` | 154 |  |
| Cursor and Antigravity cards: command, folder and file named; "Allow always" never offered | done | `docs/code-editor.md:944` | `src-tauri/src/acp_chat.rs` (symbol unchecked) | 101a |  |
| Cursor and Antigravity run as ACP chats, continued with session/load or session/resume | done | `docs/code-editor.md:922` | `src-tauri/src/acp_agents.rs` (ACP_LIST:79); `src-tauri/src/acp_chat.rs` | 101a |  |
| Cursor's and Antigravity's chats are held to the modes in which they ask | done | `docs/code-editor.md:928` | `src-tauri/src/acp_agents.rs` (asks_in:47); `src-tauri/src/acp_chat.rs` | 101a |  |
| Files a change to which always asks: settings, hooks, CI, package.json, the app's own storage | done | `docs/code-editor.md:603` | `src/code/command/protected.ts` (guardedPath) | 88, 112 |  |
| Grok opens as a chat through the ACP adapter, resumed with session/resume | done | `docs/code-editor.md:955` | `src-tauri/src/acp_agents.rs` (ACP_LIST:79); `src-tauri/src/acp_chat.rs` | 101b |  |
| How much Kit does alone: four levels per project, also in the chat box's approval menu | done | `docs/code-editor.md:117` | `packages/member-grants/src/kit.ts`; `src/code/KitPanel.tsx`; `src/sessions/SessionView.tsx` (SessionApproval:522); `src/chat/box/ApprovalMenu.tsx` | 18, 80 |  |
| Kit asks to run a command: No, Allow once, Always allow in this project | done | `docs/code-editor.md:116` | `src-tauri/src/ask_tool.rs`; `src/code/ask.ts` (readAsk:131, decideAsk:215); `src/code/KitCardParts.tsx`; `src/chat/cards/Cards.slot.tsx` | 18, 25 |  |
| Kit's dial: inside is the lane's own folder, outside is stopped | done | `docs/code-editor.md:1946` | `src/i18n/en/kit.ts` kit.blocked.lane.read edit command:21-23 | 47 |  |
| The end of a command's output handed on (the last 64 KiB since item 250, 8 KiB before), Claude Code and Codex | done | `docs/code-editor.md:1375` | `src-tauri/src/agent_chat/subagents.rs` OUTPUT_TAIL:645 printed_tail:669 command_end:705; `src-tauri/src/agent_chat/claude.rs`:717; `src-tauri/src/agent_chat/codex.rs`:786 | 27, 250 |  |
| Many agents built in, and any CLI agent added | done | `docs/paradev-parity.md:121` | `src/settings/providers/ProvidersPage.tsx`, `src/settings/providers/model.ts` | none |  |
| Mocha, Playwright Test and unittest summaries read like the others | done | `docs/code-editor.md:1340` | `src/code/testRun.ts` Runner mocha:342 unittest:474 runnerOf:718 | 51 |  |
| Nothing is written into the person's own agent settings | done | `docs/paradev-parity.md:37` | `src-tauri/src/claude_usage.rs` (`--settings` for one session) | 72 |  |
| Notifications when an agent finishes or waits | done | `docs/paradev-parity.md:131` | `src/lib/notify.ts` | 6 |  |
| oh-my-pi chats start asking: always-ask, no extensions, no language server | done | `docs/code-editor.md:715` | `src-tauri/src/sessions.rs` (OMP_CHAT_ARGS:160) | 139 |  |
| oh-my-pi's helpers are denied by an overlay the app writes | done | `docs/code-editor.md:720` | `src-tauri/src/omp_asks.rs` (OVERLAY:57) | 139 |  |
| oh-my-pi: always-ask approval, project extensions, hooks, MCP and tools off, a risky folder refuses the start | done | `docs/code-editor.md:2658` | `src-tauri/src/agent_chat/live.rs:502,1442` (--no-extensions, --approval-mode=always-ask); `src-tauri/src/omp_asks.rs` | 139, 139b |  |
| One agent runs workers in separate workspaces | done | `docs/paradev-parity.md:196` | `src-tauri/src/lane_helper.rs` | 102 |  |
| OpenCode: formatters and language servers off, project instructions added as one instructions entry | done | `docs/code-editor.md:2633` | `src-tauri/src/acp_chat.rs:632` (with_instructions); `src-tauri/src/project_notes.rs` | 114, 93 |  |
| OpenCode: project config off, its own permission rules read, rebuilt as ask rules and checked before a chat starts | done | `docs/code-editor.md:2617` | `src-tauri/src/agent_chat/live.rs:1974` (OPENCODE_DISABLE_PROJECT_CONFIG); `src-tauri/src/acp_chat.rs:311` (probe_rules), :359 (debug agents --standalone, then agent list) | 89, 114 |  |
| Outside the project: blocked and shown, with Allow this folder | done | `docs/code-editor.md:118` | `src/code/kitAsks.ts`; `src/code/KitPanel.tsx`; `src/code/project.ts` (allowFolder, noteBlocked) | 18 |  |
| pi and OmO do not run as a chat (NO_ASKS) | done | `docs/code-editor.md:764` | `src-tauri/src/sessions.rs` (NO_ASKS:175, no_ask_path:178); `src/sessions/agents.ts` (NO_ASKS:301) | 139, 170 |  |
| Project setup, teardown and run lists shown whole on a card and run only on Allow | done | `docs/code-editor.md:2696` | `src-tauri/src/lane_scripts.rs:126` (agent_refusal) | 145 |  |
| Providers and Report a problem read Cursor's and Antigravity's sign-in | done | `docs/code-editor.md:950` | `src-tauri/src/providers.rs` (signin_args:565, cursor-agent status --format json) | 101a, 101b |  |
| Rewind a chat to an earlier message, and undo a turn's file changes | done | `docs/paradev-parity.md:125` | `src/sessions/rewind.ts`, `src-tauri/src/turn_files.rs` | none |  |
| Settings, Accounts lists no pi accounts | done | `docs/code-editor.md:806` | `src-tauri/src/accounts.rs` (LISTED_CLIS:794) | 170, 101d |  |
| Several accounts for one agent, and which is the default | done | `docs/paradev-parity.md:134` | `src/settings/providers/ProvidersPage.tsx`, `src-tauri/src/agent_chat/live.rs` (`start_lane_with` takes `account_env`) | 101d |  |
| The Code page shows the dial for every project | done | `docs/code-editor.md:1333` | unchecked | 66 |  |
| The command reader: reads and checks that never write or reach the network, allow-lists, kept rules, cd tracking, the branch a push sends, tags | done | `docs/code-editor.md:308` | `src/code/command.ts`; `src/code/command/classify.ts`; `src/code/command/git.ts`; `src/code/command/cd.ts`; `src/code/command.hostile.test.ts` | 88, 112, 116, 120, 121, 125e, 177 |  |
| The dial starts at Asks every time; "Going live always asks, at every level" | done | `docs/code-editor.md:99` | `packages/member-grants/src/kit.ts` (KIT_LEVELS:10, DEFAULT_KIT_LEVEL:14, kitDecide:85); `src/code/project.ts` (KIT_KEY) | 18, 167j |  |
| The first visit's agent list reuses Providers' discovery; choosing records a preference only; pi and OmO excluded | done | `docs/code-editor.md:94` | `src/code/codeVisitState.ts` (chooseCodeAgent:59, visitAgents:67); `src/sessions/agents.ts` (asksFirst:303, NO_ASKS:301) | 167j, 170 |  |
| The project's .mcp.json servers handed to ACP agents, with a lane entry digest and a lane-files guard | done | `docs/code-editor.md:2536` | `src-tauri/src/acp_mcp.rs` (entry_digest:464, runs_the_lane:369, an_agents_cli:340); i18n ss.mcpDiffers, ss.mcpLaneFiles | 72, 89, 114, 118 |  |
| The same prompt to several agents at once | done | `docs/paradev-parity.md:197` | `src/jobs/AskSeveralPanel.tsx` | 102a |  |
| The shell names what the agent asked (tool, command line, paths, folder), and the dial reads that | done | `docs/code-editor.md:287` | `src-tauri/src/ask_tool.rs`; `src/code/ask.ts` | 25 |  |
| The shell reads a project's instruction files as text for Claude Code and OpenCode; one quiet line says what was read | done | `docs/code-editor.md:2703` | `src-tauri/src/project_notes.rs` (read, compose, write, inert_for_opencode); `src-tauri/src/agent_chat/live.rs:480`; i18n ss.notes.read, ss.notes.left | 93 |  |
| The shell refuses every start of pi and OmO before the Providers switch is read | done | `docs/code-editor.md:782` | `src-tauri/src/sessions.rs` (launch_with:763, no_ask_path:178); `src/sessions/terminals.ts` (startTerm refusal:342); `src/sessions/SessionView.tsx` (ss.noAskPath:674) | 170 |  |
| Title run: no tools, no project, bounded, masked, plain words | done | `docs/code-editor.md:1244` | `src-tauri/src/title_run.rs` TIME_LIMIT PER_MINUTE MATERIAL_MAX plain; `src-tauri/src/lib.rs` title_run:1468 title_cancel:1481 | 96, 117 |  |
| What leaves the Mac is masked | done | `docs/paradev-parity.md:47` | `src/lib/secrets.ts`, `src/chat/box/threadContext.ts` | 97 |  |
| Where an agent's shell is: every Claude Code starts commands in the session's folder | done | `docs/code-editor.md:3377` | `src-tauri/src/providers.rs:958` (fixed_env sets CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1) | 116 |  |
| Words the shell would expand make a command unreadable | done | `docs/code-editor.md:1335` | `src/code/command/shell.ts` lex:30 (comment :210 on unquoted patterns) | 120, 177 |  |

### The code editor and source control

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A Diff of a session in the developer's own folder | missing | `docs/code-editor.md:3356` | `src/code/laneFolder.ts:121` (filesShown from events) | 71; proposed 249 | Read the developer's folder with git |
| An editor chosen for one project | missing | `docs/backlog-notes.md:23-24`, `docs/t3code-parity.md:125` | `src/settings/EditorSetting.tsx` (one choice for all projects, saved by `src/code/editor.ts`) | proposed 280 | a map from a folder to its project, so Open in an editor uses that project's choice |
| Browser spec that reaches Suggest in the review draft | missing | `docs/code-editor.md:1258` | none found | proposed 254 | Add a Playwright spec that opens the review draft and presses Suggest against the stand-in shell. |
| Diff, Preview and Tests of a lane from the Code page's row | missing | `docs/code-editor.md:3356` | `src/code/Lanes.tsx` has no pane actions; `src/code/LanePane.tsx` is the session view | proposed 249 | Row actions |
| Editor compare and auto save | missing | `docs/paradev-parity.md:174` | none found | 165; proposed 255 | Compare a file with its saved version, and auto save. |
| The owner sees only the note; a developer gets the diff, the preview and the tests | missing | `docs/code-editor.md:29` | none found (`src/pages/CodePage.tsx` is the developer's view) | proposed 251 | Build an owner-facing view of Kit's note and its one button. |
| The trace with tokens and baht per call | missing | `docs/code-editor.md:159` | none found (`src/pages/JobPage.tsx:198` traces the team's job with tokens and satang, not Kit's) | proposed 247 | Show each call's tokens and cost for a lane's agent, in integer satang. |
| A file tree with git's marks | partly | `docs/paradev-parity.md:169` | `src/code/LaneFiles.tsx` (a flat list of up to 200 paths) | 149; proposed 255 | A tree of folders showing git's added, modified and untracked marks. |
| Open the file at a diff line | partly | `docs/paradev-parity.md:151` | `src/code/editor.ts:145` (`openFileInEditor`, called only from `src/code/LaneFiles.tsx` and `src/sessions/term/engine-paths.ts`), `src-tauri/src/folder_open.rs` (`--goto file:line:col`) | 149; proposed 249 | Call `openFileInEditor` from a diff line in `PaneDiff.tsx`. |
| Pane keeps a lane's events and Tests result across an app restart | partly | `docs/code-editor.md:1529` | `src/code/lane.ts` laneTests:284 (built from the lane's events); `src/code/laneFolder.ts` (Diff read from the folder) | 153h, 71; proposed 267 | Confirm whether events and the Tests result come back after a restart now that lanes live in the daemon, then fix this doc line or the gap. |
| Test output, passing and failing, with the wrong value | done | `docs/code-editor.md:71` | `src/code/testRun.ts` (`wrong`); `src/code/lane.ts` (`keptOutput`); `src/code/LanePane.tsx` (`lane-tests-wrong`, `lane-tests-output`) | 51, 250 |  |
| The request, "Edited 3 files and ran 14 tests", Kit's note and the changed files with counts | done | `docs/code-editor.md:25` | `src/chat/activity/Work.tsx` (DiffView:154); `src/code/LanePane.tsx`; `src/code/lane.ts` (`editedLine`) | 51, 250 |  |
| The test result as the canvas's one tag, "Checked: 14 tests passed" | done | `docs/code-editor.md:22` | `src/code/lane.ts` (`laneTag`); `src/code/laneMark.ts` (`markWords`); `src/code/Lanes.tsx` | 250 |  |
| Totals of a file's several changes in the pane, not only the newest | partly | `docs/code-editor.md:3355` | `src/code/changes.ts` (newestFirst); `src/code/laneFolder.ts:121` (filesShown); `src-tauri/src/lane_diff.rs` | 71; proposed 249 | For a session in the developer's own folder the pane still reads chat events (newest change per file) |
| A secret found in the code is moved out to a vault, never committed | owner | `docs/code-editor.md:125` | none found | proposed 293 | no row; needs the owner's word on where secrets live. |
| Artifacts page states: Building, Private preview, Needs you, Live, Rolled back, Failed | owner | `docs/code-editor.md:72` | `src/pages/ArtifactsPage.tsx` (link sharing only) | proposed 293 | no row; the states are not built and going live reaches customers, so the owner decides first. |
| Forgejo servers served by gt | owner | `docs/code-editor.md:2435` | `src-tauri/src/pulls_other.rs` lists any server gt is signed in to; a Forgejo run unchecked | proposed 292 | A real Forgejo server with gt signed in |
| Put up for review and Merge run against a real GitHub or GitLab remote | owner | `docs/code-editor.md:2235` | `src-tauri/src/review.rs` test:1763 (stand-ins only) | 75, 86 | The owner, with a signed-in gh (and glab for GitLab), runs Put up for review, Merge and the automatic pull once on a real repository. |
| A base-branch retarget between the last read and the merge | later | `docs/code-editor.md:2230` | `src-tauri/src/review.rs` ask_merge (reads the base before the merge, no binding) | 86 | Bind the base at merge time if gh or glab ever allow it. |
| A free-text editor command | later | `docs/code-editor.md:3403` | `src/settings/EditorSetting.tsx` (a choice list only) | 107 | An ask design for a typed command |
| Bitbucket requests | later | `docs/code-editor.md:2436` | `src-tauri/src/pulls_other.rs:18-19` (comment: not offered) | 100b | A CLI that lists requests |
| Commit, Push and Discard buttons in the top bar | later | `docs/code-editor.md:1571` | `src/code/LaneStep.tsx` nextStep (offers only Put up for review or Merge) | 167e |  |
| Discard changes in the diff | later | `docs/paradev-ux.md:267` | none found | none |  |
| JetBrains launchers on the editor list | later | `docs/code-editor.md:3397` | `src-tauri/src/folder_open.rs` (EDITORS has no JetBrains) | 107 | Confirm each launcher's folder argument on a computer that has one |
| Lane file open on Windows safe against a swapped reparse point | later | `docs/code-editor.md:1446` | `src-tauri/src/lane_files.rs` (Windows branch not read) | proposed 294 | Needs a Windows machine; CI has no Windows runner (row 190's reason) |
| Load diff for a large file | later | `docs/paradev-ux.md:263` | `src/chat/activity/Work.tsx` (exists; its "Too large to show." note is unchecked) | none |  |
| Opening a file at its line in Windsurf | later | `docs/code-editor.md:3531` | `src-tauri/src/folder_open.rs` (editor_file_launch) | 148 | none until Windsurf documents an option |
| Saving a lane file on Windows | later | `docs/code-editor.md:3616` | `src-tauri/src/lane_file_write.rs:424-443` (write_unsupported) | proposed 294 | Needs a Windows machine; CI has no Windows runner (row 190's reason) |
| "Checked: 14 tests passed" read from the test run's output | done | `docs/code-editor.md:22` | `src/code/testRun.ts` (vitest, jest, node, pytest, go, cargo, mocha, playwright, unittest, cypress, ava, deno, nextest); `src/code/lane.ts` (laneStatus:160, laneTests:284) | 18, 51, 250 |  |
| A built-in editor: save and a banner when the file changed underneath | done | `docs/paradev-parity.md:174` | `src/code/FileEditor.tsx`, `src/code/CodeMirrorFile.tsx`, `src/code/FileActions.tsx` (banner: Keep editing, Load from disk, Overwrite) | 165 |  |
| A changes pane: against the base, commits, staged and unstaged | done | `docs/paradev-parity.md:147` | `src/code/PaneDiff.tsx`, `src-tauri/src/lane_diff.rs` | 146 |  |
| A chat's own pull or merge request is linked to the chat (gh pr create, glab mr create) | done | `docs/code-editor.md:2407` | `src/code/chatPull.ts` (pullAddress, opensPull, noteChatPull); i18n kit.say.mr | 100, 100b, 120 |  |
| A file's Markdown drawn | done | `docs/paradev-parity.md:173` | `src/code/LaneFiles.tsx` (`ReadOnlyFile`, markdown) | 149 |  |
| A key to show or hide the pane, keys for Diff, Preview and Tests, the chip kept for each lane | done | `docs/paradev-ux.md:283,` `docs/keys.md:62-64` | `src/app/keys.ts` (`pane`, `pane-diff`, `pane-preview`, `pane-tests`), `src/code/paneState.ts`, `e2e/pane-keys.spec.ts` | 167f |  |
| A non-empty run list replaces the preview command | done | `docs/code-editor.md:1630` | `src-tauri/src/lane_scripts.rs`; `src/code/laneScripts.ts` | 145 |  |
| A press opens the review steps and asks once | done | `docs/code-editor.md:1568` | `src/code/LaneStep.tsx` pressStep:150; `src/code/reviewAsk.ts`; `src/code/Review.tsx` | 167e, 75 |  |
| A project's own icon on its Code-page header and in Kit's band | done | `docs/code-editor.md:2449` | `src/code/ProjectIcon.tsx`; `src-tauri/src/project_icon.rs`; `src/code/KitPanel.tsx:103,283`; `src/sessions/SessionsSection.tsx:1174` | 100b |  |
| A stand-in coding agent and mock git show every Kit state in a plain browser | done | `docs/code-editor.md:274` | `src/sessions/host.ts`; `src/code/mockMoved.ts`; `e2e/kit-code.spec.ts`; `e2e/kit-lanes.spec.ts`; `e2e/lane-pane.spec.ts` | none |  |
| A way to hide the pane beside a lane | done | `docs/code-editor.md:3355` | `src/code/PaneEdge.tsx` (lane.pane.show, lane.pane.hide); `src/app/keys.ts:106` | 167f |  |
| A write runs once, only through an approval-core ask | done | `docs/code-editor.md:2223` | `src-tauri/src/review.rs` Ledger:177 settle:919 withdraw:942; `src/code/reviewAsk.ts` (kind public_post) | 75, 86 |  |
| Ahead and behind line on each lane row | done | `docs/code-editor.md:1505` | `src/code/LaneSync.tsx`; `src/code/laneRemote.ts`; `src-tauri/src/lane_remote.rs`; `src-tauri/src/lib.rs` lane_remote:2671 | none |  |
| An image viewer | done | `docs/paradev-parity.md:172` | `src/code/LaneFiles.tsx` (`ReadOnlyFile`, image) | 149 |  |
| Azure DevOps requests listed read only in the same bands | done | `docs/code-editor.md:2430` | `src-tauri/src/pulls_other.rs` (azure_argv); `src-tauri/src/tasks_fixtures/az-pr-list.json` | 100b |  |
| Cheap watching: lists read at most once a minute while shown, ETag 304, GraphQL only on change | done | `docs/code-editor.md:2444` | `src-tauri/src/pulls.rs` (KEEP_BOARD, etag_ok, probe_argv, read_probe); `src/tasks/board.ts` (BoardWatch, REFRESH_MS) | 100, 100b |  |
| Checked, and Tests failed with the failing tests named | done | `docs/code-editor.md:69` | `src/code/lane.ts`; `src/code/Lanes.tsx` | 51 |  |
| Collapse all, Expand all, generated files folded, and Try again on a failed read | done | `docs/paradev-ux.md:260-261` | `src/code/viewedDiff.ts` (`generatedFile`, `foldAll`), `src/i18n/en/lane.ts` (`lane.pane.diff.collapseAll`, `expandAll`, `tryAgain`) | 167h |  |
| Create, rename, move and delete files from the tree | done | `docs/paradev-parity.md:175` | `src/code/FileActions.tsx` | 165 |  |
| Diff beside the lane, with a review (unified or side by side, one file at a time) | done | `docs/code-editor.md:28` | `src/code/LanePane.tsx` (LanePaneView:152, LanePane:187); `src/code/PaneDiff.tsx`; `src/code/paneReview.ts`; `src-tauri/src/lane_diff.rs` | 51, 71, 146, 167h |  |
| Diff only reads, runs no repository program, and is bounded | done | `docs/code-editor.md:1406` | `src-tauri/src/lane_diff.rs` MAX_FILES MAX_FILE_DIFF MAX_TOTAL BUDGET; `src-tauri/src/lane.rs` risky_setting:394 | 71, 86, 90 |  |
| Diff read from the lane's own folder through git | done | `docs/code-editor.md:1386` | `src/code/laneFolder.ts` folderReader changeMark; `src/code/useLaneFolder.ts`; `src-tauri/src/lane_diff.rs`; `src-tauri/src/lib.rs` lane_diff:2661 | 71 |  |
| Drag the pane edge, resize and show or hide by keys | done | `docs/code-editor.md:1378` | `src/code/PaneEdge.tsx`; `src/code/paneState.ts` PANE_MIN PANE_MAX; `src/app/keys.ts` pane:107 pane-diff pane-preview pane-tests:108-110 | 167f |  |
| Edit a lane's file in CodeMirror 6 with highlighting, undo and Cmd+S, up to 256 KiB | done | `docs/code-editor.md:3590` | `src/code/FileEditor.tsx`; `src/code/CodeMirrorFile.tsx` (7 language packages); `src/code/fileEdit.ts` (MAX_EDIT_BYTES); `e2e/file-editor.spec.ts` | 165, 149 |  |
| Files chip lists the lane's tracked and new files | done | `docs/code-editor.md:1415` | `src/code/LaneFiles.tsx`; `src-tauri/src/lane_files.rs` MAX_PATHS; `src-tauri/src/lib.rs` lane_files:2662 | 149 |  |
| Find in files with git grep, bounded and masked | done | `docs/code-editor.md:1429` | `src-tauri/src/lane_files.rs` git grep:154 MAX_MATCHES (uses tasks::mask_secrets); `src-tauri/src/lib.rs` lane_find_files:2668 | 149 |  |
| First visit asks a project, the preferred agent and how much Kit does alone, one card at a time | done | `docs/code-editor.md:78` | `src/code/FirstVisit.tsx` (CodePreferences:84); `src/code/codeVisitState.ts` (CODE_VISIT_KEY, CODE_PREFS_KEY, chooseCodeAgent:59, chooseCodeLevel:63) | 167j |  |
| Fix checks with Kit and Address comments with Kit fill the lane's box, unsent | done | `docs/code-editor.md:2301` | `src/tasks/PullReviewPane.tsx:158-159`; `src/tasks/pullReview.ts` (repairPrompt) | 151, 147 |  |
| Gitea requests listed read only through gt | done | `docs/code-editor.md:2432` | `src-tauri/src/pulls_other.rs` (gt_hosts_argv); `src-tauri/src/tasks_fixtures/gt-pr-list.json` | 100b |  |
| GitLab merge methods read from the project (glab api) | done | `docs/code-editor.md:2415` | `src-tauri/src/pulls.rs:206` (gl_methods_argv), :221 (parse_gl_methods) | 100b |  |
| Header gives way: path, branch, request state, title | done | `docs/code-editor.md:1578` | `src/code/lanestep.css` | 167e |  |
| Header shows the lane's branch tag and state tag | done | `docs/code-editor.md:1554` | `src/code/LaneStep.tsx`; `src/code/lanestep.css` | 167e |  |
| Kit's folders kept list and the Remove panel with exact counts | done | `docs/code-editor.md:1882` | `src/code/KeptLanes.tsx`; `src/i18n/en/lane.ts`:61-69 (lane.kept.*) | 73, 86 |  |
| KitCode parts: the diff, terminal output, code block, lane row and branch tag, the Tests box | done | `docs/code-editor.md:155` | `src/chat/activity/Work.tsx` (DiffView:154); `src/code/LanePane.tsx` | 51 |  |
| Lists that launch a known agent with refused options are refused | done | `docs/code-editor.md:1642` | `src-tauri/src/lane_scripts.rs` (agent checks) | 145 |  |
| Make it on GitHub too: gh repo create behind one ask, nothing pushed | done | `docs/code-editor.md:2468` | `src-tauri/src/review.rs:885` (ask_repo); `src-tauri/src/lib.rs` review_ask_repo | 100b, 75 |  |
| Merge asks once, bound to the head commit and the method | done | `docs/code-editor.md:2193` | `src-tauri/src/review.rs` ask_merge:746 ask_merge_pull:780; `src-tauri/src/credits.rs`; `src/code/PullMerge.tsx` | 75, 86 |  |
| Merge from the list goes through the lane's own ask (review_ask_merge_pull) | done | `docs/code-editor.md:2394` | `src-tauri/src/review.rs:780` (ask_merge_pull); `src-tauri/src/lib.rs` review_ask_merge_pull | 100, 75, 86 |  |
| Merge stack: one approval naming every request in order, settle-once ledger, one mutation per request | done | `docs/code-editor.md:2354` | `src/tasks/PullStackPanel.tsx:53`; `src-tauri/src/pull_stacks.rs` (MERGE, QUEUE, Ledger::settle:145, not_moved:185); `scripts/check-pull-stacks-mutations.py` | 159, 75 |  |
| New file, Rename, Move and Delete in the Files list, in the lane's own folder only | done | `docs/code-editor.md:3619` | `src-tauri/src/lane_file_write.rs`; `src-tauri/src/lib.rs` lane_file_create, lane_file_rename, lane_file_remove | 165 |  |
| New project: a folder path, git init with an empty template, listed at once | done | `docs/code-editor.md:2460` | `src/code/NewProject.tsx`; `src/pages/CodePage.tsx` (np-open); `src-tauri/src/new_project.rs`; `e2e/new-project.spec.ts` | 100b |  |
| One button: Put up for review, then Merge, with request state | done | `docs/code-editor.md:1558` | `src/code/LaneStep.tsx` nextStep:58; `src/tasks/pulls.ts` useLanePulls:184; `src/i18n/en/lane.ts`:160; `src/i18n/en/prs.ts`:7 | 167e, 100 |  |
| One file at a time, with Prev and Next | done | `docs/paradev-parity.md:149` | `src/code/PaneDiff.tsx` | 146 |  |
| Open a request in the app: title, description, checks, up to 300 files, Open on GitHub, Merge | done | `docs/code-editor.md:2280` | `src/tasks/PullsView.tsx`; `src-tauri/src/pulls.rs` (detail_argv); `src-tauri/src/lib.rs` pulls_view | 100 |  |
| Open in an editor from session and lane menus and the palette (VS Code, Cursor, Windsurf, Zed, Xcode) | done | `docs/code-editor.md:3393` | `src-tauri/src/folder_open.rs` (EDITORS, editors_installed, open_in_editor); `src/sessions/SessionsSection.tsx:1440`; `src/code/Lanes.tsx:616`; `src/palette/registry.ts:165-171`; `e2e/open-in-editor.spec.ts` | 107 |  |
| Open in the person's editor | done | `docs/paradev-parity.md:176` | `src/code/LaneOpens.tsx`, `src-tauri/src/folder_open.rs` | 107 |  |
| Open lane's header says the mark once | done | `docs/code-editor.md:1162` | `src/code/laneMark.ts` HEAD_TAGGED:64; `src/code/LaneStep.tsx` | 167b, 167e |  |
| Page paths checked, links refused, Open in editor | done | `docs/code-editor.md:1442` | `src-tauri/src/lane_files.rs`; `src-tauri/src/lib.rs` lane_file_editor:2669 | 149, 107, 148 |  |
| Pane beside each lane chat: Diff, Preview, Tests, Files | done | `docs/code-editor.md:1366` | `src/code/LanePane.tsx` VIEWS:44; `src/code/laneStore.ts` isLaneChat:16 | 51, 149, 167f |  |
| Project lane.json, else .paradev or .superset config, read by the shell | done | `docs/code-editor.md:1590` | `src-tauri/src/lane_scripts.rs`:79-81 (FILE_MAX 64K, LIST_MAX 20, COMMAND_MAX 2000) | 145 |  |
| Put up for review: draft, Ask, exact plan, push and open | done | `docs/code-editor.md:2183` | `src/code/Review.tsx`; `src-tauri/src/review.rs` ask_open:703 Ledger:177 | 75, 167e |  |
| Quick open (Command+P) | done | `docs/paradev-parity.md:170` | `src/code/fuzzy-scorer.ts`, `src/app/keys.ts` (`quick-open`), `src/palette/registry.ts` (`do:quick-open`) | 149 |  |
| Quick open (Command+P) over the lane's files | done | `docs/code-editor.md:1422` | `src/app/keys.ts` quick-open:84; `src/code/fileStore.ts`:17 (manut.lane.files.recent); `src/code/fuzzy-scorer.ts` | 149 |  |
| Read the review: whole diff, review threads and comments, Next and Previous comment | done | `docs/code-editor.md:2284` | `src/tasks/PullReviewPane.tsx`; `src-tauri/src/pull_review.rs`; `e2e/pull-review.spec.ts`; `scripts/check-pull-review-mutations.py` | 151 |  |
| Read-only file reader with masking, images and size caps | done | `docs/code-editor.md:1437` | `src/code/fileRead.ts`; `src/code/LaneFiles.tsx`; `src-tauri/src/lib.rs` lane_file:2663 | 149 |  |
| Reply, Resolve and Reopen thread, Comment on lines, Close and Reopen request, each behind one exact approval | done | `docs/code-editor.md:2313` | `src/tasks/PullReplyEditor.tsx`; `src/tasks/pullReply.ts`; `src-tauri/src/pull_replies.rs` (Ledger); `e2e/pull-replies.spec.ts` | 158, 75 |  |
| Restack fills the lane's box with a message naming every request, unsent | done | `docs/code-editor.md:2349` | `src/tasks/PullStackPanel.tsx:52`; `src/tasks/pullStack.ts` | 159 |  |
| Review scopes: All changes, Not committed, Commits | done | `docs/code-editor.md:1455` | `src/code/PaneDiff.tsx`; `src/code/paneReview.ts`; `src-tauri/src/lane_diff.rs` REVIEW_COMMITS:30; `src-tauri/src/lib.rs` lane_review:2670 | 146 |  |
| Save with the opened bytes' hash and a conflict banner (Keep editing, Load from disk, Overwrite) | done | `docs/code-editor.md:3603` | `src-tauri/src/lane_file_write.rs`; `src-tauri/src/lane_files.rs`; `src-tauri/src/lib.rs` lane_file_save; `scripts/check-file-editor-mutations.py` | 165 |  |
| Scripts get MANUT, PARADEV and SUPERSET path and name variables | done | `docs/code-editor.md:1636` | `src-tauri/src/lane_scripts.rs`:355 (prefixes by format!) | 145 |  |
| Search in files | done | `docs/paradev-parity.md:171` | `src/code/LaneFiles.tsx`, `src-tauri/src/lane_files.rs` | 149 |  |
| Select diff lines and send them to an agent with the file and the lines | done | `docs/paradev-parity.md:150` | `src/chat/activity/diffNote.ts` | 146, 97 |  |
| Setup card shows every command; Allow keeps a digest | done | `docs/code-editor.md:1599` | `src/code/LaneScriptCards.tsx`; `src/code/laneScripts.ts`; `src-tauri/src/lane_scripts.rs` allow file:209 setup limit 600 s:429; `src/sessions/sessions.ts` requestLaneScripts | 145 |  |
| Split and unified layouts | done | `docs/paradev-parity.md:148` | `src/chat/activity/diffLayout.ts`, `src/code/diffPrefs.ts` | 146 |  |
| Stack chip (Stack 3 - All green) on the Tasks row, the lane row and header, and above the review | done | `docs/code-editor.md:2343` | `src/tasks/StackChip.tsx`; `src/tasks/stack/pull-request-stack.ts`; `src-tauri/src/pull_stacks.rs`; chips at `PullsView.tsx:139,` code/Lanes.tsx:537, code/LaneStep.tsx:116 | 159 |  |
| Start lane on this request: fetch the head as a branch of its own, never forced | done | `docs/code-editor.md:2384` | `src/tasks/PullsView.tsx:243`; `src-tauri/src/lane_source.rs` (pull_refs); `src-tauri/src/lane.rs:1087` (FETCH_LIMIT); `e2e/lane-from-branch.spec.ts` | 147 |  |
| Tasks > Pull requests: open requests of every Code-page project in readiness bands | done | `docs/code-editor.md:2275` | `src/tasks/PullsView.tsx`; `src/tasks/board.ts` (readiness); `src-tauri/src/pulls.rs` (board_argv, parse_board); `e2e/pull-requests.spec.ts` | 100, 100b |  |
| Teardown before removal: Allow or Skip, two-minute limit | done | `docs/code-editor.md:1620` | `src-tauri/src/lane_scripts.rs` TEARDOWN_WAIT 120s; `src-tauri/src/lane.rs` lane_scripts_running:1488; `src-tauri/src/lane_clean.rs`:200 | 145 |  |
| Tests chip shows the last run, its time, command and stale note | done | `docs/code-editor.md:1519` | `src/code/lane.ts` laneTests:284; `src/code/LanePane.tsx` VIEWS | 27, 51 |  |
| Tests view beside the lane: last run's result, when it finished, its command, the lines the runner said were wrong and the end of its output | done | `docs/code-editor.md:28` | `src/code/LanePane.tsx`; `src/code/lane.ts` (laneTests:284) | 51, 250 |  |
| The editor says the lane's agent may be changing files while a turn runs | done | `docs/code-editor.md:3627` | `src/code/FileEditor.tsx`; i18n files.* | 165 |  |
| The first visit's browser spec and visual check | done | `docs/code-editor.md:109` | `e2e/code-first-visit.spec.ts` | 167j |  |
| The lane pane's edge keys: Left and Right resize, Return resets | done | `docs/keys.md:74-75` | `src/code/PaneEdge.tsx` (arrows, Shift 64, Return and double click reset) | 167f |  |
| The list or one file at a time, with Prev and Next | done | `docs/code-editor.md:1465` | `src/code/paneReview.ts`; `src/code/PaneDiff.tsx` | 146 |  |
| The pane dragged to its width, kept on this Mac | done | `docs/paradev-ux.md:282` | `src/code/PaneEdge.tsx`, `src/code/paneState.ts` | 167f |  |
| The ship control: the lane's next step in its top bar | done | `docs/paradev-ux.md:264-266` | `src/code/LaneStep.tsx`, `src/code/Review.tsx` | 167e |  |
| Try again after a failed read of the lane's folder | done | `docs/code-editor.md:1484` | `src/code/useLaneFolder.ts`; `src/i18n/en/lane.ts`:179 | 167h |  |
| Unified or side by side layout with numbered lines | done | `docs/code-editor.md:1460` | `src/chat/activity/diffLayout.ts`; `src/code/diffPrefs.ts` (manut.pane.diff); `src/code/PaneDiff.tsx` | 146 |  |
| Viewed boxes, Collapse all, Expand all, generated files folded | done | `docs/code-editor.md:1471` | `src/code/viewedDiff.ts` LOCKS:27; `src/code/diffPrefs.ts`; `src/i18n/en/lane.ts`:199-200 | 167h |  |
| Viewed marks with their count, cleared when the file changes again | done | `docs/paradev-ux.md:260-262` | `src/code/viewedDiff.ts` (`setViewed`, `viewedCount`), `src/code/PaneDiff.tsx` | 167h |  |

### Terminals

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| Kept lanes for oh-my-pi, the ACP agents and custom agents | missing | `docs/terminal-daemon.md:810-813` | those lanes stay local | proposed 268 | a replay of how each is made has to be proved first |
| Reconnecting to the helper in the same run after its connection dies | missing | `docs/terminal-daemon.md:831` | the lane shows Running without its history until the next launch | proposed 267 |  |
| Switch a running session between chat and terminal, keeping its context | partly | `docs/paradev-parity.md:127` | `src-tauri/src/sessions.rs` (`resume_args`) | proposed 258 | Carry the conversation over for Codex and the other agents. |
| Terminals and lanes that live through a quit and an update | owner | `docs/terminal-daemon.md` | `src-tauri/src/term_daemon/`, off: `src-tauri/src/term_daemon/settings.rs:43` `enabled()` is false unless set | 153a to 153m | 153j: the owner's check on a signed build, then on by default |
| The Dock's Quit asks before keeping terminals | owner | `docs/terminal-daemon.md:939-941` | Quit from the Dock sends `terminate:` and keeps what the helper holds | 153j | needs `applicationShouldTerminate:`, left with 153j |
| A daemon key outside the keychain for unsigned builds | later | `docs/terminal-daemon.md` | none | 153k |  |
| A search for a file by name from a terminal path | later | `docs/code-editor.md:3536` | unchecked | 148 | none |
| An agent whose terminal died is resumed by itself | later | `docs/paradev-parity.md:105` | `src-tauri/src/sessions.rs` (`resume_args`: Claude Code, OmO, DeepSeek Harness) | none |  |
| bareWebUrl links in a terminal | later | `docs/code-editor.md:3535` | `src/sessions/term/` (no bareWebUrl) | 148 | A dependency |
| Checkpoints at idle moments, a helper at login, previews kept, Linux .deb | later | `docs/terminal-daemon.md:1231-1233` | none | none | the doc's own later list |
| Mark a terminal unread | later | `docs/paradev-parity.md:115` | none found | 94 |  |
| Needs-you hooks for terminals on Windows and in an AppImage | later | `docs/code-editor.md:3493` | `src-tauri/src/claude_usage.rs` (the restriction itself unchecked) | 152 | none |
| Surviving a restart, a logout or a kill; phone terminals, lane scripts and previews kept | later | `docs/terminal-daemon.md:59-67` | none | none | by design |
| The same give-back for an agent the person starts by hand inside a Shell row | later | `docs/code-editor.md:3517` | `src/sessions/term/engine-reclaim.ts` | 148 | none |
| Word and styled-text links and the whole-line fallback | later | `docs/code-editor.md:3535` | `src/sessions/term/link-fallbacks.ts` | 148 | none |
| + menu offers Chat with Kit and In a terminal for each agent | done | `docs/code-editor.md:1331` | `src/sessions/SessionsSection.tsx` (+ menu :605, :708) | 66 |  |
| A Claude Code terminal reports Working, Needs you and done through one-run hooks and a status relay | done | `docs/code-editor.md:3471` | `src-tauri/src/claude_usage.rs:295` (terminal_session_settings); `src-tauri/src/terminal_status.rs`; `src-tauri/tests/terminal_status_relay.rs` | 152 |  |
| A waiting terminal shows a dot and appears in Needs you with a menu count | done | `docs/code-editor.md:3487` | `src/pages/NeedsPage.tsx:89-93`; `src/sessions/agents.ts`; `e2e/terminal-needs-you.spec.ts` | 152 |  |
| A warning before closing a running terminal | done | `docs/paradev-parity.md:109` | `src/sessions/CloseToasts.tsx` | none |  |
| Cmd+click on a file path in a terminal opens it in the editor at the line | done | `docs/code-editor.md:3522` | `src/sessions/term/engine-paths.ts`; `link-parsing.ts`; `link-fallbacks.ts`; `src-tauri/src/lib.rs` session_files_in_folder; `e2e/term-path-links.spec.ts` | 148, 107 |  |
| Cmd+click on a file path with its line and column | done | `docs/paradev-parity.md:111` | `src/sessions/term/engine-paths.ts`, `file-location.ts`, `link-parsing.ts` (same folder) | 148 |  |
| Cmd+click on a web address | done | `docs/paradev-parity.md:110` | `src/sessions/term/engine-links.ts` | none |  |
| Control+1 to Control+9 run the first nine scripts, with key caps, tooltips and aria-keyshortcuts, plus palette actions | done | `docs/code-editor.md:3427` | `src/app/keys.ts` (family script); `src/palette/registry.ts:138-139` | 160, 167d |  |
| Copy by Ghostty's whitespace rules | done | `docs/code-editor.md:3537` | `src/sessions/term/engine-copy.ts`; `e2e/term-copy.spec.ts` | 148 |  |
| Copying that trims trailing spaces and joins wrapped lines | done | `docs/paradev-parity.md:112` | `src/sessions/term/engine-copy.ts` | 148 |  |
| Every script list is checked for agent launches on Save and before every run | done | `docs/code-editor.md:3442` | `src-tauri/src/terminal_scripts.rs` (check, start_with); `src-tauri/src/lane_scripts.rs:126`; `src-tauri/src/lib.rs` terminal_script_check | 160, 145 |  |
| Find, clear and scroll to the bottom | done | `docs/paradev-parity.md:108` | `src/sessions/term/engine-find.ts` | none |  |
| Fork a session with the agent's own fork | done | `docs/paradev-parity.md:106` | `src/sessions/ForkLaneAction.tsx`, `src-tauri/src/agent_chat/live.rs` (`start_lane_with`, `fork` flag), `src/i18n/en/lane.ts` (`lane.fork.action`) | 157 |  |
| In a terminal: the Shell, installed agents and More agents with install lines | done | `docs/code-editor.md:641` | `src/sessions/newMenu.ts` (openNewSessionMenu:60); `src/sessions/terminals.ts` | 66 |  |
| Keyboard and mouse input modes given back when an agent dies uncleanly | done | `docs/code-editor.md:3505` | `src/sessions/term/engine-reclaim.ts`; `src/sessions/term/leaked-input-modes.ts`; `e2e/term-reclaim.spec.ts` | 148 |  |
| Return starts an ended shell again | done | `docs/paradev-ux.md:284,` `docs/keys.md:69` | `src/sessions/shellReturn.ts` | 167f |  |
| Saved terminal scripts: a Scripts sheet and bar, one tab in order or split panes | done | `docs/code-editor.md:3412` | `src/terminal/ScriptBar.tsx`; `src/terminal/scripts.ts` (SCRIPTS_KEY); `src/terminal/scriptTypes.ts`; `src/terminal/host.ts:88`; `e2e/terminal-scripts.spec.ts` | 160 |  |
| Script commands go to the terminal as the person's typing, not through the dial | done | `docs/code-editor.md:3433` | `src-tauri/src/terminal_scripts.rs` (start_with); `src/terminal/host.ts` | 160 |  |
| Setup and teardown run in a PTY with /bin/sh, last 64 KiB kept | done | `docs/code-editor.md:1609` | `src-tauri/src/lane_scripts.rs`; `src/code/LaneScriptCards.tsx` | 145 |  |
| Split keys for the terminal panel and a session's split panes | done | `docs/paradev-ux.md:283-284,` `docs/keys.md:24-26` | `src/app/keys.ts` (`terminal-split-right`, `terminal-split-down`), `src/sessions/SplitView.tsx` | 167f, 99 |  |
| Tabs and splits | done | `docs/paradev-parity.md:103` | `src/terminal/layout.ts`, `src/terminal/Panel.tsx`, `src/sessions/SplitView.tsx` | none |  |
| Terminal scripts: saved commands in a bar, Control+1 to Control+9 | done | `docs/paradev-parity.md:114` | `src/terminal/ScriptBar.tsx`, `src/app/keys.ts` (`script`) | 160 |  |
| The keyboard and mouse given back when an agent dies uncleanly | done | `docs/paradev-parity.md:113` | `src/sessions/term/engine-reclaim.ts`, `src/sessions/term/leaked-input-modes.ts` | 148 |  |
| The terminal: Kit runs commands here, and you can type too | done | `docs/code-editor.md:150` | `src/sessions/term/` (folder); `src/terminal/Panel.tsx`; `src/sessions/terminals.ts` | 66 |  |

### Sessions and history

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A job's three answers to "not yet": Something was wrong, Do this whenever, Replay as a test | partly | the canvas's Job.dc.html, "A job, two depths"; row 237a | `src/pages/JobPage.tsx`, `src/pages/jobActions.ts`; `jobs.replay` in `src/runtime/mock/host.ts` | 237a | On Connected, Replay as a test waits for an API route that runs a task as a draft, a correction message is refused until the connected runtime takes thread messages, the routine button is hidden, and the correction is kept in the job's conversation rather than on the job itself |
| A closed lane's conversation in the + menu's past conversations | missing | `docs/code-editor.md:3344` | `src/sessions/newMenu.ts`; `src-tauri/src/past_chats.rs` (lists by project folder); import never offers folders under ~/.manut (doc 3566-3567) | proposed 256 | Map a lane's conversation to its project |
| A file both sides changed in the same way no longer counted as needing both | missing | `docs/code-editor.md:3364` | `src-tauri/src/git_moved.rs` (a rename counts as delete plus add, doc 2793) | proposed 253 | Compare the blobs |
| A kept folder whose repository moved on disk is listed again | missing | `docs/code-editor.md:3342` | `src/code/KeptLanes.tsx` (a moved repository unchecked) | proposed 256 | Re-find the repository or let the person point to it |
| A mocha run whose counts the shell's 8 KiB tail cut off | done | `docs/code-editor.md:1375` | `src-tauri/src/agent_chat/subagents.rs` (OUTPUT_TAIL, now 64 KiB); `src-tauri/src/agent_chat/claude.rs` (`a_mocha_runs_counts_survive_the_tail_though_they_come_before_its_failures`) | 250 |  |
| A skill that is a link, or a nested repository, in the developer's folder, which a lane leaves behind | missing | `docs/code-editor.md:3320` | `src-tauri/src/lane_config.rs` (links, files over 1 MiB and more than 200 files stay behind, doc 2495-2496) | proposed 257 | Copy resolved content safely |
| Ask Kit to fix it on a lane, and the effort word | missing | `docs/code-editor.md:3351` | no such words in `src/i18n/en` (only lane.tag.testsFailed and lane.line.failed*) | proposed 252 | A lane action and a label |
| Asks that still name no path (a search with no folder, a wide Glob, oh-my-pi's own edit, an ACP agent's search or move) | partly | `docs/code-editor.md:3565` | `src-tauri/src/ask_tool.rs` (item 234b: Claude Code's Grep and Glob name the folder they search and a pattern's own start, oh-my-pi's edit its file, where it moves and a delete; an address is read as outside, `src/code/ask.ts`). An ACP agent's search or move, oh-my-pi's patch-input edits and its searches still name none | 234b | Read an ACP agent's search and move per agent |
| Bring a kept folder's changes into the developer's folder (a diff to apply) | missing | `docs/code-editor.md:3340` | `src/code/KeptLanes.tsx` | proposed 256 | A diff-and-apply action |
| Closing a lane says at that moment that its folder is kept | missing | `docs/code-editor.md:3345` | i18n lane.kept.* (shown only in the kept list) | proposed 256 | A note at close |
| Counts for a kept folder past the newest 20 of its repository | missing | `docs/code-editor.md:3340` | `src-tauri/src/lane.rs:67` (STATUS_MAX 20); i18n lane.kept.unread | proposed 256 | Read more than 20 or read lazily |
| More test runners than the nine: Cypress, ava, deno test, cargo nextest | done | `docs/code-editor.md:1436` | `src/code/testRun.ts` (thirteen runners; Cypress read from its source, the other three from real runs) | 250 |  |
| Open an existing project from GitHub | missing | `docs/code-editor.md:132` | none found | proposed 258 | Add a clone-from-GitHub step to adding a project; trying it for real needs the owner's GitHub account. |
| Remove a lane's folder from its own row while the session is listed | missing | `docs/code-editor.md:3339` | `src/code/KeptLanes.tsx` (Remove from the kept list only); `src/code/Lanes.tsx` has no remove action | proposed 256 | A row action |
| The developer's uncommitted changes come into a new lane's folder, or ask first | missing | `docs/code-editor.md:3334` | i18n lane.note.leftOne and lane.note.leftMany say how many did not come along; `src-tauri/src/lane_config.rs` | proposed 257 | A choice at lane start |
| The main-moved note for a lane whose folder has left its branch | missing | `docs/code-editor.md:3360` | `src-tauri/src/lib.rs:1692` (session_main_moved takes cwd, base, show; no branch) | proposed 253 | A branch argument in Rust |
| The merge's result shown by the app as a diff after Kit merges | missing | `docs/code-editor.md:3363` | `src/code/moved.ts:179` (mergeAsk asks Kit to show it) | proposed 253 | An app-drawn diff |
| Waiting issue lanes resumed after an app restart | missing | `docs/code-editor.md:2264` | unchecked (doc only) | proposed 259 | Keep or rebuild the queue at start |
| A check failed after the pull request: "Pull request 12: lint failed. Tests passed." | partly | `docs/code-editor.md:134` | `src/code/LaneStep.tsx` (requestWords:75); `src/tasks/board.ts` (checksWord:40, reviewWord:49); `src/tasks/TasksPage.tsx` | 75, 167e; proposed 252 | Name each failing and passing check on the lane; it now says only a count (n failing, n running, passed). |
| A session with no project, in a scratch folder with git | partly | `docs/paradev-parity.md:86` | `src-tauri/src/new_project.rs`, `src/code/NewProject.tsx` | 100b; proposed 258 | A coding chat that starts with no project folder, in a scratch folder. |
| Comment on a request's lines straight to an agent, making a workspace when it has none | partly | `docs/paradev-parity.md:158` | `src/tasks/pullReview.ts`, `src/tasks/message.ts`, `src/i18n/en/prs.ts` (Address comments with Kit, Start lane on this request) | 151, 147; proposed 254 | Select lines on a request's own diff and send them as a note to a lane. |
| Lanes band with New lane and a row per lane | partly | `docs/code-editor.md:20` | `src/code/Lanes.tsx`; `src/code/KitPanel.tsx` (KitPanel:267); `src/sessions/SessionsSection.tsx` (ChatWay:704) | 66, 68, 162, 167a; proposed 252 | The row shows "Kit · Claude Code" and no effort word; an engineer could show the dial's level beside the agent. |
| Pin, and drag to reorder | partly | `docs/paradev-parity.md:87` | `src/sidebar/rows.ts` (`pinned?: number`), `src/sidebar/selection.ts` | proposed 258 | Drag to reorder rows (pin is built). |
| Row names the other branch when Kit switched the lane's folder | partly | `docs/code-editor.md:1326` | `src/i18n/en/lane.ts` lane.noBranch:13 and lane.note.made:42 only; `src/code/laneBranch.ts` workDir | 47; proposed 253 | Confirm or add the row line that shows the branch after Kit switched the folder. |
| Select several to delete or group | partly | `docs/paradev-parity.md:91` | `src/sidebar/selection.ts`, `src/code/KeptLanes.tsx` | 94; proposed 256 | Remove several lane folders in one go. |
| Working on your plan: "Costs nothing from the AI budget." | partly | `docs/code-editor.md:141` | `src/sessions/sessions.ts` (a session runs on the person's own CLI sign-in); no words about the plan found | proposed 252 | Say on the lane that it runs on the developer's own plan and costs nothing from the AI budget. |
| Bringing the chat back with the files after a rewind | owner | `docs/code-editor.md:3325` | `src/code/BringBack.tsx` (the panel says the chat stays); `src-tauri/src/turn_files.rs` | proposed 293 | A decision on claude --resume --fork-session or Codex thread/fork (each adds a thread to the developer's own history) |
| Kit asking for a secret, kept in this Mac's keychain without Kit seeing it | owner | `docs/code-editor.md:3385` | no keychain code in `src/code`; i18n kit.sample.vault | proposed 293 | A keychain item per project written from a password field (Rust), once the owner says where a developer's secrets live (docs/code-editor.md:3386, under "Left for later" at :3303, whose heading no longer says no owner is needed) |
| The dial for a session in its own terminal (the shell starts the agent with the dial's permission mode and allowed commands) | owner | `docs/code-editor.md:3322` | `docs/plan.md:107` (row 30); code unchecked (doc 3323-3324 says it widens the shell's fixed argument list) | 30 | The owner's call, then Rust and its own review |
| A lane switcher key on Windows and Linux | later | `docs/keys.md:45-47` | `src/app/keys.ts` (empty list off macOS) | 167c; proposed 294 |  |
| A person's own overrides (`config.local.json`, implicit `setup.sh`) | later | `docs/paradev-parity.md:92` | none found | none |  |
| Bring existing worktrees in | later | `docs/paradev-parity.md:97` | none found | none |  |
| Chord parser accepts Tab | later | `docs/code-editor.md:1208` | `src/app/keys.ts` (no Tab in the chord parser) | none | Teach the chord parser Tab. |
| Dragging a card between columns, or any write path for a lane's state | later | `docs/code-editor.md:50` | none found (by design) | none | The docs rule it out: no column has a write path for a lane's state. |
| Issues from GitHub and Linear, a workspace for each | later | `docs/paradev-parity.md:203` | `src/tasks/message.ts`, `src/tasks/lanes.ts` (`startTaskLane`), `src/tasks/types.ts` (sources are github and gitlab) | 161 | GitHub and GitLab only, on purpose: Linear waits for a runtime that brings its own Linear link (`src/tasks/types.ts:12-14`) |
| Rewind for a session in its own terminal or for other agents | later | `docs/code-editor.md:3332` | `src/sessions/rewind.ts` (REWINDS: claude, codex) | none | none |
| Rewinding a turn sent before the app or the agent restarted | later | `docs/code-editor.md:3330` | `src-tauri/src/turn_files.rs` (snapshots go when the agent starts again, doc 3053-3054) | none | none |
| The branch and title named from the prompt by a model | later | `docs/paradev-parity.md:84` | none found | none |  |
| A board card opens its lane through the same openLane; an asking lane opens with its card in view | done | `docs/code-editor.md:46` | `src/code/Lanes.tsx` (openLane:307) | 162 |  |
| A board of workspaces by state | done | `docs/paradev-parity.md:88` | `src/code/laneBoard.ts`, `src/code/Lanes.tsx` | 162 |  |
| A developer's first visit to the Code page asks three things in place | done | `docs/paradev-ux.md:339` | `src/code/FirstVisit.tsx` | 167j |  |
| A first-launch offer to bring over Claude Code and Codex folders as projects, and History's Bring over... | done | `docs/code-editor.md:3547` | `src-tauri/src/import_past.rs`; `src/importPast/offer.ts` (IMPORT_KEY); `src/importPast/ImportPast.tsx`; `e2e/import-past.spec.ts` | 101e |  |
| A helper lane starts from a snapshot of its lead's folder | done | `docs/code-editor.md:1822` | `src-tauri/src/lane_helper.rs` REFS; `src/jobs/helperRuns.ts` | 102f, 102h |  |
| A lane copies untracked agent config (.mcp.json, CLAUDE.md, .claude, AGENTS.md, .codex) into its folder | done | `docs/code-editor.md:2489` | `src-tauri/src/lane_config.rs` (PROJECT_FILES: 16 names for Claude Code and Codex; bring) | 72, 89 |  |
| A lane's folder is removed only when nothing would be lost | done | `docs/code-editor.md:1869` | `src-tauri/src/lane_clean.rs`:200; `src-tauri/src/lane.rs` | 73, 86, 90 |  |
| A lane's folder stays through the agent's end, Restart and app restart | done | `docs/code-editor.md:1938` | unchecked | 47 |  |
| A lane's row shows its pull request, matched by branch | done | `docs/code-editor.md:1104` | `src/tasks/pulls.ts` useLanePulls:184; `src/code/Lanes.tsx` lane-pr:534 | 94, 100 |  |
| A merge queue | done | `docs/paradev-parity.md:162` | `src/tasks/host.ts:363` (`queue: n.isMergeQueueEnabled`), `src/tasks/pullStack.ts` (`usesMergeQueue`) | 159 |  |
| A new lane's draft lists what can be opened there, each with its key | done | `docs/paradev-ux.md:362` | `src/code/LaneOpens.tsx` | 167g, 167d |  |
| A new workspace from a new branch, an existing branch or a pull request | done | `docs/paradev-parity.md:82` | `src-tauri/src/lane_source.rs`, `src/code/FromBranch.tsx`, `src/tasks/lanes.ts` (`startTaskLane`) | 147 |  |
| A pi or OmO session saved before item 170 comes back ended, with no Restart or Resume | done | `docs/code-editor.md:797` | `src/sessions/SessionView.tsx` (Ended); `src/sessions/terminals.ts` | 170 |  |
| A project's own files run nothing by themselves | done | `docs/paradev-parity.md:42` | `src-tauri/src/lane_scripts.rs`, `src/code/LaneScriptCards.tsx` | 145 |  |
| A pull request's state on a row | done | `docs/paradev-parity.md:90` | `src/code/Lanes.tsx` (`useLanePulls`, `RequestStackChip`) | 76, 100 |  |
| A request's description and checks | done | `docs/paradev-parity.md:154` | `src/tasks/PullsView.tsx`, `src-tauri/src/pulls.rs` | 100 |  |
| A request's whole diff | done | `docs/paradev-parity.md:155` | `src/tasks/PullReviewPane.tsx` (draws `PaneDiffView` over the whole diff) | 151 |  |
| A session started in a monorepo's subfolder | done | `docs/paradev-parity.md:96` | `src-tauri/src/lane_files.rs:89` | none |  |
| A snapshot of the folder's files when a turn starts and ends | done | `docs/code-editor.md:3033` | `src-tauri/src/turn_files.rs` (LIMITS: 20 snapshots, 50,000 files, 50 MB file, 1 GB; refs/manut/snapshots) | 26 |  |
| A worktree and a branch for each task, several at once | done | `docs/paradev-parity.md:80` | `src-tauri/src/lane.rs` (`make_with`) | none |  |
| Ahead and behind counts on a row | done | `docs/paradev-parity.md:89` | `src/code/LaneSync.tsx`, `src-tauri/src/lane_remote.rs` | 146 |  |
| An agent's command or a chat kept as a draft until the person sends | done | `docs/paradev-parity.md:140` | `src/code/NextStep.tsx`, `src/sessions/newMenu.ts` | none |  |
| An empty Code page that offers the next step | done | `docs/paradev-ux.md:358-360` | `src/code/NextStep.tsx`, `src/i18n/en/nextstep.ts` | 167g |  |
| Archive a chat or lane, bring it back from the archive | done | `docs/code-editor.md:1061` | `src/pages/HistoryPage.tsx`; `src/sidebar/RowMenu.tsx`; `src/code/Lanes.tsx` LaneMore | 76 |  |
| Board columns in the switcher's order, empty columns say "No lanes here." | done | `docs/code-editor.md:34` | `src/code/laneBoard.ts` (BOARD_COLUMNS:4, boardColumns:9); `src/code/switcherCycle.ts` (bucketLanes:10) | 162, 167c |  |
| Bring it back: the files as they were just before a rewind, with a changed-by-hand list | done | `docs/code-editor.md:3071` | `src/code/BringBack.tsx`; `src-tauri/src/turn_files.rs` (turn_files_back_preview, turn_files_bring_back); `e2e/kit-bring-back.spec.ts` | 39 |  |
| Bring over Claude Code and Codex work opens item 101e's offer, bringing nothing over | done | `docs/code-editor.md:89` | `src/code/FirstVisit.tsx` (onBring) | 101e, 167j |  |
| Close and reopen a request | done | `docs/paradev-parity.md:163` | `src/i18n/en/prs.ts` (Close request, Reopen request) | 158 |  |
| Code mode: side menu lists every project's lanes, grouped | done | `docs/code-editor.md:1117` | `src/sidebar/MenuLanes.tsx`; `src/sidebar/laneGroups.ts` menuLaneGroups menuLanesFrom; `src/sidebar/Sidebar.tsx`:221; `src/code/codeProject.ts` | 167a |  |
| Code opens on the Lanes band with New lane over an empty state | done | `docs/design-audit.md:52` | `src/pages/CodePage.tsx`, `src/code/Lanes.tsx`, `src/code/NextStep.tsx` | 85i, 122 |  |
| Code page lists coding sessions and terminals by folder, then the Tasks row | done | `docs/code-editor.md:8` | `src/pages/CodePage.tsx`; `src/sessions/sessions.ts`; `src-tauri/src/agent_chat/mod.rs` | 66 |  |
| Continue with...: a new chat in the same lane with the old chat's context unsent | done | `docs/code-editor.md:3290` | `src/sessions/continueWith.ts`; `src/sessions/ContinueMenu.tsx` | 97 |  |
| Done for now settles a row; an ask always brings it back | done | `docs/code-editor.md:1056` | `src/sidebar/rows.ts` settleRows placeOf; `src/sidebar/RowsWatcher.tsx` | 76 |  |
| Each lane on its own branch in its own git worktree; nothing is live | done | `docs/code-editor.md:21` | `src/code/laneBranch.ts`; `src-tauri/src/lane.rs`; `src/sessions/sessions.ts` (startLane:392) | 27, 47 |  |
| Each lane works in a git worktree of its own, on its own branch | done | `docs/code-editor.md:1781` | `src-tauri/src/lane.rs` lane_worktree; `src/code/laneBranch.ts` workDir LANE_FOLDER | 47 |  |
| Each workspace's paths and name as variables in its terminals | done | `docs/paradev-parity.md:94` | `src-tauri/src/lane_scripts.rs` (MANUT_, PARADEV_, SUPERSET_ names) | 145 |  |
| Every request of the projects, with filters and a checks summary | done | `docs/paradev-parity.md:153` | `src/tasks/PullsView.tsx` | 100 |  |
| Files changed by hand since the turn are listed and kept unless unticked | done | `docs/code-editor.md:3061` | `src-tauri/src/turn_files.rs` (turn_files_preview); `src/sessions/RewindPanel.tsx` | 26 |  |
| Fix checks with an agent, Address comments with an agent | done | `docs/paradev-parity.md:157` | `src/i18n/en/prs.ts` (Fix checks with Kit, Address comments with Kit), `src/tasks/pullReview.ts` | 151 |  |
| From a branch: start a lane from a local or remote branch, listed without fetching | done | `docs/code-editor.md:662` | `src/code/FromBranch.tsx` (:28); `src-tauri/src/lane_source.rs` (branches:53); `src/code/laneBranch.ts` | 147 |  |
| Held lane switcher on Option+Command+L, order frozen in a hold | done | `docs/code-editor.md:1219` | `src/app/keys.ts` lane-switcher:116; `src/code/LaneSwitcher.tsx`; `src/code/switcherState.ts`; `src/code/switcherCycle.ts` | 167c |  |
| Issue lanes wait for a place under the memory cap and share the helper admission list | done | `docs/code-editor.md:2262` | `src/jobs/helperRuns.ts` (taskCounts, queueTaskLane); i18n helpers.run.st.waiting | 161, 102h, 102d |  |
| Kit's folders kept under the lanes, with Show folder and Remove | done | `docs/code-editor.md:20` | `src/code/KeptLanes.tsx` (KeptLanes:207); `src-tauri/src/lane.rs` | 47, 162 |  |
| Landing a helper lane's work into the lead, undoable | done | `docs/code-editor.md:1860` | `src-tauri/src/lane_land.rs` | 102g |  |
| Lane folders live under ~/.manut/lanes with a record each | done | `docs/code-editor.md:1799` | `src-tauri/src/lane.rs`; `src-tauri/src/lane_clean.rs` | 47, 73 |  |
| Lane from an existing branch or a remote branch | done | `docs/code-editor.md:1787` | `src/code/FromBranch.tsx`; `src/code/laneBranch.ts`; `src-tauri/src/lane.rs` | 147 |  |
| Lane gets its own branch and folder; refuses unsafe folders | done | `docs/code-editor.md:1322` | `src-tauri/src/lane.rs` lane_worktree; `src-tauri/src/lib.rs` lane_worktree:2612; `src/code/laneBranch.ts` workDir; `src/i18n/en/lane.ts` lane.noBranch:13 | 47 |  |
| Lane row: status dot, More menu, right-click, drag into chat | done | `docs/code-editor.md:1133` | `src/sidebar/MenuLanes.tsx`; `src/code/LaneDot.tsx`; `src/code/Lanes.tsx` LaneMore | 167a, 167b |  |
| Lane states: Needs you, Working, Failed, Checked, Tests failed, Not confirmed | done | `docs/code-editor.md:1283` | `src/code/lane.ts` LaneStatus laneStatus:156-173 | 27 |  |
| Lane switcher on Option+Command+L, settable, None shown, palette Switch lanes | done | `docs/keys.md:35,` `docs/keys.md:41-43` | `src/app/keys.ts` (`lane-switcher`), `src/palette/registry.ts` (`do:lane-switcher`), `e2e/lane-switcher.spec.ts` | 167c, 99 |  |
| Lanes in the side menu in the code mode | done | `docs/paradev-ux.md:141-142` | `src/sidebar/MenuLanes.tsx`, `src/sidebar/rows.ts`, `e2e/kit-lanes.spec.ts` | 167a |  |
| Let Kit merge and Show me both | done | `docs/code-editor.md:2807` | `src/code/moved.ts:179` (mergeAsk); `src/code/MainMoved.tsx` | 29 |  |
| Main-moved note on each lane's row naming files both sides changed | done | `docs/code-editor.md:2795` | `src-tauri/src/git_moved.rs`; `src-tauri/src/lib.rs` session_main_moved; `src/code/MainMoved.tsx`; `src/code/moved.ts`; `src/code/KitPanel.tsx:239`; `e2e/kit-lane-moved.spec.ts` | 29, 27 |  |
| Make again: a kept folder starts a fresh lane from its kept branch | done | `docs/code-editor.md:674` | `src/code/KeptLanes.tsx` (Make again symbol unchecked) | 147 |  |
| Merge with a method | done | `docs/paradev-parity.md:160` | `src/code/PullMerge.tsx`, `src/code/reviewAsk.ts` | 75 |  |
| New lane opens the same + menu with the project's folder chip | done | `docs/code-editor.md:645` | `src/code/KitPanel.tsx` (openNewSessionMenu at :289); `src/sessions/newMenu.ts` (openNewSessionMenu:60) | 68 |  |
| Not looked at: bold title and finish line until opened | done | `docs/code-editor.md:1170` | `src/sessions/sessions.ts` unseen windowWatched; `src/code/laneMark.ts`; `src/i18n/en/lane.ts`:36-37 (Finished at, Not opened yet) | 167b |  |
| Nothing live changes: the panel warns when a push, publish or deploy happened or the branch has new commits | done | `docs/code-editor.md:3064` | `src/sessions/RewindPanel.tsx`; `src/code/command.ts` | 26 |  |
| One lane, one working agent between linked chats | done | `docs/code-editor.md:3293` | `src/sessions/continueWith.ts` (linkedOf) | 97 |  |
| One mark a lane, decided once | done | `docs/paradev-ux.md:226-227` | `src/code/laneMark.ts`, `src/code/LaneDot.tsx`, `e2e/lane-mark.spec.ts` | 167b |  |
| One mark per lane, the same in band, menu, palette, header | done | `docs/code-editor.md:1151` | `src/code/laneMark.ts` laneMarkOf:46; `src/code/lane.ts` laneStatus; `src/code/LaneDot.tsx`; `src/palette/registry.ts`:200 | 167b |  |
| Only committed files come along; project agent settings are copied | done | `docs/code-editor.md:1812` | `src/i18n/en/lane.ts` lane.note.leftOne:43 leftMany:44; `src/code/laneBranch.ts`:73; `src-tauri/src/lane_config.rs` | 47, 72 |  |
| Open an existing project from a folder on this Mac; plan mode reads without changing | done | `docs/code-editor.md:132` | `src/sessions/folders.ts`; `src/code/project.ts` | 167j |  |
| Open pull request: push the lane's branch and open its pull request, then Merge, each after one ask | done | `docs/code-editor.md:24` | `src/code/LaneStep.tsx`; `src/code/Review.tsx`; `src/code/reviewAsk.ts`; `src-tauri/src/review.rs` | 75, 76, 100b, 167e |  |
| Opening a lane by row or key answers nothing | done | `docs/code-editor.md:1141` | `src/code/Lanes.tsx` openLane:307; `src/sidebar/MenuLanes.tsx` | 167a |  |
| Palette command Switch lanes opens the switcher without a held key | done | `docs/code-editor.md:1210` | `src/palette/registry.ts`:200; `src/code/LaneSwitcher.tsx` | 167c |  |
| Palette leads with Lanes, ranked with commands and chats | done | `docs/code-editor.md:1200` | `src/palette/rankCommands.ts`; `src/palette/registry.ts`; `src/palette/groups.ts` | 167c |  |
| Past conversations of brought-over folders as History rows, continued like the + menu's | done | `docs/code-editor.md:3577` | `src-tauri/src/past_chats.rs` (recent); `src/importPast/broughtOver.ts` | 101e |  |
| pi and OmO offered nowhere: not in either part of the + menu, More agents, Ask several, Continue with | done | `docs/code-editor.md:793` | `src/sessions/agents.ts` (offeredAgents:242) | 170 |  |
| Pinned rows sit on top in pin order, with a mark | done | `docs/code-editor.md:1050` | `src/sidebar/rows.ts` placeOf; `src/sessions/SessionsSection.tsx`:986 (pinned first); `src/sidebar/laneGroups.ts` | 76 |  |
| Previous and next lane keys | done | `docs/paradev-ux.md:169` | `src/app/keys.ts` (`lane-prev`, `lane-next`) | 167a |  |
| Previous and next lane keys, wrapping, from anywhere | done | `docs/code-editor.md:1139` | `src/app/keys.ts` lane-prev lane-next:104-105; `src/app/shortcuts.ts` stepLane:136 | 167a, 99a |  |
| Ready for review: a lane that finished while the person was elsewhere | done | `docs/paradev-ux.md:227-229` | `src/code/laneMark.ts` (not-looked-at mark from the sessions store's `unseen`, in memory for the run) | 167b |  |
| Removed column holds kept-folder rows with Show folder, Start a lane from here and Remove | done | `docs/code-editor.md:52` | `src/code/KeptLanes.tsx` (board prop) | 162 |  |
| Restore a deleted workspace on its branch | done | `docs/paradev-parity.md:83` | `src/code/KeptLanes.tsx`, `src/code/FromBranch.tsx` | 147 |  |
| Revert this turn: Rewind puts back the files and the chat of a kept turn | done | `docs/code-editor.md:23` | `src/sessions/RewindPanel.tsx`; `src/sessions/rewind.ts` (REWINDS:27); `src-tauri/src/turn_files.rs` | 26 |  |
| Reverted state, and Bring it back reads the lane by tests again | done | `docs/code-editor.md:1300` | `src/code/lane.ts` laneStatus; `src/i18n/en/lane.ts`:33 | 26, 39 |  |
| Reverted, and Bring it back | done | `docs/code-editor.md:70` | `src/code/BringBack.tsx` (BringBack:98); `src/code/lane.ts`; `src/sessions/rewind.ts`; `src-tauri/src/turn_files.rs` | 39 |  |
| Review threads and comments: read, reply, resolve | done | `docs/paradev-parity.md:156` | `src-tauri/src/pull_review.rs`, `src-tauri/src/pull_replies.rs` | 151, 158 |  |
| Rewind: pick a turn, read what goes back, press Rewind once; the agent takes the chat back | done | `docs/code-editor.md:3056` | `src/sessions/RewindPanel.tsx`; `src/sessions/rewind.ts` (REWINDS: claude, codex); `src-tauri/src/turn_files.rs` | 26 |  |
| Row marks kept on this computer, a lane keyed by its folder | done | `docs/code-editor.md:1065` | `src/sidebar/rows.ts` ROWS_KEY applyRow | 76, 94 |  |
| Row menu offers Pin, Snooze, Done for now and Archive | done | `docs/code-editor.md:1044` | `src/sidebar/RowMenu.tsx` rowChoices; `src/sidebar/rows.ts` RowAction placeOf | 76 |  |
| Select issues in Tasks: a checkbox per row and Select all for the visible page | done | `docs/code-editor.md:2241` | `src/tasks/lanes.ts` (toggleIssue, selectAllIssues); `src/tasks/TasksPage.tsx:349,401` | 161 |  |
| Select several rows and act on all with one Undo | done | `docs/code-editor.md:1090` | `src/sidebar/selection.ts`; `src/sidebar/useRowSelect.ts`; `src/sidebar/RowMenu.tsx` | 94 |  |
| Settle a lane when its pull request merges | done | `docs/code-editor.md:1097` | `src/tasks/pulls.ts` mergedFor:125; `src/sidebar/inbox.ts` (merged default on) | 94 |  |
| Settle a quiet chat or lane by itself after N days | done | `docs/code-editor.md:1094` | `src/sidebar/inbox.ts` QUIET_DAYS; `src/sidebar/rows.ts` sweep nextWake settleDue; `src/settings/Settings.slot.tsx` | 94 |  |
| Setup and teardown commands from the repository | done | `docs/paradev-parity.md:92` | `src-tauri/src/lane_scripts.rs`, `src/code/LaneScriptCards.tsx` | 145 |  |
| Side menu lists every project's lanes with one state mark, plus previous and next lane keys | done | `docs/code-editor.md:20` | `src/sidebar/MenuLanes.tsx`; `src/code/laneMark.ts` (laneMarkOf:46); `src/app/keys.ts` (lane-prev and lane-next, Meta+Alt+Arrow on a Mac, :104-105) | 167a, 167b |  |
| Snooze for an hour, tomorrow 9:00 or next Monday 9:00 | done | `docs/code-editor.md:1052` | `src/sidebar/rows.ts` SNOOZES snoozeUntil; `src/pages/HistoryPage.tsx`:242,269; `src/code/Lanes.tsx` laneOrder:396 | 76 |  |
| Snooze until a chat finishes, or until a picked time | done | `docs/code-editor.md:1084` | `src/sidebar/rows.ts` pickedTime snoozeUntil; `src/sidebar/RowMenu.tsx` snoozeChoices | 94 |  |
| Something that keeps running: "Dev server, 42 minutes, port 3000", Stop | done | `docs/code-editor.md:151` | `src/running/RunningPanel.tsx`; `src-tauri/src/running.rs` | 28 |  |
| Sparse checkout for a large repository | done | `docs/paradev-parity.md:95` | `src/settings/SparseFolders.tsx` | 164 |  |
| Stacked requests, Merge stack and Restack | done | `docs/paradev-parity.md:161` | `src-tauri/src/pull_stacks.rs`, `src/tasks/stack/pull-request-stack.ts`, `src/tasks/pullStack.ts` | 159 |  |
| Start a workspace from a request | done | `docs/paradev-parity.md:159` | `src/tasks/lanes.ts`, `src-tauri/src/lane_source.rs` | 147 |  |
| Start in thread for one issue or request from the drawer, and the Me scope t key | done | `docs/code-editor.md:2251` | `src/tasks/lanes.ts` (startTaskLane); `src/tasks/TasksPage.tsx:470`; `src/tasks/MeView.tsx:115` | 161 |  |
| Start N lanes bar: one agent for all selected issues, all descriptions read before any draft | done | `docs/code-editor.md:2245` | `src/tasks/lanes.ts` (startTaskLanes); `src/tasks/TasksPage.tsx:283`; `src/tasks/TaskLanes.tsx` | 161, 102h |  |
| Switcher and palette open a lane and answer nothing | done | `docs/code-editor.md:1225` | `src/code/Lanes.tsx` openLane:307; `src/code/switcherState.ts` | 167c |  |
| The + menu offers each coding agent two ways: Chat with Kit first, then In a terminal | done | `docs/code-editor.md:629` | `src/sessions/SessionsSection.tsx` (ChatWay:704); `src/sessions/agents.ts` (offeredAgents:242, chatAgents:503); `src/sessions/sessions.ts` (draftChat:1391) | 66, 139, 170 |  |
| The board's browser spec: view choice across reloads, opening an asking lane | done | `docs/code-editor.md:59` | `e2e/lane-board.spec.ts` | 162 |  |
| The developer's folder branch, index, stash and HEAD never change | done | `docs/code-editor.md:1954` | `src-tauri/src/lane.rs` (worktree arguments not read) | 47 |  |
| The empty Code page asks "What should Kit build?" with agent, level, folder and branch | done | `docs/code-editor.md:651` | `src/code/NextStep.tsx` (NextStep:318, startNextLane:85) | 167g |  |
| The lane switcher, held to cycle | done | `docs/paradev-ux.md:170` | `src/code/LaneSwitcher.tsx`, `src/code/switcherCycle.ts`, `src/code/switcherState.ts`, `e2e/lane-switcher.spec.ts` | 167c |  |
| The Lanes band has List and Board, remembered on this Mac | done | `docs/code-editor.md:33` | `src/code/laneView.ts` (LANE_VIEW_KEY); `src/code/Lanes.tsx` | 162 |  |
| The main branch moved: "1 file needs both changes", Let Kit merge, Show me both | done | `docs/code-editor.md:133` | `src-tauri/src/git_moved.rs`; `src/code/moved.ts`; `src/code/MainMoved.tsx` (MainMoved:104); `src/code/useMoved.ts`; `src/code/askKit.ts` | 29 |  |
| The same note under Kit's dial for the developer's own folder | done | `docs/code-editor.md:2801` | `src/code/KitPanel.tsx:383`; `e2e/kit-preview-moved.spec.ts` | 29 |  |
| Try another way from here: fork a lane | done | `docs/code-editor.md:1833` | `src/sessions/ForkLaneAction.tsx`; `src-tauri/src/lane_helper.rs` fork:249; `src-tauri/src/agent_chat/live.rs`:292,388,458 | 157 |  |
| Undo for six seconds after a row mark, Cmd+Z | done | `docs/code-editor.md:1078` | `src/sidebar/rows.ts` UNDO_MS undoRows; `src/sessions/CloseToasts.tsx`:54 (row-undo-toast) | 94 |  |
| What opens in the lane: Open a terminal, Open Details, the palette, every shortcut | done | `docs/code-editor.md:677` | `src/code/LaneOpens.tsx` (:66) | 167g, 167d |  |
| Working group under Recent, off by default | done | `docs/code-editor.md:1087` | `src/sidebar/inbox.ts` INBOX_DEFAULTS; `src/settings/Settings.slot.tsx`:688-708; `src/i18n/en/inbox.ts` inbox.working | 94 |  |
| Working: the pill names the real step, with the time | done | `docs/code-editor.md:67` | `src/code/Lanes.tsx`; `src/chat/activity/Activity.slot.tsx`; `src/code/lane.ts` (laneStatus:160) | 167b |  |

### Settings and keys

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| git-annex repository settings checked against automatic work | done | `docs/code-editor.md:2146` | `src-tauri/src/lane.rs` (item 234b: `runs_or_redirects` stops at every `annex.*` key and `remote.<name>.annex-*` and `.annexurl`, read from git-annex 10.20261113's `Types/GitConfig.hs`) | 234b | An external backend named in `.gitattributes` runs only the `git-annex-backend-X…` the person installed, and is not read. |
| Grok's chat takes the person's extra arguments, which Grok's TUI reads and agent stdio does not | missing | `docs/code-editor.md:990` | `src-tauri/src/providers.rs` (chat and terminal arguments not separated: unchecked) | proposed 234 | Take Grok's chat arguments from a list of what agent stdio accepts, or refuse them. |
| Pages the review could not reach: People, Automations, Plugins, a job's page, the first run | missing | `docs/design-audit.md:146` | `e2e/quiet-sweep.spec.ts` (measures the menu's pages and Settings; does not cover these) | proposed 281 | A picture-and-measure pass over those five screens in light and dark. |
| Two segmented switches: Home's pill and Settings' `.mseg` | missing | `docs/design-audit.md:82` | `src/chat/model/Seg.tsx`, `src/chat/model/model.css:233-245` (`.mseg`, 22px, 11.5px; still used by `ModelPicker.slot.tsx` and `src/pages/Automations.tsx`) | proposed 281 | Draw one segmented switch (the 28px pill) in the model picker, Automations and Settings. |
| Lane review, Viewed and project-command words in ko, ja and zh | partly | `docs/code-editor.md:1534` | `src/i18n/ko/lane.ts` (111 of 258 lane.* values start with a Latin letter); `src/i18n/ko/worktrees.ts` (25 values) | 146, 167h, 145; proposed 282 | Translate the English copies in the ko, ja and zh lane, scripts and worktrees dictionaries. |
| Meters fill once | partly | `docs/motion.md:75` | `src/sidebar/Usage.tsx` (`.uc-bar > i`), `src/sidebar/Sidebar.tsx:293` (`BudgetPill`) | 85c; proposed 281 | A job progress bar, which was not found. |
| Text below the scale: nothing under 12px | partly | `docs/design-audit.md:15,` `docs/design-audit.md:94` | `src/settings/settings.css` (on the scale, 0 declarations below 12px) | 85h; proposed 281 | Raise or retire the 196 font-size declarations of 10, 10.5, 11 and 11.5px in 31 other stylesheets, and add a test. |
| The foot of the side menu: the budget pill and the person with their shop | yes | `docs/design-audit.md:58` | `src/sidebar/Sidebar.tsx` (`BudgetPill`), `src/sidebar/budget.ts` (`useBudget`, Connected's `budget.read` of `GET /v1/budget`) | 85i; 247b | Practice and a runtime on this computer have no budget, so no pill shows there. |
| The open lane's actions in the palette | partly | `docs/paradev-ux.md:193-194` | `src/palette/groups.ts:28` (`own` holds only `do:open-editor:session`), `src/palette/registry.ts` | 167c; proposed 249 | Palette rows for the pane's chips (Diff, Preview, Tests) and Put up for review. |
| A changed LFS file stays a pointer after an automatic pull | owner | `docs/code-editor.md:2112` | `src-tauri/src/lane.rs` GIT_LFS_SKIP_SMUDGE:713 | 118; proposed 287 | The owner decides whether an automatic pull should download LFS objects. |
| A fonts setting | owner | `docs/plan.md:193` | `src/settings/Appearance.tsx` (theme, bubble, text size, chat width, colours; no font family), `src/settings/terminal/TerminalPage.tsx` (terminal font and size only) | 99 | The owner decides which fonts a person may pick (plan 99: "Fonts wait for the owner"), then a font setting in Settings › Appearance. |
| Thai recognised on the Mac alone | owner | `docs/voice.md:159-164` | `src-tauri/src/voice.rs` (Thai only through Apple's servers after the person's yes) | 81 | The owner adds Thai to the Mac's Dictation and checks Settings › Voice, or approves a Swift part for macOS 26's `DictationTranscriber`, or picks a paid service (price and key are the owner's). |
| The Thai voice (Kanya) is good enough to read answers | owner | `docs/voice.md:167-168` | `src/voice/engine.ts` (speechSynthesis voices) | 81 | The owner's ear on the Thai voice. |
| A serif for Thai and the CJK languages | later | `docs/design-audit.md:39-40` | `src/theme/tokens.css` (`--font-read` names "Noto Serif Thai", which is not bundled) | 65 | Bundle a Thai and CJK serif when Thai arrives. |
| A tooltip tick | later | `docs/sounds.md:15` | `src/sound/` (`tooltipTick` has no caller; `tooltipSoundEnabled` in `prefs.ts`) | 131 |  |
| Enter confirming a delete dialog | later | `docs/paradev-ux.md:94` | none found | none |  |
| Extra arguments for agents whose options could not be read here | later | `docs/code-editor.md:893` | none found (by design) | 74 | The docs take none until each agent's options are read on a Mac that has it. |
| Import and Export of keys | later | `docs/paradev-ux.md:197` | none found | 99 |  |
| A chime when an agent finishes | done | `docs/paradev-parity.md:129` | `src/sound/player.ts`, `src/lib/sounds.ts` | 131 |  |
| A command palette | done | `docs/paradev-parity.md:231` | `src/palette/Palette.tsx`, `src/palette/registry.ts`, `src/palette/groups.ts` | none |  |
| A Dock badge | done | `docs/paradev-parity.md:130` | `src/app/badge.ts` | 6 |  |
| A finish chime, or one of five tones, when a turn ends well while the chat is not in view | done | `docs/sounds.md:12` | `src/sound/player.ts`, `src/sound/recipes.ts`, `src/sound/tones.ts`, `src/lib/sounds.ts` (`SoundBoard`) | 131 |  |
| A finish sounds once | done | `docs/sounds.md:23-25` | `src/lib/sounds.ts` (`SoundBoard`) | 131 |  |
| A narrow lane puts the pane under the chat | done | `docs/keys.md:75` | `src/code/lanepane.css` (container 820px) | 167f |  |
| A search field over Settings that finds rows on every page | done | `docs/paradev-ux.md:313-314` | `src/settings/search/entries.ts`, `src/settings/search/SearchField.tsx`, `e2e/settings-search.spec.ts` | 167i |  |
| A settle tick when a chat or lane is put away with Done for now | done | `docs/sounds.md:13` | `src/sidebar/rows.ts:430` (`playSettle`), `src/sound/index.ts` | 131 |  |
| ACP registry list under Your agents, with search and Add | done | `docs/code-editor.md:1001` | `src/settings/agents/RegistryList.tsx`; `src-tauri/src/acp_registry.rs` | 101c |  |
| Add asks the shell for the same card as a hand-added agent; one writer of custom-agents.json | done | `docs/code-editor.md:1025` | `src-tauri/src/custom_agents.rs` (bot_refusal:340); `src-tauri/src/acp_registry.rs` | 101c |  |
| Agent credit lines are taken out of a merge's message | done | `docs/code-editor.md:268` | `src-tauri/src/credits.rs` | 75 |  |
| An agent turned off is offered nowhere and the shell refuses its start | done | `docs/code-editor.md:837` | `src-tauri/src/providers.rs`; `src-tauri/src/sessions.rs` (launch_with:763) | 74 |  |
| App window refuses navigation off its own pages and loopback | done | `docs/code-editor.md:1742` | `src-tauri/src/lib.rs` app_window_guard:2521-2523; `src-tauri/src/preview.rs` app_window_may_load:237 | 58, 163 |  |
| At 900 wide, Team, Customize and Settings use the room | done | `docs/design-audit.md:120` | unchecked (no 936px or 976px found in any stylesheet; BrandLayout not opened) | 85i, 85h |  |
| Automatic git work refuses a repository that names risky settings | done | `docs/code-editor.md:2003` | `src-tauri/src/lane.rs` risky_setting:394 (`-c maintenance.auto=false -c gc.auto=0`:706) | 86, 90 |  |
| Automatic work also stops on http, proxy, credential and url settings | done | `docs/code-editor.md:2023` | `src-tauri/src/lane.rs` risky_setting:394 | 114 |  |
| Automatically pull the default branch, only when safe, off by default | done | `docs/code-editor.md:1977` | `src-tauri/src/git_pull.rs` FAST_FORWARD args:50; `src/lib/sourceControl.ts` (autoPull false, PULL_EVERY_MS 15 min); `src/settings/SourceControlPage.tsx` | 75, 86 |  |
| Automatically pull: a clean default branch moved forward to its remote's commit | done | `docs/code-editor.md:246` | `src-tauri/src/git_pull.rs`; `src/code/AutoPull.tsx` | 75 |  |
| Back and forward through what was opened | done | `docs/paradev-ux.md:150,` `docs/paradev-ux.md:152-156` | `src/state/navigation.ts` (`createNavigation`), `src/app/shortcuts.ts:92-93`, `e2e/back-forward.spec.ts` | 167k |  |
| Change, Add a key, remove a key, Reset and Reset all shortcuts | done | `docs/keys.md:11-13` | `src/app/keys.ts` (`setKeys`, `addKey`, `removeKey`, `resetKeys`), `e2e/keys.spec.ts` | 99 |  |
| CSP frame-src names only localhost | done | `docs/code-editor.md:1736` | `src-tauri/tauri.conf.json`:34,48 | 58 |  |
| Dark Settings: the Appearance preview chip is readable | done | `docs/design-audit.md:117` | `src/settings/settings.css:928-937` (`.ap-pv-chip` uses `var(--on-accent)` on `var(--g-accent)`) | 85h |  |
| Default merge method and Remove agent credits on merge | done | `docs/code-editor.md:1995` | `src/lib/sourceControl.ts` (mergeMethod last, dropCredits false); `src-tauri/src/credits.rs`; `src/i18n/en/src.ts`:28,31 | 75 |  |
| Display name, program path and home folder per agent | done | `docs/code-editor.md:842` | `src-tauri/src/providers.rs`; `src/settings/providers/ProvidersPage.tsx` | 74 |  |
| Editor choice in Settings > Developer: Automatic or one found, a vanished choice falls back | done | `docs/code-editor.md:3402` | `src/code/editor.ts` (KEY manut.editor, useEditorChoice); `src/settings/EditorSetting.tsx`; `src/settings/DeveloperPage.tsx` | 107 |  |
| Environment variables per agent, kept hidden, refusing names that skip asks or the sandbox | done | `docs/code-editor.md:911` | `src-tauri/src/providers.rs` (ArgRules vars); `src/settings/providers/ProvidersPage.tsx` | 74 |  |
| Extra arguments: refused when they skip the asks or the sandbox, taken only from a short list | done | `docs/code-editor.md:877` | `src-tauri/src/providers.rs` (ARG_RULES:214); `src/settings/providers/argRules.json` (held equal by a Rust test, `providers.rs:1810`) | 74, 101b |  |
| Faces: the brand's silhouettes in place of the mascots | done | `docs/design-audit.md:33` | `src/ui/Avatar.tsx`, `e2e/faces.spec.ts` | 85e-85i |  |
| Failures worded for people, with Try again and the error under Details | done | `docs/paradev-ux.md:363,` `docs/design-audit.md:108-112` | `src/pages/MenuPage.tsx` (`LoadFailed`), `src/pages/load.ts` (`saysWhy`) | 85i |  |
| Fixed keys, each listed with its reason | done | `docs/keys.md:30-31` | `src/app/keyList.ts`, `src/keysheet/KeySheet.tsx` | 99 |  |
| git-lfs settings and .lfsconfig stop automatic work | done | `docs/code-editor.md:2103` | `src-tauri/src/lane.rs` GIT_LFS_SKIP_SMUDGE:713, risky_setting | 118 |  |
| Includes stop automatic work; a new lane's config is read again inside | done | `docs/code-editor.md:2069` | `src-tauri/src/lane.rs` risky_setting (includes) | 118 |  |
| Issue prompt template per agent in Settings > Providers (slots title, number, link, body; Use default) | done | `docs/code-editor.md:2266` | `src/settings/providers/IssueTemplate.tsx`; `ProvidersPage.tsx:166` (mounts it); `src/tasks/message.ts` (issueTemplate, TEMPLATE_MAX) | 161 |  |
| Keybindings a person sets | done | `docs/paradev-parity.md:229` | `src/app/keys.ts`, `src/settings/ShortcutsPage.tsx` | 99a |  |
| Keys macOS or another action keeps are refused with why; Use it here instead | done | `docs/keys.md:14-18` | `src/app/keys.ts` (`reservedFor`, `takenBy`, `takeKey`, `canTakeKey`) | 99 |  |
| Keys shown where the actions are, and a key sheet | done | `docs/paradev-ux.md:190-192,` `docs/keys.md:3-4` | `src/app/keyHints.ts` (`keyedProps`, `keyShown`), `src/keysheet/KeySheet.tsx`, `e2e/keys-shown.spec.ts` | 167d |  |
| Lanes in the palette: a Lanes group first in the code mode | done | `docs/paradev-ux.md:193` | `src/palette/groups.ts` (groups `lanes`, `lane-actions`), `e2e/palette.spec.ts` | 167c |  |
| Lists and pages: rows arrive once, the body fades in once, rows that move slide | done | `docs/motion.md:65-74` | `src/lib/firstPaint.ts` (`data-arrive`, `data-flip-list`), `src/lib/flip.ts`, `e2e/motion-lists.spec.ts` | 85c |  |
| Loading is a shimmer strip and rows in the shape of the page | done | `docs/motion.md:76-77` | `src/pages/Loading.tsx` | 85c |  |
| Needs you: one card a decision, the 17px line, one time | done | `docs/design-audit.md:102` | `src/pages/NeedsPage.tsx` | 85g |  |
| No recording and no log of the audio or the words | done | `docs/voice.md:99-113` | `src-tauri/src/voice.rs` (test `keeps_no_recording_and_logs_nothing`), `src/voice/voice.test.ts` | 81 |  |
| One column with Under the hood, and the keys page | done | `docs/paradev-ux.md:315-316` | `src/settings/pages.ts` (Shortcuts is its own page), `src/settings/ShortcutsPage.tsx` | 85h, 99 |  |
| One curve and a handful of named moves, kept by tests | done | `docs/motion.md:4,` `docs/motion.md:8,` `docs/motion.md:89` | `src/theme/motion.css` (`--aui-ease`, `--ease-plain`, `--anim-*`, `--tr-*`, `.mo-*`), `src/theme/motion.test.ts`, `src/theme/motionRule.test.ts` | 85a |  |
| One grey for second-line text | done | `docs/design-audit.md:86` | `src/theme/quietRule.test.ts` (`PENDING = {}`) | 85i, 85f |  |
| One icon set: every icon drawn from `src/ui/icons.tsx`, 16px with a 1.4 line | done | `docs/design-audit.md:71-72` | `src/ui/icons.tsx` | 85i, 122, 167d |  |
| Overlays arrive with a short Rise and leave faster | done | `docs/motion.md:49-55` | `src/ui/leave.ts` (`useLeaving`, `LEAVE_MS`; used by Popover, Palette, KeySheet) | 85a, 85b |  |
| Pictures of the moves in light, dark and reduced motion | done | `docs/motion.md:123-125` | `e2e/motion-shots.spec.ts` | 85a |  |
| Plain words where the Voice board is plain | done | `docs/design-audit.md:128` | unchecked (dictionary words not spot-checked) | 85i |  |
| Providers: one page for the coding agents, each with version, installed, signed in and a switch | done | `docs/code-editor.md:821` | `src/settings/providers/ProvidersPage.tsx`; `src-tauri/src/providers.rs` | 74 |  |
| Registry agents run nothing but the agent; unsafe or unreadable entries are not offered | done | `docs/code-editor.md:1013` | `src-tauri/src/acp_registry.rs` (STARTS:49) | 101c |  |
| Send tick, ask chime, error note, the master Sounds switch and quiet hours | done | `docs/sounds.md:16,` `docs/sounds.md:18` | `src/lib/sounds.ts` (Sound = send, finish, chime, error), `src/sound/gate.ts`, `src/sound/prefs.ts`, `src/settings/SoundsRows.tsx` | 131 |  |
| Settings > MCP and Skills lists MCP servers and skills for Claude Code and Codex by name, source and state | done | `docs/code-editor.md:2576` | `src/settings/mcp/McpSkillsPage.tsx`; `src-tauri/src/agent_config.rs`; `src/settings/mcp/agentConfig.ts`; `src/settings/pages.ts:69` | 72 |  |
| Settings > Workflows page: the switch, Skipped runs kept, the cards | done | `docs/code-editor.md:3114` | `src/workflows/WorkflowsPage.tsx`; `src/workflows/settings.ts`; `src/settings/pages.ts:72` | 77b |  |
| Settings as one column, developer pages under Under the hood | done | `docs/design-audit.md:46` | `src/settings/pages.ts`, `src/settings/search/` | 85h, 167i |  |
| Settings › Shortcuts lists every shortcut by group | done | `docs/keys.md:3,` `docs/keys.md:9` | `src/settings/ShortcutsPage.tsx`, `src/settings/pages.ts`, `src/app/keyList.ts`, `src/keysheet/KeySheet.tsx` | 99 |  |
| Settings › Voice | done | `docs/voice.md:30-32` | `src/settings/VoicePage.tsx` | 81 |  |
| Settings, Providers still lists pi and OmO as one line with no switch | done | `docs/code-editor.md:802` | `src-tauri/src/providers.rs` (view_of:1188); `src/settings/providers/ProvidersPage.tsx` | 170 |  |
| Settings, Under the hood, Code keeps the three first-visit choices; palette row | done | `docs/code-editor.md:85` | `src/settings/pages.ts` (code entry:55, laptop icon, after terminal); `src/code/FirstVisit.tsx` (CodePreferences:84); `src/palette/registry.ts` (APP_PAGES rows:122) | 167j |  |
| Several windows | done | `docs/paradev-parity.md:228` | `src/windows/secondWindowSetting.ts` (key `manut.secondWindow`), `src/windows/laneProjection.ts` | 163, 191 |  |
| Source control page: git, gh and glab versions and sign-in | done | `docs/code-editor.md:1970` | `src/settings/SourceControlPage.tsx`; `src-tauri/src/source_tools.rs`; `src-tauri/src/gh_me.rs` | 75 |  |
| Source control page: git, gh and glab with versions and accounts, how pull requests merge | done | `docs/code-editor.md:265` | `src/settings/SourceControlPage.tsx`; `src-tauri/src/source_tools.rs`; `src/lib/sourceControl.ts` | 75, 100b |  |
| Stop is Esc and can have other keys (a bare Esc leaves a turn that waits on an ask alone, item 357) | done | `docs/keys.md:22-23` | `src/app/keys.ts` (`stop`) | 99 |  |
| Submodules never entered by automatic runs; their config is read first | done | `docs/code-editor.md:2153` | `src-tauri/src/lane.rs` risky_setting:394; `src-tauri/src/lane_diff.rs` | 90 |  |
| Team faces move by the kit's keyframes | done | `docs/motion.md:111-113` | `src/ui/Avatar.tsx`, `e2e/faces.spec.ts` | 85a |  |
| Team's Pause everyone is a quiet button, not red | done | `docs/design-audit.md:90` | unchecked (the component and its style were not opened; the doc says fixed in 85i) | 85i |  |
| Tests make no sound | done | `docs/sounds.md:38-40` | `src/sound/gate.ts`, `src/sound/player.test.ts`, `e2e/sounds.spec.ts` | 131 |  |
| The app window refuses to navigate to a preview address; frame-src bounds every frame | done | `docs/code-editor.md:262` | `src-tauri/src/preview.rs` (app_window_may_load); `src-tauri/src/lib.rs` (app_window_guard:2521) | 58 |  |
| The command palette's rows: 34px, an icon and its word, groups in sentence case | done | `docs/design-audit.md:99` | `src/palette/Palette.tsx`, `src/palette/groups.ts` | 85i |  |
| The palette never answers an ask, removes a lane or sends anything | done | `docs/paradev-ux.md:194-195` | `src/palette/registry.ts` | none |  |
| The palette groups typed results by source (Chats, Files and drafts, Members, Actions, Settings) and ranks within each group | done | `docs/paradev-ux.md:406`, `docs/design/redesign/flows/chat.md` | `src/palette/groups.ts`, `src/palette/rankCommands.ts`, `src/palette/sources.ts` | 167c, #1130 |  |
| The preview frame has no way into the app's commands | done | `docs/code-editor.md:1750` | `src-tauri/src/lib.rs` (tests send every command from a preview's origin); `src-tauri/src/outpost/mod.rs` | 58 |  |
| The registry is one pinned release, never fetched, with no "check for newer" | done | `docs/code-editor.md:1006` | `src-tauri/acp-registry/registry.json`; `src-tauri/acp-registry/pin.json` | 101c |  |
| The side menu is 196px wide (260px since item 381b) | done | `docs/design-audit.md:97` | `src/theme/tokens.css` (`--side-w`) | 85i, 381b |  |
| The team's Command+1 to 9 and the scripts' Control+1 to 9, one row each | done | `docs/keys.md:19-21` | `src/app/keys.ts` (`member`, `script`) | 99 |  |
| Themes, imported | done | `docs/paradev-parity.md:230,` `docs/design-audit.md:12-14` | `src/theme/themes.ts`, `src/theme/vscode.ts` | 99b |  |
| Titles and words setting, off until turned on, Claude Code only | done | `docs/code-editor.md:1236` | `src/lib/titleModel.ts` TITLE_AGENTS; `src-tauri/src/title_run.rs` | 96 |  |
| Where worktrees go, and the branch prefix | done | `docs/paradev-parity.md:81` | `src/settings/WorktreesPage.tsx` | 73 |  |
| Worktrees: folders for new lanes, a sparse cone checkout per project | done | `docs/code-editor.md:1923` | `src/settings/SparseFolders.tsx`; `src/settings/ProjectWorktrees.tsx`; `src/lib/worktrees.ts` sparseProblem | 164 |  |
| Worktrees: remove a folder when its chat is deleted or its PR merged | done | `docs/code-editor.md:1913` | `src-tauri/src/lane_clean.rs`:200; `src/lib/worktrees.ts` (cleanDeleted true, cleanMerged false); `src/i18n/en/worktrees.ts`:21,23 | 73 |  |
| Worktrees: start from the remote's latest commit, off by default | done | `docs/code-editor.md:1899` | `src/lib/worktrees.ts` (remote false); `src/i18n/en/worktrees.ts`:12 | 73 |  |
| Worktrees: where lanes are made, and the branch prefix | done | `docs/code-editor.md:1893` | `src/settings/WorktreesPage.tsx`; `src/lib/worktrees.ts` WORKTREE_DEFAULTS; `src/i18n/en/worktrees.ts`:2,14 | 73 |  |

### The second window

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A TERMINALS terminal shown in the window: a placeholder in main, the row brings the window forward, counted as looked at; hints by a channel | missing | `docs/second-window.md:660-664` ("a later item") | still drawn in main with its keys refused | proposed 266 |  |
| Answering an agent's question from the window | missing | `docs/second-window.md:256`, `:352` | the window refuses a clarification answer with no effect (163e's left) | proposed 265 |  |
| Allow for the session and Always allow from the window | partly | `docs/second-window.md:255` | the window offers Deny and Allow once; the others only on main's card | proposed 265 |  |
| A lane or a terminal in its own window (More menu, a TERMINALS row, a bottom pane, the header, the palette, a key) | owner | `docs/second-window.md:7-35` | `src/windows/`, `src-tauri/src/windows.rs`; off: `src/windows/secondWindowSetting.ts` (`manut.secondWindow`) | 163a to 163p | 191: `docs/second-window-checks.md` on a Mac, then the switch |
| Real WebKit, focus, VoiceOver, IME, Reduce Motion, displays, a hidden main | owner | `docs/second-window.md:897-919` | none | 191 |  |
| Several windows, a shop per window, restoring windows after a quit or update | later | `docs/second-window.md:35`, `:883-897` | none | none |  |
| The window's pane: Diff in colour, Quick open, search, files made, renamed or deleted, the agent-edit note | later | `docs/second-window.md:408-410` | text-only Diff in `src/windows/PaneView.tsx` | none | on purpose in the first version |

### Other machines and the phone

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A command that left its parent for good (a daemon) still found | missing | `docs/code-editor.md:3366` | `src-tauri/src/running.rs` (walks down from the session programs) | proposed 270 | Track by process group or session |
| A helper a shell's startup file leaves running is not listed as a command | missing | `docs/code-editor.md:3368` | unchecked | proposed 270 | Not seen in practice yet |
| A long-lived sh -c an agent keeps for its own use is not listed as a command | missing | `docs/code-editor.md:3367` | unchecked | proposed 270 | A rule to tell it apart |
| Commands an agent runs some other way than sh -c listed as running commands | missing | `docs/code-editor.md:2848` | `src-tauri/src/running.rs` walks sh -c under agents; other agents unchecked | proposed 270 | Readers for OpenCode, ACP agents and others |
| Machines kept for a role | partly | `docs/t3code-parity.md:73` | the machine's side and Settings are built (`src/remote/role.ts`, `src/settings/MachineRole.tsx`, `docs/multi-machine.md` part 14, 278e); the pick, the chip, the greyed list and the machines page's role line are in `src/machines/` and `src/settings/MachinesPage.tsx` (278f) | 278e, 278f; proposed 278g | 278g (`set_role`) |
| Open in an editor on another machine | missing | `docs/t3code-parity.md:79` | designed in `docs/multi-machine.md` (part 15, item 278), no editor opening in `src/machines/` | proposed 278 | 278h to 278k |
| Thread switching on a bad connection | missing | `docs/t3code-parity.md:40` | designed in `docs/multi-machine.md` (part 13, item 278), not built | proposed 278 | 278a to 278d |
| What keeps running shown inside an open session | missing | `docs/code-editor.md:3365` | `src/code/KitPanel.tsx:386` mounts the panel on the Code page only | proposed 270 | A panel in the session view |
| A native iPhone app for the phone link, its push and a Live Activity | partly | row 111e (the owner, 3 Dec) | none merged (`feat/iphone-app`, `feat/iphone-push`) | 240, 241 in flight; 242 next; 243 owner; 244 later | the Mac side stays Settings › Sharing and access; Android after the iPhone (244) |
| The preview from a machine, as pictures with Take control | partly | `docs/multi-machine.md`, `docs/t3code-parity.md:80-81` | `src/machines/Preview.tsx` | 108g, 108l | a lane's preview only, as pictures; video and other pages are in no design yet (`docs/multi-machine.md` has neither), so no row is proposed |
| A push with no content when an ask opens | owner | `docs/remote-access.md` | `src/remote/push.ts` | 78d | the relay and a push service on |
| A terminal from a machine | owner | `docs/multi-machine.md` | `src/machines/Terminal.tsx`, `src/remote/terminals.ts` | 108f, 108k; proposed 283 | a real shell from afar |
| Moving a project between machines | owner | `docs/multi-machine.md` | `src/machines/MoveProject.tsx`, `src/remote/moves.ts` | 108i; proposed 283 | a real second Mac |
| Reaching the Mac from a phone: pairing by QR and digits, a passkey for each Allow, chats by state, answers and stop | owner | `docs/remote-access.md:12-38` | `src/remote/` (`link.ts`, `pairing.ts`, `serve.ts`), Settings › Sharing and access | 78a, 78b, 78c, 115; proposed 291 | the relay is off; the owner tries it on a real phone (78d's step 10) |
| Run as a machine, its permissions, work requests, the browser page, the desktop as a client | owner | `docs/multi-machine.md` | `src/machines/`, `src-tauri/src/machine.rs`, `run_as_machine.rs` | 108a to 108n; proposed 283 | all off; the owner's real checks (`docs/multi-machine.md:251` and each slice's), with no owner row |
| The local network road, desktop to machine only | owner | `docs/multi-machine.md` | `src/machines/localRoad.ts` | 108j, 108m; proposed 283 | the consent words (question 9) |
| The second road, Tailscale | owner | `docs/remote-access.md` | `src-tauri/src/remote_door.rs`, `src/remote/tailscale.ts` | 78f-2a to 78f-2d; proposed 291 | the owner's tailnet try; the road's words |
| Update all machines from the signed feed | owner | `docs/multi-machine.md` | `src/remote/update.ts` | 108h; proposed 283 | a real update from afar |
| A Windows reader for What keeps running | later | `docs/code-editor.md:3366` | `src-tauri/src/running.rs:27,610` (Windows unsupported) | proposed 294 | Needs a Windows machine; CI has no Windows runner (row 190's reason) |
| Agents reaching other machines, answering without a passkey, Linux, Windows or cloud machines, waking a machine | later | `docs/multi-machine.md:46-61` | none | 78e | by design, for now |
| From the phone: merge a request, fix its checks with an agent | later | `docs/paradev-parity.md:221` | none found in `apps/desktop` | 166, 111e | As the row above: not in rows 240 to 244 |
| From the phone: review the diff with line comments | later | `docs/paradev-parity.md:220` | none found in `apps/desktop` | 166, 111e | Not in the iPhone app's rows (240 to 244), which host the Your Mac pages as they are; diffs and files on the phone were left out of the first version (`docs/remote-access.md:38-41`) |
| Guest links, linked environments, Kit's dial, modes, diffs and files on the phone | later | `docs/remote-access.md:38-41` | none | 78e |  |
| Set up a host over SSH | later | `docs/paradev-parity.md:213` | none found | none |  |
| The phone session host in the Rust core | later | row 206 | `src/remote/serve.ts`, `host.ts` (in the page today) | 206 | after 110b; a script in the page could still open a pairing (row 115's "Not closed") |
| A remote workspace's ports forwarded to this computer | done | `docs/paradev-parity.md:215` | `src/machines/Preview.tsx` | 108g |  |
| From the phone: start an agent in a new workspace | done | `docs/paradev-parity.md:218` | `src/machines/NewMachineThread.tsx`, `src/machines/MachineChat.tsx` | 108c, 108d |  |
| Machine resources: CPU and Memory for the app, terminals, lane chats, previews and commands | done | `docs/code-editor.md:2877` | `src-tauri/src/running.rs` (ResourceMeter:174, proc_pid_rusage:968); `src/running/resources.ts`; `src-tauri/src/lib.rs` running_resources | 154 |  |
| Move a workspace to another machine | done | `docs/paradev-parity.md:216` | `src/machines/MoveProject.tsx`, `src-tauri/src/machine_project.rs` | 108i |  |
| Nothing spends money or opens the Mac without the owner | done | `docs/paradev-parity.md:58` | `src/machines/`, `src-tauri/src/run_as_machine.rs` | 108 |  |
| Port chips on lane rows (Lanes band and side menu) for each lane's own listeners | done | `docs/code-editor.md:2990` | `src-tauri/src/running.rs` (lane_ports); `src/running/LanePorts.tsx`; `src/code/Lanes.tsx`; `src/sidebar/MenuLanes.tsx`; `e2e/lane-ports.spec.ts` | 155 |  |
| Port labels from ports.json in the lane's folder and Local: output hints | done | `docs/code-editor.md:3009` | `src/running/ports.ts`; `src/running/portHints.ts`; `src/running/staticPorts.ts` | 155 |  |
| Stop ends a command and everything it started, with identity checks | done | `docs/code-editor.md:2864` | `src-tauri/src/running.rs` (stop:625, stop_in:821); `src-tauri/src/lib.rs` running_stop | 28 |  |
| Teammates given access to a host | done | `docs/paradev-parity.md:214` | `src-tauri/src/machine.rs`, `machine_keys.rs`, `machine_passkey.rs` (Watch, Answer, Work, Terminal, Manage levels) | 108b |  |
| What keeps running: the Code page lists commands this app's terminals and chats started, with port, age and Stop | done | `docs/code-editor.md:2829` | `src-tauri/src/running.rs`; `src/running/` (`RunningPanel.tsx`, `feed.ts`, `model.ts`, `host.ts`); `src/code/KitPanel.tsx:386`; `e2e/running.spec.ts` | 28 |  |

### Previews and simulators

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A pane for a lane that runs in its own terminal | missing | `docs/code-editor.md:3375` | unchecked | proposed 269 | A pane beside a terminal lane |
| A preview from the Code page's lane row | missing | `docs/code-editor.md:3373` | `src/code/Lanes.tsx` has no preview action; `src/windows/PaneView.tsx` and `src/code/LanePreview.tsx` are the session view | proposed 249 | A row action |
| A preview kept through a reload or a restart of the app | missing | `docs/code-editor.md:3374` | unchecked | proposed 269 | Keep the dev server across reloads |
| A shell hook telling the frame from the window | missing | `docs/code-editor.md:3371` | unchecked (the macOS outpost's delegate is the model per doc 3372) | proposed 269 | A navigation hook |
| Another machine's simulators on the desktop client, a machine's status naming its tools | missing | `docs/multi-machine.md:1607`, `docs/phone-simulators.md:228-230` | none in `src/machines/` | proposed 277 |  |
| Add a real secret for the preview (the vault) | owner | `docs/code-editor.md:1517` | `src/code/PreviewSample.tsx`; `src/i18n/en/kit.ts` kit.sample.vault:39; `src/code/previewRun.ts` (previewSecrets takes added secrets, none passed by `src/code/previewStore.ts`:139) | 29; proposed 293 | The owner decides how a real secret reaches a preview (the vault). |
| Design mode in the real WKWebView with the app's own injection, and a person using it | owner | `docs/code-editor.md:2984` | `docs/plan.md:326` (row 156: "left for the real app: one press of Design in a lane's preview"); code unchecked for a real run | 156; proposed 288 | One real press of Design in a real lane preview |
| Phone simulators in the app (iOS and Android) | owner | `docs/phone-simulators.md` | `src/simulators/SimulatorsBand.tsx`, `src-tauri/src/simulators.rs` | 110, 110a, 110b in flight | 193: the owner's try on a real Mac |
| Taps and keys on an iPhone simulator | owner | `docs/phone-simulators.md:218-235` | `simctl` has no tap | proposed 290 | the owner's call: the computer-use permission or private frameworks |
| The preview frame draws on macOS 11 | owner | `docs/code-editor.md:1760` | `src/code/bundleCompatibility.test.ts` (scans every emitted chunk for lookbehind); the frame read from WebKit's source only | 58 | Someone with a macOS 11 machine opens a lane preview and checks the frame. |
| Agents drive the pane (open, read, screenshot, console, DevTools protocol) | later | `docs/paradev-parity.md:187` | `src-tauri/src/computer/` (stands in for it) | 82 |  |
| An address bar, history, back and forward | later | `docs/paradev-parity.md:183` | none found | none |  |
| Chrome extensions, passkeys and Chrome's cookies in the pane | later | `docs/paradev-parity.md:186` | none found | none |  |
| DevTools for the page | later | `docs/paradev-parity.md:184` | none found | none |  |
| Lane preview on Windows | later | `docs/code-editor.md:1701` | `src-tauri/src/preview.rs` ("unsupported" at :280, :401, :426) | 53; proposed 294 | Run a lane preview on Windows. |
| The preview frame on Windows and for a [::1] address | later | `docs/code-editor.md:1726` | `src/code/previewFrame.ts` (windows reason:52-54; framePlan) | 58; proposed 294 | Frame a Windows preview (needs WebView2's per-frame scripts handled); `[::1]` cannot be named in a CSP source. |
| watchOS, tvOS, visionOS, rotation, Home and Back, swipe, pasteboard, open a link | later | `docs/phone-simulators.md:218-235` | none | none | for when someone asks |
| A browser beside the terminals for the dev server | done | `docs/paradev-parity.md:182` | `src/code/LanePreview.tsx`, `src-tauri/src/preview_view.rs` | none |  |
| A lane's preview listed as a Preview row with its own Stop | done | `docs/code-editor.md:2874` | `src-tauri/src/running.rs:57` (Kind::Preview) | 28, 53 |  |
| A port opened in the pane, and the terminal that owns it | done | `docs/paradev-parity.md:189` | `src/running/LanePorts.tsx`, `src/running/KeptTerminals.tsx` | 155 |  |
| A preview that printed no address gets one from its lowest observed port | done | `docs/code-editor.md:3002` | `src-tauri/src/running.rs:323,373` (preview_port_url) | 155 |  |
| A preview with sample values for the secrets Kit's code reads | done | `docs/code-editor.md:2821` | `src/code/preview.ts` (previewEnv); `src/code/previewRun.ts` (previewSecrets); `src/code/PreviewSample.tsx` | 29, 51 |  |
| A Run button: the project's dev server command | done | `docs/paradev-parity.md:93` | `src/code/LanePreview.tsx`, `src-tauri/src/lane_scripts.rs` | 145 |  |
| An address read from the ports a preview listens on when it prints none | done | `docs/code-editor.md:3374` | `src-tauri/src/running.rs:323,373` (preview_port_url) | 155 |  |
| Browser stand-ins for the preview: fake host and stubbed shell | done | `docs/code-editor.md:1702` | `src/code/previewHost.ts`:136 (mock files); `e2e/preview-run.spec.ts` | 53 |  |
| Design in the lane preview: hover outline, click an element, note, Add to chat as an unsent chip | done | `docs/code-editor.md:2919` | `src-tauri/src/design_mode.rs`; `src/code/designModeScript.js`; `src/code/designMode.ts`; `src/code/LanePreview.tsx`; `e2e/design-mode.spec.ts`, `e2e/design-mode-webkit.spec.ts` | 156 |  |
| Design mode: click an element and tell an agent what to change | done | `docs/paradev-parity.md:185` | `src-tauri/src/design_mode.rs`, `src/code/designMode.ts`, `src/code/designFrame.tsx`, `src/code/designPick.ts` | 156 |  |
| Each workspace's listening ports, and Stop | done | `docs/paradev-parity.md:188` | `src-tauri/src/running.rs`, `src/running/RunningPanel.tsx` | none |  |
| Frame only at the preview's own localhost address | done | `docs/code-editor.md:1722` | `src/code/previewFrame.ts` framePlan; `src-tauri/src/preview.rs` loopback_url:220 | 58, 155 |  |
| Frame sandbox allows scripts, same origin and forms only | done | `docs/code-editor.md:1730` | `src/code/previewFrame.ts` FRAME_SANDBOX:41; `src/code/designFrame.tsx`:68 | 58 |  |
| Kit's card and Preview's Start show what a package.json script runs | done | `docs/code-editor.md:623` | `src/code/KitCardParts.tsx`; `src/code/LanePreview.tsx` | 88 |  |
| No secret in the preview: a sample until the owner adds one | done | `docs/code-editor.md:126` | `src/code/preview.ts` (previewEnv:100, needsOfChat:135); `src/code/previewRun.ts` (previewSecrets:82); `src/code/PreviewSample.tsx` | 29 |  |
| Open in browser takes only loopback addresses | done | `docs/code-editor.md:1692` | `src-tauri/src/preview.rs` loopback_url:220 | 53 |  |
| Port labels from a file in the project | done | `docs/paradev-parity.md:190` | `src-tauri/src/running.rs` (`ports.json`) | 155 |  |
| Preview chip: command named first with Start, state, page frame | done | `docs/code-editor.md:1513` | `src/code/LanePreview.tsx`; `src/code/LanePane.tsx` | 51, 53, 58 |  |
| Preview command chosen from package.json, named first with Start | done | `docs/code-editor.md:1662` | `src-tauri/src/preview.rs` preview_read; `packages/preview-command`; `src/code/LanePreview.tsx` | 53 |  |
| Preview of a lane runs its own dev server in the lane's folder, with Start and Stop | done | `docs/code-editor.md:28` | `src/code/LanePreview.tsx`; `src/code/previewStore.ts` (startPreview:116); `src/code/previewRun.ts`; `src-tauri/src/preview.rs`; `packages/preview-command/src/index.ts` | 29, 53 |  |
| Preview page drawn in a frame with Reload, Open, Stop | done | `docs/code-editor.md:1717` | `src/code/designFrame.tsx` PageFrame:29; `src/code/LanePreview.tsx` (re-exports PageFrame:36, Reload); `src/code/previewFrame.ts` framePlan:69 | 58 |  |
| Preview Start only in a lane's own folder, not the developer's | done | `docs/code-editor.md:1659` | `src-tauri/src/preview.rs` lane_folder:102 | 53 |  |
| Preview states, output lines and listener fallback | done | `docs/code-editor.md:1681` | `packages/dev-url`; `src-tauri/src/preview.rs`; `src-tauri/src/running.rs` | 53, 155 |  |
| Start runs one of sixteen commands with a fixed environment | done | `docs/code-editor.md:1668` | `src-tauri/src/preview.rs` preview_start; `src-tauri/src/lib.rs` preview_*:1864-1910,2695-2699 | 53, 29 |  |
| Stop hangs up the process group; other ends stop it too | done | `docs/code-editor.md:1695` | `src-tauri/src/preview.rs`; `src-tauri/src/lib.rs` preview_* handlers:1864-1910 | 53 |  |
| The preview page drawn in a frame in the pane, with Reload and Open in browser | done | `docs/code-editor.md:28` | `src/code/previewFrame.ts`; `src/code/LanePreview.tsx` | 58 |  |
| The preview shows only the lane's own page | done | `docs/paradev-parity.md:54` | `src/code/designFrame.tsx` (`FRAME_SANDBOX`), `src/code/LanePreview.tsx` | none |  |
| What keeps running lists each preview with its ports | done | `docs/code-editor.md:1699` | `src-tauri/src/running.rs` | 28, 53 |  |

### Workflows and webhooks

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| A folder swapped for a link between the project check and git making the lane | missing | `docs/code-editor.md:3306` | `src-tauri/src/workflows.rs` (project check); a re-check at lane creation unchecked | proposed 235 | Re-check the real path after the lane is made |
| A form to write a workflow | missing | row 77b ("Open") | workflows are files only (`wf.folder.hint`: "One JSON file for each workflow") | 77b; proposed 271 |  |
| A run on another project's lane settings | missing | `docs/code-editor.md:3310` | `src/code/kitAsks.ts:36-47` (careful) | proposed 273 | A per-workflow level (a safety decision) |
| A webhook-only mode without the phone switch; a redelivery more than a day after a pull request opened | built | row 109 ("left"), row 274 | `remote/host.test.ts`, `remote/mode.test.ts`, `workflows/WorkflowsPage.test.tsx`, `apps/api/test/workflow-hooks.test.ts` | 274 |  |
| A workflow run that survives a restart | missing | row 77b ("Open") | `src/workflows/history.ts` ends a run with `app_closed` | 77b; proposed 272 |  |
| The workflow allowance kept outside the app's web storage | missing | `docs/code-editor.md:3304` | `src/workflows/allow.ts` (localStorage manut.workflows.allowed) | proposed 235 | Keep the allowance where only the app writes it (the shell's own file or the keychain) |
| Workflow steps that branch, wait or ask the person | missing | `docs/code-editor.md:3311` | `src/workflows/file.ts` (a step is a plain message, 1 to 20 steps) | proposed 273 | A richer step format |
| Workflows and coding work on a schedule | partly | row 77b | `src/workflows/`, `src-tauri/src/workflows.rs` | 77b; proposed 271 | the open points below |
| A thread started by a webhook | owner | `docs/remote-access.md`, row 109 | `src/workflows/hooks.ts` | 109, 109a, 109b in flight | 192: `HOOKS_ENABLED` with the relay on |
| A workflow tried with a real agent | owner | row 77b ("Open") | none | 77b; proposed 288 | one real run on a signed-in agent |
| Runs on Slack, Linear, Sentry or a review request | later | `docs/paradev-parity.md:199` | none found | none |  |
| Windows: a disk's top known only as a drive's root, untried | later | `docs/code-editor.md:3308` | `src-tauri/src/workflows.rs:186-192` | proposed 294 | Needs a Windows machine; CI has no Windows runner (row 190's reason) |
| A run nobody pressed checks the repository's git config first and is skipped if it names a program | done | `docs/code-editor.md:3194` | `src-tauri/src/lane.rs:148-152` (unattended); Git::automatic; Git::config_risk; `src/workflows/runner.ts` | 114 |  |
| A workflow lane reads asks at Kit's lowest level and starts in the agent's Ask mode | done | `docs/code-editor.md:3207` | `src/code/kitAsks.ts:36-47` (careful); SessionRec.workflow | 77b, 89 |  |
| A workflow runs only from the exact text the person allowed, in a checked git repository's top folder | done | `docs/code-editor.md:272` | `src-tauri/src/workflows.rs` (project:214); `src/workflows/allow.ts` (unchecked) | 91 |  |
| A workflow's clock-started lane asks the same setup card | done | `docs/code-editor.md:1606` | `src/sessions/sessions.ts` requestLaneScripts:1690 | 145, 114, 77b |  |
| Allow this workflow to run: the card shows every step and the project; the SHA-256 and real path are kept | done | `docs/code-editor.md:3151` | `src/workflows/allow.ts`; `src/workflows/file.ts` (digest); `src/workflows/WorkflowsPage.tsx` | 91 |  |
| An ask waits on its card and in Needs you; a run ends on failure, stop, close or Stop after this step; one run at a time | done | `docs/code-editor.md:3198` | `src/workflows/runner.ts`; `src/workflows/words.ts` | 77b |  |
| Command palette: Run workflow: name, and Settings > Workflows in Go to | done | `docs/code-editor.md:3247` | `src/palette/registry.ts:229-231` | 77a, 77b |  |
| Run history on this computer with Skipped runs kept (0 to 500) | done | `docs/code-editor.md:3242` | `src/workflows/history.ts` (manut.workflows.runs) | 77b |  |
| Run now starts a lane of its own on the workflow's agent and sends the steps in order | done | `docs/code-editor.md:3172` | `src/sessions/sessions.ts:1416` (startWorkflowLane); `src/workflows/runner.ts` | 77b |  |
| Runs by itself on a schedule while the app is open: a 30 second clock, late runs skipped with a reason | done | `docs/code-editor.md:3230` | `src/workflows/schedule.ts` (TICK_MS 30_000); `src/workflows/history.ts` | 77b |  |
| Runs on a schedule | done | `docs/paradev-parity.md:198` | `src/workflows/settings.ts` (`WORKFLOW_DEFAULTS`, `on: false`), `src/workflows/runner.ts`, `src-tauri/src/workflows.rs` | 77b |  |
| The dial asks before an agent writes under ~/.manut or the app's own storage | done | `docs/code-editor.md:3304` | `src/code/command/protected.ts:43-48` (appOwn guards all of .manut and the web view's storage) | 88 |  |
| The project must be a git repository's top folder, checked at allow time and before every run | done | `docs/code-editor.md:3163` | `src-tauri/src/workflows.rs` (project); `src-tauri/src/lib.rs` workflows_project | 91 |  |
| Workflow files: JSON in ~/.manut/workflows, read and checked by the shell, listed with reasons | done | `docs/code-editor.md:3144` | `src-tauri/src/workflows.rs` (workflows_read, workflows_folder); `src/workflows/file.ts`; `src/workflows/WorkflowsPage.tsx`; `e2e/workflows.spec.ts` | 77b, 91 |  |
| Workflows are off by default; turning them off stops a running one after its turn | done | `docs/code-editor.md:3238` | `src/workflows/settings.ts`; `src/workflows/WorkflowsPage.tsx` | 77b |  |
| Workflows from ~/.manut/workflows run as a lane step by step, with history, a Settings page and a palette Run | done | `docs/code-editor.md:270` | `src-tauri/src/workflows.rs` (read:114); `src/workflows/settings.ts`; `src/sessions/sessions.ts` (startWorkflowLane:1416); `src/palette/registry.ts` (:229-232) | 77b |  |

### Updates and release

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| Linux (AppImage, .deb) and Windows (NSIS) builds | partly | `docs/releasing.md:65-67`, `docs/paradev-parity.md:72` | in the release draft (`.github/workflows/release-desktop.yml`) | 111b, 111c; proposed 294 | never run in a release, nor tried on a real Linux or Windows machine |
| A Developer ID signature so voice permissions survive updates | owner | `docs/voice.md:165-166` | none found in `apps/desktop` (signing is in CI) | 81, 181 | The owner's signing setup (181). |
| A Windows code-signing certificate, Windows on ARM, store accounts | owner | row 111e | none | 111e | the native phone app is now rows 240 to 244 ("Other machines and the phone") |
| Signed and notarised Mac builds | owner | `README.md:85`, `docs/releasing.md` | `.github/workflows/release-desktop.yml` signs when the secrets are there | 63, 141, 181, 198 | the signed path has never run (the first is 0.1.2): the owner moves the keys into the `release` environment and adds the Developer ID certificate (`docs/owner-setup.md`, steps 2 and 8) |
| Signing apart from the build | owner | row 141b | none | 141b (proposed) | waits on the first signed release |
| The App Store edition | owner | `docs/app-store.md` | `src-tauri/src/app_store.rs`, `src/appStore.ts` | 119, 123, 124 | the owner's steps (`docs/app-store.md:151-158`) |
| A macOS desktop app | done | `docs/paradev-parity.md:71` | `src-tauri/Info.plist`, `src-tauri/Entitlements.plist` | none |  |
| A nightly channel | done | `docs/releasing.md:71` | `.github/workflows/nightly-desktop.yml` builds alpha (`BRANCH: alpha`) | 111d, 195 | `docs/releasing.md:71`, `:79` and `:178` still name pilot/week-1 |
| Five tones from the Android Open Source Project, shipped with notices | done | `docs/sounds.md:29-34` | `src/assets/sounds/` (5 AAC `.m4a` and `AndroidSoundSources.json`), `THIRD_PARTY_NOTICES.md`, `CREDITS.md` | 131 |  |
| Open source, on the person's own agents and plans | done | `docs/paradev-parity.md:70` | `LICENSE` (repo root, MIT), `THIRD_PARTY_NOTICES.md` | 111a |  |
| The licence | done | row 111a | `LICENSE` (MIT) | 111a | `README.md:139` says there is none; the owner confirms the legal name |
| The microphone and speech usage lines and the audio-input entitlement | done | `docs/voice.md:77-80` | `src-tauri/Info.plist`, `src-tauri/Entitlements.plist` | 81 |  |
| The updater from the signed feed | done | `docs/releasing.md` | `src/sidebar/updater.ts:48` (`UPDATER_ENABLED = true`), `src-tauri/tauri.conf.json:89-91`, `lib.rs:2315` | 63, 141c | `apps/desktop/README.md:64-66` said it was removed (settled in `c80d89f7`) |

### Accounts and shops

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| An email sign-in that matches no shop says why | missing | `docs/sign-in-options.md:83-86` | none | proposed 230 |  |
| Connected: rename a member, change its face, add or remove a schedule | missing | `docs/runtime-adapter.md:166`, `:537` | `src/runtime/http/host.ts:1453-1459` answer `not_yet` | proposed 238 | API routes first; designed in `docs/connected-writes.md` (item 238), rows 238b, 238c and 238h |
| Customize › Connections' left pane (the shop's channels and AI models), renaming a sign-in's site | missing | `docs/browser-control.md:820-889` (slice 3) | not in `ConnectionsPane.tsx` | proposed 276 | the channels wait on LINE (188) |
| The outpost: a live row for a step while it runs | missing | `docs/browser-control.md` (slice 4) | none | proposed 275 |  |
| The outpost: sign-in forms inside frames | missing | `docs/browser-control.md` (slice 4) | none | proposed 275 |  |
| The owner's link code, shown in the app | missing | `docs/several-shops.md:113`, `docs/turning-on.md:170-172` | no desktop caller of `POST /v1/shops/owner-code` (route in `apps/api/src/shops.ts`) | proposed 230 |  |
| Sign in by a code sent by email | partly | `docs/sign-in-options.md:59-89`, `docs/turning-on.md:37` | `src/settings/EmailSignIn.tsx`, drawn only by `DeveloperPage.tsx` | 31, 33; proposed 231 | only on Settings › Developer; the first run says signing in comes later (`src/onboarding/Onboarding.tsx:8-9`); the owner turns E1 on |
| A shop's live feed | owner | `docs/runtime-adapter.md` ("Next slices" 2) | built, off | 61 | the `shopFeed` switch; a task's row changing live is later (`docs/runtime-adapter.md:1311-1314`) |
| Google Sheets for Ton's books | owner | `docs/connectors.md:135-139` | `src/pages/GooglePane.tsx` | Google rows | `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; the Picker is later |
| Make a shop yourself | owner | `docs/turning-on.md` | `src/settings/MakeShop.tsx` | 38 | `SELF_SERVE_SHOPS` |
| The cloud outpost | owner | `docs/browser-control.md` (slice 2) | none | 187 | its cost |
| Sign in with Apple | later | `docs/runtime-adapter.md:1325` | identity-token rows on Settings › Developer | 64 | parked by the owner (25 Nov: sign-in is not needed for now); the native button also needs the Apple team's records and a signed build |
| The first run's channel step connects a channel | later | `src/onboarding/Onboarding.tsx:10-11` | the step asks which channel matters most | 188 | LINE is parked |
| The keychain on Windows and Linux | later | `docs/runtime-adapter.md:1325` | none | 190 | no Windows runner in CI |
| A shop the person helps at | done | `docs/runtime-adapter.md` | `src/pages/OwnersOnly.tsx` | 69 |  |
| A shop's consent to cloud work | done | `docs/turning-on.md:156-160`, `docs/pilot-api.md:3013-3014` | `src/pages/ConsentPane.tsx`, `src/runtime/http/consent.ts`, `src-tauri/src/api_link.rs` (`PUT_PATHS`) | 232 | the one sentence said before it is taken back, and the link's words in Korean, Japanese and Chinese, wait on the owner (`docs/decisions/232-cloud-consent.md`) |
| Customize › Connections: sign-ins and who may use them | done | `docs/browser-control.md` | `src/pages/ConnectionsPane.tsx` | 21, 40, 45; proposed 276 |  |
| Delete the account in the app | done | `README.md:131` | `src/settings/DeleteAccount.tsx` | 124, 140 |  |
| Offline cache, sealed at rest | done | `docs/runtime-adapter.md` | `src-tauri/src/shop_cache.rs`, `shop_cache_key.rs` | 60 |  |
| Settings › People: helpers, invites, cover | done | `docs/people.md`, "The People screen on the desktop" | `src/pages/PeoplePane.tsx` | 32, 15, 237k |  |
| Settings › Security, and a helper's usual hours | done | `docs/people.md`, "Usual hours and the Security page" | `src/pages/SecurityPane.tsx`, `src/pages/PeoplePane.tsx` | 237k, 359 | Pause everyone there is a button that asks My team's own question; the flow's "Ask on this device for payments" is not built, as no such setting exists (`docs/decisions/359-team-pages.md`) |
| Several shops in one view, and the switcher | done | `docs/several-shops.md` | `src/runtime/http/shop.ts`, `src/i18n/en/shops.ts` | 7, 13 |  |
| The connected desktop: the shop's work and the owner's everyday writes | done | `docs/runtime-adapter.md` | `src/runtime/http/host.ts` | 5, 20, 44, 52 |  |
| This Mac as the shop's outpost | done | `docs/browser-control.md` | `src-tauri/src/outpost/`, `src/pages/OutpostPane.tsx` | 8b, 12, 19, 49, 56 | real-site writes wait on the owner's supervised trial (`officeExternalWrites`) |

### Accessibility and languages

| Feature | State | Promised at | Code | Row | Left |
| --- | --- | --- | --- | --- | --- |
| The second window with VoiceOver, IME and Reduce Motion | owner | `docs/second-window.md:897-919` | none | 191 |  |
| Thai | later | `README.md:124` ("Thai on the list"), `src/onboarding/Onboarding.tsx:13` | no `th` dictionary | 65 | parked by the owner (25 Nov: Thai is not needed yet) |
| A Ctrl+Alt key on a letter does not act on AltGr | done | `docs/keys.md:27-29` | `src/app/keys.ts` (AltGr matches), `src/app/keys.test.ts` | 99 |  |
| Arrows move focus between board cards, Enter opens | done | `docs/code-editor.md:48` | `src/code/laneBoard.ts` (boardNeighbor:19) | 162 |  |
| Each first-visit card's heading receives keyboard focus | done | `docs/code-editor.md:81` | unchecked (`src/code/FirstVisit.tsx` exists; focus handling not read) | 167j |  |
| English, Japanese, Korean and Chinese | done | `README.md:124` | `src/i18n/en`, `ja`, `ko`, `zh` | early rows |  |
| Every lane mark has its state in words for a screen reader | done | `docs/code-editor.md:1128` | `src/code/LaneDot.tsx`; `src/sidebar/MenuLanes.tsx` | 167a, 167b |  |
| Reduced motion: every move ends at once, the shimmer becomes grey text | done | `docs/motion.md:79-85` | `src/theme/motion.css` (reduced-motion block), `e2e/motion-shots.spec.ts` | 85a |  |

## Gaps in build order

47 proposed rows close every missing and partly feature above that can be built now. Three partly features have
none, since what they leave is in flight or waits on someone else: the iPhone app (240 to 244), a machine's preview
as video (no document designs it) and Codex's terminal Needs you (Codex documents no idle notification).

Order: the pilot of 7 Dec first (230 to 232), then the safety holes (233 to 235), the documents and the canvas (236,
237), then what a person meets every day in the chat and the editor, then the rest by what each waits on. Size: S is
one helper for about a day, M two or three days or two slices, L to be split before building. Model: Opus where a
design is unsettled or a safety rule is touched (an approval, a consent, what an agent may do alone, a public link),
Sonnet for a clear plan over routes and rules that exist, Haiku for mechanical document edits. Numbers run 230 to 239
and then from 246, since 240 to 245 were taken on alpha on 3 Dec.

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| next | 230. The owner's link code in the app (`docs/several-shops.md:113`, `docs/turning-on.md:170-172`): a signed-in owner asks for the code (`POST /v1/shops/owner-code`, built in `apps/api/src/shops.ts`) from Settings › People or the shop switcher, and the app shows its eight characters, when it ends and the one way to send it to the operator; a person signed in by email who is in no shop is told why and offered the code (`docs/sign-in-options.md:83-86`). Until it exists an owner who signs in by email never reaches their shop. Size S |  | Sonnet |
| next | 231. Signing in where an owner looks for it (`docs/sign-in-options.md:59-89`, plan row 33): the email code screen of Settings › Developer (`src/settings/EmailSignIn.tsx`) also on the first run's Welcome, which says today that signing in comes later (`src/onboarding/Onboarding.tsx:8-9`), and in Settings › General, with Practice and Connected named in an owner's words; `apps/desktop/README.md:43-44`'s "do not ship this build to an owner" settled with it. Size S | 230 | Sonnet |
| next | 232. A shop's consent to cloud work on the desktop (`docs/turning-on.md:173`, `docs/pilot-api.md:3001-3002`): Settings › Shop reads `GET /v1/consent/cloud` and changes it with `PUT`, for the owner only, in the owner's words; today the owner can give it only on an approval link (`apps/web/src/api/client.ts:183`) and withdraw it nowhere. Size S | the owner's words | Opus |
| next | 233. Project files the other coding agents read, held to asks as Claude Code's are (`docs/code-editor.md:2676-2689`): a project's servers, hooks, rules or allow lists in Codex (a project the person trusted still starts its MCP servers and hooks, and no switch leaves that layer out), Qwen Code (`.qwen/settings.json`), Kimi Code, Copilot CLI, Cline, Cursor (`.cursor/cli.json`, hooks and MCP file), Antigravity (hooks, MCP and project pages), Grok (a project's own allow rules) and DeepSeek Harness, and a person's own agent. For each: read the agent's own documentation, then guard the file, start the agent with the switch that leaves it out, or refuse the project. Size L, one slice per agent | 184 to try each with a real sign-in | Opus |
| next | 234. The asking rules' remaining holes (`docs/code-editor.md:469`, `:542`, `:982`, `:990`, `:2146`, `:2568`, `:2630`, `:3381`): everyday reads (cat, ls, git's, gh's, docker's, kubectl's, terraform's and helm's) moved from deny-lists onto per-program option allow-lists, "the next read's first target" (`docs/handoff.md:368-369`); a push read by what the person's git settings make it send; git-annex's keys that name a program or an address; OpenCode 2.3.0's Code Mode execute and its own schedules held to asks; ACP MCP cases that cannot be told apart statically refused; asks that still name no path given one; Grok's chat taking only arguments agent stdio accepts; and Kit's dial reading Grok's tool name, so a safe Grok step can go alone. Size M, two slices |  | Opus |
| next | 235. Workflows' two safety holes (`docs/code-editor.md:3304-3306`): the workflow allowance kept where only the app writes it (the shell's own file or the keychain), not in the app's web storage; and the project's real path checked again after git makes the lane, so a folder swapped for a link in between is refused. Size S |  | Opus |
| next | 236. The documents brought up to the code, as "Where documents disagree" lists them: `README.md`, `apps/desktop/README.md`, `docs/t3code-parity.md`'s "Today" column, `docs/paradev-parity.md`'s rows that promise more than their rows built, `docs/paradev-ux.md:193-194`, `docs/motion.md:75`, `docs/design-audit.md:15`, `docs/releasing.md`'s nightly branch, `docs/remote-access.md:38-41` and the `docs/code-editor.md` lines named there; and, for the lead, the words of plan rows 18, 33 and 102l-5 behind `docs/backlog.md`. Size S |  | Haiku |
| next | 237. The design canvas against this list: the lead, or a helper given the canvas, reads each board and adds as rows what it draws that no document promises, with this document's tables as the checklist. Size S |  | Opus |
| next | 238. Connected's writes that answer "not yet" (`src/runtime/http/host.ts:1369-1473`; `docs/runtime-adapter.md:166`, `:537`): first a short design of which an owner needs (steer, stop, answer a question, change the model, attach a file; rename a member or change its face; add or remove a schedule), with the API route and the approval kind of each, then one slice each. Size L, split before building |  | Opus |
| next | 239. Pause everyone on Connected stops at the next safe point, as the canvas draws it (`docs/runtime-adapter.md:539-543`, `:1316-1317`): today it holds routines only and a running job finishes; it needs a way in the API first. Size M | 238 | Opus |
| next | 246. An agent asking to share a file (row 83, "Open"; `src/runtime/artifactAsks.ts:9-10` already states the rule): a tool a coding chat can call that opens the same `askToShare` ask with the file's whole text and publishes nothing until the owner's yes; today only the Artifacts page opens one (`src/pages/ArtifactsPage.tsx:418`). Size M | the `artifactLinks` switch to try it | Opus |
| next | 247. What each runtime reports, drawn where the canvas puts it: the chat header's Answer, Used and Steps tabs and its cost line (row 85f, "Not built"), a lane's trace with each call's tokens and cost in integer satang (`docs/code-editor.md:159`), and the side menu's budget pill (`docs/design-audit.md:58`). First the field each runtime reports (Practice, Connected, the coding agents), then the drawing. Size M |  | Opus |
| next | 248. The rest of the chat box (rows 80 and 95): Home's ask box drawn as the chat's box, Buddy's choices kept past a restart, and one prompt history across chats (`docs/paradev-parity.md:85`). Size M |  | Sonnet |
| next | 249. The pane's Diff for every session, and the ways into it: a session in the developer's own folder read with git, a file's several changes totalled and not only the newest (row 71); the file opened at a diff line (`openFileInEditor` from `src/code/PaneDiff.tsx`); and Diff, Preview and Tests from the Code page's lane row and from the palette (`docs/paradev-ux.md:193-194`), where today only the session view has them. Size M |  | Sonnet |
| next | 250. Test results as the canvas draws them (`docs/code-editor.md:25`, `:71`, `:157`, `:1316`, `:1359`, `:3348-3349`): the last run's output kept (masked, bounded) with the failing test's wrong value; one tag, "Checked: 14 tests passed", and one line, "Edited 3 files and ran 14 tests"; more of a long output handed on, so a mocha run's counts survive the 8 KiB tail; readers for Cypress, ava, deno test and cargo nextest; pi's and the ACP agents' tool ends read; and the mocha and Python 3.12 samples checked against real runs. Size M |  | Sonnet |
| next | 251. The owner's view of Kit's work (`docs/code-editor.md:29`): an owner sees Kit's note and its one button, a developer the diff, the preview and the tests; first a short design of who counts as which and where that is set. Size M |  | Opus |
| next | 252. A lane's row as the canvas draws it (`docs/code-editor.md:20`, `:27`, `:134`, `:141`, `:3351`): the dial's level beside the agent; Ask Kit to fix it, with its effort word; each failing and passing check named after a pull request ("lint failed. Tests passed.") instead of a count; and the developer's own plan named, "Your Claude Code plan" in the composer and "Costs nothing from the AI budget" on the lane. Size S |  | Sonnet |
| next | 253. Main moving under a lane, the rest (`docs/code-editor.md:1326`, `:3360-3364`): the note for a lane whose folder has left its branch (a branch argument in Rust); the merge's result shown as the app's own diff after Kit merges; a file both sides changed the same way no longer counted as needing both (the blobs compared); and the row naming the other branch when Kit switched the folder. Size S |  | Sonnet |
| next | 254. Review, the rest (`docs/paradev-parity.md:158`, `docs/code-editor.md:1258`): lines selected on a request's own diff sent as a note to a lane, making one when there is none; and a browser spec that reaches Suggest in the review draft. Size S |  | Sonnet |
| next | 255. The editor's tree and saving (`docs/paradev-parity.md:169`, `:174`): a tree of folders with git's added, modified and untracked marks; a file compared with its saved version; and auto save. Size M |  | Sonnet |
| next | 256. Kept lane folders, the rest (`docs/code-editor.md:3339-3345`, `docs/paradev-parity.md:91`): a lane's folder removed from its own row while the session is listed, and several in one go; a kept folder's changes brought into the developer's folder as a diff to apply; counts past the newest 20 of a repository; a kept folder whose repository moved found again, or pointed to; a closed lane's conversation in the + menu's past conversations; and a note at close that the folder is kept. Size M |  | Sonnet |
| next | 257. What comes into a new lane's folder (`docs/code-editor.md:3319-3320`, `:3334`): the developer's uncommitted changes, or an ask first; other agents' project files (`.gemini`, OpenCode's) beside Claude Code's; and a skill that is a link, or a nested repository, copied with its content resolved safely. Size M | 233 | Opus |
| next | 258. Starting and arranging sessions (`docs/code-editor.md:132`; `docs/paradev-parity.md:86-87`, `:127`): a coding chat with no project, in a scratch folder with git; an existing project opened from GitHub (a clone step when adding a project; trying it needs a GitHub account); the sidebar's rows dragged to a new order (pin is built); and a running session switched between chat and terminal with its context for Codex and the other agents, not only Claude Code. Size M |  | Sonnet |
| next | 259. Waiting issue lanes resumed after an app restart (`docs/code-editor.md:2264`): the queue kept, or rebuilt at start, so a lane that waited for its turn is not lost. Size S |  | Sonnet |
| next | 260. Sign-in marks, meters and versions for every agent (`docs/code-editor.md:143`, `:680`, `:918`, `:3352`; `docs/paradev-parity.md:135`, `:138`): "Not signed in" on the + menu's row for Cursor and Antigravity, from the reads Providers already makes; a one-press sign-in for Claude Code and Codex when a session needs one; a sign-in mark for oh-my-pi, OpenCode, DeepSeek Harness and the ACP agents; usage meters for Accounts rows and every account, read in the shell as `src-tauri/src/claude_usage.rs` reads the sidebar's; and each agent's minimum version, with the line that upgrades it. Size M, two slices |  | Sonnet |
| next | 261. MCP servers and Skills for every agent (row 72, "still open"; `docs/code-editor.md:3318`): the page reads Claude Code and Codex only (`src/settings/mcp/McpSkillsPage.tsx:1-5`); add the other signed-in agents and Codex plugins' servers and skills, and make servers added with `claude mcp add` reach an added Claude Code account. Size M |  | Sonnet |
| next | 262. Titles and words by a model, the rest of row 96: commit messages, and agents other than Claude Code for titles and pull request words (`src-tauri/src/title_run.rs`). Size M |  | Sonnet |
| next | 263. The ACP agents, the rest (row 101c, `docs/t3code-parity.md:47`, `docs/code-editor.md:953`): registry entries that need environment variables offered with a card for them, kept where the owner decides secrets live; registry agents held to their asking modes as a hand-added agent is; and a thinking-level switch for agents that report `thought_level` (Antigravity). Size M | 293 for the variables | Opus |
| next | 264. Grok, OpenCode and pi beside the others (rows 101d, 106b): use outside Manut AI read for each (Grok's fields once real files show whether they are per turn or running totals, OpenCode's SQLite read-only, pi's sessions); a usage reader for added Grok and pi accounts; Grok's MCP servers shared with an added account; and oh-my-pi's accounts listed. Size M | 184 | Sonnet |
| next | 265. The second window answers everything main's card does (`docs/second-window.md:255-256`, `:352`): an agent's question (today refused with no effect), Allow for the session and Always allow, all through main's store and approval-core. Size S | 191 to try it | Opus |
| next | 266. A TERMINALS terminal shown in the second window (`docs/second-window.md:660-664`, "a later item"): a placeholder in main instead of a terminal whose keys are refused, its row bringing the window forward, counted as looked at for notifications, and the window's hints by a channel so it can drop its listen. Size M | 191 to try it | Sonnet |
| next | 267. The terminal daemon reconnecting in the same run (`docs/terminal-daemon.md:831`): after its connection to the helper dies, the app reconnects and replays instead of showing a lane as Running with no history until the next launch; and a lane's events and Tests result confirmed to come back after a restart now that lanes live in the daemon (`docs/code-editor.md:1529`). Size M | 153j to turn it on | Opus |
| next | 268. Kept lanes for oh-my-pi, the ACP agents and custom agents (`docs/terminal-daemon.md:810-813`): a replay of how each is made proved first, then each kept in the helper as Claude Code's and Codex's are. Size M |  | Opus |
| next | 269. The lane preview, the rest (`docs/code-editor.md:3368-3374`): the shell's hook telling the frame from the window, so the window loads only the app's own pages and the frame only loopback ones (the outpost's delegate shows how); a pane for a lane that runs in its own terminal; and a preview kept through a reload or a restart of the app. Size M |  | Opus |
| next | 270. What keeps running, the rest (`docs/code-editor.md:2848`, `:3365-3368`): shown inside an open session; commands an agent runs other than by `sh -c` (OpenCode, the ACP agents) listed; a command that left its parent for good still found (by process group or session); and a long-lived `sh -c` an agent keeps for itself, or a helper a shell's startup file leaves, not listed as commands. Size M |  | Sonnet |
| next | 271. A form to write a workflow (row 77b, "Open"): today a workflow is a JSON file in the folder the page names (`wf.folder.hint`); the form writes that same file and checks it as the runner does. Size M |  | Sonnet |
| next | 272. A workflow run that survives a restart (row 77b, "Open"): today `src/workflows/history.ts` ends it as `app_closed`; a run resumes at its last finished step, and a step that sends, posts or pays is never run twice. Size M |  | Opus |
| next | 273. Richer workflows (`docs/code-editor.md:3310-3311`): steps that branch, wait or ask the person, and a run on another project's lane settings (a level per workflow, which is a safety decision). Size M | 271 | Opus |
| next | 274. Webhooks without the relay, and late redelivery (row 109, "Left"): a webhook-only mode, and a delivery more than a day after a pull request opened. Size M | 109b, 192 | Opus |
| next | 275. The outpost's smaller slices (`docs/browser-control.md`, "Next slices" 4): a live row for a step while it runs, then sign-in forms inside frames, typed only on the frame's own origin. Size M |  | Opus |
| next | 276. Customize › Connections' left pane (`docs/browser-control.md`, "Next slices" 3): the shop's AI models and renaming a sign-in's site now; the shop's channels when LINE comes back (188). Size S |  | Sonnet |
| next | 277. Another machine's phone simulators on the desktop client, and a machine's status naming its tools, Xcode and Android (`docs/multi-machine.md:1607`, `docs/phone-simulators.md:228-230`; row 110's "Left"). Size M | 110b | Sonnet |
| next | 278. Three machine features with no design (`docs/t3code-parity.md:40`, `:73`, `:79`): switching threads on a bad connection, machines kept for a role, and opening a project in an editor on another machine; a design first, in `docs/multi-machine.md`, then rows. Size M |  | Opus |
| next | 279. Manut AI's MCP server past threads (`docs/paradev-parity.md:200`, row 103): tools for terminals, tasks and hosts, each held to the same asks as the app's own buttons. Size M | 285 | Opus |
| next | 280. An editor chosen for one project (`docs/backlog-notes.md:23-24`, `docs/t3code-parity.md:125`): Settings › Developer › Editor holds one choice for all projects (`src/settings/EditorSetting.tsx`); a map from a folder to its project, so Open in an editor uses that project's choice. Size S |  | Sonnet |
| next | 281. The look's leftovers (`docs/design-audit.md:15`, `:82`, `:94`, `:146`; `docs/motion.md:75`): the 196 font sizes of 10 to 11.5px in 31 stylesheets raised or retired, with a test; one segmented switch (the 28px pill) for the model picker, Automations and Settings; a job progress bar that fills once; and a picture-and-measure pass, in light and dark, over the five screens the review could not reach. Size M |  | Sonnet |
| next | 282. Lane review, Viewed and project-command words in ko, ja and zh (`docs/code-editor.md:1534`; rows 145, 146, 167h): the English copies left in those dictionaries translated. Size S |  | Sonnet |

## Owner items with no row

12 proposed owner rows: checks and decisions only the owner can make, which no row tracks yet or which sit in a
row's "Left" with no row of their own. The features they settle name them in the Row column above.

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| owner | 283. The real checks of Manut AI on more than one machine (items 108a to 108n, all switched off): an hour of the app hidden with the relay steady (`docs/multi-machine.md:251`), a real pairing with its relay and macOS sheet, a real shell from afar (108f), a real update and pairing from afar (108h), a real second Mac for moving a project (108i), and the local road's consent words (108j). | 108n |  |
| owner | 284. Computer use on a real Mac: the owner's hands-on steps 1 to 18 (`docs/computer-use.md:355-408`), the suggested keys, and which agents get it beyond Claude Code chats (Codex, the ACP agents, terminal sessions; `docs/computer-use.md:410-419`). | 82, 104 |  |
| owner | 285. Manut AI's threads MCP server with a real MCP program (items 103a to 103d, off): the switch on, one program listed, a read and a message card answered. | 103d |  |
| owner | 286. One small round of two helpers on this Mac (`docs/several-agents.md`, 102h and 102j), and the owner's yes or no to the lead's provisional answers (row 102). | 102k |  |
| owner | 287. The asking questions the security reviews left for the owner: at "edits alone" an agent may edit a test and run it alone (88); running the scripts in an agent's drawing (98); option allow-lists for everything that goes alone (112); a changed large file stays a pointer after an automatic pull (118); and Ultracode (132). |  |  |
| owner | 288. Three first runs only a person can make: a workflow with a real agent (77b), Open in an editor on a real Mac (107), and Design pressed in a real lane's preview (156). | 77b, 107, 156 |  |
| owner | 289. The outpost's supervised trial on a real site (`officeExternalWrites`; `docs/browser-control.md`, "Next slices" 1). | 49, 56 |  |
| owner | 290. iPhone simulator taps and keys: the computer-use permission, or Apple's private frameworks (`docs/phone-simulators.md:218-235`; row 110's "Left"). | 193 |  |
| owner | 291. The phone link's words and cost: the consent sheet's marked sentence on who runs the relay (78b), the relay's Workers Paid cost, and the Tailscale road's words (78f-2). | 78f-2d |  |
| owner | 292. The coding agents' open questions, answered with real sign-ins on the owner's Mac (`docs/code-editor.md:1258`, `:1278`, `:2435`, `:2629`, `:2668-2678`, `:2749`, `:2771`, `:3336`): a real Claude Code's titles, Suggest and a suggestion over several turns (it spends the owner's tokens); one OpenCode 2.3.0 chat, and whether it fills `{env:}` and `{file:}` in an instructions file; a folder's local-scope MCP servers in an app chat; output styles and Claude Code workflows held by the source list; a Gemini CLI run under `--acp` before its guard; Claude Code reading the appended instructions again after a compaction; Codex committing inside its sandbox in a lane; and a real Forgejo server with gt signed in. | 184 |  |
| owner | 293. Product calls the documents leave to the owner with no row (`docs/code-editor.md:72`, `:124`, `:142`, `:166`, `:510`, `:3325`, `:3385`): where a developer's secrets live (a real secret for a preview, Kit asking for one, a secret found in the code moved out); whether a job may use the AI budget when the person's plan is at its limit; the Artifacts page's states, since going live reaches customers; whether commands that run the project's own code or reach the network (terraform plan, pulumi preview) count as reads; and bringing the chat back with the files after a rewind (a fork adds a thread to the developer's own agent). |  |  |
| owner | 294. A Windows machine, or a Windows runner in CI, for the Windows work waiting on one (row 190's reason; the builds of 111b and 111c never run in a release nor tried): added accounts, saving and opening a lane file, What keeps running's reader, a disk's top, the lane preview and its frame, and a lane switcher key; and a Linux machine for the AppImage and .deb. | 190 |  |
