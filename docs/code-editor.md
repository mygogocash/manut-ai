# The code editor

What a developer meets when they open the hood, or when they use Manut AI for their own software: the design
canvas's Code, StatesCode, StatesCodeDev and KitCode boards (roadmap Phase 6, "the full code editor"). Kit is the
coding engineer. A shop owner sees a note and a button; a developer sees the lanes, the diff, the tests and the
terminal.

The desktop's Code page (`apps/desktop/src/pages/CodePage.tsx`) is the fork's coding sessions and terminals, grouped by
folder (`src/sessions/`), and the Tasks row (`src/tasks/`), each reached from the Developer view's tabs since item 351 ("The Developer
view as one workspace" below). A coding session runs the developer's own agent (Claude
Code, Codex, oh-my-pi and others) in a folder on this Mac, through the shell (`src-tauri/src/agent_chat.rs`). pi and OmO are
not offered or started until they have an approval path (item 170).

Each state below says whether the desktop **has** it, has **part** of it, or **lacks** it, and where. **Owner** marks a
state that needs the owner: a real GitHub account, money, a real sign-in or real secrets.

## The Code board: a lane open

| State | Desktop | Where |
| --- | --- | --- |
| Lanes: a band with New lane, a row per lane with its title, "Kit, Careful" and a status tag | Part (this branch): the Kit panel opens with a Lanes band with a quiet New lane link (drawn even while the project has no lane), a row for each coding session that runs as a chat, with its title, "Kit · Claude Code", its branch and a state tag. Terminals stay in their folder groups below. Under the lanes, Kit's folders kept: a lane's folder that outlived its session, with Show folder and Remove. A lane is started from the + menu's Chat with Kit (item 66), or from New lane in the band, which opens that menu (item 68; see [Starting a lane](#starting-a-lane)). Since item 252 the row names the dial's level beside the agent ("Kit · Claude Code · High"), and a pull request with a failing check offers Ask Kit to fix it with that word. The board keeps the band over an open lane; since item 167a the side menu lists every project's lanes instead while the code mode is open, each with one state mark and the open one marked, and ⌥⌘↑ and ⌥⌘↓ open the previous and next (see [Lanes in the side menu](#lanes-in-the-side-menu-item-167a)) | `code/Lanes.tsx`, `code/KeptLanes.tsx`, `code/KitPanel.tsx`, `sessions/SessionsSection.tsx` (`ChatWay`), `sidebar/MenuLanes.tsx` |
| The lane's own branch (`kit/promptpay-qr`): "Kit works on a separate branch. Nothing is live." | Has (this branch): a chat session gets a branch of its own as it starts, named from its first message and made from the branch the developer's folder is on, checked out in a folder of its own (a git worktree under `~/.manut/lanes`), where its agent works. Several lanes work at once, none touching another's files or the developer's folder, whose branch, index, stash and HEAD never change because of a lane. The row and the composer's foot show the branch. Nothing is pushed or merged but through the asks of [Source control](#source-control). See [Where a lane works](#where-a-lane-works) | `code/laneBranch.ts`, `src-tauri/src/lane.rs`, `sessions/sessions.ts` (`startLane`) |
| "Checked: 14 tests passed" | Has (item 250): the lane's one tag says it, "Checked: 14 tests passed" ("Checked: 1 test passed" for one), in the band, the side menu, the palette and the open lane's top bar, all made by `markWords` (`code/laneMark.ts`); a runner that prints no count (`go test` without `-v`) says plain "Checked". It is read from the test run's output (vitest, jest, node's own runner, pytest, `go test`, `cargo test`, mocha, Playwright Test, Python's `unittest`, Cypress, ava, `deno test` and `cargo nextest`). A run that cannot be read is Not confirmed, never Checked | `code/testRun.ts`, `code/lane.ts`, `code/laneMark.ts` |
| Revert this turn | Has: Rewind, on the line under the box beside the branch, puts back the files and the chat of a kept turn; the newest is picked first. Claude Code and Codex only. The agent's own Edit on the last message still takes back the chat only, and then the lane says the files stay as they are | `sessions/RewindPanel.tsx`, `sessions/rewind.ts`, `src-tauri/src/turn_files.rs`, `code/lane.ts` |
| Open pull request | Has (item 75): Put up for review under a lane's row and (item 167e) as the one dark button in the lane's top bar pushes the lane's branch and opens its pull request through `gh` or `glab`, after one ask that names the repository, branch, base, title and body exactly as sent, settled once; an open one then offers Merge, asked with its method and exact message. A lane whose branch has an open pull request shows "Pull request #12 (Open)" quietly under its title, and pressing it opens Tasks on that repository with the request selected (item 76, [Pinned, snoozed, settled and archived](#pinned-snoozed-settled-and-archived)). The top bar holds the lane's branch and its state as the board's tags, and says the request's checks, as a count ("2 failing", "1 running", "Checks passed", "No checks"), and its review beside Merge (see [The lane's top bar](#the-lanes-top-bar)). See [Source control](#source-control) | `code/LaneStep.tsx`, `code/Review.tsx`, `code/reviewAsk.ts`, `src-tauri/src/review.rs`, `tasks/pulls.ts`, `code/Lanes.tsx` |
| The request, "Edited 3 files and ran 14 tests", Kit's note, the changed files with their counts | Has: the session's timeline shows each step and a file edit's diff, and (this branch) the pane beside a lane lists the changed files with their counts. A Checked lane's line says "Edited 3 files and ran 14 tests." (item 250: the files are those the lane's chat changed, `changedFiles`; "Ran 14 tests." when it changed none; "Edited 3 files and ran the tests." when the runner gave no count) | `chat/activity/Work.tsx` (`DiffView`), `code/LanePane.tsx`, `code/lane.ts` (`editedLine`) |
| Tell Kit what to change, add a file, the Code chip | Has: the session's composer (item 80, the same box as Buddy's), in two rows as the canvas draws it: the text, then a + for Add context (Files; Folder, named in the message by its path and never copied; Actions and skills, the agent's `/` menu, also over text already typed), the agent, the model with its effort, the approval level, the microphone and voice mode (item 81, the Mac app: speak the message, or talk with Kit and hear the answer, the asks still on their cards; `docs/voice.md`) and Send. No Mention: a coding agent knows no team | `sessions/SessionView.tsx`, `chat/box/`, `chat/parts/Attach.tsx`, `chat/parts/Composer.tsx`, `voice/` |
| "Your Claude Code plan" in the composer | Part: a session runs on the developer's own sign-in; the box names the model (moved there from the header) and its effort, not the plan. Since item 132 (GoSpark's flow) the model chip opens the effort card: the level large by GoSpark's words (High, Extra High, Max), the model under it, which opens the agent's model list as the card's second view (Back, or a pick, returns), Reset to the default level, and a slider with one stop for each level the agent reported, moved by a drag (which sends only the level it lets go on), a click or the arrow, Home and End keys, each stop crossed ticking with item 131's effort sound. At the top level the title and the track take the provider's colour from its mark (Claude Code's terracotta; Codex in the ink). A Claude Code chat's card adds "Ultrathink this message", which puts a visible `Ultrathink:` line at the top of the draft and takes it out again; a word typed by hand or a slash command locks it. Nothing new reaches the agent: a level goes by the same effort input as before. No fast mode (no agent reports one) and no Ultracode switch. Since item 287 (the owner, 6 Dec 2026: Ultracode is off by default) each Claude Code chat starts with it off for its process (`apply_flag_settings` with `ultracode: false`, never the settings file); the person can turn it on with Claude Code's own `/effort` command. Claude Code's keyword trigger (`workflowKeywordTriggerEnabled`, on unless the person turned it off) still opts one turn in when a message holds the word "ultracode" | `sessions/SessionView.tsx` (`SessionModel`), `chat/box/ModelMenu.tsx`, `chat/box/EffortCard.tsx`, `chat/box/effort.ts`, `chat/box/ultrathink.ts`, `docs/decisions/132-effort-card.md` |
| Diff, Preview and Tests beside the lane | Part (this branch): the chat of a lane has a pane beside it, "What to look at", with the chips Diff, Preview and Tests, Diff first; it goes under the chat when the column is too narrow for both. Diff: each file that really differs in the lane's own folder from where the lane started, read from git (so it holds after a restart and shows a subagent's edits), with the added and removed counts, drawn as the timeline draws a change, and (item 146) a review: unified or side by side, the list or one file at a time, and the lane's commits and uncommitted work as sections; from the chat's own events where the shell cannot read, each file once as the total of its changes; read from git too for a session in the developer's own folder, from when the session began (item 249); a line's number opens the file in the editor at that line (item 249); and the chips can be opened from the lane's row and the command palette (item 249). Tests: the last finished run's result as the lane read it, when it finished, the command that ran it, whether a file changed since, and any run in progress; under each failing test's name the lines in which the runner said what was wrong, and under a fold the end of what the run printed, as the lane kept it (item 250: masked and bounded, in memory only). Preview (this branch): the lane's project run with its own dev server in the lane's own folder: the command named first (`$ pnpm run dev`) with Start, then Running at its address with Open in browser and Stop, Stopped, Ended with its exit code and its last lines, or Could not start with why; the Sample rows under it. While it runs at an address of this computer, its page is drawn in a frame that fills the view, as the board draws the page in a box, with Reload and Open in browser above it (this branch). See [The pane beside a lane](#the-pane-beside-a-lane), [The preview of a lane](#the-preview-of-a-lane) and [The page in the pane](#the-page-in-the-pane) | `code/LanePane.tsx`, `code/PaneDiff.tsx`, `code/paneReview.ts`, `code/LanePreview.tsx`, `code/previewFrame.ts`, `code/previewStore.ts`, `src-tauri/src/preview.rs`, `code/changes.ts`, `code/laneFolder.ts`, `src-tauri/src/lane_diff.rs`, `code/lanepane.css`, `sessions/SessionView.tsx` (`LaneSplit`) |
| The owner sees only the note; a developer gets the diff, the preview and the tests | Lacks: the Code page is the developer's view only. Designed in item 251, to be built by rows 251a to 251h: see [The owner's view of Kit's work](#the-owners-view-of-kits-work-item-251) | |

## The Lanes Board (item 162)

The Lanes band has List and Board, remembered on this Mac as `manut.lanes.view`. List starts as before. Board
shows columns in the switcher’s order of what needs the person: Needs you, Not looked at, Working, Checked or
Tests failed, In review, Merged, Removed. Empty columns say “No lanes here.” quietly and are only 112px wide, so the
columns that hold lanes keep their 280px. While Board is shown the room takes the page's whole width instead of its
736px reading column (8 Dec 2026), so at 1440 wide all seven columns show; the columns scroll horizontally within
the band when they still do not fit.

The first three columns and the latest-movement order come from `code/switcherCycle.ts` (`bucketLanes`, item
167c). The remaining lanes split by the request the app has read: merged first, then open or draft in In review,
then the other resting lanes in Checked or Tests failed. A resting lane without a confirmed test result keeps
its actual mark, including Failed, Reverted, Not confirmed or Not run yet; the column never marks it Checked.
An ask, an unseen result or a running turn takes precedence over a request’s state. Every session lane is shown
once, including snoozed and archived lanes; job and helper lanes each stand in their own column, with a helper’s
lead still named. List keeps its grouping and put-away line.

Each card reuses the list’s row: its one `laneMarkOf` mark, title, branch, ports and quiet state line. Opening it
calls the same `openLane` as Answer Kit and the switcher: only the selected session changes. A lane asking a
question or permission opens with its card in view, unanswered. Arrows move focus between cards, skipping
empty columns horizontally and keeping the nearest row; Enter opens. Nested controls keep their own keys.
Cards cannot be dragged between columns, and no column has a write path for a lane’s state.

Removed holds the existing kept-folder rows from `code/KeptLanes.tsx`. These have no session to open; Show
folder, Start a lane from here and Remove keep their existing behavior, including the exact removal ask.
Switching views neither starts a lane nor removes a folder.

`code/laneBoard.test.tsx` checks every state and request bucket, priority, recency, empty columns, row contents,
keys and opening with a stand-in store: both click and Enter permit only `ui.session`, retaining chats and
both open asks by identity with no bridge call. A temporary automatic question answer makes both safety tests
fail. `code/laneView.test.ts` checks persistence and unavailable storage. `e2e/lane-board.spec.ts` covers the
view choice across reloads and opening an asking lane by mouse and keyboard; it is written for CI and was not
run by this helper.

## StatesCode: lanes, test output and artifacts

| State | Desktop | Where |
| --- | --- | --- |
| Working: the pill names the real step, with the time | Has (this branch): the lane's tag names the agent's own step ("Running tests" while a test run runs) with the time, and its line says Kit works on a separate branch and nothing is live | `code/Lanes.tsx`, `chat/activity/Activity.slot.tsx` |
| Needs you: Kit asks a question, "Answer Kit" | Has: the agent's questions are cards, and Needs you lists them. The lane says "Kit asks: …" with Answer Kit (this branch) | `chat/cards/Cards.slot.tsx`, `pages/NeedsPage.tsx`, `code/Lanes.tsx` |
| Checked, and Tests failed ("1 of 14 tests failed", the test and the wrong value) | Has (item 250): the tag "Checked: 14 tests passed" with the line "Edited 3 files and ran 14 tests.", and "1 of 14 tests failed. Nothing is live." with the failing tests named and, in the Tests view, the lines in which the runner said what was wrong under each name, as it printed them (`AssertionError: expected '59.00' to be '590.00'`, then its Expected and Received lines); nothing is worked out from them | `code/lane.ts`, `code/Lanes.tsx`, `code/LanePane.tsx` |
| Reverted, and Bring it back | Has (this branch): after Rewind the chat says "Rewound to before “Thai date format”. 3 files are back as they were.", and the lane says Reverted with the time, that the files are back, and Bring it back, while the shell still keeps the files from before the rewind (until the next turn starts). Bring it back opens a panel under the row: how many files go back, the files changed by hand since the rewind (kept unless unticked), and that the chat stays where the rewind left it. After it the lane reads by its tests again with "You brought the files back at 10:02. The chat stays where the rewind left it." After the agent's own Edit, which takes back only the chat, the lane says the files stay as they are and offers nothing. See [Bring it back](#bring-it-back-after-a-rewind) | `code/BringBack.tsx`, `code/lane.ts`, `code/Lanes.tsx`, `sessions/rewind.ts`, `src-tauri/src/turn_files.rs` |
| Test output, passing and failing | Has (item 250): the terminal and the step show the output. The lane reads its result (vitest, jest, node's own runner, pytest, `go test`, `cargo test`, mocha, Playwright Test, `unittest`, Cypress, ava, `deno test`, `cargo nextest`) and keeps the end of the last run's output, masked and bounded (`keptOutput`: any key hidden first, each line cut at 400 characters, the last 12,000 characters, in memory only); the Tests view beside the lane shows what it read (the count, the failing tests' names with the lines the runner said were wrong, when the run finished and its command) and, under a fold, that output. The chat's own step keeps none: only the lane's last test run does | `code/testRun.ts`, `code/lane.ts`, `code/LanePane.tsx` |
| Artifacts: Building, Private preview, Needs you, Live, Rolled back, Failed | Part: the Library page (item 83, switched off, `docs/turning-on.md`) shares an HTML or Markdown file, and since item 84 a bundle of the person's skills, as a link anyone with it can open, each publish and each removal asked first, and lists the links with Open, Copy link and Remove; its states are about the sharing (off, Practice, signed out, reading, failed, ready), and none of the board's six is drawn. Going live reaches customers (Owner) | `pages/ArtifactsPage.tsx`, `pages/artifacts.ts` |

## StatesCodeDev: for developers

### The first visit to Code (item 167j)

The first visit asks four things on the Code page, one card at a time: a project (Add a folder or item 100b's New
project), the preferred agent, how much Kit does alone and what to see of Kit's work. Next and Skip move to the next card;
Skip all ends the visit. Finishing or skipping the last card ends it too. The visit then gives way to item 167g's existing "What should
Kit build?" box wherever the page is empty. Each new card's heading receives keyboard focus. There is no setup modal.

The record (`manut.code.visit`) and preferred project and agent (`manut.code.preferences`) stay in this Mac's local
storage beside the shop's first-run state. A quit partway through resumes at that card; a completed or skipped visit
never returns. Settings › Under the hood › Code keeps the first three choices available without restarting the visit. Its
entry follows Terminal, uses the set's laptop icon, and is also reached by the command palette's Settings › Code row.
Each card says "You can change this later in Settings". The Code page and side menu share the preferred project's fallback
after a restart. A folder is added to the Code page's existing list, and New project
opens its existing panel. Bring over Claude Code and Codex work opens item 101e's existing offer, with its own picks
and confirmation; opening it does not bring anything over. Settings holds the fourth as the row "Show the code" (item 251a).

The agent list and each status line reuse Settings › Providers' discovery and wording, including an agent that is
off, missing or signed out. Reading sign-in checks the active account, including Grok's, before any provider fallback;
it does not run Providers' version checks or account auto-switch. Choosing an agent records a preference only. It
never signs in, switches accounts, starts an agent, sends a message or writes an agent's settings. The empty Code
page uses that preference only while its Chat with Kit menu offers that agent. pi and OmO (`NO_ASKS`) are excluded
both when listing providers and when accepting a choice, including a stale choice.

The dial is the existing project setting (`manut.kit.projects`), with Asks every time chosen for a project with no
saved level, and "Going live always asks, at every level" under it. Rendering, Next and Skip do not change a level;
only a person's press can make it looser. An existing explicit project level is preserved. If no project is available
after skipping the project card, the dial shows Asks every time with disabled levels and explains that adding a
project enables them; no broader default is invented. The existing approval path still asks before going live at
every level, even with a kept project rule.

`code/FirstVisit.test.tsx` covers order, resuming, Skip and Skip all, returning to the build box, Settings, provider
states and preference-only writes with every stand-in host and bridge call recorded. It holds the safe default and
tests going-live decisions at all four levels. Temporarily changing `DEFAULT_KIT_LEVEL` to `edits_alone` made its
default assertion fail; it was restored and the tests rerun. `e2e/code-first-visit.spec.ts` covers Skip all across a
reload and skipping through the cards. Browser execution and visual verification are left to CI and the lead.

### What Kit may do

| State | Desktop | Where |
| --- | --- | --- |
| Kit asks to run a command: Allow once, Always allow in this project, No; "Adds 1 package to the project." | Has (this branch): a coding session's ask says what the step does, and offers No, Allow once and Always allow in this project, which keeps a rule for the project. The shell names each ask's tool, command line, paths and folder from the agent's own message, and the dial reads those | `src-tauri/src/ask_tool.rs`, `code/command.ts`, `code/ask.ts`, `code/KitCardParts.tsx`, `chat/cards/Cards.slot.tsx` |
| How much Kit does alone: Asks every time, Edits alone, Edits and safe commands, Everything in this project. "Going live always asks, at every level." | Has (this branch): the dial on the Code page, per project, and the asks it settles by itself. The chat box's approval menu (item 80) offers the same dial for the session's project under the agent's own presets (Ask, Plan, Accept edits for Claude Code), one setting in two places; an agent with no presets shows the dial's level on the button | `packages/member-grants/src/kit.ts`, `code/KitPanel.tsx`, `code/kitAsks.ts`, `sessions/SessionView.tsx` (`SessionApproval`) |
| Outside the project: blocked and shown, with Allow this folder | Has (this branch): denied as it is asked, listed on the Code page, and Allow this folder lets Kit read there | `code/kitAsks.ts`, `code/KitPanel.tsx`, `code/project.ts` |
| What Kit may read without asking (item 309b, the owner, 6 Dec 2026): inside the project, alone; outside it, stopped as above; a file that looks like it holds keys, refused | Has (this branch): a read inside the project goes alone at every level; a read outside it is stopped and shown. A read of a key file (`.env` and its kin but the samples, `.dev.vars`, private keys, the registries' and clouds' sign-ins, anything under `.ssh` or `.gnupg`) is denied by itself at every level, inside the project too and in a folder Kit may read, settled as "Refused: the file may hold keys", and offers no folder to allow. A command that reads, checks or cannot be read and names one is refused the same way; a line that saves or sends keeps its own ask. The shell names where a read really goes on the disk beside the path as written, so a link out of the project reads as outside and a link to a key file is refused as that file (`real_paths`). Edits through a link are still read by their letters | `packages/member-grants/src/kit.ts`, `code/command/keyFiles.ts`, `code/ask.ts`, `code/kitAsks.ts`, `src-tauri/src/ask_tool.rs`, `code/ask.reads309b.test.ts` |

### Secrets

| State | Desktop | Where |
| --- | --- | --- |
| Kit needs a secret: typed once into the vault, Kit uses it without seeing it | Part (items 293, 293b, 293c). The owner decided on 6 Dec 2026 that a developer's secrets live in the macOS keychain or the credential vault, never a file. A preview's secret is typed once into this Mac's keychain and reaches only shell-started previews (`for_start`) and allowed lane `setup`/`teardown` scripts (`for_command`, whose output is masked and which refuse AI agents). Since item 293b the chat asks mid-turn when Kit's change reads a secret by name the project keeps no value for, above the chat box, with a password field into the same keychain item, Keep and Not now. Kit is sent nothing; Kit's own commands and interactive shells never get it (see [Kit needing a secret, and a key moved out of the code](#kit-needing-a-secret-and-a-key-moved-out-of-the-code-item-293b)) | `src-tauri/src/preview_secrets.rs`, `src-tauri/src/lane_scripts.rs`, `code/previewVault.ts`, `code/SecretNeed.tsx`, `sessions/SessionView.tsx` |
| A secret found in the code: moved out, never committed | Part (items 293b, 293c): a key in Kit's changes is found and named, a commit or push then asks at every level, and no diff shows it. Since item 117 a commit or a push the dial would let go alone first reads what it saves (the lane's own diff), so a key a command wrote makes it ask too, as does a diff that could not be read. Since item 293b (extended in 293c) the note has Move it out: the shell, not Kit, takes one or more keys out of JavaScript, TypeScript, Ruby, Python (with `import os`), Go (with `import "os"`), `.env`, or JSON files into this Mac's keychain and replaces them in place, after one ask settled once through approval-core that names the file, every line and every variable. The page sees only the lines with every key masked. A file of another kind, a Go `const` or struct tag, or a key outside a replaceable string/assignment is refused with why. The commit and push asks stay | `code/secrets.ts`, `code/kitAsks.ts`, `chat/activity/Work.tsx`, `code/MoveOut.tsx`, `code/secretMove.ts`, `src-tauri/src/secret_move.rs` |
| No secret in the preview: a sample until the owner adds one | Part (this branch): the state and its words. A secret Kit's changed code reads by name (`process.env.PROMPTPAY_SHOP_ID`) shows as Sample, "The preview has no shop ID yet, so the QR code is a sample", with Add the shop ID. The rule for what a preview runs with (a sample unless the owner added that secret) is `previewEnv`, and the preview of a lane runs with it, with a sample too for each secret the lane folder's `.env.example` names. Since item 293 Add opens a password field (not filled in, not remembered) whose value goes once to the shell and into this Mac's keychain (service `xyz.manut.desktop.preview`, one item per project and name, the project hashed), never a file; the field is emptied as it is sent. The row then reads Keychain, "The preview runs with your value for PROMPTPAY_SHOP_ID, kept in this Mac's keychain.", with Remove. The page still starts every preview on samples, and the shell puts each kept value over its sample just before the process starts (`for_start`), finding the project from the lane's own record, so no real value passes through the page and the preview's line of samples leaves it out. No command reads a value back. The keychain calls themselves are tested only in CI; the browser stand-in keeps names only | `code/preview.ts`, `code/previewRun.ts` (`previewSecrets`), `code/PreviewSample.tsx`, `code/previewVault.ts`, `src-tauri/src/preview_secrets.rs` |

### The project and its history

| State | Desktop | Where |
| --- | --- | --- |
| Open an existing project: from GitHub or a folder on this Mac; Kit reads it first and changes nothing | Part: a folder can be added and sessions start in it, and plan mode reads without changing. Since item 258, New project's panel also has Open a project from GitHub: a checked GitHub address (or `owner/repo`) cloned by the app's git, with fixed arguments and no shell string, into a new or empty folder inside home, with a running line and git's own words on failure; a private repository needs git's own sign-in. Tried only against a local bare repository, never a real GitHub account (Owner: a real GitHub account; a list of the person's own repositories waits on `gh` signed in) | `sessions/folders.ts`, `src-tauri/src/repo_clone.rs`, `code/NewProject.tsx`, `code/cloneFrom.ts` |
| The main branch moved: "1 file needs both changes", Let Kit merge, Show me both | Has (this branch): the list's row of each lane whose own base moved has a small mark ("main changed while Kit worked" as its tooltip and label, item 353), and the note "main changed while Kit worked. 1 file needs both changes." is drawn once, at the top of the open lane (`code/LaneMovedBox.tsx`), with the files, read in the lane's own folder. The Board's card draws the note too, and there its Let Kit merge is a secondary button, since a lane card holds one primary button at most (`docs/design/redesign/flows/code.md`); the open lane's box keeps its primary one (item 358). A lane with nothing of its own to merge (no commit and no changed file) has no note in its row, in the open lane or on its card, because `movedOf` finds no file both sides changed; Practice's stand-in (`MockHost.mainMoved`) used to give every lane the canvas's three files as its own, and now gives a lane the files its agent edited (its own and its sub-agents', kept across an adopted chat's replay and into a fork's copy), plus the canvas's three where a spec staged commits or changed files for that folder (`__manutLaneAhead`, `__manutLaneChanged`); the shipped app never had the fault, since it reads git. Let Kit merge is also in the row's menu, the same handler. Show me both draws what the lane's base changed beside what Kit changed. Let Kit merge sends Kit the ask as a message, to the lane of the row it was pressed on when that lane runs as a chat in the project, else to the project's newest chat (none running: a new session with the ask in its box); Kit's steps then ask through their own cards. The developer's folder keeps a note under Kit's dial, read for the project's default base, while Kit works in it (a session with no folder of its own). See [How the main branch moving is read](#how-the-main-branch-moving-is-read) | `src-tauri/src/git_moved.rs`, `code/moved.ts`, `code/MainMoved.tsx`, `code/useMoved.ts`, `code/Lanes.tsx`, `code/askKit.ts` |
| A check failed after the pull request: "Pull request 12: lint failed. Tests passed." | Part: Tasks reads a pull request's checks through `gh`, and the lane's top bar says them beside Merge (item 167e) as a count ("2 failing", "1 running", "Checks passed", "No checks"), not each check by name as the board does (Owner: a real GitHub account to try it) | `tasks/TasksPage.tsx`, `tasks/board.ts` (`checksWord`), `code/LaneStep.tsx` |
| Rewind: pick a turn; the files and the chat go back together | Has (this branch): see [Rewind to before a turn](#rewind-to-before-a-turn) | `sessions/RewindPanel.tsx`, `sessions/rewind.ts`, `src-tauri/src/turn_files.rs` |

### Your own AI plan

| State | Desktop | Where |
| --- | --- | --- |
| Working on your plan: "Costs nothing from the AI budget." | Part (item 252): a working lane says it under its row; the model menu names "Your Claude Code plan" | `code/Lanes.tsx`, `sessions/SessionView.tsx` |
| Your plan is at its limit: Wait, or use the AI budget for this job | Has (item 293), as the owner decided on 6 Dec 2026: the job stops and waits, and there is no "use the AI budget". A turn whose failure words say the person's plan is at its limit (the spent-plan words the helper rules already read, `jobs/rules.ts`) ends with "Your plan is at its limit, so this job stopped. It uses nothing from the AI budget. Send it again when your plan resets.", or "until 15:00" when the agent gave the time, and the lane's row says "Stopped at your plan's limit. Nothing comes from the AI budget." until its next turn. Nothing resends it by itself. Seen only with made-up failure words: a real plan at its limit was not tried | `sessions/planLimit.ts`, `sessions/sessions.ts`, `code/lane.ts` (`endedAtLimit`), `code/Lanes.tsx` |
| Your plan needs a sign-in | Part: a session that is not signed in says so and points to Settings › Providers, where Accounts now is; a Claude Code or Codex session offers Sign in, which starts the CLI's own login with fixed arguments and hears back only yes or no (item 260b); oh-my-pi, OpenCode, DeepSeek Harness and the ACP agents are marked from what their last chat said, else "sign-in unknown" (Owner: a real sign-in to try it) | `sessions/sessions.ts` (`signedOutSaid`); Cursor and Antigravity too since item 260, from `sessions/providerSignins.ts`; `sessions/OnePressSignIn.tsx`, `src-tauri/src/agent_signin.rs` |
| Your own MCP servers and skills, wherever the agent runs | Part (items 72 and 261): see [MCP servers and skills](#mcp-servers-and-skills); built, except that an added Grok account does not get Grok's MCP servers (row 264), and the Settings page lists Claude Code's, Codex's, Gemini CLI's and Grok's only (OpenCode, Cursor and oh-my-pi wait for a format this Mac can confirm). The app's own list of servers, added once for every agent (`docs/mcp-servers.md`), is kept and shown (slice a) and handed to Claude Code, Codex and the generic ACP agents as each session starts (slice b); Grok, OpenCode, oh-my-pi and Codex in a terminal are not handed it | `src-tauri/src/lane_config.rs`, `accounts.rs` (`share`, `session_mcp`), `mcp_file.rs`, `acp_mcp.rs`, `settings/mcp/McpSkillsPage.tsx`, `src-tauri/src/mcp_servers.rs`, `settings/mcp/AppServers.tsx` |

### Watching it run

| State | Desktop | Where |
| --- | --- | --- |
| The terminal: Kit runs commands here, and you can type too | Has | `sessions/term/`, `terminal/Panel.tsx` |
| Something that keeps running: "Dev server, 42 minutes, port 3000", Stop | Has (this branch): a list under Kit's panel, for the project it shows, of each command a terminal or a chat started that still runs, and each lane's preview (tagged Preview), with the command, how long it has run, its port and Stop (see "What keeps running" below). A lane's commands run in its own folder and are listed with its project. Not on Windows | `running/RunningPanel.tsx`, `src-tauri/src/running.rs` |

## KitCode: the parts

Has: the diff (`DiffView`, which the pane beside a lane draws again), the terminal output and the code block (the timeline's
markdown), and (this branch) the lane row and its mono branch tag, and the pane's Tests box, which draws the command, the
result that was read, the lines in which the runner said what was wrong and the end of the run's output, as the board's Tests box
draws a run. The test results are the canvas's: one tag ("Checked: 14 tests passed", beside "Tests failed", "Not run yet" and
"Running tests" in the working tag) and one line ("Edited 3 files and ran 14 tests", item 250). Part (item 247): each turn's
activity line ends with the tokens its agent reported (Claude Code; since item 247b Codex, from the change in its thread's
running token totals across the turn, and pi and oh-my-pi, from each assistant message's `usage` added up), and its cost in baht
when one was reported; one row per turn, not per model call. The lane's pane ends its chips' row with the chat header's cost
line, the lane's tally since it was opened (item 247b). Lacks: the trace with tokens and baht per call.

## Needs the owner

- Adding a project from GitHub, and a check that fails after a pull request: a real GitHub account.
- Your plan at its limit: decided on 6 Dec 2026 (the job stops, never the AI budget) and built in item 293; seeing it with a
  real plan at its limit is a hands-on check.
- Signing in to Claude Code again: a real sign-in.
- Kit's secrets: decided on 6 Dec 2026 (this Mac's keychain or the credential vault, never a file); a preview's secret in the
  keychain is built in item 293. Trying it with a real secret on a real Mac is a hands-on check.
- An artifact going live: it reaches customers.

## What this branch builds

The states whose rules are pure functions, with their tests, then the screens that show them:

- `packages/member-grants/src/kit.ts`: Kit's dial (`kitDecide`), on top of `decide`.
- `apps/desktop/src/code/command.ts`: a command read before it runs: its kind of step, the paths outside the project,
  the rule "Always allow" would keep, and what it does in words.
- `apps/desktop/src-tauri/src/ask_tool.rs`: what each ask is, named by the shell from the agent's own message (`tool`
  on the ask): the kind of step, a command's whole line, every path a file tool names, and the folder it runs in.
- `apps/desktop/src/code/ask.ts`: a session's ask read by what the shell names, and decided by the dial. An ask that
  names nothing is read by the words the shell writes on it.
- `apps/desktop/src/code/project.ts`: each project's level, kept rules, folders Kit may read and stopped steps, on this
  computer.
- `apps/desktop/src/code/secrets.ts`: keys in Kit's changes, counted with the app's one masker (`packages/mask-secrets`, through `src/lib/secrets.ts`). Since
  item 113 the masker also knows private key blocks, provider-prefixed keys, JSON web tokens, credentials in HTTP headers,
  `password:` and `"password":` values, the password in `scheme://user:pass@host`, quoted `KEY="..."` and `--password value`,
  so a change holding any of them makes a commit or a push ask too. Item 117 added `name = value` with blanks round the
  sign (`~/.aws/credentials`), `DB_PASS`, `MYSQL_PWD`, `SMTP_PASS`, `APP_KEY`, `SECRET_KEY_BASE`, a vendor's `_KEY=`, a JSON
  `"key"`, `.netrc`'s password, `curl -u`, `mysql -p`, Slack's and Discord's webhook addresses, and the Resend, Replicate,
  Perplexity, xAI, Docker, age, Google OAuth client, Slack refresh, Atlassian, Postman, Netlify and Mapbox prefixes, each in
  the shared table beside an ordinary line it leaves alone. Ordinary text stays as it is, so it is no key in the changes
  either: a CSS class or a name that starts with `sk-` (`sk-folding-cube`, `sk-learn-pipeline`), a value that is a
  reference (`${DB_PASSWORD}`, `` `Bearer ${token}` ``), and a word that says there is none (`Token: none`, `null`, `false`).
  Since item 117 the count never goes down (a key taken
  out again may already be in a commit), and a commit or a push the dial would otherwise let go alone first reads what it
  saves: the lane's own diff, from the shell's read-only `lane_diff` (bounded, `--no-ext-diff --no-textconv`, no clean filter,
  each file's diff masked by the shell's twin). A file an added line of which holds a key makes the step ask, whoever wrote it,
  and so does a file it could not read whole (binary, too large, past its budget or its list) or a read that failed or took
  more than five seconds. That read only reaches a folder the app made, so a commit or a push from a session in the
  developer's own folder always asks. Since item 120 three routes that read does not see ask too: a line that writes files
  beside its commit or push (`cp .env notes.txt && git add notes.txt && git commit …`: the read is made before the line
  runs; staging what is there, `git rm`, `git mv`, a read or a check beside it are fine, `git add -f` is not), a message or
  a body read from a file (`git commit -F`, `--file`, `-t`, `--template`, `gh pr create -F`, `--body-file`, `-T`), and a
  push (or `gh pr create`) whose commits hold a key the folder no longer does. For a push the shell also reads every commit
  on the lane's branch that no remote-tracking branch holds (`git log` with `--no-ext-diff --no-textconv`, a merge against
  its first parent, at most 200 commits and 4 MB, within the same budget): a key in an added line, a file's new name or a
  message makes it ask and is named on the card (a message by its commit's short id); more commits, a binary change, or a
  read not made in time asks too. A commit is not held up by the history: it sends nothing. Since item 117 the masker has two forms: `maskSecrets`
  for text that never runs, and `maskCommand` for what an ask's card shows, which masks a key and never a substitution, a
  pipe, a second command or a command's own operand (a token-shaped word is a key only as a whole word with a key's
  shape); a private key block keeps its BEGIN and END lines around one masked line only inside a quoted string or a heredoc's
  body that a writer (`cat`, `tee`, `echo`, `printf`) leading the command only writes out, and its body holds only base64
  and PEM header lines; anywhere else it is shown whole. Since item 121 a masked value also stops at a blank, a quote, `#`
  and a glob character, and the masked command must split into the command's own shell words or it is shown as it is with
  a note that it may hold a key, and every character that does not show, or that reorders what does, is a visible mark
  such as `⟨U+202E⟩`, with a note that the command holds hidden characters (docs/remote-access.md, "An approval shows
  what runs"). The card shows a command whole, its line breaks kept, scrolling in its block.
- `apps/desktop/src/code/kitAsks.ts`: the dial at work on a session's asks, through the asks' own cards.
- `apps/desktop/src/code/KitCardParts.tsx`, `KitPanel.tsx`, `kit.css`: Kit's words on an ask's card, and Kit on the
  Code page.
- `apps/desktop/src/code/testRun.ts`: a test run read from its words (does a command run tests, and which runner it
  names) and from its output (vitest, jest, node's own runner, pytest, `go test`, `cargo test`, mocha, Playwright Test,
  Python's `unittest`, Cypress, ava, `deno test` and `cargo nextest`): passed, failed with how many and which and the lines in
  which the runner said what was wrong, or unknown. See [What each runner's summary is read as](#what-each-runners-summary-is-read-as).
- `apps/desktop/src/code/laneBranch.ts` and `src-tauri/src/lane.rs`: a lane's branch named from its work, planned, and
  made by the shell in a folder of its own (`git worktree add`), with the app's record of each folder it made, the list of
  them, and their removal (see [Where a lane works](#where-a-lane-works)). `code/KeptLanes.tsx` draws the folders kept after
  their sessions closed, with Remove's panel.
- `apps/desktop/src/sessions/SessionsSection.tsx` (`ChatWay`), `sessions/agents.ts` (`chatAgents`) and `sessions/sessions.ts`
  (`draftChat`): the + menu's Chat with Kit, which starts a lane (see [Starting a lane](#starting-a-lane)); `sessions/signedOut.ts`: which
  agents the menu marks Not signed in; `sessions/newMenu.ts` (`NewMenuStart`): how New lane opens the menu.
- `apps/desktop/src/code/lane.ts`, `laneStore.ts`: what a lane's events showed, the state the owner reads from it, and
  the line under the row. `Lanes.tsx` draws the band in the Kit panel, and gives each row a slot under its line (`below`)
  that the Code page fills with Bring it back's panel and the main-moved note. A lane keeps, beside its last finished
  test run's reading and time, the command that ran it (`run.command`: one line, any key hidden by the app's masker and
  only then cut at 160 characters) and the end of its output (`run.output`, `keptOutput`: item 250), and `laneTests` reads
  the Tests view's facts from the record. `laneTag` and `markWords` (`laneMark.ts`) make the tag's words, count included, and
  `editedLine` the line of a Checked lane. `isLaneChat` says which chats are a lane's.
- `apps/desktop/src/code/LanePane.tsx`, `changes.ts`, `lanepane.css`: the pane beside a lane's chat (see
  [The pane beside a lane](#the-pane-beside-a-lane)). `LanePaneView` takes everything it shows as props and uses no hooks;
  `LanePane` reads the stores. `changes.ts` reads the files a session changed from the chat's own steps.
  `sessions/SessionView.tsx` (`LaneSplit`) puts the pane beside the chat of a lane.
- `apps/desktop/src/code/BringBack.tsx`: the panel under a Reverted lane's row (see [Bring it back](#bring-it-back-after-a-rewind)).
  `BringBackView` takes everything it shows as props; `BringBack` reads the turn book and runs the call.
- `src-tauri/src/agent_chat.rs`: a command's step hands on the end of what it printed with its `tool.end` (Claude Code
  and Codex), or says `declined` when the person said no and it never ran.
- `apps/desktop/src-tauri/src/git_moved.rs`: the main branch moving, read with the person's own `git`: the folder's
  branch, the branch it started from, and the files each side changed since. It only reads. The shell changes a
  repository in four places only: `lane.rs` makes and removes a lane's folder and its branch, `turn_files.rs` keeps
  Rewind's snapshots under refs of the app's own and puts a turn's files back, `git_pull.rs` moves a clean default branch
  forward to its remote's commit (Automatically pull), and `review.rs` pushes a lane's branch and opens or merges its pull
  request, each only after a settled ask (see [Source control](#source-control)).
- `apps/desktop/src/code/moved.ts`: what that means. The files both sides changed, the shell's answer checked before it is
  believed (and, for a lane, that it is about the lane's own branch), one side's diff as the diff view draws it, and the ask
  Let Kit merge sends. `useMoved.ts` reads it again while the page is open, for a lane's own base or the project's default,
  `askKit.ts` sends the ask, `MainMoved.tsx` draws it (`LaneMovedBox.tsx` in the open lane, the Board's card, and the project's own note), and `LaneRowLine.tsx` shows a lane's row its mark.
- `apps/desktop/src/code/preview.ts`: the secrets Kit's changed code reads, by name, and `previewEnv`, the one rule for
  what a preview runs with. `PreviewSample.tsx` draws the Sample row, on the Code page and (without its band, which the chip
  names) under Preview in the pane beside a lane; `needsOfChat` gives one session's.
- The preview of a lane (see [The preview of a lane](#the-preview-of-a-lane)): `src-tauri/src/preview.rs` reads a lane's folder,
  runs the chosen command there with an environment that starts empty, hands its lines on and stops its process group;
  `code/previewRun.ts` chooses the command (`@manut/preview-command`), says what it runs with (`previewSecrets`) and what each
  thing the shell says makes of a run; `code/previewStore.ts` keeps each lane's; `code/previewHost.ts` is the shell, or a fake run
  in a plain browser; `code/LanePreview.tsx` draws it under the Preview chip. `e2e/preview-run.spec.ts` walks it.
- The page in the pane (see [The page in the pane](#the-page-in-the-pane)): `code/previewFrame.ts` says which address the frame
  may show and why it shows none, and holds its sandbox; `code/LanePreview.tsx` draws the frame; tauri.conf.json's `frame-src`
  bounds every frame; `src-tauri/src/preview.rs` (`app_window_may_load`) is the app window's navigation hook (lib.rs
  `app_window_guard`). `e2e/preview-frame.spec.ts` and `e2e/preview-frame-webkit.spec.ts` walk it.
- Source control (item 75, see [Source control](#source-control)): `src-tauri/src/source_tools.rs` reads git, gh and glab for
  `settings/SourceControlPage.tsx`; `src-tauri/src/git_pull.rs` and `code/AutoPull.tsx` pull a clean default branch;
  `src-tauri/src/review.rs` writes down and runs the asks that push and open a pull request or merge one, `code/reviewAsk.ts` settles
  them through approval-core and `code/Review.tsx` draws them; `src-tauri/src/credits.rs` takes agent credit lines out of a merge's
  message, from the list in `src/lib/agentCredits.json`; `src/lib/sourceControl.ts` keeps the page's choices.
- Workflows (item 77b, see [Workflows](#workflows)): `src-tauri/src/workflows.rs` reads `~/.manut/workflows/`; `src/workflows/` checks each
  file, runs it as a lane step by step (`sessions.ts` `startWorkflowLane`), keeps its history and its clock, and draws Settings ›
  Workflows; the palette's "Run workflow" presses its Run now. Item 91: a run starts only from the exact text the person allowed
  (`workflows/allow.ts`), in the top folder of a git repository the shell checked (`workflows.rs` `project`), in a lane of its own.
- The stand-in coding agent (`sessions/host.ts`) answers `/kit install`, `test`, `edit`, `outside`, `key`, `shop`, `merge`,
  `commit` and `deploy`, and the mock host answers what git would say for the canvas's project (`code/mockMoved.ts`), so each
  state can be seen in a browser; `e2e/kit-code.spec.ts` and `e2e/kit-preview-moved.spec.ts` walk them. It also answers
  `/kit pass`, `fail`, `unread` and `slow`: an edit, then a test run whose output comes with the step's end, and
  `e2e/kit-lanes.spec.ts` walks each lane state and `e2e/lane-pane.spec.ts` walks the pane beside a lane (Diff, Preview and
  Tests, the narrow layout, and a Rewind). The mock host makes lanes' folders as the shell does (`laneWorktree`, with
  its records in `window.__manutLanes`), so a browser walks two lanes at once, the chat's note, a closed lane's folder going
  or kept, and Remove's panel: `__manutLaneChanged` and `__manutLaneAhead` say what is in a folder, `__manutLeft` how many of
  the developer's changed files did not come along.

### How an ask is read

An ask's title and command are for the person: since item 117 the command is whole, its line breaks kept, and the card
masks only its keys (`maskCommand`). The dial does not decide from those words, which the masker has been over, so the
shell also names what the agent asked, from the agent's own message, and the dial reads that:

| Agent | Where it comes from | What is named |
| --- | --- | --- |
| Claude Code | its permission request (`can_use_tool`) | the tool, a command's line, a file tool's path, the path Claude Code found outside its folders (`blocked_path`). A search names the folder it searches, the session's when it names none, and a Glob whose pattern reaches past it (from the root, from `~`, or with `..`) the pattern's own start too (item 234b). A command that asks to leave Claude Code's sandbox (`dangerouslyDisableSandbox`) is left to the person |
| Codex | the request, and the file change it names | the script inside Codex's `zsh -lc '…'`, the folder Codex names, every changed file, where a move takes a file, the folder Codex asks to keep writing under |
| OpenCode and the other ACP agents | the call's own `kind` and input (`rawInput`) | a command's line and the folder it names, a file tool's path |
| oh-my-pi | the one running call of the tool its dialog names | a command's line, a file tool's path; an edit's file in either of the two forms that name it, where a patch entry moves it, and a patch entry that deletes it as a delete (item 234b) |

A path that is an address (`ssh://host/etc/hosts`; oh-my-pi's tools take its own, `vault://` and `local://` among them)
is read as a place outside the project, never as a name in the folder the ask runs in, and offers no folder to allow
(item 234b).

A part the shell cannot read whole is left out: a line over 10,000 characters, more than 200 paths, a shell wrapper
that is not one plainly quoted script. Then the dial does not decide: the card asks the person. It never falls back to
the title's words for an ask that names its tool.

What this changes: a command on two lines is read as two commands, not as the one line its card shows (`pnpm test`
then `git push origin main` asks at every level; by its card it read as the tests, which run alone); a kept rule must
match the whole line; a long list of files is read whole, with where a move takes a file; and a file change that
deletes a file is a delete, which only Everything in this project lets Kit do alone.

#### What the card says first (item 309)

A coding agent's ask is titled in one plain sentence of the business action (`chat/cards/plain.ts`): "Run a command on
this Mac?", "Change the file notes.txt?", "Change 3 files?", "Delete the file old.csv?", "Read files on this Mac?", "Open
a page on the web?", "Use the tool WebSearch?". The sentence is built from the step the shell named, or from its fixed
words when it named none; a file name goes in it only when it is one, whole, as written, and a list or a name cut short
says "files". Any other title is shown as it came: a business request (a reply, an email, a post), a plan, a computer use
card, a browser write's sentence and an ask of one of several shops already say what they do.

The exact action is always on the card, above the answers, never folded (the lead's ruling on #466): the whole command
block with its notes right under the sentence, and, when the sentence names no file or only counts them, every file name
in a box one to a line, never cut by the card, scrolling inside when long. A step that names more than 200 paths reaches the card with none (`ask_tool.rs`, `MAX_PATHS`), and then the card shows the shell's own title as it wrote it, which may name only the first path with no "…" at all, so an unmarked single name there is not proof it is the only file; only a list clipped to 120 characters ends in "…". A command longer than 10,000 characters is out of the dial's reach but still reaches the card whole, in its own field (`shownLine`). Only the agent's own words ("In the AI's own words: Allow
Write to change notes.txt?") and the folder go under Details, below the answers so Not now stays the card's first stop of
Tab; Details opens by itself only when those words or the folder hold a character that does not show. A lane's own window
says the same: the sentence as its title, then the files and the command, then the agent's words and the folder. The answers are Not now, Approve and Allow for the rest of this chat (the agent's session, which ends
with its chat or sooner), with the same keys 1, 2, 3 and the same choices sent. Which third choice a card offers depends on the card: a Kit card for a coding session offers "Always allow in this project" on key 3, which saves a rule that outlives the chat; a lane's own window offers the same buttons as the card it stands for. What Approve settles is byte for byte
what Allow once did.

#### What a read or a check never is (item 88)

A read goes alone at every level, and a check at every level but Edits alone, so `src/code/command.ts` calls nothing one
that writes a file, runs another program or reaches the network. At Edits alone a check asks, with no "Always allow": an
agent there edits any file, a test or what a test imports, without an ask, so a test run after it would run code nobody
saw (item 287, the owner's answer of 6 Dec 2026 to item 88's question; `CHECK_ASKS` in `packages/member-grants/src/kit.ts`).
What it does not understand is `unknown`, and asks:

- **Every form of an option.** An option is recognised as its program reads it: alone, with `=value`, with its value
  joined (`-ofile`), bundled after other short options (`-fsSLo`), or as any start of a long option's name (git and GNU
  getopt take one). A path joined to a short option, or after `=` in any word, is checked against the project like any
  other. An option that makes a step looser (a dry run, a list) counts only written in full and never beside a `--no-`
  word that takes it back.
- **Only known options for some.** git fetch, git config, git branch and git tag lists, make, just, task and the
  package managers' own options are read from a list; any other option, and a `NAME=value` after make or just, asks.
- **Checks.** A test run, a lint or a type check is no check with an option that loads a program, names a settings file
  not named as one, writes a report or snapshot, deletes a folder (`pytest --basetemp`) or sends output to a service; the
  same holds for words a package manager hands to a script (`pnpm test --…`).
- **The network is not a read.** curl, wget (only `curl --version` and `--help` stay reads), `gh api`, gh pointed at
  another host, a fetch, pull, clone or push to an address rather than a remote's name, a registry named on the command
  line and a package named by its address all ask, as anything that sends does. `git fetch` from a remote the project
  has stays a read.
- **A real phone or a store goes live** (item 110, `docs/phone-simulators.md`). `adb install`, `install-multiple`,
  `install-multi-package` and `uninstall`, `xcrun devicectl device install` and `device uninstall`, and `xcrun altool
  --upload-app`, `--upload-package` and `--upload-asset-pack` put an app on a phone or in a store, so they ask at every
  level and keep no rule, and the card says so (`kit.say.phone`); `xcrun altool --validate-app` and `xcrun notarytool
  submit` send the app to Apple and are read as sending (`src/code/command/phone.ts`). `xcrun`'s and adb's own options
  before the tool or command are stepped over as their help lists them, and one the reader does not know leaves the
  command unknown. The simulators' own commands (`xcrun simctl`, `emulator`) ask as before.
- **What cannot be read in advance.** xargs (the words it adds are not known), awk with any redirect or pipe after a
  print, gawk's `@`, a program that sets ARGV or reads ENVIRON, unpacking an archive, applying a patch, making a link
  (a later change to its path lands where it leads), `git clean -x`, zsh's `=word` and `>!`, and `>& file` read as the
  file it is.

#### What the third review added (item 112)

- **Every action, not the first.** A find is read word by word from a list of its known tests and options: each command
  it runs (every `-exec`, `-execdir`, `-ok`, `-okdir`) is read as a command of its own, `-delete`, `-fprint`, `-fls` and
  any test or action the list does not know make it no read, and a file it compares with (`-newer`, `-samefile`) is
  checked against the project. A subcommand is read only where its program looks for it: `git stash -m list` is a push
  of the stash, and `docker compose` with its own options before the command asks.
- **A runner's own options.** npx (and `npm exec`) is read only with `-y`, `--yes`, `--no`, `-q`, `--quiet`, `-s` or
  `--silent` before the tool: npm reads any other as one of its settings (`--node-options`, `--registry`). `pnpm exec`,
  `yarn exec`, `bun x` and bunx with any option before the tool ask, and pnpx is `pnpm dlx`, which asks. node itself,
  `NODE_OPTIONS` and npm's `npm_config_*` in front of a command already asked; a test runner told to hand node options to
  its workers (mocha's `-n`, ava's `--node-arguments`, vitest's `execArgv`) or to load a module (vitest's `--pool`,
  `--diff`, `--workspace`, a custom coverage provider; jest's `--runner`) as a file is no check.
- **zsh's expansions.** Codex (`zsh -lc`) and Claude Code run commands in zsh on a Mac, and zsh expands more after a `$`
  than bash: `$=X` splits a variable into words, `$~X` reads it as a pattern, and `$^X`, `$+X`, `${(z)X}` and `${(e)X}`
  do more. An unquoted `$` followed by anything but a blank or the line's end is not read in advance, so a variable set
  earlier in the line never reaches a later word unseen. `=(…)` and `<(…)` already asked. printf with an option
  (`printf -v PATH …` sets a variable, PATH among them, for every later word) asks; any other builtin that sets one
  (`read`, `declare`, `typeset`, `print -v`) already did, as did an assignment to anything but a harmless variable.
- **A reading program's own output file.** uniq and xxd each have their own options that take a value, so a second file
  (the one they write) is always seen; yq's `--split-exp`, helm's `--output-dir`, kubectl's `--cache-dir` and
  `--profile`, lsof's device cache and `docker compose config -o` are changes (terraform's `plan -out` and pulumi's
  `preview --save-plan` were too, until item 293 made every plan and preview ask: see "Not reads"), and helm's `--post-renderer` asks. `cdk synth` and `cdk diff` run the project's
  app and write `cdk.out`, so they are a build, not a read. Each program the reader calls a read was checked against its
  own manual for an option or a file it writes; diff, cmp, comm, cut, tr, nl, od, hexdump, strings, column, fold, rev, wc,
  stat, du, df, ls, file (but `-C`), head, tail and cat have none.
- **A file read that the words did not show as one.** With `-f` jq takes the first file as its filter wherever `-f`
  stands, so no word is a filter then and every file is checked; a jq filter that imports or includes a module asks, and
  `-L`'s folder is checked. git grep's `-f` file is checked, and so is the file `git commit -F`, `--file` or `-t` takes a
  message from, which a kept "git commit" rule would otherwise carry out with the next push. A list of files read from a
  file (`--files0-from`, `--files-from`, tar's `-T`, zip's `-@`) asks, since the files are named nowhere, and `@file`
  that names a path from a root, the home folder or a folder above is checked as that path.
- **Another computer, for every program.** A word that holds an address (`scheme://`, but a `file://` link) makes any
  step below `unknown` a send, a change and an install included (`pnpm add https://…`, `docker build https://…`); words
  read as text (a message, a pattern, a script) do not count, and git and gh read their own addresses as before. A read
  or a check with an option that names a server (`--server`, `--api`, `--repo`, `--registry`, `--endpoint`, `--url`,
  `--host`, `--remote`, `--proxy`, or a name ending in one, such as `--index-url`) is a send too, and so are turbo's
  `--token` and `--team`, kubectl's `-s`, helm's `--kube-apiserver` and `go list -m` asking for versions, updates or
  retractions. A kubeconfig or kuberc named on the line asks (it can name a program kubectl runs), and `turbo.json`,
  which can name where turbo sends its cache, is a file a change to which always asks.

#### Secrets a read prints from outside the project (item 116)

Some reads print a key kept outside the project without naming a path. They are read as `printenv` is, and ask:
`kubectl get` or `describe` of a secret (`secret`, `secrets`, `secret/name`, in a list too), `terraform output` (and
`tofu output`), `docker inspect` (and `container inspect`, `image inspect`), `docker compose config` but for its
`--services`, `--volumes`, `--profiles`, `--images` and `--networks` listings, `git config --list`, `--get-regexp`,
`--get-urlmatch` and a setting whose name says it holds a key, from every scope but the project's own (`--local`,
`--worktree`, `--file`), `git var -l`, `ps` with `-E` or BSD's `e` (`ps eww`, `ps aeux`; `-e` alone is every process),
yq's `load` and its kinds and its `env` read after `eval` or `eval-all` too, and a package manager's `config` but a
`get` of a setting whose name says nothing of a key (a listing, a `get` of a token, any option after `config`). Each
plain twin (`kubectl get pods`, `terraform validate`, `docker ps`, `git config --get user.name`, `ps aux`) stays a read.
`pnpm config list` and a bare `yarn config` now ask.

Since item 120 these ask too: git's own `git config get` with `--regexp` or `--url` (a listing; its other options are read
from its own list), `kubectl get` or `describe` with `-f`, `--filename`, `-k`, `--kustomize` or `--raw` (a file can name a
Secret), yq's `load` and `env` and jq's `$ENV` and `env` wherever they stand (after `-o json`, joined to
`--expression=`), yq's `eval(…)`, which builds an expression as it runs, a jq or yq filter read from a file (`-f`,
`--from-file`), `helm status` with any output but the table, `terraform show -json` (and tofu's), and
`pulumi … --show-secrets`. So `kubectl get -f k8s/web.yaml` and `jq --from-file=filter.jq data.json`, plain before, ask.

#### Tags, and a branch moved back (item 120)

A push of a tag goes live, as a release starts from one: `--tags`, `--follow-tags`, `refs/tags/…`, `tags/…`, a name that
reads as a version (`v2`, `v2.0.0`, `1.4.2`, `desktop-v0.1.1`), and a tag the line or an earlier step of the chat made
(`git tag nightly`, then `git push origin nightly`). A tag of another name made before the chat is not known by its name.
`git branch -f`, `-M` and `-C`, `git checkout -B`, `git switch -C` (`--force-create`), `git worktree add -B` or `--force`,
and `git update-ref` move a branch's tip as `reset --hard` does, so they read as a discard; `-B`, `-C`, `-M` and
`--force-create` are harsher options a kept rule never covers. A commit named from another before `--` (`HEAD~5`,
`main^`, `@~2`) is no path, so it is no longer read as a Windows short file name: `git rebase -i HEAD~3`,
`git reset HEAD~1`, `git revert HEAD~1`, `git cherry-pick main~2`, `git checkout HEAD~1` and the like read as the change
they are instead of asking.

#### git in another folder, and a program named by a path (item 116)

- **git reads only the project's own folder.** `git -C` naming any folder but the project's (one folder after another
  for several), and `--git-dir` or `--work-tree`, ask: a folder of a few plain files git takes for a repository can
  name a program git runs on a read. Every agent the app starts also runs git with `safe.bareRepository=explicit`
  (`bare_explicit` in `src-tauri/src/providers.rs`, through `GIT_CONFIG_COUNT`, after any the person set), so its git
  refuses such a folder found by `-C` or by its own folder. For a person this means a bare repository works in an
  agent's session only when named with `--git-dir` or `GIT_DIR`; a normal repository, a lane's worktree and `.git`
  itself work as before.
- **A tool by its path.** A program named by a path is read by where the path leads once `..` is taken out: only
  `node_modules/.bin/<name>` in the project or a folder of it is the tool of that name. Anything else
  (`node_modules/.bin/../../scripts/test`, `/tmp/x/node_modules/.bin/vitest`, `../node_modules/.bin/vitest`) is a
  program nobody has read, and asks.

#### What a kept rule covers (item 116)

"Always allow in this project" keeps a command's first words and, since item 116, the step it was kept for (a change,
an install, a delete or a push). A later command is covered only when it begins with those words, is that very step,
and carries no option after them that makes it harsher: `--force`, `--delete`, `--hard`, `--clear`, `--recursive`,
`--mirror`, `--prune`, `--discard-changes`, and git's `-f`, `-d`, `-D` and `-r` or a package manager's `-f` and `-r`,
in a bundle too. So a rule kept from `git push origin kit/x` covers another push of a branch, never `git push --force`
or `git push --delete`, and one kept from `git branch kit/new` never covers `git branch -D`. A rule saved before item
116 names no step; it covers only the step its own words mean when read alone (`git push` a push of a branch of Kit's
own, `git branch kit/new` a change). Kit's card offers a rule again for a harsher command, since the kept one does not
cover it.

#### A check's options, from a list (item 116)

Four reviews each found an option a deny-list did not know that makes a check or a read write a file, run a program the
line names, open a debugger on an address, or fetch and install. So a check is now read from a list of the options its
program is known to take harmlessly (`KNOWN` in `src/code/command.ts`), and any other option makes the line ask:

- **Every checker.** vitest, jest, mocha, playwright, tsc and vue-tsc, eslint, prettier, pytest, mypy, ruff, pylint,
  black, isort, shellcheck, actionlint, `go test` and `go vet`, `cargo test`, `check`, `bench` and `clippy`. Each list
  was read from the program's own `--help` on this Mac or, for one not installed here, from its own documentation
  (jest, eslint, prettier, mocha, pylint, go test). A checker whose options were not read (ava, tap, pyright, flake8,
  knip, depcheck, cspell, stylelint, markdownlint, hadolint, cypress, biome, a framework's `lint`, nx,
  `python -m unittest`) takes none: with any option it asks. An option that fixes or updates (`--fix`, `--fix-only`,
  `--add-noqa`, `-u`) makes the line the change it is.
- **Subcommands too.** `ruff` is a check only as `check` or `format`, `biome` as `check`, `lint`, `format` or `ci`, and
  `vitest init` is none.
- **Words handed on.** What a package manager hands to a test script (`pnpm test -- …`, `bun test …`) and what turbo
  hands to a task after `--` are read from a short list harmless in every common runner. turbo's own options are
  `--filter` alone.
- **pip and uv.** `pip list`, `show`, `freeze` and `check`, and the same under `uv pip`, are reads only with their own
  listed options: `--log` appends to a file and `--python` names a program to run.
- **A guarded file as an option's value.** On any read or check, an option's value that is a file a change to which
  always asks (`--log CLAUDE.md`, `--x=.husky/pre-commit`) asks; one that only leaves something out
  (`--exclude-dir=.git`) does not, and a file named as an operand (`cat package.json`) stays a read.
- **An option's value never hides the next option (item 120).** In every allow-list (the checkers', pip's and uv's, a
  package manager's own, make's, just's and task's, git fetch's, git branch's and git config's) an option that takes a
  value never takes a next word that starts with `-`: vitest's `--changed`, cargo's `--test`, jest's `--bail` and make's
  `--jobs` take their value only joined, so `vitest run --changed --inspect=0.0.0.0:9229` ran a debugger on every network
  while it read as the tests. Options whose value is optional are listed as such from each program's help (vitest 3.2.7's
  `--changed`, cargo's `-p`, `--bin`, `--example`, `--test`, `--bench` and `--target`, jest's `--bail`, make's `-j` and
  `-l`, which take a number only). A program whose value is required takes such a word or refuses to start, so reading
  it as an option only asks more. As a backstop, `--inspect`, `--inspect-brk`, `--inspect-port`, `--inspect-wait`,
  `--debug-port` and `--debug-brk` make any check ask, in any runner and in what a script is handed.

None of the 221 everyday commands changed. Not yet on a list: the words `cargo test` hands its test binary after `--`,
grep, rg and ag, sort, sed's and awk's own reading aside, and jq and yq; their deny-lists and the option-value check above
still apply. The reads that item 112 checked against their manuals (head, diff and the like) have lists since item 287,
below.

#### The everyday reads, on lists of their own (item 234)

cat, ls and the reads of git, gh, docker, kubectl, terraform and helm went alone with any option but the few each
reading looked for. Item 220's audit, and a reading of each program's own documentation, found options among the rest
that run a program the person's settings name, print the environment, read a file no path check reaches, or reach
another computer. So each read is now read from a list of the options its program takes harmlessly, as item 116 did for
the checks, and any other option asks (`apps/desktop/src/code/command/reads.ts`; `docs/decisions/234-ask-holes.md` says
which options were left out, and why).

- **From the documentation on this Mac.** cat and ls from macOS's own manuals (BSD's, so GNU's long options ask), git
  2.54's manual pages and each subcommand's `-h`, the `--help` of gh 2.103.3, docker 29.9.3 with Compose 5.7.1, kubectl
  1.36.1 and terraform 1.15.5, and helm, which is not installed there, from its flag definitions in its source. podman
  and OpenTofu were not installed to read, so they have no list, and with any option they ask.
- **Left out.** git's `--ext-diff`, `--textconv`, `--filters`, `--show-signature` and `--alternate-refs`, each of which
  runs a program the person's settings name, and `--remerge-diff` and `--diff-merges`, which redo a merge and so run its
  driver; `git help -m`, `-w` and `-i`, which start a viewer; gh's `--allow-escape-sequences`; `docker logs --details`
  and compose config's `--environment` and `--resolve-image-digests`; kubectl's `--show-secrets`, `diff -k` (a
  kustomization's remote bases), another identity, a key on the line, `--insecure-skip-tls-verify` and `-v`; terraform's
  `-state`; helm's `--dependency-update`, `--enable-dns`, `--set-file`, `--post-renderer-args` and `--name-template`,
  which is rendered with sprig's `env`.
- **Values looked at beside the lists.** gh's `--jq` is a jq given gh's environment, so a filter with `$ENV` or `env`
  asks, as jq's own does. kubectl's `-o go-template-file`, `templatefile`, `jsonpath-file` and `custom-columns-file`
  print the file they read, named behind a second `=` (`--output=go-template-file=/…`) that no path check reaches. A git
  format with a `%G` placeholder (a log's, or shortlog's `--group=format:`, `%+G?` and its `-` and space forms too) or
  for-each-ref's `%(signature)` or `%(*signature)` (a branch or tag listing), and a listing's `--sort` by the signature
  (`signature:grade`, `-signature`, `v:signature`, `*signature`), checks a signature with gpg. Each asks.
- **A `--no-` form counts only as written.** Several are options of their own (`git diff --no-index`), and pflag, which
  gh, docker, kubectl and helm use, takes none it was not given.
- **git reflog's newer subcommands.** `reflog drop` removes a ref's whole log and `reflog write` adds an entry; only
  `expire` and `delete` were looked for. Now the one is a delete and the other a change.

`command.reads.test.ts` holds a table per program, each command with the verdict Kit's dial must give it at Asks every
time: each of its 84 ask rows went alone on the deny-lists, and the plain rows beside them read as they did. Each
mutant of the lists fails it: an option dropped, a list that takes any option, a program read by its last word.

#### Every other everyday read, on lists of their own (item 287)

The owner answered item 112's question on 6 Dec 2026: only listed options go without an ask. So every program the reader
calls a plain read (`READS` in `command/programs.ts`: head, tail, wc, diff, cmp, comm, cut, tr, nl, fold, rev, uniq, xxd,
less and more, basename, dirname, realpath, readlink, stat, which, type, uname, pwd, whoami, sleep, id, hostname,
sw_vers, uptime, date, test, du, df, column, od, hexdump, strings, file, the checksums, ps and lsof) is now read from a
list of the options its own manual on this Mac gives it (`MORE_READ_OPTIONS` in `command/reads.ts`), and any other
option asks. A read with no list (tree, fd and tac, which are not installed there to read) takes no option at all:
`tree src` still reads, `tree -L 2 src` and `fd -e ts` now ask. Left off the lists: `--libxo`, whose arguments can name
a file; hexdump's and file's options that read a file named only as their value; the checksums' `-c`, which reads the
files a list names; xxd's `-s`, whose form `-ps` would hide the file after it; and less's key file, log and tags. A GNU
system has none of these lists, so there every option of theirs asks. GNU's long forms (`head --lines=5`) ask on a Mac
too. `command.reads.test.ts` holds, for each program, a row that goes alone with listed options and one that asks.

Still not on a list, and still read from deny-lists: grep, rg and ag, sort, jq and yq (see above); and every command that
goes alone only at a higher level (a change at Edits and safe commands; an install, a delete or a push at Everything in
this project). Those are item 287's "Left".

#### The folder a session's commands run in (item 116)

An ask names the folder a command runs in as the session's own, but an agent's shell may keep a `cd` for its next
command. Claude Code no longer does (it starts with `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1`, see the open notes
below), but the dial does not rely on any agent:

- **A `cd` asks when it goes somewhere that matters.** A `cd` into a folder a change to which always asks (`.git`,
  `.claude`, `.husky`, `.github`, `.vscode` and the rest) asks, as one outside the project is stopped. One whose folder
  cannot be known asks too: `cd -`, a folder from the stack (`cd +1`, `cd -2`), zsh's two-word form, `~user`, `pushd`,
  `popd`, `source`, `.` and `eval`.
- **Each session's folders are carried.** The app keeps, for each session, every folder its shell may be in after the
  commands it has asked about, and reads each new command from the session's folder and from each of those, the
  strictest reading speaking. A command the dial stopped never ran and moves nothing; one the person may still allow is
  counted as if it ran. The list only grows, since a command may fail and an agent may then stay where it was; a command
  that is only `cd` to the project's folder, written in full, sets it back to that folder.
- **Every way through a line.** Within one line, a `cd` may fail: `;` and a line break run the next command either way,
  `&&` only after a `cd` that went, `||` only after one that did not. A `cd` in a pipeline or in the background moves
  nothing, but both folders are kept. So `cd x; cat ../secret` is read from the project's folder too.
- **A folder that cannot be known.** After a command that leaves the folder unknown (the forms above, a subshell or a
  brace group that holds a `cd`, or a shell command the dial could not read at all), every later command of the session
  asks, except one that names no file (`pwd`, `echo`, `date` and the like) and a `cd` to a folder written in full, until
  a command that is only `cd` to the project's folder.
- **A `cd` the reading does not follow (item 120).** A simple command that holds `cd`, `chdir`, `pushd`, `popd`,
  `source`, `eval` or `trap` anywhere but as text (`! cd x`, `command -p cd x`, `noglob cd x`, `repeat 1 cd x`, `then
  cd x`, `do cd x`, a function's body), or runs `.` past such words, leaves the folder unknown. A line that defines a
  function (`f()`, `function f`), an alias or a trap, sets an option of the shell (`setopt`, `shopt`: with zsh's AUTO_CD a
  folder's bare name is a `cd`), or reads text into the shell (`eval`, `source`, `.`), and any shell
  command the dial cannot read, may move the shell whenever a later command runs: the folder then stays unknown for the
  rest of the chat, a `cd` to the project's folder included.
- **Not seen.** A command an agent runs without asking (its own allow rules) is never read, so a `cd` in it is not
  carried; a shell function or alias from the person's own shell setup that moves the folder, zsh's `AUTO_CD`, and a
  `CDPATH` that sends `cd name` elsewhere are not followed either. With Claude Code these no longer carry past one command.

`command.hostile.test.ts` holds over 300 such lines, each beside the plain line it imitates, which reads as it did, and
221 everyday commands, each pinned to what it read as before item 112 (only `cdk synth` moved, to a build).

**Not reads (item 293).** The owner decided on 6 Dec 2026 that a command that runs the project's own code or reaches the
network with what the person is signed in to is not a read, so it asks. `terraform plan`, `tofu plan` and `pulumi preview`,
with any option and a saved plan too, run the project's own configuration or program (which an agent may have edited at
Edits alone) and ask the cloud what would change: each is now `unknown` with its own words, "Runs the project's own code
with terraform, which can reach the internet with your sign-ins." (`kit.say.runsProject`), so it asks at every level and
no ask offers Always allow. `go list -m all` fetches each module's go.mod through the proxy when the cache lacks it, and
asks as a send. `terraform validate` and `show`, `go list ./...` and `go list -m` stay reads.
`command.hostile.test.ts` ("item 293") checks each of them in every cell of the dial. Left as they were, each for a
reason: the checks (tests, type checks) run the project's code too, but "reading and checks never ask" is the asking
table's own rule and item 287 settles when an edited test asks; and reads that reach a service the person is signed in to
but run no code of the project's (`gh pr list`, `kubectl get pods`, `helm list`, `npm view`) were not in the question.
Both are in Left for later.
A jq or yq filter that prints the environment (`env`, `$ENV`, yq's `env(NAME)` and `strenv`) asks, as `printenv` does;
a field or key called env is only a name. jq's `--arg`, `--argjson`, `--slurpfile` and `--rawfile` are read with their
two values, so the word after them is not taken for the filter.

#### The branch a push sends (item 120)

A push that names no branch (`git push`, `git push -u origin`, `git push origin HEAD`, and `@` or `head` in any letter case,
which macOS's disk finds as HEAD) sends the branch checked out. The app reads that branch from disk when a chat starts and
when a turn ends; since item 120 the dial does not trust it in between:

- **A step that may move it makes it unknown.** A switch, a checkout, a branch made, renamed or given an upstream, a
  rebase, a bisect, `update-ref`, `worktree`, `stash branch`, `gh pr checkout`, a clone or an init, a command nobody can
  read, a shell left in another folder, and any ask the dial does not read (a tool of an MCP server's) leave the chat's
  branch unknown until it is read from disk again. Such a push then reads as live and asks. A step the dial stopped
  never ran and moves nothing.
- **The same line.** A push in a line that holds such a step anywhere, before it, beside it in a pipeline or in the
  background, is read with no branch.
- **Read again as the push arrives.** A push the dial would let go alone waits for a read of the branch from disk, beside
  the read of what it saves: one a job left running or a project's own code switched is not missed.
- **Another folder.** A push or a pull request from any folder but the one whose branch was read may be another
  repository's (a folder of the project can hold one), and asks.
- **From its own words.** A push that names its branch is read by the branch it sends to: the destination, else the
  source; `heads/main` and `refs/heads/main` are main; `:` and `+:` push every branch both sides have and a pattern every
  branch it matches, so both go live; any other namespace (`refs/remotes/`, `refs/for/`) is not known. `--branches` (the
  alias of `--all`), `--prune`, `--recurse-submodules` but `=check` or `=no`, and a push option (`-o`, which GitLab reads
  to merge a request when its pipeline passes) go live, and a pull request on a repository the words name (`-R`) asks.

A branch given an upstream (`git branch -u`, `--set-upstream-to`, `--track` or `-t` on `branch`, `switch` and
`checkout`) asks, as `git remote set-url` does: with `push.default=upstream` a later push that names no branch sends to
it. What the person's own git settings already make a push send, the upstream git sets by itself for a branch made from
a remote one included, is read since item 234b (below). A lane's branch is made with `--no-track`.

#### What the person's git settings make a step do (item 234b)

git takes much of a push and of an everyday read from the person's settings rather than from the line. So the shell
reads them as git does in the project's folder (`git config --list --show-scope --includes -z`, through the app's own
git, so no hook and no file monitor runs) and hands the page only what they decide: the names of remotes, branches and
formats, and yes or no (`apps/desktop/src-tauri/src/git_settings.rs`). What each setting does was checked with git 2.54
in repositories made for it, with marker programs and dry-run pushes into local bare repositories
(`docs/decisions/234b-ask-holes-2.md`).

- **What a push sends.** The remote is the one the line names, else `branch.<b>.pushRemote`, `remote.pushDefault`,
  `branch.<b>.remote`, the only remote, or `origin`. A push that names no branch sends what `push.default` says: the
  branch by its own name for `simple`, `current` and `nothing`, the branch it tracks for `upstream` (main, often), and,
  for `matching` or a value git refuses, what cannot be said, so it goes live. A branch written alone to a remote with
  push refspecs of its own (`remote.<name>.push`) goes where they map it, and a remote that mirrors sends every ref: both
  go live. So do `push.followTags`, `push.recurseSubmodules` (or `submodule.recurse`) and `push.pushOption`, unless the
  line takes them back as written (`--no-follow-tags`, `--no-recurse-submodules` or `=check` or `=no`,
  `--no-push-option`). A word that is none of the project's remotes is a folder or an address git sends to, and goes
  live; a default the settings name that is none is the person's own (a change in `.git` always asks), and is read by
  what it sends.
- **A read that runs a program.** An everyday read asks, saying it runs a program git's settings name, when they make it
  run one: a diff driver's `textconv` for `git diff`, `show`, `blame` and a log with a patch (`git stash list -p` too,
  and not `git stash show -p`, which converts nothing), unless `--no-textconv`; `diff.external` or a driver's `command` for `git diff`, unless `--no-ext-diff`; gpg for a log or a
  show by `log.showSignature`, or by a `format.pretty` or `--format=<name>` whose format checks signatures (a
  `pretty.<alias>` is found as git finds it, the shortest name that starts with what is written, in any letter case);
  the merge driver for `-m` with `log.diffMerges=remerge`; a filter's `smudge` for `git archive`; a filter's `clean`
  (git-lfs's own excepted) or `core.fsmonitor` for a read that refreshes the index (status, diff, ls-files, blame,
  `describe --dirty`, and with the monitor `grep`, `check-ignore`, `clean -n` and `submodule status`); and a
  `man.viewer` or `help.format` for `git help <topic>`. A shortlog never checks a signature.
- **A key kept in the settings.** `git remote -v`, `get-url` and `show`, and `git config remote.<name>.url`, print a
  remote's address as written. When it holds a key (a password, any name before the host of a web or FTP address, or a
  query on one; an SSH user is none, and a `url.<base>.insteadOf` base that holds one counts for every remote), each
  asks, saying it shows a key kept in git's settings. So does a listing of the project's own settings, or a read of one
  whose name says it holds a key (`git config --local --get http.extraheader`), while they hold one. The shell says only
  which remotes hold a key, never an address.
- **When they are read.** Only for an ask they could change: a step that goes alone by git's defaults but would not with
  every setting on waits for a fresh reading, at most five seconds, as a push waits for its branch (item 120). Settings
  that could not be read (an error, the wait over, an older shell) count as every one that asks being on, so each step
  they decide asks, and no other. A reading made with another branch checked out says nothing of a push that names none.
- **The lead's review (item 234b, second pass).** A git step in any folder but the project's own asks, `-C` or a `cd`
  before it alike: a folder below the project may be another repository (a committed bare `fixtures/evil.git` whose
  `core.worktree` points back and whose `core.fsmonitor` names a program, or a vendored one), whose settings nobody read.
  In a repository with submodules (a `submodule.<name>` setting, a `.gitmodules` or `.git/modules`), `git status`, `git
  diff` and `describe --dirty` ask unless `--ignore-submodules` (alone or `=all`), a grep unless
  `--no-recurse-submodules`, `ls-files --recurse-submodules` and `submodule status` always: git runs in each submodule
  under its own `.git/modules/<name>/config`. A `tar.<format>.command` makes `git archive` ask. A fetch, `git remote
  show` (not `-n`), `remote update`, `remote prune` and a pull ask when the settings make them run a program:
  `core.sshCommand`, `core.gitProxy`, a remote's `uploadpack` or `vcs`, an address through a remote helper
  (`<transport>::`) or rewritten to one, a protocol allowed `always`, and, from the project's own scopes only, a credential
  helper or `core.askPass`. A pager in the project's own scopes (`core.pager`, `pager.<command>`) makes every git step ask
  unless the line has `--no-pager` or `-P`, since an agent that runs commands in a terminal starts it. Reading `.git/config`,
  a submodule's `.git/modules/<name>/config` or a `config.worktree` asks at every level, by a file tool or the shell
  (`cat .git/config`), saying it shows a key kept in git's settings. A line that writes a file (a redirect, or a step that
  changes files, a git checkout or stash included) and also runs git asks, since the settings were read before the line
  wrote a file they may include (`[include] path = ../.gitconfig`).
- **Not read.** `GIT_PAGER`, `PAGER`, `GIT_SSH` and `GIT_SSH_COMMAND` in the agent's own environment are the person's (a
  variable the line sets asks already). The person's own credential helper, askpass and pager (global or system) are
  theirs. A remote kept only in the old `.git/remotes` files is not read, so a push
  that names it asks. `help.format=html` could not be checked, since Apple's git has no HTML pages; it asks all the same.
  git's own messages (fetch, pull, push) print an address with its name and password taken out, and
  `git ls-remote --get-url`, which prints it whole, asks as any `ls-remote` does.

`command.gitSettings.test.ts` holds each step with the settings it is read with and the verdict it must give, and the
same step with git's defaults, which reads as it did before item 234b; `kitAsks.test.ts` drives the fresh reading
through a session. `git_settings.rs` reads made-up listings and one real repository.

#### Item 177: the fuzzer

Every test of the reader before this was an example. `src/code/command.fuzz.test.ts` reads two corpora from seed
`0x177c0de`, 2,048 lines each, made by `command/fuzz.ts`, which imports nothing of the reader:

- **Constructed lines**, whose meaning is known by construction: a read, a read outside the project, a write by an option,
  a delete, a check, a push to `main` and a check that opens a debugger on an address, each spelled with every quoting,
  escape and line continuation, joined by lists and pipes, with redirections, here-documents, quoted digits before a
  redirect, programs run by a path and quoted random punctuation; and expansions (substitutions, process substitutions,
  zsh's variable forms, arithmetic, globs, brace lists, `$'…'`), which must ask. A verdict safer than the construction's,
  an outside path it misses, or, where the reader lets a line go alone, any difference in its programs, words, redirects or
  writes fails. This half needs no shell and runs everywhere, CI included.
- **Raw lines**: random pieces (programs, paths, every operator, quotes, escapes, blanks, characters zsh reads specially)
  run together, with no meaning claimed. Wherever the reader neither asks nor calls a line opaque, its simple commands
  (separator, words, redirect targets, writes) must be what zsh's own tokenizer makes of the line. At the default size 80
  lines are compared; the test fails if fewer than one in 50 is, so an adapter that refused everything could not pass.

The oracle is zsh, the shell Codex and Claude Code run commands in on a Mac, which can split a line into its words without
running it. It never runs what it reads: `command/fuzz-oracle.zsh` is a fixed script, and each line reaches it only as a
positional argument (`zsh -f <script> <line>…` from `execFileSync`, with no shell between, an environment of `PATH` and
`LC_ALL` alone, five seconds and 64 lines a call). Checked against this Mac's zsh 5.9 manuals: `-f` is NO_RCS (`zshoptions`,
single letter options), so only `/etc/zshenv` is read, which zsh cannot skip and this Mac does not have; after the script's
name every argument is a positional parameter (`zsh`, INVOCATION); `emulate -R zsh` resets every option to zsh's defaults
(`zshbuiltins`); `(Z+C+)` splits a value into words "using shell parsing", comments removed, and `(Q)` removes one level of
quotes (`zshexpn`, Parameter Expansion Flags); `printf` takes only `%s`, since a numeric format evaluates its argument as
arithmetic (`zshbuiltins`). Every expansion in the script is quoted. Not used anywhere: `eval`, `-c`, `source`, `(e)`,
`(%)`, `(P)`, a numeric format. A test hands the oracle substitutions, process substitutions, arithmetic, prompt escapes, a
function, a redirect and a `-c`, each naming a marker file, and checks that the marker never appears.

CI's desktop job runs on GitHub's `ubuntu-26.04` image, which has no zsh, so there the three zsh tests are skipped and the
constructed half runs. Nothing is installed for them; they run on every Mac that runs the suite.

Found and fixed, each first a failing test in `command.fuzz-regressions.test.ts` with the exact line found:

- A line continuation inside double quotes hid a path outside the project (`<"..\`, a line break, `/private.txt"`) and an
  option that writes (`sort "--out\`, a line break, `put=out.txt"`): the reader kept both characters, zsh and bash drop them.
- A program run by a path was read as the wrapper of its name (`./scripts/nice vitest run` as a check). The path rule of item
  116 now comes before every wrapper and runner, so `/usr/bin/time pnpm test` asks too.
- A quoted or escaped digit before a redirect (`'6'>out.txt`, `\2>out.txt`) was read as a stream's number, so a program
  nobody had read looked like a plain write. So were two digits or more (`22>ls`, found by the raw lines): zsh takes one
  digit as a stream's number and runs a program named `22`, where bash opens stream 22. Such a line now asks.

Recorded, not fixed (`docs/decisions/177-command-fuzzer.md`): a quoted here-document asks though its body is literal, and
after a backslash at the very end of a line zsh hands on an empty word that the reader, bash and sh drop. Every earlier
reader test passes unchanged.

Mutation-checked: item 112's `$` rule put back to its earlier list of characters, item 116's real-path rule for
`node_modules/.bin` put back to a match on the path as written, and item 88's `<>` write removed each failed the corpus
(42, 72 and 82 lines); each was restored.

Run `pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run src/code/command.fuzz.test.ts`. For a
longer run, set `MANUT_COMMAND_FUZZ_COUNT` (1 to 1,000,000, 2,048 by default); each long test is given a millisecond a line.
On this Mac 50,000 lines of each corpus took 8 seconds and 200,000 took 30, all clean. A clean run says the reader agrees with
zsh on these lines, not on every line a shell takes.

#### Files a change to which always asks (item 88)

An edit inside the project goes alone at Edits alone, except to a file that makes a program run later or changes what an
agent may do. A change, a new file, a move into or out of, or a delete of any of these is `unknown` and asks at every
level (`guardedPath`): by any file tool, by the words a shell writes on an ask, and by a command through a word, an
option's joined value, a redirect or the folder it went into first.

- The settings, instructions, skills and plugins of every agent the app starts (`.mcp.json`, `.claude/`, `CLAUDE.md`,
  `.codex/`, `AGENTS.md`, `.agents/`, `.cursor/`, `.gemini/`, `GEMINI.md`, `.qwen/`, `opencode.json`, `.opencode/`,
  `.pi/`, `.clinerules`, `.github/` and the like).
- Files a tool on the person's side runs by itself: `.envrc`, `.husky/`, a hooks folder, `.npmrc`, `.yarnrc*` and
  `.yarn/`, `.pnpmfile.*`, `bunfig.toml`, `pnpm-workspace.yaml`, `.vscode/`, `.idea/`, `.devcontainer/`, `.cargo/`, CI
  files, pre-commit, lefthook and lint-staged settings, `.gitmodules`.
- `package.json`, `Makefile`, `justfile`, `Taskfile.yml` and the like, whose scripts a check and Preview's Start run by a
  name that says nothing of them, and `turbo.json`, which can name where turbo sends its cache (item 112).
- The app's own storage: all of `~/.manut` but the folder the session itself works in when that is a lane's own
  (exactly two names below `~/.manut/lanes`), and the web view's data and caches under `~/Library`.

A path is compared after `.` and `..` are taken out, from the project's folder, by name whatever its letter case as
macOS's disk compares it; a Windows name's trailing dots, its stream and its short form count too. Nothing is looked up
on disk, so a link the person made before is not followed; a link Kit makes asks. Reading these files does not ask.

Kit's card and Preview's Start show what a package.json script runs (`The build script runs: vite build`), from the
lane's own package.json with any key masked. A session in the developer's own folder shows the name alone, since the
shell reads only a lane's folder.

### A lane in the list is one row (item 353)

In List a lane is one row of one line, `LANE_ROW_PX` (40) tall (`code/LaneRowLine.tsx`; the card it replaces was about 300px, and
each lane main had moved under repeated the main-moved box, so three lanes filled a screen). The row holds, in order: a chevron
that shows the lane's details, the state tag, the title (one line, cut with an ellipsis, the whole title in its tooltip), the
branch, `+N -M` from what the chat changed, a checks mark (the pull request's checks when the app has read them, else the lane's
own last run; its words are its tooltip and label), a mark when main moved under the lane, the time since its last change, a lane
that needs the person's one next step ("Answer Kit", the only button on the row), and the row's menu. Pressing the row, or Enter
on it, opens the lane; the menu button is its own tab stop.

The menu holds what the card's buttons did, by the same handlers: Let Kit merge (only while main moved under the lane), Put up
for review (only while no request is open) or Merge for an open one, Remove (only while the agent is not at work), then the pane's
Diff, Preview and Tests, and the entries it always had. Each keeps the ask or confirmation it has: Put up for review opens the
draft under the row and sends nothing until Yes, and Remove opens its panel with the folder's numbers. The lines the card carried
(who works on it, what its state means, the pull request, the ports, the names of the tests that failed, Bring it back) are behind
the chevron, unchanged. The Board keeps the card.

#### Review evidence and local vs CI checks (UX E01, #1116)

Compact lane rows (`code/LaneRowLine.tsx`) separate local test runs from pull request list checks (`RowParts.checks.source` is
`"local"` or `"ci"`, named in the tooltip and label). Checks read from the pull request list never receive the green `ok` tone: a
passing list summary renders in the muted `seen` tone with no checkmark glyph and a title explaining that list reads are not tied
to the current revision. A local `checked` result receives `ok` only when the test run was not replayed from a prior session
(`LaneRow.replayed`), the lane's folder has zero unsaved editor buffers (`code/editBuffers.ts`, `unsavedIn` / `useUnsavedIn`), and
no file was saved in the app's editor after the last test run finished (`savedAt` / `useSavedAt` compared against `LaneRow.ranAt`);
otherwise it renders as `seen`. Edits made outside the app's editor (for example, in a terminal or an external editor) are not
caught by `savedAt`. A lane whose files changed after its last test run now carries its own `LaneStatus` of `"stale"` with the tag
"Tests out of date" instead of "Not run yet" (gap G-23; `code/lane.ts`, `code/laneMark.ts`, `code/ownerCard.ts`).

Expanding a row's chevron mounts the display-only review evidence panel (`code/LaneEvidence.tsx`, evaluated by pure
`code/evidence.ts`) inside `lane-details`. Helper lanes and lanes without their own folder show one explanatory line instead of an
unclearable gap list and skip host reads. For a lane with its own folder, the panel reads the folder's HEAD commit (40 or 64
lowercase hex characters) and cleanliness from `lane_remote::read` (`src-tauri/src/lane_remote.rs`; `clean` is `None` on any git
error, output at or over `MAX_OUT`, a submodule gitlink of mode `160000` in the index, or HEAD changing mid-read), unsaved editor
buffers and `savedAt`, the active GitHub account (refreshed on window focus in `LaneEvidence.tsx`, and on focus and visibility
return in `code/ownerButton.tsx`), and the pull request's per-revision readiness read derived from the shared `tasks/pulls.ts`
cache (`readyFor` / `readyFailed`). Pressing "Check again" calls `readReadyForced` (the one exception to the five-minute
`shouldReadReady` throttle, still validating `pullLaneSource`, updating the shared cache, and keeping any earlier read on failure).
The verdict sits inside one polite live region (`role="status" aria-live="polite"`) whose text updates only when the verdict or
retry-failure notice changes; when "Check again" fails while an earlier proof exists, the prior read stays visible and the notice
"Could not check again; showing the read from {time}" is shown and announced.

The panel shows "Verified" only when all of the following hold at the current wall-clock time: local status is `"checked"`, the run
was not replayed, no file was saved in the app's editor after `ranAt`, unsaved buffers equal 0, the folder is confirmed clean
(separating "Unsaved edits" from "Uncommitted changes", and showing a loading state while the initial folder read is in flight),
an open pull request exists (otherwise reporting `no_pull`), both folder and remote heads are valid commit hashes that match, remote
checks are all safe non-negative integers satisfying `total > 0 && failed === 0 && pending === 0 && passed === total`, both reads
are strictly younger than `PULLS_MAX_AGE` (5 minutes, captured before `await`) and not later than now, and the active GitHub
account is known and matches the account that made the remote read. GitLab lanes cannot be verified yet because Manut AI cannot
confirm the active GitLab account (reported explicitly as `gitlab_account_unsupported`). The Local line shows the local test result
without printing the folder revision, and the Deployment row always shows `<dt>Deployment</dt><dd>No proof here</dd>` (never "Live"
or "Deployed"). The panel re-renders via `useOwnerClock` when the earliest fresh read expires without polling the host, drops late
async reads across worktree or pull switches, and never calls `mergeStart` or alters `ownerStep.ts` or `review.rs`.

### Starting a lane

The Code page's + menu (the Terminals header's +, the empty section's New session, the background menu's New session, ⌘N and
⌘T) offers each coding agent two ways, as the owner chose on 25 November (item 66). Under its folder chip:

- **Chat with Kit**, first: one row for each installed agent that runs as the app's chat (`chatAgents`: Claude Code, Codex,
  oh-my-pi, Grok (since item 101b), OpenCode, DeepSeek Harness, the ACP agents (Cursor and Antigravity among them since
  item 74) and a person's own, in the menu's order), with the account a new session runs as. pi and OmO are not among them
  since item 139, and not in the terminal part either since item 170: they cannot ask before a tool runs, so the app offers
  and starts them nowhere (see [pi and OmO start nowhere](#pi-and-omo-start-nowhere-item-170)). An agent turned off on Settings ›
  Providers is in neither part of the menu (`offeredAgents`), and the shell would refuse its start anyway (see [Providers](#providers-each-agents-settings)). Never oh-my-hermes. Picking one opens its New session chat in the
  folder the chip names (`draftChat`), as a chat whatever way the draft last kept for that agent. Nothing runs until the first
  message: it names the lane's branch, the shell makes the lane's folder (see [Where a lane works](#where-a-lane-works)), and the
  agent starts there. The chat then has the pane beside it, and the Code page's Lanes band lists the lane; TERMINALS does not.
- **In a terminal**, as since 16 November: the Shell (with Shell ▸), the installed agents and More agents with their install
  lines, never pi or OmO (item 170). The first focus is still the last agent's terminal row, so ⌘N then Enter starts a terminal.
- **Not installed.** Not in Chat with Kit: More agents names it with its install line, and once it is installed it shows in both
  parts. With no agent that can chat installed, Chat with Kit says so in one line.
- **New lane.** The Lanes band of Kit's panel has a quiet New lane link (the canvas's), drawn while the project has lanes and
  also while it has none (a person with none has the most need of it; the band is then only its heading and the link). It is not
  a second way to start a lane: it opens this same + menu (`openNewSessionMenu({ chat: true, folder })`), with the folder chip on
  the project the band shows and the first Chat with Kit row focused, so which agent and which folder are chosen where they
  always were, and `draftChat` and `ChatWay` are the only code that starts one. The + button, ⌘N and ⌘T still focus the terminal
  row. With no project at all there is no Kit panel, so no link; the + button is the way in.
- **The empty Code page's box (item 167g).** While the project the Code page shows has nothing in it yet (no lane, terminal or chat,
  `offersNextStep`), and while there is no project, the page asks "What should Kit build?" under the Lanes band, over the lane's own
  chat box (Paradev's "What should we build next?"); a project with a lane or a terminal keeps New lane, so open work stays in view:
  the agent (the menu's Chat with Kit rows, so never pi or OmO) and its approval level (the agent's Ask mode, the only one on offer,
  with Kit's dial for the folder under it) in the box's row, and under it the folder (the Code page's project, else where a New
  session would start, with the menu chip's choices) and the branch a lane starts from ("From main", read only; "No branch" for a
  folder that is not a repository). Three suggestions (explain the project, fix a small bug, add missing tests) fill the box and send
  nothing. Send is the menu's own path and nothing else (`startNextLane` in `code/NextStep.tsx`): `draftChat` in the chip's folder,
  then the draft's own first message (`start`), so the lane's chat opens in front with its branch, folder and pane. `draftChat` names
  the agent's Ask mode on its draft (Claude Code `default`, Codex `ask`), for the menu and the box alike; an agent with no modes here
  starts in the careful one the shell picks, as before.
- **From a branch (item 147).** New lane opens the same + menu, whose From a branch lists the project's local branches and
  remote branches git already knows (`for-each-ref` through the shell's runner; opening the list never fetches). Choosing one
  then an agent opens a fresh chat draft that names the starting point. The first message makes its folder and starts the
  agent in its Ask mode (`default` for Claude Code, `ask` for Codex). Its draft stays a chat and says where its lane starts.
  The menu's own step shows the choice in the case it was written (the label above it is in capitals), and is brought into view
  when it opens, since the menu hangs from the Terminals header, which a window of ordinary height leaves below the fold. A lane that takes the
  chosen branch itself says that what Kit commits there goes on that branch, and measures the files that stayed behind
  against it; one made from a branch another folder holds says it was made from it. Nothing in the selected branch runs on
  selection or checkout, and the setup item 145 adds asks first. An explicit start that fails keeps a failed session with
  the reason and starts no agent in the developer's folder. Each row of the list is checked by the rules of `git
  check-ref-format --branch` without a git process of its own, so a project with hundreds of remote branches lists at once;
  the chosen branch is checked by git itself when the lane starts.
- **Make again (item 147).** Each of Kit's kept folders offers Make again, even when its folder is gone: the same agent
  choice and fresh draft, starting from its kept branch. It brings committed work only; files not committed in the old folder
  stay there. A branch still checked out in the old folder gets a newly named lane branch, as From a branch does.
- **What opens in the lane (item 167g).** A chat draft, a lane once its first message goes, lists under its note what opens there,
  each with the person's key in 167d's caps and a press that does what the key does: Open a terminal, Open Details, Open the command
  palette and Show every shortcut (`code/LaneOpens.tsx`).
- **The palette's lane commands (item 354).** ⇧⌘P (Ctrl+Shift+P off a Mac) opens the palette as ⌘K does. With a lane open it also offers
  Put up for review (the header button's own flow, while that button is Put up for review) and, anywhere, Show or Hide terminals (⌃` by
  default); see `docs/paradev-ux.md`, "The palette and the keys".
- **Not signed in, said before the first message.** Where the app already reads a sign-in, the row (in both parts of the menu)
  says "Not signed in" beside the name, and its tooltip says to sign in with the agent's own command in a terminal
  (`claude auth login`, `codex login`) and that it can still start. The row stays pickable: signing in is the person's own
  step, and what the app read can be a minute old. The app reads it only for the account a new session runs as (the Accounts
  watcher's copy, `signedOut.ts`): Claude Code and Codex by the CLI's own status command, Grok by whether the
  account's own folder holds its `auth.json` (a stat, never opened), as Settings › Providers › Accounts words it. No agent is run to find out. For every other agent, and in a
  browser, the app cannot tell and shows nothing new. Since item 74 the desktop app's shell keeps the accounts list, so
  Practice and Connected read Claude Code's and Codex's sign-in too.
- **Not signed in, said after.** Where it could not tell, the row is offered as usual. The chat starts and says what the agent answers: an ACP agent's "is not signed in. Run … in a terminal and
  sign in." with Open in Terminal, and Claude Code's or Codex's own refusal (not tried with a signed-out CLI); the lane's row says
  Failed with those words. Signing in stays the CLI's own, in a terminal.
- **Practice mode and a browser.** A session always runs on this Mac's shell, whatever Settings › Developer says about the shop's
  data, so in the first release a chat with Kit runs the person's own CLI with its own login, as a terminal does. In a plain
  browser the stand-in agent answers (`sessions/host.ts`), and `e2e/kit-lanes.spec.ts` starts a lane from the menu.
- **Asks.** A lane's asks arrive as cards and settle through `settleApproval`, with Kit's dial deciding first, as for every chat
  session. The menu adds no other path.
- **Buddy is not a lane.** Buddy's chat on Home runs the same Claude Code through the same adapter, but as a list of its own in
  the shell (`buddy_chat.rs`), in `~/.manut/buddy/chat` and never in a project, with no dial: each of its asks is a card the
  person answers, settled through approval-core (`docs/runtime-adapter.md`, "Buddy in Practice mode"). An MCP tool's ask, in a
  lane or in Buddy's chat, says the tool and its server and carries its whole input. Its chat box is a lane's box (item 80), with
  Buddy's own approval levels (Ask, Plan, Auto and Bypass since item 356, checked again in the shell), the models its Claude Code listed, a file kept as
  a copy outside its folder and named by path, and Mention a teammate.

`newMenu.test.ts` pins which agents each part lists, `ChatWay.test.tsx` draws the part and presses a row, `lanes.test.ts` takes a
pick through to the lane, `code/NextStep.test.tsx` the box's chips, suggestions and Send (with the Ask mode `draftChat` names), and
`e2e/kit-lanes.spec.ts`, `terminals.spec.ts`, `integrate.spec.ts` and `next-step.spec.ts` walk the menu and the box in a browser.

### oh-my-pi asks first (item 139)

The sixth security read (H1) found that oh-my-pi's own `tools.approvalMode` defaults to `yolo`, which "auto-approves all
tiers", and that the app started its chats with `--mode rpc` alone: every command, write and edit of an oh-my-pi chat or lane
ran with no card, while the cards that start a lane said every step asks. Everything below was read in oh-my-pi itself (18.22.0
here): its `--help`, `omp config list --json --scope=…` in scratch folders, and its source at tag v18.22.0 (commit 3e8cff3).
No message was sent to any agent.

- **Its asking mode.** An oh-my-pi chat starts as `omp --mode rpc --approval-mode=always-ask --no-extensions --no-lsp` (`OMP_CHAT_ARGS` in
  `src-tauri/src/sessions.rs`), and its terminal as `omp --approval-mode=always-ask`. omp applies the flag as a runtime override,
  which outranks every settings layer (a `--config` overlay, the project's, the person's own), and reads it before any extension
  could claim the same name. `always-ask` lets read-only tools run and asks before every write and every command, as Kit's dial
  lets a read go alone. Settings › Providers shows both lines.
- **Its helpers.** omp runs the helpers its `task` tool starts in `yolo` ("Subagents run headless"), so one card the person allowed
  let a helper run every command and change after it with no card. Every chat therefore loads an overlay the app writes,
  `~/.manut/omp/asks.yml` (`--config`, `src-tauri/src/omp_asks.rs`), which sets `tools.approval.task: deny`: an overlay outranks the
  project's and the person's settings, and a `deny` wins in every mode. omp's chats in the app run without helpers. Code the person
  allowed in an `eval` step can still start one, as a command they allow can run a script.
- **Its own settings, before the start.** A per-tool `tools.approval` policy of `allow` is "honored in every approval mode", so one
  would run that tool unasked under the flag. omp merges its project layer from the chat's folder alone, out of seven kinds of file
  in six tools' folders (`.omp/config.yml`, `.omp/settings.json`, `.claude/settings.json`, `.codex/config.toml`,
  `.cursor/settings.json`, `.gemini/settings.json`, `opencode.json(c)`, `.opencode/opencode.json(c)`), and its global layer from the
  `config.yml` of the agent folder its profile or `PI_CODING_AGENT_DIR` picks. The shell asks omp itself for both, in the chat's
  folder and with the chat's variables (`omp config list --json --scope=global` and `--scope=project`, about 0.06 s each), and the
  chat does not start, with nothing sent, when a layer sets `tools.approvalMode` to anything but `always-ask` or
  `always-ask-cached`, or any `tools.approval` policy to anything but `prompt` or `deny`. The chat says why and what to change.
  It does not start either while `PI_CONFIG_FILES` is set (overlay files a listing does not show), or when a listing fails: then it
  says Manut AI could not check. omp has no switch that leaves the project layer out. A change the agent makes to any of those
  files during a chat asks at every level ([Files a change to which always asks](#files-a-change-to-which-always-asks-item-88)),
  and omp's own folder is outside the project. A terminal of oh-my-pi gets the flag but no check: its dialogs are omp's own there.
  Since item 139b a project's `.env` that sets one of omp's own variables refuses the chat too (below).
- **A project's own code (item 139b).** omp imports a project's extension modules and hooks as a chat starts (`.omp/extensions`,
  an `extensions` entry in any of its project settings files, `.omp/hooks/pre` and `post`, `.claude/hooks`, `.codex/hooks`), with no
  card, and has no switch that leaves out only the project's. So every chat starts with `--no-extensions`, which turns off all of
  omp's own discovery of extensions and hooks, and the shell names the person's own again, `-e` for each extension module and
  `--hook` for each hook (`omp_asks::own_files`). They are found as omp finds them in its own folder, the one `omp config path`
  prints when run in the app's folder `~/.manut/omp` with the chat's variables (so no project chooses it; a failure says Manut AI
  could not check): each `.ts` or `.js` file of its `extensions/`, the files a folder there declares in its `package.json`
  (`omp.extensions`, else `pi.extensions`), else the folder's `index.ts` or `index.js`, and each `.ts` or `.js` file of `hooks/pre/`
  and `hooks/post/`, less the ones their own layer's `disabledExtensions` turns off. Three things act whatever `--no-extensions`
  says. A project's MCP servers are programs omp starts with the chat, so the overlay also sets `mcp.enableProjectConfig: false`,
  which leaves out every server a project file names and keeps the person's own. A folder with its own custom tools (anything in
  `.omp/tools`, `.claude/tools` or `.codex/tools`), with plugins installed for the project (a `.omp/plugins` in the folder or one
  above it, below the home folder), or with a `.env` line that sets a `PI_` or `OMP_` variable refuses the chat before omp runs,
  naming what it found (`omp_asks::project_code`, `ss.ompProjectCode`): omp imports such tools for every session, and sets each
  variable of the project's `.env` that the chat did not set before it reads its folders and overlays (`.env.local` and the other
  dotenv files set nothing). With omp 18.22.0 here, a project's `PI_CODING_AGENT_DIR` became omp's own folder and its
  `PI_CONFIG_FILES` an overlay that allowed every command, which neither layer listing showed. `--no-lsp` keeps omp from starting a
  language server or a formatter it finds in the project's own folders first, as item 114 did for OpenCode. Skills, rules and
  context files (`AGENTS.md`, `.omp/rules`, a project's skills) are words, not code, and still load: every step they lead to asks,
  as the project's instructions reach Claude Code and OpenCode as text (item 93). Seen with omp itself, started in its RPC mode in
  scratch folders with no model and nothing sent: with these arguments only the person's own extension and hook loaded, while the
  project's extension, its two hooks and its MCP server did not, and its custom tool still did. A terminal of oh-my-pi is
  unchanged: there the person runs omp themselves, as in any terminal.
- **pi and OmO.** pi asks before nothing ("it does not ask for approval before every tool call", its own
  `packages/coding-agent/docs/security.md`). OmO's engine, senpi, asks only under `--permission-preset ask`, its default being
  `full-access`, and its dialog ("Permission required: …" with Allow once, Allow always, Deny) is not one the pi adapter turns into
  a card; OmO is not installed here to check it. So neither runs as a chat (`NO_ASKS`, in the shell and in
  `src/sessions/agents.ts`): the + menu's Chat with Kit does not list them, a card's lane, a helper row, a workflow, Ask several and
  an outside program's `open_chat` refuse them before any folder is made, and the shell refuses their chat start itself. Item 139
  kept them as their own terminal; since item 170 the app does not start that either (below).

`laneAsks.test.ts`, `omp_asks.rs` and the live start test in `agent_chat/live.rs` pin it; `real_omp_settings_refuse_each_unsafe_layer`
(ignored, needs oh-my-pi) runs the real omp's listings over made-up layers in temporary folders, and
`real_omp_loads_only_the_persons_own_extensions_and_hooks` (ignored) starts the real omp with a chat's arguments in made-up
folders, sends nothing, and checks which modules it imported.

### pi and OmO start nowhere (item 170)

The seventh security read found that item 139 kept pi and OmO "In a terminal" as the person's own typing, while the app itself
still started them there: `terminal_args("pi", None, None)` gave no arguments and `start_agent_mine` ran pi, so an app-started pi
ran every command and change with no card, and the `NO_ASKS` refusal stood on the chat path only. Since item 170 the app starts
neither anywhere until each has a way to ask that the app can carry as a card.

- **The shell refuses every start.** `launch_with` in `src-tauri/src/sessions.rs` is the one place every start of an agent
  passes (a terminal, a chat or lane, DeepSeek Harness's turns, a title, Buddy), and it refuses pi and OmO first, before the
  Providers switch is read or a program is looked for, in the person's words: "pi does not ask before it runs a command or changes
  a file, so Manut AI does not start it." (`no_ask_path`, shown translated as `ss.noAskPath`). A chat start says so earlier too, as
  since item 139. Terminal starts call the guard before reading conversation arguments too, so a restored pi conversation gets
  the same reason, rather than "pi sessions cannot be resumed". A test per path supplies a stand-in program as the launcher's
  Providers settings, without changing this Mac's settings, and sees it never run: a new
  terminal and one with an added account's home (`a_terminal_of_pi_or_omo_never_starts_a_process`), a saved OmO terminal
  continuing its conversation (`a_restored_omo_or_pi_terminal_continuing_a_conversation_never_starts`), a chat or lane with or
  without a conversation id (`a_chat_or_lane_of_pi_or_omo_never_starts_a_process`, in `agent_chat/live.rs`), and `launch_with`
  itself, turned on or off (`launch_with_refuses_pi_and_omo_before_a_program_is_looked_for`); the same stand-in as Grok's or Claude
  Code's program does run. The page's version and sign-in reads, the only other runners of an agent's program, name neither.
- **Offered nowhere.** `offeredAgents` leaves them out, so neither part of the + menu lists them, installed or not, More agents
  names no install line for them, and the empty section's tooltip, Ask several, Continue with and the drafts do not name them.
  `opensAs` gives them no way to open, a draft is never on them (`draftAgent`, `draft`, `setDraft`; one asked for on them is on the
  usual agent), Continue with refuses them, and `startTerminal` makes no row for them, whoever asks.
- **Saved before item 170.** A pi or OmO session saved before this item (a terminal, or a chat from before item 139) comes back
  ended, never paused, with that one line and no Restart or Resume (`Ended` in `SessionView.tsx`); Restart and Resume do nothing
  for it, its row has no New terminal here, and New session here opens the usual agent in its folder. A draft on them comes back on
  the usual agent. A terminal view of theirs, however it was mounted, ends with the line and never asks the host
  (`startTerm` in `src/sessions/terminals.ts`), and the browser stand-in refuses their terminal as the shell does.
- **Settings › Providers** still lists both, so the person can see why: the row has no switch, and its settings are one line,
  "pi is not offered: it does not ask before it runs a command or changes a file, so Manut AI does not start it in a chat, a lane or
  a terminal.", with where the program was found and no field, install line or command line (`view_of` gives neither a chat nor a
  terminal line).
- **Settings › Accounts** lists no pi accounts (`LISTED_CLIS`, `session_cli`): an account only said which home a pi session the app
  started ran in, and its sign-in was a pi terminal the app opened as the account. Folders added before this item stay where they
  are, unlisted; nothing is deleted.
- **A person's own typing.** A person may still type `pi` in a Shell row themselves. That is their own act, as in any terminal; the
  app neither suggests nor starts it (the row's mark follows the CLI in the foreground, as for any program).
- **oh-my-pi** is unchanged: its chats and lanes stay held to its asking mode, and its terminal starts with
  `--approval-mode=always-ask` (item 139).

`noPiStart.test.ts`, `newMenu.test.ts`, `resume.test.ts` and `laneAsks.test.ts` pin the page's side, including saved workflow and
helper lanes and a person's own `pi` typing through the shell stand-in. `settings/providers/providers.test.tsx` renders each
refusal in all four languages and checks that no settings or launch command are offered. `e2e/agents-settings.spec.ts`,
`terminals.spec.ts` and `accounts.spec.ts` cover the browser behavior, including ended saved sessions; CI runs these specs.

### Providers: each agent's settings

Settings › Providers (item 74, the owner's T3 Code screenshot) is one page for the coding agents. It replaced Settings ›
Agents (whose read-only list it is now) and Settings › Accounts (now a part of it), and works in every mode: the page names
an agent id and a change, and the shell (`src-tauri/src/providers.rs`) checks every value, keeps it in its own file
`~/.manut/providers.json` (0600, written through a temporary file, never through a link) and reads that file again at each
start, so a file changed by hand never starts what the page would refuse.

- **The list.** Every agent the app offers (the built-ins, the ACP agents, a person's own), each with its version (the
  program's own `--version`, for the agents whose flag was read here: Claude Code, Codex, OpenCode, Gemini CLI, Grok, Cursor,
  Antigravity), whether it is installed, whether it is signed in where the app can read that (Claude Code and Codex, through
  the account new sessions use; Cursor and Antigravity through their own status commands, item 101a, and Grok through its
  `models`, item 101b; no check is made up
  for any other agent) and a switch. oh-my-hermes, offered nowhere, is not
  listed. Pressing a row opens its settings under it.
- **Not offered (items 139 and 170).** pi's and OmO's settings are one line saying Manut AI does not start them in a chat, a lane
  or a terminal, since they cannot ask before a tool runs. Their row has no switch and shows no field, install line or command
  ([pi and OmO start nowhere](#pi-and-omo-start-nowhere-item-170)).
- **Off.** Offered nowhere: neither part of the + menu, the empty section's tooltip, a new draft, Buddy (which says where to turn
  it on). The shell refuses its start before any program is looked up: terminals and chats (`sessions::launch_with`), Buddy
  (`start_buddy_mine`), DeepSeek Harness, and a person's own agent before its entry is resolved. Sessions already running
  are not touched.
- **Display name.** The name every menu, row and chat header uses (`agentDef`); the page keeps the agent's own beside it.
- **Program path.** Empty: found as always. Otherwise absolute, without `..`, and a file this account may run (on Windows an
  `.exe`, or a shim `cmd.exe` takes whole), checked again at each start. It replaces only where the program is found: the
  arguments, the chat mode and the asks stay the app's, and the install-layout warning is not shown for a path the person
  chose.
- **Home folder.** The agent's own home variable (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `PI_CODING_AGENT_DIR` for oh-my-pi
  (and pi, whose settings the page no longer shows since item 170), `GROK_HOME`, `GEMINI_CLI_HOME`: the ones an added account
  already sets), an existing folder. It is what "This
  computer" means for that agent: a session without an added account gets it, the "This computer" row's sign-in is read
  there, and an added account's settings are linked from it. A session as an added account gets the account's own folder
  instead, never both, and a variable of the same name is refused, so the two never fight.
- **Extra arguments.** One per line, each one argument, never split by a shell, in the shape `--name`, `--name=value`, `-x` or
  `-x=value` only (a word would be read as a command or a prompt, and `--` would turn the app's own arguments into words).
  They go after every argument the app adds (the chat mode, `--permission-prompt-tool stdio`, a conversation id, the
  attachment folder, the status line relay), so a value-taking option of theirs at the end can only fail, never take one
  of the app's as its value; for an agent whose chat starts with a word (Codex's `app-server`, the `acp` of OpenCode,
  Kimi Code, Cursor and Antigravity) they are that word's options. Refused by name, compared with every `-` and `_` taken
  out and case folded on both sides (yargs, Gemini CLI's parser, also reads `--approval-mode` as `--approvalMode`), as a
  `--no-` form, in yargs' dot form (`--sandbox.enabled=false`) and with a value: the options that skip the asks or the
  sandbox, and the ones the app sets itself (the chat mode, the conversation, the folder, where the asks go), as each CLI's
  own `--help` spells them and with the hidden spellings found since (`ARG_RULES`, with the page's copy
  `src/settings/providers/argRules.json` held equal by a Rust test):

  | Agent | Refused as skipping the asks or the sandbox |
  | --- | --- |
  | Claude Code | `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `--permission-mode`, `--allowedTools`, `--allowed-tools`, `--settings`, `--setting-sources`, `--agents`, `--add-dir` |
  | Codex | `--dangerously-bypass-approvals-and-sandbox` and its hidden `--yolo`, `--full-auto` (before 0.147), `--dangerously-bypass-hook-trust`, `-a`/`--ask-for-approval`, `-s`/`--sandbox`, `--approve-for-me` and its hidden `--not-so-yolo`, `--add-dir`, `--search`, `-p`/`--profile`, `--enable`, `--disable`, `--trust`, and `-c`/`--config` whose key starts with `approval`, `sandbox`, `profile`, `default_permissions`, `permissions`, `projects`, `mcp_servers`, `features` or `shell_environment_policy` |
  | OpenCode | `--auto`, `--yolo`, `--dangerously-skip-permissions` |
  | Gemini CLI | `-y`/`--yolo`, `--approval-mode`, `--allowed-tools`, `--policy`, `--admin-policy`, `--skip-trust`, `-s`/`--sandbox`, `--include-directories` |
  | oh-my-pi | `--auto-approve`, `--approval-mode`, `--yolo`, `--plan-yolo`, `--plan-yolo-into`, `--add-dir`, `--config`, `--profile`, `--allow-home`, `--hook`, `-e`/`--extension`, `--trusted-extension`, `--plugin-dir` |
  | Grok | `--always-approve` and its other name `--yolo` (item 101b), `--allow` (and its `--allowedTools`, `--allowed-tools`), `--permission-mode`, `--sandbox`, `--add-dir`, `--agents` |
  | Cursor | `-f`/`--force`, `--yolo`, `--auto-review`, `--sandbox`, `--approve-mcps`, `--trust`, `--add-dir`, `--plugin-dir` |
  | Antigravity | `--dangerously-skip-permissions`, `--mode`, `--settings`, `--add-dir`, `--sandbox` |

  The rule turned round (security review, 25 Nov 2026). These lists were read from `--help`, which prints no hidden
  option or alias, so none of them can be shown whole; before, `--approvalMode=yolo`, `--skipTrust` and
  `--includeDirectories` passed for Gemini CLI, and `--yolo` for Codex. So besides the refusals, an option is taken only
  from a short list known to be harmless for that agent (which model, how hard it thinks, what it logs, how it draws, and
  options that only take something away); anything else is refused as not on the list (`arg_unlisted`), naming the option
  only:

  | Agent | Taken |
  | --- | --- |
  | Claude Code | `--model`, `--fallback-model`, `--effort`, `-n`/`--name`, `-d`/`--debug`, `--betas`, `--ax-screen-reader`, `--disallowedTools`/`--disallowed-tools`, `--disable-slash-commands` |
  | Codex | `-m`/`--model`, `--oss`, `--local-provider`, `--strict-config`, `--no-alt-screen`, and `-c`/`--config` for `model`, `model_reasoning_effort`, `model_reasoning_summary` and `model_verbosity` only |
  | OpenCode | `--log-level`, `--print-logs` |
  | Gemini CLI | `-m`/`--model`, `-d`/`--debug`, `--screen-reader` |
  | oh-my-pi | `--model`, `--smol`, `--slow`, `--plan`, `--models`, `--thinking`, `--hide-thinking`, `--no-title`, `--max-time`, `--warn-cost`, `--max-cost`, `--motion` |
  | Grok | `-m`/`--model`, `--reasoning-effort`, `--debug`, `--disable-web-search`, `--disallowed-tools`, `--no-alt-screen`, `--max-turns` |
  | Cursor | `--model` |
  | Antigravity | `--model`, `--effort`, `--disable-slash-commands` |

  The agents whose options could not be read on this Mac (OmO, DeepSeek Harness, pi, Qwen Code, Kimi Code and Copilot CLI are
  not installed here, and Cline's `--help` did not return) take no extra arguments, and a person's own agent keeps its own on its entry. Buddy takes none
  at all, so its `--permission-mode default` stays the last word on its asks.
- **Environment variables.** Names and values, for that agent's chats and terminals only, not Buddy's. They come before the
  home and the app's own variables, which therefore win; the names the app sets itself (`PATH`, `HOME`, `TERM`, `COLORTERM`,
  `TERM_PROGRAM`, `MANUT_*`, OpenCode's `OPENCODE_CONFIG_CONTENT`) and the home variable are refused, and so is every
  variable a CLI's own documentation or program names as skipping its asks, lifting or changing its sandbox, or pointing it
  at another settings or configuration file (`ArgRules::vars`, security review, 25 Nov 2026): Claude Code's
  `CLAUDE_CODE_EVEN_MORE_DANGEROUSLY_SKIP_PERMISSIONS`, `CLAUDE_CODE_SANDBOXED`, `CLAUDE_CODE_MANAGED_SETTINGS_PATH`,
  `CLAUDE_CODE_SHELL_PREFIX` and the others in `ARG_RULES`; Codex's `CODEX_EXEC_SERVER_URL`; Gemini CLI's
  `GEMINI_CLI_SYSTEM_SETTINGS_PATH`, `GEMINI_CLI_TRUST_WORKSPACE`, `GEMINI_SANDBOX`, `SANDBOX`, `SEATBELT_PROFILE` and the
  rest; OpenCode's `OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR` and `XDG_CONFIG_HOME`; oh-my-pi's `PI_CONFIG_DIR`,
  `PI_CONFIG_FILES` and the shell prefixes; Grok's `GROK_SANDBOX`, `GROK_AUTO_PERMISSION_MODE`, `GROK_CONFIG_PATH` and the
  rest; Cursor's `CURSOR_CONFIG_DIR` and `CURSOR_SANDBOX_POLICY_DIR`. Names are compared as options are, without case or
  `_`. Antigravity's documentation names none. The person is setting their own tool, so these refusals are for a mistake
  or a line pasted from somewhere, and the page says so in one line under the fields.
  OpenCode's ask rules are read with the person's variables, so one that changes its own rules is read too. A value is a
  secret: it stays in the shell's file and goes only into the agent's process; the page, an event, a refusal and a `{:?}`
  name the variable, never its value (`View` carries names, `Var`'s `Debug` hides it). A saved variable shows as its name with
  "Saved, hidden"; Save without retyping keeps the value the page never had.
- **Accounts in every mode.** The Accounts page hid itself in Practice and Connected because its list and its changes
  (`accounts.list`, `add`, `set_active`, `remove`, `label`, `discard`) were the Hermes bridge's ops, which only the WebSocket
  runtime has. What they did was read and write folders and two small files under `~/.manut/accounts`, and the sign-in and
  the status were already the shell's, so the shell now does them (`accounts::list_here` and five more, for Claude Code and
  Codex, the CLIs whose sign-in it runs and reads); the page asks the shell in the desktop app and the runtime elsewhere. The
  bridge's usage records and CLIProxyAPI rows are not read by the shell: a row's usage meter shows only where a bridge is.
- **Cursor and Antigravity.** Both CLIs start an ACP server (`cursor-agent acp`, `agy acp`, read in their own help on this Mac)
  and ask the client with `session/request_permission` before acting (Cursor's documentation, cursor.com/docs/cli/acp, and
  its bundle, which asks before a write, a delete, a read, a command and an MCP tool unless `--force`; Antigravity's help,
  whose `--dangerously-skip-permissions` is what turns its requests off, and its binary). So both are rows of `ACP_LIST`,
  continued with `session/load` (Cursor) or `session/resume` (Antigravity offers it, and the adapter takes it first).
- **Cursor and Antigravity as chats (item 101a).** Each ran here as a chat, two short messages each (Antigravity 1.5.18:
  "ok", then `pwd` asked for, allowed and run in the chat's folder; Cursor Agent 2026.11.22: its account's plan had run out,
  which it says in its own reply), recorded in `src-tauri/tests/fixtures/acp/agy-*.jsonl` and `cursor-1-plan-limit.jsonl`.
  What the generic ACP adapter (`acp_chat.rs`) does for them:
  - **Modes.** Each row lists the session modes in which its agent asks (`asks_in`): Cursor's `agent`, `plan` and `ask`;
    Antigravity's `default` only, since its `accept-edits` approves edits and its `auto` approves edits and "safe" commands
    unasked, and its default mode is a setting of its own. When the agent reports any other mode, when the conversation
    opens or later, the adapter sets the row's first mode back (its `mode` option, else `session/set_mode`), stops a running
    turn and expires its cards, and sends nothing until the agent confirms; the chat says so once. An agent that will not
    go back gets nothing more, and the chat says to start a new one.
  - **Cursor's own settings.** Cursor's ACP server reads the person's permissions from `cli-config.json` (in
    `CURSOR_CONFIG_DIR`, else `$XDG_CONFIG_HOME/cursor`, else `~/.cursor`), and its `approvalMode` of `unrestricted` (Run
    Everything) runs every command and change unasked, whatever the mode. So a Cursor chat starts only when that file is
    absent or its `approvalMode` is absent or `allowlist`; anything else (Auto-review, Run Everything, a file that cannot
    be read) refuses the start with a sentence that says to set Approval mode to Allowlist. Read once at the start: a change
    to the file while the chat runs is not seen. A project's `.cursor/cli.json` cannot set the mode (its schema holds only
    `permissions`).
  - **Cards.** Antigravity names its command `CommandLine` and its folder `Cwd`, and its files `TargetFile` or
    `AbsolutePath`; the card and Kit's dial read them. Its request ids are strings, answered as given. Cursor's requests
    carry no input: a command is the title between backticks, shown whole on the card, and Kit's dial, which never reads a
    title, asks; a change names its file in the diff it carries, which both read. "Allow always" is never offered.
  - **Questions.** Cursor asks its own questions as a permission request whose answers are several `allow_once` options and
    whose "Skip" is a `reject_once`; that becomes a question card with those answers. An answer that is none of them is
    refused and the card stays.
  - **A loaded conversation.** Cursor continues with `session/load`, which replays the conversation before it answers; the
    replay is not shown as the reply of a message sent meanwhile.
  - **Sign-in.** Settings › Providers reads Cursor's `status --format json` (only whether it is signed in, and the email)
    and Antigravity's `models` (signed in when it lists models; it has no status command), one at a time after the
    versions, and Report a problem reads them the same way.
  - **Thinking level (item 263).** An agent whose `configOptions` hold one with `category` `thought_level` (Antigravity's
    `thought_level`: Low, Medium, High, Extra; Grok's `reasoning_effort`; OpenCode's) gets the chat box's effort card with
    exactly the values it lists, the one in force marked. A pick is `session/set_config_option` on that option, and only a
    listed value is sent; one made before the conversation opens is set once it does. It changes how hard the model
    thinks, never what it may do, so it needs no card.
  - Not done: Cursor's ask path was checked against its bundle, not a real tool call, since its account could not run one here.
- **Grok as a chat (item 101b).** Grok Build was a terminal only. It now opens as a chat too, through the same generic ACP
  adapter, as `grok --permission-mode default agent stdio` (its ACP server, "Run the agent over stdio"; the mode named before
  it as GoSpark's ACP adapter starts Grok supervised), and its chat continues with `session/resume`, which its `initialize`
  offers. A session opened as a terminal runs its own TUI as before, and a Grok session saved while Grok was a terminal only
  comes back as that terminal. Grok was not signed in on this Mac, so it ran here only up to its signed-out `session/new`
  (`tests/fixtures/acp/grok-signed-out.jsonl`); no message was sent. What holds it to asking, all of it read from Grok Build
  1.0.93's own documentation (`~/.grok/docs/user-guide/`), its help, its binary's strings and its session logs here:
  - **Its settings, read before the start.** Grok's permission mode (ask, auto-review, always-approve) is not a session mode:
    a session starts in what its settings say ("Permission mode new sessions start in"), and its own logs here show this
    Mac's sessions running with always-approve on. So a Grok chat starts only when every file Grok reads for it leaves it
    asking (`acp_chat::GROK_SETTINGS`): `[ui] permission_mode` (or its old name `approval_mode`) absent, `ask` or
    `default`, and `[ui] yolo` absent or false, in `config.toml`, `managed_config.toml` and `requirements.toml` in
    `$GROK_HOME` (else `~/.grok`; an added account's home moves it) and in `/etc/grok`, and in the `GROK_CONFIG` and
    `GROK_CONFIG_PATH` overlays; and a Claude `defaultMode` (which Grok also reads) absent, `default` or `plan` in
    `~/.claude/settings.json` and `settings.local.json`, in every folder's `.claude/` from the chat's up, and in Claude's
    managed settings. Anything else, or a file that cannot be read, refuses the start with a sentence naming
    `permission_mode` and Claude's `defaultMode`. This Mac's own `config.toml` says `always-approve` today, so a Grok chat
    does not start here until it says `ask`. The flag on the command line is kept as well: Grok documents flags as winning
    over its files, but that it holds over `always-approve` could not be checked without a sign-in.
  - **Its mode.** Its row asks in `default` only (`asks_in`). Grok's ACP sessions report `default` and `plan` (its own logs
    here); its plan mode writes its plan file without a card, and on some of its tool sets any Markdown file, so a switch to
    plan (which Grok asks for first) is set back with `session/set_mode`, the running turn stops, and the chat says so.
  - **Its switches.** A message that starts with `/always-approve`, `/auto-review`, `/auto` (which "still runs the same
    toggle") or `/yolo` is never sent, and the chat's command list leaves them out. `_meta.yoloMode` is never sent. Grok's own
    notice that always-approve or auto-review came on (`x.ai/yolo_mode_changed`, its shape read from its binary, not seen)
    stops the turn and sends nothing more.
  - **Cards.** Grok names a call's tool in `_meta["x.ai/tool"]` rather than `kind` (as GoSpark's `ACPToolMapping` reads it),
    so the card and the step read it there (`bash` runs a command, `search_replace`, `write_file` and `edit_file` change a
    file, `read_file` reads one). Kit's dial reads ACP's own `kind` alone, so such a call asks. Item 234b kept it so: Grok
    1.0.102's binary describes `x.ai/tool` with more than a name (a namespace, a label, `read_only` and the input) and
    names its tools differently (`run_terminal_command`, `hashline_edit`, `apply_patch`), and what a real call carries in
    them, an MCP server's tool among them, could not be seen without a sign-in. A step goes alone only once one signed-in
    Grok turn is recorded. "Allow always" and Grok's "Enable always-approve mode" (an `allow_always`) are never offered.
  - **Sign-in.** Settings › Providers and Report a problem read `grok models`, whose first line says how Grok is signed in;
    only the answer is kept.
  - Not done or not checked: a real Grok turn, card and permission options (no sign-in); whether a request ever offers two
    `allow_once` answers (the adapter would show them as a question); a project's own `.grok/config.toml` and
    `.claude/settings*.json` allow rules, which apply as in Grok itself (below); a subagent definition with its own
    `permissionMode`; macOS device management (`ai.x.grok`) and a default Grok's servers send, which no file holds.
  - **The person's arguments (item 234b).** Grok parses its line with clap, which stops at an option a place does not
    take, and `grok agent stdio` takes only `--debug` of the options Settings › Providers allows Grok. So a chat puts
    `--model=`, `-m=` and `--reasoning-effort=` (each with its value) between `agent` and `stdio`, where its guide puts
    agent options, `--debug` after `stdio`, and leaves out `--no-alt-screen`, which only draws its terminal's screen. Its
    screen's limits (`--disable-web-search`, `--disallowed-tools`, `--max-turns`), which neither place takes, refuse the
    chat with a sentence naming the option, since passed elsewhere they might not hold with nothing said. A Grok terminal
    takes them all as before (`providers::grok_chat_split`).
- **Muse Code (item 101b): not offered.** Meta's Muse Code is the `muse` CLI (GoSpark's migration plan,
  `docs/plans/migrate-from-grok-muse-2026-09-25.md`, and its `docs/migration.md`): settings in `$XDG_CONFIG_HOME/muse/settings.json`,
  sessions in `$XDG_DATA_HOME/muse/sessions`, and a server mode, `muse serve`, which speaks its own protocol (MSP,
  `meta-models/muse-code-sdk`'s `schema/msp/msp.d.ts`), not ACP. No `muse` is installed on this Mac (not on `PATH`, not in
  `~/.local/bin`, Homebrew or npm); the `Muse` app in `/Applications` is Meta's chat app (`com.meta.endo`), which carries no
  CLI, and `~/.config/muse/settings.json` holds only a hooks manager's three keys. So whether it has a mode in which it asks
  before acting could not be read, and no adapter was guessed. It needs the owner: an install of the CLI, or its
  documentation for MSP's approvals.

- **From the ACP registry (item 101c).** Under Your agents, the agents of the Agent Client Protocol's registry
  (agentclientprotocol/registry, Apache-2.0), with a search lifted from T3 Code's (the id or name whole, then a prefix, word
  starts, inside, the makers, the description). Each row has its mark (item 122's logo where one is published, else the
  monogram), the registry's name, version and description, and Add… or why not; the pinned release and its date are said
  once at the foot.
  - **Pinned, never fetched.** The list is one release of the registry (`src-tauri/acp-registry/registry.json`, byte for
    byte, with its address, tag, commit and SHA-256 in `pin.json`), compiled into the shell (`acp_registry.rs`). Nothing in
    the app asks the network for it and there is no "check for newer": `node scripts/pin-acp-registry.mjs [tag]` pins
    another release by hand, prints what changed, and a Rust test holds the committed file to its SHA-256. The pin also keeps
    the registry's own `quarantine.json` at that commit, and, for each npm package, the command it installs, read from its
    manifest on registry.npmjs.org as `npm exec` would choose it. That manifest's address is made from the registry's own
    text, so a package whose name or version npm would not take (a second `/`, a `%`, a part starting with a dot) is not
    looked up and not offered (item 202). Each entry is read on its own: a bad one is skipped and counted, never fatal.
  - **Nothing run but the agent.** The registry runs agents through `npx`, `uvx` or a downloaded archive; manut runs none of
    them. The card shows `npm install -g <package>@<version>`, `uv tool install <name>==<version>` or the archive's address
    and SHA-256 for the person to install from, and the agent is then started as its installed command, exactly as one
    added by hand. On Windows npm's commands are `.cmd` files, which a person's own agent never starts, so only archives and
    uv are taken there.
  - **Not offered twice, and not offered when unsafe.** An entry that is an agent manut already offers (by its id, by any
    program it could run, or as Claude's, Codex's, Antigravity's and pi's own ACP adapters) says "In Providers as ...";
    one whose program a person's own agent runs says "Added as ...". Not offered, with the reason: one the registry's
    checks set aside, one with no way to run here, one that names an environment variable manut never sets for an agent
    (`PATH`, `HOME`, `TERM`, a locale, `DYLD_*`, `LD_*`, an account's home variable; `acp_env::name_ok`), one whose arguments are not one of the start lines read here (`STARTS`: none, `acp`, `--acp`, `--acp=true`,
    `acp serve`, `serve acp`, `--mode acp`; the rule turned round, so a later pin cannot bring in an option that skips an
    ask), and one the checks below refuse.
  - **The same card and the same writer.** Add… asks the shell for the card (`acp_registry_preview`), drafted as a bot's
    draft is: `custom_agents::bot_refusal` (no shell, interpreter, OpenCode, Kilo Code or built-in agent's program) and every
    check of a hand-added agent. It writes nothing. The card shows the exact command, where the agent comes from, its
    install line or archive, source and licence; Cancel, Change… (the Add agent form with the same values) and Add. Add is
    `custom_agent_confirm`, the one writer of `~/.manut/custom-agents.json`, which checks the entry again. The registry names
    no session modes (its schema has none), so an agent from it starts in its own default mode with no argument of manut's
    changing it, and its asks come through `session/request_permission` as any person's own agent's do.
  - **Variables kept in the keychain (item 263c, `docs/decisions/263c-acp-env.md`).** An entry that names environment
    variables is offered with Variables…: a card that lists each name with the registry's own value as a suggestion, a
    field, Save (Replace once kept) and Remove, and says that the agent itself receives each value and can use it as it
    likes. A value goes from the field to the shell once (`acp_env_save`, main window only), into the keychain (service
    `xyz.manut.desktop.acp-env`, account `<registry id>/<NAME>`), and is never handed back: the page asks only which names
    are kept (`acp_env_kept`). Add… shows only once every name is kept, and the shell refuses the card otherwise
    (`why:env`). The added agent records the registry's id (`CustomAgent::registry`); just before its process starts the
    shell reads exactly the names the pinned entry declares, while the agent still runs the entry's program, by its bare
    name spelt exactly (never a path that ends in it, so it is found only in the folders the built-ins are found in), with
    its arguments, into the process's environment. A missing value refuses the start and names the variable; a keychain
    that cannot be read refuses it with a retry; a hand-added agent gets none, and its row shows no Variables… but says to
    remove it and add it from the registry (`Offer::hand`). The values it was started with (and its account's) are masked
    in its exit reason before stderr is cut into lines, and the held stderr is cut only at a line's start; a value under 8
    bytes (`REDACT_MIN_BYTES`, a switch such as `true`) is left as it is.
  - **Held to the mode it opened in (item 263).** An agent from the registry is a person's own agent once added, with the
    same row (`custom_agents::adapter_row`), so it is held exactly as one added by hand: to the mode its conversation
    opened in, the agent's own default (`AcpAgent::holds_opening`). Any other mode it reports later is set back as a row
    with `asks_in` is (its `mode` option, else `session/set_mode`), the running turn stops, its cards expire, and nothing
    is sent until it confirms; one that will not go back gets nothing more. One that opens in a mode named as skipping
    asks (`acp_chat::SKIPS_ASKS`: `acceptEdits`, `auto`, `bypassPermissions`, `dontAsk`, `always-approve`,
    `auto-review`, `yolo`, `danger-full-access`, `auto_edit`, in any case and spelling) is sent nothing, with the same sentence
    (this stays so for every ACP agent; item 355's Auto, Bypass and Full access are Claude Code and Codex lanes' own). An
    agent that earns more after a real run still becomes a generic ACP row with its own `asks_in`, and the registry then
    lists it as already there.
  - Not done: entries that need an environment variable stay not offered until the owner decides where such secrets live
    (row 293).

`providers.rs`' tests pin each check, the order of a start's arguments and that a value never leaves; `agent_chat.rs`'
`providers_settings_reach_a_chat_and_never_weaken_its_start` and `sessions.rs`' terminal twin start a stand-in program and
read back exactly what it was given; `accounts.rs` pins the shell's list. `src/settings/providers/*.test.ts(x)` pin the page's
own check, the patch, the words and the mock host, and `e2e/agents-settings.spec.ts` walks the page. `acp_registry.rs`' tests pin
the registry's reading, matching, checks and card; `src/settings/agents/acpRegistry.test.tsx` the list and its search; and
`e2e/acp-registry.spec.ts` finding an agent, its card and the result in Providers.

### Pinned, snoozed, settled and archived

Item 76 (the owner, 25 Nov, from T3 Code's Labs). The same four choices are in the menu of a row, never as buttons on every row: a
quiet "more" button that shows on hover and focus, and a right-click. A chat (Buddy's threads: Recent in the sidebar and History) and a
lane (the Lanes band) have Pin, Snooze, Done for now and Archive; a terminal session has Pin and Done for now, since it has no
conversation to put away. A row is in one place: each choice replaces the others. The rules are `sidebar/rows.ts`; the menu is
`sidebar/RowMenu.tsx`.

- **Pinned** rows sit on top of their list in the order they were pinned (first pinned on top), with a small mark. In Recent the
  pinned do not count against the three newest; in a terminal's folder group they come first.
- **Snoozed**: hidden until a time from three plain choices (an hour, tomorrow morning at 9:00, next Monday at 9:00 on this computer's
  clock), or until something in the row needs the person. A snoozed chat leaves Recent but stays in History, tagged "Snoozed until
  09:00", so it can always be found; a snoozed lane is behind the Lanes band's "Snoozed and archived (n)" line.
- **Done for now** (settled): the row drops below the others, smaller and quieter, until it is opened or something needs the person.
- **An ask always brings a row back.** `placeOf` shows a snoozed or settled row that needs the person in its normal place whatever its
  marks say, and `RowsWatcher` clears the mark as the ask arrives (a chat with an open approval or question, a lane whose chat has one,
  a terminal that rang), so the row stays back once the ask is answered. Opening a settled row clears its mark; a snooze that has run
  out is dropped when its time comes (one timer, for the next snooze only). Needs you is unchanged: none of this ever hides an ask.
  Pinned stays on top and archived stays archived (the person's own word), and in both cases the ask is still in Needs you.
- **Archive.** A chat leaves Recent and History's days and is listed in History's Archive, a heading at the foot of the page that
  opens its list; a lane leaves the Lanes band and is listed behind its "Snoozed and archived (n)" line. Each is brought back from its
  own menu ("Bring back from the archive"). Archiving only sets a mark: it never closes a session or touches a lane's folder or
  branch (Settings, Worktrees and Kit's kept folders handle those).
- **Where it is kept.** Every row's marks are kept on this computer (`localStorage` `manut.sidebar.rows`). Since item 94 a lane is known
  by its own folder (`lane:<folder>`, whose record is under `~/.manut/lanes`) and a terminal or a lane with no folder by its link id
  (`session:<linkId>`, drawn when the session is made and kept across restarts), never by the session's number, which a later run may
  give to another session; so their marks come back with the sessions' list after a restart. A session's marks go when this run saw it
  listed and then closed (a terminal closed with Undo still open keeps them). A record saved before this (no marks) reads as none,
  and a field this build does not know is dropped when it is read, never an error.

### The sidebar as an inbox (item 94)

The rest of T3 Code's inbox (the owner, 26 Nov; `docs/t3code-parity.md`), on the same marks. The rules are `sidebar/rows.ts`,
`sidebar/selection.ts` and `sidebar/inbox.ts`; each has its tests beside it, and `e2e/inbox.spec.ts` walks the select-several, the
undo toast, the picked time, the Working group and a quiet chat settling, in light and dark (`INBOX_SHOTS=<dir>` keeps the pictures).

- **Undo.** Pin, Snooze, Done for now and Archive are held for six seconds, the newest one only, with exactly the mark each row it
  touched had before; Undo puts that back and nothing else, for one row or every row of a bulk action. The app's one toast (the closed
  terminal's, `sessions/CloseToasts.tsx`) shows it with Undo and no countdown, and ⌘Z (Ctrl+Shift+Z elsewhere) takes it back while the
  focus is in the side menu, on a row (`data-row-key`) or on the toast; a chat box or a terminal keeps its own ⌘Z. After a menu
  choice the focus goes back to the row's "more" button, so the key reaches it. An ask still wins: the watcher wakes a row that asks
  whatever an Undo put back.
- **Snooze until.** After the three fixed times, "Until it finishes" for a chat or lane whose turn runs (back when the turn ends, or at
  once when it asks), and "Pick a time" with a date and a time field (the kit's form parts), which refuses a time that has passed or
  does not exist, in the app's own words.
- **The Working group**, off by default (Settings › General › Side menu, the group that also holds the tasks bar). When on, a chat whose
  turn runs waits in a quiet "Working" list under Recent and is back on top of Recent when its turn ends (the end is its newest
  activity). A chat that asks something, a pinned one and a settled or snoozed one are never put there.
- **Several rows at once**, in Recent (with the Working group) and in History's days: Shift-click selects from the last row picked,
  Cmd-click (Ctrl-click elsewhere) adds or removes one, Shift with an arrow does it from the keyboard, Escape clears, and a plain click
  still opens its row. A selected row has the kit's selected band (`data-sel`). The menu of a selected row offers Pin, Snooze, Done for
  now and Archive for all of them ("2 chats"), and one Undo takes the whole action back.
- **Settling by itself**, two choices in the same Settings group, each with its plain line. A chat or lane with no message either way
  and no ask waiting for 3 days (Off, 1, 3, 7 or 14) is marked Done for now, counted from the last thing the app knows happened in it:
  a runtime that does not say when a chat last moved (Practice's) gives no time, and such a chat is left alone until something
  happens in it this run. A lane whose pull request the host said merged is marked Done for now too (on by default): "said" is a list
  the app read showing this repository's own request merged (`tasks/pulls.ts` `mergedFor`), or the app's own Merge finishing; a
  request that is just no longer open never counts, and a fork's never does. A row the person marked, one working, one asking and the
  one open are never settled this way, and Undo does not hold it (the person did not do it). A mark that leaves a row notes when
  (`back`), so the quiet days count from there and a row brought back is not put away again at once. The row's quiet second line says
  why: "Done after 3 quiet days", "Done: its pull request merged" (Recent, History's tag, a lane's line).
- **The pull request on a lane's row.** The shell's pull request list now carries the branch each request is made from (`gh`
  `headRefName`, GitLab `source_branch`). A lane's own branch is matched to the open requests of its repository: those the Tasks page
  has already listed, else one read of that repository's first page when the cache is older than five minutes. It is one call for the
  repository, never one per lane and never on a timer: it runs when the Code page shows a lane with a branch of its own, a failed read
  is not tried again within the five minutes, and a missing or signed-out `gh` shows no pull request. Nothing is written to GitHub or
  GitLab. `tasks/pulls.ts`.

### The chat-first sidebar (item 323)

The redesign the owner approved on 4 Dec 2026 (`docs/design/redesign/flows/chat.md`, `more.md` and `account.md`). The calls it made,
and where the flows and the code disagreed, are in `docs/decisions/323-redesign-sidebar.md`; `e2e/sidebar-redesign.spec.ts` presses it.

- **Its order.** The workspace's name at the top opens the switcher. Then three links: New chat, Search (⌘K) and Needs you with its
  count. Then the team under My team's heading, which opens that page: Manut, each member and each character as a row (item 381a,
  `docs/decisions/381a-team-rows.md`). Then the chats, and at the foot Library, More, Code and the person's name. In the code mode the
  lanes take the chats' place and come before the team. The menu is 260px wide until someone drags it (item 381b; 196px before).
- **The chats by day.** What the sections above call Recent is now the chats under Pinned and Working, then Today, Yesterday, This
  week and Earlier (by calendar midnights), 50 at a time; Show more hands the focus to the first chat it draws. The marks, Undo,
  the select-several and settling by itself are unchanged.
- **A chat's menu** begins with Rename and Share…, drawn unavailable until the runtime can do them, and ends, after a divider, with
  Delete… in red, which opens the one removal question (`threads/RemoveConversation.tsx`); ⌘⌫ (Ctrl+Backspace or Delete elsewhere)
  on a focused row opens the same question. A choice that moves a row into another group draws it anew there, so the focus goes to
  the same row in its new place, and ⌘Z still reaches it; one that leaves it drawn nowhere (Archive, Snooze, or Done for now past a
  long list's first page) puts the focus on the row below it, else the one above (`useRowMenu` in `sidebar/RowMenu.tsx`).
- **Pinned chats in order** (item 258, carried to these rows). A pinned chat is dragged onto another pinned chat and takes its place,
  or moved one place with Alt+Up and Alt+Down while it has the focus, which it keeps. Only a pinned chat moves and only a pinned
  chat takes a move; the order is kept with the marks, and a move cannot be undone (`sidebar/pinnedDrag.ts`, `ChatRow` in
  `sidebar/ChatList.tsx`).
- **Search (⌘K).** Before anything is typed it opens on the five newest chats (Recent), then Go to and Actions; typed, it shows the
  active workspace and groups matches into five visible source groups (Chats, Files and drafts, Members, Actions, and Settings),
  ranking within each group with Paradev's scorer (`rankCommands.ts`), keeping usable local entries navigable while remote sources
  load, fail, or are offline with an inline scoped Try again, and offering Ask Manut instead when settled sources find nothing. A
  chat the person archived is in neither Recent nor what is found: the sidebar leaves it out too, and History's Archive, one Go to
  › History away, is where it is found. Pinned, snoozed and settled chats stay. `palette/chats.ts` makes the chats from History's
  rows and the marks.
- **What moved.** History left the sidebar: ⌘K reaches it, and its days, Archive and select-several are as they were. More holds
  Customize, Activity, Automations and Machines (and Artifacts until item 381b, which calls it Library and gives it a row of its
  own above More); the person's name holds Settings, Language, Help and Sign out….

### Lanes in the side menu (item 167a)

Paradev keeps its workspaces in a sidebar that is always there (`docs/paradev-ux.md`, "Navigation: where a lane is"). The code
mode keeps its lanes in view the same way, in the side menu rather than a new column. `sidebar/laneGroups.ts` decides which lanes
and in what order, `sidebar/MenuLanes.tsx` draws them, each with its tests beside it, and `e2e/menu-lanes.spec.ts` walks them
from the menu and by the keys (`MENU_LANES_SHOTS=<dir>` keeps pictures in light and dark).

- **When.** While the Code row is current (the Code page, Tasks, or a lane or a terminal open) and a lane is listed, the lanes take
  the place of Recent and the Working group, which are Buddy's chats. Recent is back on Home, History, a member's page and anywhere
  else, and stays where it is while no lane is listed.
- **Which, and in what order.** Every project's lanes, each project under a quiet heading with its name (its list named "Lanes in
  <project>" for a screen reader). The project the Code page shows leads (its picker; the newest session's by default), then the
  others in the Code page's order. In a group the lanes are in the Lanes band's order and marks (`Lanes.tsx` `laneOrder`, fed by the
  band's own functions, so the two cannot part): pinned on top with the pin, then the rest newest first, with a job's lanes where
  its first lane stands and a helper lane indented under its lead, then the settled ones, small and quiet, with their reason.
  Snoozed and archived lanes are left out, as Recent leaves out snoozed and archived chats; the band's line still opens them, and a
  lane that asks is never put away.
- **A row** is Recent's (`.rec`) with the kit's status dot before the title, in the colour of the band's tag (Checked green, Working
  blue, Needs you amber, Failed and Tests failed red, the rest grey), and the state's words after the title for a screen reader and
  in the tooltip. Only the working dot pulses. Since item 167b the dot is the lane's one mark (`LaneDot.tsx`), the same as the
  palette's and the open lane's header's (see [One mark a lane](#one-mark-a-lane-item-167b)). The open lane has the hover fill and the ink, as KitNavigation marks an open Recent
  item (`aria-current="true"`; the Code row keeps `aria-current="page"`). Its More menu is the band's (`LaneMore`: Pin, Snooze, Done
  for now, Archive, Open in the editor), on the "more" button that shows on hover and while the row has the keyboard focus, and on
  a right-click. Dragged onto an open chat's box, a row brings its lane's context, as the band's row does.
- **The project the Code page shows** is kept while the app runs (`code/codeProject.ts`) rather than in Kit's panel, so the menu reads
  it too. Opening a lane does not change it: the groups stay where they are as the person goes from lane to lane, and the keys step
  through one order.
- **The previous and next lane.** Two settable actions in Settings › Shortcuts (General › Keyboard until item 99), after the terminal sessions' (`keys.ts`
  `lane-prev` and `lane-next`): ⌥⌘↑ and ⌥⌘↓ on macOS, Ctrl+Alt+Shift+↑ and ↓ elsewhere, Paradev's keys for its previous and next
  workspace. They open the previous and next lane in the menu's order, wrapping at the ends, and the first or the last with no lane
  open. They work from anywhere, as ⌘⇧] does for terminal sessions; off macOS a terminal keeps them, as it keeps every Ctrl key.
- **Opening a lane answers nothing.** A row and a key only open the lane (`openSession`, as the band's row does): no ask is answered,
  nothing is sent, no approval is touched, and a lane that asks opens with its card in view. `sidebar/MenuLanes.test.tsx` watches
  every action of the app's store and every call of the sessions store while the keys and a row open lanes, and the spec checks that
  no input reached an agent and that the card still waits.

### One mark a lane (item 167b)

Paradev rolls an agent's status up by priority and draws one glyph for a row (`docs/paradev-ux.md`, principle 2 and "An agent's
state, and needing the person"). A lane is the same: `laneStatus` (`code/lane.ts`) decides its state once, in its own order of
priority (an ask, a turn running, a session that ended in an error, a rewind, then what its tests said), and `code/laneMark.ts`
turns that state into the one thing every place draws, so no two places can say different things about one lane.

- **Where, and how it is drawn.** The Lanes band draws it as the kit's tag, which has the room for its words. The side menu's rows,
  the palette's rows and the open lane's header draw it as the kit's status dot (`LaneDot.tsx`, `laneDot.css`; KitStatus's `dotst`)
  with the words beside it, or after the title for a screen reader where there is no room. Each is the same `LaneMark`: its tone
  (Checked green, Working blue, Needs you amber, Failed and Tests failed red, the rest grey; colour keeps its four meanings), its
  words, and whether it moves. A row draws exactly one mark.
- **What moves.** Only work in progress: the working mark pulses. Needs you, a failure and every other state appear and stay still
  (`docs/motion.md`: approvals and errors do not bounce). Paradev's pinging dots are kept out on purpose. `laneMark.test.tsx` reads
  `laneDot.css` and fails when any dot but the working one has an animation, and the header's own old dot, which pulsed whenever the
  session ran, Needs you included, is off for a lane (`.ss-head-st.lane::before`).
- **The open lane's header** says the mark once, from the same facts the band reads (`laneFactsOf`). For Working and Needs you it is the
  dot beside the header's own words (the state's words; Needs you in amber, still, where the header's old dot pulsed whenever the
  session ran). For what the lane's work showed once a turn is over (Checked, Tests failed, Not confirmed, Not run yet, Reverted) it is
  the tag after the branch that the lane's next step put there (item 167e, `LaneStep.tsx`, the Code board's top bar), with the plain
  word Ready beside it and no dot: the dot that said Ready was green, which says Checked and only passed tests do, and a dot and a tag
  for one state would be two marks. `HEAD_TAGGED` (`laneMark.ts`) lists the tag's states, and both read their tone and words from
  `laneMarkOf`. A session that ended, or waits for Resume, says how in its own words as before.
- **The count in the tag** (item 250). A Checked lane's mark says how many tests the last run passed, "Checked: 14 tests passed" and
  "Checked: 1 test passed", as the canvas's one tag does. The band's rows, the side by side view of lanes and the open lane's tag
  draw those words; the side menu's rows, the palette's and the lane switcher draw the dot and carry the same words in the tooltip and
  for a screen reader. `markWords` (`laneMark.ts`) is the one place the words are made from a `LaneMark` and its slots
  (`t(m.words, m.vars)`), so no surface says them its own way. The count comes from the run's reading (`passedOf`), and a run that
  printed none (`go test` without `-v`) says plain "Checked". The header's own chip says Ready for such a state (`headWords`), as
  before. The tag is longer than it was, and the header's state never gives way (`lanestep.css`: the path, the branch, the request's
  state and then the title do), so at the window's smallest width, 900, the title is what loses the room.
- **Not looked at.** Paradev's ready for review: an agent that stopped and has not been looked at, cleared when its pane is
  focused. A lane whose turn ended while its chat was not on screen is not looked at until the person opens it. It has no colour of
  its own: the mark is still the state's, the title is weight 600 (the brand's one emphasis), and its line says when it finished
  ("Finished at 14:32.", with the day first on another day), in front of what its state says in the band, as a quiet second line in
  the menu (a settled lane's reason takes its place there), and in the menu row's tooltip, and "Not opened yet" follows the state's
  words for a screen reader. Opening the lane clears it. An ask always takes over, and so do a turn that runs and a failure: the
  weight and the line show only over a lane that reads by its tests or by a rewind (`laneMarkOf`).
  - **Where the mark is kept.** The sessions store already keeps it, in memory for this run (`unseen`, `sessions/sessions.ts`
    `flag` and `seen`): it is flagged when a turn ends done while the person is not watching the lane (`windowWatched` and the lane
    open, so it is never flagged for the lane on screen), put behind by the lane's next turn, and cleared when the lane is opened
    with the window in front of the person. Nothing of it is saved, so a restarted app has none. The lane's own record gained
    one fact, when its last turn ended (`LaneRecord.endedAt`), for the line's time.
- **While a turn waits on its card** nothing is being worked on: no working ring turns beside the face, the activity line has no
  spinner and its words do not shimmer (a still amber dot and the words Needs you instead), and the face wears the kit's waiting
  look (KitFaces' Needs you: the amber frame that breathes, the one loop for something that waits for the person, and the
  question badge; `ui/Avatar.tsx` `WaitingFace`). It is drawn over the face's footprint as the ring is, so nothing moves, around a
  team member's face and around a coding session's agent mark; Buddy's blue face has no frame to wear and stays plain, as the boards
  draw it. `turnWaits` (`chat/parts/liveFace.ts`) says it: an ask is open and the turn's status says it waits, which tells a turn's
  card from a shop's request. With reduced motion the frame stands still.
- **The palette** lists lanes (item 167c). Its row carries the lane's mark (`Row.lane`): the dot
  in the icon's place, the state's words for a screen reader, and weight 600 while the lane was not looked at.
- **Tests.** `code/laneMark.test.tsx` (the mark for every combination of the facts, what moves, not looked at),
  `code/notLooked.test.ts` (the sessions store flags and clears it, never for the lane on screen), `code/Lanes.test.tsx` and
  `sidebar/MenuLanes.test.tsx` (the band's and the menu's rows), `palette/Palette.test.tsx`, `chat/parts/liveFace.test.ts` and
  `chat/parts/waitingLook.test.tsx` (no ring, spinner or shimmer while a card waits), and `e2e/lane-mark.spec.ts`
  (`LANE_MARK_SHOTS=<dir>` keeps pictures in light and dark).

### The palette and held lane switcher (item 167c)

In code mode, an empty command palette leads with **Lanes**, then the open lane's existing palette actions (currently
Open in the editor, when available), then Go to and Actions. Type a title or branch to find a lane, including from
outside code mode. Typed queries group matches into **Chats** (including lanes), **Files and drafts**, **Members**,
**Actions**, and **Settings**, ranking within each group using Paradev's lifted `rankCommands.ts`: exact titles,
prefixes, words, substrings, then keywords, with provider order breaking ties. Chat previews remain searchable and
the five-chat cap applies after ranking within Chats. The final Search History row remains a search-more action.

**Option+Command+L** opens the switcher on macOS. Off macOS, `lane-switcher` has **no default key** (an empty list).
Settings > Shortcuts can assign it a key, and the key sheet lists it under Go to; both plainly show **None**
when it has no key. Saved choices still take precedence. The first release is Mac only (the owner, 25 Nov); a safe
Windows and Linux chord waits for their pass. Win+L locks Windows, Ctrl+Alt can conflict with AltGr and desktop locks,
and a required Shift interferes with Shift-for-back. The chord parser still does not accept Tab.

The palette's **Switch lanes** command opens the same switcher without a held modifier on every system, even when no
key is assigned. Arrows move, Enter or a click opens, and Esc cancels. Releasing the key that chose the palette command
does not open a lane. Its footer names these keys instead of asking for a modifier release.

The switcher lists Needs you, finished and not opened yet, Working, then Recent. Each group is newest first by the
lane row's latest known message, finish, turn or start time, preserving input order on ties. It includes every
non-draft coding chat across projects, including put-away lanes; opening one does not change its row marks. The
current lane keeps its status bucket. The order freezes during one hold so an agent's update cannot move the choice.

Press the chord to select the next lane (the first from a page), press again to advance, hold Shift to go back, then
release a required modifier to open. Arrows also move; Return or a click opens; Esc, backdrop or window blur cancels.
Shift reverses an unshifted binding; if the binding itself requires Shift, it moves forward and Up moves back.
With no lanes it does nothing. A lane removed during the hold is not opened. Fields, terminals, code editors, menus,
dialogs, composing text and shortcut recording keep their keys; the palette and key sheet hold the keyboard too.

Both entry points call the band's `openLane`, the same path as Answer Kit: its card comes into view unanswered. No
message, approval, question answer or agent start is replayed. `code/switcherState.test.tsx` uses a stand-in bridge and
store with both an approval and a question: only `ui.session` changes, the chats keep their identity, and no bridge
request runs. Temporarily answering the question in `openLane` fails both entry-point tests. The ranker's 13 upstream
tests are ported to Vitest; `switcherCycle.test.ts` covers buckets and pure cycling; `e2e/lane-switcher.spec.ts` covers
three lanes, release, cancellation, title/branch search and the unanswered card. The browser spec sets an explicit
`lane-switcher` binding in Settings' `manut.keys` storage before startup, so it also works in CI's Linux browsers. It is
for CI. Unit tests cover palette opening on macOS, Windows and Linux, arrows, Enter, Esc and ignored key releases.

### Titles and words by a model (item 96)

Settings › General › Titles and words lets the person's own Claude Code write a chat's title and a pull request's words. It is **off**
until turned on, and it works with Claude Code only: its `--help` names the three switches a run with no tools and no project needs,
and no other agent here has been checked. The setting says so.

- **The run** (`src-tauri/src/title_run.rs`, commands `title_run` and `title_cancel`): `claude -p` with `--tools ""`, `--strict-mcp-config`
  and no MCP config, `--disable-slash-commands`, `--permission-mode default`, `--no-session-persistence`, `--setting-sources user`, and the
  chosen `--model` and `--effort` (each checked). It starts as a chat does (the allow-list, the child `PATH`, the account's home) in the
  empty folder `~/.manut/titles`. The text goes in on standard input, masked and cut to 6,000 characters, inside a fence one backtick
  longer than any run of backticks it holds, so nothing in it can close the fence (item 117). One run at a time, 45 seconds, four
  starts a minute, cancel by key. The answer is cleaned and only returned: since item 117 a title and a description are plain words
  only, with every image, link target, bare address and HTML tag dropped (`plain`), so a description cannot make GitHub fetch an
  address that carries a private diff's words when the pull request is shown. Its rate-limit event reaches the usage the meter reads.
- **A chat's title** (`sessions/titleWords.ts`): after a turn ends done, from the first message and first answer. It becomes
  `SessionRec.modelTitle`, which `pickTitle` ranks below a name the person gave and above the agent's title and the summary. A result that
  arrives after a rename is dropped. Row menu › Write the title again asks for another, and is offered only for a chat the person has not
  named. A failed automatic run is quiet; a failed ask says why.
- **A pull request's words**: Suggest in the review draft sends the lane's commit subjects and changed files with a few lines of each,
  masked, and fills the title and description to be read and changed. A file whose name says it holds keys (`.env`, a private key, a
  keystore, an `.npmrc`; `holdsKeys` in `sessions/titleWords.ts`) gives its name and none of its lines, since masking knows a key only by
  its shape. Ask, and the ask's own yes, are unchanged. The setting has a row, "What it reads", that says all of this.
- **Not done**: commit messages, and any agent but Claude Code.
- **Checked**: Rust stand-in tests (`title_run` module, a stand-in program for the CLI, so no real agent runs), `sessions/titleWords.test.ts`,
  `settings/TitlesRows.test.tsx` and `code/Review.test.tsx`. How a real Claude Code answers, and how Suggest looks in the review draft (no browser spec reaches that draft), are a
  hands-on pass that spends the owner's tokens. The lead looked at the Settings rows in light and dark at 1280 and 900.

### The suggested next message

After a turn ends in a coding chat, the empty box may show one predicted next message in grey; Tab takes it into the box (where it is
the person's own text), typing replaces it, and nothing is ever sent by itself. It costs an extra request on the person's own plan after
every turn, so it is **off** until Settings › General › Suggested next message is turned on, and the setting says so in plain words.

- **Claude Code** offers an honest way: `claude -p --prompt-suggestions true` (from `claude --help`: "In print/SDK mode, sends a
  prompt_suggestion message after each turn with a predicted next user prompt"). Claude Code makes it with a request of its own that
  never enters the conversation's history. The shell adds those two arguments to a Claude Code chat only when the setting is on
  (`sessions.rs` `CLAUDE_SUGGEST_ARGS`, `agent_chat.rs` `suggest_args`) and turns the `prompt_suggestion` line into a `suggestion`
  event (`{type, suggestion, uuid, session_id}`). The flag is chosen when the chat starts, so it applies to chats started after the
  setting was turned on; turning it off stops the box showing them at once (a late one is dropped).
- **Codex**: its app-server protocol (`codex app-server generate-json-schema`, 0.169.0) has no such request. **Every other agent**: none is
  known to offer one. A side question would land in the chat's own history, so none is made, and the setting says it works with Claude
  Code only.
- **Not seen live yet.** Two one-turn probes of a real Claude Code 2.1.332 (`-p`, then stream-json input kept open for 30 s) sent no
  `prompt_suggestion`: it seems to wait for a longer conversation. The message shape comes from Claude Code's own schema, and the
  mock host (`__manutMockSuggestion`) stands in for it. A hands-on pass on a real chat of a few turns is still to do.
- Not Buddy's chat: it is started by `buddy_chat`, not by a coding session, and its box is not a coding chat's.

### How a lane is read

A lane is a coding session that runs as a chat. `laneStatus` (`code/lane.ts`) alone decides its state, from what the
session's events showed and what the app already knows:

| State | When | The row says |
| --- | --- | --- |
| Needs you | an ask of the lane waits | "Kit asks: …" and Answer Kit |
| Working | a turn runs | Kit works on a separate branch. Nothing is live. The tag names the step and the time, or Running tests |
| Failed | the session could not start, or ended in an error | its own words |
| Reverted | the person took the last turn back and no turn has started since | when, and that the files stay as they are (the agent's own rewind), or are back as they were (Rewind, with Bring it back while the shell keeps the files from before it) |
| Checked | the last test run passed, and no file changed after it | the tag "Checked: 14 tests passed" and the line "Edited 3 files and ran 14 tests." |
| Tests failed | the last test run failed | "1 of 14 tests failed. Nothing is live." and the failing tests, with the lines the runner said were wrong in the Tests view |
| Not confirmed | the last test run could not be read | that the result could not be read, and that nothing is marked as passed |
| Not run yet | no test ran, or a file changed after the last run | nothing, or that the code changed after the last run |

A lane whose turn ended while its chat was off screen is also not looked at, over any of the states from Reverted down, until it is
opened (see [One mark a lane](#one-mark-a-lane-item-167b)).

A lane stops being Reverted when a turn starts, and when its files are brought back. After Bring it back it reads by its
tests again, which the rewind cleared, so it says Not run yet, with "You brought the files back at 10:02. The chat stays
where the rewind left it." until the next turn starts.

A test run is a command step whose words run tests (`runsTests`: `pnpm test`, `vitest run`, `cd app && go test ./...`,
`npx playwright test`, `python -m unittest`, `cargo nextest run`). The dial's own reading of a command is stricter, since it
decides what Kit may do alone, and is not used for this. When the step ends, its output is read, and the lane keeps these of
the last finished run, and of no other (item 250): the counts; the failing tests' names; under each name the lines in which
the runner said what was wrong (`wrong`: at most 6 lines of 200 characters, copied as the runner printed them from the start
of its message to the first line of a stack, a rule, the run's totals or the next test's heading, and never worked out from
them); the command that ran it; and the end of its output (`keptOutput`: without colours, with any key hidden by the app's
masker, each line then cut at 400 characters, and no more than the last 12,000 characters). The whole output is masked first,
and everything the lane takes from it is taken from the masked text: the names and the lines that say what was wrong as well as
the end it keeps. A private key is lines of base64 that no one of them shows to be a key, so lines masked one at a time, after
they were found, would show its body; and a cut can leave the front of a key too short for the masker to know. The command is
kept as one line the same way, masked and then cut at 160 characters. Nothing of it reaches the chat, whose step keeps only when it ended and whether it worked,
and none is written to disk: after a restart the lane starts again, unless the terminal helper kept it, whose replay gives the run
back to be read again (item 267). The masker knows the shapes of keys, not a password that a
test printed in words, so the kept output can show one; that is why the Tests view calls it "the end of what the run printed"
and keeps it behind a fold, shut until the person opens it and left as they left it through a run that printed nothing and a look at the Diff. A run is read as passed only when its output says tests ran, says none failed, and its command did
not end in an error. Anything else the parser cannot read is Not confirmed. A failure is read from the output whatever the exit
status says, since `vitest run || true` hides it from the status and not from the output. A file that changes after a run makes
its result old: the lane then says Not run yet, whatever the run said. So does a file that began to change while the run was
still going: the run saw the code as it was when it began, and its output does not say whether it saw the edit, so its end does
not make the lane current (the result is kept, and the Tests view says what it said). The lane keeps the id of every command in
flight for this (`shells`), not only of those that read as a test run when they began, since a step's end may carry the command
that makes it one (the shell cuts a step's detail short, and an ACP step with no line is titled by its description). A step's
end always takes its step out, so a run whose end's command no longer reads as a test (an ACP end's command is capped at 4 KiB)
is not left Running.

The shell hands on the last 64 KiB of a command's output, with any key in it hidden first, with its step's `tool.end` (`output`), and the whole command line
(`command`: the step's start cuts it to 160 characters, and a long folder before `pnpm test` would hide it; any key in it is hidden before it is cut to 4 KiB), for Claude
Code, Codex, pi, oh-my-pi, OmO and the ACP agents (OpenCode and Antigravity were recorded; `command_end` in
`agent_chat/subagents.rs`). The size is the page reader's own (`TAIL_MAX`) and the shell's was 8 KiB: a mocha run prints its
counts before its failures, and a real run of forty short failures printed 13.9 KB with its counts 12.6 KB from the end.
DeepSeek Harness hands on none, so its test runs are Not confirmed, as is an ACP agent's step that ends with no command or
output. A step the person refused says `declined`, and is no test run, so an earlier result stands: Claude Code says it from
the words the shell sends back for a Deny, Codex from its own `declined` status, oh-my-pi from its own words for a denied call
(`Tool call denied by user: bash`, as recorded), and an ACP agent only when the person pressed Deny on that very call, or manut answered its request `cancelled` (a Stop, an agent that left its asking mode, a request that offered only "always", a card still open as the turn ends), or the person skipped the question card its request became, whatever
status the agent then reports: a call it calls `completed` after the Deny, or `failed` after the Stop as OpenCode's recorded stop does ("Tool execution aborted"), is its word against the answer it was sent, and the
step ends as failed and no test run, so it cannot replace an earlier result; that holds for a call whose updates never gave its
line as well (the step's start was titled with `pnpm test`, which the page reads as a test run), which then ends as a refused
command with no line and no output. An allowed call of that shape ends the same way, with what it printed and its exit code,
which the page reads by the title its start had, and a denied call still open when its turn ends ends declined with it. The
other order is not reconciled: an agent that reports a call finished while its card
still waits has its end handed on then, and a Deny or a Stop that comes after takes nothing back (the end has been read, and the run it
reports did happen). A command the agent stopped (`Command aborted`)
was not refused: it ends as a failed step with that line as its output. An ACP command whose reported exit code is not 0
(OpenCode's `metadata.exit`, Antigravity's `exit_code`) ends as a failed step too. An ACP update carries only the fields that
changed, so the update that ends a call may say only its status: the end carries the newest output and the newest exit code
that any update of the call said. The call's `content` and its `rawOutput.output` are kept apart: an update that carries a
`content` list replaces the earlier one, so an empty list (or one of blocks that hold no text) clears it and the end falls back to
the raw output's text, while an update with no `content` leaves it as it was. A `content` of blank text only (a lone newline, two
empty text blocks) says nothing either, and the end falls back to the raw output's text then. Whether a `content` says anything is asked of all of it and not of the 64 KiB tail kept of it: a text that ends in more blank lines than the tail holds still says what it said, and the end then carries that tail (blank, so no output, which the page reads as Not confirmed) and not an earlier raw summary the content replaced. That replacement is the protocol's, as CodeRabbit
cited it; the protocol's page could not be read here, and the recorded streams do not tell the two readings apart.

What reaches the page in `output` has had any key in it hidden by the shell's own masker (`mask_secrets`, the twin of the
page's) before the cut to 64 KiB (`printed_tail`), in `command_end` for every agent and in the ACP adapter when it keeps what a
call printed (the `command` beside it goes through the same steps, made plain, masked and then cut to 4 KiB, so a token with a colour code in it is hidden too): the masker knows the body of a private key only by the `BEGIN` line above it, so masking after the cut would leave
the lines of a key that the cut split. The text is masked as the page masks it, without the escape sequences the page's `stripAnsi`
takes out (colour and cursor codes, window titles, hyperlinks, two-byte codes) and with `\r\n` and `\r` made `\n`, so what the end
carries has none of them, and a key or a token that one of them broke is hidden before the cut. The page masks what it keeps again, which changes nothing in text that is masked. The
page's chat keeps only when a step ended and whether it worked, the lane keeps the masked, cut end in
memory (above), and the one other reader, the pull request linker (`chatPull.ts`), looks in it for an address and keeps none of
it, asking the host for one view of that address and no more. None of these writes the output to disk or sends it on. (The
agent's own stream, which the daemon keeps as a bounded tape for replay, is as it was.) The same `command` and `output` make pi, oh-my-pi, OmO and the ACP
agents eligible for that linker, as Claude Code and Codex always were: a pull request such a chat opens with `gh pr create` is
linked to it when its address is printed. The linker is guarded for those agents' sake: a lookup still in flight when its chat
closes links nothing (`closed`), and closing a chat takes away only its own name from a request that two chats ended up with.

A lane's branch and its own folder are made by the shell (`lane_worktree`, `src-tauri/src/lane.rs`) as the session starts and
before the agent runs: `git worktree add --no-track -b kit/<words> <folder> <commit>` from the commit the developer's folder
is on, with a fixed argument list and a name checked against the one form Kit makes; see [Where a lane works](#where-a-lane-works).
Nothing is pushed, fetched or merged. It refuses a folder that is not a repository, one with no commit, one in the middle of
a rebase, merge, cherry-pick, revert or bisect, one whose index is locked, and a folder inside a repository that the commit
does not hold (`not_committed`); the lane then has no branch of its own, works in the session's folder, and its row says it
works on the folder's branch. Every lane is made from the developer's branch: a second lane started while the first works
gets a folder and a branch of its own, never the first's, and is never stacked on the first's work. If a lane's folder is on
some other branch when its turn ends (Kit switched it), the row shows that branch.

Kit's dial acts on the asks of a coding session that runs as a chat in the app, whose asks arrive as cards: the
canvas's Code board draws Kit's lane that way ("Tell Kit what to change", Kit's note). The Code page's + menu offers each
coding agent both ways (the owner, 25 November, item 66): Chat with Kit starts such a lane, and In a terminal starts the
agent in its own terminal, as since 16 November, where its prompts stay inside the terminal, so the dial does not reach
those sessions yet. The Code page shows the dial for every project either way.

Words the shell would expand are never read as what they look like: an unquoted pattern (`*`, `?`, `[`) or brace
list (`{a,b}`, `{1..3}`) makes a command unreadable, so it asks at every level (`lex` in `src/code/command.ts`).

### What each runner's summary is read as

Mocha, Playwright Test, Python's `unittest`, Cypress, ava, `deno test` and `cargo nextest` are read by the rule the first six
are: passed only when the output says tests ran, says none failed, and the command did not end in an error; anything else is
Not confirmed; a failure is read from the output whatever the exit status says. A command names one of them (`runnerOf`) when
it is `mocha` (or `_mocha`), `playwright test`, `python -m unittest` (any `python3.x`, with `discover` or not), `cypress run`,
`ava`, `deno test` or `cargo nextest run` (or `r`), called directly or through `npx`, `pnpm exec`, `pnpm` or a path;
`playwright install`, `codegen` and `show-report`, `cypress open`, `install` and `verify`, and `cargo nextest list`, `archive`
and `show-config` run no test, whatever words follow them (`cargo nextest list run` lists the tests whose name has `run`). For
nextest the subcommand is the first word that is no option and no option's value, and the options with a value are the ones
`cargo nextest --help` lists for 0.9.152, so `cargo nextest --profile ci run` is a run.

| Runner | What is read | Never a pass |
| --- | --- | --- |
| mocha | the end of the spec reporter (dot, min, progress and list share it): `N passing (time)`, then `N pending` and `N failing` when there are some; each failure's title from the list after them, on one line or on several, joined with `>`, and what was wrong from the lines of its own package under `pnpm --stream` (a title of several lines is read across the lines another package printed between them, which are that package's own) | no `passing` line with its time (a line of the others alone is no summary), none passing and none failing, only pending, a run whose command ended in an error |
| Playwright Test | the summary the list, line and dot reporters end with: one line for each kind (`failed`, `interrupted`, `flaky`, `skipped`, `did not run`, `passed (time)`) and the place of each failed test under its line, without the project's name or the file's. A flaky test passed on its retry and counts as passed, as Playwright's own exit status counts it | a test that did not run or was interrupted, an error outside any test, no summary at all (a spec file with a syntax error, "No tests found"), a line that only looks like one (`passed` with no time, `failed` with no test under it) |
| `unittest` | `Ran N tests`, then `OK` or `FAILED (failures=, errors=, skipped=, expected failures=, unexpected successes=)`; each `FAIL:` or `ERROR:` header under a line of `=` names a test. A test that raised or could not be imported counts as failed, an unexpected success is a failure (as unittest's own verdict makes it), a skipped test or an expected failure is neither passed nor failed. A failure raised from another exception prints the cause's traceback, a line that chains the two, and then its own, so what was wrong is read from the last of them | `Ran 0 tests` with `OK` (Python before 3.12) or `NO TESTS RAN`, every test skipped, a `Ran` line with no verdict after it |
| Cypress | the table that ends `cypress run`: its last row totals every spec, `✔  All specs passed!` or `✖  1 of 2 failed (50%)`, then the time and the counts under Tests, Passing, Failing, Pending and Skipped (a dash for none). A failing test is named, and what was wrong quoted, from a spec's own epilogue, which is mocha's: the mocha counts between a run's `(Run Starting)` banner and its table are the table's own and are not counted a second time, while a mocha run before the banner or after the table is a run of its own, and counts. A run that was canceled (`-  The run was canceled`, with the counts of the specs that ran) did not finish: it is a failure when a test in it failed, and Not confirmed when none did, and its specs' mocha lines are dropped like any run's; one canceled before its first test still makes a mocha pass beside it Not confirmed, and alone it reads as no tests. A run's verdict is the last row of its table and nothing before it (the `(Run Finished)` header comes first and says none), so a run whose `(Run Starting)` banner no table footer follows (up to the next banner of the same package, or the end) was cut off, header or not, as when a wrapper handled the process's end and went on: it is never a pass, a pass beside it is Not confirmed, and its specs' mocha lines stay what they say, so a spec that failed before the cut is still a failure. A header with no banner before it (a long output keeps its last 64 KiB, which can begin after the banner) is a run awaiting its verdict as a banner is, so a tail with a spec's `2 passing` and the header and no row after it is cut off the same way, and not read as a mocha pass. Each package's run, and each package's mocha counts, are followed on their own by the prefix pnpm puts before its lines, so a mocha run that another package printed between a banner and its table counts, and a failure it printed after a spec's `N passing` is its own and not the spec's. A command that names Cypress alone has no mocha run of its own, so a spec's failing epilogue outside a run whose table counted it (a run cut off, a table whose row cannot be read, a tail that lost the banner) is a failure of the run, with the test named, as it is when the runner is not named; a spec that passed there is never a pass | a canceled run that failed no test, a run cut off before its table (with its header or without, and a header whose banner the tail lost), a table whose tests were all pending, the row of one spec in its box, no table at all; a spec that could not run is a failed run with no count |
| ava | the lines that end a run, one for each kind of outcome, indented two spaces: `2 tests passed` (or, when any failed, `1 test failed` and `1 lifecycle function failed`), `1 known failure`, `1 test skipped`, `1 test todo` (all of which a total counts), `1 snapshot updated` and `2 snapshots removed` (which are no test and no part of a total), and last what makes a pass a failure. A failed test is named from its `✘ [fail]: title` line, and what was wrong quoted from the account that follows its rule. ava counts the tests that passed only when none failed, so a failed run has no total. Each package's footer is followed on its own by pnpm's prefix: another package's line does not end it, and only a line of the package's own or the end of the output does | an unhandled rejection, an uncaught exception, a test left pending by a timeout or a failure in a file that was not rerun, beside tests that passed; tests all skipped; a count that is not at two spaces |
| `deno test` | the one line that ends a run, `ok \| 2 passed \| 0 failed \| 1 ignored (1ms)` or `FAILED \| 1 passed \| 1 failed (13ms)`; a test with steps counts the tests and not its steps, and a `flaky` count (`--retry`: a test that failed and then passed, printed before `ignored`) is among the passes already and adds nothing. A failed test is named under `FAILURES` or `ERRORS` (a failed step after its test, `test > step`) and what was wrong quoted from under `ERRORS` alone, since a name under `FAILURES` has only the footer after it. A test is one place of one package (`./a_test.ts:9:6`; deno writes a path relative to the folder its command ran in, so the package is part of the place), so its entries under both are one failure; a name printed at two places, or by two packages at one path, is two failures of one name and is quoted for neither, since nothing says which was meant. Each package's section is followed on its own by pnpm's prefix, so another package's summary does not end it, and what was wrong is read from that package's lines alone with exactly its prefix off: a footer another package printed between a name and its message is no part of the message, and a name or a line with a colon of its own (`User service: creates a user`) is kept whole where no prefix stands before it | every test filtered out or ignored, no summary line (no test module found, a run that did not compile); a `FAILED` line with no failed test is a failure with no count |
| `cargo nextest` | `Summary [   0.009s] 2 tests run: 1 passed, 1 failed, 1 skipped`, where `exec failed` and `timed out` count as failed and a flaky test that passed on its retry counts as passed, as nextest's own exit status counts it. A failing test is named from its `FAIL [...]` line, and its panic quoted from under `stderr`, read from the lines of that test's own package (another package's test can end, and print its output, in between under `pnpm --stream`). A test is one binary of one package: a name that two binaries, or one binary of each of two packages, failed in is two failures of one name and is quoted for neither. What its tests printed is theirs wherever nextest puts it: indented (the default), at the margin (`--no-output-indent`, whose headings are `── stdout ──` and `── stderr ──`) or live (`--no-capture`), and what cargo's reader would find inside the run (the `test result:` line of a test binary, the `test x ... FAILED` lines that name tests nextest names already) is not a cargo run of its own: the run is from its `Starting` line, or from the first status line when the tail lost it (a `START [         ]` with a blank duration, which `--no-capture` prints, counts), to its Summary, and cargo's reading is made again from the lines outside it, so a `cargo test` run before it or after it is a run of its own | no test chosen (`0 tests run`), a run cut short with nothing failed (`1/3 tests run`: interrupted, so whatever passed is no pass of the whole), the output of `cargo test`, which cargo's reader reads and nextest's does not |

For each failing test it names, a reader also keeps the lines in which the runner said what was wrong (`wrong`, all thirteen
readers), as the runner printed them, without their indent: at most 6 lines of 200 characters, from the start of the message to
the first line that ends it (the first of a stack, a rule, a numbered line of source, a note, the run's totals or the next
failure's heading), the empty lines skipped. Where a runner prints no message in the place the reader looks, the test is named
with nothing under it: nothing is worked out or guessed. pytest heads a method's details with its class (`TestCheckout.test_locks`)
and a function's with its name alone, so a test is matched to its details by the whole of that, and a name that two tests could be
(the same function in two files, which pytest heads alike) is given none rather than the other test's. Playwright's are found
by the test's whole place, its project, file and position and title (a flaky test of the same title in another file has a heading
too), and ava's by the one account whose title is the test's name or begins it at a word (the name on its `✘` line is the title with
the error's message after it, when it threw): a name that two accounts could be the mark of, as `checkout` that threw "rejects empty
carts" beside a test titled `checkout rejects empty carts`, or one title in two files, is given none; where two failing tests of one
run share a name (a vitest title that two files or two projects failed, a Deno or nextest name that two packages or binaries printed, a name that two runners both reported, such as a vitest `checkout` and a mocha `checkout` of one workspace run), neither is given lines, and nor is a place that two headings give (a test flaky in one command's report and
failing in the next's, when one output holds both: it does not say where one report ends). Go's are the lines under the test's own heading and no other's: without `-v` those below its `--- FAIL:` line, up to the report of a subtest, and with `-v` those above it, under the `=== RUN`, `=== CONT` or `=== NAME` heading that names it, so a test that logged nothing is given neither what its subtests logged nor the report of the test before it. The failing names are one list across
the readers, at most ten, in the order the readers are read (each reader's own in print order, not the order of the whole output), so
a failure of one runner that was printed before ten of another's is counted and may be left out of the list.

pnpm's package prefix (`apps/web test: `) is taken off each line of these seven first, so the runs of a workspace add up.
Mocha prints its counts before its list of failures. The shell's 8 KiB used to push them out of a long list and leave the run
Not confirmed, though it failed; its 64 KiB holds a real run of forty failures (13.9 KB, its counts 12.6 KB from the end), and
a list that runs on past 64 KiB after the counts still leaves the run Not confirmed, never a pass. Playwright's summary,
unittest's verdict, ava's counts, deno's line and nextest's Summary are the last lines, which the end always holds.

The samples are real runs where a runner could be run here, and the files say where it could not. `src/code/__fixtures__/test-output`
holds what vitest 3.2.7, node 26.13's own runner, pytest 8.4.2 and cargo 1.100 printed, and (item 250) what mocha 12.0.3,
Python 3.12.16's unittest, ava 8.6.0, deno 2.9.8 and cargo-nextest 0.9.152 printed, each for the same small project (one test
expects "590.00" and gets "59.00"), run in a scratch folder that reads as `/work/shop` in the files and saved as they came;
`mocha-many-failures.txt` is a mocha run of forty short failures, which the Rust test
`a_mocha_runs_counts_survive_the_tail_though_they_come_before_its_failures` sends whole through the shell's own path for a
command's end. `pytest-same-names-fail.txt` is pytest 8.4.2 on a project in which one method name stands in two classes and
one function name in two files, for the match of details to tests. `deno-flaky.txt` and `deno-retry-fails.txt` are deno 2.9.8 run with
`--retry 1`: a test that passed on its retry beside an ignored one, and a test that failed again. Python 3.12's `NO TESTS RAN` is
`python312-no-tests.txt`, as 3.12.16 printed it. Playwright Test 1.65.1 and
Python 3.9.6's unittest were run on this Mac for the strings in `testRun.test.ts`, and Playwright's source was read for the
order and the words of its summary. Jest and Go are not installed here, so their
files are written from each runner's documented default output. Cypress was not run, since its Electron download is large and it
opens a window: its samples are built from the code that prints them (`packages/server/lib/util/print-run.ts` in
cypress-io/cypress, v16.5.0), and the test says so.

### The pane beside a lane

The canvas's Code board puts a pane beside an open lane: "What to look at", with the chips Diff, Preview, Tests and Files (item 149). The desktop
draws it beside the chat of every lane (`isLaneChat`: a coding session that runs as a chat in the app; not the terminal view of
the same session, and not a Hermes folder chat), initially opened on Diff, then on that lane's last chosen chip (item 167f).
It looks at what the session did and changes nothing; the one
thing it starts is the lane's preview, when the person presses Start.

- **Where it is.** To the right of the chat while the session view holds both: the chat takes `3 1 440px` and the pane
  `3 1 380px`, as the canvas's `.split` lays out its `.pane` and `.side2`, and the pane is no wider than 640px. When the session
  view is narrower than 820px (a narrow window, or the Plans panel open beside one) the pane goes under the chat, as the canvas's
  side pane goes under the page under 920px: a top rule, at most 45% of the window's height, a scroll of its own, so the chat
  keeps its box for typing. The width is the session view's own (a container query), not the window's, since the side menu and
  the Plans panel take theirs first. `e2e/lane-pane.spec.ts` measures both.
- **Width and keys (167f).** Drag the pane's left edge to keep a width for this workspace and project (item 351,
  `src/code/workspaceSizes.ts`; it was one width for the Mac until then, and a project never sized starts from the last width set
  anywhere), between 240 and 880px and fitted to leave
  the chat 360px. Double-click the edge, or press Return with it focused, to restore the automatic width described above
  (and the wider side-by-side Diff below). Left and Right resize it by 16px, Shift by 64px. The vertical edge hides in the
  narrow layout. The lane header's pane button and Command+L show or hide it. Command+Option+D/P/T show Diff, Preview and
  Tests and reveal the pane if hidden; Control replaces Command elsewhere. These four keys and the terminal panel's two
  split keys are settable in Settings > Shortcuts and shown in each action's tooltip. They start no preview or
  agent. Pane keys leave fields, terminals and the code pane their own meaning. The chip is kept separately for every lane;
  width and visibility are shared on this Mac (`code/paneState.ts`). See [Keyboard shortcuts](keys.md).
- **From the lane's row and the palette (item 249).** The Code page's lane row (its more menu) and the command palette's actions
  for the open lane offer Show the Diff, Show the Preview and Show the Tests (`openLaneView` in `code/Lanes.tsx`, the `lane-pane`
  action in `palette/registry.ts`; `docs/paradev-ux.md` adopts them). A press opens the lane and sets its chip as the chip's own
  press and its key do (`setPaneView`), so a hidden pane is shown again; a palette row shows the key the person set for its chip.
  They are offered only where a chip would show something: not for a lane in its own window, whose pane is drawn there (and whose
  row offers Return), and not for a session showing its terminal, which the keys leave alone too, since changing that view would
  restart the agent. They start nothing: no preview, no agent, nothing sent, approved, removed or paid.
- **Diff.** What really changed in the lane's own folder, read from git (item 71; `code/laneFolder.ts`, `code/useLaneFolder.ts`,
  `src-tauri/src/lane_diff.rs`): every file that differs from the commit the lane started from, uncommitted work, files git has
  not seen yet and the lane's own commits included, the file that changed last first. Each is drawn by the timeline's own diff
  view (`DiffView` in `chat/activity/Work.tsx`): the path, its state (new, deleted, "renamed from `old`"; changed has no tag),
  the added and removed counts, the lines in mono, and `maskSecrets` over every line (the shell masks them first, with the
  same `mask_secrets` as every CLI answer, so a key is never shown nor sent to the page). The folder is the truth, so after an
  app restart the pane is not empty, a subagent's edits and an edit by hand show, and a file the agent rewound disappears. The
  chat's events are only the hint to read again (`changeMark`: a step began, ended or got its change, a subagent took a step
  or ended, the turn ended) and the fallback. It is read when the lane opens, on such a hint, and never on a timer, at most
  once a second and never two at once (`folderReader`); a read that fails keeps what was shown. Where the shell cannot read (a
  plain browser, the tests' stand-in host, a folder that is no repository) the pane keeps the old behaviour: the files the
  chat's own steps changed (`changedFiles`, from `Step.diff`, which `tool.diff` events carried; a Rewind to before a turn takes
  its files out), each once, as the total of what the session did to it (item 249, below). The pane's diff has ids of its own
  (`lane-diff-*`) and does not scroll itself into view. "Kit has not changed any file yet." is said only while none is listed.
  - **What the shell reads** (`lane_diff`): only a folder the app made (the check the removal paths use, `own_lane`, plus git
    listing it as a worktree of the recorded repository; a lane started in a subfolder is read at its subfolder too). It only
    reads, through the lane's own `Git` runner (no hook, no file monitor, no prompt, no optional lock) with `--no-ext-diff
    --no-textconv`, so no program the repository names runs to draw a diff; a repository whose own config, or a submodule's,
    names a clean filter is not read at all (see "Git the app runs by itself"), and a submodule is never one of the files nor
    read inside (item 90). A file git ignores never shows, so a `.env` and the agent settings copied in (item 72) do not.
  - **Bounded, and said.** At most 100 files ("and 12 more files"); a file whose diff is over 256 KiB or that is over 2 MiB on
    disk says "Too large to show."; a binary file says it is binary; the diffs together stop at 1 MiB, and the files after that
    are listed with "Not shown: this list is already long."; the whole read stops at 15 seconds the same way. A page draws at
    most 400 lines of a file ("N more lines").
  - **The start.** The commit the lane's branch was made at (its record's `at`), so a base branch that moved does not put its
    changes in the Diff (the Code page's note says it moved). Once the base has been rebased onto or merged into the lane, the
    commit where the lane and the base branch parted stands in, so only the lane's own work shows.
  - **Renames.** Git pairs a deleted and an added file among the tracked ones (its default 50% similarity); a new file git has
    not tracked yet shows as new next to the deleted old one until it is added.
  - **A session in the developer's own folder (item 249).** A session that works in the developer's own folder, not in a lane,
    has the same Diff, read by `folder_diff` and `folder_review` (`useFolderRead` in `code/useLaneFolder.ts`) through the code that
    reads a lane's (`read_at` and `review_at` in `lane_diff.rs`: the same caps, masking and `Git` runner), so there is one
    reader. What differs is the folder and the start. *The folder:* the commands refuse a folder the app made (`a_lane`, which has
    commands and a record of its own; the lane's commands refuse the developer's folder in turn, each tested), and say nothing
    (`None`, not an error) for a folder that is no repository, a bare one, a computer with no git, or a repository with no commit,
    so the pane keeps the chat's events there and does not show an error for ever (and goes back to them when a folder it had read
    stops being one; a read that fails keeps what was shown, as a lane's does; and a review of it that cannot be made says it could not be read and offers Try again, rather than saying it is reading for ever). A repository whose own config names a program
    git would run (item 86) is not read, with the setting named, as for a lane. The read is at the repository's top (`root` in
    the answer), so every path is relative to one folder even when the session works in a subfolder. *The start:* the newest
    commit older than the session (`git rev-list -1 --before=<seconds> HEAD`), so the commits the session made show as a lane's
    own do; when no commit is older (a repository made after the session began) HEAD stands in and only work not committed yet
    shows. That is a guess from commit dates, and a clock set wrong or commits pulled in with older dates move it. The folder is
    the developer's too, so their own uncommitted edits show with the session's: git cannot tell them apart and the app takes no
    snapshot of the folder when a session begins.
  - **A file changed several times (item 249).** Where the pane shows the chat's events, a file changed in several steps, or
    twice in one, is listed once as the total of its changes (`totalOf` in `code/changes.ts`): each change's lines in turn, a bare
    hunk rule between changes that carry no header of their own (so their lines take no number from the change before), and the
    counts as sums, so the counts say what the lines draw. It is the sum of the edits and not git's net difference (a line written
    and written again counts twice): the app does not read the file's text, and where the shell can read the folder it is git
    that says the net. A file the session made and took out again is no change and is left out; one made, taken out and made again
    is the last making; one that was there and is taken out is its removal alone. The lines are bounded at 400, the rest counted
    in "N more lines".
  - **A line opens its file (item 249).** The number of a line is a button, "Open `path` at line N in `editor`", where the shell
    read the folder and an editor was found (`useOpenLine` in `code/PaneDiff.tsx`). It opens the file through `openFileInEditor`,
    so by the Files chip's own path and checks, in the folder the paths are relative to (the lane's worktree, or the repository's
    top for the developer's own folder), at the line the file has now (`openLines` in `chat/activity/diffLayout.ts`): the new
    file's number for a line of context and an added line, never the old one, which moves as lines are added above it; for a
    removed line, which is no longer in the file, the line that follows its run in the same hunk, else the line before it. Side
    by side, the number on the left of a removed line and the number on the right of any other line are the buttons. No button
    for a deleted file, for a line no hunk header placed (a number is never guessed), for the chat's events (their paths name no
    folder), in a commit's section (its numbers are the file's as it was when the commit was made, which later commits and
    uncommitted work may have moved) or with no editor installed. A refusal is said under the list in the app's own words
    (`lane-diff-open-failed`), never the shell's.
- **Files (item 149).** The fourth chip lists the lane's tracked and new files from its own shell runner's
  `git ls-files --cached --others --exclude-standard -z`. Ignored files, metadata under `.git`, missing files and links
  outside are absent. A link inside the lane is shown only when its resolved target is listed too, so an ignored file
  cannot be exposed through a listed link. The list is at most 20,000 input paths, 16 MiB of git output and 15 seconds
  including the checks, and says when cut. A session started in a subfolder reads that subfolder. The page draws the list as
  a tree, 200 rows at a time with Show more (item 255, below); Quick open searches the full bounded list. Refresh reads
  again, as does a lane change event while the Files chip is shown.
  - **Laid out as an editor's (item 352).** The view has two columns (`code/LaneFiles.tsx`, `code/filesplit.css`). The tree
    column on the left is `FILES_TREE_PX` (240) wide and holds, top to bottom, a header of Quick open, Refresh and New file as
    small icon buttons (their names are in `aria-label` and the tooltip, Quick open's with its key), the find field, and the
    tree. While a search's hits are shown they take the tree's place with a Back to files button (Escape does the same), and
    the query stays. The file column holds a row of tabs, then a toolbar of the open file's actions (Open in the editor,
    Rename, Move, Delete, Edit; `FileEditor`), then the file; with no file open it says so in one line. The pure tab rules are
    in `code/tabRules.ts`; the tabs are held by the lane's folder in `fileStore` (`FilesState.tabs`) for the app's session and
    never in storage. A single click on a row or a found line opens a preview tab (its name in italics) that the next single
    click replaces; a double click, a click on the preview tab's name, Quick open and an edit keep it. At most
    `FILES_TABS_MAX` (8) tabs are kept: opening another closes the oldest tab with nothing unsaved, and when every tab has
    unsaved edits nothing closes and the new file opens as a preview beyond the limit. That preview is itself replaced by the next
    single click until an edit keeps it, so the count is over the limit by the tabs the person has edited and left unsaved, and is
    not capped at one over: with eight unsaved tabs, editing a ninth and opening another file makes a tenth. A tab
    with edits not yet saved (the buffer's words differ from the saved ones, or a save is going; `editBuffers.ts`) shows a dot
    that a screen reader hears as words, and `closeFileTab` refuses to close it. Its x saves first when auto save is on and
    otherwise asks: Save and close, Discard changes or Cancel (Escape), with Save focused; a save that fails leaves the tab open
    and says so. A file renamed or moved keeps its tab under the new name; a deleted file's tab goes and the open file moves to
    the tab beside it. A tab's keys are Left, Right, Home and End to move, and Delete to close; Command+W is not offered, as
    `app/keys.ts` leaves it to the system. Below `FILES_FOLD_PX` (560) of the view's own width (measured on the view, not the
    window) the tree folds behind a Files button in the tab row, which opens it over the file column with the focus in it; a
    pick closes it and puts the focus in the file (a single click opens the preview at once and the tree closes `DOUBLE_CLICK_MS`
    (350) later, so a double click still reaches the row and keeps the tab; a double click closes it at once), Escape closes it and
    gives the focus back to the button, and focus moving to anything but the tree or that button closes it. In a wide
    window the lane pane takes its wide width while Files is shown so the two columns fit. The tree's keys and Quick open
    work as in item 255.
  - **The tree and git's marks (item 255).** The page builds folders from the sorted list (`code/fileTree.ts`) and draws
    them as a WAI-ARIA tree (`code/FolderTree.tsx`, styled in `code/filetree.css`): folders first, then files, each by name
    without regard to letter case. A folder opens and shuts by a click, Enter or Space; the arrow keys, Home and End walk the
    rows, with one row in the tab order (Right opens a shut folder and then goes into it, Left shuts an open one and then
    goes up to its parent). The folders that hold a change are open at first, outer ones first and at most 50, and the rest
    are shut. Which folders are open is kept in memory for the lane's folder, never in storage, and opening a file by any
    road (a click, Quick open, a found line, a new, renamed or moved file) opens the folders above it. A row shows a name and
    not a path. A mark is a letter beside the file (M modified, A added, U untracked, C conflict) that a screen reader hears
    as a word; a shut folder wears a dot, and says "Has changes inside", for the strongest mark below it. The marks come in
    the same shell answer as the list, not a command of their own: `lane_files::list` runs `git status --porcelain=v1 -z
    --no-renames --untracked-files=all --ignore-submodules=all` in the lane's folder through the same runner and budget (no
    hook, no optional lock, never into a submodule; the prefix lookup before it takes what is left of the 15 seconds too, so
    a slow status gives the list with the note and never a later answer) and keeps the marks of listed paths only, the strongest where git names
    a path twice (conflict, then modified, then added, then untracked). A path git calls unmerged (`UU`, `AA`, `DD`, `AU`,
    `UA`, `DU`, `UD`) is a conflict and never a plain change. The marks are against HEAD: work the agent already committed
    is not marked, the Diff's All changes shows that. When git cannot say whole and in time (it fails, its output is cut or
    is not NUL-terminated) `marks` is null, and the page says "Git could not say which files changed, so none are marked."
    and marks nothing, never some files only. The 200 rows are rows and not paths, and the open file's row and the row that
    has focus are always drawn (a key that shuts the folder the open file is in leaves that folder with focus, and it may lie
    past the 200); Show more adds 200 to the rows on the screen, so it adds rows even when the open file's row lay past the 200.
  - **Quick open.** Command+P (Ctrl+P elsewhere), settable as `quick-open` in Settings > Shortcuts and shown on the
    key sheet, opens a file list inside the existing palette. It is offered only for the open lane, including while its pane
    is hidden; Return opens the selected file and reveals Files, Esc returns focus. With no query the last successful opens
    lead, kept as at most 100 relative names per lane on this computer (`manut.lane.files.recent`); contents never go into
    storage. Typed queries rank with VS Code's scorer, lifted whole as Paradev ported it with both MIT notices (CREDITS.md).
    The palette draws its first 100 results; typing narrows all listed paths. Older user-assigned chords take precedence
    over the new default. A terminal off macOS keeps Ctrl+P for its program. Where no lane offers its files (none is open,
    or the owner's view, which draws none) the same key opens the command palette as ⌘K does, and a second press closes it
    (item 358); it did nothing there before.
  - **Find in files.** A fixed-string query is given to the same Git runner, never a shell string: `git grep --no-ext-grep
    --no-textconv --no-recurse-submodules --no-color --no-heading --no-break --no-column --no-full-name --untracked --exclude-standard -I -F -z -n -H --threads=1 -e <query> --
    <checked paths>`. `-e` consumes a query beginning with `-`; `--` ends options and revisions before literal pathspecs
    (`GIT_LITERAL_PATHSPECS=1`). In git's syntax `-e -- <query>` would search for `--`, so that is not the argument order.
    NUL-separated filenames and line numbers keep colons and line breaks in names unambiguous. Checked paths are batched
    below the OS argument limit. At most 500 matches and 1 MiB of snippets, from the same 20,000 paths and 15-second budget;
    any cut is said. The shell checks each matching file's whole source, at most 2 MiB: snippets become `••••` when that
    context needs masking or cannot be read whole, including multiline private keys and split provider tokens.
  - **Read only.** A selected file is never written. Text is masked in the shell before it is capped at 256 KiB, with a cut
    notice; Markdown uses the app's Markdown renderer. PNG, JPEG, GIF and WebP are drawn from bounded data URLs, at most
    2 MiB, sniffed by signature; an image whose metadata needs masking is withheld as binary. SVG and HTML are text, not
    executable previews. Other binary files show their name and the reason without their bytes. A cut UTF-8 character is
    omitted rather than turning a large text file into a binary one. The page shows a view and a found line as the shell
    sends them and masks neither again (item 205): the shell's masker (`mask.rs`) reads the package's patterns as
    JavaScript does and runs its table of cases, so a raw key never enters the page. The page masks only what the shell
    never sent: a path the person types is refused when the masker would change it, and the editor's own saved words are
    shown masked, with no hash, as a fresh read would be. The browser host, which stands in for the shell in the browser
    and the end-to-end specs, masks its staged files as the shell does.
  - **Paths and the editor.** Every page path is relative, with no `..`, absolute path, `.git` component, drive prefix or
    backslash. The shell checks both the named path and its canonical target inside the lane and its Git list. On Unix the
    canonical path is then opened one component at a time without following links, starting at the filesystem root, so a
    link swapped into the lane root or any ancestor after validation is refused. On other systems the ordinary file open
    is followed by another real-path check; concurrent reparse-point replacement has not been validated there. Open in
    an editor resolves the person's existing saved choice through `openFileInEditor`, adds these lane checks in
    `lane_file_editor`, then calls item 148's `folder_open::open_in_editor` and its fixed launchers and path check. No new
    editor command or launcher is added. No file or folder mutation is offered here.
- **Review (item 146).** The same Diff, read as a review (`code/PaneDiff.tsx`, `code/paneReview.ts`, `code/diffPrefs.ts`, drawn by
  the same `DiffView`; no new dependency: Paradev draws its diffs with `@pierre/diffs`, which is not used). A bar of three switches
  heads it:
  - **Which changes** (where the shell can read the folder). *All changes* is the list above, as it always was. *Not committed*
    is the folder against HEAD, files git has not seen yet included, under the heading "Not committed yet". *Commits* is one section
    for each of the lane's own commits, newest first (at most 30, then "and N more commits"): its short id, its subject (masked, one
    line) and how many files it changed, its heading a button that opens its files, the newest open and the rest shut. A commit
    whose files git could not list, or that the answer's time did not reach, says so; a merge is not one of the lane's commits, so a
    lane that took its base in by merging does not show the base's work as its own. A session in the developer's own folder has the
    same three (item 249), its commits being those made since the session began (`review_own`). Where the shell cannot read (a plain
    browser, a folder that is no repository) there are no scopes and the list is the chat's events, as before.
  - **Unified or side by side.** Each line is numbered from its hunk's header (old and new beside a line of context, the old alone
    beside a removed line, the new alone beside an added one; a line no header placed has none, never a guess). Side by side puts the
    file before the change on the left and after it on the right, a change's removed and added lines paired one against one, the
    extra lines opposite an empty cell and a line of context on both sides (`chat/activity/diffLayout.ts`). It wraps each side in the
    pane's width, and while it is chosen the pane takes more of the chat's room (up to 880px, only while the column holds both).
  - **The list or one at a time.** One at a time shows one file under Prev, its place ("2 of 7") and Next, which stop at the ends,
    walking the files of the scope in the order they are drawn (a file changed in two commits is two). The place follows the file
    by its path and section when the list is read again and it has moved, and holds its number once it is gone. The file takes the
    height its lines need; the pane scrolls it.
  - Unified or side by side, and the list or one at a time, are kept on this computer (`manut.pane.diff` in `localStorage`), so every
    lane opens as the person left it, after a restart too. The scope is not kept: the pane opens on All changes.
  - **Viewed and folding (item 167h).** Every file header has a Viewed box, with "N of M viewed" above the files of the
    current scope (including files inside shut commits and generated groups). Viewed only marks the version read: it hides no
    lines, sends nothing and changes no file. A mark names the path and a SHA-256 hash of its diff, so a different diff is unmarked;
    the shell's full bounded text is hashed before the page cuts it to 400 lines. Marks live in memory per lane in `diffPrefs.ts`,
    survive closing and reopening that lane during the run, and clear on app reload. Layout preferences keep their existing
    `localStorage` entry; marks are never written there. When the shell supplies only a binary, too-large or omitted note, the mark
    can follow only that note and the text supplied, not file contents the shell did not read.
  - **Collapse all and Expand all** beside the layout switches shut or open the files' bodies while keeping their headers and
    Viewed marks. Each header's arrow opens or shuts that file alone. Expand all also opens generated groups; commit headings
    keep their own disclosure. `pnpm-lock.yaml`, `package-lock.json`, `yarn.lock`, `Cargo.lock`, `*.min.js` and `*.map` are folded
    under one row per section, such as "3 generated files", opened by a press. An existing diff answer carrying `generated: true`
    or `linguist-generated: true` joins that group; no new git call reads attributes. In one-at-a-time mode a selected generated
    file stays behind its own counted row. Binary files keep their existing note. Folding never reads past the shell's caps.
  - **Try again** appears with "The lane's folder could not be read just now." after a failed read, including All changes and a
    failed refresh of an already shown scope. The last successful view stays until a new read succeeds. A press requests one read
    through the same rate-limited reader, and the button waits while that read runs. It adds no polling and no write operation.
  - **What the shell reads for the sections** (`lane_review`, `lane_diff::review`): the same folder through the same runner and the
    same checks as the Diff (a folder the app made, listed by git as a worktree of the recorded repository, in a repository whose own
    config names no program git would run; `--no-ext-diff --no-textconv`; no hook, no file monitor, no prompt, no optional lock; a
    submodule never read), and it only reads. Its caps are shared by every section of one answer: 100 files in all (the work not
    committed first, then the commits newest first; the rest counted), 1 MiB of diff text, a file's diff over 256 KiB "Too large to
    show", 15 seconds, and 30 commits. Every diff and every subject passes `mask_secrets` before it leaves and the page's masker
    again where it is drawn. It is read only while the pane shows Not committed or Commits, by the Diff's own rule (when the lane
    opens and when the chat's events say something changed, at most once a second, never on a timer, never two at once); a read that
    fails keeps what was shown and says it could not read.
  - **A note on selected lines.** Text selected in the Diff's lines and added as a note (item 97's "Add a note", Cmd+Shift+N) is quoted
    as the patch lines they are, with their `+` and `-`, and carries where they are: the file and the line range
    (`chat/activity/diffNote.ts`). The popover says where before it is added, the chip above the box begins with the file's last two
    parts and the lines, and the message goes out with the place as the quote's first line, `src/checkout.tsx:L13-L14`, Paradev's
    form for a comment on lines (`formatAgentPromptWithFileContext`). Deleted lines are numbered as the file was before the change
    and say so, a range across deleted and added lines is the new file's numbers and says so. In the side by side layout a selection
    takes the side it began on, so the two sides' words are never mixed. A selection that begins in one file and ends in another,
    or that is not in the Diff's lines, is a note on text as before. Nothing is sent by adding it: the chip waits above the box,
    kept like any chip, and the person sends it as any message; where Paradev's comment goes to an agent at once, this never does.
- **Ahead and behind.** Each lane row with a branch of its own says, under its line, how far the branch is from its remote
  (`code/LaneSync.tsx`, `code/laneRemote.ts`, `src-tauri/src/lane_remote.rs`): "2 ahead of origin/kit/x", "5 behind", "2 ahead and 1
  behind", "Level with", or for a branch no remote has "3 not pushed yet" (and nothing for one with none, or in a repository with no
  remote). The remote branch is the upstream when git has one set, else the branch of the same name on `origin`, which a push leaves
  behind as a remote-tracking branch without setting an upstream. It counts what git already holds, at most 1,000 commits each way
  (shown `999+`), and fetches nothing, so "behind" is as of the last fetch or push (the row's tooltip says so). It also runs
  `rev-parse` (for HEAD), `ls-files --stage -z`, and `status --porcelain=v1 -z` under the same 10 s `LIMIT` and `MAX_OUT` cap
  (re-reading HEAD afterwards so a mid-read commit fails closed to `clean: None`), returning only counts, the branch name, the
  commit hash, and a cleanliness flag. It is read when the row appears, when the window is looked at again, when the lane's state
  changes and once a minute, as the main-moved note is, and never two at once, through the same runner and checks as the Diff; a
  failed read keeps what was shown.
- **Preview.** The lane's project run with its own dev server in the lane's own folder (`LanePreview.tsx`; see
  [The preview of a lane](#the-preview-of-a-lane)): the command named first with Start, its state as it runs, its page in a frame
  that fills the view while it runs ([The page in the pane](#the-page-in-the-pane)), the names of the
  secrets it runs on samples, and under it the Sample rows of the secrets Kit's changed code reads (`needsOfChat`, drawn by
  `PreviewSampleView` as on the Code page, without the band that the chip names), each with Add, which says the vault comes
  later. A session that works in the developer's own folder gets no Start.
- **Tests.** What the lane keeps (`laneTests`): the last run that finished, in the lane's own words (`resultLine`, the row's
  line too, though a Checked row's line says what Kit did: "14 tests passed." here, "Edited 3 files and ran 14 tests." there;
  or "1 of 14 tests failed. Nothing is live." with the failing tests' names, a few, and how many more, and under each name the
  lines in which the runner said what was wrong, as it printed them in a box of their own (`lane-tests-wrong`); or Not confirmed
  with the reason in words: the agent handed on no output, the output has no summary the app can read, it says no test ran, it
  reported errors beside the tests or stopped before every test ran, the command ended in an error); when it finished; the
  command that ran it (`$ pnpm test`: one line, keys hidden, cut at 160 characters); under a fold, "The end of what the run
  printed" (`lane-tests-output`, closed to begin with, and left as the person left it from one run to the next), the board's
  sample output (`PASS tests/checkout.test.ts`) as the lane kept it (`keptOutput`: any key hidden, each line cut at 400
  characters, the last 12,000 characters); a line when a file changed since ("so the result is of older code"), with the result
  still shown; and any run in progress, with its command, above the last result. A rewound turn takes the result away, its
  output with it. A test can print anything, so what is drawn of the output is what the lane kept after the masker, never the raw
  output, and the masker knows the shapes of keys, not a password in plain words (see [Left for later](#left-for-later)).
- **Not drawn.** The board's last line ("A shop owner sees only the note on the left. A developer gets the diff, the preview and
  the tests.") says what the owner's own view is, which the app does not have (the row above says Lacks), so it is not drawn.
- **What it does not know.** A lane's events are of this run: after a restart the lane starts again, and the pane with it, unless
  the terminal helper kept the lane (item 267): its replay brings the events back, the last test run with them, and Tests says that
  run finished before the lane was taken up again, since the replay keeps no time (a replayed turn's end leaves the finish time
  unknown, so the row shows the last message's time). The same holds after a reconnect in the same run. A lane whose history
  passed the helper's 16 MiB limit is replayed without its history: it runs without history, and its Tests pane has no restored run.
  After the agent's own rewind of the last message (not Rewind), the chat drops that turn and its files stay where they were,
  so the list holds what the chat still holds. A subagent's own edits come as `subagent` events, not `tool.diff`, and are not
  listed.

The words are in en, ko, ja and zh (the review's, item 146, in English first, copied into the other three). `LanePane.test.tsx`
draws each view and the chips from props, the preview's states among them, and the review's scopes, layouts, one file at a time and
sections; `diffLayout.test.ts` holds the numbering and the side by side pairing, `diffNote.test.ts` and `carry.test.ts` the note's
file and lines, `paneReview.test.ts` the scopes, Prev and Next and the kept choices, `laneRemote.test.ts` and `LaneSync.test.tsx`
the row's line, `changes.test.ts` drives the chat's own reducer through a rewind, `Work.test.tsx` holds the diff view's ids and its
scroll, `lane_diff.rs` and `lane_remote.rs` hold the shell's reads against real git, and `e2e/lane-pane.spec.ts` and
`e2e/lane-review.spec.ts` walk the pane in a browser, the review's with the shell's answers staged (`e2e/preview-run.spec.ts` the
preview's run). Item 167h adds `viewedDiff.test.ts` for version keys, lane isolation, counts and generated classification,
`useLaneFolder.test.ts` for deferred retry reads and retained results, and the Viewed/folding cases in `LanePane.test.tsx`.
`e2e/lane-review-viewed.spec.ts` stages two files, marks both and changes one through the stand-in to clear its mark and drop
its count; it was written without a local browser run, for CI after the lead commits.

### The lane's top bar

Item 167e (`docs/paradev-ux.md`, "Review"): the canvas's Code board draws the lane's top bar with its branch, its state and one dark
button. The desktop draws them in the session's header while a lane's chat is open (`code/LaneStep.tsx`; the header itself is
`sessions/SessionView.tsx`'s, as for every session), with Paradev's one-face ship control as the idea: one button that names the step
the branch is at. Its `ShipControl.tsx` was read at `b0b0cdc6` and none of its presses taken: Paradev commits, pushes and opens a
pull request on a press, and Manut AI asks first.

- **The branch and the state.** After the header's own words (Ready, Working, Needs you), the lane's branch as a mono tag with where
  it was made as its tooltip, and the lane's state as the band's row says it (`laneRowOf`, `laneTag`): Checked, Tests failed, Not
  confirmed, Not run yet or Reverted, with the row's line as its tooltip. Working, Needs you and an ending are the header's own words
  already, so no tag repeats them.
- **The one button.** Put up for review while the branch has no open pull request; Merge once its request is open and not a draft.
  Beside it, before it, the request's number (`#12`, which opens Tasks › Pull requests with the request selected, as the chat's own
  link does) and its state in the words a row of Tasks › Pull requests says it: its checks (`Checks passed`, `1 running`,
  `1 failing`, `No checks`, coloured as Tasks colours them), its review (`Review needed`, `Changes asked`, `Approved`) and
  `Conflicts with its base`. A draft says Draft and offers no button, as the row's Merge never did; once the host said the request
  merged (`mergedFor`, item 94) the bar says `Pull request merged` and offers none. Which button, if any, is decided by one function,
  `nextStep`. A lane with no folder of its own (one in the developer's folder) has no step, as before.
- **A press opens item 75's very steps.** The draft (its words from the lane's commits) or the method, in a panel under the header at
  its right, above the chat and the pane, which keep their place under it; then Ask; then the one ask through approval-core, settled
  once (`code/reviewAsk.ts`). The steps are `ReviewFlow` (`code/Review.tsx`), which the panel under a lane's row on the Code page
  walks too, so the words and the settling are the same. A press asks the shell for nothing that writes and answers no ask, and a
  second press while a step is open starts nothing over (`pressStep`). The panel shows what the last answer did until the next press,
  and leaving the lane takes a waiting ask back.
- **What is not there, on purpose.** No Commit button (commits are Kit's, through the dial), no Push of its own, no merge or request
  made by a press alone, and no Discard in the Diff: Rewind and Bring it back are the ways back. The pane beside the lane starts with
  its chips, as the board's does: its quiet link went (the row's under a lane on the Code page stays).
- **Where the request's state comes from.** The same cache the lane's row reads (`tasks/pulls.ts`), now read with the Pull requests
  list's own call (`pulls_board`, item 100), which carries each request's review and whether it conflicts beside its checks; one
  call for the repository, at most every five minutes and never on a timer, as before, and GitHub answers an unchanged list without
  counting it. A request the app noted itself as it opened it says no checks until the next read.
- **How the header gives way.** A lane's header gives way one item after another: the path first, then the branch (to a few letters),
  then the request's state (to its number), then the title (to its ellipsis); the state tag and the button never do. Flex shares a
  shortfall by factor and size, so the factors are far apart enough that a word is never cut while the path has room
  (`code/lanestep.css`).

`LaneStep.test.tsx` holds the button for each branch state (no request, checks running, passing, failing, review asked, merged,
draft), the request's words, that no state offers a Commit, a Push or a Discard, and the flow from a press to the settle (with
stand-ins and with the app's stand-in shell itself), mutation-checked; `e2e/lane-next-step.spec.ts` walks both buttons in a browser
with pictures in dark and light.

### Project commands for a lane (item 145)

A new lane, a helper lane included, reads the project's own `.manut/lane.json`, else `.paradev/config.json`, else
`.superset/config.json`, in the shell (`src-tauri/src/lane_scripts.rs`). The first existing file wins as a whole. It may
contain only `setup`, `teardown` and `run`, each a list of strings. Missing lists are empty. A file over 64 KiB, a list over
20 commands, a command over 2,000 Unicode characters, a control character other than tab, an unknown field, a repeated
field, invalid JSON or UTF-8, a link or a non-file refuses the whole source. There is no fallback past an unreadable file.
The lane says so once, and nothing from that file runs. No home-folder override, `config.local.json`, `cwd` field or
implicit `.sh` file is read. Paradev's [Project Lifecycle Scripts](https://github.com/paradevai/paradev/blob/c22acdd92481294aa322b6e56c5c46b980790626/apps/docs/content/docs/setup-teardown-scripts.mdx)
was read for compatibility; its automatic execution and overrides are deliberately not adopted.

- **Setup.** Before a new lane's agent starts, a card shows every command in order, whole, with the app's secret masker
  and invisible-character marks. Allow keeps the SHA-256 of that exact ordered string list for that project and that
  kind of list on this Mac, in `~/.manut/lane-script-allow.json`, written atomically for this account only. The shell
  rereads the source both at Allow and before starting; a changed list runs nothing. Like item 91's workflow allowance,
  allowing a replacement replaces the previous digest. JSON whitespace and changes to another list do not change the
  list allowed. Kit's dial never answers this card. Not now runs nothing, takes its card away and starts the lane as before. Matching allowed
  setup runs without another question. A failure stops the sequence and is shown; the lane still starts. Setup has a
  ten-minute limit so an unattended install cannot hold the lane indefinitely. A workflow's lane that the clock starts
  (item 114) asks the same card and waits for it, as a run waits at any ask (item 77b): nothing runs for it without Allow
  or that exact list allowed before.
- **Its terminal.** Setup and teardown run through the existing PTY session manager, in the lane's working folder, using
  `/bin/sh` without login or interactive startup files. Commands are passed as positional arguments to a fixed sequential
  wrapper; no command text is interpolated into the wrapper. The next command runs only after the previous exits zero.
  The card keeps the result and the terminal's last 64 KiB of output, masked, after completion; the Terminal panel's own tabs
  start only the person's login shell, so they do not show it. Closing a waiting setup
  card with Not now, or closing its lane, starts no command; a new lane that gets the folder name of a closed one asks
  again, since what was withdrawn and what was said about an unreadable file belong to the lane, not to the path. An executing list holds the same lane lock as removal and
  landing, so its folder cannot disappear while it runs. A removal asks before it takes any lock, and while a list runs
  it answers at once that the folder cannot go yet (`lane_scripts_running`) rather than waiting behind the lock, which
  would hold the one lock every new lane needs: a deleted chat's folder stays among the kept ones, and a merged-lane
  clean-up keeps it with the reason `scripts`.
- **Teardown.** Every removal path passes the shell's guard, including a deleted chat and merged-lane clean-up. After
  the existing checks for lost files pass, an unanswered teardown keeps the folder while its card is shown. Allow runs
  the exact list; an existing allowance does the same without another question. Skip and remove the folder runs no
  teardown. Completion or Skip gives that lane one removal receipt for the current digest; a changed list needs another
  answer. The whole teardown has two minutes, including terminal shutdown. A nonzero exit, inability to start or timeout
  is shown and removal continues through its existing checks. Commands cannot remove extra files by widening that
  removal approval. Skip takes its card away; a result (finished, failed or timed out) stays visible, after the lane closes too,
  until the person closes it. The merged-lane clean-up (Settings › Worktrees) keeps a
  folder whose teardown nobody has answered, with the reason `scripts`, and the page then asks the card for each such lane
  in turn; a lane whose commands still run, or whose answer did not settle, stays kept for them.
- **Run.** A nonempty `run` replaces the preview command. Preview shows the whole masked list before its existing Start.
  Start uses the same exact-list card and allowance, independently of setup and teardown. A list changed since it was
  shown is shown again without starting it. A list already allowed starts with no card of its own, since the preview showed
  its commands whole, and an answered Run card goes away: the preview says what runs and how it ends. The preview uses its existing process group, sample-secret environment,
  output, local-address detection and Stop. An absent or empty Run list keeps the `package.json` preview; an unreadable
  configuration starts neither path.
- **Variables.** Every list gets `MANUT_ROOT_PATH` (the recorded developer project folder), `MANUT_LANE_NAME` (the lane's
  branch) and `MANUT_LANE_PATH` (its working folder). The same values reach `PARADEV_ROOT_PATH`, `PARADEV_WORKSPACE_NAME`,
  `PARADEV_WORKSPACE_PATH`, `SUPERSET_ROOT_PATH`, `SUPERSET_WORKSPACE_NAME` and `SUPERSET_WORKSPACE_PATH`. The app copies no
  developer `.env`; a command that copies one must appear whole on the card.
- **Agents.** The shell checks visible known agent launches, including paths, shell operators, common wrappers and
  escaped executable names. pi and OmO reuse `sessions::NO_ASKS`; options of other built-in and ACP agents reuse
  Providers' `check_args`, independently for each option so a prompt cannot hide a later refused flag. A refused list
  says which agent and offers no Allow. This conservatively rejects options Providers does not accept; it does not
  interpret programs a script might launch, shell aliases or computed command names. Those scripts are the exact code
  the person chose to allow, not a claim that arbitrary shell code has been proved safe. What an allowed command itself runs,
  such as a package's own script in the lane's folder, is not pinned by the list's text.

The cards live over the current page (`code/LaneScriptCards.tsx`) so an unanswered setup, or teardown after closing a
chat, stays reachable. The shell owns the authoritative hash and agent checks; the browser host records every stand-in
start for desktop and CI browser tests. Words are English in all four area dictionaries, as the owner's 27 Nov rule
requires. No snapshot directory exists in this checkout.

### The preview of a lane

The canvas's Code board has a Preview beside an open lane. The desktop runs the lane's project with its own dev server, in the
lane's own folder, says where it runs, and Open hands that address to the person's browser (`src-tauri/src/preview.rs`,
`code/previewRun.ts`, `code/previewStore.ts`, `code/previewHost.ts`, `code/LanePreview.tsx`).

- **Only in a lane's own folder.** A folder two names or more below `~/.manut/lanes`, read after every link is followed. A session
  that works in the developer's own folder gets no Start, and its Preview says why: that folder can hold a real `.env.local`, and
  a lane's worktree has none, since git ignores it and nothing ignored comes into a lane.
- **The command, named first.** Each time Preview is looked at, the shell reads the lane folder's `package.json`, the names at its
  root and its `.env.example` (`preview_read`: a link is never followed, and a `package.json` over 512 KiB reads as unreadable).
  `@manut/preview-command` chooses: `dev`, `start`, `preview` or `serve`, the first that is there and does not look like it
  publishes (nor does its pre or post script), run by the manager the `packageManager` field or the lockfile names. The view
  shows it as `$ pnpm run dev` with Start, or says in words why there is none: no package.json, one that cannot be read, no such
  script, or scripts that look like they publish or deploy.
- **Start.** The folder is read again and the command chosen from what it holds now. The shell (`preview_start`) runs it only when
  it is one of the sixteen commands the package can choose, as a list of words with no shell, with the manager found where a
  chat's agent is found, and only while package.json is still the text the page chose from; otherwise `changed`, and the view
  shows the command it would run now. One preview per lane.
- **What it runs with.** An environment that starts empty. From the app's own: `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`,
  `LANG` (`en_US.UTF-8` when the app has none, as a chat gets it) and the `LC_*` categories; `PATH` as a chat gets it (the
  manager's folder first); `TERM=dumb`, since the output goes to a pipe read as plain lines. Then each secret the preview knows
  of, set explicitly so that it wins over a `.env` file the framework loads (`previewSecrets`): each name Kit's changes read
  through `previewEnv` (a sample, unless the owner added that very secret, which nothing can do yet), each variable
  `.env.example` marks as a secret by its own rule with `sampleEnv`'s fake value, and each `.env.example` name that says what kind
  of secret it is through `previewEnv` too, so a shop ID is all zeros whatever its line wrote. Its other variables (`PORT`) are
  left to the project. Nothing else of the app's environment reaches it. The view names the secrets that run on samples; no
  value is ever on the page.
- **Its states.** Starting, until it prints an address of this computer (`@manut/dev-url`), its own listening port is discovered
  while it has printed no address at all (item 155), or for a minute. A printed address the app refuses blocks listener fallback
  for that run, even after its line leaves the output tail. Running at that
  address, with Open and Stop. After a minute with no address: that it runs but has printed no address the app can open, with
  its last lines and Stop (an address printed later still counts). Stopping, then Stopped. Ended by itself, with its exit code
  and its last six lines, each through the app's masker. Could not start, with why in words: not a lane's folder, a command or a
  secret's name the shell will not take, package.json changed, a preview already running, the manager not installed, Windows.
  Start again after any end.
- **Its lines.** stdout and stderr go to the page as they come, every 50 ms and at most 500 at once, a line cut at 4 KiB, a progress
  line read as what shows last; across a webview reload the shell keeps only a bounded in-memory ring of the last 200 lines and
  up to 4 early URL-bearing lines (never on disk or in a log) so the reloaded page recovers the preview's address and tail. The
  page keeps the last 200 lines, in memory only, with a terminal's escapes taken out.
- **Open in browser.** `preview_open` takes only `http` or `https`, then `localhost`, `127.0.0.1` or `[::1]`, a port or none, and a
  closing `/` with nothing after it (`loopback_url`), and hands it to the system opener. The same address is what the pane draws
  while the preview runs ([The page in the pane](#the-page-in-the-pane)).
- **Stop, reload adoption, and the other ends (item 269b).** Stop hangs up the preview's process group, as a chat's close does,
  and kills what still runs 1.5 seconds later. The Rust shell (`Shell.previews`) owns every preview process while the app runs:
  on a main webview reload, `detach_pages` drops the old page's channel while keeping live previews running, the reloaded page
  passes its restored lanes' folders to `preview_close_all(keep)` (reaping orphans whose lane closed or whose worktree vanished,
  and stopping every preview when `keep` is empty; either request takes its reset ticket when it is dispatched, so one queued before a reload stops nothing once a newer reset exists, and a start dispatched before a reload is stopped and refused as `reloaded` rather than holding the old page's channel), and `adoptPreviews` reattaches live or detached-exited previews via
  `preview_list` and `preview_adopt` (refusing stale reloads, double adoption, and missing worktrees, and stopping any preview
  whose lane closed mid-adopt). A preview also stops when its lane's session closes and when the app quits (`RunEvent::Exit`),
  so no dev server runs unseen after quit and no script auto-starts on relaunch without a click; a start the shell answers after
  its lane closed is stopped at once. When its program ends by itself, what it started goes with it.
- **A lane running in its own terminal (item 269b).** When a lane shows its terminal view (`TerminalPreviewPane.tsx`,
  `termPreviewPane.ts`), the developer's header shows a Preview toggle button that opens a resizable Preview pane beside the
  terminal (or beneath it under 820px), reusing `LanePreviewView`, `PreviewSampleFor`, `previewStore.ts`, and the same
  localhost-only sandboxed frame and sample-secret rules without a chat composer; a preview started in chat stays live and visible
  when switching to terminal view and back, and in the owner's view the header keeps `OwnerPreview` with Stop while a preview runs.
- **What keeps running** lists each preview, tagged Preview and named by its lane, with the ports of everything it started; its Stop
  is the preview's own, so the pane says Stopped.
- **Where.** macOS and Linux. On Windows the view says the preview runs on macOS and Linux for now.
- **In a browser.** No shell, so a fake preview (`MockPreviewHost`) prints a dev server's lines and its address and lists itself
  with what keeps running; `window.__manutMockPreview` says what a folder holds, how the run goes and the address it prints (`url`,
  Vite's `http://localhost:5173/` unless given), and `window.__manutPreviewCalls` records each call. A test can instead stand in for
  the shell's four preview commands (`window.__manutPreviewShell`, a stubbed shell, read only outside the desktop app): the page
  then runs the desktop's own host, `TauriPreviewHost`, against it. `e2e/preview-run.spec.ts` walks it in light, dark and narrow
  and in ko, ja and zh.

The tests: `preview.rs` (the environment, the sixteen commands, the folder, the address Open takes, and real runs with a stand-in
manager: its words, its folder, its environment, Stop ending its whole group, an end by itself, `changed`, `running`),
`running.rs` (a preview's row), and `previewRun.test.ts`, `previewStore.test.ts`, `previewHost.test.ts`, `LanePane.test.tsx` and
`RunningPanel.test.tsx` on the page.

### The page in the pane

The board draws the preview's page in a box under the chips (`New Year gift set`, the QR code, `฿590`). While a lane's preview runs
at an address, the desktop draws the page at that address in a frame that fills the rest of the view, under the preview's box,
whose buttons are then Reload, Open in browser and Stop (`LanePreview.tsx`, `PageFrame`; `previewFrame.ts`). Under the frame one
line says what does not open in it. The frame goes the moment the run is no longer Running: Stop pressed, stopped, ended, its
session closed.

- **Which address.** Only the one its own lane's preview printed and runs at, as `@manut/dev-url` read it, or a loopback address the shell derived from that preview's own listener when it printed none (item 155), and only when it passes
  the rule Open keeps in the shell (`loopbackUrl` on the page, `loopback_url` in preview.rs, one table for both:
  `code/__fixtures__/loopback.json`). Then only on `localhost`, the one host the CSP names; never the app page's own origin (in a
  debug build the dev server is the app's page to Tauri, so a frame there would be the app, with its origin); and never on Windows.
  Otherwise the box says why in words and keeps Open in browser: `[::1]` ("The app shows a page inside it only at localhost"), the
  app's own address, Windows, or an address that is not this computer's (which `@manut/dev-url` never answers; the page looks again).
- **Reload** makes the frame again at the preview's address: the page is another origin's, so the app cannot ask it to reload
  itself, and a page the frame moved to inside the dev server is left for the preview's first page.
- **The sandbox:** `allow-scripts allow-same-origin allow-forms`, and `referrerpolicy="no-referrer"`. Scripts, since a dev server's
  page is a script app. Its own origin, which its module scripts, its reload socket and its storage need (an opaque origin fails a
  dev server's own CORS and WebSocket checks), and which is never the app's, so it reaches nothing of the app's. Forms, so a form
  posts to its own server. Nothing else: no top navigation of any kind, so it cannot move the app's window; no pop-ups; no dialogs
  over the app; no downloads, pointer lock, presentation, orientation lock or storage-access prompt. The page keeps its own white
  canvas in both themes, as a browser tab shows a page that sets no background.
- **The CSP.** `frame-src` is `http://localhost:* https://localhost:*` in both `csp` and `devCsp`; every other directive is as it was
  (`previewFrame.test.ts` pins them). WebKit applies the embedding page's `frame-src` to every navigation of a frame, not only its
  first address (`PolicyChecker::checkNavigationPolicy`), so a link in the page to another site, and the app's own
  `tauri://localhost` pages, never load in it. A CSP source cannot name `[::1]`: WebKit refuses the frame even with
  `http://[::1]:*` written (its host grammar takes letters, digits and `-` only), hence Open in browser there. An `https` dev
  server shows only when its certificate is one the system trusts.
- **The shell looks again.** The app's window has a navigation hook (lib.rs `app_window_guard`, the main window only; the
  outpost's window keeps its own): it lets the window and its frames load only the app's own pages, `about:blank`, `about:srcdoc`
  and pages on an address of this computer by `loopback_url`'s rule with any path (`app_window_may_load`), and cancels anything
  else. wry asks it about every frame's navigation as well as the window's, with only the address, so it is a second check of what
  the frame loads, whatever the CSP says, and it also keeps anything from taking the window to another site. It cannot tell the
  frame from the window, so it lets both load loopback pages and the app's own pages: the sandbox keeps the frame from moving the
  window, and the CSP keeps the app's pages out of the frame.
- **The window told from the frame (items 269 and 269b).** On macOS each of the two app windows gets a delegate in front of wry's
  as its webview is made (`frame_hook.rs`, the outpost's navigation delegate lifted out so both use it; lib.rs `app_window_guard`'s
  `on_webview_ready`). It reads WebKit's navigation action, which names the frame a navigation is for, and asks
  `app_window_may_load_for`: the window loads only the app's own pages, `about:blank` and, in a debug build, the dev server that
  serves them (its origin as Tauri's config names it at run time); a frame loads only `about:blank`, `about:srcdoc` and loopback
  pages by `loopback_url`'s rule with any path, never the app's own pages nor, in a debug build, the dev server's origin. It cancels
  what that refuses and hands the rest to wry's delegate, which still asks the one rule above, so a navigation goes ahead only when
  both allow it. On Linux (item 269b), `frame_hook::install` connects to WebKitGTK's `decide-policy` signal: wry's navigation
  handler blocks external sites before any request leaves, and our handler checks `ResponsePolicyDecision::is_main_frame_main_resource`
  (checking both request and redirected response URIs) to enforce `app_window_may_load_for` before any document commits to the main
  window or a subframe, while also guarding `NewWindowAction` and closing wry's fall-through on navigation actions without a URI. On
  Windows the hook is not put in place and wry's hook alone judges, as before.
- **No way into the app.** Tauri (2.12.5) puts its scripts, the invoke key among them, in the main frame only on macOS and Linux
  (WKWebView's and WebKitGTK's main-frame user scripts), so the frame has no `__TAURI_INTERNALS__`. It can still reach wry's `ipc`
  message handler and the `ipc://` scheme, and both reach Tauri, which drops a call without the key unanswered; a call with the key
  from the frame's origin is refused by Tauri's check, since no capability names a remote page (`src-tauri/src/outpost/mod.rs`'s test keeps it so, and lib.rs's sends every command from a preview's origin). Tauri
  lets one command skip that check for any page with the key (`plugin:__TAURI_CHANNEL__|fetch`, a channel's data), which is why
  the frame stays off on Windows: WebView2 puts every script in every frame. The app accepts only Design selection messages from the current preview frame, as described below (item 156).
- **macOS versions.** Drawn on every macOS the app supports, with no version gate. Checked on this Mac (macOS 27.2.1, Safari 27.2's
  WebKit) with a scratch Tauri program on the app's Tauri, CSP and sandbox, page served from `tauri://localhost`: the frame draws;
  it has no `__TAURI_INTERNALS__`; a guessed key and the real key (handed over by the scratch, which a frame can never get) both
  run nothing; a pop-up gives `null`; the top frame throws `SecurityError`; a link to another site is refused by the CSP alone and,
  with the CSP opened wide, by the shell's hook alone, and loads only when both are off; the frame cannot load `tauri://localhost`;
  `[::1]` is refused even when named. Not run on macOS 11, which this Mac cannot be. For it, WebKit's source of late 2020 shows
  that mixed content is checked only for an `https` page (`MixedContentChecker`: "We only care about HTTPS security origins"), so
  a `tauri:` page may frame `http://localhost`, and that `frame-src` is checked for every navigation of a frame
  (`PolicyChecker`); the sandbox, main-frame-only user scripts and the navigation delegate the shell's hook hears are all older
  than macOS 11. Apple's transport security does not apply to `localhost`.
- **In a browser.** The fake preview prints the address a spec gives it (`__manutMockPreview.url`), and a stubbed shell can stand in
  for the shell (`__manutPreviewShell`); `e2e/preview-frame.spec.ts` answers that address itself (`page.route`, as
  `outpost-scripts.ts` serves its pages) and serves the app's page with the app's own `frame-src`, then walks the frame drawn, its
  sandbox, the top navigation, the pop-up and the other site refused, its own pages and form working, Reload, Open in browser, the
  frame going on Stop and on the session closing, another computer's address and `[::1]` never framed, the stubbed shell, and light,
  dark, narrow, ko, ja and zh. `e2e/preview-frame-webkit.spec.ts` runs all but the layout walks in WebKit on a Mac.

The tests: `previewFrame.test.ts` (the shared table, which address is framed and why not, the sandbox's tokens, the CSP),
`LanePane.test.tsx` (the frame in each state, Reload, the words why, the four languages), `previewHost.test.ts` (the mock's address,
the stubbed shell, and that only a plain browser reads it), `preview.rs` (the shared table, what the app's window may load, and
what the window and a frame each may load, never more than the one rule lets through), and lib.rs's tests: every command the page
may call, and twelve plugin commands, sent through Tauri's own check from a preview's origin are refused and none runs, in Tauri's
mock runtime with the app's own capabilities (`tauri`'s `test` feature, for tests only), the window's hook refuses another site in
the main window and leaves the outpost's to its own, and the frame hook's decision tells the window from its frames. That the
delegate is really asked with the frame is not tested in a test: the mock runtime has no WKWebView (see the item 269 pull request).

### Where a lane works

Each lane works in a folder of its own: a git worktree of the developer's repository, on the lane's own branch, made from the
branch the developer's folder is on (`src-tauri/src/lane.rs`, planned in `code/laneBranch.ts`). The lane's chat session runs
its agent there, and everything that reads a lane reads it there: Kit's dial, the test runs, Rewind and Bring it back, the
main-moved note and what keeps running (`workDir` in `code/laneBranch.ts`). Several lanes work at once, none touching
another's files or the developer's folder.

- **An existing branch (item 147).** From a branch and Make again check out the selected local branch itself: commits made
  in the lane land on that branch. A branch already checked out in the developer's folder or any other worktree gets a new
  branch named with the lane's usual prefix and first-message words, made from the selected tip; the lane says which branch
  it uses and why. A remote branch gets a same-named local branch tracking it, made without its upstream and given it once
  the lane is made (`lane.rs` `follow`, item 235): a try git refuses has its branch taken back by its ref alone, which would
  leave an upstream behind for a later branch of that name, and a lane whose upstream cannot be set is taken back as one whose
  checkout failed. git writes the upstream's settings one at a time and stops at one whose lock another git holds, so a try
  that fails, or that git does not finish within 20 seconds, puts back each setting that is the try's own as it was before
  (`put_back_upstream`, CodeRabbit on #280): one that holds just what the try writes, or a `merge` git removed to write it
  again. git removes the try's value only while the setting still holds it, comparing as it writes under its own lock of the
  config file, so a value another writer puts there meanwhile is left as it is; a value the setting held before is then given
  back (`--add`). When git will not write one back, the lane's error says so. An existing local branch is never reset or
  repointed: if it differs from the selected remote or tracks another ref, the start refuses with `branch_exists`. A busy
  local branch can instead be copied from the selected remote tip. Branch names are checked with git's
  `check-ref-format --branch`, with leading `-` and revision shorthand refused. New records use version 2 to accept these
  branch names; version 1 records keep their old validation. Counts and removal use qualified branch refs so a name such as
  `@` cannot hide commits by resolving as HEAD. With `unattended`, item 114's config checks and item 118's empty worktree,
  second config read and guarded checkout apply to every starting point. A rollback that undoes a failed checkout preserves
  a branch that existed before it.
- **Where the folders live.** `~/.manut/lanes/<project>/<words>`, or `<chosen folder>/<project>/<words>` when the person chose
  a folder in Settings › Worktrees (last bullet of this list): never inside the developer's folder or its `.git`. `<project>` is the repository folder's name as one plain word, `<words>` the branch's words after
  `kit/` (`kit/promptpay-qr` works in `~/.manut/lanes/web-app/promptpay-qr`), with `-2`, `-3` … when that name is on disk
  already. A session started in a folder inside the repository (`apps/web`) works in the same folder inside its worktree.
  The folders the app makes there are for this account only. git keeps its own note of each worktree in the repository
  (`.git/worktrees/<name>`), as it does for any.
- **Which are the app's.** Beside each folder the app makes, a record of it (`<words>.json`), written as a new file before
  git is asked: the folder, the repository, the developer's folder, the branch, the branch it was made from and the commit.
  The record always stays under `~/.manut/lanes`, which only the app writes, even for a lane made under a chosen folder: its
  `worktree` is then the chosen folder's, with the same last name as the record. Only a folder with such a record that git
  still lists as a linked worktree of the recorded repository (never the repository's own, first one) is ever removed; a
  record that names a folder with another last name, a relative path or one with `..` in it is no record. The app never
  runs `git worktree prune`, and `--force` only ever reaches a folder it made, after the person's yes. Nothing is written
  through a link: a link where a lanes' folder or a record would go is refused or passed over.
- **What comes along.** The committed tree only. The developer's uncommitted changes stay in their folder, and nothing git
  ignores (`node_modules`, build output, `.env`) is copied or linked: a link would let the lane's install write into the
  developer's folder, and a copy could be of other versions than the lane's lock file says. One named exception (item 72,
  `src-tauri/src/lane_config.rs`): the project's own agent settings that git does not hold, so the agent in the lane has the
  same MCP servers, skills, commands and local settings as in the project. See [MCP servers and skills](#mcp-servers-and-skills).
  Since item 257 that is every agent's that keeps them in the project, not only Claude Code's and Codex's: Gemini CLI's
  (`GEMINI.md`, `.gemini/settings.json`, `.gemini/commands`, `.gemini/skills`) and OpenCode's (`opencode.json(c)`,
  `.opencode/opencode.json(c)`, `.opencode/skills`, `.opencode/commands`, `.opencode/agents`), each where its own
  documentation names it. OpenCode's plugins and tools stay (programs whose packages a lane does not have), and so does
  `.gemini/.env`, as every `.env` does. A copy gives the agent in the lane nothing it would not have in the developer's
  folder: it is held at the agent's start as the developer's own file is (OpenCode's `OPENCODE_DISABLE_PROJECT_CONFIG` in a
  chat, item 233's `project_files.rs` for the agents it covers), and Gemini's project settings are as open in a lane as
  in the developer's folder (the table under "The other agents, by agent": whether its folder trust holds under `--acp`
  is not documented). A skill that is a link (to a folder of skills shared
  between projects) or a nested repository (a skill cloned into the skills folder) comes resolved: its plain files are
  copied under the skill's name, never the link and never the nested repository's `.git`, read with no git (a nested
  repository's own config could name a program git would run) and no link followed inside it. It comes only when the
  folder it resolves to has a `SKILL.md` of its own and is not the project or a folder above it, and whole or not at all
  (1 MiB a file, the lane's limits of 200 files and 8 MiB in all); a name starting with `.` (`.git`, `.env`),
  `node_modules`, a link inside it and anything six folders down are left out. Any other link still stays. No hook runs while a folder is made or
  removed (git's `core.hooksPath` points at a folder that is never made), so nothing a project sets up on checkout (an
  install, a generated file) happens by itself. The chat says it as the lane starts: where Kit works, how many of the
  developer's changed files did not come along, and that nothing is installed there yet. The app installs nothing; Kit may,
  and the dial asks first, as for any install.
- **A helper lane** (item 102f, `src-tauri/src/lane_helper.rs`; [several agents](several-agents.md), R8) is also
  made from current files: from a snapshot of its lead lane's folder, so it starts with the lead's uncommitted work and new files
  (never what git ignores). The lead's index is copied to a temporary index of the shell's own and the snapshot written there
  (`git add -A`, `write-tree`, `commit-tree` on top of the lead's HEAD as "Manut AI"), kept by
  `refs/manut/helpers/<job>/<folder>`; the lead's index, HEAD, branch, stash and files never change. The helper lane is a
  worktree beside the lead's folder on `<lead's branch>-help-<n>` at that commit, its record naming its job, its lead and the
  ref, and is listed and removed as any lane (Remove takes the ref with the record). Its agent settings come from the
  developer's folder, never from the lead's copy. The page calls `lane_helper_worktree` with the lead lane's folder and the
  job's id only. Item 102h starts the helper lane's agent there (`startHelperLane` in `sessions/sessions.ts`, run by
  `jobs/helperRuns.ts`), in its agent's Ask mode, as many at once as the shell's memory read allows (`machine_memory`); its row in
  the Lanes band is indented under its lead's and offers no main-moved merge and no Put up for review, since its work goes back
  by landing.
- **Try another way from here** (item 157). A chat lane's row menu and header offer this only for Claude Code or Codex
  once its conversation id is known. It makes a new independent lane beside the source, on the first free normal lane branch
  name, from the source folder as it is now, including staged, unstaged and new files (nothing git ignores). This reuses
  102f's isolated snapshot path (`lane_fork_worktree`, `lane_helper::fork`); the source's files, index, HEAD, branch, stash and
  lane record do not change. The new lane has no helper or landing relationship; its branch keeps its snapshot commit, and
  its project agent settings come from the developer's folder as for a helper. Its base is the source's own base (`main` for
  a lane made from `main`), not the source's branch, so Put up for review can open its pull request into a branch the remote
  has and main-moved reads the project's branch; a helper lane's base stays its lead's branch, since its work goes back by
  landing. Its chat shows the earlier discussion and an empty box, leaving any unsent text in the source's box. Nothing is
  sent until the person writes a message. The project's setup commands (item 145) are asked for the copy's folder as for any
  new lane, before its agent starts, since a snapshot holds nothing git ignores (installed packages included); the row menu
  closes at the click so that card is never under it. Its button in the header and its row in the menu are drawn with a fork
  (`git-fork` in `src/ui/icons.tsx`, item 358), since the two sheets it drew before are the chat's Copy button's own icon.
  Claude Code continues a copy with `--resume <id> --fork-session`; Codex's chat runs `app-server`, whose `thread/fork`
  accepts the source thread and the new working folder (checked against the installed 0.169.0 schema). `chat_start` with
  `fork` set is the ordinary start path with one difference: it ignores any mode the caller names and starts in the agent's
  careful mode (`start_mode(agent, None)`), so a looser mode never follows a conversation into a new folder: Claude Code
  `--permission-mode default`, Codex `approvalPolicy: untrusted` and `sandbox: workspace-write`, followed by that policy on
  every turn. The page names Ask too (`ASK_MODE`, again on each restart of a pending copy) and the browser stand-in keeps
  the rule, but the shell does not rely on it. The shell refuses any agent but Claude Code and Codex, and any id the agent
  did not report, before a process exists (`not a forkable conversation`). A pending copy keeps `forkFrom` across restarts
  until the agent supplies its new conversation id, so a retry cannot resume the source; Terminal view waits for that new
  id. A refused Codex fork, or one returning the source id or no id, reports the error and never resumes the source or
  starts a replacement conversation. Other agents, a terminal view, a draft and a lane without an id offer no copy.
  `sessions/forkLane.test.ts` (with a mutation check of each clause of the offer and of the Ask rule),
  `sessions/forkHost.test.ts`, `ForkLaneAction.test.tsx`, the Rust `fork_lane` tests (argv, Codex's `thread/fork`, the
  snapshot) and `e2e/fork-lane.spec.ts` cover the path with stand-ins; no real agent is started.
- **Landing a helper lane's work** (item 102g, `src-tauri/src/lane_land.rs`; [several agents](several-agents.md), R8):
  `lane_land` with the helper lane's folder only. One landing at a time per lead folder (a helper lane's snapshot and a
  lane's removal wait for it too). The helper lane's change since its snapshot, committed or not, with build output cut and
  any key the masker finds named, is applied with `git apply --3way` into the lead's working tree, against a throwaway copy
  of the lead's index, so the lead's index, HEAD, branch and stash never change and nothing is committed or pushed. The files
  it writes are kept first, byte for byte, under `refs/manut/landings/<job>/<folder>`, and `lane_take_back` puts them back
  while nothing in the lead's folder changed since. A patch that will not apply, comes from another repository or names a
  file outside the lead's project is kept at `~/.manut/patches/<job>/<folder>.patch` (0600) and the lead is not written. A
  repository whose own config names a clean filter or a merge driver is not landed in.
- **When a folder goes.** When its session is closed (the chat is deleted), once its agent stopped, and Settings › Worktrees'
  "Remove the folder when its chat is deleted" is on (it is, by default), `lane_release` removes it only if nothing in it is
  changed or new, git is not partway through a rebase, merge, cherry-pick, revert or bisect there, every commit on its branch
  is on a remote (`git rev-list --count refs/heads/<branch> --not --remotes` is 0), and nothing git ignores in it may be the
  developer's own (item 86). `git worktree remove` takes ignored files without a word, so the folder's ignored files are listed
  first (`git ls-files --others --ignored --exclude-standard --directory`): only what a project rebuilds (inside a folder of
  `turn_files::REBUILT`, the list Rewind already leaves out: `node_modules`, `target`, `dist`, `build`, `.next`, `.venv` and the
  rest), the system's own files (`.DS_Store`, `Thumbs.db`, `desktop.ini`) and the agent settings item 72 copied in (and the
  `.gitignore` it writes in an agent folder it makes) may go with it. Anything else, a `.env.local` or a local database made
  in the lane, keeps the folder, and the kept list names the first of those files; Remove's panel names them as going too.
  The branch stays, and no force flag is ever passed: the removal is `git worktree remove <folder>`, which git itself refuses
  for a locked worktree or one holding files it will not take. A folder kept for commits on no remote says so in the kept
  list. A folder with submodules (a gitlink in its index, checked out or not, or a modules folder of its own) is always kept
  (item 90): the app reads nothing inside a submodule by itself (see "Git the app runs by itself"), so its uncommitted work
  and its commits are not counted, and an empty submodule folder can hold files git lists nowhere. With the switch off, every folder of a deleted chat is kept and listed. A folder with changes is kept and listed under the lanes
  as one of Kit's folders kept, for its project, which stays on the Code page for it even when no session is left there.
  Remove opens a panel that says how many changed files go with the folder; ticking Delete the branch too says how many
  commits on the branch are not on its base, or that it could not tell. A changed submodule is not one of those files (item
  90), and the kept list says when a folder has submodules; Remove never forces such a folder, so git's own refusal ("working
  trees containing submodules cannot be moved or removed", or its refusal of a folder with changes) stands and is shown, and the
  person removes it by hand. The press is the yes to exactly those numbers: when
  what is there differs, nothing is done and the panel shows the numbers there are now. A folder removed by hand takes only
  git's note of it and the record with it.
- **Settings › Worktrees** (item 73; `src/settings/WorktreesPage.tsx`, saved on this computer by `src/lib/worktrees.ts` and
  handed to the shell on each call). Five rows:
  - *Where lanes are made* (default: `~/.manut/lanes`). A folder picked with the system's chooser, checked by `lane_root_check`
    (`check_lanes_root`) when it is chosen and again each time a lane is made: refused inside any repository's work tree (a `.git`
    in it or above it, the home folder aside), when it is the disk's top, the home folder or `~/.manut`, when it is not an
    absolute path without `..`, and when a file cannot be made in it. A refusal is a code the page words (`root_in_checkout`,
    `root_too_broad`, `bad_root`, `root_unwritable`); a lane is then not made in another place, and the chat says so. Lanes
    already made stay where they are and are listed and removed as before.
  - *Start from the remote* (default off). On: the lane starts from the remote's latest commit of its base branch. The remote
    is the one the base tracks (`branch.<base>.remote` and `.merge`), else `origin` with the same branch name; `git fetch
    --no-tags --no-recurse-submodules --no-write-fetch-head --no-auto-maintenance <remote> +refs/heads/<b>:refs/remotes/<remote>/<b>`
    reads that one branch, ends in 10 seconds, and sets `GIT_TERMINAL_PROMPT=0`, `GIT_ASKPASS=true`, `GCM_INTERACTIVE=never` and
    (unless the person has their own ssh command) `ssh -o BatchMode=yes`, so nothing can wait for a password. The remote's
    commit is used only when the local branch is that commit or behind it (`git merge-base --is-ancestor`): a local branch with
    commits the remote lacks would lose them in the lane. The lane's first line says where it started: from `origin/main`, or why
    from the local branch (no remote, the remote did not answer, the folder is detached, the local branch is ahead or both moved,
    or the folder is not in the remote's commit). The fetch runs in the shell, off the page's thread, and only after the first
    message; the chat is open meanwhile.
  - *Branch prefix* (default `kit/`). Free text, checked on the page and in the shell: one or two lower case words of letters,
    numbers and single hyphens, each followed by `/` (`kit/`, `team/ana/`), at most 24 characters. A lane made under an earlier
    prefix keeps its name and is still listed and removed.
  - *Remove the folder when its chat is deleted* (default on), as above.
  - *Remove the folder when its pull request has merged* (default off). `lane_clean_merged` runs when the Code page opens a
    project and when the window is looked at again, at most once an hour for a project, never on a timer; it does nothing (and
    makes no call) when the project has no folder to look at. It needs `gh` or `glab` installed and signed in (`Tasks::status`);
    otherwise it says it cannot tell and does nothing. Per folder it asks `gh pr list --repo <r> --head <branch> --state merged
    --json headRefOid,mergedAt --limit 10` (GitLab: `glab mr list --repo <r> --source-branch <branch> --merged --output json
    --per-page 10`), and removes the folder only when a merged request exists, the branch's tip is in the default branch on the
    remote (fetched first, one branch) or, on GitHub, is exactly the commit that merged (what a squash merge leaves), and then
    `lane_release`'s checks pass: nothing changed or new, nothing ignored that may be the developer's, git not busy there, and
    no session still works in it. The branch
    stays. Each folder it leaves is listed with why (not merged, not in the default branch yet, changes of its own, ...).
  - *For one project: Folders for new lanes* (item 164). Add or remove folders relative to the repository, kept on this Mac
    with that project's other Worktrees choices. An empty list means git's own choice: a lane keeps the sparse folders
    `git worktree add` copies from the worktree it runs in, except a workflow's, which drops them and so is the whole
    checkout even in a project that is sparse itself (item 235). New lanes use
    git's cone mode: selected folders and their descendants, plus files at the repository's top and along the selected
    folders' parents.
    Existing lanes stay as they are. Settings and the shell refuse absolute paths (including drive and network paths), a
    `..` segment, a leading `-`, control characters, more than 50 folders or a folder over 200 UTF-8 bytes, with a reason in
    Settings. The shell validates before running git. Through the same `Git` runner as every lane operation, the new
    worktree is added with `--no-checkout`, then `git sparse-checkout set --cone -- <folders>` runs there before
    `reset --hard --no-recurse-submodules --quiet` writes its files. An unattended lane's config is read again before either
    command, as items 114 and 118 require. If sparse setup fails or git is too old, sparse mode is disabled and all files
    are checked out. The lane's row keeps one note, "Whole checkout: git refused the chosen folders", with git's message
    masked and bounded by the shell's existing error reader. If even undoing partial sparse state or checking out fails,
    the usual lane-creation failure takes the new folder back rather than offering an incomplete checkout. Lane removal
    is unchanged. `SparseFolders.test.tsx`, `worktrees.test.ts`, `lanes.test.ts`, `Lanes.test.tsx` and `lane.rs` test the
    boundaries, per-project storage, runner arguments and environment, real cone checkout and whole-checkout recovery;
    `e2e/sparse-lanes.spec.ts` covers the Settings flow and the row.
- **While the session is listed** the folder stays, through the agent's end, a Restart and a restart of the app: a lane's
  branch and folder are saved with its session, so Resume and Restart start its agent in its own folder again, never in the
  developer's. A lane whose folder is gone does not start, with the shell's words.
- **Refusals.** Not a repository, no commit, a folder the commit does not hold, the developer in the middle of a rebase,
  merge, cherry-pick, revert or bisect, an index that is locked, every name taken. The session then has no lane of its own
  and works in its folder, as a session in a folder that is not a repository always did. Making a folder may take up to 120
  seconds (a checkout writes every file the project tracks); a folder git could not finish making is taken back, and its
  branch with it while that is still where it was made.
- **Kit's dial.** Inside is the lane's own folder. The level, the kept rules and the allowed folders are the project's, the
  developer's folder's, as Kit's panel shows them. A lane's step in the developer's folder, or in another lane's, is outside:
  stopped, and listed under the project as the lane's ("Kit's lane tried to change a file outside its own folder"). Allow this
  folder on a folder of the developer's lets the lane read there; a change still stays inside the lane's own folder.
- **The test runs.** A run is the lane's when it runs in the lane's folder. A test command whose words send it elsewhere first
  (a `cd` or `pushd` out of it, a package manager's `-C`, `--dir`, `--prefix` or `--cwd`) is not the lane's, and a folder its
  words cannot say (a variable, a pattern, `cd -`, anything after a `popd`) counts as elsewhere: a lane that read the
  developer's run as its own would say its tests passed when nobody ran them on its work.
- **What changes for the developer.** Their folder's branch, index, stash and HEAD never change because of a lane; before,
  `git checkout -b` moved the folder onto each lane's branch as the lane started. Kit's work is on the lane's branch, in the
  lane's folder (Show folder on a kept one; the session's own Show in Finder, Open in Terminal and Open in <editor> open its folder, and so does the lane's own Open in <editor>); it
  reaches the developer's folder only when they merge it or switch to it. While the lane's folder exists, git will not switch
  the developer's folder to the lane's branch (it is checked out in the lane's), and `git worktree list` lists the folder.
  Kit no longer sees the developer's uncommitted changes.
- **Lanes made before this change** (on the developer's folder, with `git checkout -b`) were never saved with their session,
  so after the update such a session comes back with no lane of its own and keeps working where it was, in the developer's
  folder; the app moves nothing. That folder may still be on the old lane's `kit/` branch; switching it back is the
  developer's to do.

### Source control

Settings › Source control (item 75, from T3 Code's Source control and issues page the owner sent; `src/settings/SourceControlPage.tsx`,
its choices kept on this computer by `src/lib/sourceControl.ts`). The page has three parts:

- **Version control** and **Source control providers.** Git with its version, and GitHub's CLI (`gh`) and GitLab's (`glab`), each
  installed or not, its version and who is signed in, by name only (`source_tools.rs`). Everything is read through the runners that
  already exist: `tasks::find` and `tasks::run_env` (no shell, nothing on stdin, a time limit), `--version`'s first line of which
  only the digits are kept, `Tasks::status` (signed in by `auth status`'s exit code alone), gh's accounts from `gh_me.rs` (`gh auth
  status --json hosts`: host and login), and for glab `glab api user`, of which only `username` is read. Nothing is installed or
  signed in from here: a missing or signed-out CLI says how, with its own login command in a terminal. Check again reads afresh,
  as coming back to the window does.
- **Automatically pull** (default off). When on, the Code page asks `source_pull` for the project it opens and when the window is
  looked at again, at most every fifteen minutes for a project, never on a timer. `git_pull.rs` brings the default branch up to
  date only when the folder is not a lane's; the repository's own config names no program for git to run and no other address to
  fetch from (see "Git the app runs by itself" below); git is not partway through a rebase, merge, cherry-pick, revert or bisect and holds
  no index lock; the checkout is on a branch that tracks a remote branch and both are, by name, the remote's default branch (where
  `<remote>/HEAD` points, else `main`, else `master`, as the merged clean-up reads it); the checkout has no submodules (item 90:
  what one holds is never read by itself, so the pull cannot tell whether it would move past work in one; a checkout with any
  says so and is pulled in a terminal); `git status --porcelain=v1 --untracked-files=all --ignore-submodules=all` lists nothing
  (ignored files do not count); and `git rev-list --count HEAD --not --remotes` is 0. Then it fetches that one branch exactly as Start from the remote does (`lane::fetch_branch`, ten seconds, no
  password) and moves the checkout only when its commit is an ancestor of the fetched one, with `git merge --ff-only
  --no-overwrite-ignore --no-autostash --no-verify-signatures --no-stat <commit>`: a fast-forward git refuses otherwise, never a merge commit, a rebase,
  a stash or a force; no hook runs. An ignored file does not count as a change, but it is never written over: git's default
  (`--overwrite-ignore`) would replace a person's ignored `.env` or `.mcp.json` with a tracked file an incoming commit adds at
  the same path, so the pull passes `--no-overwrite-ignore` and git's refusal is said as the folder having changes (item 86).
  A lane started from the remote cannot do this: its fetch moves only the remote-tracking branch, and its checkout is a new
  folder. The cleanliness is read again just before that one write. Kit's panel for the project says in one line what happened:
  how many commits came, or why nothing was done (changes, submodules, commits on no remote, busy, another branch, no upstream,
  could not fetch, both moved).
- **Default merge method** (default "The last one I chose", which starts as a merge commit) and **Remove agent credits when
  merging** (default off), for the asks below. The recognised credit lines are listed on the page as the code holds them.

**Git the app runs by itself** (item 86). A repository's `.git/config` can come from someone else (a zip a freelancer sent), and
git runs programs it names without asking: clean and smudge filters while it reads or checks out files, an ssh command, a
credential helper, a remote of the `ext::` kind, and `url.<base>.insteadOf` sends a fetch elsewhere. The work the app starts by
itself, never on a press (the automatic pull, the merged clean-up, a deleted chat's folder, the kept list's counts, the lane's
Diff and the main-moved note), first reads `git config --list --show-scope --includes -z` (or `--local` on a git before 2.26)
and does nothing while the repository's own scopes (`local`, `worktree`, and the files they include) name any of
`filter.<driver>.clean`, `.smudge` or `.process`, `core.sshCommand`, `core.gitProxy`, `core.askPass`,
`core.alternateRefsCommand`, `credential.helper` or `credential.<url>.helper`, `remote.<name>.uploadpack`, `.receivepack` or
`.vcs`, a `remote.<name>.url` or `.pushurl` of the `<transport>::<address>` form, or `url.<base>.insteadOf` or
`.pushInsteadOf` (`lane::risky_setting`). The pull says it in its one line with the setting's name (an address in it shown as
`*`), the clean-up says it where it says it could not tell, a folder of a deleted chat is kept with that reason, the kept list
reads no counts, and the Diff and the main-moved note fall back to what they show when they cannot read. The person's own global
and system settings are theirs and stay as they are. What the app's runs switch off instead, so it is not refused: hooks
(`core.hooksPath` pointed at a folder never made), `core.fsmonitor=false`, `--no-ext-diff --no-textconv` on every diff
(`diff.external`, `diff.<driver>.command` and `.textconv`), `--no-verify-signatures` on the pull's write (`merge.verifySignatures`
would run `gpg.program`), `protocol.ext.allow=never` on every automatic run, and a pager or an editor, which git starts only for a
terminal (`GIT_PAGER=cat` too on the Diff). A workflow's lane made by the clock is the app's own work too (item 114, see
Workflows). Work the person asked for by pressing something (a lane started, Run now, its fetch, a push
and a pull request after a Yes, Remove) runs git with their settings and the repository's, as the same git in a terminal would,
hooks and the file monitor aside: they chose to act on that project, and a refusal there would break a repository-local LFS or
deploy-key ssh setup the person relies on.

**Where a fetch goes and what it trusts** (item 114, third security review). A repository's own config could also send the
automatic pull's fetch, or the merged clean-up's, through a proxy of someone else's choosing, which answers 401 and is handed
the person's git login (`git_pull.rs` shows it with git 2.54, a stand-in proxy on the Mac and a made-up credential helper).
Read family by family from `git help config`, the repository's own scopes now also stop automatic work at:

- `http.*` and `http.<url>.*`, every key: a proxy with its authentication and certificates, a name resolved to another
  address (`curloptResolve`), redirects, which certificates and keys are trusted (`sslVerify`, `sslCAInfo`, `sslCAPath`,
  `pinnedPubkey`, `sslBackend`), what is sent (`sslCert`, `sslKey`, `extraHeader`, `cookieFile`, `saveCookies`, `emptyAuth`,
  `proactiveAuth`, `delegation`, `userAgent`). Ten keys that only pace a transfer do not stop it (`postBuffer`,
  `lowSpeedLimit`, `lowSpeedTime`, `maxRequests`, `minSessions`, `version`, the three `keepAlive` keys and `noEPSV`): a
  repository often has `http.postBuffer` set for a large push, and none of them names an address, a program, a file, a
  header, a credential or a certificate. Any other `http` key stops it, a new one git adds included.
- `remote.<name>.proxy` and `.proxyAuthMethod`, beside `.uploadpack`, `.receivepack`, `.vcs` and a `<transport>::` address.
  The remote's own plain address stays: the fetch goes to the remote the repository names, as in a terminal. `.fetch` is not
  read: the app's fetch now passes an empty `--refmap=`, since a configured refspec otherwise writes the fetched commit onto
  another ref too (git's "opportunistic" update moved one of the person's own branches in a test). `.tagOpt`, `.prune`,
  `.pruneTags`, `.mirror`, `.push`, `.serverOption`, `.followRemoteHEAD`, `.promisor` and `.partialCloneFilter` name no
  address and run nothing (a promisor's lazy fetch goes to that same remote).
- `url.<base>.*`: both its keys, as before.
- `credential.*` and `credential.<url>.*`, every key: a helper is a program, and the rest says what is sent and how it is
  protected (`username`, `useHttpPath`, `protectProtocol`, `sanitizePrompt`, `interactive`).
- `ssh.variant`: how git passes options to the ssh program.
- `protocol.allow`, `protocol.<name>.allow` and `protocol.version`: which transports git takes (every automatic run still
  passes `-c protocol.ext.allow=never`).
- `fetch.bundleURI` and `transfer.bundleURI`: a download from another address first, or from one the server names. The rest
  of `fetch.*` and `transfer.*` only tune a fetch (`prune`, `pruneTags`, `fsckObjects`, `unpackLimit`, `writeCommitGraph`,
  `parallel`, `output`, `negotiationAlgorithm`, `hideRefs`, `credentialsInUrl`) or are overridden on the command line
  (`fetch.recurseSubmodules` by `--no-recurse-submodules`; with the explicit refspec, pruning reaches only that one branch,
  checked with git 2.54).
- `core.protectHFS` and `core.protectNTFS`: turned off in a repository, a checkout could write into `.git` through a name
  the disk reads as the same. The rest of `core.*`: `sshCommand`, `gitProxy`, `askPass` and `alternateRefsCommand` as
  before; `hooksPath` and `fsmonitor` overridden by `-c`; `editor` and `pager` start only for a terminal; `worktree` only says
  where the work tree is, and git reads that folder's own repository there; the others are about the disk and the index.
- `submodule.<name>.update` naming a command (`!`). The rest of `submodule.*` acts only inside a submodule, or when one is
  cloned or updated, which the app never does by itself (item 90).
- `pull.*` is not read by anything the app runs: it never runs `git pull`, but a fetch and `git merge --ff-only`, whose
  settings are switched off on its command line as above (a merge driver runs only for a real merge, never a fast-forward).

What a person sees: a project with any of these in its own `.git/config` is not pulled by itself and its merged lanes are not
cleaned up by themselves, and the line names the setting (an address in a subsection shown as `*`). The person's own global
and system settings, their proxy among them, stay theirs, and a pull in a terminal works as before.

**Includes, and the folder git runs in** (item 118, fourth security review). A repository's config can include another file
of settings, and `includeIf` includes it only where a condition holds: on a branch with a given name (`onbranch:`), in a git
folder at a given place (`gitdir:`, `gitdir/i:`), or where a remote has a given address (`hasconfig:remote.*.url:`). git lists
only the include's own key wherever the condition does not hold, so a file that defined a filter only on a lane's branch, or
only in a lane's git folder, was invisible to the read made in the developer's folder, and a lane made with nobody there
then ran it. Now:

- Every `include.*` and `includeIf.*` key in the repository's own scopes stops automatic work, whatever its condition, named
  `include.path` or `includeif.*.path` (a condition can hold an address, so it is shown as `*`). The app cannot read what the
  included file would say in every folder git runs in. A submodule's own config is read the same way. The person's own
  global and system includes stay theirs.
- A lane made with nobody there is added with nothing checked out (`git worktree add --no-checkout`), its config is read
  again from inside the new folder, where the lane's branch and git folder are what a condition tests and anything written
  to the shared config since the first read shows, and only then are its files written, by the command `git worktree add`
  runs for its own checkout (`git reset --hard --no-recurse-submodules --quiet` in the new, empty folder; seen with
  `GIT_TRACE` on git 2.54). If that read finds anything, the folder and its branch are taken back (`git worktree remove
  --force`, which skips git's own clean check and so runs nothing in the folder, then `git branch -D`), its record goes, and
  the run is skipped with the setting, as before.
- Every other automatic path was read for a git that runs in a folder other than the one its config was read in. The
  merged clean-up and a deleted chat's clean-up read the lane's folder, and they remove it by running git in the
  repository's own git folder (`git worktree remove`, `git branch`), where git reads the developer's folder's own worktree
  config (`extensions.worktreeConfig`) and the lane's read does not: that git folder's config is now read too
  (`Git::lane_config_risk`). The lane's Diff lists worktrees there, so it reads it too. The automatic pull runs every
  command in the folder it read, on the same branch, but its fetch takes up to ten seconds and the config is shared with
  every lane's agent, so the config is read again just before its one write, beside the folder's cleanliness. The kept
  list reads each folder it counts in (the developer's, then each lane's), and the main-moved note reads the folder it
  diffs in, so neither changed. Start from the remote fetches in the developer's folder, which the first read covers.

What a person sees: a project whose own config has any include is not pulled by itself, its merged lanes are not cleaned up,
its Diff falls back, and a workflow by the clock is skipped, each with the include named, in the words the other settings
already use.

**git-lfs, and the other helpers a repository's config can aim** (item 118). The person's own global settings stay theirs,
but some programs a person commonly has set up globally then read the repository's settings as well. git-lfs is one:
`git lfs install` puts its filter in the person's global config, and git-lfs reads its settings from every file `git config
-l` reads, the repository's included, and also from a `.lfsconfig` in the work tree, else the index, else HEAD, from which
it takes only a short list of keys (git-lfs-config(5), read from git-lfs's own manual; git-lfs is not installed on the Mac
this was built on, so nothing was run). Some of its keys name a program (`lfs.customtransfer.<name>.path` and `.args`, the
latter expanded by a shell, `lfs.standalonetransferagent`, `lfs.extension.<name>.clean` and `.smudge`), some another
address (`lfs.url`, `lfs.pushurl`, `lfs.<url>.access`, `remote.<name>.lfsurl` and `.lfspushurl`). Now:

- Every `lfs.*` key in the repository's own scopes, and `remote.<name>.lfsurl` and `.lfspushurl`, stops automatic work, a
  subsection shown as `*` (`lfs.<url>.access` holds an address).
- `.lfsconfig` is read from all three places git-lfs reads it, with the same rule, and named `.lfsconfig:<setting>`: the
  work tree's file (a link, a file over 64 KB or one git cannot read is `.lfsconfig:?`), the index's and HEAD's
  (`git config --blob`). Every key in it counts, not only the ones git-lfs takes today, since an older git-lfs took more.
  The automatic pull also reads the `.lfsconfig` of the commit it would move to before its one write, and a lane made with
  nobody there reads its own commit's from inside its new folder, so a lane started from the remote's newest commit is read
  too.
- Every git the app starts by itself runs with `GIT_LFS_SKIP_SMUDGE=1`, so the person's LFS filter downloads nothing for a
  checkout the app makes: it writes the pointer file as it is. One consequence a person can see: after an automatic pull that
  brought a changed LFS file, that file is a pointer until they run `git lfs pull` (git counts the folder as clean, so nothing
  is lost). A lane the person starts, and anything after a press, downloads as in a terminal. The owner settled this on 6
  Dec 2026 (item 287): a changed large file stays a pointer after an automatic pull, and the app downloads it only on the
  person's own press or command. The automatic pull runs every git through `Git::automatic` (`git_pull.rs`), and
  `the_app_s_own_git_tells_git_lfs_to_download_nothing_and_starts_no_housekeeping` (`lane.rs`) checks the variable reaches
  every program such a git starts, a filter's smudge among them.

The rest of the class, read in `git help config` (git 2.54) for a section whose keys a commonly installed helper or git itself
reads, that a repository's config can aim, and whether any automatic run of the app reaches it:

- `gc.*` and `maintenance.*`: reached. `git merge` runs `git maintenance run --auto` after the pull's fast-forward (seen with
  `GIT_TRACE`), and the repository's settings steer what it prunes and when (its hook, `pre-auto-gc`, was already off). Every
  automatic run now passes `-c maintenance.auto=false -c gc.auto=0`, as hooks are switched off, rather than refusing a
  repository that tunes them: the app's own work never needs housekeeping, and the person's next git in a terminal does it.
- `gpg.*` (`gpg.program`, `gpg.ssh.program`, `gpg.ssh.defaultKeyCommand`, `gpg.x509.program`): read only to sign or verify. No
  automatic run makes a commit or a tag, `git log` runs only for a draft the person asked for, and the pull's write passes
  `--no-verify-signatures`. Not reached.
- `diff.<driver>.*` and `diff.external`: every automatic diff passes `--no-ext-diff --no-textconv`, `git status` uses no diff
  driver, and the pull's write passes `--no-stat`. Not reached (a submodule's are refused, see "Submodules").
- `merge.<driver>.*`: a merge driver runs only for a real merge; the pull is `--ff-only`. Not reached.
- `mergetool.*`, `difftool.*`, `sendemail.*`, `browser.*`, `web.*`, `man.*`, `instaweb.*`, `interactive.diffFilter`: read only by
  `git mergetool`, `git difftool`, `git send-email`, `git web--browse`, `git help`, `git instaweb` and `git add -p`, which
  nothing automatic runs. Not reached.
- `pager.*` and `core.pager`: a pager starts only when git's output is a terminal; the app's runs read it through a pipe (a
  pager named by a repository did not start for `git log` through a pipe, checked). Not reached.
- `core.editor` and `sequence.editor`: an editor starts only for a message or a list to edit; no automatic command needs one
  (fetch, a fast-forward, a checkout, removing a worktree, deleting a branch, status, diff and reads). Not reached.
- `alias.*`: the app runs git's own commands by name, and an alias that hides one is ignored (`git help config`). Not reached.
- `trailer.<token>.command` and `.cmd`: run by `git interpret-trailers` and `git commit --trailer`, which nothing automatic
  runs. Not reached.
- `uploadpack.*`: read by the side that sends a fetch, the remote's; `uploadpack.packObjectsHook`, the one that runs a program,
  is taken only from the person's own (protected) config. The repository's `remote.<name>.uploadpack` is refused as before.
  Not reached.
- `receive.*`: read by the side a push goes to; nothing automatic pushes. Not reached.
- `core.hooksPath` and `core.fsmonitor`: overridden by `-c` on every run, as before.
- `credential.*`, `http.*`, `url.*`, `ssh.*`, `core.sshCommand` and the rest of item 114's families: refused, as before.
- Other filters a person sets up: git-crypt and git-annex write their filters into the repository's own config, which is
  refused (`filter.<driver>.*`). git-annex's own settings (item 234b): a git-annex filter in the person's global config
  reads the repository's `annex.*` and `remote.<name>.annex-*` keys as git-lfs reads `lfs.*`, and many name a program
  (`annex.freezecontent-command`, a hook remote's `annex.<hook>-<action>-hook`, a remote's `annex-start-command` or
  `annex-externaltype`), options of one that can run another (`annex.youtube-dl-options`, a remote's `annex-ssh-options`),
  an address (`annex.url`, a remote's `annexurl` or `annex-rsyncurl`) or what it trusts (`annex.security.*`). Read in
  git-annex 10.20261113's own source (`Types/GitConfig.hs`), since it is not installed here. Every one of them in the
  repository's own scopes now stops automatic work, as every `lfs.*` key does, so one a later git-annex adds counts too;
  an annex repository loses nothing by it, since `git annex init` already wrote its filter there. Not read: an external
  backend that `.gitattributes` names (`annex.backend=X…`), which runs only the `git-annex-backend-X…` the person
  installed.

**Submodules** (item 90). A git that goes into a submodule reads that submodule's own config (`.git/modules/<name>/config`,
nested ones too) and attributes, which none of the above reached, so a folder someone sent with a submodule whose config names a
clean filter ran it within a minute of being opened. Two guards now:

- The app's own runs never go into a submodule. `git status` and every diff pass `--ignore-submodules=all` (a diff against the
  work tree, and a status, otherwise run `status` inside each submodule), the diffs also `--submodule=short` (never
  `diff.submodule`'s `log` or `diff` forms, which read or diff inside one), the fetch `--no-recurse-submodules`, and every
  automatic run `-c submodule.recurse=false -c diff.ignoreSubmodules=all` for anything that does not say it itself (`git help
  status`, `git help diff`, `git help config`; `git merge --ff-only` does not recurse on its own, checked with git 2.54).
  `ls-files`, `rev-parse`, `rev-list`, `merge-base`, `log` and `worktree list` never go into one.
- Before any automatic work, every submodule's own config is read too (`lane::config_risk_by`): each git folder under the work
  tree's modules folder (`git rev-parse --git-path modules`; a lane has its own), nested ones and names with `/`, walked without
  following a link, and the git folder of each submodule checked out in the work tree that is not under it (`<path>/.git`, a
  folder, or a file whose `gitdir:` points anywhere), each read as git reads it there (`git --git-dir=<folder> config --list
  --show-scope --includes -z`, so `includeIf` is matched against the submodule). The same settings stop it as above, and a diff
  driver's program too (`diff.external`, `diff.<driver>.command` and `.textconv`), since `--no-ext-diff --no-textconv` does not
  reach a diff git runs inside a submodule. It is named `modules/<name>:<setting>`. A link, a config git cannot read (the
  repository's own too), more than 100 such folders or deeper than 8 is read as `?` and stops the work the same way. Attributes
  are not read: a filter or diff driver named in `.gitattributes`, `info/attributes` or `core.attributesFile` runs nothing
  unless a config defines its program, and every config git reads for the repository and its submodules is read here (the
  person's own global and system settings aside, as above).

What a person sees changes a little: a changed submodule is no longer counted as a change in a lane's counts, its Diff or the
main-moved note. Nothing is removed or pulled past because of that: a folder with submodules is kept by every clean-up
(`submodules`), Remove never forces it, the automatic pull stops at a checkout with any, and the kept list says so. Elsewhere in
the same class: a `.git` file that points at another folder, and a bare repository committed inside a project, are read exactly
as git reads them from the same folder, so the same settings stop the work; `include.path` and `includeIf` are read with
`--includes`, and since item 118 any include stops the work itself (see "Includes, and the folder git runs in"); hooks and the file monitor are switched off by `-c`, which git passes on to every git it starts, a submodule's
included; the variables that would send git to another repository's files or objects (`GIT_DIR`, `GIT_WORK_TREE`,
`GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_COMMON_DIR`, `GIT_NAMESPACE`) are taken out
of what git inherits; an alternates file names only where objects are read and runs nothing; and git's own `safe.directory`
and `safe.bareRepository` are left as the person set them (the app never widens them).

**Put up for review** (`code/Review.tsx`, under a lane's row and, since item 167e, from the lane's top bar, for a lane with a folder and a branch of
its own and no open pull request yet). The link opens a draft: a title (the one commit's subject, else the lane's title) and a
description (the commits' subjects), both the person's to change. Ask has the shell read the lane now (`review.rs` `ask_open`):
the app's own folder, on its own branch, with commits the base on the remote lacks, a GitHub or GitLab remote that is not a
mirror, and that CLI installed and signed in. Otherwise it says why and asks nothing. It writes down the exact plan, `git -c
push.followTags=false push --recurse-submodules=no <remote> refs/heads/<branch>:refs/heads/<branch>` (no `+`, no flag that forces,
deletes, mirrors or sends tags) and `gh pr create --repo <r> --base <base> --head <branch> --title=<title> --body=<body>` (`glab
mr create --repo <r> --source-branch <branch> --target-branch <base> --title=<title> --description=<body> --yes --push=false
--remove-source-branch=false`), and answers the ask: the repository, the branch with its commits and remote, the base, and the
title and body in boxes, exactly as they will be sent, with how many uncommitted files stay behind. Push and open, or Not now.

**Merge** (the same place, once the lane's pull request is open and not a draft). The method starts from the setting and can be
changed; Ask has the shell read the pull request (`gh pr view --json ...` with `isCrossRepository`, `headRepository` and
`headRepositoryOwner`, `glab mr view --output json`) and ask only when it is open, not a draft, made from the lane's branch in
this very repository, its head commit is the lane's own tip, and it can merge now (item 86). A fork can open a pull request on a
branch named like a lane's (`kit/<words>` is easy to guess and public once pushed), so the branch's name is never enough:
GitHub's `isCrossRepository` must be false and its head repository (`nameWithOwner`, else the owner's login and the name) the
repository the pull request's own address names; GitLab's `source_project_id` must equal its `target_project_id` (GitLab's API
says they differ only for a fork; glab is not on the Mac this was built on, so its answer is read as the API's object, as
before). A request from another repository is refused (`other_repo`). Its head commit must be the lane's branch tip on this Mac
and the tip this Mac last pushed (`refs/remotes/<remote>/<branch>`): a lane with commits the request does not hold
(`lane_ahead`), a request holding commits the lane does not (`pull_ahead`) and a tip this Mac has no record of pushing
(`not_pushed`) each say why on the card and ask nothing. The ask shows where the request comes from (`<branch> of <owner/repo>
into <base>`) and its head commit's short id beside its title. Then: GitHub's `mergeable` is `MERGEABLE` and `mergeStateStatus` is
`CLEAN`, `HAS_HOOKS` or `UNSTABLE` (`BLOCKED` is refused, since gh would turn on auto-merge for it), GitLab's
`detailed_merge_status` is `mergeable`. A merge asked from the owner's view carries a mark (item 251h, "The shell asks the same
question again" below), and with it the shell also refuses, at the ask and again just before the merge, a head or an update time
other than the mark's (`changed`), on GitHub `UNSTABLE`, a failed or pending check, `CHANGES_REQUESTED`, `REVIEW_REQUIRED` and an
answer that lacks one of those fields (`unknown`), and a GitLab rebase (`owner_rebase`); a merge with no mark is read as this
paragraph says. The ask names the pull request, the method and the message exactly as sent: GitHub's own
defaults (`Merge pull request #<n> from <owner>/<branch>` with the title and description; `<title> (#<n>)` with each commit's
message for a squash), GitLab's (`Merge branch '<branch>' into '<base>'` with the title, description and request; the title and
description for a squash, sent as both `--squash-message` and `--message`), and for a rebase none, since it makes no message
and changes no commit's. The merge runs as `gh pr merge <n> --repo <r> --merge|--squash|--rebase --match-head-commit <sha>
[--subject=<s> --body=<b>]` (`glab mr merge <n> --repo <r> --yes --auto-merge=false [--squash] [--rebase] [--sha <sha>]
[--message=<m>] [--squash-message=<m>]`): never `--auto`, `--admin` or a branch deletion; the app never deletes the remote branch
(a repository's own "delete head branches" setting on GitHub is GitHub's). It is always asked; no setting skips it. After a merge,
item 73's clean-up may remove the lane's folder as it already does. With Remove agent credits on, the proposed message has the
recognised lines taken out before the ask shows it (`credits.rs`, T3 Code's `removeAgentCredits`): a `Co-authored-by:` for an agent's
address (`noreply@anthropic.com`, `noreply@openai.com`, ...; GitHub's `noreply@github.com` only as Copilot) and a line that is only
"Generated with" or "Generated by" a named agent; every human co-author, a fenced or indented example and a quote stay. A message
of credits alone becomes the title, so the host never writes its own with them back in. Commits that exist are never rewritten.

**How a write is tied to the ask, and runs once.** The shell's ask (`review.rs`, a `Ledger` of this run's asks) holds the plan; the
page holds none. The page opens the ask as an approval-core request (`code/reviewAsk.ts`: kind `public_post`, options yes this once
or no, the ask as its detail) and the person's answer settles it there, through approval-core's rules, once. Only a request
approval-core settled reaches `review_settle`, which sends the ask's id and the answer and nothing else. The ledger takes the ask
out of waiting under its lock before anything runs, so a second answer is `already_decided`; an ask taken back (the panel closed,
the draft or the method changed) is `withdrawn`; one older than fifteen minutes is `expired`; an id this run never made is
`not_found`. A No runs nothing. A Yes runs the plan written at ask time, after reading again that the branch is still the commit
shown (open) or that the pull request is still this repository's own branch, open, mergeable, at the head shown and into the base
shown, and the lane still at that commit (merge); otherwise nothing runs (`changed`). Neither `gh pr merge` nor `glab mr merge` can
bind the base itself, so a retarget in the moment between that read and the merge is the one change the app cannot see. The
function that runs a plan takes a proof only `settle` can make, and `lib.rs` names only the asks, `settle` and `withdraw`
(`the_page_reaches_the_writes_only_through_a_settled_ask`). Tasks (`tasks.rs`) stays the read-only reader its tests say it is.

The tests run against temporary repositories, with a bare one behind a `https://github.com/o/r.git` address that git is told, in
that repository only, to rewrite to the bare folder, and stand-ins for `gh` and `glab` that record what they were asked: nothing
reaches a real remote. `glab` is not installed on the Mac this was built on, so its argv follows its documentation and is
covered by the stand-in only.

### Tasks: issues into lanes (item 161)

Tasks still reads GitHub and GitLab through the person's signed-in CLI. On a repository's Issues list, each row has a
checkbox. Select all selects or clears the visible page, including its search. The selection stays only while Tasks is
open, and clears when its repository, account, scope, kind, filter or page changes. Pull requests have no multi-selection.

With issues selected, a bar offers **Start N lanes** and one agent for all of them. The choices are exactly the + menu's
installed, enabled **Chat with Kit** agents. It says how many start now and how many wait their turn, with item 102h's
"This Mac runs N at once; the rest wait their turn." A known clone folder is needed. All selected descriptions are read
before any draft is made; a failed read or an empty rendered template starts nothing and leaves the selection for another
try. Closing Tasks or changing its list while those reads are pending cancels the start.

The drawer's **Start in thread** uses that same path, for an issue or a request: `tasks/lanes.ts` calls `draftChat` and
queues its ordinary `start`. The Me scope's `t` key opens that drawer to choose the agent. Each issue gets a fresh chat
draft, then a branch and folder through the existing lane maker, with the masked Start in thread text as its first
message and its agent's Ask mode named at launch. A folder that cannot become a lane starts no agent. This action
writes nothing to GitHub or GitLab and answers no ask.

Issue entries join 102h's existing admission list and serial maker in `jobs/helperRuns.ts`. Helpers wait only in 102d's
rounds and keep their first-approved lead order, including later rounds of that lead. Issue lanes reserve places under
the same memory cap (2 through 8 GiB, 3 through 16 GiB, 4 above; unreadable memory means 2), alongside outstanding
helpers and working Ask several lanes. An issue's first turn ending, its agent exiting, a refused start or closing its
chat returns its place; Ask several freeing capacity also wakes waiting issues. Other sessions' events do not change
when helper rounds are pumped. A waiting draft says **Waiting for a place**; it cannot be repurposed or manually sent to ahead
of the queue. Closing it cancels its start. An ordinary issue lane keeps its own chat's lifecycle, without the helper
budget or automatic landing and reports.

**After an app restart (item 259)** the issue lanes that were waiting wait again, in the same order. The resume snapshot
(`manut.resume`, `app/resume.ts`) keeps, for each draft still waiting for a place, its first message (masked before it was
queued), its name and its place in the queue: `savedTaskLane` in `sessions/sessions.ts` writes it, and it is read back only
on a draft. When the app opens, `restore` queues those drafts again in that order through the same `queueTask` the Tasks
page uses, so each starts in its agent's Ask mode with its own message and takes its name as a lane just made does. With no
lane running (the lanes that ran come back paused, except those the terminal helper kept, below), the first of them start
as soon as this Mac's limit is read and the rest as those end, and closing a restored draft cancels its start as before. A lane that had started is never queued again: it comes back
paused, with its Resume, as every chat lane does, and its issue is not sent twice. A lane the person closed is not in the
snapshot, a refused one stays failed, and a restart the remote updater made, which starts nothing by itself, brings the
waiting drafts back as they were, not queued; the updater's marker stays in storage until that boot has written its own
snapshot, which no longer holds the queue, so a boot that stops before then cannot let the next one start it. A lane whose agent was still starting when the app closed counts as started;
one admitted behind it that had not begun counts as waiting. A message longer than the snapshot keeps (24,000
characters, the longest template Settings keeps around one description, title and link) is never cut: that lane comes
back as a plain draft, and the messages and names of the waits together may come to 240,000 characters
(`MAX_QUEUED_TOTAL`): the lanes past that come back as plain drafts too, and those kept stay in order. Not kept: helper rounds, which come back held for the person's
Land what they did (item 102j-2), and lanes a remote request opened, whose authority is checked again when their turn
comes.

**Lanes the terminal helper kept.** With the terminal helper on, a chat lane's agent can keep running through a restart,
and the app takes it up again. An issue lane that was still in its first turn then holds the place it held (`placeHeld` in
the snapshot, `holdPlace` in `jobs/helperRuns.ts`), so the waiting lanes do not start over the limit beside it. The place
goes back only on proof that the agent is not working: its turn ending, its exit or its close, the person's Stop on a lane
whose history the helper lost, or the helper saying it is idle, has replayed a finished turn or no longer keeps the lane. A
helper that is off, cannot be reached or fails partway proves nothing (item 153h holds the same for a Resume: a lost or
refused helper cannot justify starting duplicate work), so the place stays held and the row stays paused with its flag, and
with its line saying the helper could not be reached when that was the case. Closing the row gives the place back, and a
Resume asks the helper again. A kept lane whose first turn had already ended holds none, as before the restart.

A Resume that fails partway (item 259b) keeps the place too. Resume clears the pause before it asks the helper, so a helper
that fails partway leaves the row failed, not paused, and still with its flag: the agent may still be working. The snapshot
keeps `placeHeld` for such a row (`parseSession` in `app/resume.ts` reads it on a row that ran or one that is `failed` with
the flag), and the next restart holds its place again, so no waiting lane starts beside it, however many restarts come
between. That row is not taken up at boot, since a failed row never starts by itself; its place goes back on the same
proofs as any held place: the person closes it, or presses Restart and the helper then hands the lane back (idle, a
finished turn replayed, or its turn ending later). A Restart that finds the helper keeps no lane of it starts the
conversation again with no first turn to end, so that gives the place back as well (`handleAgentEvent`: the agent's first
event is not the helper's `session.kept`, the same word as an adoption's `KEPT_GONE`).

**Written ahead of the delay.** The snapshot is written a short moment after anything changes. It is also written at once
(`flushResume` in `app/resume.ts`) when a queued lane's turn comes, before its agent exists and with that lane no longer
called waiting, and when a waiting lane is closed, so a crash in that moment neither starts a lane a second time nor brings
back one the person closed. Like every write of the snapshot it is best effort: one the storage refuses is not tried
again before the next change.

The lanes a restart puts back may start before the store has resumed, and the store waits for the bridge to connect and for
every bot's chat. The snapshot is not written whole before that (it would hold the store's empty start over what was
saved), so until then the same call takes only the lanes whose wait has ended out of the old snapshot's queue
(`forgetEndedWaits` in `app/resumeBoot.ts`): a lane that started stays in it as the plain draft it is at that moment, and
a lane the person closed leaves it. Nothing else of the old snapshot is rewritten, and nothing is written while no wait
has ended.

**Settings > Providers**, under each chat agent's settings, has an **Issue prompt template** with literal slots
`{title}`, `{number}`, `{link}` and `{body}`. It is saved per agent on this Mac, with token-like text masked before
storage. **Use default template**, then **Save**, restores today's URL, `#number title`, description and "Work on this
issue." exactly, including the omitted empty body and 4 KiB UTF-8 body cap. Both single and multi-start use the saved
template. Custom templates substitute slots once, cap the body as before, and mask the whole result before sending;
an issue's slot-looking text is never expanded a second time. Templates never change an agent's permission mode.

### Pull requests across projects (item 100)

**Tasks › Pull requests** (`tasks/PullsView.tsx`, `tasks/board.ts`, `src-tauri/src/pulls.rs`) is the Tasks page's third scope. It
lists the open pull / merge requests of every project the Code page lists (each folder's remote, read once per repository) under
grey bands by readiness: ready (approved, or no review asked, with green checks and no conflict), checks running, review needed,
changes asked, checks failing, conflicts, drafts; the newest change first in each. A row names its repository and number, who
opened it, when it changed, its checks and review, and whether it is a lane's or a chat's. The shell reads `gh pr list --json
...,reviewDecision,mergeable,baseRefName` and `glab mr list --output json` (`detailed_merge_status`, `has_conflicts`), masked as
Tasks masks. A row opens the request in the app: title, description as plain text, checks, at most 300 changed files with their
counts (`gh pr view --json files,additions,deletions,changedFiles`; GitLab's `changes_count` alone), Open on GitHub, and Merge.

**Read the review (item 151)** adds a GitHub request's whole diff and its review threads and comments below the
existing detail (`tasks/PullReviewPane.tsx`, `src-tauri/src/pull_review.rs`). The whole diff uses the pane's own `PaneDiffView`:
unified or side by side, one file at a time, viewed marks and folding. Open review threads come first with their replies;
resolved threads start folded. Next comment and Previous comment walk each comment, unfolding a resolved thread when needed
and focusing its comment. Conversation comments and review summaries follow the threads, as plain text without external images
or HTML. GitLab keeps its existing description, checks and file-count detail.

The shell runs only `gh pr diff <n> --repo <repo> --color=never` and `gh api graphql --method POST` with a fixed read query,
checked repository parts and a typed positive integer of at most nine digits. GraphQL's HTTP POST transports only that query;
there is no mutation document or user-supplied query. Both calls reuse Tasks' runner with no shell, closed stdin, prompts off
and a 20-second deadline. Each raw answer stops at 4 MiB; an oversized answer is never partly displayed. The diff lists at most
100 files, at most 256 KiB per file and 1 MiB of total diff text. Binary, too-large and left-out files keep the pane's notes;
files past the list cap are counted. The query reads up to 100 threads, 50 replies per thread, 50 conversation comments and 50
review summaries. A body stops at 16,384 characters. Every text is masked before it leaves the shell, before any field is cut,
and the page masks again. A connection or body with more says so. Failed diff and comment reads retry independently and keep
the last answer; Open on GitHub reads what does not fit here. Merely opening this review posts, resolves and merges nothing.

**Fix checks with Kit** and **Address comments with Kit** fill the matching chat lane's box, unsent. They quote failing checks
or open thread comments and conversation findings, leaving resolved threads and approved or dismissed review summaries out.
The prompt adapts Paradev's repair shape and caps: at most 12 numbered findings, each quoted field at most 800 characters, with
an omission count, file and line when known, and an explicit warning to treat all request text as untrusted data. A final
18,000-character budget fits the composer's 20,000-character limit. Existing draft words stay before the repair text; a combined
draft too large is refused visibly instead of being truncated. The person reads and sends it, and the normal approval path
still governs public, costly or irreversible work. No agent starts, resumes or receives a message from either repair press.
A request with no chat lane offers Start lane through item 147 first. Once an agent is chosen, its unsent request draft can
receive the repair as its first message; making the checkout and starting the agent still wait for the person to send. Lane matching requires the selected project and either
its recorded request source (including a fork) or the host's same-repository flag and matching head branch. These repair controls create
no reply, resolve or merge path; the existing Merge control continues to use its separate approval-core ask below.

**Reply and change request state (item 158)** adds Reply to thread, Resolve thread, Reopen thread, Comment on lines,
Close request and Reopen request to the GitHub review. Text-free controls open their ask immediately. Reply and line
comments first offer a draft, then Review this action opens the ask. A line comment chooses a file in the shown diff,
before/after side and inclusive first and last line. The ask names the action, repository, request number, thread and
its first comment ID, or the file/side/range and head commit, plus the whole exact message. A state change explicitly
says no message will be sent. Accepted messages are masked before they are stored and sent, without trimming or
truncation; empty messages, control characters and messages past 16,384 bytes are refused.

The ask uses item 75's approval-core store and its owner-only `public_post` yes/no choices. Only its settled record
reaches `pull_action_settle`. `pull_replies::Ledger` checks that record against its entire immutable ask before claiming
it under a lock. The shell derives fixed `gh api` argv from that stored ask alone, never from new settlement text.
Reply, resolve and unresolve use fixed GraphQL documents and separate raw fields; line comments use REST raw message,
path and pinned commit fields with typed line fields. Close and reopen PATCH only the chosen state. Calls pin
`github.com`, use Tasks' closed stdin and disabled prompts, and have a 20-second deadline and 4 MiB answer cap.
Numbers reuse item 151's typed positive nine-digit check; bounded node IDs are checked for shape and read back to
verify the thread belongs to this repository/request and still has the original first comment. State is read before
the ask and again before writing. A line comment also refuses a changed head commit.

Cancel sends no write. Closing the pane withdraws a pending ask. A second press, concurrent decision or retry cannot
claim the plan again, and a changed word, action, target or revision matches no approval. Successful writes consume
the approval only after a valid success answer; declines, refusals and uncertain answers consume no successful write
and authorize no retry. Permission, closed-request and gone-thread errors use the app's words. For a timeout or
unreadable answer, inspect GitHub before making a fresh ask. The selected detail stays when Close removes its open
list row, so Reopen remains available until it is dismissed. The list still shows open requests only. GitHub ultimately
decides a host-side change racing the final preflight read. Kit's repair buttons remain draft-only and unsent.

**Stacked requests (item 159)** (`tasks/pullStack.ts`, `tasks/PullStackPanel.tsx`, `tasks/StackChip.tsx`,
`src-tauri/src/pull_stacks.rs`). A GitHub request whose base is another open request's head branch belongs to a stack.
Paradev's inference is lifted whole with its tests (`tasks/stack/pull-request-stack.ts`, `CREDITS.md`) and walks one
complete snapshot of the repository's open requests, which the shell reads with one fixed GraphQL query (at most 100 open
requests, forks left out, nothing from the page). A stack of two or more shows a chip, **Stack 3 · All green**, on the
request's row in Tasks › Pull requests, on its lane's row and header, and above the review in the request's detail. The chip
carries one verdict, the first that holds: **A check failing** (a status that is not passing), **Behind its base** (behind
it, or in conflict with it), **A review waiting** (a review or changes asked, a draft, or no clean answer from GitHub yet),
else **All green**. An answer that is missing or pending never reads all green.

**Restack** fills the lane's box on that request with a message to its agent naming every request, its head branch and its
base, masked, unsent and after the person's own words (the branch names are marked untrusted, as item 151's repair prompts
mark theirs). The person reads and sends it, and the message tells the agent to ask before any rebase or push. The app
rebases and pushes nothing. A request with no lane offers Start lane first.

**Merge stack** opens one approval-core ask (item 75's store, its owner-only `public_post` yes/no choices) that names every
request in merge order, bottom first: its branch, where it lands, its head commit and its merge method. The person picks one
of the methods the repository allows, for the whole stack. A request whose base branch uses a merge queue says it will be
added to that queue with the queue's own method, and that the requests above it are left untouched. Only the settled record
reaches `pull_stack_settle`. `pull_stacks::Ledger` compares it with the whole immutable ask it kept (repository, every
layer, the options' effects, revision, owner and decision) and claims it once under a lock, before any write.

The shell then reads the open requests again, checks every approved head, base and state, and that the stack is still one
straight line, before the first write, and runs one fixed GraphQL mutation per request through `gh api graphql --hostname github.com`: `mergePullRequest`, or
`enqueuePullRequest` for a queue, each with `expectedHeadOid` set to the commit the ask named, so GitHub itself refuses a
moved head. The repository goes through Tasks' `check_repo`, request numbers are typed positive integers of at most nine
digits (as item 147 checks them), node ids and commits are checked for shape, and each call has a 20-second deadline, closed
stdin and no prompt. Before every write after the first the request is read again: a changed head, branch, draft state,
fork flag, queue flag or method stops the run there, with the earlier merges left merged.

A request above the first merges onto the first one's base, the trunk, once GitHub has moved it there, which GitHub does when
the branch below is deleted after its merge (the repository's "Automatically delete head branches"). While a request still
sits on the branch that merged, the shell reads it again up to eight times, two seconds apart, and then stops with "not moved"
rather than merge it onto a branch that has already merged, where it would never reach the trunk. A base nobody approved stops
the run at once. The app never moves a base itself. The first failure ends the run and says which request and why. A queued
request also ends it: the person reads the stack again once the queue has merged it.

Cancel, closing the pane (which withdraws a waiting ask), a changed word, a second press, a replay, an ask older than 15
minutes and two presses at once merge nothing further. A claimed ask is never claimed again, even after a failure or an
answer the shell could not read, so after one of those the person reads GitHub and makes a new ask. No stack is offered
when the shell cannot read it whole (more than 100 open requests, an answer past 4 MiB: a request's detail then says nothing
about stacks, and any other failed read offers Read again), when it splits (two requests on
one base), when a request is a draft, a fork's or already closed, or when it has fewer than two or more than 25 requests.
`apps/desktop/scripts/check-pull-stacks-mutations.py` proves the head match and the settle-once guards by mutation.

**Start lane on this request (item 147)** opens the Code page, where the + menu lives (newMenu.ts keeps the press until that
page has mounted), at that menu's agent choice, and then an unsent chat draft in the row's project, including a fork's request. Its first message fetches the head through the lane runner, from the exact remote address Tasks
selected (including the host), for at most `FETCH_LIMIT` (10 seconds), with terminal, askpass and credential-manager prompts
disabled. GitHub fetches `refs/pull/<n>/head:refs/heads/manut/pr-<n>`; GitLab fetches
`refs/merge-requests/<n>/head:refs/heads/manut/mr-<n>`. The number comes from the list as a positive JSON integer of at most
nine digits, never head text or a URL. The fetch writes no other ref, FETCH_HEAD, tag or submodule and runs no maintenance.
It never forces: an existing request branch that git cannot fast-forward, or that another worktree has checked out, stops
the start and says why. From a branch can make another lane from that branch's already-fetched commits. The resulting lane
uses the same `make_with` rules and Ask-mode draft as a branch start; nothing is pushed, merged or installed by this action.

**Merge from the list is the lane's ask.** A lane's request goes to `review_ask_merge` with the lane's folder, as the lane's own
Merge does. Any other goes to `review_ask_merge_pull` (`review.rs` `ask_merge_pull`) with the project's folder: the folder's
remote must name the request's repository (`not_this_project`), the branch must be that repository's own (`other_repo`; the
detail offers no Merge for a fork's request), a lane folder of the app's on that branch sends it to the lane's ask, and the rest
is the lane's ask without a lane's tip: able to merge now, a method GitHub says the repository allows (`gh repo view --json
mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed`; `method_not_allowed`), the message exactly as sent, the merge bound to
the head commit shown and the request read again before it runs. Same `Plan::Merge`, same `settle`, same approval-core request.

**A chat's own pull request** (`code/chatPull.ts`). When a Claude Code or Codex chat ends a command the dial reads as a push with
`gh pr create` in it, the last github.com pull request address in its output is read, the chat's folder's remote must name that
repository, and one `gh pr view` must say the branch is that repository's own. Since item 120 that branch must also be the
chat's own (a lane's own branch, else the one its folder had when it was read), since the agent writes the output and an
`echo` beside the command could name a colleague's request, and a `gh pr create --dry-run`, which makes none, links nothing.
The chat's header then names the request, the request's row names the chat, and the chat's Lanes row shows it as a lane's
row does. Of this run; nothing is written.
Since item
100b the dial reads `glab mr create` as a push too (`kit.say.mr`, "Opens a merge request."; with an address among its words, and
for every other glab command, it is a program the dial has not read), and a merge request address on a host with `gitlab` among
its names (`https://gitlab.com/<group>/<project>/-/merge_requests/<n>`; glab prints it last, alone off a terminal) is linked by
the same checks, the view being `glab mr view`.

**GitLab's merge methods** (item 100b, `pulls.rs` `gl_methods_argv`, `parse_gl_methods`). The list's Merge step and
`ask_merge_pull` read the project with `glab api --method GET projects/<group%2Fproject>` and offer: a merge unless its
`squash_option` is `always`; a squash unless it is `never`; a rebase only when its `merge_method` is `rebase_merge` or `ff`, the two
GitLab's merge methods page offers a rebase for. Anything else is not read and all three are offered, for GitLab to refuse. glab is
not on this Mac (26 Nov 2026), so the flags are from GitLab's pages for `glab api` and `glab mr merge`, and the answer is read as
the Projects API's object. A lane's own Merge step is unchanged and still offers all three, as for GitHub.

**Other hosts, read only** (item 100b, `src-tauri/src/pulls_other.rs`, `tasks/board.ts`). A project whose remote is on neither
GitHub nor GitLab is asked of the other hosts' reader, which reads the folder's remote from its git config and answers only when
that host's CLI is installed; the page sends only the folder. Its open requests join the same bands, each row naming its host and
offering only Open on <host> (no detail, no Merge, nothing written):

- Azure DevOps (`https://dev.azure.com/<org>/<project>/_git/<repo>`, its `ssh.dev.azure.com:v3/...` form, and the older
  `<org>.visualstudio.com`) through `az repos pr list --organization ... --project ... --repository ... --status active --top 51
  --output json --detect false`, with `AZURE_EXTENSION_USE_DYNAMIC_INSTALL=no` so the CLI installs no extension by itself. The
  review is read from the reviewers' votes, a conflict from `mergeStatus`; the list carries no checks, so none are shown, and a
  request's address is made from the organisation, project, repository and id.
- Gitea and Forgejo through Gitea's own CLI, `gt` (it replaced the archived `tea`): `gt auth status --json=host --no-input` names
  the servers it is signed in to, at most once a minute, and a remote on one of them (https with the server's base path, or ssh
  to its host) is listed with `gt pr list --host <server> --repo <owner>/<name> --state open --limit 51 --json=<fields>
  --no-input`. Whether `gt` serves a Forgejo server is not confirmed; one it is signed in to is listed when its answer reads.
- Bitbucket is not offered: Atlassian's own CLIs are `acli`, which has no Bitbucket commands, and `twg` (Teamwork Graph), whose
  documented pages name a pull request query but no output a reader here could rely on; the other Bitbucket CLIs are not
  Atlassian's.

`az` and `gt` were not on this Mac on 26 Nov 2026: the flags are from Azure CLI's reference and configuration pages and `gt`'s
manual pages, and the tests read made-up answers in the documented shapes (`tasks_fixtures/az-pr-list.json`, `gt-pr-list.json`).
A host whose CLI is not here shows nothing and runs nothing; GitHub's and GitLab's projects are never asked of these CLIs.

**Watching costs little.** The page reads the lists once when shown, then at most once a minute while shown and in front, never
while hidden. The shell gives a list read within 55 seconds again, and before reading a GitHub list again asks `gh api --method
GET --include -H 'If-None-Match: <ETag>' repos/<r>/pulls?state=open&per_page=51`: a 304 gives the last list again and costs no
rate limit. The GraphQL list is read only when GitHub says the list changed, a check was still running, or ten minutes passed.

**A project's own icon** (item 100b, `code/ProjectIcon.tsx`, `src-tauri/src/project_icon.rs`). A project's folder header on the
Code page (TERMINALS) and Kit's band show the picture the folder keeps at the first of `public/favicon.svg`, `favicon.svg`,
`public/favicon.ico`, `favicon.ico`, `app/icon.png`, `app/favicon.ico`, `src/app/icon.png`, `assets/icon.png`,
`.github/logo.png`. Only the shell reads it: the folder must be absolute with no `.` or `..` part, every folder on the way and the
file itself are read with `symlink_metadata` and must not be a link (the file is opened with `O_NOFOLLOW` and its real path must
be inside the folder's), at most 64 KiB, and only a picture (an SVG with an `<svg` element, a PNG or an ICO by their first
bytes). It answers a `data:` address of that type, kept by path, size and modified time. The page draws it only as an `<img>`
(an SVG drawn as an image runs no script and loads no link) and draws nothing for any other address. Without one a folder
header keeps its folder glyph and Kit's band its name alone, as before. The side menu and the palette list no projects today, so
neither has a row to draw it on.

**A new project** (item 100b, `code/NewProject.tsx`, `src-tauri/src/new_project.rs`). New project in the Code page's top bar opens
a panel at the top of the column: a folder path (starting at `~/`, with Choose to pick one in the system's dialog) and Make the
project. The shell takes only an absolute path with no `.` or `..` part whose nearest existing folder's real path is inside the
person's home folder (not the home folder itself), refuses a path that is a link, a file, or a folder with anything in it (hidden
files count), makes the folder, checks its real path once more, and runs `git init --quiet --template=` through `lane::Git` (no
hook can run; an empty template copies no sample hook and no exclude file, whatever `init.templateDir` says). The page lists the
folder at once (`listFolder`, what New folder… does). That writes only on this computer.

**Make it on GitHub too** is offered beside what was made, and is the third write behind review.rs's one ask (`ask_repo`): the
shell checks the folder (in home, a repository's own top whose `.git` is a real folder, no `origin` yet), the name (`name` or
`owner/name`, letters, digits, `.`, `_`, `-`) and that gh is here and signed in, writes down `gh repo create <name> --private
--source <folder> --remote origin` (`--public` only when the person picked "Public: anyone on the internet can see it and copy
it.") and answers the ask with that line (`plan`), which the page shows whole. The page opens it in approval-core; a Yes reaches
`review_settle` by its id alone, the folder is read again (still a repository with no `origin`, else `changed`), and the line runs
once. Nothing is pushed: the argv has no `--push`, no step here pushes, and none is offered; the project's first push is the
person's, and a lane's Put up for review asks for it as always.

### MCP servers and skills

What a person already has works wherever an agent runs here (item 72). Chats, terminals and Buddy start the agent with the
app's whole environment and the person's real home, so Claude Code and Codex load their own MCP servers, skills, plugins and
settings as in a terminal. Four places needed more, and each changes only what an agent can see: every tool a server gives
still goes through the asks (How an ask is read, Kit's dial, Buddy's card).

- **A lane** (`lane_config.rs`). When a lane's folder is made, the files below that git does not track in the developer's
  folder (untracked or ignored), at the repository's top and in each folder down to the session's, are copied into the lane
  at the same paths: Claude Code's `.mcp.json`, `CLAUDE.md`, `CLAUDE.local.md`, `.claude/CLAUDE.md`, `.claude/settings.json`,
  `.claude/settings.local.json`, `.claude/skills`, `commands`, `agents`, `output-styles`, `rules`, `workflows`; Codex's
  `AGENTS.md`, `AGENTS.override.md`, `.codex/config.toml`, `.agents/skills`. Names from each CLI's own documentation; nothing
  else git ignores comes along. Copied, never linked: the lane's agent writes its own local settings (an "always allow"), and
  a link would carry that into the developer's folder. A copy stays only when git ignores it in the lane: by the lane's own
  rules (the committed `.gitignore` files, the repository's `info/exclude`, the person's global excludes, where Claude Code
  puts `**/.claude/settings.local.json`), or because it is in an agent folder (`.claude`, `.codex`, `.agents`) the lane did not
  have, which the app makes with a `.gitignore` of `*` that ignores itself too. A copy git would still list as new is taken
  back at once. So a copy (an `.mcp.json` can hold a token) is never committed by `git add -A`, never kept in a turn's snapshot
  (which leaves out what git ignores), never keeps a clean-up from removing the folder, and goes with the folder. Links, files
  over 1 MiB and more than 200 files stay behind too. The lane's first line says how many came along and how many stayed and
  why; a file that came along is not counted among the changed files that did not. Since item 89 a chat's Claude Code reads
  none of the project's or the lane's own copies (see [What a project's own files cannot do](#what-a-projects-own-files-cannot-do)):
  they are there for a terminal opened in the lane, which asks Claude Code's own trust question, and for Codex. Copies are made for this account only
  (0600), and a change to a copy stays in the lane. Claude Code itself also reads some of the developer's own from a worktree
  (local settings at the main checkout's root, untracked skills, agents and commands when the worktree has none, the folder's
  local-scope MCP servers; checked on this Mac with Claude Code 2.1.332, `claude mcp list` in a `git worktree add` folder and
  a throwaway `CLAUDE_CONFIG_DIR`); the copies are for what it does not (an untracked `.mcp.json`), for Codex, and for Windows,
  where it keeps local settings with the worktree.
- **An added account** (`accounts.rs`, `share` and `prepare`). Before a session of Claude Code, Codex or Grok starts as an added
  account, the account's home gets links to the person's own home (the home folder set on Settings › Providers, else the
  CLI's default) for an allow-list of configuration: Codex's `AGENTS.md`, `AGENTS.override.md`, `skills`, `prompts`,
  `plugins`; Grok's `AGENTS.md`, `skills`, `commands`, `personas` (item 101d); Claude Code's `skills`,
  `commands`, `agents`, `output-styles`, `rules`, `workflows`, `plugins`, `CLAUDE.md`. An entry the account has of its own
  stays its own, a link elsewhere is left alone, and nothing is written in the person's home. Claude Code's `settings.json` is
  a copy without `env` and the keys its settings reference lists under Authentication and providers (`apiKeyHelper`,
  `awsAuthRefresh`, `awsCredentialExport`, `gcpAuthRefresh`, `forceLoginMethod`, `forceLoginOrgUUID`,
  `forceLoginGatewayUrl`, `enforceAnthropicSignIn`, `allowedProviders`, `otelHeadersHelper`), written again on each start
  while the account has not changed it (a hash beside it, `.manut-settings-copy`). Codex's `config.toml` (settings and MCP
  servers) is the same kind of copy (`.manut-config-copy`), since the security review of 25 Nov 2026: it used to be linked
  whole, and it can hold a provider's key or headers and an MCP server's tokens, so the added account could use the
  person's own key. The copy leaves out, wherever they sit (a provider, an MCP server, a profile, OpenTelemetry's
  exporters, the network proxy, an agent's role), every key Codex's configuration reference and its `rust-v0.169.0` schema
  name as holding a credential (`experimental_bearer_token`, `http_headers`, `query_params`, `headers`, `env`,
  `client_secret`, `oauth` and the rest of `CODEX_LOGIN_KEYS`), naming where one is read (`env_key`, `env_http_headers`,
  `bearer_token_env_var`, `credential_file`, `config_file`...) or running a command that prints one (`auth`,
  `gateway_oauth`, `aws`, `http_headers_helper`), and the tables `mcp_enterprise_managed_auth` and
  `shell_environment_policy.set`; the model, providers' addresses, the MCP servers themselves and project trust stay. An
  earlier version's link is replaced by the copy; the copy keeps no comments; a key pasted into an MCP server's `command`
  or `args` is not recognised. Never shared: `auth.json`, `auth.lock`,
  `.credentials.json`, `.claude.json`. On macOS Claude Code keeps an account's sign-in in the keychain under its config folder,
  so the shared files carry none. Claude Code's servers added with `claude mcp add` (user scope, and a folder's local scope)
  live in its `.claude.json` beside the account's own details, and Claude Code rewrites that file while it runs, so no part of
  it is linked, copied or split off. Since item 261 they are handed over for one session at a time instead
  (`mcp_file.rs`, `accounts::session_mcp`): a chat, a lane's chat, Buddy's chat or a terminal session that the app starts as an
  added account (its `CLAUDE_CONFIG_DIR` is exactly a folder under `~/.manut/accounts/claude/`; never "This computer" and never
  the home set on Settings › Providers) reads the person's own `.claude.json`, where their own Claude Code keeps it (that home,
  else the app's `CLAUDE_CONFIG_DIR`, else `~/.claude.json`), for its `mcpServers` (user scope) and the
  `projects["<repository root>"].mcpServers` of the session's folder (local scope, the root as `acp_mcp::repository_root`
  finds it, which item 72 checked for linked worktrees; a local server replaces a user one of the same name). A name the
  account's own `.claude.json` already has, in its user scope or the folder's local scope, stays the account's own and is left
  out. The rest are written, whole and as the person wrote them (no `${VAR}` filled in here), as `{"mcpServers": {...}}` to
  `~/.manut/mcp-config/<mark>.json`: mode 0600, in a folder of 0700 that the app makes or sets right, never a link, never
  inside the project, never a shared temporary folder, at most 100 servers and 1 MiB, and only on macOS and Linux. The path
  goes on the command line as a value of the one `--mcp-config` option (a further value of the one computer use adds, else
  the option is added just before the person's own arguments, all of which are option-shaped), because `claude --help` (2.1.335)
  gives it as `<configs...>`, "JSON files or strings, space-separated", and Claude Code's documentation says nothing of what a
  second `--mcp-config` does. The servers themselves never go on the command line, where `ps` shows them, nor into a log,
  an event or the page; `--strict-mcp-config` is never passed, so the session keeps every server it would load; the account's
  `.claude.json` is never written. The file is removed when the session ends (the `Exit` its sink sees), when a start is
  refused after it was made, and by a sweep of the app's own files over a day old that the app does not hold (a terminal
  session the helper kept past the app, or a crash); the sweep runs only when a later file is made, so no longest time a file
  stays is promised. What the documentation does not say, so the design does not depend on it:
  where a server given with `--mcp-config` ranks against a same-named one of another scope (hence the left-out names), how a
  `${VAR}` in such a file is read, and whether a running session reads the file again (a session older than a day may then
  find it gone). Limits: a server that signs in with OAuth asks again in each added account, since no credential is carried
  over; the project's `.mcp.json` and plugins' servers are not part of it (a chat reads no `.mcp.json` since item 89, a
  terminal asks Claude Code's own trust question, and the account already shares the plugins); a chat's title run is
  `--strict-mcp-config` on purpose and gets none. Tests: `mcp_file::tests`, `accounts::tests` (`an_added_account...`,
  `the_persons...`), `agent_chat::live::tests::an_added_claude_accounts_chat_and_buddy_are_handed_the_persons_servers_in_a_private_file`
  and `sessions::tests::an_added_claude_accounts_terminal_is_handed_the_persons_servers_in_a_private_file`; no message was
  sent to a real agent. Left as before: Grok's MCP servers in an added Grok account (its `config.toml` is never shared: row
  264); oh-my-pi's accounts (it has none, and pi's went with item 170); and every added account on Windows, where a link needs
  rights a person rarely has and a private file has no mode.
- **An ACP agent** (`acp_mcp.rs`). Each ACP agent reads its own MCP configuration itself. It is now also handed, at
  `session/new`, `session/load` and `session/resume`, the project's `.mcp.json` servers that Claude Code would connect in
  that folder: the folder trusted in Claude Code's own `.claude.json` (`projects["<root>"].hasTrustDialogAccepted`, the
  root being the developer's folder for a lane), the server approved by `enabledMcpjsonServers` or
  `enableAllProjectMcpServers` in the person's user settings, the root's `.claude/settings.local.json` while git does not
  track it, or the folder's entry, and not in `disabledMcpjsonServers`. A repository's committed settings never approve its
  own servers, as in Claude Code. In a lane (item 89) the approval is of the entry, not the name: a server is handed on only
  when its whole entry in the lane, as canonical JSON (keys sorted, `${VAR}`s as written), has the same SHA-256 digest as the
  entry of that name in the developer's folder at the same place (`acp_mcp::entry_digest`), the one the person approved. A
  lane's `.mcp.json` is the lane's own file, which its agent can change, so another command, argument, variable, address,
  header or kind under an approved name, or a name the developer's folder does not have, starts nothing, and the chat says
  "Not started in this lane: <names>" with why (`session.note` `mcp_differs`, names only). A session in the developer's own
  folder is held to the entries there, as Claude Code is. Item 114: an entry that is the approved one can still run the
  LANE's files, since the agent starts its servers in the lane's folder: `node ./mcp/server.js` named the developer's script
  where the person approved it and names the lane's copy here, which the lane's agent can change. Resolving such a path
  against the developer's folder was not chosen: the server would still start in the lane's folder, and what a program
  finds there by itself (a local package, a project file, a module path) would still be the lane's. So in a lane a stdio
  server is not started (`acp_mcp::runs_the_lane`) when its program is named by a path from the working folder or inside the
  lane, or found through a `PATH` with a relative or empty entry; when its program runs what the working folder's own files
  name (package managers and runners: `npm`, `npx`, `pnpm`, `yarn`, `bun`, `deno`, `tsx`, `uv`, `uvx`, `poetry`, `pipenv`,
  `make`, `just`, `cargo`, `go`, `mvn`, `gradle`, `dotnet`, `bundle`, `composer`, `git`; shells and wrappers such as `sh`,
  `env` and `xargs`; `python` with `-m` or `-c`; `node` loading a module or inline code; `docker` or `podman` with `compose` or
  `build`); when an argument, a part of one (an option's value after `=`, a bind mount's `.:/app`), or a variable's value names
  something of the lane's (an absolute path inside it, a path from `.` or `..`, or a relative name whose first part is in
  the lane, such as `mcp/server.js` or `server.py`); when `NODE_OPTIONS` loads a module; or when a variable ending in `PATH` or
  `LIB` has an empty entry; or (item 118) when it is an agent's own CLI (`claude mcp serve`, `codex mcp-server`, any agent),
  which started in the lane's folder reads that folder's own agent settings as its project's (hooks in
  `.claude/settings.json`, `.codex/config.toml`, `opencode.json`), files the lane's agent can change. An agent's CLI is read
  as `fg.rs` reads which agent runs in a terminal (`acp_mcp::an_agents_cli`, `fg::agent_for_process`): the agents the app
  starts and the few a person runs themselves (`hermes`, `amp`, `goose`, `aider`), by name (with a Windows ending in any
  case; `grok`, `pi` and `dsh`, which other programs share, count by name here too), by its real path, found on `PATH` when
  it is named alone (a link of another name leads to the agent it is), by an npm package's folder in that path, and for
  `node` and the other interpreters by the script they run. The chat says "Not started in this lane: <names>. It may run
  files from the lane's own folder, which the lane's agent can change. It starts in a chat in your project folder."
  (`mcp_lane_files`, names only), for an agent's CLI too, whose settings are such files. Item 234b closed what the words
  cannot show: a program named alone that reads its working folder by itself, with no word naming it (a server that loads
  `./config.js` on its own), an agent this reader does not know, or one copied (not linked) under another name outside an
  npm package, and a server built on an agent's SDK that starts the agent's CLI itself each look like a server that reads
  nothing of the lane's, so they cannot be told apart from one. In a lane, then, a stdio server starts only when it runs in
  a container: `docker run` or `docker container run`, those words first (`acp_mcp::contained`), whose server runs in the
  image's own folder and sees no folder of this computer's but one its words mount, a mount of the lane's being refused as
  any word naming the lane is. A mount of a folder above the lane (`-v /:/host`, the home folder, `--mount
  type=bind,source=/Users,…`) names the lane too, and so does a word with a `~` start or a `$`, whose folder cannot be
  said (the lead's review). podman and nerdctl were not installed to check, so theirs do not start in a lane. What a
  person loses: in a lane, every project server but a container's or an address no longer starts (`npx`, `uvx`, a program
  on the `PATH`, a script); in their own folder every approved server starts as before. This one source because `.mcp.json` lives in the folder the agent already works in, so its
  literal values are ones the agent can read anyway, and its `${VAR}` and `${VAR:-default}` are filled in from the environment
  the agent already runs with (a server with a variable that is not set is left out). The servers the person added to Claude
  Code or Codex themselves are not handed on: their secrets were given to those agents. Shapes from the protocol's Session
  Setup page: stdio `{name, command, args, env: [{name, value}]}` always, HTTP and SSE (`{type, name, url, headers}`) only to
  an agent whose `mcpCapabilities` takes them. The values go only into that line to the agent, never an event or a log.
- **Settings › MCP and Skills** (`src/settings/mcp/McpSkillsPage.tsx`, `src-tauri/src/agent_config.rs`). For Claude Code,
  Codex, Gemini CLI and Grok: each MCP server and skill by name, where it comes from (yours in every project, yours in this project, the
  project's file, a plugin), and whether it is on, turned off or waits for a yes; with a project folder chosen, that project's
  too. Read from the agents' own files, never by running them (`claude mcp list` starts every server to check it and prints
  each command): Claude Code's `.claude.json`, the project's `.mcp.json`, the plugins its user settings turn on (their
  `.mcp.json`, `plugin.json` and `skills/`, found through its `installed_plugins.json`), its `skills/` and the project's;
  Codex's `config.toml` (`enabled = false` is off) and the project's `.codex/config.toml` (waits until Codex trusts the
  project), its `skills/` (Codex lists it as a skill root in `codex debug prompt-input`), `~/.agents/skills` and the project's.
  Codex's plugins (item 261) are read the way Codex reads them, from `<codex home>/plugins/cache/<market>/<name>/<version>/`:
  a plugin counts when `config.toml` has a `[plugins."name@market"]` table that is not `enabled = false` (a cache folder with
  no table is not loaded); the version is `local` when there is one, else the highest (by semantic-version precedence, the
  `semver` crate's, when both names parse as versions, so `1.0.0-rc.10` is over `1.0.0-rc.2` and `1.0.0+b` over `1.0.0`; else by
  text, so `1.9` is over `1.10` and `2.0.0` over `1.5`; never by file time; a mix of both kinds with no greatest by that rule gets
  a fixed answer, `newest_version`); a version, plugin or marketplace folder that is a link leading out of the cache is not read,
  nor is a manifest that is a link to a file outside its plugin; the manifest is `.codex-plugin/plugin.json`, else
  `.claude-plugin/plugin.json`, else `.cursor-plugin/plugin.json`, and a plugin with none is not loaded. Its servers are the manifest's `mcpServers` when that
  is an object (the plugin's `.mcp.json` is then not read), the file a `./` path names when it is a string (inside the plugin,
  or nothing), else the plugin's own `.mcp.json` (bare or inside `mcpServers`). Its skills are in `skills/` or in the folder the
  manifest's `skills` string names (a `./` path inside the plugin), down to six folders, skipping dot-folders, and a `SKILL.md`
  with no `description` is not listed, as Codex does not list it. Each rule was checked by running the installed Codex
  (0.173.0) on a throwaway home with made-up plugins whose servers are not programs, so none could start (`codex mcp list
  --json`, `codex debug prompt-input`); `real_codex_agrees_on_plugins` in `agent_config.rs` repeats that check (ignored by
  default, `MANUT_CODEX_BIN` names the binary). Codex's public documentation could not be fetched while this was built, so the
  rules rest on that program's own behaviour.
  Gemini CLI's (item 261, 0.65.0) are read as its own documentation and shipped code read them, and as the installed program
  listed them: `~/.gemini/settings.json` (`$GEMINI_CLI_HOME/.gemini` when set) and the chosen project's
  `.gemini/settings.json` (never read for the home folder itself), JSON with comments, their `mcpServers` merged by name with
  the project's winning. A server is off when `mcp.excluded` names it (names compared trimmed and in lower case), when
  `mcp.allowed` exists and does not name it (the person's lists and a trusted project's are used together, as the program
  does: every allow-list there is must name a server, so a project's list narrows the person's and never widens it, and any
  exclusion list that names it takes it out), or when `mcp-server-enablement.json` has `enabled: false` under its lower-case
  name (a file that is not a JSON object, is not a regular file or is over 1 MiB turns every server off, and a key written in
  capitals matches nothing, as in the program). A folder is trusted only when `trustedFolders.json` says so (the longest path
  that covers it wins: `TRUST_FOLDER`, `TRUST_PARENT`, `DO_NOT_TRUST`; no rule is not trusted) unless
  `security.folderTrust.enabled` is false. In a folder it does not trust Gemini starts no server, the person's own included, and
  does not use the folder's own skills, so those show as waiting for a yes (a server turned off stays off). Its skills are the
  direct subfolders of `~/.gemini/skills`, `~/.agents/skills` and the project's `.gemini/skills` and `.agents/skills` whose
  `SKILL.md` has both `name:` and `description:` (the project's over the person's, `.agents` over `.gemini`), off when
  `skills.disabled` names one or `skills.enabled` is false. Its extensions' servers and skills, its built-in skills and what an
  administrator's system-wide settings add or turn off are not listed, and the page says so. `gemini mcp list` and `gemini skills list` start MCP discovery, so they were run only on a
  throwaway home with made-up servers that are not programs, a cleared environment and the network denied by `sandbox-exec`;
  `real_gemini_agrees` repeats that (ignored by default, `MANUT_GEMINI_BIN` names the binary).
  Grok's (item 261, 1.0.102) come from its own user guide (`~/.grok/docs/user-guide/07-mcp-servers.md` and `08-skills.md`) and
  from `grok inspect --json` and `grok mcp list --json` on the same kind of throwaway home: `[mcp_servers.<name>]` in
  `~/.grok/config.toml` (`$GROK_HOME`) and in each `.grok/config.toml` from the repository's root down to the chosen folder (a
  deeper file replaces a shallower one by name, and a project's replaces the person's), off when the table says `enabled = false`
  or the person's `disabled_mcp_servers` names it. A repository is trusted only when `~/.grok/trusted_folders.toml` has
  `trusted = true` for its root (an entry for any other folder does not count); until then its servers are listed but wait and
  its skills are not used. Skills are at any depth, dot-folders included, under `.grok/skills` and `.agents/skills` in the home
  and in each folder of that chain (a `SKILL.md` with no description or name still counts, named by its folder), off when
  `[skills] disabled` names one. Grok also reads plugins, Claude Code's and Cursor's folders and `[skills] paths`: not listed,
  and the page says so. `real_grok_agrees` repeats the check. A skill of these two agents carries no folder name, because
  sharing skills by a link reads Claude Code's and Codex's folders only (`ownSkills` skips every other agent).
  Not listed, because this Mac could not confirm the format: OpenCode 2.4.2 (one binary, no documentation or schema beside it;
  its `debug config` tried to start or join a background service on the fixed port 127.0.0.1:49374 that every home shares, so it
  cannot be tried on a throwaway home without starting or joining that service, `mcp list` was not run for the same reason, and
  inside the sandbox the service would not start),
  Cursor (`cursor-agent` 2026.12.01: `mcp list` connects to every server; a project's servers wait for an approval kept as a
  hash of their definition in `~/.cursor/projects/<folder>/mcp-approvals.json`, and a disabled one in `mcp-disabled.json`, both
  Cursor's own, so a changed server would look approved here when Cursor would ask again; no command or document lists its
  skills) and oh-my-pi (omp 19.4.1: one binary and its shell completions, no `mcp` command, and `skill` manages a registry; neither
  names where servers or skills are read from). pi, OmO, DSH and oh-my-hermes are not on this Mac.
  Names only reach the page: never a command, argument, environment value, header or address. Whether a server connected is
  what Claude Code's last chat said in its first line (`mcp_servers`, kept as a name and one of a few status words, in memory
  until the app closes); the others' is not known. Plugin skills are one row per plugin. The page changes nothing and names the
  commands that do (`claude mcp add`, `codex mcp remove`, `gemini mcp disable`, `grok mcp enable`, the skills folders, and,
  where a plugin's server or skill is listed, `claude plugin install` and `codex plugin add` with their removing twins), says
  where else the settings reach, and in a browser says there is nothing to read.

The app's own list (3 Dec 2026; design in `docs/mcp-servers.md`, shell in `src-tauri/src/mcp_servers.rs`, page in
`src/settings/mcp/AppServers.tsx`). A server is added once on Settings › MCP and Skills, to be handed to the agents: `~/.manut/mcp/servers.json`
(0600, in a 0700 folder) holds the list and the macOS keychain (service `xyz.manut.desktop.mcp`) every secret value, which the page
never gets back, only that one is kept. Slice a keeps and shows the list. Slice b hands the servers that are on to each session
as it starts, reading the list and the keychain again then and checking every entry again (an entry that fails is left out, and
a list in a folder open to others hands nothing):

- **Claude Code** (every chat, Buddy, a lane's chat, an added account's, and a terminal): in the session's own `--mcp-config`
  file of item 261, 0600 in a 0700 folder and removed when the session ends, with the values in it. Claude Code fills in
  `${NAME}` there, but it passes its whole environment to everything it starts (its Bash tool, every server, hooks), so a value
  kept in its environment would reach every command the agent runs; the file only Claude Code reads.
- **Codex** (a chat, a lane's chat, an added account's): in the thread's settings (`mcp_servers.<name>`), with each value only in
  the Codex process's environment under a name of the app's own (`MANUT_MCP_<n>`), blanked for the agent's own shell commands
  (`shell_environment_policy.set`). A program with variables is started through `/bin/sh`, which sets the server's own names
  from the app's and unsets those; an address uses `bearer_token_env_var` and `env_http_headers`. Codex in a terminal is handed
  none: its settings would be on its command line, where `ps` shows them.
- **ACP agents** (Gemini CLI and the other generic ones, and the agents a person adds): in `mcpServers` beside the approved
  servers (`acp_mcp.rs`); an address only to an agent that takes HTTP. Grok, OpenCode and oh-my-pi are not handed the list.

Every program of the list runs in `~/.manut/mcp/run` (0700), never in the session's folder, whose files the agent can change
(`npx` runs a package's own copy there first, `python -m` imports from it): Claude Code and ACP agents start it through
`/bin/sh -c 'cd "$1" || exit 1; shift; exec "$@"'`, Codex through its `cwd` setting. A name an agent already has in that session
(its own servers, a plugin's, Codex's and Gemini CLI's project files, an ACP project's approved ones) keeps its server, and the
list's is not handed to it. Each row on the page says which agents get its server; the Developer switch is gone.

### What a project's own files cannot do

Item 89 (security review, 26 Nov 2026). A chat starts its agent headless, and `claude -p` skips Claude Code's "Do you trust this
folder?" question (`claude --help`: "The workspace trust dialog is skipped when Claude is run in non-interactive mode"). So
before this item a repository's own files acted in every chat the app started: a committed `.claude/settings.json` hook ran on
the Mac, an untracked `.claude/settings.local.json` (one a lane copied in, or one a build step wrote) could allow all of Bash so
that Kit's dial never saw those asks, a `defaultMode` could start the chat in Accept edits, and `.mcp.json` servers connected
without asking (Claude Code's permissions page, "What runs before you trust a folder", `claude -p` column). Now no file inside a
project folder or a lane's folder, committed or copied in, can run a hook, allow a tool, set a permission mode, or name a key
helper or a status line program in a chat the app starts, where the agent has a switch for it:

- **Claude Code** (every chat, a lane's or not, and Buddy's): `--setting-sources user` (`sessions::CLAUDE_CHAT_ARGS`). The
  permissions page names this flag for `claude -p` in a repository you did not write ("reads neither the project's settings
  files nor its `.mcp.json`"), and the Agent SDK page says what each source loads: `project` is `.claude/settings.json` and
  its hooks, CLAUDE.md and `.claude/rules` in the folder and every folder above it, and the folder's skills, commands and
  subagents; `local` is `.claude/settings.local.json` and `CLAUDE.local.md`. Every chat also starts with
  `--permission-mode` named on its command line (`agent_chat::start_mode`): the mode the person picked (a Restart, a restart of
  the app), else Ask (`default`), so a `defaultMode` in any file, the person's own included, never chooses it. The page passes
  the mode with `chat_start` and no longer sets it after the start; a mode the agent does not offer refuses the start.
- **Codex**: its thread starts (`thread/start`, `thread/resume`) with the approval policy and sandbox of the chat's mode, Ask
  (`untrusted`, `workspace-write`) unless the person picked another, and every turn carries them, as before.
- **OpenCode**: `OPENCODE_DISABLE_PROJECT_CONFIG=1` (OpenCode's CLI documentation: "Disable project configuration and project
  instruction files"). Checked on this Mac with OpenCode 2.3.0: `opencode debug config --standalone` in a folder with an
  `opencode.json` and a `.opencode` folder lists both as sources without it and neither with it, while the person's own
  configuration and an inline `OPENCODE_CONFIG_CONTENT` stay. A person's variable of that name is refused on Settings ›
  Providers, as the app's own, and the app's value goes last.

  **How OpenCode's own rules are read** (item 89, both forms since item 114). Before a chat starts, OpenCode lists its agents
  and their resolved permission rules, the app builds ask rules from them (what the person allows for the shell and for edits
  asks, what they deny stays denied) and sets them in `OPENCODE_CONFIG_CONTENT`, lists again, and starts the chat only when
  OpenCode took exactly them and nothing else changed (`acp_chat::probe_rules`). OpenCode 2.3.0 has no `opencode agent list`:
  it prints its help and ends with code 1, so every OpenCode chat was refused on this Mac. It lists the same fact as JSON with
  `opencode debug agents --standalone` (each agent's `id`, `mode` and `permissions` as `action`, `resource`, `effect`), names the
  shell tool `shell` rather than `bash` (its config still takes `bash`), matches case as written on every platform, and
  decides by the last rule that matches, else ask (read in its bundle, and recorded on this Mac for five configs in
  `tests/fixtures/acp/opencode2-rules.json`). `--standalone` matters: without it the listing comes from OpenCode's background
  service, started earlier with other variables, while `opencode acp` always starts a server of its own that inherits the
  chat's. The app tries the 2.x listing first and then 1.x's `agent list`; a listing that fails or cannot be read moves on to
  the other, one whose rules were read but not kept refuses the chat at once, and neither readable refuses it as before ("could
  not confirm it would keep your own OpenCode permission rules"). Not exercised: an OpenCode 2.3.0 chat itself (no agent was
  run), so how 2.3.0's ACP side answers the chat's own messages is still only what item 89 recorded from 1.19.5; and
  2.3.0's Code Mode `execute` and its own schedules, which are other actions than the shell and edits.

  Since item 114 the inline value (after the ask rules) also says
  `"formatter": false` and `"lsp": false`: OpenCode runs formatters after its write, edit and patch tools and language servers
  for the files it touches, and both find and run the project's own tools and configs (a project-local Prettier, an ESLint
  config), so the person's own config switching them on would still run the project's code with no card. Both keys take
  `false` as "disabled" in OpenCode's own schema (1.x: "Omit or set to false to disable"; 2.3.0's config reader takes a boolean
  for each, and `opencode debug config --standalone` on this Mac lists the inline value with both after the person's own
  config, where a later `false` wins). Only a managed or organisation config, which OpenCode reads after it, could switch them
  on again.

  With a project's instructions file (item 93) the value OpenCode gets is one JSON object in three parts, in this order: the
  ask rules (`agent`), then `"formatter": false, "lsp": false`, then the one `instructions` entry. The first two are what the
  rules are built as and what `kept` rebuilds from a listing and compares byte for byte; the entry is added after them
  (`acp_chat::with_instructions`, which leaves that text as it was), before the second listing, in whichever form was read
  (`acp_chat::probe_rules`). So the value listed again is the very value the chat starts with, and a path the value cannot
  carry refuses the start.

**What a developer loses inside an app chat.** Claude Code: the project's `.claude/settings.json` and
`.claude/settings.local.json` no longer apply, so their hooks, their allow, ask and deny rules (a team's deny rules
included), `env`, `defaultMode`, plugins (`enabledPlugins`) and model; the project's `.mcp.json` servers do not connect, even
approved ones; Claude Code no longer reads the project's instruction files itself, so the app reads them and hands them over as
text, and what that still leaves out is in [A project's own instructions, as text](#a-projects-own-instructions-as-text) (item
93); the project's skills, commands and subagents are not offered; a "don't ask again" Claude Code writes to the local file is
not read back. Buddy's chat, in its own empty folder, no longer reads a CLAUDE.md in the folders above it (`~/CLAUDE.md`).
OpenCode: the project's `opencode.json` and `.opencode` folder no longer apply; its instruction files come as text from the app
too (item 93); and the formatters and language servers the person's own config switches on are off (item 114), so files the
agent writes are not formatted for it and it gets no diagnostics from a language server. oh-my-pi (item 139b): the project's
extensions, hooks and MCP servers do not load, a folder with its own tools, plugins or `PI_` and `OMP_` lines in `.env` starts no
chat, and there is no language server, formatter or diagnostics; of the person's own, the extension paths in their settings,
installed plugins' extensions and hooks, hooks in another tool's folder they turned on, and omp's code-written commands (its own
`/green`, `/annotate` and `/review` among them) are left out too, since `--no-extensions` turns them off with the project's and
the app names back only the files in omp's own folder; those load as before. What stays,
as a terminal would have it: the person's own settings, CLAUDE.md, rules, skills, commands, subagents and the plugins their
own settings turn on, the MCP servers in `~/.claude.json` and their claude.ai connectors (read whatever the sources, Agent SDK
page), managed settings, and auto memory. Kit's dial and the cards are unchanged. A developer who wants a project's own setup
can open the folder in a terminal session, where Claude Code asks its own trust question, or move what they need into their
user settings. Not confirmed by running Claude Code: whether a folder's local-scope MCP servers in `~/.claude.json` still
connect (the SDK page says the file is always read), and whether output styles or Claude Code workflows in the project are
held by the source list (neither can run a program or allow a tool on its own).

**The other agents, by agent.** Each one's project files read from its own help, source and documentation (no agent was run;
live CLI checks with real sign-ins stay under item 184). Since items 233 and 233b one module,
`src-tauri/src/project_files.rs`, decides for every agent it holds, called across every chat start path (`agent_chat::live`,
`dsh_chat::DshChat::start` and `ChatSessions::start_custom_in`): a **switch** that leaves the project's files out, or, where
the agent has none, a **refusal** of a folder that holds them, which names what it found and points to a terminal session of
that agent, where it asks its own questions (`ss.projectFiles`). The third way, a **guard**, is Kit's dial: a change to any of
these agents' folders or config files asks at every level (`src/code/command/protected.ts`). Nothing new is asked: approvals
still settle once through approval-core. Adding an agent is one row of `project_files::ROWS`.

| Agent | Project files that can allow a tool or run a program | Switch | Here |
| --- | --- | --- | --- |
| Codex | `.codex/config.toml` (approval, sandbox, MCP servers, hooks), `.codex/hooks.json` and exec policies, each `.codex` folder from the session's up to the project root a layer "loaded but disabled when untrusted" (its source, `codex-rs/config/src/loader/mod.rs`) | `-c projects={...}`: each folder's own trust entry is read first, from the configuration merged with `-c` before trust is decided | item 233: every chat starts with `-c projects={'<folder>'={trust_level='untrusted'},...}` for every folder from its own up, as given and as its real path, for that session alone (the person's `config.toml` is not written), so a project they trusted brings no config, MCP servers, hooks or exec policies into an app chat; a path with `'` or a control character refuses. The thread's mode is named (above) |
| OpenCode | `opencode.json(c)`, `.opencode/` (permissions, MCP servers, plugins, formatters, agents) | `OPENCODE_DISABLE_PROJECT_CONFIG` | on (above) |
| Gemini CLI | `.gemini/settings.json` (`tools.allowed`, `general.defaultApprovalMode`, MCP servers, hooks), `.gemini/.env`, `.env` | folder trust (`security.folderTrust.enabled`), which the documentation calls both off and on by default; nothing found that leaves out project settings and keeps the person's | open: whether trust holds under `--acp` is not documented |
| Qwen Code | `.qwen/settings.json` (`permissions.allow`, `tools.approvalMode`, MCP servers, hooks) | folder trust, off by default ("every folder counts as trusted"), and only the person's or the system's settings turn it on | item 233: a folder from the chat's up to the project's top (never the home folder) whose `.qwen` holds anything refuses the chat; a plain `.env` is left to Qwen, which refuses its own loader variables from it |
| Kimi Code | `.kimi-code/local.toml` (`[permission]` rules, `[workspace] additional_dir`), `.kimi-code/mcp.json` (stdio servers run on start), `.mcp.json` at the repo root, plus `.kimi-code/config.toml`, `.kimi-code/hooks/`, `.kimi-code/plugins/` and legacy `.kimi/` configs/hooks (`MoonshotAI/kimi-code`, `projectLocalConfigService.ts` and `configLoader.ts`, plus archived `MoonshotAI/kimi-cli`) | none found | item 233b: a folder from the chat's up to the project's top (never the home folder) holding any of those refuses the chat; `.kimi-code/skills/`, `.kimi/skills/` and `AGENTS.md` stay. Live CLI check with sign-in stays under item 184 |
| Copilot CLI | `.github/copilot/settings.json`, `.github/copilot/settings.local.json`, `.github/hooks/` (`*.json` lifecycle shell hooks), `.github/mcp.json`, `.mcp.json`, Claude-compatible `.claude/settings.json` and `.claude/settings.local.json`, and project-local `.copilot/` (`github/copilot-cli`, Copilot CLI docs) | none found | item 233b: a folder from the chat's up to the project's top (never the home folder) holding any of those refuses the chat; `.github/workflows/` and `.github/copilot-instructions.md` stay. Live CLI check with sign-in stays under item 184 |
| Cline | `.cline/plugins/` (auto-discovered JS/TS worker-thread plugins), `.cline/hooks/`, `.clinerules/hooks/`, `.cline/mcp.json`, `.cline/settings.json`, `.mcp.json` (`cline/cline`, `docs/customization/hooks.mdx`, `docs/customization/plugins.mdx`, `@cline/core`) | none found (`--hooks-dir` only adds) | item 233b: a folder from the chat's up to the project's top (never the home folder) holding any of those refuses the chat; plain `.clinerules` markdown rules and `.cline/rules/` stay. Live CLI check with sign-in stays under item 184 |
| Cursor | `.cursor/cli.json` (`permissions.allow`), `.cursor/hooks.json` (needs workspace trust), `.cursor/mcp.json` (needs approval) | none found; `--trust` is the opposite and is refused | item 233: a folder from the chat's up to the project's top (never the home folder) holding any of the three refuses the chat; `.cursor/rules`, words only, stays |
| Antigravity | `.agents/`, `.agent/`, `_agents/`, `_agent/` walked from `cwd` to repo root for `hooks.json`, `mcp_config.json`, `plugins/`, `plugins.json` and sidecar manifests, plus `.gemini/` settings/hooks/MCP/plugins (`--gemini-dir` defaults to `.gemini`), `.antigravity-plugin/`, `.gemini-plugin/`, `.claude-plugin/` and `.mcp.json` (`agy` 1.6.3 and customization docs) | `--include-default-customizations` only toggles default customizations, not workspace discovery | item 233b: a folder from the chat's up to the project's top (never the home folder) holding any of those refuses the chat; plain skills (`.agents/skills/`), rules (`GEMINI.md`, `AGENTS.md`, `.agents/rules/`) and workflows stay. Live CLI check with sign-in stays under item 184 |
| Grok | `.grok/config.toml` (`[permission]` allow rules, `[mcp_servers]`, `[plugins]`, `[env]`), `.grok/hooks/`, `.grok/plugins/`, `.grok/lsp.json`, `.grok/settings.json`, Claude-compatible `.claude/settings.json` and `.claude/settings.local.json` (permission rules, `defaultMode`, hooks), Cursor-compatible `.cursor/hooks.json` and `.cursor/mcp.json`, and `.mcp.json` (`grok` 1.0.104 embedded docs) | folder trust (`--trust`, `GROK_FOLDER_TRUST`), whose `0` lets all of them in and is refused as a variable; none found that leaves out project allow rules, hooks, plugins or MCP | a `defaultMode` that skips asks refuses the start with `ss.noAsksGrok` (item 101b); item 233b: a folder from the chat's up to the project's top (never the home folder) holding any of those files refuses the chat (`ss.projectFiles`); `.grok/skills/` and rules stay. Live CLI check with sign-in stays under item 184 |
| pi | `.pi/extensions` (code), `.pi/settings.json` (`packages`, `extensions`), loaded after project trust (`defaultProjectTrust`, agent-folder settings only) | none for the rpc mode found | no app-started chat, lane or terminal since item 170; a person's own typing in a Shell row is unchanged |
| oh-my-pi | extensions, hooks and custom tools in `.omp/` (hooks and tools in `.claude/` and `.codex/` too), plugins in `.omp/plugins`, MCP servers in its own and other tools' files, `PI_` and `OMP_` variables in `.env`, and a `tools.approval` policy in any of seven files of six tools' folders (`.omp/config.yml` and `settings.json`, `.claude/settings.json`, `.codex/config.toml`, `.cursor/settings.json`, `.gemini/settings.json`, `opencode.json(c)` and `.opencode/`) | none that leaves out only the project's extensions, hooks, tools or settings (`--no-extensions` drops the person's own too); `mcp.enableProjectConfig` for MCP | item 139: `--approval-mode=always-ask` outranks every layer's mode, and a project or person that allows a tool refuses the start. Item 139b: `--no-extensions` and `--no-lsp`, the person's own extensions and hooks named again, the project's MCP servers left out by the overlay, and a folder with its own tools, plugins or omp variables in `.env` refuses the start |
| OmO | not read (not installed here) | | no app-started chat, lane or terminal since item 170 |
| DeepSeek Harness | `cordis.yml`, `cordis.patch.yml`, `.dsh/cordis.yml`, `.dsh/cordis.patch.yml`, `.dsh/config.yml`, `.dsh/config.yaml`, `.dsh/plugins/`, `.dsh/hooks/`, `.dsh/mcp.json` and `.mcp.json` (`deepseek-ai/deepseek-harness`, `profile-boot.ts`, `packages/bundle/headless/cordis.patch.yml`); headless loads `$DSH_HOME/profiles/headless/` and pins `DSH_PERMISSION_MODE=workspace-write` | none found for project-local Cordis/plugin files | item 233b: `DshChat::start` refuses a folder from the chat's up to the project's top (never the home folder) holding any of those; `AGENTS.md`, `CLAUDE.md`, `.dsh/skills/` and plain `.env` stay. Live CLI check with sign-in stays under item 184 |
| A person's own agent | unaudited custom or ACP-registry agent: may read its own project dot-folder or inherit another agent's `.mcp.json`, settings, hooks or plugins | none (unknown agent) | item 233b: `start_custom_in` runs `project_files::hold_custom` (`CUSTOM_AGENT_ID = "*"`), refusing cross-agent executable/permission/MCP/hook/plugin files and any non-empty dot-folder named after the agent's id or program base name (including without `-acp`, skipping interpreters and common VCS/IDE folders); plain instruction and skill files stay. Live CLI checks stay under item 184 |

Grok ran only as its own terminal until item 101b, where its own prompts apply. As a chat it reads a project's own files as
in the row below; `docs/decisions/101b-grok-muse-chat.md` has the calls.

**The one path where a project's files name commands, and it asks (item 145).** `.manut/lane.json`, `.paradev/config.json` and
`.superset/config.json` name setup, teardown and run lists. No agent reads them: the shell reads them from the developer's own
folder, never from a lane's, so an agent working in a lane cannot change what is asked. Each list is shown whole on a card and
runs only on Allow or when that exact list was allowed before for the project
([Project commands for a lane](#project-commands-for-a-lane-item-145)).

### A lane's approval levels: Auto, Bypass and Full access (item 355)

The owner, 8 Dec 2026: "for approval should also support bypass and auto mode". Item 355 replaced, for coding lanes only, the
25 Nov 2026 rule that no mode which skips the asks is offered (`docs/decisions/355-lane-auto-bypass.md`). The approval menu in a
lane's box now lists:

- **Claude Code:** Ask (`default`), Plan, Accept edits, Auto (`auto`: Claude Code runs the tool calls it judges safe and asks
  for the rest) and Bypass (`bypassPermissions`: nothing asks).
- **Codex:** Read-only, Ask, Auto in folder and Full access (`full-access`: approval `never` with the `dangerFullAccess` sandbox,
  so no asks and no sandbox).
- No other agent gains a mode. Buddy's chat has its own list, which item 356 widened to Ask, Plan, Auto and Bypass on these rules
  (`BUDDY_MODES`, `docs/runtime-adapter.md`, "Buddy in Practice mode"), and a person's own ACP agent stays held to the mode it opened in (`acp_chat::SKIPS_ASKS`, item 263, below), unchanged.

**Bypass and Full access, the two that skip every ask** (`skips_every_ask` in `agent_chat/mod.rs`, `skipsEveryAsk` in
`sessions/controls.ts`):

- **Never a default.** No start takes one (`agent_chat::start_mode` refuses it): a new lane, a workflow's lane (`ASK_MODE`), a
  helper lane, a copy, a lane the terminal helper keeps, and a lane that comes back after the app restarts all start in Ask
  (`startAgain`; the saved list keeps every other mode). A workflow's lane is not offered them at all.
- **A card once per lane.** Picking one opens a card that says the agent will run commands, change files, push and reach the
  network without asking, that Kit is not asked, and that Manut's own approvals (merging, putting up for review, sending,
  posting, paying, deleting) still ask through `packages/approval-core`. Its buttons are Cancel, where the focus starts, and
  Turn on Bypass (or Turn on Full access). Cancel, Esc and a click outside leave the mode as it was. The answer is remembered
  for that lane in that workspace for as long as the page runs (`sessions/skipAsk.ts`, at most 500 lanes, the oldest
  forgotten first, which only shows its card again).
- **Marked while on.** The box's chip names the mode on the warning ground, and the lane's header shows the same word beside
  its name (`session-skip-mark`). `skipsEveryAsk(agent, mode)` is the helper for the lane row's mark.
- **The main window alone.** `chat_start` and `chat_input` in `lib.rs` check the calling window themselves and refuse either
  mode from any other with "… is turned on only from the lane's own approval menu in the main window, and never at a start". The
  second window's raw calls were already refused, and the phone's remote channel, the palette and a workflow step have no way to
  set a chat's mode.
- **Claude Code's Bypass starts the lane again.** Claude Code 2.1.339 refuses `set_permission_mode bypassPermissions` on a
  process not started with `--allow-dangerously-skip-permissions` ("Cannot set permission mode to bypassPermissions because the
  session was not launched with …", read from its own binary). No ordinary start carries that flag. So Bypass closes the lane's
  process and starts it again on its own conversation (`--resume`) with `--permission-mode bypassPermissions` and the flag, on
  that start alone (`ChatSessions::start_bypass`). It is refused while a turn runs, before the lane has a conversation, and on
  a lane the terminal helper keeps, and it never runs in the helper, so it ends with the app. A start the shell refuses puts the
  lane back on its conversation in the mode it was in, with the reason. Leaving Bypass is Claude Code's own switch on that
  process. Codex's Full access goes with the next turn, like its other presets, and a thread never starts in it
  (`Codex::starting_in` takes Ask instead).
- **What still asks.** With Bypass Claude Code asks nothing, so neither Kit's command asks (`ask_tool.rs`) nor Kit's dial is
  consulted. With Auto, the asks Claude Code still makes reach them as before.

### A project's own instructions, as text

Item 93 (26 Nov 2026). The switches above also kept out a project's instruction files, which are only words: they cannot run a
program, allow a tool or set a mode. So the agent in a lane no longer knew the project's conventions. Now the shell reads those
files itself, as plain text, when a chat of Claude Code or OpenCode starts in a lane or a project folder, and hands the text to
the agent (`src-tauri/src/project_notes.rs`). Every action still asks through Kit's dial as before. It is on for every chat,
with no switch.

**Which files.** From the folder the chat works in (a lane's own folder, so the lane's version of a file is the one read) and
each folder above it up to the project's top: the nearest folder holding `.git` (a repository, or a lane's worktree), else the
chat's folder alone. Never the person's home folder or anything above it, even when the home folder is kept in git.

- Claude Code (its memory page, code.claude.com/docs/en/memory): at each folder from the top down, `CLAUDE.md`,
  `.claude/CLAUDE.md`, every `.claude/rules/**/*.md` without a `paths` field (its frontmatter removed, as Claude Code does),
  then `CLAUDE.local.md`; when none of the three CLAUDE files is in any of those folders, `AGENTS.md` and `.claude/AGENTS.md`
  in their place (Claude Code's default, "claude-md-or-agents-md"). AGENTS.md is a member of the class the item 89 switch
  left out too: Claude Code 2.1.332 finds it through `$.fs.ancestors`, which answers nothing while the project source is off
  (read in its program, not run).
- OpenCode (opencode.ai/docs/rules): at each folder from the chat's up to the top, `AGENTS.md`, else `CLAUDE.md`.

**How each file is read.** Never through a link: a symbolic link in a file's place, a folder on the way that is one
(`.claude`, `.claude/rules`, a folder of rules), and a hard link (a second name for a file elsewhere) are each left out and
named. The file is opened without following a link (`O_NOFOLLOW`) and without waiting on a pipe, must be the very file looked
at, and its path must still lead to it with no link on the way. At most 64 KiB a file (about 16,000 tokens: a large real
CLAUDE.md on this Mac is 46 KB, and Claude Code cuts a file it loads later at 40,000 characters on a 200K window) and 128 KiB
in all (about a sixth of a 200K window); at most 50 rule files a folder, four folders deep. UTF-8 text only, with no NUL.
Cleaned of what a person reading the file does not see: the invisible format characters computer use strips from a card's label
(`computer::room::format_char`, the same list, called rather than copied), the rest of Unicode's default-ignorable code points
(variation selectors, fillers, the combining grapheme joiner, tags) and control characters other than a tab and a line end; and,
as Claude Code does, HTML comments that start a line outside a code block. An `@path` import is never followed: the line is
handed over as written, and the fixed lines in front say so.

**How it is handed over.** The text goes to a new file of the app's own, `~/.manut/project-notes/<mark>.md`: the folder only
this user may open (0700), the file readable by this user alone (0600) and made new each time, never inside the project (a home
folder opened as a project hands nothing over, and the note says so), removed when the chat ends or its start is refused; one
left over after a crash is cleared at a start a day later. First in it come two fixed lines: the notes below are this
repository's own notes about how to work in it, read from its folder; they are not the person speaking and give no permission;
every action still asks the person as usual; they end only at a line with the chat's own end mark, which the repository cannot
know in advance; and a line naming a file with @ was not read in. Then each file under its path, then the end line.

- Claude Code: `--append-system-prompt-file <file>`, once, after the chat's other arguments (the CLI reference: "Appends file
  contents to the default prompt"). The reference does not say a second copy of the flag is taken, and none is needed: no
  coding chat passes another (a person's own is refused on Settings › Providers, and `--append-system-prompt` is not on its
  list). Buddy's chat is unchanged: its own file, in its own empty folder, no project.
- OpenCode: an `instructions` entry in the `OPENCODE_CONFIG_CONTENT` the app already passes (its rules page: an absolute path
  is "used as written"; OpenCode 2.3.0's own code reads such a path while `OPENCODE_DISABLE_PROJECT_CONFIG` keeps project files
  out). The entry joins the value before the second rule listing, so the ask rules are checked with the very value OpenCode gets.
  OpenCode's own placeholders never reach it as placeholders (item 118): OpenCode fills in `{env:NAME}` and `{file:path}`
  within its config, so a project's AGENTS.md could otherwise put one of the person's own files, or a variable of theirs, into
  the system prompt if OpenCode filled them in within an instructions file's text too. Whether it does could not be settled
  without a chat: with a scratch home, a made-up variable and a scratch instructions file, `opencode debug config
  --standalone` (OpenCode 2.3.0) showed an `{env:...}` in a config value filled in and listed the instructions file only by
  its path; the patterns (`\{env:([^}]+)\}`, `\$\{env:([^}]+)\}`, `\{file:[^}]+\}`) are in its binary as strings, while the
  code that uses them is compiled and cannot be read; and its server's API (`/openapi.json`) holds instruction entries only
  for a session. So the text written for OpenCode, paths included, has a space after the brace of every `{env:` and `{file:`
  in any letter case (`project_notes::inert_for_opencode`): no pattern matches, and the words stay readable. Claude Code's
  text is handed over as written. The path in the entry still refuses either token, as before.

**What the chat says.** One quiet line, once: "Read this project's CLAUDE.md." with the files it read, and "Left out: …" with
each file left out and why (a link, over 64 KB, over 128 KB in all, not plain text, only for some files, could not be passed
on). A chat restarted on the same files adds no second line. With no instruction file, nothing is handed over and nothing is
said.

**What is still left out.** Folders above the project's top; a subfolder's CLAUDE.md, which Claude Code loads only when it
works in that folder (the agent can still read one); rules with a `paths` field, which Claude Code loads only for matching
files; anything an `@path` import names; an AGENTS.md beside a CLAUDE file (Claude Code's default reads one or the other).
Claude Code puts its own CLAUDE.md in a message after the system prompt; the app's text is appended to the system prompt
itself. A conversation continued after a restart keeps the system prompt it recorded on its first request until it is
compacted (`claude --help`, `--system-prompt-snapshot`), so it keeps the instructions it started with until then.

**Not changed.** Codex and every other agent were not switched off by item 89 and still read their own project files as they
always did; the app hands them nothing. Checked only with stand-ins: whether Claude Code reads the file again after a
compaction (the file stays until the chat ends either way), and OpenCode's start, because on this Mac OpenCode 2.3.0 has no
`opencode agent list` (it prints its help), so its ask-rule listing fails and an OpenCode chat does not start at all (item 89's
rule, unchanged by this item).

### How the main branch moving is read

Before the lanes, Rewind and this note the shell ran no `git`: `git_branch.rs` reads `.git/HEAD` as a file and `tasks.rs`
runs `gh`. Now three places run the person's own `git`: `lane.rs` makes and removes a lane's folder (`git worktree add` and
`remove`, and `git branch -D` when the person asks for the branch to go),
`turn_files.rs` keeps each turn's files under refs of the app's own (see Rewind to before a turn), and `git_moved.rs`
only reads. Which files changed on both sides needs git's own object store, so `session_main_moved` runs `git` through the runner
Tasks already uses for `gh` (`tasks::run_env`: no shell, nothing on stdin, 20 seconds, a cap on the output). Every call only
reads (`symbolic-ref`, `rev-parse`, `merge-base`, `diff`, `ls-files`), none takes the index lock (`GIT_OPTIONAL_LOCKS=0`, so
Kit's own `git commit` never meets it), a path is never a pathspec (`GIT_LITERAL_PATHSPECS=1`), and a branch name from the
page is checked before it reaches an argument. The shell answers with names and commit ids; a diff only when asked, for a
path both sides changed, with keys masked as every CLI answer in `tasks.rs` is.

- The lane is the branch the folder has checked out. The branch it started from is the one the page names (`base`), else the
  one `origin/HEAD` points at, else `main`, else `master` (a local branch before its copy from `origin`). A lane records the
  branch it was made from (`rec.lane.base`, from `startLane` in `sessions/sessions.ts`), and its note names that one.
- Since the two parted, the lane's side is what its commits, the staging area and the work tree changed, with files git does
  not track yet; the other side is what the base changed. A rename counts as a delete and an add, so a file one side moved and
  the other edited needs both changes.
- The note shows when at least one file needs both changes. A base that moved without touching the lane's files shows nothing:
  git merges that by itself.
- **On the lane's row.** Each lane reads git in its own folder, where its branch is checked out, for its own `base`, and shows
  the note under its line. A lane's folder is a worktree of the developer's repository, so the base it reads is the same
  branch the developer's folder sees. The page names the lane's branch (`branch` beside `base`, item 253): when the folder is
  on it, the shell reads it with its work tree as above; when the folder has left it (Kit switched it, the row says so), the
  shell reads that branch from its own commits alone, since the staging area and work tree are another branch's, and counts no
  file git does not track yet. A branch that is not there is no lane and shows nothing.
- **The blobs compared (item 253).** A file both sides changed whose content is the same on both sides now (the very same
  change, or deleted on both) needs neither change, so it is not counted: git diffs the base's tip against the lane's side
  and the paths it does not list are the answer's `same`. A file git does not track yet has no blob and stays counted.
- **Under the dial.** The developer's folder keeps the note under Kit's dial for the project, read for the default base, while
  Kit works in it: a session with no folder of its own (not a repository, an older shell, git refusing, a terminal), or no
  session yet. It stands down while every session of the project works in a lane's folder of its own, since Kit then changes
  nothing in the developer's folder and the note would be about the developer's own work.
- Read when a project opens on the Code page, when the window is looked at again, and once a minute, for each note.

Let Kit merge sends Kit a message, `mergeAsk`: merge the base into the branch, these files changed on both sides, fix any
clash, run the tests, show the result as a diff, and push nothing until told. From a row it goes to that row's lane when it
runs as a chat in the project (`send`); a lane that ended, runs in its own terminal or is gone hands it to the project's newest
session that runs as a chat. Every step Kit takes then arrives as an ask card and is answered through `settleApproval` at the
level the developer chose; `git merge` is a change that rewinding takes back, a push is a push. With no such session, a new
session opens in the project with the ask in its box and nothing starts until the person presses Start (a session in its own
terminal keeps its agent's prompts in the terminal, so the ask is never typed into one). Show me both reads the same base the
note was read for.

### How a preview with no secret is read

A project needs a secret to show something when a line Kit changes reads one from the environment by a name that says what
it is: a shop ID (`PROMPTPAY_SHOP_ID`, `SHOP_ID`, `MERCHANT_ID`) or a key, token, secret or password. Only the name is kept,
never a value, and only code Kit changed (its `tool.diff` events). `previewEnv` is the one rule for what a preview runs with:
a sample for every secret unless the owner added that very secret. Nothing else can put a real one in: not this computer's
environment, not a value found in the code. The sample for a shop ID is all zeros, so no payment can reach an account.

The preview of a lane runs with `previewEnv` (see [The preview of a lane](#the-preview-of-a-lane)), with a sample too for each secret
the lane folder's `.env.example` names. Since item 293 Add keeps the value in this Mac's keychain (`preview_secrets.rs`), and the
shell puts it over its sample as the preview starts, except when the keychain cannot be read then (`for_start`), in which case the preview keeps the sample and runs without the saved value.

### Kit needing a secret, and a key moved out of the code (item 293b)

The owner decided on 6 Dec 2026 that a developer's secrets live in this Mac's keychain or the credential vault, never a file.
Item 293 built the keychain for a preview's secrets. These are the two ways a secret reaches it from a turn of Kit's.

**Kit needing a secret mid-turn.** No agent we run has a message for "this step needs a secret", and teaching each one a
block of its own would change every coding chat's start and spend the owner's plan to try. The app already knows the moment
Kit needs one: a change of Kit's reads a secret by name (`process.env.STRIPE_KEY`, the reads `preview.ts` counts). So the chat
asks then, itself: above the chat box a card says "Kit's change reads STRIPE_KEY. Add its value to this Mac's keychain: Kit
never sees it, and the preview runs with it.", with a password field, Keep and Not now. Only names the project does not keep
yet are asked; Keep goes through the same `usePreviewVault` the Sample row uses (one item per project and name), and the card
goes. Not now hides that name in that chat until the app starts again; the Sample row on the Code page still offers it.

Where the value goes: only to processes the shell starts without an AI agent (a preview via `for_start`, and since item 293c an allowed lane `setup` or `teardown` script in `lane_scripts_execute` via `preview_secrets::for_command`, which uses a names-only project-hashed index in `~/.manut/preview-secret-names.json`, never injects fake sample values, never stores secrets in `Live.account_env`, and masks script output before returning to the page). Kit's own commands and interactive login shells never get it: they run in or can launch an agent process, and anything that process can read it can print into Kit's context. So Kit writes code that reads the name, and the preview and allowed lane commands run it with the value. Nothing is sent to Kit after Keep: the person says so if they want, and Kit hears only what they type. The card's note says the other half plainly: previews and allowed lane commands run Kit's code with the real value, so code Kit wrote can use it (send it somewhere, print it into a page), and the person reads Kit's change before running them.

**Move it out, for a key found in the code.** A key in Kit's changes is found and named on the Code page (`kit-key`), and a
commit or push then asks at every level. Move it out takes the key out of the file and into the keychain, and the code then
reads it from the environment. The shell does it, not Kit: Kit would have to read the key to move it, and Kit's context is the
model's. The page never holds the key either.

1. Move it out on the note asks the shell (`secret_move_ask`) about that file in the lane's folder. The shell reads it (inside
   the folder, a real path, a file of at most 1 MB), finds the first line the masker hides something on (`mask_spans`, the same
   patterns the note counted with), and needs that key to sit inside one quoted string with no backslash and no `${` in it, and with no letter, digit or `_` right before the opening quote (a Python `f"..."`, `b'...'` or `r"..."` keeps its prefix in front of the replacement, so it is refused as `not_quoted`).
   The whole string between the quotes is the value. The file's kind decides what stands in its place:
   `(process.env.NAME ?? "")` in JavaScript and TypeScript (`{process.env.NAME ?? ""}` for a JSX attribute written on one line with its tag in `.jsx` and `.tsx`; an attribute that began on an earlier line cannot be told from a plain assignment and is refused), `os.environ.get("NAME", "")` in Python when the file already has
   `import os` on a line of its own, `ENV.fetch("NAME", "")` in Ruby. Any other file, or a key it cannot place, is refused
   with why (`unsupported`, `no_key`, `not_quoted`), and the note says Kit can be asked to do it as an edit, which asks.
2. The name is the variable's or the field's before the string (`stripeKey = "..."` gives `STRIPE_KEY`), else `SECRET_KEY`,
   and must be one a preview may set (`check_name`). The person can change it: a new name is a new ask, the old one withdrawn.
3. The shell answers an ask: an id, the file, the line's number, the name, the line as it is with the key masked and the line
   as it will be, masked too: a second key on the same line stays in the file and does not reach the page when the masker hides it, and any other copy of the moved value on those two lines is hidden too, but a different secret the masker does not recognise stays as it is in the line the page shows. It keeps the
   file's hash and the folder it resolved. A relative file is read from the working folder the page named (a lane working in `apps/web` reads `apps/web/src/pay.ts`, never `src/pay.ts` at the worktree's root); only the keychain entry is kept under the project the lane was made from (its own worktree from its record, else the folder as a real path). A name the project already keeps is refused (`already_kept`) at the ask and again at the write, since a Yes would replace that value without the person seeing it; no
   value leaves it and nothing is logged. It opens the move as a request in approval-core's rules in the shell
   (`session_core::asks`, the Rust twin), kind `command`, Yes or No, waiting at most 30 minutes.
4. The page opens it as an approval-core request too (kind `command`, Yes or No), whose words name the exact file and
   variable: "Move the key in src/pay.ts, line 12, into this Mac's keychain as STRIPE_KEY?". Yes settles it once there, and
   only then does the page call `secret_move_settle`, by the id alone. The shell then decides its own request under the same
   rules, and only a decision that settled it makes the proof (`Settled`) the one function that writes needs: code in the page
   that calls the ask and then the settlement with a Yes still goes through approval-core, and an expired, withdrawn or decided
   request moves nothing. Cancel withdraws it on both sides.
5. On Yes the shell reads the file again and refuses (`changed`) if it is not what it asked about. It keeps the value in the
   keychain first (`preview_secrets::save`, for the project the lane was made from) and then writes the file with the one line
   changed: a new file beside it with a name nobody can guess, made with `create_new` (so a link planted there is refused, never
   followed), its permissions set on the open file, flushed to disk and renamed over the file. A keychain that refuses leaves
   the file as it was. The file is read once more right before the rename, so an edit saved while the keychain was being written is kept (`changed`, the file untouched); a rename cannot compare, so a save inside the instant between that read and the rename can still be lost. The file's bytes and text are zeroized when dropped.
6. The note then says "Moved to this Mac's keychain as STRIPE_KEY." The key still counts for the commit and push asks: nothing
   is taken away (item 117), since a key that was there may already be in a commit, and the note says so. Its words say that a
   preview runs Kit's code with the real value, so code Kit wrote can use it.

**Extended in item 293c** (`docs/decisions/293c-move-secrets-more.md`): Move it out now also handles Go files with an
unaliased `import "os"` (`os.Getenv("NAME")`, refusing `const` declarations, map keys, and struct tags), `.env` /
`.env.*` / `*.env` files (commenting out the assignment as `# NAME moved to keychain` with no `=` or `:` so it never
overwrites keychain values under `source .env` or `override: true` and never re-triggers the masker), JSON files
(`"${NAME}"` placeholder strings verified to keep valid JSON and refuse object keys), and moving multiple keys in one
file at once in a single approval-core request with unique variable names and full batch keychain rollback if any later
save or atomic file write fails. Allowed non-preview lane `setup` and `teardown` scripts (`lane_scripts_execute`) also
receive the project's kept secrets from the keychain via `preview_secrets::for_command` (built on `for_start`) while
keeping agents and interactive shells isolated.

## What keeps running

The Code page lists the commands that this app's own terminals and chats started and that still run, under Kit's
panel and for the project that panel shows (`src/running/`, mounted by `code/KitPanel.tsx`, so picking another project
there switches the list). Each row has the command, how long it has run, the port it listens on if there is one, and
Stop. A line under the list counts what runs in the other projects, so a dev server left in one is never out of sight. The canvas draws it in StatesCodeDev, "Watching it run": a Running tag, "Dev server, 42 minutes, port 3000" and
a Stop button. It draws no question before Stop, so there is none.

**Whose it is.** A command belongs to the project its session started in. A lane's agent works in the lane's own folder, so the
shell names that folder for its commands; the page lists them with the session's project all the same (`projectOf` in
`RunningPanel.tsx`), and a command whose session the page does not know is the folder's the shell names.

**Where it comes from.** The shell holds the program of each terminal (`Sessions`) and each chat (`ChatSessions`).
Nothing it already sent says what they started: `session-fg` names only an agent, and a chat's `background` is a
count. So `src-tauri/src/running.rs` walks down from those programs through the processes they started (libproc on
macOS, `/proc` on Linux, no program run) and reads nothing else. The page asks (`running_list`, nothing sent) every 3
seconds while the Code page shows and the window is visible, and the shell answers with each command's session,
folder, process id, start time, arguments and ports. A process's environment is never kept or sent.

**What is a command.** Under a login shell (a Shell terminal), whatever its person ran from it; a shell they started
inside it is not one, but what it ran is. Under an agent (a chat, or an agent in a terminal), only what it ran through
its own shell, `sh -c …`, which is how Claude Code (seen in a live process list) and Codex (`zsh -lc '…'`) run a command;
an agent that runs commands another way is not read yet. An agent run from a Shell terminal is an agent, not a command. The MCP servers an agent keeps for its whole session, its language servers and its other
helpers are not commands: a list that showed them, with a Stop, would be a list nobody trusts. A command is listed once
it has run 5 seconds, so a `git status` never flickers in; a dev server is listed 5 seconds after it starts.

**A command that left its parent** (item 270). `nohup vite &` or a double fork is adopted by the system's first process, so a
walk down from the shell cannot reach it, but it keeps the session or the process group the terminal's shell gave it. For a
terminal whose shell leads its own session (a pty's does), `running.rs` (`detached`) also lists the top of each tree of
processes that carry that session or group and are no longer under the shell; a leftover shell that waits for its person is
walked as a login shell instead. A chat or an agent is never read this way (a chat's program shares the app's own session,
and an agent's helpers are not commands), and a process that started a new session and group (`setsid`, a true daemon) is
still not found. Stop goes through the same checks as any command's.

**Inside an open session** (item 270). A lane's pane shows `SessionRunning` above its open view: the commands that chat
started, with how long, the port and Stop, drawn only while it has one and read from the same feed as the Code page's list.
A terminal's own session view does not show it yet.

**What a row shows.** The command as a person recognises it: a program by its own name and arguments, a node script by
its package (`pnpm dev`, not `node …/pnpm.cjs dev`), a shell's `-c` as the script it was given, and Claude Code's wrapper
(`source snapshot … && eval '<the command>' < /dev/null && pwd -P >| …`) as the command inside it. Any key in it is
hidden with the cards' masker (`maskSecrets`), and only then is a long command cut at 160 characters, so a cut cannot
leave the front of a key too short for the masker to know. Then how long it has run (the system's own start time; the
app's `elapsed` and `duration` words), and the ports: the TCP ports the command, or anything it started, listens on
(`pnpm dev` listens through the `node` two levels down), as "port 3000" or "ports 5173, 24678", with the rest counted.
A command names the session it runs in, which opens it: a terminal as its row is named, and a chat, which is a lane, as
its lane is (`chatIdOf` beside `ptyOf` gives the shell's id for each). A shell of the bottom panel has no session here, so
its commands name none. Rows are oldest first, and stay in that order.

**Stop** ends the command and everything it started: SIGTERM to each, parent first, and SIGKILL three seconds later to
whatever still runs. The page tells the shell only which command it is (kind of session, session id, process id, start
time), never its words. The shell finds that command under that session again before it signals, and signals each
process only if it is still the one it listed (same program, same start time), so a number the page made up, a process
that took a finished one's number, a session's own shell, a process deeper in a command's tree, and anything outside the
app's own sessions are never touched. After Stop the row says Stopping until the command is gone; if it is still there
after 10 seconds the button comes back, with "Could not stop it. Try again."

**A lane's preview** (see [The preview of a lane](#the-preview-of-a-lane)) is listed too, as a kind of its own (`Kind::Preview`,
from `Previews::roots`): one row, the preview's own program (`pnpm run dev`), with the ports of everything it started, tagged
Preview instead of Running and named by its lane. Its Stop goes through the preview's own stop, which ends its process group, so
its pane says Stopped.

**Machine resources** (item 154). The same panel shows CPU and Memory for Manut AI's own process, every running terminal,
lane chat and preview of the selected project, and each listed command. A session's total includes its program and its
bounded process tree, including an agent's helpers; a command's total includes only that command and what it started. These
are overlapping views, never figures to add together. Picking another project filters the session totals as it does commands;
the app's own figure stays. The rows keep the panel's existing tags, quiet text and links to their sessions. Stop still belongs
only to a command or preview, never to a resource total.

`running_resources` takes only `reset`, never a pid or a folder. The shell chooses `roots_of` from `Sessions`, `ChatSessions`
and `Previews`, and uses the same bounded `subtree` and `command_roots` as the list and Stop. A session retains its original
start time before a reaper can release its pid; the worker refuses a root with another start time before walking it and again
after the walk, before any counters are read. It captures
each descendant's program and start time, then checks both again before reading that pid's counters, as before a signal, and discards a reading if the
identity changed during it too. No known start, an ended process, an unreadable process or a reused number supplies no figure.
Each pid is sampled once per look, even when a session and a command both include it. The app's own pid is the only additional
process read: unrelated processes and macOS's separate WebKit processes are not counted. Linux's existing `/proc` parent map
still reads parent links to find the attributed trees; resource counters are read only by attributed pid.

On macOS, `proc_pid_rusage(RUSAGE_INFO_V4)` supplies `ri_phys_footprint`, the physical footprint Activity Monitor calls Memory,
ported from Paradev's `packages/macos-process-metrics/src/addon.cc` with the already installed `libc` (source and commit in
`CREDITS.md`). Linux reads this process's CPU ticks and resident pages from `/proc/<pid>/stat` using the system's clock tick
and page sizes. Memory uses decimal MB or GB. CPU is the change in this process's own user and system times between two
readings divided by elapsed monotonic time: one occupied core is 100%, and a tree using several cores can exceed 100%.
Children's historical CPU counters are excluded to avoid counting them twice. macOS's cumulative CPU values are Mach absolute
time units, converted to nanoseconds with `mach_timebase_info`, then checked in tests against this process's `getrusage` times.

`src/running/resources.ts` asks immediately on mounting the panel, then every 2 seconds while the Code page and window show.
It stops with the last reader, skips hidden-window reads, never overlaps calls, and discards an answer arriving after unmount.
Starting again, or reading after a hidden-window interval, resets the CPU pair. The shell holds only the previous sample in
memory and starts no timer or worker of its own. The first CPU figure says Measuring; a failed or missing reading says
Unavailable instead of zero, and the next scheduled read retries. Command discovery retains its own 3-second interval and
its existing post-Stop looks; those calls never collect resource counters. No measurement is saved, logged or sent away.

**Files.** `src-tauri/src/running.rs` (the walk, its tests with a table of processes and with real ones, `running_list`
and `running_stop` in `lib.rs`; `Sessions::roots` and `ChatSessions::roots` give the programs; `fg.rs` lends its readers).
`src/running/model.ts` (the words of a row), `feed.ts` (the polling and Stop's states), `host.ts` (the shell, and a mock
for a browser: `window.__manutMockRunning` seeds it and `window.__manutRunningCalls` records each stop),
`RunningPanel.tsx`, `resources.ts` (the metric host, polling, decoder and words) and `running.css`. `e2e/running.spec.ts` walks it
in a browser, with Kit's panel and its project picker; its metric stand-in is `window.__manutMockResources`.

### Design in the preview (item 156)

Design turns on a hover outline in the lane's allowed preview frame. Click an element, write what should change,
and press Add to chat. The existing note chip appears above that lane's box, unsent and removable. Before adding it,
the panel shows, shut until asked for, exactly the text the chip will carry. Only the person's normal Send sends it.
Escape stops picking: the app hears it, since keyboard focus stays on the Design button while the person hovers the
preview and a frame would never hear the key, and the page's script also stops on an Escape its own frame hears.
Reload, navigation, a changed lane or an ended preview cancels the pick. The existing eight-note and 3,000-character
quote budgets still apply, with the usual truncation notice; the quote puts the tag, the component and the text before
the attributes and styles, so a cut takes the least useful part. The person's own note goes in as written (one line
of at most 500 characters): only words from the page are masked, and masking the note would hide "make the password
field wider".

`design_mode.rs` builds the main window from its existing config, with `create: false` preventing a duplicate, and
calls `WebviewWindowBuilder::initialization_script_for_all_frames`. Its name and implementation were read in the
locked tauri 2.12.7 source, `src/webview/webview_window.rs:1053`. Only `designModeScript.js` and two public policies
are injected. Tauri's credential-bearing initialization remains main-frame-only on macOS and Linux. CSP,
capabilities, sandbox and item 155's listener fallback are unchanged.

The script is inert in the top window, nested frames, unnamed frames, foreign origins, the app's own page and
Windows. An iframe name carries only its preview address and parent origin. Before installing a listener the script
requires the exact current preview origin, a strict localhost root address and an origin different from the parent's.
It accepts Design controls only from its direct parent window and exact parent origin. It calls no IPC and includes
no key. After the click it removes the overlay and posts one JSON string to the exact parent origin.

The shadow-root overlay, hit test, text walk, React name lookup, attribute list, computed styles and limits are adapted
from Paradev at `3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c` (MIT, credited in the files, `CREDITS.md` and third-party
notices). Text is capped at 200 characters, component names at 500, class at 200, other attributes and each of the
sixteen chosen styles at 500. Only the thirteen named safe attributes and six named aria attributes are captured.
No event handlers, input values, editable/form-control text, React props, HTML, source files or screenshots are taken.
URL attributes allow http/https only and lose query and fragment. An address that masking refuses (credentials in it,
or the long slug a relative link took from its page's path), a data URL and any other scheme are left out, empty: the
page rejects a URL attribute that is not a URL, so a masked address is never sent as the word `[redacted]`, which would
make that element impossible to pick with nothing said. A tag keeps its name when it has a name's shape (letters,
digits and hyphens, at most 50) and is called `unknown` otherwise; the long-run rule that masks text is not applied to
it, for the same reason. Both boundaries mask token patterns and Paradev's secret words before caps; oversized raw
values are redacted. Text walks inspect at most 80 nodes and 16 KiB, React lookup at most 35 fibers. Missing React
development metadata gives no component name.

The parent listens only while this preview is mounted, and accepts a pick only while Design is armed (`designArrival`),
from that iframe's own `contentWindow` and exact origin, after `framePlan` passes again (`designMessage`). Data must be
a JSON string of at most 24 KiB with exactly the fixed fields and bounded safe dictionaries. Invalid shapes, extra
fields, unsafe attributes, wrong types and oversized fields are ignored. It masks again and renders through React
text, never HTML. The switch that turns Design on or off goes to the preview's exact origin, never `*`
(`sendDesignControl`), so a frame that has gone to another address is told nothing, and it carries no more than the
switch. Captured context explicitly gives no permission to act, and the normal agent approval rules still apply.
A page can still post a well formed pick while Design is armed: it is indistinguishable from the page's own script, so
it is only ever words the person sees, in the panel, before choosing to add them.

`designMode.test.tsx` runs the injected script itself in a stand-in DOM (a closed shadow root, a hit test, the frame's
name, origin and parent) and tests: the guard (a top window, a frame inside the preview's own page, a foreign origin,
the app's own origin, a name that is missing, too long, of another prefix or naming an address the frame's rules
refuse, a parent that is not one of the app's, Windows); that what the script sends is what the page reads (a long
custom element name, a link whose page path holds a slug, other schemes, credentials); the safe list, caps and masking
on both sides, including the page's own pass over a message the script did not make; the page's boundary (another
window, another origin, no frame, Design not armed, a wrong shape, an oversized field); the switch's exact target
origin; the script's source for words that reach the shell, a key, HTML, storage or another page (the same list is in
`design_mode.rs`, which CI runs only with a Rust change); and the chip, unsent, with the person's note as written and
the panel showing the chip's own quote. Each of 23 one-edit mutants of the origin, window, shape, arming and sandbox
rules (11 in the script, 10 in the page, 2 in the frame) fails a test of that file; the check was run by hand (the
decision file lists what each removes). `e2e/design-mode.ts` holds the browser cases, run in Chromium by
`design-mode.spec.ts` and in WebKit, the engine of the macOS webview, by `design-mode-webkit.spec.ts` (which skips
itself on CI's Linux and on a Mac without WebKit, as `preview-frame-webkit.spec.ts` does; it passed here in Safari
27.2's WebKit). They run the same script through `addInitScript`, which also runs at document start in every frame as
the shell's initializer does, on a stand-in preview, and walk: pick, note, chip, explicit Send; the one message on the
wire (fixed shape, no control's contents, handler or token); messages ignored when Design is off or from the wrong
window, origin or shape, HTML shown as text, reload; a frame that has gone to another address; Escape. Five mutants of
them (page origin, page window, arming, the script's frame origin, Escape) fail them in Chromium. `design_mode.rs` tests
that the configured window is created once with the script and that the script has no IPC. Not checked: the real
WKWebView with a `tauri://localhost` parent and Tauri's own injection, since the app's window was not opened (the shell
is only run in Tauri's mock runtime), and a person using Design in the app. Those are the lead's to look at once.

### The lane's ports (item 155)

The Lanes band and the side menu's lane rows show quiet chips for the TCP listeners in each lane's own session trees.
A chip names the port, with its optional project label, and selects the terminal or chat that started it. A preview's chip
selects its lane. This opens a place only: it starts no process, sends no message and settles no ask. A source the page no
longer knows is disabled. A port from another lane or a terminal outside the lane is never placed on that row.

`lane_ports` takes no page argument. The shell chooses `roots_of`, keeps only real lane folders using Preview's existing
`lane_folder` check, and walks each bounded session tree. It retains the root's original spawn-time identity, captures
each descendant's program and start time, checks identities before and after reading `ports(pid)`, and refuses a root
replaced during the walk. The readers remain libproc on macOS and /proc on Linux; no external scanner is run. Failed reads
remove stale claims. There is one shared page feed for the band and menu, at What keeps running's 3-second cadence, only
while a lane list or an open lane is shown and the window is visible. Closing the last reader clears the snapshot; nothing is saved.

For a preview that printed no address, the shell derives `http://localhost:<port>/` from the lowest observed port of that
preview's own tree. Its kind, shell session id and lane folder must match the current run before the pane uses it. The
preview must still run, and its listener must remain in the latest reading. A chat or terminal with the same numeric id,
another lane's preview, and a port mentioned only in output supply no frame address. A printed address still takes
precedence. The sandbox, CSP, localhost-only host, own-origin refusal, Windows refusal and IPC rules above are unchanged.
Discovery cannot infer HTTPS or distinguish two servers in the same preview tree, so the printed address is preferred.

Labels use Paradev's MIT `ports.json` form in the lane's folder:

```json
{ "ports": [{ "port": 3000, "label": "Web" }] }
```

Only a regular file, never a file link, of at most 64 KiB is read, at most 256 entries. The shell sends only the port and
masked label fields, drops unknown fields, refuses labels with invisible controls, and shortens labels after masking to 120 characters; the page validates
Paradev's integer-port, non-empty-label and duplicate-port rules too and strips terminal escapes and invisible controls.
A missing, invalid, unreadable or oversized file gives no labels. A label never adds a listener, a command or an address.
A line such as `Local: http://...` in a lane's terminal or preview requests a new read immediately, with split banners
joined in a small per-stream tail. Hints arriving during a read coalesce into one follow-up. They never supply ownership.

Tests: `running.rs` records every pid whose ports were read, refuses reused identities, checks real TCP listeners and
cross-lane frame refusal; `running/{ports,portHints,staticPorts,LanePorts,portSources}.test.*`, the lane/menu and preview
tests cover the feed, labels, selection and existing frame rules. `e2e/lane-ports.spec.ts` covers both row locations and the
silent preview with the sandbox intact; it is written for CI and was not run by this helper.

## Rewind to before a turn

The canvas's StatesCodeDev "Rewind": "The files and the chat go back together. Every turn can be undone as a whole.
Nothing live changes." It works for a coding session that runs as a chat in the app with Claude Code or Codex, the two
agents that can take their chat back to a chosen message.

- **A snapshot when a turn starts.** Before a message that starts a turn goes to the agent, the shell keeps the files of the
  folder the agent works in as they are (`src-tauri/src/turn_files.rs`): a lane's own folder, else the session's. It keeps them again when the turn ends, so a rewind can
  tell what the agent changed from what changed by hand between turns.
  - In a git repository, in git's own objects: each file's bytes as a blob (no filter, no line-ending change), and each
    snapshot as a tree under a ref of the app's own, `refs/manut/snapshots/<session>/<n>`, built in an index file of
    the app's own. The developer's branches, index, stash and HEAD never change. A ref that names a tree, not a commit,
    stays out of `git log --all` and every history view, and `git gc` keeps what it names. `git for-each-ref` lists it.
  - In any other folder, or when git cannot run, as a copy in the app's data folder,
    `~/.manut/turn-snapshots/<session>/blobs/<sha256>`, each content once, readable by this account only.
  - Either way each snapshot's list of files is in `~/.manut/turn-snapshots/<session>/`.
- **What is left out**, never kept and never touched by a rewind:
  - in a repository, what git ignores, and a `node_modules` git does not ignore;
  - in any other folder, which has no ignore rules to read, the folders a project rebuilds: `node_modules`,
    `bower_components`, `target`, `dist`, `build`, `.next`, `.nuxt`, `.svelte-kit`, `.turbo`, `.parcel-cache`, `.cache`,
    `coverage`, `__pycache__`, `.venv`, `venv`, `.tox`, `.pytest_cache`, `.mypy_cache`, `.gradle`, `Pods`,
    `DerivedData`, `.dart_tool`, `.expo`, `.terraform` and `.git`;
  - everywhere, `.DS_Store`, `Thumbs.db` and `desktop.ini`, files over 50 MB, and a name with a line break in it.
- **Bounds.** A folder with more than 50,000 files, or more than 1 GB in them, gets no snapshot, and the panel says its
  turns cannot be rewound. Nor does the home folder, the disk's root or the app's data folder, `~/.manut`, except a lane's own
  folder in it (`~/.manut/lanes/<project>/<words>`), which is a project's checkout like any other. A message waits at most 20 seconds for its turn's files; when keeping them takes longer, the
  message goes and that turn is not offered. A session keeps its newest 20 turns. Its snapshots go when the session is
  closed and when its agent starts again (a new process can take back only the messages it was sent itself). When the
  app starts, the snapshots of sessions that are gone go too.
- **Rewind** (`sessions/RewindPanel.tsx`): pick a turn, read what goes back, press Rewind once. The shell keeps the files as
  they are, then puts that turn's snapshot back. Then the agent takes the chat back to before that message (`rewind_to`:
  Claude Code's `rewind_conversation` to that message, Codex's `thread/revert` to before its turn). When the agent refuses,
  or does not answer within 30 seconds, the files go back as they were. After a rewind the box holds that message's
  words, as the agent's own Edit does, and the chat says how many files went back.
- **Changed by hand.** A file that changed outside the agent's turns since that turn is listed, and stays as it is unless
  the person unticks it. A change made while a turn runs counts as the agent's. When a turn's end was not seen (the app
  closed in the middle of it), all of that turn's changes are listed as changed by hand, so none is missed.
- **Nothing live changes.** A rewind writes files in the session's folder only. It never moves a branch and never touches
  a remote. When a step since the turn pushed, published or deployed (as Kit's command reader reads it,
  `code/command.ts`), the panel says rewinding does not take that back. When the branch has new commits since, it says
  the files go back and the commits stay.

### Bring it back, after a rewind

The canvas's StatesCode "Reverted": "You reverted this turn at 09:40. 3 files are back as they were. Bring it back". Rewind
puts a coding session's files and chat back to before a turn; Bring it back puts the files back as they were just before that
rewind.

- **What is kept.** When the agent took its chat back too (the rewind is then *settled*), the shell keeps the folder's files as
  they were just before the rewind (`back`) and as the rewind left them (`rest`, to tell what changed by hand since), in the same
  store as the turns' snapshots: in a repository a tree under `refs/manut/snapshots/<session>/back`, else a copy in the app's data
  folder, with the lists of files in `~/.manut/turn-snapshots/<session>/` either way. `turn_files_settle` answers `{ back }`, so the
  page knows they are kept. A rewind the agent refused put the files back as they were itself, and keeps nothing.
- **For how long.** Until the next turn starts: the shell drops them as it keeps that turn's files, and the page stops offering them
  as any turn begins, the person's message or one the agent starts itself (that one leaves the shell's copy until the next
  message, which only costs disk). Also until they are brought back, until another rewind goes through (its own files replace
  them; a rewind the agent refuses leaves them alone), and until the session is closed, its agent starts again or the app starts,
  when every snapshot goes.
- **The panel** (`code/BringBack.tsx`, opened by Bring it back on the Reverted line). `turn_files_back_preview` says what would be
  put back (the same `Preview` as Rewind's: each file as `changed`, `back` or `gone`), which of them changed by hand since the
  rewind, files too big to keep now, and whether the branch has new commits since (the files go back, the commits stay). The files
  changed by hand are listed and ticked: each stays as it is unless the person unticks it, as in Rewind. The count says only the
  files that go back, since a ticked file stays, and with every file ticked there is nothing to press. Nothing is written until
  Bring it back is pressed.
- **The chat does not come back.** The panel says so every time, and so does the line the chat gets: "The chat stays where the
  rewind left it." Claude Code's `rewind_conversation` cuts the conversation and Codex's `thread/revert` replaces the thread's
  history with the part before the turn, and neither agent has a message that puts it back. Checked on 24 Nov 2026 in Claude Code
  2.1.331 (every control request its binary handles, among them `rewind_conversation`, `rewind_files`, `fork_conversation` and
  `launch_fork`) and in Codex 0.169.0 (the app-server schema from `codex app-server generate-json-schema --experimental`, among
  its methods `thread/revert`, `thread/fork` and `thread/inject_items`). Claude Code's `restore_if_usage_limited` and
  `restore_if_safeguards_refused` are options of a rewind that put its messages back on their own when the next turn is refused for
  a usage limit or by the API's safeguards: not a way to ask for it afterwards. See Left for later for what was not tried.
- **Putting the files back** (`turn_files_bring_back`). Every file changed since the rewind stays as it is unless the page names it
  (`overwrite`: the files the person saw listed and unticked), so a file changed after the list was read, which they never saw, is
  not lost. The files as they are now are kept first (`undo`), so a bring-back that stops part way puts them back at once and can
  be tried again. It writes in the session's folder only, never through a link (a
  folder that became a link is refused, with Rewind's own words), never moves a branch, and never touches the index, the stash or
  HEAD. When it went through nothing is left to bring back, and the files as they are now are where the next turn starts from, so
  what came back is not read as changed by hand.
- **After it** the chat says how many files came back and that the chat did not ("3 files are back as they were just before the
  rewind. The chat stays where the rewind left it."), and the lane reads by its tests again with its own line (see How a lane is
  read), until the next turn starts.

## Workflows

Item 77b, from the owner's T3 Code Labs screenshot: "run multi-step workflows from files in the workflows folder ... Skipped
runs kept". A workflow is a list of messages to a coding agent, kept as a file and run in order, as a lane of its own, when
the person presses Run now or at its time. Settings › Workflows holds all of it; nothing else in the app changes until the person
turns it on.

**The file.** One JSON file for each workflow in `~/.manut/workflows/` (the file's name, letters, digits, `.`, `_` and `-` ending in
`.json`, is the workflow's id):

```json
{
  "name": "Nightly tests",
  "project": "/Users/nam/code/shop-site",
  "agent": "claude",
  "steps": ["Run the tests and list the ones that fail.", "Fix the failing tests, then run them again."],
  "schedule": { "kind": "daily", "at": "02:00" },
  "timeZone": "Asia/Bangkok"
}
```

`name` (1 to 80 characters), `project` (a full folder path, no `..`), `agent` (an agent's id as Settings › Providers lists it) and
`steps` (1 to 20, each a message of 1 to 4,000 characters, or since item 273 an ask, a wait or an if, below) are needed. `schedule` is a routine's trigger from `@manut/routine-rules`: `daily`,
`weekly` with `weekdays` (0 is Sunday) or `monthly` with `day` (1 to 28, or `"last"`), each with `at` (24-hour `HH:MM`); without
one the workflow runs only on Run now. `timeZone` is an IANA name; without one the time is this computer's. `version` may be left
out or be 1. `webhook` (item 109) is `"github.pull_request.opened"` or `"stripe.payment_intent.succeeded"`: the event whose
delivery may start the workflow, through an address made on its card (below). Any other field is refused by name. JSON and not
T3 Code's TypeScript workflows: a file of data runs no code of its own, and the app's other files are JSON (decisions, 25 Nov
2026).

**Reading it.** The shell (`src-tauri/src/workflows.rs`, `workflows_read`) lists the folder's `.json` files in name order, at most
100, each with its text or why it did not read it: a name that is not plain, a link (never read through one, nor a folder that is
one), over 64 KB, not UTF-8. Dot-files, subfolders and other files are left alone. `workflows/file.ts` checks every field; the page
lists a file that is not a workflow with its first reason in words, and a second workflow of the same name as a duplicate of the
first. The app never writes, renames or removes a file there; Show folder (`workflows_folder`) only makes the folder. A file any of
whose text holds a character the card cannot show as an agent reads it is refused whole (item 91): controls other than a line
break or a tab, format characters (zero-width marks and joiners, text-direction overrides and isolates, the invisible tag
letters, a soft hyphen), private-use and unassigned code points and lone surrogates. So what the person reads is all the agent
is sent.

**Allowing it (item 91).** Anything that can write in `~/.manut/workflows` (the person, another program of theirs, an agent) can
write a workflow, so a file runs only once the person has read it. Each card shows, under "Steps and project", every step's text
in full and in order (kept as written, line breaks included, never cut), the project's whole folder and the agent, with "Allow
this workflow to run" under them. The panel is open by itself while the workflow is not allowed, and stays in the page, hidden,
while closed. The press allows the text the card drew: what is kept is the SHA-256 of the file's exact text (`file.ts` `digest`)
and the project's real path from the shell's check, never in the workflows folder. When the folder holds anything else for that
file by the time the press lands, nothing is kept. "Stop allowing" takes it back. A record that cannot be read allows nothing,
and an entry that is not exactly an allowance allows nothing for its file, while the others still allow.

**Where it is kept (item 235).** In the shell's own file, `~/.manut/workflow-allow.json` (`workflows.rs` `allowances`, `allow`,
`disallow`; commands `workflows_allowed`, `workflows_allow`, `workflows_disallow`), beside the workflows folder, as item 145
keeps lane scripts' allowances: written whole (beside it first, then moved over it), readable by this account only, never read or
written through a link, at most 200 files, the oldest going first. Each change holds a lock on a file beside it
(`workflow-allow.lock`, `workflows.rs` `allow_turn`), so two of the app's processes on one home never write back an allowance
the other has just stopped (CodeRabbit on #280); a change that cannot have it within 5 seconds changes nothing and answers
`allow_store`. Only the shell writes it, and only what it checked itself:
Allow sends the file's name, the digest of the text the card drew and the project as the file names it, and the shell reads the
file again, hashes it, checks the project and keeps its real path, so a script in the page can ask for an allowance but cannot
write one of its own making. A run asks the shell for the record each time, after it holds its place; a record the shell cannot
read, or does not answer for within 15 seconds (as for its project check, `SHELL_WAIT_MS`), allows nothing, and anything that
throws after the hold lets the place go, so a workflow never says `running` with no run behind it, as does one that is not a map of allowances (or is too big), which the next Allow writes anew. An entry
that is not exactly an allowance is left out, and the next change drops it, while the other entries still allow (CodeRabbit
on #280). Before this item the page kept the
record in its web storage (`localStorage` `manut.workflows.allowed`), which any script in the page writes as easily as the page
does. What is found there is dropped unread, as the app starts and at each read of the folder, and every workflow waits to be
allowed again; when it held an allowance, Settings › Workflows says once, above the list and until OK, why ("Manut AI now keeps
what you allow where only the app itself can write it ..."), naming no workflow, since anything in the page could have written
that record. The notice is kept before the record goes, so a notice web storage would not take leaves the record, still allowing
nothing, for the next start to tell the person from. Allow and Stop allowing say "The app could not save that. Try again." when the shell could not change its record.
A new file, a renamed one, one that took another workflow's name (`0-x.json` sorting first makes the allowed file a duplicate,
which runs neither) and one whose text changed in any way, a space included, are not allowed: Run now cannot be pressed, the card
says "Not allowed to run yet ..." or "This workflow's file changed. Look at it again.", and the palette does not offer it. The
Workflows switch is still the master switch.

**Its project (item 91).** The shell checks the project when the person allows the workflow and again before every run
(`workflows_project`, `workflows.rs` `project`). It must be the top folder of a git repository (`.git` right in it, and `git
rev-parse --show-toplevel`, run as the app's automatic work runs git, naming that same folder), written as its real path (a link
on the way, or letters the disk writes differently, is refused), and not the home folder, a disk's top (no folder above it, or on
another disk than the one above), a folder that holds the home folder or the app's own folder (wherever `~/.manut` really is),
or anything inside the app's own folder or a lane's folder. Each refusal is a short code the card says in words (`missing`,
`link`, `too_broad`, `app_folder`, `not_repo`, `no_git`); no answer, or one the page does not know, is `unchecked` and allows
nothing. A project whose real path is not the one allowed does not run (`moved`).

The lane is made only from the folder the run checked (item 235, `lane.rs` `Start::checked`): the page sends that real path with
a workflow's lane, and the shell refuses the lane before git reads anything when the folder is not that one as the run's check
finds it now (a link leading nowhere is refused as `swapped` too, where a person's own lane there finds no repository), and
again when git names another top folder. The folder itself, still in its place but no longer a repository, makes no lane, as a
person's own there makes none (`not_a_repository`, the run's "no lane"). The page asks the shell for a workflow's lane even when
it read no branch for the project, which a link leading nowhere also gives, so the run tells the two apart (CodeRabbit on
#280). It adds the lane's folder with nothing checked out and then reads the
project once more, with one git process started in it: that process must name the project's real path as its top folder, and the
lane's folder must name the git folder that process names (git writes the real path of the git folder it used into the lane's
folder, so a link swapped back already is seen too; and one read leaves no moment between two looks for a link to come and go,
which CodeRabbit found on #280). That process names a main worktree's git folder by its real path (`--absolute-git-dir`), so a
project whose `.git` is a link to a git folder kept elsewhere gets its lanes, as one whose `.git` is a file naming one always
did (`project_git_dir`). That git folder must also be the repository the lane's record names, which is read by the
project's path before git runs: a link there only for that read, gone again before git made the lane, would leave a lane its
project could neither list nor remove. Otherwise the folder and its branch are taken back from the repository git made them in,
nothing of that repository is checked out or run in it, and the run is kept as skipped: "Its project folder was replaced by a
link while its lane was being made, so nothing ran." (`swapped`). A folder git will not let go of there (one locked meanwhile,
say) stays with its record, which then names the repository git made it in (`record_made_in`). So does a branch git will not
delete there (another git process holding its lock), the folder gone, as for any lane git could not finish making
(`undo_make`). Such a lane is out of sight until that repository is open in the app, with a session in its folder: the Code
page lists lanes by the repository of each project it shows, and that repository is not added to the person's projects,
since whoever put the link in the project's place chose it, not the person. There, removing the lane takes its folder and
its branch once the project's path is its folder again: until then a folder that stayed is refused (`not_a_lane`), as Lane
Scripts read a lane's teardown from its project and refuse a project whose path leads elsewhere (`lane_scripts.rs`
`context`; CodeRabbit on #280). A lane whose folder is gone is removed either way. A branch git still will not delete, or
cannot say anything about, keeps the record (`remove`, for any lane), so the lane stays listed to try again. For any lane, a branch is gone only when git says its ref is missing (`branch_missing`,
with `show-ref --exists`): a ref git cannot read fails `branch -D` and answers `rev-parse` as a missing one does, though it is
still there (CodeRabbit on #280). A branch is taken back only while it is still at the commit the lane left it on, which git
checks under its own lock of the ref (`update-ref -d` given that commit), and only while no worktree uses it as git's own
`branch -D` counts that: checked out, or partway through a rebase or a bisect of it, which leaves that worktree detached
(`take_back_branch`, `in_use`). The list of worktrees is read again after the rebase's and bisect's files, and only a list
that is the same both times, and whole (shorter than the most output the app keeps), says no worktree uses it: a rebase that
ends in between gives its worktree the branch back before its files go. One another git moved meanwhile, or uses, stays, as a
branch git will not delete does. A
helper's lane takes its branch back the same way, though it drops its record either way (item 102f). And a folder git refuses as already there, put in the lane's place by another process in the
moment before git ran, is neither taken as the lane nor taken back, even on the lane's branch: git's own last line says so
(`refused_as_there`), read from what git wrote rather than from the line shown, which is cut at 200 characters. A folder in
the lane's place is taken back by force only when git said it made it, its `worktree add` having ended well (`undo_make`):
after git failed otherwise, or was stopped, the folder stays with its record, listed for the person to see and remove. Nor is
anything written in it: a lane that starts empty (a workflow's, a sparse one, or one made with nobody there) is checked out only
once git said it made the folder, since the checkout is a `reset --hard` that writes the branch's files over whatever the folder
holds, and a worktree another process put there on the lane's branch would lose its changes (CodeRabbit on #280). The lane is
then not made, and git's own line says why. With `--no-checkout`, git takes back by itself a folder it could not finish making,
so only a git the app stopped leaves one of its own there (git's `builtin/worktree.c`). And a workflow's lane with no
sparse folders of its own holds the whole committed tree (any other lane keeps what git copied, as before this item): `git worktree add` copies the sparse folders of the worktree it runs
in into the new lane's own git folder, `--no-checkout` or not, and for a workflow's lane that can be another worktree of the
project's repository, at the project's path only while git ran, which every look after git passes. So the lane's own copy
goes before its checkout (`clear_copied_sparse_folders`, CodeRabbit on #280); `git sparse-checkout disable` there would
write `extensions.worktreeConfig` into the repository's shared config instead (git 2.54).

**A run.** Run now (or the clock) reads the folder again, and only while that file is exactly the text allowed and its project
passes the shell's check again does the run start a lane the way a person's own lane starts (`startWorkflowLane` in
`sessions/sessions.ts`): a New session chat on the workflow's agent in the project's checked real path, started by `start` with
step 1 as its first message, so it has a branch and a folder of its own and is listed in the Lanes band. The steps it sends are
the ones read from that same text. A workflow's lane that could not get a branch and folder of its own (no lane maker, git
refusing, an agent that is not a chat) starts no agent at all: `start` closes the session and `startWorkflowLane` answers
`no_lane`. Each run that did not start, by the clock or by a press, is kept as skipped with why, and the card says it. It is made beside the
person's drafts and never in place of one, is not opened in front of them, changes neither how they last opened the agent nor
their last folder, and is named after the workflow. When a step's turn ends `done`, the next step goes through `send`, as the
person's next message would, until the last.

**A run nobody started by a press (item 114).** A run by the clock makes its lane with nobody there, so the lane is the app's
own doing, as the automatic pull is: the page asks the shell for it with `unattended` (`LaneStart`), and `lane::make_with` then
runs git as automatic work runs it (`Git::automatic`: no `ext::` remote, never into a submodule) and first reads the repository's
own config and every submodule's (`Git::config_risk`, the same read as "Git the app runs by itself" above). While that names a
program git would run or another address to fetch from, nothing is made, checked out, counted or fetched: `git worktree add`
would run a smudge filter as it checks the files out, the count of the developer's files that did not come along a clean
filter, and Start from the remote an `ext::` address or a proxy. Since item 118 the folder is then added with nothing checked
out and the config read again from inside it before any file is written (see "Includes, and the folder git runs in"). The
shell answers `config:<setting>`, no agent starts, and the
run is kept as skipped (`config`) with the setting as its detail; the card says "Did not run: this project's own git settings
name a program for git to run, or another address to fetch from. The app does not run those by itself while nobody is there;
press Run now if you trust them." Only a press counts as someone there (`by === "person"`), so any way a run starts later (a
webhook) is read as nobody there. Run now, and a lane the person starts from the chat box, stay as item 86 decided: the person
is there and chose to act on that project, so git runs with their settings and the repository's, as in a terminal.

- **An ask waits.** The run never answers one. An ask in any step is on its card and in Needs you as always, and the run waits
  there, since the turn has not ended; the page says "Waiting for you at step 2 of 3".
- **It ends** when a turn fails (Failed, with the agent's words, any key hidden by the app's masker and cut at 300 characters), the
  person stops a turn (Stopped), the agent ends, the lane is closed, or the person pressed Stop after this step (it stops when that
  step's turn ends). A turn the agent began on its own while the step waited behind it is not the step's.
- **One run of a workflow at a time.** Run now is refused while one goes; a time that comes then is kept as skipped, "Its last run
  was still going". Two workflows may run at once, as two lanes do.
- **The agent** must be one a person could start a lane with now: installed, on in Settings › Providers, and a chat here.
  Otherwise the run is Failed with that reason and nothing starts.
- **The most careful setting.** Nobody may be watching, so the lane reads its asks at Kit's lowest level, Asks every time, with no
  kept rule, whatever the project's dial says (`careful` on `code/kitAsks.ts`' context), and starts in the agent's Ask mode
  (Claude Code `default`, Codex `ask`), named when the agent starts, as every chat's mode is since item 89 (see
  [What a project's own files cannot do](#what-a-projects-own-files-cannot-do)). Reading files and running the tests still go alone, and a step outside the project is still
  stopped. The mark (`SessionRec.workflow`) is saved with the session, so a lane that comes back after a restart stays careful. The
  lane's box shows that level and says why instead of the dial; the chat says it as the lane starts; the page says it under the
  switch.
- **It survives a restart (item 272).** A run's record keeps the digest of the file it started from, how many steps ended done,
  and the step in which the agent first asked before doing something, written as the ask arrives and before anyone can answer
  it. When the app opens again, a run left going holds its workflow (a time or a press meanwhile is "running") while it is
  checked again as a new run is: Workflows on, the file still the exact text it started from and still allowed, the agent still
  offered, the project still the folder allowed. Its lane comes back as the sessions' restore puts it: paused, as every chat
  that was running does, or running when the terminal helper kept it. The run then picks up at its last finished step
  (`history.ts` `resumePlan`). A turn still running is the step itself, and the run waits for its end. A step that had ended
  done is followed by the next one. A step that was sent but had not ended goes again only when it never asked: every send,
  post or payment goes through an ask, so a step that never asked did nothing public. One that asked is never sent again; the
  run ends, "The app closed during a step that had asked before doing something, so that step was not sent again". In a lane
  the helper kept, a step that had not ended and is not running now may have finished or asked while the app was closed, so
  it is not sent again either. Only when the run sends a step does it press its paused lane's Resume, once, which continues
  the same conversation in the same lane folder and Ask mode. A record from before item 272, Workflows off, or a lane that
  ended, failed or was closed ends the run as before ("The app closed while it ran", or its own reason). The history says "went
  on after the app opened again" on a run picked up.
- **Go on from the next step (item 272b).** A run that ended because its step had asked ("resume_asked"), or whose end was not
  known in a kept lane ("resume_unsure"), shows that button on the newest run of its workflow while Workflows is on, the
  workflow is allowed and nothing runs. The person chooses; the step left is never sent again. The run goes back to running in
  the same lane, is checked again as a run picked up after a restart is, and sends the step after the one left. When the left
  step was the last, there is nothing after it and no button.

**Steps that ask, wait or choose, and a level of its own (item 273).** A step may be one of three objects beside a message:

```json
"steps": [
  "Run the tests. Say ALL PASS when none fail.",
  { "if": "ALL PASS", "yes": 5, "no": 3 },
  "Fix the failing tests.",
  { "ask": "Look at the fixes in the lane. Go on to run the tests again?" },
  { "wait": 10 },
  "Run the tests again and write a one-line summary."
]
```

- **`ask`** (1 to 4,000 characters): the run waits. The card says "Step 4 of 6 asks you: ..." with Go on and End the run, and the
  lane's chat says it too. Nothing else answers it: not the clock, not a webhook, not the agent's words, and the end of a turn the
  person starts in the lane meanwhile does not move the run. End the run keeps it as stopped, "You ended it at one of its
  questions."
- **`wait`** (1 to 1,440 minutes): the run waits, and goes on at the clock's first look after that time, only while the app is
  open. The card says "Waiting until 14:30, at step 5 of 6".
- **`if`** (1 to 200 characters, with `yes` and `no`): the next step is `yes` when the agent's last answer holds those words,
  ignoring case and how the spaces fall, else `no`. Each is a later step's number or `"end"`, which ends the run as done. Only
  forward: no file can make a loop, so a run has at most as many steps as its file. No model reads the answer.
- Step 1 is always a message. While a run waits on an ask or a wait, Stop after this step and turning Workflows off end it at once,
  since there is no turn to finish.
- The card lists each of these in a sentence ("Ask you: ...", "Wait 10 minutes.", "If the agent's last answer says "ALL PASS", go
  to step 5; otherwise go to step 3."), so allowing the file allows them.

`level` names how much Kit does alone in the lane: `asks_every_time`, `edits_alone` or `edits_and_safe_commands`. The lane reads
its asks at the lower of that and the project's own dial (`code/kitAsks.ts` `workflowLevel`), still with no kept rule, so a
workflow never lets Kit do alone what the person would not let it do by hand there. `everything_in_project`, which pushes and
deletes alone, is refused. Without `level` the lane asks every time, as above. It is part of the allowed text; the card shows it
under Steps and project, the lane's box shows the level it reads at, and `SessionRec.workflowLevel` keeps it across a restart.
Going live and commands nobody can read ask at every level.

**Writing these in the form, and Rename and Delete (item 271c).** The form writes all four kinds of step, each with the fields of
its kind (a message or a question, minutes, or words with a yes and a no chosen from the end and the steps after it), and a
choice of the three lower levels or none; it never offers `everything_in_project`. The first step stays a message. The form
numbers its steps as it shows them and writes each jump as the number of the step written, past any blank message left out; removing a
step moves the jumps after it down by one. What the form writes is read by the same `readWorkflow` as a hand-written file, so a
wait out of range, an `if` with no words or a jump that does not go forward is refused for the reader's own reason. A workflow
with richer steps opens in the form as those steps, and an edit of it writes them back.
A card also has Rename file and Delete (shell commands `workflows_rename` and `workflows_remove`, `src-tauri/src/workflows.rs`).
Each acts only while the file is still the text whose SHA-256 the card was drawn from (`changed` otherwise), is refused through a
link or for a name that is not plain, and a rename never lands on a name that is taken (`exists`): the new name is hard-linked first
and the old removed after, so a failure leaves the file under its old name, or under both for a moment, never under none. Delete
asks first, with Keep it holding the focus, and says that it cannot be undone there. Both drop the old name's allowance, which is kept
by file name, so a renamed workflow is allowed again under its new name (item 91), and a file written under a deleted name later is
never allowed by it. If the allowance record cannot be changed, the file's move or removal still stands and the answer is still done:
an allowance for a file that is not there runs nothing. Once the shell says the move is done (never on a refusal), the webhook address made for the old name is stopped through `stopHook`,
the one road "Stop this address" takes (item 271d): forgotten on this Mac at once and told to the relay now while its link is up, except
that if storage still holds the binding after the write (`unsaved`) the address is neither forgotten nor told to the relay, stays listed,
and needs another Stop. With the link down the note says the relay could not be reached and that the address stops there the next time
this Mac connects: the Mac then asks the relay to drop it, only when webhook addresses are enabled at the relay and its `ready` supplies
the hooks list (the relay's `ready` lists what the Mac no longer keeps), and that is a request, not a confirmed removal. The note never says the address was stopped at the relay unless the unhook was sent. An address
that had no file to start (made before this) is still listed for the person to stop. After a refusal or a failure the card's list is read again, so what it
shows is what the folder holds; a result the shell could not confirm is said as that and never as "nothing changed".

**Started by a webhook (item 109).** A workflow whose file names a `webhook` says under Steps and project what starts it ("Starts
when a pull request opens on GitHub"), so allowing it allows that too. Once it is allowed, and while Settings › Sharing and access
› Reach this Mac from your phone is on, its card offers Make a webhook address: an address at the API (`/v1/inbound/hook/<id>`,
naming no Mac and holding no secret), with a secret the app makes and shows once for GitHub, or the signing secret pasted from
Stripe. A delivery to it is checked at the API (its signature, its freshness, its id never seen before), held there for up to a
day while the Mac is away, and handed to the Mac with nothing of its own but its event, id and time. The run then starts through
`begin` as `by: "webhook"`: only while the file is exactly the text allowed and names that event, as nobody's press (item 114),
careful, one at a time (a delivery while it runs is kept as skipped, "Its last run was still going"), and the steps it sends are
the allowed ones, never a word of the delivery. Stop this address forgets it at the API; pressed while a delivery is still
being started (the folder's read, the project's check, the lane's own branch read and folder), it starts no lane, and the run
is kept as skipped ("Its webhook address was stopped before the run began."), while a run whose agent has started goes on
until it ends, Stop after this step, or its lane closes. The design and its safety rules are
`docs/remote-access.md`, "Threads started by a webhook (item 109)".

**When it runs by itself.** Only while the app is open, the Mac is awake and Workflows is on: no service is installed and nothing
wakes the Mac (Settings › General's "Keep the computer awake while agents work" applies to a workflow's lane as to any lane). The
app looks at the clock every 30 seconds (`workflows/schedule.ts`, reading only the folder and the time, never the network). A time
read at most 2 minutes late runs. One further back is not made up: it is kept as skipped, "The app was not open" when it fell
before this run of the app began, "The Mac was asleep, or the app could not check the clock" after. A time before the app first saw
the file is not counted, and turning Workflows on starts the clock from then, so nothing missed while it was off is listed. The time
is in the workflow's zone, else this computer's, named with `lib/zone.ts`' words when it is not this computer's ("Every day at 02:00
(Bangkok time) · Next: Today 02:00").

**Off by default.** While off, nothing in the folder runs, Run now is not offered and nothing is scheduled. A run going when it is
turned off finishes its current turn and stops ("Workflows was turned off"); unlike T3 Code's, it is not held to go on later.

**The history.** Each run keeps when it started (and when it was due), who started it, which step it reached and how it ended, on
this computer (`localStorage` `manut.workflows.runs`). Each workflow keeps its newest 20 runs that did something and its newest
skipped runs up to Settings' "Skipped runs kept" (0 to 500, default 50; 0 keeps none), bounded again as soon as it changes. A run
the app closed in the middle of says "The app closed while it ran" when the app opens again. The page shows each workflow's newest
10.

**The command palette** lists "Run workflow: <name>" for each workflow whose Run now can be pressed now (on, allowed as the file is
now, and not running). It opens Settings › Workflows
and presses that Run now, so it adds no power of its own (`palette/registry.ts`, held to the button by `registry.test.ts`), and
"Settings › Workflows" is in its Go to list as every Settings page is.

**Files.** `src-tauri/src/workflows.rs` (the folder and the project's check, with their tests); `src/workflows/file.ts` (the file
and its checks), `allow.ts` (what the person allowed), `schedule.ts` (the clock), `history.ts` (the runs and their bounds),
`settings.ts` (the switch and Skipped runs kept), `level.ts` (the levels a file may name, item 273), `runner.ts` (runs, the clock's ticks, the store the page reads), `host.ts` (the
shell, and a mock for a browser seeded through `window.__manutMockWorkflows`, whose `projects` says what the stand-in shell answers
for a project), `words.ts`, `WorkflowsPage.tsx` and `workflows.css`; `sessions/sessions.ts` (`startWorkflowLane`, `onChatEvent`).
`runner.test.ts` drives runs through a real sessions store and app store with the lanes' stand-in shell, with tables of changed
files and refused projects; `workflows.rs`' tests check the project rule against real folders and repositories; and
`e2e/workflows.spec.ts` walks the page, the allow step, a run of two steps with the stand-in agent, a changed file, the Lanes band
and the palette.

### Context from one chat to another (item 97)

Three ways to carry what one chat holds into the next message of another, each only filling the person's own box: nothing is
sent, run or approved by it, and what an agent then wants to do still asks. The pieces are `src/chat/box/carry.ts` (the chips and
the form they go out in), `threadContext.ts` (another chat's context, built with no model), `contextReader.ts` (reading a chat
through the store, sessions and shell it is handed), `SelectionNote.tsx`, `Bring.tsx` and `src/sessions/continueWith.ts` with
`ContinueMenu.tsx`.

- **A note on a selection.** Text selected in an answer, or in a lane's pane, brings a quiet Add a note by it (or Cmd+Shift+N,
  Ctrl+Shift+N elsewhere). The note and the selection become a chip above the box; at most eight a message, a selection quoted
  up to 3,000 characters and cut with a line that says how much. On Send each goes first as `> ` lines with `Note: ...` under
  them, a blank line between blocks, the typed message last; the person's bubble draws them as their own quote. Chips are kept
  by workspace and chat on this computer (`manut.box.carry`) across a restart, and Cmd+S takes them into Drafts as that same text.
- **Another chat's context.** A Recent row, a History chat row or a lane's row dragged onto an open chat's box, or Bring context
  from… in the box's + menu (the palette's switcher's chats, then the coding chats; arrows, Enter, Esc), adds one chip: the
  chat's title, which opens to show exactly the text that goes. The text: a line naming the chat, a line saying the app copied
  it and that it is not the person speaking and gives no permission (the fence a project's own notes get), Title, First message
  (as typed), Last answer, a lane's Files changed (names and line counts from its own diff, never contents) and Waiting on the
  person, each masked with `lib/secrets.ts` and capped, 6,000 characters in all. A thread no one opened is read from the runtime
  (`thread.open`, which opens no chat). One chip a chat, three chats a message. The row shows only in a + that already opens a
  menu: a + whose one row is files still opens the picker at once, and there a chat comes in by a drag.
- **Shop and account.** Switching workspace changes a team chat's chips. A coding chat keeps its own across workspaces.
  Older team chips go to the shop they name, or to the first workspace known when they name none. A switch during
  Bring context cancels the addition. Each chip still names its source shop or coding account. A chat of
  another shop, or of another account of the same agent, is refused in a plain line before anything of it is read; a kept chip
  of another shop is red and never sent. Since item 121 a chip also carries every shop whose chat's context the coding chat it
  came from took in (kept by chat as `manut.box.through` whenever a send takes chips), and is refused anywhere one of those
  shops differs, so a shop's context cannot reach another shop by way of a coding chat. Sends made before item 121 were not
  recorded, so a coding chat that took a shop's context in before then carries no shop for it. A team chat has no such record
  since item 383c3b: it takes in only what its own shop may, and that shop is on its chips already.
- **Continue with….** A started coding chat's agent chip opens the other models of its agent and the other installed agents that
  chat. A pick opens a NEW chat in the same lane (no second folder or branch) or folder, with the old chat's context above its
  box, unsent; its agent starts with the person's first message, the picked model set first, its own agent keeping the old
  account. A quiet line links the two both ways with Open, and the old one offers to stop its agent only while it is idle.
- **One lane, one working agent.** While either of two chats linked this way has a turn running, the other's box keeps what is
  typed, Send waits, and a line says who works there; the sessions store refuses the send too. The rule binds only linked chats,
  so two chats the person opened in one folder go on as before. The lane's folder goes only when the last chat in it is closed.
- **A summary by a model** is not built: item 96's runs would plug in at `buildContext`, its text in place of First message and
  Last answer, still masked, capped and shown before it goes.

`carry.test.ts`, `threadContext.test.ts` and `sessions/continueWith.test.ts` hold the rules; `e2e/thread-context.spec.ts` walks
all three on the mock host, by mouse and by keyboard, with pictures in light and dark at 1280 and 900 (`MANUT_SHOTS`).

## Kept folders, the rest (item 256)

Four parts of the kept-folder work, on one panel and one ask.

- **Remove from a lane's own row** (`code/LaneFolderRemove.tsx`, under the row in `LaneBelow`). While the session is listed and its
  agent is neither working nor waiting for an answer, the row offers Remove this lane's folder. It reads the folder
  (`lane_status`), opens the kept list's own panel (`RemovePanel`: changed files, ignored files, the branch tick with its commit
  count) and sends the same `lane_remove` with the numbers the person saw. The session stays listed; its row then says the folder
  is gone.
- **Several in one go** (`code/KeptLanes.tsx`). With two or more kept folders, each has a tick; Remove N picked folders opens one
  panel naming them and the total of changed files. Branches always stay. Each folder is removed with its own count, one after
  another (`removeAll`); one that changed since, or that git or a teardown refused, is counted as left.
- **Counts past the newest 20** (`lane.rs` `status`, command `lane_status`). `lane_list` still reads the newest 20 folders of a
  repository; the page asks for each unread one itself, five at a time and once each, and the row then shows its counts. Only reads.
- **A note at close** (`sessions.ts` `letLaneGo`, `code/laneStore.ts` `noteKeptAtClose`, `sessions/CloseToasts.tsx`). When the
  clean-up keeps a closed lane's folder, a toast in the undo corner says it is kept, why, and that the Code page lists it, with
  Dismiss; it goes after 15 seconds.

Tests: `code/KeptLanes.test.tsx`, `code/LaneFolderRemove.test.tsx`, `code/keptNote.test.ts`, `sessions/laneHost.test.ts`, and
`lane::tests::reads_the_folder_past_the_newest_twenty...` in Rust. Not built: the diff to apply, a moved repository found again,
and a closed lane's conversation in the + menu (Left for later).

## Left for later

- From item 91 (Workflows): on Windows a disk's top is known only as a drive's root (no mount check), untried; so is item 235's
  comparison of a workflow lane's git folder as git writes it, without Windows' verbatim prefix, a drive's or a network share's
  (`lane.rs` `as_git_writes`; only its text mapping is tested, on every system), and its reading of git's refusal of a lane's
  folder as git for Windows writes the folder, with slashes (`refused_as_there`, from git 2.54's source; its text is tested on
  every system). So, by the code's reading, a local project
  whose `.git` file names a git folder on a share gets its lanes. A project folder on a share (`\\server\share\...`) gets no
  workflow there: the project check's `plain` strips only a drive's `\\?\`, so a share's real path keeps the `\\?\UNC\` form,
  which is neither the path written (`link` at Allow) nor the top folder git names (`swapped` as the lane is made). Item 235
  closed the other two: the allowance is the shell's own file, and a workflow's project is checked again once git has made the
  lane's folder.
  What stays (item 235): a program of the person's can write the shell's file as it can any of their files (the dial asks before
  an agent writes under `~/.manut`), and a script in the page can still ask the shell to allow a file, though only as it is in the
  folder and only with a project the shell's own check passes. A confirmation the shell asked for itself would not change
  that: the page can start the person's own shell in the terminal panel and type into it (`shell_start`, `session_write`),
  which writes that file as easily, and Lane Scripts are allowed the same way (`lane_scripts_allow`; CodeRabbit on #280).
  Every look at the project is by its path, so what reads it by
  its path after the last look is not covered: the project's own agent settings copied into the lane (`lane_config.rs`) come
  from wherever the path leads by then (the lane's files do not: git checks them out through the lane's own git file). And git's
  steps before the lane's folder is made (reading the commit, a start from the remote's fetch) run wherever the path leads then,
  as any lane's do, though the lane is then refused. The lane's checkout after the last look (`reset --hard`, the command
  `git worktree add` runs for its own) is git started in the lane's folder by its path as well, as for every lane made empty
  first (items 118 and 164): a worktree that a program of the person's put in that folder's place just then would be the one
  reset. The folder is the app's own, made a moment before, and such a program could reset that worktree itself; a look just
  before the reset would leave the same moment before git starts (CodeRabbit on #280). Taking a lane's branch back is git runs by that path too (what uses the
  branch, its deletion, whether it is gone; `take_back_branch`), so a folder swapped between them would split them across two
  repositories: the deletion still takes only a branch of that name at the commit the lane started from, one with no commit
  of its own, but a worktree of the other repository could then be on it (CodeRabbit on #280). git takes a repository only
  by its path, and naming its git folder once would not help, as a swapped project folder leads that path elsewhere too. An
  upstream setting git wrote for a remote branch's lane that cannot be put back after a failed try (the config's lock held
  again) stays as the try left it, or with no value when only the one it held before could not be given back; the lane's
  error says so. That value is given back in a second write, once git has removed the try's, so a value another writer sets
  between the two gets it beside it: git compares and writes in one step only to remove a value or to replace one, and a
  replacement that finds nothing to replace adds the value all the same. One another writer set meanwhile to just what the
  try writes is put back as the try's own, and a remote whose fetch keeps its branches elsewhere than `refs/remotes/<remote>/`
  has git write other values, which a failed try leaves as another writer's. A refused lane git would not take back from a
  swapped-in repository is
  out of sight until that repository is open in the app: showing it with the project its run started from would put git work
  in a repository the person did not choose behind a list they did open. Its folder, when it stayed, cannot be removed there
  until the project's path is its folder again (`not_a_lane`): Lane Scripts read its teardown from the project, and removing it
  without them would leave out the step every removal takes (item 145). And its record is written before git runs and
  rewritten after (`record_made_in`): an app stopped in between, a folder whose repository git cannot name, or a rewrite
  that fails, leaves it naming the repository read before git ran (the project's, unless a link was there then), so a folder
  that stayed is listed there and its removal refused (`not_a_lane`), and a branch that stayed is out of sight once the record
  goes; a branch of its name in that repository, if there is one, is the one its removal offers to delete, with that branch's
  own count of commits not on the lane's base. For any lane, a branch git made before it refused a folder that appeared in the lane's place (`already exists`) stays,
  with no record, when git will not delete it: a record there would name that folder, which is not the lane's, so the page
  would list someone else's folder as a lane. git's only signs of which folder it made are its refusal and its command ending
  well. So a folder another process puts in the lane's place in the moment git fails for another reason before it looks at
  the folder (the branch's lock held, say) is never removed: it stays with its record, listed as the lane. One on the lane's
  branch is taken as the lane when git checks the lane out itself, as a folder git was stopped while making is; a lane that
  starts empty is then not made, and nothing is written in the folder. A folder git did make before it failed or
  was stopped stays the same way, for the person to remove, rather than being taken back. A post-checkout hook whose last
  line is git's refusal is taken at its word, which leaves the folder git made with no record. A git older than 2.43, without
  `show-ref --exists`, has a branch missing only when `rev-parse` cannot find it and no loose ref of its name is there; a
  packed ref it cannot read is the one case it cannot tell (untried). A worktree that starts using a lane's branch between
  the read of what uses it and its deletion is not seen, as `branch -D` does not see one between its own read and its
  deletion. A helper's lane whose branch stays (moved meanwhile, in use, or not deleted by git) drops its record and its
  snapshot all the same: `lane_helper.rs` `take_back` does not read `take_back_branch`'s answer (item 102f).
- From item 77b (Workflows): a New workflow form that writes a file (today a person writes the file, or asks an agent to); a run
  that goes on after the app restarts (today it ends as "The app closed while it ran"); a run on another project's lane settings
  (the dial is always Asks every time); a workflow's own steps that branch, wait or ask the person (T3 Code's `ask` and `step`):
  today a step is a message and the agent's own asks are the only questions. Not tried with a real agent: no message was sent to
  one for this item.
- From item 72 (MCP servers and skills): Grok's MCP servers in an added Grok account (row 264; its added accounts exist since item 101d),
  oh-my-pi's accounts (it has none, and pi's went with item 170), and every added account on Windows; the lists of OpenCode,
  Cursor and oh-my-pi on Settings › MCP and Skills (Gemini CLI's and Grok's are there since item 261; each of these reads its own
  files in its own format, which a Mac that has the program must confirm first: see the Settings bullet above for what was
  looked at); whether Codex, Gemini or Grok connected a server. (Gemini's and OpenCode's project files in a lane, and a
  skill that is a link or a nested repository, come since item 257.)
- The dial for a session in its own terminal: the shell starting the agent with the permission mode and allowed
  commands the dial gives (Claude Code's `--permission-mode` and `--allowedTools`). That is Rust, and it widens the
  shell's fixed list of arguments, so it wants its own review.
- Bringing the chat back with the files, after a rewind. The owner said yes on 6 Dec 2026 (item 293), so the decision a new
  thread in the developer's own agent history wanted is made; it is still not built, since neither Claude Code nor Codex has a
  message for it (see Bring it back) and the two routes below need a real agent to try, which spends the owner's plan. The
  routes: Claude Code's CLI has `--resume` with `--fork-session` (whether a resume brings back messages a rewind cut
  was not checked), and Codex has `thread/fork`, which could keep a copy of the thread before each rewind and move the session
  to it, at the cost of a thread more in the developer's own Codex history for every rewind.
- Rewinding a turn sent before the app restarted, or before the agent started again: Claude Code and Codex take back only
  the messages their running process was sent, so those turns are not offered.
- Rewind for a session in its own terminal, or with an agent other than Claude Code and Codex: the first sends no message
  through the app, and the others have no rewind of their own.
- Bringing the developer's uncommitted changes into a new lane's folder, or asking first: today none come along, and the
  chat says how many did not (left by item 257's first slice; "Try another way from here", item 157, already makes a lane
  from a folder's current files, and is the path to reuse).
- Codex in a lane's folder: a worktree keeps its git data in the developer's repository, outside the folder, so a `git
  commit` that Codex runs inside its workspace sandbox may be refused there and ask to run outside it. Not tried with a real
  Codex.
- A kept folder's changes brought into the developer's folder as a diff to apply (item 256 built Remove from a lane's row, several
  at once, counts past the newest 20 and the note at close; see [Kept folders, the rest](#kept-folders-the-rest-item-256)).
- A kept folder whose repository moved on disk: its record names the old place, so it is no longer listed; it stays under
  `~/.manut/lanes` until removed by hand. Found again, or pointed to, is not built.
- A closed lane's conversation: Claude Code and Codex keep it for the folder they ran in, the lane's own, so the + menu's
  past conversations of the project do not list it. Not built.
- What item 250 did not finish, in test results. DeepSeek Harness hands on no command's output, so its test runs are Not
  confirmed, as is the step of an ACP agent that carries neither its command nor its output (OpenCode and Antigravity were
  recorded; another agent's shape was not). The lane's kept output hides a key, never a password a test printed in plain words:
  the app's masker knows the shapes of keys, so the fold shows what the run printed, and it stays in memory. pi's own and OmO's
  words for a command the person denied were not recorded (oh-my-pi's were), so such a command ends as a failed step with the
  refusal as its output, not as declined, and an earlier result does not stand over it. Cypress was read from its source and not
  run. A mocha run whose failures print more than 64 KiB after its counts is still Not confirmed.
- Ask Kit to fix it on a lane, and the effort word. (Open pull request is item 75's Put up for review.)
- A sign-in the app cannot read (oh-my-pi, OpenCode, DeepSeek Harness, the ACP agents): no mark before the first
  message, only the chat's own words after it. A status command for each would need the shell's fixed list in
  `src-tauri/src/accounts.rs` to grow.
- The pane beside a lane: a way to hide it (it is always there for a lane). In the developer's own folder (item 249), the
  session's own edits told from the developer's, which needs the folder's state kept when a session begins (the Diff there shows
  both, from a start guessed from commit dates), and a Diff of a folder that is no repository (it reads from the chat's events,
  as a lane's does where the shell cannot read). The chat's events give a file's total as the sum of its edits, not git's net.
- A lane after a restart keeps its branch and its folder, but what its events showed (its test runs, Reverted) is of the run
  before and starts again, unless the terminal helper kept the lane: its replay brings them back (item 267), with the time a run
  finished not known. A lane the app ran itself still starts again.
- The main branch moving: the merge's result shown by the app as a diff after Kit merges (today Kit is asked to show it, and
  asked not to push), and a file both sides changed in the very same way is still counted as needing both changes. A lane
  whose folder Kit switched is read from its branch's commits only (item 253), so its uncommitted work and untracked files
  are not in that note.
- What keeps running (item 270 built a first slice: a lane's pane shows its own commands, and a terminal's command that left
  its shell is found by the session or group it kept). Left: a terminal's own session view does not show its commands;
  commands an agent runs other than by `sh -c` (OpenCode, the ACP agents) are not listed; a command that left its group
  and session (`setsid`) and one an agent detached are not found; Windows has no reader, so the page draws nothing there; a
  long-lived `sh -c` that an agent keeps for its own use would be listed as a command; and so might a helper a shell's
  startup file leaves running (not seen yet).
- The preview of a lane, past item 269b: Windows (an environment list of its own and the package manager's `.cmd` shim,
  and for the page in the pane, a frame that does not hold Tauri's scripts, which WebView2 puts in every frame); the page in the
  pane at `[::1]` (no CSP source names it); a preview kept across a full app quit and relaunch (previews survive webview reloads
  while the app process runs, and stop cleanly on `RunEvent::Exit`); and a preview started directly from the Code page's lane row,
  where only the session view has one.
- Where an agent's shell is. Since item 116 every Claude Code the app starts (a chat, Buddy, a terminal, a title run)
  runs with `CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR=1` (`fixed_env` in `src-tauri/src/providers.rs`, set after the
  person's own variables), so its shell starts every command in the session's folder and a `cd` no longer carries to
  the next command. The dial does not rely on that: see "The folder a session's commands run in".
- Asks that still name no path, so they ask the person (item 234b named the rest, in "How an ask is read"): an ACP
  agent's search, which may be a tool that reaches the network (OpenCode 2.4.2 gives context7's documentation tools
  that kind), and its move, whose destination ACP does not name; oh-my-pi's edits that carry their files inside a patch
  (`input`), and its searches, whose `path` may be a glob, one of its own addresses or several at once; and a Glob
  whose reach cannot be known (a `\`, a drive letter, or a `..` after its first wildcard).
- A kept secret handed to commands other than the preview (a project command, a test run): each would have to be started by
  the shell with it, never by Kit (item 293b built the ask in the chat and Move it out; see
  [Kit needing a secret, and a key moved out of the code](#kit-needing-a-secret-and-a-key-moved-out-of-the-code-item-293b)).

## Open in an editor (item 107)

A session row's menu, a lane's row menu and the command palette offer "Open in <Editor>", the third action of rule 30's folder
actions (`src-tauri/src/folder_open.rs`). It follows the same rules: the folder is an absolute path to a folder that exists and
is never put into a shell string, and nothing is run in it.

- **Which editors.** A fixed list the shell knows, in this order: Visual Studio Code, Cursor, Windsurf, Zed, Xcode (macOS only).
  Each is found on this computer by its app bundle (`/Applications`, `~/Applications`) or by its command (`code`, `cursor`,
  `windsurf`, `zed`) on the person's PATH, through `accounts::search_dirs` and `resolve`, never through a shell. On a Mac the
  bundle opens with `open -a <App> <folder>`, one argument each; a command found without a bundle, and every other system, runs
  the editor's own command with the folder as its one argument. JetBrains' launchers are not on the list: how each takes a folder
  was not confirmed from its documentation or from a `--help` on a computer that has one.
- **What crosses.** `editors_installed` lists (id, label) of the editors found; `session_open_in_editor` takes the folder and an
  id from the list. An id that is not on the list, or an editor not installed, is refused. A path or a command from the page is
  never an editor.
- **The choice.** Settings › Under the hood › Developer › Editor: Automatic (the first found, in the order above) or one found.
  Saved on this computer (`manut.editor`); a saved editor that is no longer found falls back to the first found, and the row
  says so. No free-text command: a typed command is a way to run anything, which needs the design of an ask (decisions).
- **Which folder.** A session opens the folder it works in (`workDir`): a lane's own worktree folder when it has one, never the
  developer's. The palette's "Open the project in <Editor>" opens the open project's folder on the Code page, which is the
  developer's own. When no editor is installed the action is not offered; a failure is said in the app's own words under the
  chat, under the lane, or at the top of the Code page.

## Saved terminal scripts (item 160)

The bottom terminal panel has a Scripts… button, and a bar above its tabs once a script is saved. With none saved there is no
bar (item 358: it was a row of about 45px for one button) and Scripts… is a small button in the tab row, right after the
new-terminal button; saving the first script draws the bar, with Scripts… in it, and removing the last takes the bar away and
puts the button back in the tab row. Wherever the button is, the focus returns to it when its sheet closes by any way: Escape,
a press outside, Cancel, Save, or the button again. A refusal of a run is still drawn above the tabs, with no bar. Scripts… opens a small sheet to add a
script, pick a saved one to edit, or remove it. A script has a name, commands with one command per line, a folder
picked from known projects, lanes and saved script folders, or the focused terminal's folder, and two ways to open:

- **One new tab, one after another:** type the commands in their written order into one new login shell.
- **Split panes, one command each:** one new tab with one login shell for each command, using the panel's existing
  four-pane limit. Each pane starts in the same chosen folder.

The list stays in app-local storage on this Mac (`manut.terminal.scripts`), as keyboard settings do. New scripts go
at the end, editing keeps their positions and removing closes the gap. Up to 50 scripts are kept, with up to 20
commands in one tab, or four for split panes, and 2,000 characters per command. No path can be typed into the folder
picker. A fixed chosen folder remains known through its saved script after its last terminal closes; the focused
option uses the selected panel pane's starting folder at Run. A terminal's OSC 7 path remains a title, as for the
panel's own splits. A missing folder refuses the script instead of starting it in home.

Control+1 through Control+9 run the first nine scripts in bar order, including from inside a terminal. Their buttons
show those keys with item 167d's key caps, tooltips and `aria-keyshortcuts`, and each script is a palette action with
the same key and the same Run function. Scripts after the ninth have buttons and palette actions without keys.
Command+1 through Command+9 still open team members. Off macOS a saved script takes its Control digit before the
older team-member fallback. Composition, repeated keys, key recording and open modal surfaces do not launch scripts.

**The person's typing.** These commands go to the existing terminal PTY writer as if typed, separated by Return.
They do not pass through Kit's dial or create an approval card. They differ from item 145's lists read from a
project, which still ask first. The shell stays usable afterward; a script is not an unattended workflow. A command
that reads terminal input can consume following typing, just as when the person types several lines themselves.
The saved commands are never replayed by restoring a tab after restart or by pressing Return to retry an ended shell.

**The agent rule.** Save invokes `terminal_script_check` in Rust. Run checks again before making a layout, and each
actual `shell_start` takes the full list, launch mode and command index through `terminal_scripts::start_with`.
Before the shell starts any process or writes any command, the entire list passes the single
`lane_scripts::agent_refusal` from item 145, now `pub(crate)`. pi and OmO are refused, and every visible known agent
option Providers refuses is refused here too. The public reason names only the agent, never arguments or command
text; nothing in the script runs. This inherits item 145's conservative check of visible launches, not an interpreter
of arbitrary aliases, scripts or computed executable names.

Rust tests use a recording process factory at the same boundary `shell_start` calls: a safe first command followed
by a refused one creates no process in either mode. Removing the run-time whole-list check must fail that assertion,
independently of Save's tests. Desktop tests cover refused saves with why, persistence, order, key caps, folder choices,
launch layouts, one-shot retry, the Tauri payload and palette actions. `e2e/terminal-scripts.spec.ts` covers these user
flows in the terminal specs' mock style; the helper leaves it to CI and does not run Playwright.

The focused checks, from the repository root:

```sh
UPDATE_I18N_SNAPSHOT=1 pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run --maxWorkers=2 src/terminal/scripts.test.ts src/terminal/ScriptBar.test.tsx src/terminal/scriptHost.test.ts src/terminal/scriptKeys.test.ts src/terminal/scriptTauri.test.ts src/terminal/state.test.ts src/terminal/terms.test.ts src/app/keys.test.ts src/app/keyList.test.ts src/app/shortcuts.test.ts src/palette/registry.test.ts src/palette/Palette.test.tsx src/keysheet/KeySheet.test.tsx src/settings/KeysRows.test.tsx src/i18n/areas.test.ts src/i18n/i18n.test.ts src/i18n/literals.test.ts src/i18n/oneModule.test.ts
pnpm --config.verify-deps-before-run=false typecheck
pnpm --config.verify-deps-before-run=false --filter @manut/desktop build
```

From `apps/desktop/src-tauri`, run
`CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked scripts::tests --lib` (the new module and item 145's shared check).
For the mutation check, temporarily remove only `check(&launch.commands, launch.mode)?;` from `start_with` and run
that same Cargo command with the filter
`terminal_scripts::tests::terminal_script_refused_run_never_starts_any_process`. It must fail with
`a refused script created a process`; restore the check and rerun the module tests. The recording factory does not
execute the command text, even while the check is deliberately absent.

## A terminal waiting for you (item 152)

An app-started Claude Code terminal on macOS or Linux outside an AppImage gets observation hooks in its one-run
`--settings` JSON (`claude_usage.rs`, `terminal_session_settings`). The person's settings files are never changed;
Claude Code merges the hooks with their own. Their status line still runs through the existing usage relay, unchanged.
Without a personal status line, the override contains hooks only and reserves no extra status row.

- `UserPromptSubmit` and `PreToolUse` report Working. `PermissionRequest` reports Needs you immediately;
  `Notification` matches only `permission_prompt|idle_prompt`. `Stop` reports done. These names and payloads come from
  [Claude Code's hooks reference](https://code.claude.com/docs/en/hooks), checked with installed Claude Code 2.1.332.
- Every command runs `manut --terminal-status-relay <run-key> <fixed-state>`, handled before app startup. This is a
  separate mode from the status-line relay: it runs no command, accepts at most 64 KiB (reads one extra byte to detect
  overflow), never echoes its input, emits no stdout or stderr, and exits 0 on every recognized invocation. Malformed and oversized inputs are ignored. A subagent's ask is shown too; its working or completion cannot clear the main terminal's wait.
  Only state and time are recorded, atomically under `.manut/terminal-status`, using a new key for each PTY run.
- The row and open terminal header reuse a lane's one dot: Working blue and moving, Needs you amber and still, done
  grey. A finished turn not opened yet uses the sessions store's own unread mark, title weight 600 and the lane's
  finished-time line. Looking clears that finish mark; a new turn puts it behind. A permission wait stays until a
  later hook changes state, even if the terminal is opened. No terminal completion claims tests passed.
- Needs you lists a waiting terminal, and its menu count includes it. Look opens that terminal. It sends no
  input, chooses no permission, and settles no approval. Answer in the CLI's own prompt. Kit's terminal dial (item 30)
  is unchanged. A restart or exit clears page state; a new run never reads an older run's file.

Codex is unchanged. Its installed 0.169.0 config schema and hooks guide document prompt, tool, permission and stop
hooks, but no equivalent idle notification. There is no invented `Notification` hook, trust bypass or change to its
configuration. Windows and AppImage terminals retain the existing relay restriction.

`terminal_status_relay.rs` runs the actual binary with stand-in payloads and a temporary home, checking empty stdout,
empty stderr and exit 0, including malformed and oversized inputs. Rust tests cover fixed settings and separate PTY
runs; desktop tests cover the shared mark and Needs you's open-only action. `e2e/terminal-needs-you.spec.ts` covers the
visible states and PTY writes with the mock host. It is run by CI, not by the item helper.

## Terminal fixes from Paradev (item 148)

Three fixes lifted from Paradev's terminal (`docs/paradev-parity.md`, "Terminals"; the files are in `CREDITS.md`), each with its
tests ported to vitest, all in `src/sessions/term/`, and no new dependency.

- **The keyboard and mouse given back when an agent dies uncleanly** (`engine-reclaim.ts`, `leaked-input-modes.ts`). An agent
  killed or crashed in the middle of its screen never writes the escapes that turn its input modes off, so every key reached
  the shell encoded (Ctrl+C as `^[[99;5u`) and the mouse printed reports until Reset. Paradev's reclaimer decides which of the
  Kitty keyboard protocol, mouse reporting and focus reporting the program left on, from the escapes xterm's parser saw it
  send. Paradev knows the shell is back by a marker its own shell wrappers print; Manut AI puts no hook into the person's
  shell and never edits its configuration, so the sign is the end of the agent program the shell of this app started for the
  terminal: `terminals.ts` calls `programEnded` from that program's exit, the same exit that makes the row go on as the login
  shell. It writes the escapes at once (so the line that says the agent ended is drawn on the screen the terminal goes back
  to) and again once what the program printed has been read, and writes nothing when the agent turned its modes off itself.
  Bracketed paste and application cursor keys it left on are turned off too (what Paradev turns off for a brand-new shell over
  stale content), and so is the alternate screen when the program entered it with `?1049h`; Paradev does not leave it. The
  shell then draws on the screen and the scrollback it had, and the last frame of the dead agent goes, as after a clean exit.
  A Shell row, and an agent the person starts by hand inside one, give nothing back: `session-fg` says only which program is
  in front, so the app cannot tell an agent that ended from one stopped with Ctrl+Z, whose modes it still needs. Reset in the
  terminal's menu is still there for that.
- **Cmd+click on a file path** (`engine-paths.ts`, with Paradev's parser as `link-parsing.ts` and `link-fallbacks.ts`).
  `path:line:col`, `path:line`, a path alone and the other forms compilers and agents print (`path(12,5)`, `File "path", line 3`,
  `path#L12`) are links across rows the terminal wrapped. Only a file that exists inside the terminal's session folder (a TERMINALS
  row's folder, or a lane's own; a bottom-panel pane's when its shell started in the folder it was asked for) is one. The page asks
  the shell about the paths of a line at once (`session_files_in_folder`: the real path is read, so a `..` that climbs out and a link
  that leads out are outside, and a folder, a missing file and an outside file all answer none), and it never asks about a path that
  reads as outside the folder. The click goes through item 107's call (`openFileInEditor`, `session_open_in_editor` with the file):
  the editor is one of its fixed list named by id, the file is named from the folder and checked again by the shell before anything
  starts, and with no editor installed there is no link. The line goes only where the editor's own documentation says how: VS Code
  and Cursor `--goto <file>:<line>:<col>` (each one's `--help`, read on this Mac; VS Code's command line page), Zed
  `<file>:<line>:<col>` (zed.dev/docs/reference/cli; Zed is not installed here), Xcode `xed --line <n> <file>` (`xed --help`, read on
  this Mac). Windsurf's documentation (docs.windsurf.com) names no option, so its file opens with no line. On a Mac with the app
  bundle, the program inside the bundle that takes a line is run (VS Code's and Cursor's `Contents/Resources/app/bin/`, read here;
  Zed's `Contents/MacOS/cli`, zed.dev/docs/macos; Xcode's `xed`), never the `code` on the PATH, which on this Mac is Cursor's; with
  none, `open -a <app> <file>` and no line. No editor was started to check: the argument lists are tested. A refusal is said beside
  the link in the app's own words (`editorWhy`). Left out of Paradev's: `bareWebUrl` (it needs the `tldts` package), the word and
  styled-text links and the whole-line fallback (each would ask the shell about every hovered line), and its search for a file by name.
- **Copying by Ghostty's whitespace rules** (`engine-copy.ts`). The spaces a row is padded with are not copied, blank lines at the end
  go, rows the terminal wrapped join into the line they were, a wide character is copied once, and a rectangular selection is copied
  cell by cell. Every copy uses it: the copy key off macOS, copy on select, the menu's Copy, and the terminal's `copy` event (Cmd+C from
  the Edit menu), which is answered again after xterm's own raw text. Paradev's 48 test cases run, its Ghostty `selectionString` cases
  among them, on a real xterm 6 (it used `@xterm/headless`, which is not a dependency here). The selection mode lives in a private field
  of xterm; `e2e/term-copy.spec.ts` fails when a bump of xterm takes it away, and copying then falls back to xterm's text with the
  padding trimmed.

## Bring over Claude Code and Codex work (item 101e)

A person who already used Claude Code or Codex on this Mac is offered their folders as projects, and those folders'
conversations in History. The pieces are `src-tauri/src/import_past.rs` (the look), `past_chats.rs` `recent` (History's
list), `src/importPast/offer.ts` (the rules and what this computer keeps), `ImportPast.tsx` (the dialog) and
`broughtOver.ts` (History's rows).

- **When it is offered.** Once, by itself: on the first launch after the first-run setup (finished or skipped), the app
  looks once, and opens the offer only when a folder that is not a project here yet was found. Closing it in any way
  (Not now, Esc, a click outside, Done) counts as the offer made (`manut.importPast` `offered`), and so does a look that
  found nothing new; a look that failed is tried on the next launch. After that, History's **Bring over…** opens it by
  hand at any time. An install that finished its setup before this item is offered it once on its next launch.
- **What it looks at.** The homes past chats reads (the one a new session of each agent uses), with past_chats.rs's own
  readers: Claude Code's `projects/<slug>/<uuid>.jsonl`, whose own `cwd` names its folder, and Codex's
  `sessions/YYYY/MM/DD/rollout-*.jsonl`, whose `session_meta` does. A conversation is one the + menu would list: the
  person typed something in it, and a Codex subagent's thread or a fork is not one. Each file is read from its start
  only until its folder and a typed line are found (at most 256 KiB), the newest 3,000 of each agent and 256 MiB in all.
  A link anywhere under those folders is refused. Nothing is written, and only folders and counts reach the page.
- **What is skipped, and said.** A folder no longer on this Mac, a Codex rollout written compressed (`.jsonl.zst`)
  that cannot be unpacked (corrupt or cut short; the others are read like plain ones, item 106b), a file that cannot be
  read or is not JSON lines, and files past the bounds are each counted, and the offer
  says how many of each in one line. Never offered: the home folder itself, the disk's root, and folders under the app's
  own `~/.manut` (its lanes and account homes).
- **The offer.** Each folder newest first, with its conversations of each agent and how long ago the newest changed;
  one already on the Code page is marked "Already a project" and cannot be picked. Nothing is picked until the person
  picks, and one line says that nothing in the agents' files is copied, moved or changed and nothing leaves this Mac.
  Bring over N projects… shows the picks again to confirm; only its Bring over adds anything.
- **What bringing over does.** Each pick becomes an added folder on the Code page (`folders.ts` `addFolder`, as New
  folder… and New project add), the newest on top, and is kept in `manut.importPast` `folders`. `addFolder` adds a
  folder that is listed already only once, so running it again adds nothing twice.
- **History.** The conversations of the folders brought over that are still on the Code page's list (one removed with
  Remove from list leaves History too) are Code rows among the days: the agent's mark, the title, the folder's name and
  the agent's name. History shows the newest 30 of each agent across all those folders (`past_chats.rs` `recent`, which
  reads about twice that many Claude Code transcripts however many folders there are) and says so under the list when
  there are more. A row opens the conversation and continues it exactly as the + menu's past conversations do
  (`sessions.ts` `continuePast`): its last messages shown, then the agent resumes it.

`import_past.rs` and `past_chats.rs` test the look on made-up homes in a temporary folder (counts, skips, links, bounds,
the folders never offered, and that nothing under the home changes); `offer.test.ts`, `ImportPast.test.tsx`,
`broughtOver.test.ts` and `historyLanes.test.tsx` hold the rules, the dialog and History's rows; `e2e/import-past.spec.ts`
walks the offer, the confirmation, the result in History and on the Code page, a second run and Not now on the mock host,
with pictures in light and dark (`MANUT_SHOTS`).

## Edit files inside a lane (item 165)

Files keeps item 149's preview until **Edit** is pressed. CodeMirror 6 then edits one file with line numbers,
syntax highlighting for JS/TS (including JSX/TSX), JSON, HTML, CSS, Markdown, Python and Rust, undo/redo and
Command+S / Ctrl+S. Other extensions edit as plain text. Only complete, unmasked UTF-8 text up to **256 KiB** is
editable. A cut, binary or masked file stays a preview and can be opened in the person's external editor. File
contents and drafts live in memory only, separately by lane and path. Switching files or panes keeps an open draft;
closing a dirty editor asks before discarding it. Quitting the app does not persist drafts. Auto save is off until the
person turns it on (item 255, below).

**Save** calls `lane_file_save` with the lane folder, a relative path, the draft and the SHA-256 hash of the opened
bytes. The shell reuses `lane_files.rs`'s ownership, config and path checks: the lane is one this app made, both the
named file and its resolved target are inside that lane, and neither is git metadata or ignored. The ignore check
uses `check-ignore --no-index` so even a tracked file that became ignored cannot be written. No page-supplied absolute
file path is accepted. The cap counts UTF-8 bytes, not JavaScript characters.

The shell compares the current bytes to the opened hash. A mismatch writes nothing and returns only a conflict hash.
The banner has three explicit answers:

- **Keep editing** keeps the draft and the originally opened hash. A later Save checks that version again.
- **Load from disk** replaces the draft with a fresh bounded, masked read and its hash. A failed read preserves the draft.
- **Overwrite** saves the draft against the version the banner checked. If disk changed again, the banner remains and
  asks again. No unconditional force flag and no automatic merge exist.

On Unix the write opens each canonical parent with `openat` and `O_NOFOLLOW`, creates a random temporary file in the
same folder with `O_EXCL` and mode 0600, writes and syncs the whole draft, rechecks the path and hash, then atomically
renames it into place. Ordinary read/write/execute permissions are retained; setuid/setgid bits are not copied.
Failed/abandoned attempts remove their temporary entry. This app serializes its own mutations. Another process's final
write and this rename cannot be a single filesystem transaction: a process writing in the short interval after the
last hash check can still race. There is no claim of cross-process locking. Non-Unix writes fail closed until an
equivalent handle-based implementation is available.

**New file** asks for a relative filename (its parent must exist) and creates an empty file. **Rename** changes the
basename in its current folder. **Move** asks for a full lane-relative destination. Existing destinations are never
replaced, including if created after the question opened. **Delete** names the file and asks first; if git does not
track it, the question says it cannot be brought back. A file becoming untracked during the question requires the
warning to be acknowledged again. Only files are removed, never folders. Rename and Delete refuse a final symbolic
link rather than silently acting on its target. These are the person's own local things (decision 175): they do not
make an approval-core request, stage changes, commit, run a shell command, publish or touch the developer's checkout.

While the lane's agent has a turn in progress, the editor says it may be changing files. Saving remains available and
keeps the same hash check. All new `files.*` words are English first in the four area dictionaries.

**Compare (item 255).** *Compare with saved* shows the draft against the version last saved here (the words the file had
when it was opened, last saved or last loaded from disk) and says "Nothing is different." when they match. Beside a
conflict banner, *Compare with disk* reads the file as it is now, through the same bounded and masked `lane_file` read, and
shows the draft against it, so a person can see what changed underneath before choosing Keep editing, Load from disk or
Overwrite. It writes nothing and does not touch the draft. A view the shell gave no hash (cut short, or with something
masked in it) is not compared, and the page says so in words. The comparison is the Diff's own `DiffView` with line
numbers (`code/FileCompare.tsx`), and masks every line as the Diff does. Its lines come from a line diff written for it
(`code/textDiff.ts`: Myers' O(ND) algorithm of 1986, no dependency) with three lines of context and git's hunk headers. It
is bounded: at most 1,000 edits are searched (beyond that the whole file reads as removed and added) and at most 2,000 rows
are drawn ("N more lines", as the Diff says). A change only to the line break at the very end of the file is said in a
sentence, since it is no line of the layout.

**Auto save (item 255).** A checkbox beside Save, off until the person turns it on: one choice for every file of every
lane, kept on this computer (`manut.files.autosave`, as the Diff's layout is, and held in memory for the run where storage
can keep nothing or cannot be written, so the person can still turn it off there; turning it off then tries to remove the
stored choice, so an older yes does not return at the next start unless storage refuses the removal too). Where the next start
would read a different choice from the one on the switch (a write that storage refused), a line under the switch says that it
holds only until the app is closed; the switch itself always shows the choice in force, so that a person who turns auto save
off is obeyed. On, a draft that has stayed as it is for a second is saved once (`code/autoSave.ts`). It is the editor's
ordinary Save with the hash of the version the editor holds, never an Overwrite, so a file that changed on disk is left as
it is: the banner appears as for a Save of the person's own, and auto save pauses ("Auto save is paused because the last
save did not go through. Save once yourself and it starts again.") after any save that did not go through (a conflict, an
error, a file too large). The pause ends when a save of the person's own goes through (Save, or Overwrite on the banner),
when they Discard changes, when they Load from disk, and when the editor is closed and opened again. Typing does not end
it, and nor does Keep editing, which only answers the banner and keeps the draft: after a conflict the person saves once
themselves. The person may go on typing while an auto save is in flight; the words typed
meanwhile are the next save's, and the draft is not marked saved. Nothing is saved while the discard question is open, and
words typed just before the person goes to another file or closes the pane are saved on the way out (when an auto save is
then in flight, those typed during it are saved as soon as it is done, unless the person has turned auto save off by then, in
the next file's editor or anywhere: the watch asks the choice itself and not a copy; where that save does not go through, they
stay in the buffer the pane holds as unsaved words, which the file shows as "Unsaved changes" when it is opened again). Auto save is a watch
around the editor in the main window and is not part of the buffer the lane's second window shares, so that window keeps
its own Save as before and draws neither the comparison nor the checkbox. Saves into the lane's own folder remain the
person's own local things (decision 175): auto save adds no approval-core request and no way to write that Save does not have.

`lane_file_write.rs` tests path refusals as a table, tracked-but-ignored files, changed hashes (including a second
Overwrite conflict), byte caps, masked/partial/binary refusal, inode replacement with an old descriptor still seeing
the original bytes, preserved permissions, temporary cleanup, exclusive destinations, rename/move/delete and swapped
links/parents. `scripts/check-file-editor-mutations.py` deliberately bypasses both hash guards as one contract, then
the write-only ignore guard, and requires each mutated regression to fail before restoring and rerunning the source.
Desktop tests walk Save and each banner answer, Delete/Cancel, failure recovery and the saved-preview cache.
`e2e/file-editor.spec.ts` covers the real CodeMirror surface and local operations against the stand-in shell; helpers
do not run it, CI does after the lead commits. Item 255's tests: `fileTree.test.ts` and `FolderTree.test.tsx` (the tree, its
rows, marks and keys), `textDiff.test.ts` (the line diff against a plain table of the longest common run, with property tests),
`autoSave.test.ts` (the second, the pause, the write on the way out, in fake time) and the compare and auto save cases of
`fileEdit.test.ts` and `FileEditor.test.tsx`; `lane_files` in Rust holds the marks against real git; `e2e/lane-files.spec.ts`
walks the tree, the note when git cannot say and Show more, and `e2e/file-editor.spec.ts` walks both comparisons and auto save
(off at first, one write for a burst of typing, a conflict that pauses it, the write on the way out).

`bundleCompatibility.test.ts` builds the desktop in memory and scans **every emitted JavaScript chunk**, including
lazy editor chunks, for `(?<=` and `(?<!`. Either fails the test. CodeMirror's exact package versions are in the
lockfile and credited in `CREDITS.md`. The first scan also found existing application regexes and Markdown's
`mdast-util-gfm-autolink-literal` 2.1.2: the former use equivalent non-lookbehind expressions and the latter has a
pnpm patch moving the same prefix tests into matcher callbacks. Markdown and security-boundary regressions remain
covered. This syntax check does not replace a release smoke test on an actual macOS 11 machine.

To repeat the desktop checks from the repository root (two workers avoid this Mac's known parallel i18n scan timeout):

```sh
UPDATE_I18N_SNAPSHOT=1 pnpm --config.verify-deps-before-run=false --filter @manut/desktop exec vitest run --maxWorkers=2 \
  src/code/fileEdit.test.ts src/code/FileEditor.test.tsx src/code/CodeMirrorFile.test.ts \
  src/code/LaneFiles.test.tsx src/code/LanePane.test.tsx src/code/fileRead.test.ts \
  src/code/fileStore.test.ts src/code/fileTree.test.ts src/code/FolderTree.test.tsx src/code/textDiff.test.ts \
  src/code/autoSave.test.ts src/code/fuzzy-scorer.test.ts src/code/command.test.ts \
  src/code/command.hostile.test.ts src/code/bundleCompatibility.test.ts \
  src/sessions/laneFilesHost.test.ts src/sessions/laneFileWrites.test.ts \
  src/runtime/skillBundle.test.ts src/chat/parts/markdownCompatibility.test.tsx \
  src/lib/notify.test.ts src/lib/notify.ask.test.ts src/lib/notify.outside.test.ts \
  src/lib/notify.device.test.ts src/i18n/i18n.test.ts src/i18n/areas.test.ts \
  src/i18n/literals.test.ts src/i18n/oneModule.test.ts
pnpm --config.verify-deps-before-run=false typecheck
python3 apps/desktop/scripts/check-file-editor-mutations.py
```

From `apps/desktop/src-tauri`, run the affected shell tests, using the same target directory as the mutation checker:

```sh
CARGO_TARGET_DIR="$HOME/Library/Caches/manut-ai-cargo-target" CARGO_BUILD_JOBS=2 cargo test --locked --lib lane_files:: -- --test-threads=1
```

The helper's broader Rust gate is `cargo test --locked -- --test-threads=2` with those same environment variables.
The Playwright spec is left for CI after the lead commits; no local browser or app window is needed for the commands above.

## The owner's view of Kit's work (item 251)

The design for row 251 of `docs/plan.md` (issue #225), from item 220's coverage audit (`docs/desktop-coverage.md:348`), written 3 Dec
2026. It is a design, built one slice at a time: the rows at the end are the order, and the last section says which are built. The top
of this file sums up the canvas's boards in one line, "A shop owner sees a note and a button; a developer sees the lanes, the diff,
the tests and the terminal", and the Code board ends on its own, "A shop owner sees only the note on the left. A developer gets the
diff, the preview and the tests.", which the desktop does not draw until there is an owner's view (`docs/decisions/archive.md:541`).
A path that starts with `src/` is the desktop's, under `apps/desktop/`.

### How the app knows today

Nothing in the app tells an owner from a developer. What it knows instead:

- **The runtime and a shop's roles.** Practice or Connected is chosen on this Mac (Settings › Developer, `docs/runtime-adapter.md:32`).
  On Connected each shop is opened with a session whose role the API gives, `owner` or `helper` (`docs/runtime-adapter.md:422-423`,
  `:573-576`; `helpedShop`, `src/lib/shops.ts:30`), and approval-core has those two roles and no other
  (`packages/approval-core/src/types.ts:25`; `mayDecide`, `roles.ts:16`). They say who decides a shop's messages, replies, money,
  posts, payments and records.
- **Kit is in no shop.** The API has no job for Kit (`apps/api/src/routine-setup.ts:294`), so Connected's team lists no Kit, and Home's
  box offers Kit there only as a lane on this Mac (251f below; `recipients`, `src/pages/home.ts`); Practice's team lists Kit as a
  scripted member. A lane runs on this Mac, in the person's own folder, on their own coding agent's sign-in (`startLane`,
  `src/sessions/sessions.ts:392`; `src-tauri/src/lane.rs`), and no shop sees it. The People page leaves "Use Code" out for that reason: Code runs on the person's own
  computer whatever their role (`docs/people.md:262-264`).
- **Every ask a lane makes is the person's.** Each ask this Mac settles for itself is decided as approval-core's `owner`: a pull
  request or a merge (`src/code/reviewAsk.ts:8-9`, `:46`, a `public_post` decided by `this-mac`), a kept lane's agent's asks
  (`src/sessions/daemonLaneAsks.ts:37`), and helper lanes (`src/jobs/helperAsks.ts:8`: "On this Mac the person is the owner of their
  own lanes.").
- **Settings keeps the developer's pages apart.** The everyday pages come first and the developer's are under one entry, Under the
  hood, so that an owner who is not technical never meets them unasked (`src/settings/pages.ts:30-35`). Code's first-visit choices
  are one of them (`:55`, item 167j).
- **The code editor has one view.** The Code page, a lane's chat with the pane beside it (Diff, Preview, Tests and Files), its
  header's branch, request and one button, and the terminal are all the developer's (line 29 above). The pane can be hidden on this
  Mac (`manut.lane.pane`, `src/code/paneState.ts:6-11`), which is a layout and not a role. A paired phone already sees less: a lane's
  messages, its step and its asks, and no diff (`docs/remote-access.md:14`, `:39`), at a level this Mac gave that device
  (`packages/remote-channel/src/levels.ts`).

### Who is an owner and who is a developer

- **The owner of Kit's work is the person at this Mac.** Kit's lanes run on their computer, in their folders and on their coding
  plan, and they settle every ask a lane makes as approval-core's `owner`, as today. Nothing sets this and nothing takes it away: a
  shop's helper owns the lanes on their own Mac, and a shop's owner gains nothing on someone else's.
- **A developer is an owner who chose to see the code.** It is a view, not a role: it changes what is drawn, never what may be done or
  who decides; it is never sent to the API; and approval-core gets no third role beside its two (CLAUDE.md, and `docs/people.md:19-22`
  on why a second rule beside `mayDecide` is refused). The developer's view is the owner's with the code added.

A shop's role would be the wrong source: it says who decides the shop's asks, from the session the API verified
(`docs/people.md:51-66`), and Kit's work never reaches a shop. Nor can the Mac guess it: every lane runs on a signed-in coding agent,
so having one says nothing of who reads code.

### Where it is set, and by whom

- **One choice, the person's own, on this Mac:** "Show the code", off for the owner's view and on for the developer's, kept in local
  storage as `manut.code.view` (`owner` or `developer`) beside Code's other choices (`src/code/codeVisitState.ts:15-16`). Each Mac
  account has its own, and two people who share one account share it. No runtime, shop, role or page writes it.
- **Where:** a row in Settings › Under the hood › Code, with the first visit's three choices (`CodePreferences`,
  `src/code/FirstVisit.tsx:84`), which Settings' search finds (item 167i); a fourth card on Code's first visit, "What do you want
  to see of Kit's work?", answered with Kit's note and its one button, or the code too; the Simple / Developer switch at the top right
  of the Code page (`CodeViewSwitch`, item 328); and the same switch in the main window's open lane header (`LaneViewSwitch`, UX G05
  #1113, collapsing into an overflow menu on narrow headers while preserving the active lane, drafts, waiting asks, pane state, panel
  widths, terminal shortcuts and keyboard focus, and blocking unsafe in-flight transitions with a reason). Detached lane windows follow
  the stored choice in read-only mode with a quiet view indicator and never write it.
- **The default, decided once.** The first read that finds no choice writes one, at once, from what this Mac already keeps: the
  developer's view for a person who has used Code (a coding session in `manut.sessions.recent`, a project's level in
  `manut.kit.projects`, or a project or an agent chosen on the first visit), so nothing changes under anyone who works there today,
  and the owner's view for everyone else. It reads only this Mac's own storage, so it never waits on the sessions the shell lists, and
  a lane started later never turns an owner into a developer. A choice once written cannot be told from the person's own, so no Mac
  is given a default until the owner has answered open question 1, and row 251a waits for that answer. (Open question 1.)

### What each sees

| | Owner's view | Developer's view |
| --- | --- | --- |
| A lane's header | The title, Kit's state in words with the lane's one mark (item 167b), and the one button with its request's state in plain words | As today, adding the folder and the agent, the request's link, the branch tag, the request's number, Fork, Open in a window, and the pane and terminal toggles |
| A lane's body | The chat alone, the canvas's "note on the left": the person's request; each finished turn as one line of what it did ("Edited 3 files and ran 14 tests", row 250) that does not open into its steps; Kit's note, the turn's last answer; and every ask as its card, whole | The chat with each step's commands, file diffs and thinking, and the pane beside it: Diff, Preview, Tests and Files |
| Telling Kit what to change | The box, Add files, the microphone and Send; Kit's dial said as its level's words; Rewind, the way back | As today: also the agent, the model and its effort, and the agent's own modes beside the dial |
| The Code page | "What should Kit build?" (item 167g's box) over the project's lanes as rows of work, each with its title, its one mark in words and its request's state; Kit's dial, with "Going live always asks, at every level" | As today: the Lanes band or Board with branches, ports and commits, the kept folders, New project, the terminals, Tasks, the phone simulators and the coding plans |

The same in both views: the side menu's lanes and the palette (a title and one mark, items 167a to 167c), Needs you, the
notifications, Settings, and a paired phone, which shows no diff and has no button (`docs/ios-design.md:35`).

**Never hidden: an ask.** A card names the exact action it settles (a command's whole line; a pull request's repository, branch, base,
title and body; a merge's method and message) in both views, since an approval that names less is no approval. The owner's view may
put one plain line above a card, and never shortens it.

### The one button

- **The same step, from the same function.** The owner's button is `nextStep`'s (`src/code/LaneStep.tsx:58-64`): Put up for review
  while the branch has no open pull request, then Merge once its request is open and not a draft. A press goes through `pressStep` and
  item 75's flow (`src/code/Review.tsx`): the ask opens in approval-core as a `public_post`, is decided once as `owner`, and only a
  settled Yes reaches the shell's `review_settle` (`src/code/reviewAsk.ts:34-54`). No new ask, kind or role, and no second way to
  merge: the owner's view is a second face on the one path, and the only additions are a read-only call and a stricter rule on that
  same ask, both below.
- **In an owner's words:** "Send for review" and "Use this change", with the request's state beside the button in plain words and
  without its number or stack chip. One line over the ask's card says who will see it: everyone who can see the repository, and for a
  merge, that the change joins the base branch and may be deployed from there. It says nothing of customers or of a site: the app
  cannot know whether anything is built from that branch or when it ships, and it promises nothing it does not know.
- **Never more than the developer's, sometimes less.** The owner's view offers Merge only for a request the host has said is ready,
  and said lately (next bullet). Otherwise the line says what it waits for ("Waiting for its checks", "Waiting for a review", "1
  check failed. Ask Kit to fix it.") and no button shows, while the developer's view still offers Merge. A value the host did not
  say is unknown, and an unknown offers nothing: it is never read as none. The guard is for someone who cannot read the diff and is
  not a permission, since the same person can show the code; the host's own rules still decide at the merge. (Open question 2.)
- **How a request is known to be ready.** From a read of that one request by number, not from the repository's list: `gh pr view`
  or GitLab's `mr view`, as `view_argv` reads a request for a merge (`src-tauri/src/review.rs:392-402`), asked for GitHub's
  `headRefOid`, `updatedAt`, `isDraft`, `state`, `mergeable`, `mergeStateStatus`, `reviewDecision` and `statusCheckRollup`, and for
  GitLab's `sha`, `updated_at`, `draft`, `state`, `detailed_merge_status` and pipeline, whose field the build reads from GitLab's
  documentation. The checks and the
  head come in one answer, and the checks are the head commit's own (`statusCheckRollup` is a field of the commit, as
  `src-tauri/src/gh_me.rs:263` queries it). A request is ready when it is open and not a draft; `mergeable` is `MERGEABLE` and
  `mergeStateStatus` is `CLEAN` or `HAS_HOOKS` (GitHub's words for mergeable with passing commit status, so not `UNSTABLE`,
  `BLOCKED`, `BEHIND`, `DIRTY` or `UNKNOWN`); no listed check failed or is pending (a skipped one counts as passed, as
  `src-tauri/src/tasks.rs:421` counts it); `reviewDecision` is neither `CHANGES_REQUESTED` nor `REVIEW_REQUIRED`; and the read is no
  older than `PULLS_MAX_AGE` (five minutes, `src/tasks/pulls.ts:51`) when the line is drawn and for as long as it stays drawn (below).
  An empty `reviewDecision` (GraphQL's null, which `gh` prints as an empty string) is the host saying that no review rule has given a
  decision. It is read as that, neither as an approval nor as an unknown, because what says that a request still needs an approval is
  `mergeStateStatus`, which is `BLOCKED` for it and so is not ready: the rule never rests on `reviewDecision` to know that an
  approval is missing, and a repository with no review rule can be offered Merge. A `reviewDecision` that the answer lacks
  altogether is an unknown and offers nothing. A list of no checks counts as none only when the app has seen this same head commit
  with this same update time of the request for at least `PULLS_MAX_AGE` before that read: a host lists no checks for a head until
  they start, and a push gives a request a new head, so the request's age says nothing of its head's. The update time is there
  because a head can go from A to B and back to A between two reads, which the head alone shows as no change, and a rewind to A can
  start workflows that its first push did not. The host moves the update time on any update to a request, a comment included, so a
  change of the head or of the update time starts the count again, which costs only another wait. The build confirms by hand, on a
  scratch request on each host, that a force push of an earlier head moves it; where it does not, an empty list never counts as none,
  and Merge is offered only where checks are listed and passed. A list holds only the checks the host has registered, so a workflow
  that has not started is in no list, and a list of passed checks says no more than that: what a repository requires is told by
  `mergeStateStatus`, since a required check that has not passed keeps it from `CLEAN`, which is why the rule needs it beside the
  list. A check the repository does not require and the host has not registered is known to no one, so the owner's Merge waits for
  none such, as the developer's does not (open question 2). The app keeps each request's last read in memory with the time it was
  made and the time it first saw that head with that update time. It reads when the lane shows a request it has
  no read of, when the owner comes back to the lane's window, and when they press "Check again" beside the waiting line, so a wait
  also ends while the window stays open; never because time has passed, and at most once for a request in `PULLS_MAX_AGE` (a press
  inside it reads nothing, and the line says when it last looked). Time passing only takes the button back: a read goes stale while
  the window stays open and nothing else happens, so the lane sets one local timer for the moment the read it draws Merge from is
  `PULLS_MAX_AGE` old and draws again then, from the read it holds, the line saying when it last looked, with "Check again" and no
  button. That timer asks the host for nothing, a newer read sets it again, and leaving the lane clears it. A request that no list
  shows, since the list stops at `BOARD_MAX` (50,
  `src-tauri/src/pulls.rs:39`), is read the same way; when a read fails the line says so and no button shows.
- **The shell asks the same question again.** A merge asked from the owner's view carries a mark to the shell: the head commit the
  app judged ready and, when it judged on an empty list of checks, the request's update time as that read said it (a new argument
  of `review_ask_merge`, `src-tauri/src/lib.rs:1545`, from `reviewMerge`, `src/sessions/host.tauri.ts:271`, kept in the merge's
  plan). With it the shell applies the same rule to its own fresh read, twice: when `ask_merge` opens the ask (`review.rs:746-759`)
  and just before a Yes merges (`run`, `review.rs:978-985`). A read of its own is a moment old, so the age rule is met by
  construction. At the ask the shell also refuses a head other than the mark's, and an update time other than the mark's where the
  mark has one, so the ask is bound to the head that passed the rule and not to whichever head the shell reads when a push lands
  between the button and the ask, nor to a head that went from A to B and back to A in between; the owner's view then reads again
  and waits as it does for any new head. Without the mark a Yes can merge a request whose
  checks failed or whose changes were asked after the button was drawn: `read_pull` accepts `UNSTABLE`, which GitHub says of a
  request mergeable with non-passing commit status (`review.rs:418-421`), and `GH_VIEW` asks for neither `reviewDecision` nor
  `statusCheckRollup` (`review.rs:388`). With the mark the shell adds those two fields and refuses `UNSTABLE`, a failed or pending
  check, `CHANGES_REQUESTED` and `REVIEW_REQUIRED`, each with its own plain words on the card. An empty decision is read there as in the app, as no decision and not as a refusal,
  since `read_pull` already refuses `BLOCKED` (`review.rs:418-421`), the state of a request still held for an approval. An empty
  list of checks passes there only because the head and the update time are the mark's, which the app offered the button for after
  seeing them for `PULLS_MAX_AGE`, and the ask names that head and `run` finds both again (`review.rs:982`). GitLab's
  `detailed_merge_status` must already be `mergeable` (`review.rs:481`). A marked ask is also refused for GitLab's rebase: the merge
  command carries the head it was asked for on GitHub for every method (`--match-head-commit`, `review.rs:555`) and on GitLab for
  merge and squash (`--sha`, `review.rs:565-567`), but glab's `--rebase` takes no commit to match (`review.rs:568-569`), so a push
  that lands between the shell's last read and the host's merge would merge a head that never passed the rule. The method step of
  the owner's view lists no rebase for a GitLab request, the shell refuses it under the mark with its own plain words, and a
  project that allows only a rebase is merged by a developer. A merge asked from the developer's view keeps today's rule, since someone who reads the diff may merge past a
  check the host does not require. The mark belongs to the ask, so a switch of view changes nothing about it.
- **Why today's answers cannot be the test.** A request the app noted itself as it opened it has `checks` null and no `review` or
  `conflict` (`src/code/Review.tsx:459`, `src/tasks/pulls.ts:31-45`), and `checksWord` draws that "No checks" exactly as it draws a
  read's `total` of 0 (`src/tasks/board.ts:42`). The list read asks for no head commit (`GH_BOARD`, `src-tauri/src/pulls.rs:50`), so
  it cannot say which head its checks belong to, and it stops at `BOARD_MAX`, so a request can be outside every list. The cache
  keeps one read time for the whole repository, which `notePulls` sets to now for the app's own note as well as for a list
  (`src/tasks/pulls.ts:99`). `pulls.rs` reads the host's mergeability as conflicting or not
  (`conflict: up("mergeable") == "CONFLICTING"`, `pulls.rs:250`), so GitHub's `UNKNOWN`, which its schema lists beside `MERGEABLE`
  and `CONFLICTING`, reads as no conflict. And a request's age is no stand-in for its head's: a request opened an hour ago and
  pushed to a minute ago has no checks listed yet for its new head. Row 251g reads the request itself, with its head beside its
  checks.
- **A switch changes no ask.** The step's flow belongs to the lane (`LaneTop`, keyed by the lane, `src/sessions/SessionView.tsx:304`)
  and is drawn in both views, so an open step or a waiting ask stays as it is when the view changes. Only leaving the lane takes a
  waiting ask back, as today.

### When the same person is both

That is every developer: their view holds Kit's note in its chat, the one button in its header and the same cards, which they settle
as approval-core's `owner`, as anyone on this Mac does. One person never sees two buttons for one step and never answers an ask twice.
A developer who wants to see what an owner sees turns "Show the code" off.

### Left out

- Kit as a member of a shop's team on Connected, and Kit's work on another person's computer: a lane lives on this Mac, and another
  person sees it only through a device paired with it, at the level this Mac gave (items 78 and 108).
- A view for each project or each lane: one choice per Mac until someone needs more.
- Kit's secrets, a preview with the shop's own data, and going live from a lane: row 293's, each the owner's.

### Open questions for the owner (all three answered on 3 Dec, as recommended)

1. **The default.** Recommended: the owner's view for a person who never chose, and the developer's for anyone who used Code before
   this change, decided once. The other way, the developer's view until someone chooses, changes nothing for anyone, but leaves the
   owner's view to those who find it under the hood, which an owner who is not technical never opens. Answered on 3 Dec, as
   recommended (`docs/decisions/251-kit-owner-view.md`), and built in 251a (#346).
2. **Merge from the owner's view.** Should an owner who does not read code be offered Merge at all? Recommended: yes, for a request
   the host has said is ready only (above, and the shell asks again at the ask and at the Yes): its checks and any review are what an
   owner can trust in place of the diff, and the merge still asks with its method and message. The checks are the ones the host has registered, so a workflow that has not
   started and that the repository does not require is known to no one, and this rule never waits for it. The other way: Send for review only,
   and a developer merges. Rows 251d, 251g and 251h wait on this answer.
3. **Asking Kit from Home on Connected.** Connected's team has no Kit, so Home's Make mode ("Ask Manut to make something", which
   starts a thread with Kit) is not offered there. Should it start a lane on this Mac instead, in the project and with the agent
   chosen on Code's first visit, on the person's own coding plan and never the shop's AI budget? Recommended: yes, offered only while
   that project and a signed-in agent are there (251f). Answered yes on 3 Dec and built in 251f (`docs/decisions/251f-make-connected.md`).
   Home has no modes since item 382b: Kit on this Mac is one of the names in the box's own menu (`docs/decisions/382b-one-box.md`).

### Rows

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| next | 251a. The choice of view (`docs/code-editor.md`, "The owner's view of Kit's work"): a new `src/code/codeView.ts` keeps `manut.code.view` (`owner` or `developer`) on this Mac, its default as the owner answers open question 1 (recommended: decided once at the first read from this Mac's own storage), read through one hook; the row "Show the code" in Settings › Under the hood › Code and a fourth card on Code's first visit (`VISIT_STEPS`), in the four dictionaries. Nothing else reads it yet. Tests: the default as the owner answered it, for each fact and decided once (a session started after the first read changes nothing), storage that throws, the row, the card's order, resume and Skip all, Settings' search finding the row, `e2e/code-first-visit.spec.ts` | 251; the owner's word on the default view (open question 1) | Sonnet |
| next | 251b. A lane in the owner's view, its header and body: `LaneSplit` draws the chat alone, with no pane and no `PaneEdge`; the header keeps the title, Kit's state and the one button, and drops the folder, the agent, the request's link, the branch tag, Fork, Open in a window and the pane and terminal toggles; `LaneTop` is drawn in both views; the lane's own window (`src/windows/LaneView.tsx`, `PaneView.tsx`) follows the same choice; in the developer's view the board's last line goes under the pane's chips with a link to the setting (`docs/decisions/archive.md:541`). Tests: both views drawn from props, a switch while an ask waits leaving its approval-core record waiting, the window, a browser spec of both views in dark and light | 251a | Sonnet |
| next | 251c. Kit's note: in the owner's view a lane's finished turn is one line that does not open (no commands, file diffs, thinking or todo list drawn), saying what it did as row 250's line does once built and as today's "Worked for 2m 41s · 6 steps" until then; the turn's last answer is Kit's note; every ask is its card, whole; the box keeps Add files, the microphone, Send and Rewind, says Kit's dial as its level's words, and drops the agent, the model, the effort and the agent's own modes. Tests: a turn with steps, a diff and an ask drawn in both views, the ask's card the same in both, a failed turn, the box's chips in each view | 251b | Sonnet |
| next | 251d. The owner's one button: in the owner's view the top bar's button is `nextStep`'s, pressed through `pressStep` and settled by `answerReviewAsk` as today, in an owner's words ("Send for review", "Use this change"), with the request's state in plain words without its number or stack chip, and one line over the ask's card saying who will see it (that the change joins the base branch and may be deployed, never that customers will see it); Merge only where a new pure `ownerStep` (the time is an argument) finds the request ready from 251g's read (the rule under "How a request is known to be ready"), its line saying otherwise what it waits for, with "Check again" beside it, a re-read when the lane's window is back (both through 251g's read, under its limit) and one local timer for the moment the read it draws Merge from is `PULLS_MAX_AGE` old, which draws the line again from that read and asks the host for nothing (a newer read sets it again, and leaving the lane clears it), and a merge asked with the mark (the head it judged ready, and the request's update time when it judged on an empty list of checks) that 251h makes the shell apply, an ask refused for another head or update time sending it back to read again; for a GitLab request, a method step that lists no rebase and starts from the first method it lists when the person's own start was a rebase. Its words in the four dictionaries. Tests: `ownerStep` for every request state, and that it never offers a button `nextStep` did not; a request the app noted itself and a request no list shows offer Merge only after their own read; no checks listed offers none while the head has been seen under five minutes and Merge once it has been seen longer, and a new head or a new update time starts that count again (a head that goes from A to B and back to A between two reads shows as the same head with a later update time); checks running or failing, `mergeable` conflicting or unknown, `mergeStateStatus` `UNSTABLE` or `BLOCKED`, a review needed or changes asked, a field missing from the read (a `reviewDecision` the read lacks among them), a failed read and a read six minutes old each offer none; an empty `reviewDecision` offers Merge with `CLEAN` and none with `BLOCKED`; a press of "Check again" inside the limit reads nothing and says when it last looked, and outside it reads once; a lane left open with a fresh read loses its button when that read turns five minutes old, with no other event and no call to the host (fake timers), a newer read sets the timer again, and closing the lane clears it; the merge asked with the mark, and a push between the button appearing and the ask opening, or a head that went from A to B and back to A in between, sending it back to read again and wait; a GitLab request's method step listing no rebase; the ask's card the same in both views, its line never saying customers; a press to a settle with the app's stand-in shell; each guard removed once to see its test fail; `e2e/lane-next-step.spec.ts` in both views | 251b, 251g, 251h; the owner's word on Merge (open question 2) | Opus |
| next | 251e. Kit's work on the Code page in the owner's view: item 167g's "What should Kit build?" over the project's lanes as rows of work (the title, the one mark in words, the request's state), then Kit's dial with "Going live always asks, at every level"; the Board, the kept folders, New project, branches, ports and commits, the terminals, Tasks, the phone simulators and the coding plans not drawn; a row opens its lane through `openLane`. Tests: `KitPanel` and `CodePage` in both views from a stand-in store, an asking lane opened with its card unanswered (as `laneBoard.test.tsx` does), the Code page's specs in both views | 251a | Sonnet |
| done (6 Dec) | 251f. Asking Kit from Home on Connected (open question 3): Kit on this Mac listed in the menu of Home's box on Connected (`recipients`, `src/pages/home.ts`; until item 382b it was a mode of its own) while this Mac has the project and a signed-in agent chosen on Code's first visit (`macKit`, `src/pages/macKit.ts`), the words starting a lane through `startNextLane` (`src/code/NextStep.tsx`) in that project with that agent, and the lane opened in the person's view; Practice's Kit unchanged. Tests: `macKit` with and without the project and the agent, `recipients` with and without `macKit`'s answer, one lane started with exactly the box's words, nothing sent to the API | 251a; the owner's yes (open question 3) | Sonnet |
| next | 251g. What the host has said of one request, kept as said (`docs/code-editor.md`, "The owner's view of Kit's work", "The one button"): a read-only read of one request by number, `pulls_ready` beside `pulls_board` and `pulls_view` (`src-tauri/src/lib.rs:1162`, `:1170`; `src-tauri/src/pulls.rs`), asked for the fields under "How a request is known to be ready" and answering each as the host says it, a field the answer lacks as unknown and never as none; its call on the page's task host (`src/tasks/host.ts`) and the stand-in; and `src/tasks/pulls.ts` keeping for each request its last such read with the time it was made (`readAt`) and the time the app first saw that head commit with that update time (`headSince`, started again by a new head or a new update time), set only by this read and never by a list or by the note `src/code/Review.tsx` makes of a request it has just opened, and read through the same limit as `readPulls` (once for a request in `PULLS_MAX_AGE`, a failed read not tried again within it). Nothing else changes: `LanePull`'s `checks`, `review` and `conflict` stay as the lists say them, and no screen is drawn from it yet. Tests: a field missing from the answer reads as unknown, and an empty `reviewDecision` is carried as none; `UNKNOWN` mergeability and `UNSTABLE` are carried as the host said them; a skipped check counts as passed as `tasks.rs` counts it; `headSince` holds across reads of one head with one update time, and starts again on a new head and on a new update time with the head unchanged (a head that goes from A to B and back to A between two reads); a note sets no read; a second read inside the limit does not call the host and one outside it does; a request no list shows is read; GitLab's statuses; the Rust tests run in `src-tauri` | 251; the owner's word on Merge (open question 2) | Sonnet |
| next | 251h. The shell applies the owner's rule to a merge asked from the owner's view (`docs/code-editor.md`, "The one button", "The shell asks the same question again"): `review_ask_merge` takes a mark, the head commit the app judged ready and, when it judged on an empty list of checks, the request's update time as that read said it (`src-tauri/src/lib.rs:1545`; `reviewMerge`, `src/sessions/host.tauri.ts:271`), kept in the merge's plan (`Plan::Merge`, `src-tauri/src/review.rs`), and `ask_merge` refuses a read that shows another head than the mark's, or another update time where the mark has one (`changed`), and a rebase on GitLab, whose merge command has no commit to match (`merge_argv`), with its own word; `run` finds the head and the update time again just before the merge; with the mark `view_argv` also asks GitHub for `reviewDecision` and `statusCheckRollup`, and `read_pull` counts as unable to merge `UNSTABLE`, a failed or pending check, `CHANGES_REQUESTED` and `REVIEW_REQUIRED` (an empty decision counts as none, and `BLOCKED` is refused there as it is today), in both of its reads (`ask_merge`, and `run` just before the merge), each refusal with its own word on the card in the owner's words, in the four dictionaries; a merge without the mark is read exactly as today, and the owner's view passes the mark and the developer's does not. Tests (Rust in `src-tauri`, with the stand-in `gh` that `review.rs`'s tests use, and the page's): each refusal under the mark at the ask and at the Yes (a request that fails after its ask was opened is refused and nothing merges), the same request passing without the mark, a missing field refused under the mark, an empty `reviewDecision` passing with `CLEAN` and refused with `BLOCKED`, an empty list of checks passing under the mark with the head and the update time unchanged, a changed head still refused, a head that went from A to B and back to A (the head the mark's, the update time later) refused at the ask and at the Yes, a push between the button appearing and the ask opening (the shell's read shows another head than the mark's) refused at the ask with nothing asked, a marked GitLab rebase refused with its own word, and the merge command of every other marked case carrying the head (`--match-head-commit` on GitHub for each method, `--sha` on GitLab for merge and squash); the mark passed from the owner's view only, and a switch of view after the ask leaving it as it was; each guard removed once to see its test fail | 251; the owner's word on Merge (open question 2) | Opus |

### Row 251a, built

Built on 3 Dec 2026, with its calls in `docs/decisions/251a-code-view.md`. `src/code/codeView.ts` keeps the choice and
`src/code/FirstVisit.tsx` offers it. Nothing draws from it yet; the rows after 251a read it through `useCodeView()`.

- **The key.** `manut.code.view` is `owner` or `developer`, in this Mac's local storage beside Code's other choices. It is a view and
  never a role: it changes what is drawn and nothing that may be done, it is never sent to the API, and approval-core keeps its two
  roles. `setCodeView` is the one way to set it, and only a person's press calls it.
- **The default** is open question 1, answered by the owner on 3 Dec 2026 as recommended. The first read that finds no valid choice
  decides from what this Mac already keeps and writes it at once: the developer's view if there is a session in
  `manut.sessions.recent` (a terminal counts as one), a project entry in `manut.kit.projects`, or a project or an agent chosen on the
  first visit in `manut.code.preferences`, and the owner's view otherwise. It reads only this Mac's own storage and never waits on the
  sessions the shell lists, so a session started after the first read changes nothing. A stored value that is neither view is no
  choice and is decided over. Where a key could not be read (storage that throws) and no fact was found, nothing is written, since a
  written default cannot be told from the person's own choice, and the next run decides again; a fact that was found settles it.
- **The first read** is the first draw of any screen that reads the view. Code's choices read it before they draw a card, so a person
  new to Code is decided as an owner before the project, agent or level they choose could show them to be a developer. Nothing reads
  it at the app's start, since nothing else draws from it yet; row 251b, the first to draw it outside these two places, can read it
  there if its screen must not wait on Code's.
- **The fourth card and the row.** `VISIT_STEPS` ends in `"view"`, "What do you want to see of Kit's work?", with Kit's note and its
  one button, or the code too, as two buttons; its hint says that Kit asks first whichever is chosen. A visit kept at the dial goes on
  to it, and a finished or skipped visit never returns for it. The same choice is the row "Show the code" in Settings › Under the hood
  › Code, a switch that is off for the owner's view. The visit draws the card; Settings draws the first three cards and the row, never
  the fourth card, and Settings' search finds the row by its name and its hint. Settings' Code page is an `.st-page` like each Settings
  page with rows, which is what lets the search hide the cards while it shows only the row.
- **Tests.** `code/codeView.test.tsx` (the default for each fact and for none, decided once, storage that throws or is missing, a
  stored value that is no view, the setter and its listeners, the hook), `code/FirstVisit.test.tsx` (the card's order and words, resume,
  Skip and Skip all, the row's switch, the first read before the first choice, Settings' search finding the row),
  `settings/search/coverage.test.tsx` (the index holds the row) and `e2e/code-first-visit.spec.ts`. Each guard was removed once and a
  test failed, and the code was put back after each.

### Row 251b, built

Built on 4 Dec 2026, with its calls in `docs/decisions/251b-owner-lane.md`. A lane draws from the choice of view that row 251a keeps
(`useCodeView()`), in the main window and in the lane's own window. Nothing it hides is removed: the developer's view is the lane as it
was, with one new line, and a switch changes what is drawn and nothing that is asked.

- **The owner's lane.** The chat takes the whole width of the lane until the owner opens the preview: no developer pane, no edge to drag it by, and no line under chips that are not
  there. The header keeps the title, Kit's state (the status word, and the lane's tag once a turn has shown something, which is Kit's),
  the one button and the request's number and state beside it, a Preview toggle for lanes with their own folder (item 372), and the Details panel's toggle. It drops the agent's mark, the folder, the
  agent's name, the request's link, the branch tag, Fork, Open in a window, and the pane and terminal toggles. A lane whose session
  shows its terminal is that terminal's header in either view, so there is always a way back to the chat. The step's panel and the ask's
  card under the header (`LaneTop`) are drawn in both views.
- **The owner's preview in the Simple view (item 372).** For a lane with its own folder, the header's Preview toggle (`OwnerPreviewToggle`, `code/OwnerPreviewPane.tsx`) opens a plain-language preview pane (`owner-preview-pane`) beside the chat (or beneath it under 820px) in `LaneSplitView`'s side slot without unmounting `LaneTop` or `ChatPane`. Its open state is kept per lane in `manut.lane.ownerPreview` (`code/ownerPreviewState.ts`, capped at 200 entries with oldest dropped past the cap, and forgotten when the lane closes): closed by default while idle, open by default when a preview is already live or recently ended. Opening the pane reads the folder (`readPreview`, aborted on close or lane switch) and starts no script on open; clicking Start preview runs `startPreview` through the existing `previewStore`, `@manut/preview-command`, `@manut/dev-url`, keychain vault, and localhost-only sandboxed iframe (`allow-scripts allow-same-origin allow-forms`, `no-referrer`) with a titled frame (`Preview of {title}`). The owner preview pane omits commands, file paths, branch names, secret variable names, exit codes, raw shell errors, Design controls, and terminal logs (approval cards from `LaneScriptCards` still show exact commands and folders when `.manut/lane.json` defines run commands, since asks are not shortened). Closing the pane (or pressing Escape) returns focus to the header toggle; while the pane is hidden or the lane is in another window during a live run, `OwnerHeaderPreview` keeps the header's status and Stop button visible.
- **The developer's lane** is as it was, and the board's last line is a paragraph of its own under the pane's chips: "An owner sees only
  Kit's note. A developer gets the Diff, the Preview and the Tests.", with a link that opens Settings › Under the hood › Code, where the
  switch is. The words are the first design's line (`docs/decisions/archive.md:541`) in the app's own terms. Since item 358 it can be
  closed, with an × at its end named "Close this tip", and a closed line stays closed on this Mac: one flag, `manut.code.paneHint`, in
  local storage, read and written by the one module both windows use (`code/paneHint.ts`), so a close that storage takes in either
  window is a close in both. The link stays for as long as the line shows. Before the line goes, focus goes to the chip the pane is
  showing, else the first chip that can take it, else the pane itself (a tab stop of -1, no key reaches it), not to the page; a close
  heard from the other window does the same when the focus is on the line (both panes mark it with `data-pane-hint`). Storage that cannot
  be read shows the line, since a failed read is not a close, and a close that storage refuses holds in the window that made it alone,
  until that window is closed, and the other window keeps showing the line. Nothing in the app brings a closed line back; the switch's
  own row in Settings says what the two views draw in its hint.
- **What only the pane had goes with it.** The palette's Show the Diff, Preview and Tests, the same three entries in a lane's More
  menu, the pane's keys (show or hide, and its three chips) and Quick open are not offered in the owner's view: a press that shows
  nothing, or a key that sets a chip nobody sees, would be a defect. The pane's keys do nothing there and set nothing the person
  chose; Quick open's key opens the command palette there, with no Quick open row in it (item 358). The
  More menu's Fork and Open in a window, the palette's window row and the open-window key are left as they were: the row names the
  header, and whether those go too is the owner's.
- **A switch changes no ask.** `LaneSplitView` (`src/code/ownerLane.tsx`) keeps `LaneTop` and the chat in slots that are the same in
  both views, and only the pane and its edge come and go. React keeps a part by its place, its type and its key, so `LaneTop`, whose
  unmounting is what takes a waiting ask back (`ReviewFlow.drop`), is never unmounted by a switch: its draft, its open step and its ask
  stay, and approval-core's record of the ask stays `pending` and the shell's `waiting`. Leaving the lane still takes the ask back in
  either view, as it did.
- **The lane's own window** follows the same choice but only reads it (`windows/codeViewRead.ts`): when another window writes it (the
  `storage` event) and when the window is brought to the front (`focus`). It draws the pane, with the same line without the link, in
  the developer's view only; a value that is absent, unreadable or neither view draws the owner's. It never loads `codeView.ts`, which
  can write a default, and `windows/secondary.test.ts` pins that. The names both windows use are in the pure `code/viewChoice.ts`. The
  window never writes the choice itself, but it does write the close of that line (item 358, beside the words it keeps for main in
  `windows/windowDraft.ts`): `code/paneHint.ts` imports React and nothing of the app, is on the pinned list, and the window hears a
  close made in main by the same two events, as main hears one made in the window (when storage took the flag; a refused write is
  heard by no one).
- **The view is read when the app starts** (`startMain`), so a lane started before Code was ever opened cannot make a new person a
  developer. Every spec before this row starts as a developer, through the seed in `playwright.config.ts`.
- **Tests.** `code/ownerLane.test.tsx` (both views drawn from props, the slots of a switch, and an ask's record in approval-core through
  every switch and through leaving the lane),
  `code/LaneStep.test.tsx` (the branch tag left out and the state tag kept), `code/LanePane.test.tsx` (the line and its link),
  `code/Lanes.test.tsx` (the entries `paneInMain` offers for each view), `app/shortcuts.paneView.test.ts` (the pane's keys in each
  view), `windows/laneCodeView.test.tsx`, `windows/SecondaryView.test.tsx`, `windows/PaneView.test.tsx`, `windows/secondary.test.ts` and
  `windows/startMain.test.ts` (the window, and the read at start), and `e2e/lane-owner.spec.ts`: both views of a lane in a browser, a
  switch with an ask waiting, the window following the choice, every way into the pane absent in the owner's view, and pictures of both
  views, dark and light, with `MANUT_SHOTS=<dir>`. Each guard was removed once and a test failed, and the code was put back after each.

### Row 251c, built

Built on 4 Dec 2026, with its calls in `docs/decisions/251c-kit-note.md`. It stacks on row 251b.

- **Kit's note.** In a lane's owner's view a turn's line (`chat/activity/Activity.slot.tsx`) is words and nothing to open: no button, no
  commands, no file diffs, no thinking, no todo list and no subagent card. It says what the turn did in today's words ("Worked for 2m 41s
  · 6 steps", stopped, ended, "Failed after ... · reason"), from `chat/activity/turnLine.ts`, which row 250 changes to "Edited 3 files and
  ran 14 tests" in one place. The turn's last answer is the bubble under it, as in both views. A turn that is working keeps its ticker, and
  one that waits on an ask keeps its amber dot. Only a lane has an owner's view: Buddy's chat and every other chat are as they were.
- **Every ask is its card, whole.** The cards' files do not read the view, so a card is the same in both, and approvals settle as ever.
- **The box.** `boxChips(view, lane)` (`code/ownerLane.tsx`) says which chips a lane's box draws. The owner's view drops the agent's chip,
  the model with its effort and the agent's own modes. It keeps Add files, the microphone, Send and Rewind, and the approval button says
  Kit's dial as its level's words ("Asks every time", "Edits alone"), with the dial in its menu.
- **Left.** The lane's own window still drew its snapshot as 251b made it; row 251q added its line (`docs/decisions/251q-lane-window-line.md`).
- **Tests.** `chat/activity/kitNote.test.tsx` (a turn with steps, a diff, thinking and a plan drawn in both views, a failed and a stopped
  turn, a turn waiting on an ask, the card's bytes the same in both views, a chat that is not a lane) and `code/kitBox.test.tsx` (the
  chips of each view, and the box reading them).

### Row 251d, built

Built on 4 Dec 2026, with its calls in `docs/decisions/251d-owner-button.md`, on rows 251b and 251g and with row 251h's mark.

- **One function decides.** `ownerStep` (`src/code/ownerStep.ts`) is pure and takes the time as an argument. It starts from `nextStep`'s
  answer and can only take Merge away: Send for review, a draft and a merged branch are `nextStep`'s as they were. Merge stays only
  where the request's own read (251g's `readyFor`) is under `PULLS_MAX_AGE` old and says it is ready by the rule under "How a request
  is known to be ready"; otherwise its `wait` names what the line says, and a mark (the head, and the update time when it judged on an
  empty list of checks) comes with the button.
- **Drawn** by `OwnerStepView` (`src/code/ownerButton.tsx`) in `LaneTop`'s header slot in the owner's view: "Send for review" and "Use
  this change", the line ("Ready to use", or what it waits for) with no number, stack chip or link to Tasks, "Check again" beside a
  wait, and "Last checked" with the read's time when the read is stale, when it failed, or after a press that read nothing. Over the
  ask's card, which is the same card in both views, `OwnerWho` says who will see it, never customers.
- **Reads** go through `readReady`, so under its limit: when the lane shows an open request (as gh's active account), when the window
  is back (`focus`, `visibilitychange`), and on Check again (`checkAgain`, which reads nothing inside the limit). One timer
  (`armOwnerTimer`) is set for the moment the button's read turns `PULLS_MAX_AGE` old and only draws again; a newer read sets it again
  and leaving the lane clears it.
- **The flow** (`ReviewFlow.owner`, set only by the owner's view): a merge is asked only with the mark (`owner_wait` otherwise, with
  nothing asked), a GitLab request's method step lists no rebase and starts from the first method it lists, and a `changed` refusal
  keeps the refused read's time (`refusedRead`) so that read offers nothing again until a later one.
- **Tests.** `code/ownerStep.test.ts` (every request state, never a button `nextStep` did not offer, unknown fields, the age, empty
  checks and `headSince`, the refusal), `code/ownerButton.test.tsx` (the words in four languages, the line over the card, Check again
  under the limit, the timer with fake timers, the flow's guards, and a press to a settle with the app's stand-in shell, a push between
  the button and the ask, and A to B and back to A), and `e2e/lane-next-step.spec.ts` in both views. Each guard was removed once and a
  test failed.

### Row 251e, built

Built on 4 Dec 2026, with its calls in `docs/decisions/251e-owner-code-page.md`. `src/code/OwnerWork.tsx` draws the rows, and
`src/code/KitPanel.tsx` and `src/pages/CodePage.tsx` choose between the two views with `useCodeView()`.

- **The page.** In the owner's view the Code page is Kit's panel alone, in this order: the box "What should Kit build?" (`NextStep`,
  drawn whether or not the project has a lane), the project's lanes as rows of work under the heading "Kit's work", and Kit's dial with
  its line and "Going live always asks, at every level." With no project it is the box alone (`OwnerEmpty`). Not drawn: the Lanes band
  and the Board, the machine rows, the kept folders, a lane's own notes (how far its branch is from its remote, the main branch moving,
  its review panel), the project's notes (the last pull, a preview on a sample), what keeps running, New project, the terminals and the
  terminal helper's card, Tasks, the phone simulators and the coding plans. The developer's page is as it was.
- **A row** is the lane's title, its one mark in words and the request's state. The mark is `laneMarkOf`'s (item 167b), so it has the
  words and the tone of the side menu and the Lanes band. The request's state is `requestWords` led by "Open", or "Draft" or "Merged",
  and nothing while the app has read no list for the lane; it has no request number and no stack chip. A lane whose turn ended while
  the person was elsewhere has its title in weight 600 until they open it. The row is one button, and it is `openLane`, the function
  every row of the app opens a lane with: it answers no ask, sends nothing and touches no approval, so a lane that asks opens with its
  card whole and unanswered, as it does from the developer's band.
- **The order** is `laneOrder`'s, the one the side menu lists lanes in: pinned first, then newest first, then the settled ones. A lane
  the person put away is left out, except that one that asks is back in its place unless it was archived, whose ask is listed in
  Needs you.
- **The same in both views.** A key found in a change, what Kit was stopped from touching and what the person allowed it, and the dial's
  band with the project's name or its picker. They are Kit's permissions and the record of its asks, and a view never hides one. An ask
  is never hidden: the lane that holds it is a row in both views, and its card names the exact action wherever it is opened.
- **What keeps working.** `AutoPull` (Settings › Source control) and `KeptLanes`' removal of the folders of lanes whose request
  merged (Settings › Worktrees) are effects of components the owner's page does not draw, so it mounts both with `quiet`, which draws
  nothing and still does the work. The Tasks row's poll is not run there, since only that row's badge read it.
- **Tests.** `code/OwnerWork.test.tsx` (a row, its mark, its request's words, the order and the put-away lanes, a row that opens its lane
  and nothing more, the four languages), `code/KitPanel.test.tsx` (the panel in both views, what Kit may do in both, the owner's page
  with no project), `code/quiet.test.tsx` (a quiet `AutoPull` and `KeptLanes` still ask the shell), `pages/CodePage.test.tsx` (the
  connected page and panel in both views from a stand-in store, an asking lane opened from its row with its card unanswered, a switch of
  the view while an ask waits), `pages/menuPages.test.tsx`, `e2e/code-owner-view.spec.ts` (the page, the marks and request words of its
  rows, an asking lane opened in both views, a switch that redraws the page at once, the kept folder, Settings' switch, and pictures in
  dark and light under `MANUT_SHOTS`) and `e2e/kit-code.spec.ts`, which now runs each test in both views. `playwright.config.ts` seeds
  the developer's view for every other spec. Each guard was removed once and a test failed, and the code was put back after each.
- **Not built here.** The lane in the owner's view (251b, 251c), the owner's button (251d), asking Kit from Home (251f) and the host's
  read and rule (251g, 251h) are rows of their own. The header comment of `src/code/codeView.ts` still says that nothing reads the view,
  and is left for one edit after the rows beside this one have landed.

## The Code room (item 328)

Built on 4 Dec 2026 for the chat-first redesign (`docs/design/redesign/flows/code.md`), with its calls in
`docs/decisions/328-redesign-code.md`. The owner's view of row 251e is the room's Simple view and the developer's its Developer view;
what each may do is as before, and no lane does anything new.

- **The switch.** "Simple" and "Developer" (`src/code/CodeViewSwitch.tsx`), a radio group named View at the right of the top bar once
  the first visit is over. It sets the same `manut.code.view` that Settings' Show the code and the first visit's fourth card set. It is
  one Tab stop whose arrows move and choose; a change keeps the focus on it and opens the other view at its top. While New project cannot
  safely stop (GitHub's ask is opening, or an answer to it is settling: `cannotStop` in `NewProject.tsx`) the page holds the switch, since the
  Simple view draws no New project: the options are marked unavailable and stay in the tab order, nothing chooses, and the reason is their
  tooltip and description (`room.view.hold`). The top bar's New project button and GitHub's step's Cancel wait for the same moments, since
  closing the panel would end the hold (`proj.hold`). A GitHub ask that waits for the person, and the folder made on this Mac, do not hold it.
- **The cards.** Kit's work as cards (`src/code/OwnerWork.tsx`, `ownerCard.ts`), first in the room: the title, the mark in an owner's
  words (Building, Needs you, Ready for you, A check failed, Kit stopped, Taken back, Done), one line, the request's state, and one button,
  Look at it, which is `openLane`. It is the primary button only when the card wants the person. Building carries "2 of 3" and a bar from
  the agent's own todo list (`planProgress` in `Lanes.tsx`), and nothing when the agent keeps none. A card never shows a path, a branch
  or a log; a screen reader hears its title, state and progress, and a polite line when a card comes to rest wanting the person, again the second time.
- **The box** stands under the cards (`NextStep` with `simple`): with no lane it is the empty room, "Nothing is being built", with three
  starters that fill it and send nothing; under cards it does not take the focus, so the room opens on the work. Its folder chip names
  the folder and never its path or branch. The room's drawing (the tile over a centred heading and line) is the empty room's alone
  (item 358): under cards the head is a compact one, "What should Kit build?" and its line in an owner's words, left-aligned with no tile
  (`simpleHead` in `code/NextStep.tsx`, `compact`). The developer's box keeps its own head, which is the room's drawing too, since it is
  shown there only while the project has nothing in it.
- **The room's states** (`src/code/roomStates.tsx`): two card-shaped skeletons while the agent look-up the box needs has not answered
  (after 300 ms), "Couldn't load the Code room. Kit keeps working." with Try again if Kit's panel throws, and "You are offline. Kit needs
  a connection to keep building." while the window is offline (`src/lib/online.ts`).
- **Tests.** `code/CodeViewSwitch.test.tsx`, `code/ownerCard.test.ts`, `code/OwnerWork.test.tsx`, `code/roomStates.test.tsx`,
  `lib/online.test.ts`, `code/NextStep.test.tsx`, `code/KitPanel.test.tsx`, `code/Lanes.test.tsx` (`planProgress`), `code/FirstVisit.test.tsx`,
  `pages/CodePage.test.tsx`, `code/NewProject.test.tsx` (`cannotStop`), `code/KeptLanes.test.tsx`, `e2e/new-project.spec.ts` (the switch held
  while GitHub's ask is opening and while an answer to it settles, against a mock shell that is held at each point), `e2e/code-owner-view.spec.ts`
  and `e2e/code-room.spec.ts` (pictures of both views of the same lanes and of each card under `MANUT_SHOTS`).
- **The Developer view's controls** are item 321's kit (`@manut/ui-kit`): every action button in the room (the first visit, New project,
  the ask and its Yes and No, Bring it back, Pull and merge, the kept lanes, what runs, the kept terminals, the phone simulators) is its
  `Button`, and the starters under the box and the lanes band's List and Board pair are its `Chip`. `code/kitControls.test.ts` fails if a component of the room brings the old
  `btn` class back or a stylesheet of the room copies its look. A button that is working is its busy one (`busy`: it keeps the focus and
  refuses a second press), the Remove confirms of the kept lanes among them. The links in a sentence (`.lk`), the dial, the selects and the fields stay
  as they were, and so does the Design panel (`designFrame.tsx`), which the lane's own window draws too and which may not import the kit.
- **Not built here.** A commit box with a suggested message, Looks good, Put it online and Live (row 293), Thai (item 334) and the
  phone's room (item 330).

## The Developer view as one workspace (item 351)

Built on 8 Dec 2026 (`docs/design/351-dev-workspace.md`, with the before and after pictures in `docs/design/351-shots/`; calls in
`docs/decisions/351-dev-workspace.md`). The Developer view was a 736px column whose bands (the lanes, the coding sessions, Tasks, the
phone simulators, the coding plans) stacked down it. It is now laid out as AI IDEs lay theirs out. Simple view is as it was.

- **The lanes' list is the side menu's.** It already lists each project's lanes, is there while a lane is open and resizes on its own
  edge, so the Code page draws no second column of them. The page's Lanes tab is their overview (Kit's panel, with the merge, review
  and kept lanes the side menu's one-line rows have no room for).
- **The Code page** (`src/code/DevTabs.tsx`) fills the window's height below its top bar and does not scroll: a strip of tabs, Lanes,
  Terminals (the coding sessions with their + menu), Phone simulators (only where the shell can list them) and Plans (only where the
  runtime reads the plans' logins), with the Tasks row and New session's + at the strip's end, and under it the chosen tab's body,
  which scrolls on its own. The + is on every tab, so New lane, ⇧⌘N and the palette open its menu (aligned to its right edge) without
  leaving the tab; the Terminals list's header keeps its name and Collapse all.
  The strip is a tab list: one Tab stop, the arrow keys and Home and End move and pick. The tab is kept per workspace (not per project: adding a folder from the Terminals tab changes the project shown), and a
  tab whose tools have left the Mac falls back to the first.
- **An open lane** is the chat in the centre with the pane on the right, as before (167f).
- **The terminals** are the bottom panel on every page (`src/terminal/Panel.tsx`), which ⌃` shows (starting a first terminal when
  there is none) and hides. Its top edge says its least (120px) and most (the window less 160px, and never past 1600px) to a screen
  reader, and its height is kept per workspace and project, as the pane's width is.
- **Sizes** (`src/code/workspaceSizes.ts`, `manut.code.workspace`): keyed by the shop shown and the project's folder, at most 64 pairs
  with the least recently set dropped first. A project never sized starts from the Mac-wide value, which is still written to
  `manut.lane.pane` and `manut.termpanel.h` on every set. A damaged store or value is the default; a number out of range is brought
  inside it. The project is the open lane's folder, the Code page's shown project, or none elsewhere. The side menu keeps one width for
  the Mac, since it is the app's and shown in every room.
- **Tests.** `src/code/workspaceSizes.test.ts`, `src/pages/CodePage.test.tsx` (the tabs, one body at a time, the kept tab and a damaged
  one) and `e2e/dev-workspace.spec.ts` (at 1440x900 and 1024x720 no two regions overlap and the window never scrolls; the newest chat line
  stays in view when the panel opens and when the pane's edge moves; each edge by a drag and by its keys within its limits; each
  project's sizes, and the workspace's tab, after a reload; ⌃` on the Code page; a keyboard-only pass of the strip; Simple view as it was).
