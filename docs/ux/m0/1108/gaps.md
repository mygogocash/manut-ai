# Gaps between the code and the intended rules (#1108)

Each difference this item verified between the code at
[`7b3b0ee71`](https://github.com/mygogocash/manut-ai/tree/7b3b0ee71f3c14c26f3da0b813add099923a7df3) and the rule it
should keep, with its lines, the rule's source, what it costs and the issue that owns it. Only verified gaps are here.
None was posted to the tracker: the lead attaches them. "Row" is the row in [`states.csv`](states.csv); the row's
fixture is the case a fix's test can start from.

| Gap | Row | What it risks | Owner | Label |
| --- | --- | --- | --- | --- |
| G-01 | JOB-02 | A claim that nothing waits, from a read that failed | #1079 | read from source |
| G-02 | UI-02 | The keyboard lost after Settings closes | #1115 | automated check |
| G-03 | APR-10 | An edit on one device cannot reach the other in Connected | #1153, #1152, #1127 | read from source |
| G-04 | APR-08 | The spec queues an offline answer; the code refuses it | the owner | read from source |
| G-05 | DSP-05 | Words promise a check that no code makes | #1153 | read from source |
| G-06 | DSP-07 | A second send of one reply | #1153 | read from source |
| G-07 | DSP-08 | Delivered and read have no evidence | #1153 | read from source |
| G-08 | JOB-04 | An unknown send shown as failed | #1105 | read from source |
| G-09 | DSP-09 | A Linear issue that may exist, settled as failed | #1105 | read from source |
| G-10 | WS-04 | A removed member's asks stay answerable | #1090 | read from source |
| G-11 | WS-02 | A draft shows in another workspace | #1078, PR #1096 | read from source |
| G-12 | RES-02, RES-04 | No accepted result and no versions | #1154, #1158 | read from source |
| G-13 | RES-06 | No grant to read one folder for one job | #1161 | read from source |
| G-14 | CODE-02 | A green CI read for a revision it did not check | #1116 | read from source |
| G-15 | DEP-01 | Live has no evidence to come from | #1116 | read from source |
| G-16 | CODE-05 | The Simple view cannot start or see the preview | #1089 | read from source |
| G-17 | PROV-03 | Connected's chat road is not the one Settings names | #1002 (the owner), #1112 | read from source |
| G-18 | JOB-01 | Jobs, decisions and unread results are not shown apart | #1155 | read from source |
| G-19 | APR-02, DSP-02 | The card does not say Sending, where it was answered, or who it is for | #1080 | read from source |
| G-20 | APR-12 | The spec lets a helper approve more than approval-core does | the owner | read from source |
| G-21 | APR-04 | A link page names the wrong lifetime and the wrong asker | #1086 | read from source |
| G-22 | APR-13 | A night allowance may cover almost a whole day | #1091 | read from source |
| G-23 | CODE-01 | A stale lane's tag says Not run yet, as if no test had run | #1116 | read from source |
| G-24 | MODE-01 | Practice on the desktop says a reply was sent | #1111, with #1080 | read from source |
| G-25 | MODE-03 | After a sign-out, the asks it had read stay listed | #1079, with plan row 377 | read from source |

## G-01: Needs you says nothing waits after a failed read

- **Code:** `NeedsView` draws "Nothing needs you" whenever its list is empty
  (`apps/desktop/src/pages/NeedsPage.tsx:158`). When Connected has read no ask since the app opened (it opened signed
  out, offline with nothing kept, or with the API not answering), the list is empty, so the page says nothing waits. A
  sign-out after a read is not this case: the asks already listed stay (G-25).
- **Rule:** a missing signal never makes a positive claim; "Couldn't load what's waiting" with Try again (plan row 362,
  `docs/plan.md:772`). The web keeps it: Nothing needs you only after a whole read
  (`packages/mobile-ui/src/cloud/needs.ts:95`).
- **Impact:** a person who opens the app signed out or offline is told nothing needs them while asks may wait.
- **Owner:** #1079. The plan marks it started on `fix/needs-you-states`, which was not on GitHub on 14 Dec 2026.

## G-02: Closing Settings by a press outside loses the keyboard

- **Code:** the dimmed back closes the window on mousedown
  (`apps/desktop/src/settings/window/SettingsWindow.tsx:94`); the cleanup gives the keyboard to the person's name
  (`apps/desktop/src/settings/window/SettingsWindow.tsx:42-50`); the keyboard then ends on the page's body. The cause
  after the cleanup is inferred, not traced.
- **Rule:** focus goes somewhere on every close (`.claude/rules/coderabbit-ui.md`), as the window's own comment says
  (`apps/desktop/src/settings/window/SettingsWindow.tsx:43-45`).
- **Impact:** after a press outside, a keyboard or screen-reader user starts again from the top of the page.
- **Evidence:** automated check, FAIL in light and dark in three runs; Esc, the close button and ⌘, PASS (README.md,
  "The Settings window"). The jsdom unit test cannot see it. Not measured in the Tauri shell.
- **Owner:** #1115, safe dismissal.

## G-03: Connected cannot make the edit whose old review must fail

- **Code:** the rule is kept: a stale revision is refused changed
  (`packages/approval-core/src/standing.ts:34-36`). But the desktop's `approval.revise` is not built in Connected
  (`apps/desktop/src/runtime/http/host.ts:2200`), the API never revises a reply, and the pilot refuses a second reply
  while one is open (`apps/api/src/pilot.ts:1700-1705`). Only Practice revises
  (`apps/desktop/src/runtime/mock/host.ts:1703-1707`).
- **Rule:** an edit on the phone makes the desktop's older review unusable, and only one operation is authorised (#1153,
  #1152).
- **Impact:** the cross-device edit cannot be done in Connected, so the case #1153 asks to prove has no path to run on.
  The API's test plants revision 2 by hand (`apps/api/test/session-decisions.test.ts`).
- **Owner:** #1153, with #1152 for the review and #1127 for the handoff.

## G-04: The spec queues an offline answer; the code refuses it

- **Code:** no client queues an answer. The desktop refuses one from a kept read
  (`apps/desktop/src/runtime/http/host.ts:438-446`), the phone and the web never make a kept ask answerable
  (`packages/mobile-ui/src/cloud/AskCard.tsx:118-119`), and a link page turns both answers off until it is back online
  (row MODE-09), as the decision of 24 Nov 2026 says (`docs/decisions/archive.md:958`).
- **Spec:** an answer given offline is kept and marked "Will send when you’re back"
  (`docs/design/redesign/flows/approvals.md:23`, `docs/design/redesign/flows/approvals.md:68`,
  `docs/design/redesign/flows/approvals.md:114`), and the term list has the words. #1153 rules out an offline settlement
  queue.
- **Impact:** a build from the spec would add a second way to settle; a build from the code leaves the spec's words
  wrong.
- **Owner:** the owner. The redesign audit left it to the owner
  (`docs/decisions/2026-12-10-redesign-audit.md:15`). Blocked until then.

## G-05: An unknown send is never checked, and the words say it will be

- **Code:** an unknown outcome is held and never retried (`apps/api/src/task-object.ts:2305-2308`), and unknowns are
  kept until a person decides again (`apps/api/src/retention.ts:72-76`). No code looks the original operation up again.
  The phone's words say "We are not sure it was sent. Do not send it again; we will check."
  (`packages/mobile-ui/src/strings/app.ts:738`), and the link page's Thai says the same
  (`apps/web/src/approve/strings.th.ts:68`).
- **Rule:** a missing receipt is checked against the original operation, with no resend; ตรวจสอบสถานะ reconciles the
  existing operation (#1153).
- **Impact:** the words promise a check that never happens, so the person waits for nothing.
- **Owner:** #1153; #1105 owns how an unknown is classed.

## G-06: A new reply after an unknown one can send it twice

- **Code:** the pilot refuses a new reply only while the earlier one is proposed, approved or dispatching
  (`apps/api/src/pilot.ts:113`, `apps/api/src/pilot.ts:1700-1705`). After unknown, a new proposal gets a new action id,
  which is LINE's retry key (`apps/api/src/broker-actions.ts:360`), so LINE cannot tell the two apart. A failed read of
  the earlier action counts as none (`.catch(() => null)` at `apps/api/src/pilot.ts:1703`).
- **Docs:** `docs/pilot-api.md:413-414` names declined, expired and failed as the times to propose again, not unknown.
- **Rule:** a retry or a handoff cannot duplicate a consequential action (#1106; #1153).
- **Impact:** if the first reply did go out, a second yes sends the customer the same reply twice.
- **Evidence:** read from source; `apps/api/test/pilot.test.ts` covers the failed case only. Fixture
  `docs/ux/m0/1108/fixtures/DSP-07.json`.
- **Owner:** #1153.

## G-07: Delivered and read have no evidence

- **Code:** the API records LINE's acceptance only, and says accepted is not read
  (`apps/api/src/connectors/line.ts:286-287`). Connected jobs carry no recipient states
  (`apps/desktop/src/runtime/http/work.ts:158`); only Practice's seed fills Delivered and Read
  (`apps/desktop/src/runtime/mock/seed.ts:184`).
- **Rule:** accepted, delivered and read have different evidence, shown apart (#1144, #1153).
- **Impact:** in Connected nothing claims delivery today, but nothing can show it either; Practice's seed shows
  Delivered and Read, which Connected never has.
- **Owner:** #1153.

## G-08: A job reads an unknown send as failed

- **Code:** `DID_NOT` holds failed and unknown (`apps/desktop/src/runtime/http/work.ts:26`), so the job's stage reads
  unknown as failed (`apps/desktop/src/runtime/http/work.ts:35-42`). Activity is right: "Not confirmed".
- **Rule:** an unknown outcome is neither failed nor done (#1105).
- **Impact:** "failed" tells the person nothing went out, which invites the second send of G-06.
- **Owner:** #1105.

## G-09: A Linear answer without an issue settles failed

- **Code:** a Linear answer is read as made only with success and an issue id. Any other, `success: true` without an
  issue id or no `success` at all among them, throws a permanent `provider_rejected` fault and settles failed
  (`apps/api/src/broker-actions.ts:104-108`). An explicit `success: false` is Linear refusing, and failed is right for
  it: the gap is the other answers.
- **Rule:** only an explicit `success: false` is a permanent refusal, and any other answer without a readable issue id
  settles unknown (`docs/decisions/360-activity-story.md:6`, #1105).
- **Impact:** an issue that may exist is reported as never made.
- **Owner:** #1105.

## G-10: A removed member's asks stay answerable

- **Code:** removing a member changes the team record and leaves their pending asks open
  (`apps/api/src/routine-store.ts:780-801`).
- **Rule:** they end through approval-core's `withdrawTransition` (`packages/approval-core/src/transitions.ts:153`),
  as plan row 373 says (`docs/decisions/2026-12-10-redesign-audit.md:66-68`).
- **Impact:** an ask from someone no longer on the team can still be approved.
- **Owner:** #1090; #1134 tells a helper when their access changes.

## G-11: A draft follows the member, not the workspace

- **Code:** drafts are a map keyed by the member's name (`apps/desktop/src/app/drafts.ts:10`,
  `apps/desktop/src/chat/parts/Timeline.tsx:331`).
- **Rule:** key by workspace (`.claude/rules/coderabbit-standard.md`, rule 5).
- **Impact:** text typed for one workspace shows in another's chat with a member of the same name.
- **Owner:** #1078, being built in PR #1096.

## G-12: No accepted result and no versions

- **Code:** a result is kept once per workspace and attempt (`apps/api/src/made-store.ts:14`), with no version and no
  accepted mark. Publishing is a separate owner-only ask (`apps/desktop/src/runtime/artifactAsks.ts:1-18`).
- **Rule:** accept a version without publishing it; compare versions; a late answer to v1 cannot overwrite v2 (#1154,
  #1158).
- **Impact:** there is nothing to accept, so "accepted" cannot be told from "published" on any screen.
- **Owner:** #1154 and #1158.

## G-13: No grant to read one folder for one job

- **Code:** agent requests have plan and permissions kinds (`packages/agent-events/src/requests.ts:22`), and approving
  a plan approves its revision only (`packages/agent-events/src/requests.ts:54-58`). No grant is scoped to one job, one
  folder and one read.
- **Rule:** one read, then the grant ends; nothing reuses it (#1161).
- **Owner:** #1161, which says to leave Allow off until the limit can be enforced.

## G-14: A green CI result is not tied to a revision

- **Code:** the lane's row shows the pull request's checks first, else the lane's own run
  (`apps/desktop/src/code/LaneRowLine.tsx:49-57`); the checks carry counts and names but no head commit and no read
  time (`apps/desktop/src/tasks/types.ts:36-43`). The local run does go stale when the code changes
  (`apps/desktop/src/code/lane.ts:227-231`).
- **Rule:** local and remote results each name their revision, and a green run cannot satisfy a newer one (#1116).
- **Impact:** a green from an older push can stand for the current code.
- **Owner:** #1116.

## G-15: Live has no evidence to come from

- **Code:** the owner's view says a merge "may be deployed from there" and that the app cannot know what is built
  (`apps/desktop/src/code/ownerButton.tsx:198-200`, `apps/desktop/src/i18n/en/lane.ts:333`).
- **Spec:** "Published; the card turns to Live with the link" (`docs/design/redesign/flows/code.md:51-56`).
- **Rule:** show deployment only with its own evidence (#1116).
- **Owner:** #1116.

## G-16: The Simple view cannot start or see the preview

- **Code:** the preview pane is drawn in the developer's view only (`apps/desktop/src/code/viewChoice.ts:12`,
  `apps/desktop/src/code/ownerLane.tsx:40-47`).
- **Owner:** #1089 (plan row 372).

## G-17: Connected's chat road is not the one Settings names

- **Code:** Connected's chat is the workspace's conversation on `POST /v1/chat/messages`
  (`apps/api/src/chat.ts:93`), whatever Settings › Manut's AI chose; the choosing is built for Practice only
  (`apps/desktop/src/runtime/mock/host.ts:2553`, `docs/buddy-ai.md:108-111`).
- **Rule:** show the road that will answer before sending, and never change it silently (#1112).
- **Owner:** the road is the owner's call in #1002; what the screen says is #1112. Blocked on #1002.

## G-18: Jobs, decisions and unread results are not shown apart

- **Code:** Needs you lists open asks only (`apps/desktop/src/pages/NeedsPage.tsx:127`), and only lanes have an unread
  mark (`apps/desktop/src/code/laneMark.ts:42`). No view holds the three.
- **Owner:** #1155.

## G-19: The card does not say Sending, where it was answered, or who it is for

- **Code:** the desktop has no Sending words; a card answered on another device says "Answered elsewhere"
  (`apps/desktop/src/i18n/en/card.ts:52`), though where it was answered is recorded
  (`apps/desktop/src/remote/fromStore.ts:117`); a LINE send's line names neither the member nor the recipient
  (`apps/desktop/src/runtime/http/view.ts:233`).
- **Owner:** #1080 (plan row 363).

## G-20: The spec lets a helper approve more than approval-core does

- **Code:** a helper decides messages and replies only (`packages/approval-core/src/roles.ts:5`,
  `packages/approval-core/src/roles.ts:16-21`).
- **Spec:** a helper with Answer approvals may approve a send or a post (`docs/design/redesign/README.md:76`).
- **Owner:** the owner (`docs/decisions/2026-12-10-redesign-audit.md:15`). Blocked until then.

## G-21: A link page names the wrong lifetime and the wrong asker

- **Code:** the delete page says the team asked and that links last 24 hours (`apps/web/src/delete/strings.ts:93`,
  `apps/web/src/delete/strings.ts:127`, `apps/web/src/delete/strings.ts:136`), where the owner's mailed link lasts an
  hour and the owner asked (`apps/api/src/workspace-settings.ts:38`). LINE's notice names the customer
  (`apps/api/src/owner-line-messages.ts:113`).
- **Owner:** #1086 (plan row 369).

## G-22: A night allowance may cover almost a whole day

- **Code:** any window that crosses midnight is a night window, with no length limit
  (`packages/approval-core/src/allowance.ts:88-93`), so 00:01 to 00:00 is accepted.
- **Spec:** a night window of up to 12 hours (`docs/design/redesign/flows/more.md:345-365`).
- **Owner:** #1091 (plan row 374).

## G-23: A stale lane's tag says Not run yet, as if no test had run

- **Code:** `laneStatus` reads a run the code changed after (stale) as `not_run`, the state of a lane that never ran
  (`apps/desktop/src/code/lane.ts:257-272`), so its tag says "Not run yet" (`apps/desktop/src/code/lane.ts:300-301`,
  `apps/desktop/src/i18n/en/lane.ts:22`). The stale state does have words of its own, "Kit changed the code after the
  last test run." (`apps/desktop/src/i18n/en/lane.ts:46`, `apps/desktop/src/code/lane.ts:365-368`), but they are drawn
  only on the Board's card and in a list row's details (`apps/desktop/src/code/Lanes.tsx:592-597`), and as the list
  tag's tooltip (`apps/desktop/src/code/LaneRowLine.tsx:138`). The open lane's header, the switcher and the palette show
  the tag alone (`apps/desktop/src/code/laneMark.ts:74-77`, `apps/desktop/src/code/LaneSwitcher.tsx:29`,
  `apps/desktop/src/palette/registry.ts:363`). The tests "says Not run yet when no test ran, or the code changed after
  the last one" and "says the code changed after the last run, and nothing for a lane that has run no test"
  (`apps/desktop/src/code/lane.test.ts`) pin both, and they passed.
- **Rule:** a missing signal cannot produce a positive claim (#1108). "Not run yet" says no run happened, and one did;
  its result no longer holds. The journey baseline found the same (#1171, step C5).
- **Impact:** in an open lane, the switcher or the palette, a lane whose tests ran before a change reads as a lane that
  never ran; in a list row the difference is only in a tooltip and the row's details.
- **Owner:** #1116.

## G-24: Practice on the desktop says a reply was sent

- **Code:** once the scripted reply's ask is approved in Practice, as it is or after Change and Save and send, the mock
  host draws a `send_reply` step and says `Sent the reply "…" (approved: once).`
  (`apps/desktop/src/runtime/mock/host.ts:1526-1533`, `apps/desktop/src/runtime/mock/seed.ts:93`), and the settled
  card reads Approved with the reply's command beside it (`apps/desktop/src/chat/cards/Cards.slot.tsx:237-255`).
  The reply reaches no one: the mock host draws the send as a step on screen (row MODE-01). The one desktop line that
  says Practice reaches no customer is Buddy's greeting (`apps/desktop/src/i18n/en/buddy.ts:3`), not this turn's words.
- **Rule:** Practice says what it did not do, as the web and the phone do: "Approved. Practice sends nothing."
  (`packages/mobile-ui/src/strings/app.ts:734`, row MODE-06). A missing signal cannot produce a positive claim (#1108).
- **Impact:** a person trying Practice on the desktop is told a reply went to a client, and the desktop and the phone
  tell the same sample's ending differently.
- **Owner:** #1111 (Practice's sample reply), with #1080 for the card's words.

## G-25: After a sign-out, the asks it had read stay listed

- **Code:** signing out, or the API ending the session, stops the reads and forgets the shop in the runtime
  (`apps/desktop/src/runtime/http/host.ts:478-499`), which then shows signed out with no kept read
  (`apps/desktop/src/runtime/http/host.ts:838-844`), and the bridge reports closed
  (`apps/desktop/src/runtime/http/index.ts:112-122`, `apps/desktop/src/state/createStore.ts:1283-1284`). No event
  takes an ask out: on a closed bridge the store keeps every chat and the asks in them
  (`apps/desktop/src/state/reducer.ts:1043-1056`), and Needs you lists the store's asks
  (`apps/desktop/src/pages/NeedsPage.tsx:65-66`). The shops list empties
  (`apps/desktop/src/state/createStore.ts:1163-1167`), and only the first-run setup fills the window
  (`apps/desktop/src/app/App.tsx:187-189`), so the pages stay. An ask's buttons stay on, as they turn off only over a
  kept read (`apps/desktop/src/runtime/link.ts:125-129`), and an answer is refused before it leaves, in the words
  "Signed out. Sign in under Settings › General." (`apps/desktop/src/runtime/http/index.ts:84-86`,
  `apps/desktop/src/i18n/en/rt.ts:25`).
- **Rule:** sign-out clears everything, once (`.claude/rules/coderabbit-standard.md`), and the spec's sign-out ends on
  the sign-in page (`docs/design/redesign/flows/account.md:398-399`).
- **Impact:** the previous session's asks, and what each would send, stay on screen after a sign-out, shown as waiting
  with no read behind them. Nothing is sent from them.
- **Evidence:** read from source, traced through the lines above; not run in the app. The runtime's test "is signed
  out, with nothing shown, for a session the API ended, even with a read kept"
  (`apps/desktop/src/runtime/http/offline.test.ts`) covers the runtime, not the store.
- **Owner:** #1079 (what Needs you shows without a live read), with plan row 377, which was added to the plan after the
  inspected revision. Row 377 clears drafts, the Drafts list, the restart snapshot and loose files on a deliberate
  sign-out, not asks, and an API that ends the session leaves the same asks.
