# UX R01: the journey baseline at 7b3b0ee71

This folder is the baseline of #1107, part of the roadmap #1106, epic #1142 and milestone M0 of the execution plan #1166. It
measures three journeys at the M0 base,
[7b3b0ee71](https://github.com/mygogocash/manut-ai/commit/7b3b0ee71f3c14c26f3da0b813add099923a7df3):

- **first-reply** (first-time user group): a new shop owner edits a reply to a customer, คุณเมย์, about a 17.30 น. pickup,
  says who it would go to, and says whether anything was sent. Rehearsal only.
- **owner-engineer** (engineer group): the owner marks a wrong price in a preview, then the engineer switches to Developer and
  finds the same change with the draft, the lane and the mark kept.
- **parallel** (engineer group): the engineer finds the one stale check among ten lanes and returns to the original draft.

What was measured is the app at 7b3b0ee71, by **automated checks**: a script drove each path in the desktop app's browser build
in Practice mode, three times, and every run is reported below. What a person does on these paths is **not measured**: no
facilitator has walked them and no participant has been observed, so every such row is `UNMEASURED`, and so is the comparison with
T3 Code and Orca. Each statement here is labelled as an automated check, read from source, or not measured. Nothing a script did is
reported as a person's observation.

## In short

At 7b3b0ee71 all nine automated runs reached the end of their path, and every run is `PARTIAL`: each path meets steps the app
cannot do at this revision, or a screen that is not what the journey needs. The steps' results were the same in all three runs of
each path. No run saw an app error, and no run sent a request or opened a socket off this computer.

- **first-reply** runs end to end in Practice, but it is not the journey #1107 describes. The welcome has no Thai. An offer to bring
  chats over from ChatGPT opens over the first chat. The starter about customers on LINE gets an echo, not a customer's message:
  Practice sends Manut's chat to the coding agent, which in this browser build is the stand-in; in the native app it would go to a
  kept key, else Claude Code on the computer (read from source, not run). The only editable reply is a scripted ask to "Mali by email", reached by typing `/approve`, so คุณเมย์ on LINE cannot be
  shown. Editing it offers only Save and send or Cancel. After Save and send the screen says `Sent the reply "..." (approved: once).`
  although nothing left the computer, with "Practice mode" only on the sidebar's line.
- **owner-engineer**: the Simple view has no preview, so the owner cannot mark the price, and the Simple and Developer switch is not
  in the open lane. In Developer, the preview, Design, a pick on the price and a note chip all work. On a round trip the lane,
  reopened in Simple, still holds the owner's unsent message and the note chip, and its header says the preview is running; back
  in Developer the lane, the message, the chip and the running preview are all there. The pick names the element and its text,
  not a file or a revision.
- **parallel**: the stale lane is the only row of ten that reads differently, but it reads "Not run yet", the words a lane that
  never ran also shows; why it is stale is only in its tooltip, its details and its Tests tab, as gap G-23 in #1169 also finds.
  Eight of the ten lanes fit in the
  sidebar at 1280 by 820. The original lane's unsent instruction and its pane survive the trip.

## Rerun it

From the repository's root, with `pnpm install` done and Playwright's Chromium installed once
(`pnpm -C apps/desktop exec playwright install chromium`):

```sh
node docs/ux/m0/1107/baseline/run.mjs --runs 3 --out <folder>
```

It starts the desktop app's own dev server in Practice mode on `127.0.0.1:5391` (`--port` to change it), runs each path three
times in a fresh browser context, stops the server, and writes `runs.csv`, `runs.json` and `summary.md` to the folder. It took 35
seconds here. It exits with 0 when every run reached its end, 1 when one did not, and 2 for a usage or setup error. It names the
checkout it ran in, whether that checkout's app code is the base's (`git diff --quiet 7b3b0ee71 HEAD -- apps packages ...`), and
whether the app code or the runner's own files have uncommitted changes, so a run at a later revision, or with an edited runner,
says so. The results in `results/7b3b0ee71/` were made with:

```sh
node docs/ux/m0/1107/baseline/run.mjs --runs 3 --out docs/ux/m0/1107/results/7b3b0ee71
```

in the checkout `32c3ab544`, which holds this runner and these fixtures with no uncommitted change, and whose app code is
identical to 7b3b0ee71 (both recorded in `results/7b3b0ee71/runs.json`).

For a facilitator, `--hand` opens one path's starting state in a visible window and measures nothing. It replaces the measuring
options, so it takes no option but `--port` (`fixtures/README.md`):

```sh
node docs/ux/m0/1107/baseline/run.mjs --hand owner-engineer
```

## Acceptance map

Every acceptance criterion and Verification line of #1107, and the completion line of #1106 that applies, with where it is met
or the named gap.

| #1107 asks | Where | Status |
| --- | --- | --- |
| Fictional tasks and a written script, so a second facilitator can repeat the study | `script.md` (word-for-word cards, the clock, help, errors, recovery, context switches), `fixtures/`, `results-template.md`, and `--hand` for each starting state | Met. Gap: no second facilitator has run it |
| Both a first-time user and an engineer task group | `script.md`: path A for first-time users, paths B and C for engineers | Met |
| Unobserved tasks and unmatched comparator setups explicitly unmeasured | `results/7b3b0ee71/runs.csv`: 22 rows `UNMEASURED` with reasons; "What stays unmeasured" below; `script.md`, "Comparing with T3 Code and Orca" | Met |
| Publish only aggregate findings and synthetic examples | Only made-up data and automated runs here; no participant, name or recording anywhere | Met |
| A reproducible checklist or decision table, linked to the inspected revision | "What each path can do at 7b3b0ee71" below, each row with its file and line at the base and its owning issue; the base linked above; the one-command rerun | Met |
| Missing evidence marked explicitly | "What stays unmeasured" and "Evidence gaps" below; `UNSUPPORTED` steps with their files | Met |
| Verification: build, timing and outcome for each participant | `results-template.csv` has `revision`, `client`, `elapsed_ms` and `observed_outcome` on every row; the nine automated runs fill them | Template met. Gap: no participant observed |
| Verification: repeat the engineering tasks in T3 Code and Orca where tools and permissions match | `script.md`, "Comparing with T3 Code and Orca": the protocol, and why it was not run | Gap, unmeasured with reasons |
| Verification: no real sends or purchases | Practice mode only; every request and socket off this computer stopped and counted, none in nine runs (A23); path A's rehearsal ends at Save and send in Practice (A20) | Met |
| Scope: record completion, errors, time, context switches and where help was needed | `runs.csv` columns `completed`, `errors`, `elapsed_ms`, `context_switches`, `help`; help is `n/a` for a script | Met for automated runs. Gap: help needs participants |
| #1106: baseline results for both audiences, including failed and unsupported cases | This baseline: both groups' paths, with every unsupported step and every check that was not as expected | Met for the automated baseline of both groups' paths, failed and unsupported steps included. Not met: results from people; no one of either audience was observed (22 rows `UNMEASURED`) |

## What each path can do at 7b3b0ee71

Each row is one step of the journey. "Automated" means a check in every one of the nine runs (`baseline/paths.mjs`, step ids as
in `results/7b3b0ee71/summary.md`); "source" means read from the code at the base. A step that cannot be done is a finding with
its file and its owning issue, not a gap in the run.

### first-reply

| Step | Journey step | At 7b3b0ee71 | Known by | Evidence at the base | Owner |
| --- | --- | --- | --- | --- | --- |
| A1 | Choose Thai at the start | Not supported: English, 한국어, 日本語 and 中文 | automated | `apps/desktop/src/i18n/index.ts:12` | #1009, plan row 334 |
| A2 to A6 | Finish the first run in Practice, with the shop's name and LINE | Supported | automated | `apps/desktop/src/onboarding/Onboarding.tsx:94` | |
| A7 | Reach the first chat with nothing over it | Not as expected: "Coming from ChatGPT?" opens over Home at once | automated | `apps/desktop/src/chatgpt/offer.ts:59-62` | #1110 |
| A9 to A11 | Reach คุณเมย์'s message and a draft from the LINE starter | Not supported. In this browser build Practice's answer is an echo, `(Claude Code, Practice) You said: ...`: Practice never takes the hosted allowance, no key is kept, and the browser's stand-in host lists Claude Code as installed, so each message goes to the coding agent, which here is the stand-in. In the native app the same choice would take a kept key, else Claude Code on the computer, else no road, and then say how to set one up; that part is read from source, not run | automated; the native app from source | `apps/desktop/src/sessions/host.mock.ts:2935`, `apps/desktop/src/runtime/ownKey.ts:318-345`, `apps/desktop/src/runtime/mock/host.ts:2553-2557`, `apps/desktop/src/sessions/host.mock.ts:622-623` | #1111 |
| A12, A13 | Reach a reply to edit | Supported only as Practice's scripted ask, by typing `/approve` | automated | `apps/desktop/src/runtime/mock/seed.ts:74` | #1111 |
| A14 | See who the reply goes to | Supported inside the command: `Reply to Mali by email: "..."` | automated | `apps/desktop/src/chat/cards/Cards.slot.tsx:64` | #1080, #1152 |
| A15 | See คุณเมย์ on LINE as the recipient | Not supported: the scripted ask always names Mali by email | automated | `apps/desktop/src/runtime/mock/seed.ts:83` | #1111 |
| A16 | See the recipient and the channel apart from the message | Not supported: they are part of the command's sentence | automated | `apps/desktop/src/chat/cards/Cards.slot.tsx:64` | #1152 |
| A17, A18 | Edit the reply's words | Supported: Change | automated | `apps/desktop/src/chat/cards/AskChange.tsx:105` | |
| A19 | Keep the edit and read it again before deciding | Not supported: Save and send, or Cancel | automated | `apps/desktop/src/i18n/en/card.ts:88` | #1111, #1152 |
| A20 | End the rehearsal without sending | Supported in Practice: Save and send settles the scripted ask on this computer | automated | `apps/desktop/src/runtime/mock/host.ts:1402-1406` | |
| A21 | Tell from the screen that nothing was sent | Not as expected: `Approved · Reply to Mali by email: "..."` and `Sent the reply "..." (approved: once).` | automated | `apps/desktop/src/runtime/mock/seed.ts:93` | #1111, #1080 |
| A22 | See that this is Practice | Supported, only on the sidebar's line: "Practice mode" | automated | `apps/desktop/src/i18n/en/mode.ts:3` | #1111 |
| A23 | Nothing leaves this computer | Supported: no request or socket off this computer in any run | automated | `baseline/run.mjs` stops and counts each | |
| A24 | Nothing is left waiting in Needs you | Not shown. The step sees no count beside Needs you, and is named for that: an absent count is not a whole read, and the page itself draws "Nothing needs you" whenever its list is empty, after a failed read too (gap G-01 in #1169) | automated (the count); source (the page) | `apps/desktop/src/sidebar/Sidebar.tsx:201-205`, `apps/desktop/src/pages/NeedsPage.tsx:158` | #1079 |

### owner-engineer

| Step | Journey step | At 7b3b0ee71 | Known by | Evidence at the base | Owner |
| --- | --- | --- | --- | --- | --- |
| B1, B2 | The owner types a note in the lane's box in Simple | Supported | automated | `apps/desktop/src/code/ownerLane.tsx:36` | |
| B3 | The owner marks the price in a preview in Simple | Not supported: the Simple view draws no pane, so no preview | automated | `apps/desktop/src/code/ownerLane.tsx:40` | #1089, plan row 372 |
| B4 | Switch to Developer in the open lane | Not supported: the switch is on the Code page's top bar (used at B5) and, read from source, a Settings row | automated | `apps/desktop/src/pages/CodePage.tsx:125`, `apps/desktop/e2e/lane-owner.spec.ts:56` | #1113 |
| B5 to B8 | Switch through the Code page and find the same lane with the owner's note | Supported: 3 context switches | automated | `apps/desktop/src/app/drafts.ts:3-5` | #1113 |
| B9 to B16 | In Developer: Preview, Start, Design, pick the price, the note, Add to chat | Supported: the pick reads `span: ฿59`, and one note chip sits beside the unsent note | automated | `apps/desktop/src/chat/box/carry.ts:18-19` | |
| B17 | The mark names its file and revision | Not supported: a pick carries type, tag, text, attributes, styles and component | source | `apps/desktop/e2e/design-mode.ts:137` | #1118 |
| B18 to B21 | To Simple, and the lane opened there: the same lane, note and mark | Supported: all three kept, and the header says the preview is running; 3 context switches | automated | `apps/desktop/src/code/ownerLane.tsx:36`, `apps/desktop/src/code/ownerLane.tsx:62` | #1113 |
| B22 to B25 | Back to Developer: the same lane, note, mark and preview | Supported: all four kept, 3 context switches | automated | `apps/desktop/src/chat/box/carry.ts:18-19` | #1113 |

### parallel

| Step | Journey step | At 7b3b0ee71 | Known by | Evidence at the base | Owner |
| --- | --- | --- | --- | --- | --- |
| C1 | Type the next instruction in lane 1, unsent | Supported | automated | | |
| C2 | See all ten lanes in the sidebar | Not as expected: 8 of 10 rows in view at 1280 by 820 | automated | `apps/desktop/src/sidebar/MenuLanes.tsx:64` | #1119 |
| C3, C4 | Find the stale lane in the Code page's list | Supported: it is the only row of ten that reads differently | automated | | #1116, #1119 |
| C5 | The stale row's words say its result is out of date | Not as expected. Read in the Code page's list, in the stale row with its details closed: the tag says "Not run yet", the words of a lane that never ran, and the stale state's own line, "Kit changed the code after the last test run.", is shown nowhere on that screen; there it is only the tag's tooltip, and the row's details once they are opened (C7). Gap G-23 in #1169 finds the same, and where else the tag stands alone | automated | `apps/desktop/src/i18n/en/lane.ts:22`, `apps/desktop/src/code/LaneRowLine.tsx:137-139`, `apps/desktop/src/i18n/en/lane.ts:46` | #1116, #1119 |
| C6, C7 | Read why | Supported in the row's details and the tag's tooltip: "Kit changed the code after the last test run." | automated | `apps/desktop/src/code/LaneRowLine.tsx:138` | |
| C8 to C10 | The lane's Tests tab says why | Supported: "A file changed after this run, so the result is of older code." | automated | `apps/desktop/src/code/LanePane.tsx:202-204` | |
| | Filter the lanes by state or freshness | Not supported: the lane list has no filter control | source | `apps/desktop/src/code/Lanes.tsx` | #1119 |
| | Tell the local result from remote checks | Not set up: these lanes have no pull request, whose checks a row's details would name | source | `apps/desktop/src/code/Lanes.tsx:600-601` | #1116 |
| C11 to C13 | Return to lane 1 with its instruction and its pane | Supported | automated | `apps/desktop/src/app/drafts.ts:3-5` | #1119 |

Why "Not run yet": a lane whose code changed after its test run has the test state `stale`
(`apps/desktop/src/code/lane.ts:227-231`), and when the lane is not asking, working, failed or reverted, its row shows every test
state but passed, failed and unknown as `not_run` (`apps/desktop/src/code/lane.ts:257-272`).

## Every automated run

All nine runs, from `results/7b3b0ee71/runs.csv`. Each step of each run, with its time and what the screen said, is in
`results/7b3b0ee71/runs.json`; each step's result in every run and its median time are in `results/7b3b0ee71/summary.md`.

| Run | Result | Steps | Elapsed ms | Context switches | App errors | Requests and sockets off this computer | Unsupported | Not as expected |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| first-reply-auto-1 | PARTIAL | 13 actions, 11 checks | 2666 | 5 | 0 | 0 | A1 A11 A15 A16 A19 | A7 A21 |
| first-reply-auto-2 | PARTIAL | 13 actions, 11 checks | 2508 | 5 | 0 | 0 | A1 A11 A15 A16 A19 | A7 A21 |
| first-reply-auto-3 | PARTIAL | 13 actions, 11 checks | 2501 | 5 | 0 | 0 | A1 A11 A15 A16 A19 | A7 A21 |
| owner-engineer-auto-1 | PARTIAL | 16 actions, 9 checks | 1388 | 10 | 0 | 0 | B3 B4 B17 | none |
| owner-engineer-auto-2 | PARTIAL | 16 actions, 9 checks | 1368 | 10 | 0 | 0 | B3 B4 B17 | none |
| owner-engineer-auto-3 | PARTIAL | 16 actions, 9 checks | 1383 | 10 | 0 | 0 | B3 B4 B17 | none |
| parallel-auto-1 | PARTIAL | 6 actions, 7 checks | 208 | 4 | 0 | 0 | none | C2 C5 |
| parallel-auto-2 | PARTIAL | 6 actions, 7 checks | 194 | 4 | 0 | 0 | none | C2 C5 |
| parallel-auto-3 | PARTIAL | 6 actions, 7 checks | 209 | 4 | 0 | 0 | none | C2 C5 |

B17 is read from source in every run: the runner runs nothing in the browser for it, so its `UNSUPPORTED` is what the code at
the base says, not what a run saw, and `results/7b3b0ee71/summary.md` marks its row "read from source" and gives it no time.

Elapsed is the sum of the actions' times, each from the runner's input to the app's answer. Most of it is the stand-in hosts'
scripted delays: 0.66 to 0.82 seconds for each of Practice's three answers in first-reply (A10, A13, A20), and the preview's
600 ms start, which the runner sets as the repository's design-mode helper does, in owner-engineer (B10, 0.82 seconds). It is a
machine's time, not a person's, and is never compared with one. The load average was 95.64 at the start and 80.31 at the end, from other sessions on
the same machine, so the times are an upper bound for this machine (`docs/perf-baseline.md`). Each run's elapsed time is within 0.15
seconds of the same run's in the results committed at f83d2a315, made at a load of 1.89 to 3.62.

## Method

- **Client.** The desktop app's browser build, served by its own Vite dev server, with no bridge address, which runs Practice,
  the in-process runtime (`apps/desktop/src/runtime/index.ts:1-8`). Two things hold it there: the runner gives the server an
  empty `VITE_MANUT_BRIDGE`, which the app reads as none, so a local `.env` file cannot name a bridge
  (`apps/desktop/src/lib/bridge.ts:15`), and it sets the app's own in-process switch, before the app starts, in the page of every
  run and of the hand-over (`apps/desktop/src/lib/bridge.ts:17-20`). The warm-up page, which loads the app once before the runs
  and measures nothing, has the empty address alone. Lanes run on the browser's stand-in session host
  (`apps/desktop/src/sessions/host.mock.ts`) and previews on its stand-in preview host (`apps/desktop/src/code/previewHost.ts`),
  as in the repository's browser specs. The native desktop app was not built (`fixtures/README.md` says what the runner adds
  that the desktop shell would).
- **Each run** has a fresh Chromium context at 1280 by 820, Thai locale and Bangkok time, with the path's stored choices and
  nothing else. Its setup makes the starting state and is not timed; then each step is timed on its own.
- **Steps.** An action ends on the app's own signal (a card appears, the frame shows the price), never on a sleep. Two waits
  are bounded instead: 2 seconds to show that the offer over Home did not appear (A7), and 3 seconds for the reply's card before
  a second Enter, in case the `/` menu took the first (A13). In every run the offer appeared and one Enter was enough, so neither
  wait ran to its end. A check reads the screen and returns PASS, FAIL or UNSUPPORTED, with what it read. After an action fails,
  the steps after it are SKIPPED, not guessed. No run had one.
- **Context switches** follow `script.md`'s rule, from where the person is after each step: the page (a first-run screen, an open
  lane, or a menu page), the panels (a dialog, the lane's pane tab), the Code view's mode and the number of windows. A change that
  shows only after an action's signal is charged to that action; no run had one.
- **Errors** are the page's own errors and console errors. **Requests**: every request and every socket to an address other than
  this computer is stopped before it leaves and counted, by where it was going, without its sign-in, query or fragment; each
  socket to this computer is recorded the same way. Every one is counted; the first 50 destinations of the stopped ones and the
  first 50 distinct places of the sockets are kept (`NETWORK_KEPT` in `baseline/lib.mjs`), and a run's notes say how many went
  past them. `baseline/check-stop.mjs` checks the stopping in real Chromium.
- **Revision.** The runner records the checkout, whether its app code (`apps`, `packages`, the lockfile and the workspace files)
  is identical to 7b3b0ee71, whether that app code has uncommitted changes, and whether its own scripts and fixtures do. The
  checkout names the runner that made a result only when they do not.
- **Machine.** darwin 27.3.0 arm64, 18 logical cores, 64 GiB of memory; Node v26.14.0, Playwright 1.65.1, Chromium 159.0.8154.6,
  Vite 8.4.1; 15 December 2026, 02:38:16 to 02:38:51 UTC. Other helpers' sessions ran on the same machine.

## What stays unmeasured

| What | Why | Where it goes |
| --- | --- | --- |
| Facilitator walkthroughs, one a path | No facilitator has run the script | `runs.csv` rows `*-walkthrough-1`; `script.md` |
| Participants: five first-time users on path A, five engineers on paths B and C | Consented research only (PRD #1165, section 6); this item contacted no one | `runs.csv` rows `P1` to `P5` and `E1` to `E5` |
| The PRD's targets: 4 of 5 first-time Thai participants name the next action within five seconds, and 4 of 5 finish without help | Proposed, not measured; they need the participants above, with the denominator and prompts recorded (PRD #1165, section 6) | `next_action_within_5s` and `help` |
| T3 Code and Orca on paths B and C | No equivalent setup; both need a real account, which this item may not use; what they can do was not checked | `runs.csv` comparison rows; `script.md` |
| The native desktop app | Not built here: this item builds no Rust | the browser build stands in |
| Real agents, previews and remote checks | Stand-in hosts and a served page only | `fixtures/README.md` |
| Thai on screen | The app has no Thai at this revision (A1) | #1009 |
| Keyboard-only use, screen readers, both themes, other window sizes and the phone | Out of these paths' scripts (#1106's completion evidence lists them) | later work |

### Evidence gaps

- No person has done any of these paths, so nothing here says how long a person takes, where they need help, or whether they
  can tell what was sent. The automated times and switches describe the app's steps, not a person's.
- The hand-over (`--hand`) was not run here, because it opens a window; its setup is the code all nine runs used.
- Which road answers Manut's chat in the native app (A9 to A11) is read from source, not run: in this build it is the stand-in.
- A24 sees only that no count is beside Needs you. Whether anything waits is not shown (gap G-01 in #1169).
- Path A cannot load its own fixture: the customer, their message and the recipient exist only on the task card at this revision.
- Path C's lanes are not CI-green, as #1119's verification asks, because they have no pull request; the stale result is a local
  test result.
- The stand-in hosts' delays are scripted, so the elapsed times would differ with a real agent and a real preview.

## Named inputs and plan rows

| Input | What it is | On these paths |
| --- | --- | --- |
| #1078 [361] | A draft stays with its workspace | Drafts are kept on paths B and C (B8, B21, B25, C12) within one workspace; switching workspaces is not on these paths |
| #1079 [362] | Needs you's states | Path A: no count beside Needs you after the answer (A24), which does not show that nothing waits (gap G-01 in #1169); the other states are not on these paths |
| #1080 [363] | The approval card's honest states | Path A: the settled card and Practice's "Sent the reply" (A21) |
| #1084 [367] | The diff as an editor's | Paths B and C open a lane on its Diff tab; the diff itself is not checked |
| #1089 [372] | An owner's preview in the Simple view | Path B: B3 is not supported |
| #1090 [373] | A removed member's asks end | Not on these paths: one person, no members |
| #1103 [221l] | What 221k left (a lane's own window) | Not on these paths: no run opened a second window |
| #1105 [360b] | What 360 left (the activity story) | Not on these paths |

Plan rows 320 to 332 (`docs/plan.md:679-710` at the base) and 351 to 358 (`docs/plan.md:758-766`) are the redesign the paths walk
through. All are done at the base but 326b, 331e and 332b (the owner's), 326c (later) and 331i (next). The paths go through 320
(the words), 321 (the controls), 323 (the sidebar), 324 (the chat column and box), 328 (the Code room) and 329 (first run), and
paths B and C through 351 (the Developer view) and 353 (lanes as rows); the other rows are not on these paths. Row 334, the Thai
dictionary, is later (`docs/plan.md:713`), and row 372, the owner's preview in Simple, is next (`docs/plan.md:782`).

## Open questions for the lead

1. **Terms.** `docs/design/redesign/flows/words.html` is the term of record, and it has no entry for Practice, lane, preview, Design,
   stale or a check's result. The cards use the app's English words and plain Thai descriptions for them. Proposed Thai labels
   from PRD #1165 (ตรวจข้อความ, ตรวจผู้รับก่อนส่ง, ยืนยันแบบสองขั้น, ตรวจสอบสถานะ) are proposals beside it, not used as terms here.
2. **The rehearsal's last words.** Practice ends with `Approved · ...` and `Sent the reply "..." (approved: once).`; the word list
   has "Sent · 14:02" and "Not sent". Which words should a rehearsal end with (#1111, #1080)?
3. **Tests outside `pnpm test`.** The root `package.json` lists each test file it runs, and changing it is a change to CI, which
   this item may not make. This folder's tests run with `node --test docs/ux/m0/1107/baseline/*.test.mjs`. Should they join the root
   list?
4. **No merge of `alpha`.** The branch stays on 7b3b0ee71 so the baseline's app code is the base's; its diff adds only files under
   `docs/ux/m0/1107/`.
5. **Thai copy.** The Thai task cards in `script.md` are drafts for the owner's review.
6. **Caps and hints.** The time caps and hint timings in `script.md` are proposals, not validated.

## Checks

| Check | Command | Result |
| --- | --- | --- |
| Unit and fixture tests (36) | `node --test docs/ux/m0/1107/baseline/*.test.mjs` | PASS |
| Each test can fail | 32 deliberate breaks, run against the code as it is here, each failed a test (`check-docs.mjs` 14, `lib.mjs` 18). Three did not at first, so two tests were strengthened and a condition that could never change a result was taken out. 18 more breaks failed a test at the commits they were made on | PASS |
| Requests and sockets off this computer are stopped, in real Chromium | `node docs/ux/m0/1107/baseline/check-stop.mjs` (addresses under `.invalid`, which never resolve; with `stopAway` taken out it fails 3 of its 4 checks) | PASS, 4 of 4 |
| The automated baseline, 3 runs of each path | `node docs/ux/m0/1107/baseline/run.mjs --runs 3 --out docs/ux/m0/1107/results/7b3b0ee71` | 9 of 9 runs reached their end, all PARTIAL, exit 0 |
| Every link and cited path resolves at the base or in this folder; every table keeps its columns | `node docs/ux/m0/1107/baseline/check-docs.mjs --online` | PASS |
| Whitespace | `git diff --check` | PASS |
| CodeRabbit's pre-push rules | `python3 .claude/skills/coderabbit-standard/scripts/cr-prepush.py` | clean |
| Typecheck | none: no TypeScript added | SKIPPED |
| The whole gate | `pnpm test` and `pnpm typecheck` | NOT RUN on this Mac: the lead's brief for this item says "No whole gate on this Mac". The diff adds only files under `docs/ux/m0/1107/`: no TypeScript, and none of the files the root test script names. CI ran the jobs its change check picks for that diff (What changed, API tests, Desktop tests and CI result), which are not the whole gate |
| The hand-over | `node docs/ux/m0/1107/baseline/run.mjs --hand <path>` | SKIPPED: it opens a window |

## Files

| File | What it is |
| --- | --- |
| `README.md` | This page |
| `script.md` | The facilitator script, with the task cards in Thai and English |
| `results-template.csv`, `results-template.md` | The empty results sheet and how to fill it in |
| `fixtures/` | The made-up data of each path, and how each starting state is reached |
| `baseline/run.mjs` | The runner: the automated baseline, and the hand-over for a facilitator |
| `baseline/paths.mjs` | The three paths' steps and checks |
| `baseline/lib.mjs` | The runner's pure parts: columns, CSV, the context-switch rule, outcomes, the summary |
| `baseline/check-docs.mjs` | The check of this folder's links, cited paths and tables |
| `baseline/check-stop.mjs` | The check, in real Chromium, that the runner stops requests and sockets off this computer |
| `baseline/*.test.mjs` | Their tests |
| `results/7b3b0ee71/` | The automated baseline at 7b3b0ee71: `runs.csv`, `runs.json`, `summary.md` |
