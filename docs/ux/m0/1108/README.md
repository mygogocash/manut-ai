# UX R02: the states behind provider, approval, result and review evidence (#1108)

Which state each part of Manut AI can be in, the one place in the code that decides it, what a person may and may not do
in it, the words it should show, and what happens when its signal is missing. Findings only: nothing here changes
authorization, an API or what the app does.

- **Inspected revision:** [`7b3b0ee71`](https://github.com/mygogocash/manut-ai/tree/7b3b0ee71f3c14c26f3da0b813add099923a7df3),
  alpha's head when this item started on 14 Dec 2026. CI run
  [49328941810](https://github.com/mygogocash/manut-ai/actions/runs/49328941810) ran every job on it, and every job
  passed. Each path and line in this folder is at that commit, except this item's own files.
- **The table:** [`states.csv`](states.csv), one row per state, 58 rows of 21 columns ("The table's columns" says what
  each holds). The summary below shows eight of the columns, and the checker holds each to the table.
- **Fixtures:** each row's `fixture` names the tests that prove it, as `path::test title`, or a synthetic fixture in
  [`fixtures/`](fixtures/) where no test exists. `fixture_proves` says whether a test proves the row's rule: yes, partial
  or no.
- **Gaps:** [`gaps.md`](gaps.md), each difference between the code and the intended rule, with its lines, its impact and
  the issue that owns it. They are not on the tracker: the lead attaches them.
- **Checks:** [`check.mjs`](check.mjs) holds the paths, lines, links, fixtures, quoted words and tables in this folder
  to the inspected revision, within the limits "Limits of the checks" names; "Checks" below has its output and every
  other command run. [`checks/`](checks/) holds the Settings window's browser check.

Every observation is labelled. **Automated check:** a test or a check ran at the inspected revision, and "Checks" gives
the command and the result. **Read from source:** read in the code at that revision; nothing was run. **Not measured:**
neither. A missing signal never supports a positive claim here: where a state has no signal at the inspected revision,
its row's signal begins "none at base", and the checker refuses such a row as merged. Those rows are new, in progress
or unknown.

A row's status is **merged** when the behaviour is at the inspected revision, **in progress** when an open pull request
builds it, **blocked** when it waits on the owner, **new** when it is not there and nothing builds it yet, and
**unknown** when it could not be verified.

## The one settlement path

An answer to an ask goes one way, from any client: the desktop, the phone, the web and a web link page. Practice runs
the same approval-core rules in memory, and its sends reach no one (MODE-01). Read from source; rows APR-01 to APR-13
and DSP-01 to DSP-10 name the tests behind each step, which passed at the inspected revision ("Checks").

1. **The request.** The desktop sends exactly `{ optionId, seenRevision }` for the revision its card showed, and refuses
   locally when the revision has moved (`apps/desktop/src/runtime/http/host.ts:975-995`). The phone and the web send
   `{ shop, optionId, seenRevision }` to `POST /v1/web/approvals/{requestId}/decision`
   (`packages/mobile-ui/src/cloud/client.ts:209-210`), which passes exactly `{ optionId, seenRevision }` on to the same
   route with the shop's session (`apps/api/src/web-session.ts:524-533`).
2. **Who may answer.** `decideFromSession` takes the role from the session, never from the body
   (`apps/api/src/approvals.ts:124-149`); approval-core's `mayDecide` gives the owner every kind and a helper messages
   and replies (`packages/approval-core/src/roles.ts:16-21`).
3. **Switches and consent.** `decideRequest` reads the workspace's switches and consent before anything is recorded:
   approving without them is 403 and records nothing (`apps/api/src/job-flow.ts:800-839`).
4. **The durable decision.** The task object settles the request with approval-core's `decideTransition` and moves the
   action from proposed to approved or rejected in the same transaction (`apps/api/src/task-object.ts:1086-1115`,
   `packages/approval-core/src/transitions.ts:102-110`). A refusal by approval-core leaves the approval and its action
   as they were (`apps/api/src/task-object.ts:1167-1170`) and writes only the attempt, an `approval.decided` entry in
   the audit log refused with its reason (`apps/api/src/job-flow.ts:827-834`), except where the lookup or the task
   object does not find the request (404) or cannot be read (503): those answer before anything is written
   (`apps/api/src/approvals.ts:192-204`, `apps/api/src/job-flow.ts:821-822`). Approval-core's refusals answer not found
   404, already decided 409, not permitted 403, superseded 409, expired 410, changed 409 or not offered 400
   (`apps/api/src/approvals.ts:106-116`).
5. **One dispatch attempt.** `dispatchApproved` begins the send once (`apps/api/src/job-flow.ts:846-868`).
   `beginDispatch` moves the action to dispatching in one transaction, and refuses a second begin, an action that is not
   approved or has expired, changed content and a changed grant (`apps/api/src/task-object.ts:2216-2287`).
6. **The provider.** `finishDispatchAction` checks the connection and the grant again before any traffic, and sends
   with the action's id as LINE's retry key (`apps/api/src/broker-actions.ts:221-382`, the key at
   `apps/api/src/broker-actions.ts:360`).
7. **The provider's evidence.** `settleDispatch` records confirmed with the provider's operation id and receipt, failed
   with its finality, or unknown, which stays unknown until a person proposes again
   (`apps/api/src/task-object.ts:2305-2353`). A dispatch left for over 5 minutes reads as unknown on the next read, and
   is never retried (`apps/api/src/task-object.ts:2100-2116`).

A read of the asks whose lookup, index, task or people cannot be read answers 503 `approvals_unavailable`, never an
empty list (`apps/api/src/approvals.ts:352-379`).

## Five questions, answered from the code

**Does an old desktop review fail after an edit on the phone, and where is that decided?** In the rule, yes:
approval-core decides it. A decision names the revision it saw; a request whose revision has moved reads changed
(`packages/approval-core/src/standing.ts:34-36`), `evaluateDecision` refuses it
(`packages/approval-core/src/transitions.ts:56-99`), and the API answers 409 changed. The desktop refuses before
sending (`apps/desktop/src/runtime/http/host.ts:975-995`). The tests "refuse a revision the person did not see"
(`apps/api/test/session-decisions.test.ts`) and "closes a card whose request changed, and asks the new version, which
is answered at its own revision" (`apps/desktop/src/runtime/http/answering.test.ts`) passed. In Connected, though, the
edit itself cannot happen: the desktop's `approval.revise` is not built (`apps/desktop/src/runtime/http/host.ts:2200`),
the API never revises a reply, and the pilot refuses a second reply while one is open
(`apps/api/src/pilot.ts:1700-1705`). The API test plants revision 2 directly. Only Practice revises
(`apps/desktop/src/runtime/mock/host.ts:1703-1707`). Rows APR-03 and APR-10; gap G-03.

**When a receipt is missing, does the code check the original operation, with no resend?** No resend: yes. An unknown
outcome is held and never retried (`apps/api/src/connectors/line.ts:296-305`, `apps/api/src/task-object.ts:2305-2308`);
"holds ambiguous outcomes as unknown without blind retries" and "resolves an orphaned dispatch to unknown on read"
(`apps/api/test/task-actions.test.ts`) passed. A check of the original operation: no. No code looks an unknown operation
up again; unknowns are kept "until a person re-decides" (`apps/api/src/retention.ts:72-76`), while the phone's and the
link page's words promise "we will check" (`packages/mobile-ui/src/strings/app.ts:738`,
`apps/web/src/approve/strings.th.ts:68`). A new reply proposed after an unknown one goes through with a new action id,
so a new LINE retry key (`apps/api/src/pilot.ts:113`, `apps/api/src/pilot.ts:1700-1705`): if the first went out, a
second yes sends it twice. For a lost answer to the decision itself, no client sends the answer again on its own, except
once after a 401 that came before the body was read and so decided nothing: Needs you on the web and the phone does so
only when the same session, workspace, role and account still hold (`packages/mobile-ui/src/cloud/needs.ts:216-262`),
and the phone's conversation after reading its workspaces again, with no check of the account
(`packages/mobile-ui/src/cloud/useWorkspaceReads.ts:75-90`). What each client reads then differs: the desktop says it is
checking and reads the shop again (`apps/desktop/src/runtime/http/answer.ts:7-9`), a link page reads the ask before the
owner may press again (`apps/web/src/approve/ApprovePage.tsx:122-136`), the web's owner app and the phone's Needs you
read again by themselves (`apps/web/src/app/OwnerApp.tsx:487`, `packages/mobile-ui/src/cloud/useCloudNeeds.ts:512`), and
the phone's conversation keeps "unclear" on its card and reads nothing again until Try again or a new opening
(`packages/mobile-ui/src/cloud/useWorkspaceReads.ts:480-481`), which no test covers (APR-09). Rows DSP-05, DSP-06,
DSP-07 and APR-09; gaps G-05 and G-06.

**Are accepted, delivered and read kept apart?** Only accepted is recorded. LINE's 2xx, or its 409 naming the accepted
request, settles confirmed, and the code says accepted is not read (`apps/api/src/connectors/line.ts:286-287`).
Connected jobs carry no recipient states (`apps/desktop/src/runtime/http/work.ts:158`); the words Delivered and Read
exist (`apps/desktop/src/i18n/en/job.ts:13-14`) and only Practice's seed fills them
(`apps/desktop/src/runtime/mock/seed.ts:184`). So nothing claims delivery or reading in Connected: they are apart
because only one exists. The desktop's card says Approved (`apps/desktop/src/i18n/en/card.ts:47`), not Sent, and a job
reads an unknown send as failed (JOB-04, #1105). Rows DSP-03 and DSP-08; gap G-07.

**Is accepting a draft separate from publishing it?** Publishing is separate: it is its own owner-only `public_post`
ask, settled once, and the API's switch for it is off by default (`apps/desktop/src/runtime/artifactAsks.ts:1-18`,
`apps/api/src/artifacts.ts:1-12`). Accepting does not exist: a result is kept privately once per attempt
(`apps/api/src/made-store.ts:14`), with no accepted state and no versions. Rows RES-01 to RES-04; gap G-12.

**Is a plan separate from the permission to read one folder?** As kinds, yes: a plan and a permission are different
request kinds (`packages/agent-events/src/requests.ts:22`), and approving a plan approves that revision only
(`packages/agent-events/src/requests.ts:54-58`). A grant to read one folder for one job does not exist. Rows RES-05 and
RES-06; gap G-13.

## The table

Each row in full is in [`states.csv`](states.csv); this is its summary. "Proved" is `fixture_proves`.

| ID | State | Clients | Owner | Proved | Label | Issue | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| MODE-01 | Practice (sample work) on the desktop | desktop | `apps/desktop/src/runtime/index.ts` | yes | automated check | #1111 (sample reply; gap G-24), #1080 (the card's words), #1112 (labels) | merged |
| MODE-02 | Connected and the link is open | desktop | `apps/desktop/src/runtime/http/host.ts` | partial | read from source | #1112 | merged |
| MODE-03 | Connected but signed out | desktop | `apps/desktop/src/runtime/http/host.ts` | yes | automated check | #1087 (sign out as drawn), #1079 (gap G-25, with plan row 377) | merged |
| MODE-04 | Connected, offline, showing the kept read | desktop | `apps/desktop/src/runtime/http/host.ts` | yes | automated check | none (the flow spec's offline queue is APR-08) | merged |
| MODE-05 | Connected, nothing usable to show (offline or the API not answering) | desktop | `apps/desktop/src/runtime/http/host.ts` | yes | automated check | #1079 (Needs you's failed read) | merged |
| MODE-06 | Practice on the web and the phone (no API origin in the build) | web, phone | `apps/web/src/api/index.ts` | yes | automated check | #1111 | merged |
| MODE-07 | Signed out on the web and the phone | web, phone | `apps/web/src/app/OwnerApp.tsx` | yes | automated check | #1087 | merged |
| MODE-08 | Offline on the web and the phone (owner app) | web, phone | `packages/mobile-ui/src/cloud/AskCard.tsx` | yes | automated check | none | merged |
| MODE-09 | Offline on a web link page (approve from LINE) | link page | `apps/web/src/approve/ApprovePage.tsx` | yes | automated check | #1086 (other link wording) | merged |
| PROV-01 | Which road answers the next chat message (Practice) | desktop | `apps/desktop/src/runtime/ownKey.ts` | yes | automated check | #1112 | merged |
| PROV-02 | No road is ready (no key kept, no agent found) | desktop | `apps/desktop/src/runtime/ownKey.ts` | yes | automated check | #1112 | merged |
| PROV-03 | Which road answers in Connected | desktop | `apps/api/src/chat.ts` | no | read from source | #1002 (owner's call), #1112 | blocked |
| WS-01 | An answer goes to its own workspace | desktop, web, phone | `apps/api/src/approvals.ts` | yes | automated check | #1088 (the workspace's name) | merged |
| WS-02 | An unsent draft after a workspace switch | desktop | `apps/desktop/src/app/drafts.ts` | no | read from source | #1078 | in progress |
| WS-03 | A late answer from a workspace that has gone | web, phone | `apps/web/src/app/OwnerApp.tsx` | yes | automated check | #1134 (helper told of access changes) | merged |
| WS-04 | The asks of a member the owner removed | API, all clients | `apps/api/src/routine-store.ts` | no | read from source | #1090 | new |
| JOB-01 | Jobs, decisions and unread results kept apart | desktop | `apps/desktop/src/pages/NeedsPage.tsx` | partial | read from source | #1155 | new |
| JOB-02 | Needs you after a failed or missing read | desktop | `apps/desktop/src/pages/NeedsPage.tsx` | no | read from source | #1079 | unknown |
| JOB-03 | Needs you is whole only when every workspace was read | web, phone | `packages/mobile-ui/src/cloud/needs.ts` | yes | automated check | none | merged |
| JOB-04 | A job whose send has an unknown outcome (Connected) | desktop | `apps/desktop/src/runtime/http/work.ts` | partial | read from source | #1105 | new |
| APR-01 | An ask waits for an answer | all | `packages/approval-core/src/standing.ts` | yes | automated check | #1152 | merged |
| APR-02 | Answered first on another device or a link | all | `packages/approval-core/src/transitions.ts` | yes | automated check | #1080 (the words), #1127 | merged |
| APR-03 | Changed since it was seen | all | `packages/approval-core/src/standing.ts` | yes | automated check | #1152, #1153 | merged |
| APR-04 | Expired | all | `packages/approval-core/src/standing.ts` | yes | automated check | #1086 (link lifetimes in words) | merged |
| APR-05 | No longer asked (withdrawn, or its work ended) | all | `packages/approval-core/src/binding.ts` | yes | automated check | none | merged |
| APR-06 | Not this person's to answer | all | `packages/approval-core/src/roles.ts` | yes | automated check | #1134 | merged |
| APR-07 | An ask this build cannot read | all | `packages/approval-core/src/wire.ts` | yes | automated check | none | merged |
| APR-08 | Answering while offline | all | `apps/desktop/src/runtime/http/host.ts` | yes | automated check | owner (redesign audit, 10 Dec) | blocked |
| APR-09 | The answer went out and no reply came back | all | `apps/desktop/src/runtime/http/answer.ts` | partial | read from source | #1153 | merged |
| APR-10 | Edited on the phone while an older review is open on the desktop (Connected) | desktop, phone | `apps/desktop/src/runtime/http/host.ts` | no | read from source | #1153, #1152, #1127 | new |
| APR-11 | The workspace has not agreed to sends, or office sends are switched off | all | `apps/api/src/job-flow.ts` | yes | automated check | none | merged |
| APR-12 | A helper approving a send or a post from a link | web, phone | `packages/approval-core/src/roles.ts` | no | read from source | owner (redesign audit, 10 Dec) | blocked |
| APR-13 | A reply covered by the owner's night allowance | API, all clients | `packages/approval-core/src/allowance.ts` | partial | read from source | #1091 | merged |
| DSP-01 | Approved; the send has not begun | API, all clients | `apps/api/src/job-flow.ts` | yes | automated check | #1080 | merged |
| DSP-02 | Sending (dispatching) | API, all clients | `apps/api/src/task-object.ts` | yes | automated check | #1080 | merged |
| DSP-03 | Sent: the provider accepted it | API, all clients | `apps/api/src/task-object.ts` | yes | automated check | #1080 | merged |
| DSP-04 | Did not send (refused before or by the provider) | API, all clients | `apps/api/src/broker-actions.ts` | yes | automated check | #1080 (Copy the text) | merged |
| DSP-05 | Not confirmed (the outcome is unknown) | API, all clients | `apps/api/src/task-object.ts` | partial | read from source | #1153 (ตรวจสอบสถานะ), #1105 (classification) | new |
| DSP-06 | A send left part way (orphaned dispatch) | API, all clients | `apps/api/src/task-object.ts` | yes | automated check | none | merged |
| DSP-07 | A new reply proposed after an unknown one (pilot) | API, operator console | `apps/api/src/pilot.ts` | no | read from source | #1153 | new |
| DSP-08 | Delivered and read, per recipient | desktop | `apps/desktop/src/runtime/http/work.ts` | no | read from source | #1153 | new |
| DSP-09 | A Linear issue the API cannot confirm was made | API, desktop | `apps/api/src/broker-actions.ts` | no | read from source | #1105 | new |
| DSP-10 | The content or the grant changed after the yes | API, all clients | `apps/api/src/task-object.ts` | yes | automated check | none | merged |
| RES-01 | A result kept privately, once per attempt | API, desktop | `apps/api/src/made-store.ts` | yes | automated check | #1125 | merged |
| RES-02 | Versions of a result, and the accepted one | all | `apps/api/src/made-store.ts` | no | read from source | #1158 | new |
| RES-03 | Publishing a result as a link | desktop, API | `apps/desktop/src/runtime/artifactAsks.ts` | yes | automated check | #1132 | merged |
| RES-04 | Accepting a draft without publishing it | all | `apps/desktop/src/runtime/artifactAsks.ts` | no | read from source | #1154 | new |
| RES-05 | A plan approved at its revision | desktop | `packages/agent-events/src/requests.ts` | yes | automated check | #1156 | merged |
| RES-06 | Permission to read one folder for one job | desktop | `packages/agent-events/src/requests.ts` | no | read from source | #1161 | new |
| CODE-01 | Local tests for the lane's current code | desktop | `apps/desktop/src/code/lane.ts` | yes | automated check | #1116 (gap G-23) | merged |
| CODE-02 | Remote checks (CI) beside the local run | desktop | `apps/desktop/src/code/LaneRowLine.tsx` | partial | read from source | #1116 | new |
| CODE-03 | A merge asked for a head commit | desktop | `apps/desktop/src-tauri/src/review.rs` | yes | automated check | #1116 | merged |
| CODE-04 | Review freshness under the owner's mark | desktop | `apps/desktop/src-tauri/src/review.rs` | yes | automated check | #1116 | merged |
| CODE-05 | An owner's preview in the Simple view | desktop | `apps/desktop/src/code/viewChoice.ts` | no | read from source | #1089 | new |
| DEP-01 | Deployed (live) | desktop | `apps/desktop/src/code/ownerButton.tsx` | no | read from source | #1116 | new |
| DEP-02 | A command that deploys asks first | desktop | `apps/desktop/src/code/command/deploy.ts` | yes | automated check | none | merged |
| UI-01 | Settings closed: where the keyboard goes | desktop | `apps/desktop/src/settings/window/SettingsWindow.tsx` | yes | automated check | #1115 | merged |
| UI-02 | Settings closed by a press outside: the keyboard is lost | desktop | `apps/desktop/src/settings/window/SettingsWindow.tsx` | no | automated check | #1115 (safe dismissal) | new |

### The table's columns

| Column | What it holds |
| --- | --- |
| `id` | The row's id: its group and a number |
| `group` | mode, provider, workspace, jobs, approval, dispatch, result, code, deployment or ui |
| `state` | The state, in words |
| `clients` | Where it shows: desktop, phone, web, link page (a web page opened from LINE or mail), API |
| `owner` | The one file that decides the state |
| `source`, `symbol` | Where it is decided, as `path:line` or `path:start-end`, and a word that is in that range |
| `signal` | The authoritative signal, or "none at base" |
| `preconditions` | What must hold for the state |
| `permitted`, `blocked` | What a person may do in it, and what is refused; "(intended)" marks a rule the code does not keep yet |
| `copy_en`, `copy_th` | Proposed words; final Thai is #1009's and the owner's |
| `copy_origin` | Where each string comes from: `words.html` (the term list of record), `path:line` (the app's words today), or "proposed for #1009" |
| `fallback` | What happens when the signal is missing |
| `fixture` | Tests as `path::title`, separated by ` ;; `, or a synthetic fixture's path |
| `fixture_proves` | yes, partial or no: whether a named test proves the row's rule |
| `label` | automated check, read from source or not measured |
| `evidence` | The lines and runs behind the row, and where its tests ran when that was not the client itself: in jsdom, in workerd, or against a stand-in API or provider |
| `issue` | The issue or plan row that owns the state, or "owner" for a call left to the owner |
| `status` | merged, in progress, blocked, new or unknown |

### What the table leaves out

The first-run prompts have no row: the optional setup skipped or finished
(`apps/desktop/src/state/createStore.ts:320`), the first chat's question after a skipped setup
(`apps/desktop/src/pages/HomePage.tsx:197`), and the ChatGPT offer, shown or dismissed
(`apps/desktop/src/chatgpt/offer.ts:59-62`). They are outside #1108's four subjects (provider, approval, result and
review evidence), and #1110 owns them, so its helper will not find them here. PROV-01 and PROV-02 cover only which road
answers a chat, and what happens when none is ready.

## Signals across clients

How each kind of signal trouble shows on each client, by row. The phone is the web's mobile shell and the phone app,
which share `packages/mobile-ui`; neither was run on a device.

| Signal | Desktop | Phone and web | Web link page |
| --- | --- | --- | --- |
| Missing | Signed out, the asks already listed stay, and an answer to one is refused as signed out (MODE-03, gap G-25); opened with no read, Needs you says nothing waits (JOB-02, gap G-01) | Nothing needs you only after every workspace was read (JOB-03) | A link that does not work claims nothing about what was sent |
| Delayed | No reply to an answer: it checks, and sends nothing again (APR-09); no Sending words (DSP-02) | Approved and being sent, kept until the send settles (DSP-01) | Polls every 2 seconds while sending (DSP-02) |
| Offline | The kept read, under 7 days, with no answers (MODE-04, APR-08) | Greyed cards with their time, no answers (MODE-08) | Both answers off until back (MODE-09) |
| Denied | Consent and switches are refused before anything is recorded (APR-11); not permitted leaves the ask open and writes the attempt to the audit log (APR-06) | The same, by the same route | The same; asks for consent when it is missing |
| Revoked | A changed grant refuses the send (DSP-10); a removed member's asks stay open (WS-04, a gap) | A removed workspace's approvals are dropped (WS-03) | Not measured |
| Expired | Expired at a time (APR-04) | The same | An expired link says so and claims nothing; its words say 24 hours where the mailed link lasts 1 (#1086) |
| Superseded | Withdrawn, or its work ended (APR-05); a revised ask is a new card (APR-03) | The same | The same |
| Partial | No partial read state (JOB-02) | A read that is not whole never says nothing waits (JOB-03) | Not measured |
| Conflicting | First answer wins; the late card says Answered elsewhere, naming neither who nor where (APR-02, gap G-19). Settings' road and Connected's road differ (PROV-03) | First answer wins; the card names who answered and when, and after an approval says nothing was sent twice (APR-02) | Names a helper who answered first, else only when; after an approval, says nothing was sent twice |

The rows' tests are named in `states.csv`. The link page's cells come from `apps/web/test/ApprovePage.test.tsx`, which
passed ("Checks").

## One surface, three presentations

Needs you and its ask cards, when signed out, in sample work (Practice) and connected. Read from source; the rows name
the tests that passed.

| Presentation | Desktop | Phone and web |
| --- | --- | --- |
| Signed out | The runtime forgets the shop, but the asks already listed stay in Needs you with their buttons on, and an answer to one is refused as signed out (MODE-03, gap G-25); opened signed out, Needs you draws "Nothing needs you" (JOB-02) | Signing in; private approvals cleared at once (MODE-07) |
| Sample work | Seeded sample asks on the in-process runtime, answered in memory; after an approved reply it says the reply was sent, though it reached no one (MODE-01, gap G-24) | A build with no API origin: sample workspaces, and "Approved. Practice sends nothing." (MODE-06) |
| Connected | Live asks; an answer is "Approved" only once the API says so (APR-01) | Live asks per workspace; "Approved and sent." only when the send is confirmed (DSP-03) |
| Connected, offline | The kept read with its time; "Connect to answer this" (MODE-04) | Greyed cards with their time and no answers (MODE-08) |

Three differences mislead. Signed out, the desktop keeps listing the asks it had read as if they still waited, where
the web clears its private approvals at once (gap G-25). Opened with nothing read, the desktop's Needs you
says nothing waits, where the web's says why it cannot tell (gap G-01). In sample work, the desktop says a reply was
sent, where the phone and the web say Practice sends nothing (gap G-24).

## The Settings window

Where the keyboard goes when Settings closes, in both themes, by each way out. Automated check:
[`checks/settings-focus.spec.mjs`](checks/settings-focus.spec.mjs), run through the desktop's own Playwright
configuration ([`checks/playwright.config.mjs`](checks/playwright.config.mjs)) against the browser build of the desktop
and its mock bridge, in Playwright 1.65.1's Chromium at 1280 by 820.

```sh
MANUT_PORT=5471 MANUT_MOCK_PORT=5472 \
  apps/desktop/node_modules/.bin/playwright test -c docs/ux/m0/1108/checks/playwright.config.mjs --reporter=list
```

| Theme | Way out | Keyboard after | Theme kept | Result |
| --- | --- | --- | --- | --- |
| light | Esc | the person's name | yes | PASS |
| light | the close button | the person's name | yes | PASS |
| light | a press outside | the page's body | yes | FAIL |
| light | ⌘, | the person's name | yes | PASS |
| dark | Esc | the person's name | yes | PASS |
| dark | the close button | the person's name | yes | PASS |
| dark | a press outside | the page's body | yes | FAIL |
| dark | ⌘, | the person's name | yes | PASS |

Revision `7b3b0ee71`, 14 Dec 2026 at 20:02 UTC (03:02 on 15 Dec in Bangkok): 6 passed, 2 failed, exit 1. Two earlier
runs that day, at 16:58 and 20:01 UTC, gave the same 6 and 2; in those the theme was checked after the keyboard, so the
last run is the one that measured the theme on all eight. The dev server and the mock bridge stopped with the run.

Why a press outside loses the keyboard, read from source and not traced step by step: the dimmed back closes the window
on mousedown (`apps/desktop/src/settings/window/SettingsWindow.tsx:94`), the window's cleanup gives the keyboard to the
person's name (`apps/desktop/src/settings/window/SettingsWindow.tsx:42-50`), and the browser's own handling of that
mousedown then moves focus to the body. The unit test "closes on a press outside it, on the dimmed back, and not on a
press inside it" passes in jsdom, which moves no focus on a press. Not measured: the Tauri shell, whose web view is
WebKit; a screen reader; reduced motion. Gap G-02, row UI-02.

The existing browser spec `apps/desktop/e2e/settings-window.spec.ts` checks Esc in the default theme only.

## Reconciling the open issues and plan rows

Each issue the ticket names, and plan rows 359 to 374 and 221l, against the inspected revision. Read from source; the
open pull requests and branches were read from GitHub on 14 Dec 2026.

| Issue | Plan row | Still a gap at `7b3b0ee71`? | Evidence | Work in flight |
| --- | --- | --- | --- | --- |
| #1078 | 361 | Yes: drafts are kept by the member's name | `apps/desktop/src/app/drafts.ts:10`, `apps/desktop/src/chat/parts/Timeline.tsx:331` | PR #1096, draft, `fix/drafts-by-workspace` |
| #1079 | 362 | Yes: Nothing needs you after a failed read; after a sign-out, the asks already listed stay (gap G-25) | `apps/desktop/src/pages/NeedsPage.tsx:158`, `apps/desktop/src/runtime/http/host.ts:478-499` | The plan says started on `fix/needs-you-states`; no such branch or pull request on GitHub, so unknown |
| #1080 | 363 | Yes: no Sending words; Answered elsewhere names no place; the card names neither member nor recipient | `apps/desktop/src/i18n/en/card.ts:52`, `apps/desktop/src/runtime/http/view.ts:233`, `apps/desktop/src/remote/fromStore.ts:117` | None |
| #1081 | 364 | Yes: a kept memory is checked for length, not for a secret | `packages/shop-memory/src/index.ts:5`, `packages/shop-memory/src/index.ts:130-135` | PR #1168, draft, `fix/memory-no-secrets` |
| #1084 | 367 | Yes: the pane's diff has no M, A and D column, and the activity's mark is hidden from screen readers | `apps/desktop/src/code/PaneDiff.tsx`, `apps/desktop/src/chat/activity/Work.tsx:55-57` | The plan says started on `feat/diff-file-column`; no such branch or pull request on GitHub, so unknown |
| #1086 | 369 | Yes: 24 hours and "The Manut AI team asked" where the mailed link lasts an hour and the owner asked; LINE's notice names the customer | `apps/web/src/delete/strings.ts:93`, `apps/web/src/delete/strings.ts:127`, `apps/web/src/delete/strings.ts:136`, `apps/api/src/workspace-settings.ts:38`, `apps/api/src/owner-line-messages.ts:113` | None |
| #1089 | 372 | Yes: the preview is drawn in the developer's view only | `apps/desktop/src/code/viewChoice.ts:12`, `apps/desktop/src/code/ownerLane.tsx:40-47` | None |
| #1090 | 373 | Yes: removal leaves the member's asks open | `apps/api/src/routine-store.ts:780-801` | None |
| #1103 | 221l | Yes: a kept lane's running turn has no turn number to stop it by | `docs/decisions/221k-window-helper-turns.md:6`, `apps/desktop/src/windows/protocol.ts:225` | None |
| #1105 | 360b | Yes: an unknown send reads as failed on the job; a Linear answer without an issue settles failed | `apps/desktop/src/runtime/http/work.ts:26`, `apps/desktop/src/runtime/http/work.ts:35-42`, `apps/api/src/broker-actions.ts:106-107` | None |
| #1076 | 359 | No: done, merged 11 Dec (#1097) | `docs/plan.md:767` | Closed |
| #1077 | 360 | No: done, merged 11 Dec (#1093); what it left is #1105 | `docs/plan.md:769` | Closed |
| #1082 | 365 | Partly checked: "{sent} of {total} sent" exists for Pause everyone only; the routine's runs were not checked | `apps/desktop/src/i18n/en/pause.ts:9` | None |
| #1083 | 366 | Yes: Rename is drawn and cannot be pressed | `apps/desktop/src/sidebar/RowMenu.tsx:13-14` | None |
| #1085 | 368 | Yes, as far as read: a chat is removed through one question, with no Undo | `apps/desktop/src/sidebar/RowMenu.tsx:13` | None |
| #1087 | 370 | Yes, as far as read: no "Sign out, or Stay" words in the desktop's dictionary | `apps/desktop/src/i18n/en/rt.ts:25` | None |
| #1088 | 371 | Yes, as far as read: no "Couldn't open" words for a workspace | `apps/desktop/src/i18n/en/cn.ts:8` (a terminal's, not a workspace's) | None |
| #1091 | 374 | Yes: a night window crossing midnight has no length limit | `packages/approval-core/src/allowance.ts:88-93` | None |

The redesign audit's items for these rows are in `docs/decisions/2026-12-10-redesign-audit.md`; its owner-left calls
(line 15) are the two blocked rows here, APR-08 and APR-12.

## Words

The term list of record is `docs/design/redesign/flows/words.html`. Where a row's words come from it, `copy_origin`
says `words.html` and the checker found both strings as its cells. The PRD (#1165) proposes terms the list does not
have yet, shown here beside it as proposals: ตรวจข้อความ (review the message), ตรวจผู้รับก่อนส่ง (check the
recipient before sending), ยืนยันแบบสองขั้น (two-step confirmation) and ตรวจสอบสถานะ (check the status, for an
unknown send). The desktop has no Thai dictionary at the inspected revision (`apps/desktop/src/i18n/` holds en, ja,
ko and zh), so every Thai string for the desktop is a proposal for #1009. Two terms of the list describe behaviour the
code refuses: "Will send when you’re back" and "Offline. Messages will send when you’re back." (gap G-04, an owner
call).

## Acceptance map

| #1108 asks | Where it is answered |
| --- | --- |
| Each state has a source of truth, allowed actions, user-facing copy and a fixture | `states.csv`: `owner`, `source`, `symbol`, `signal`, `permitted`, `blocked`, `copy_en`, `copy_th`, `fixture`; `check.mjs` holds each to the inspected revision |
| Missing, delayed, expired, superseded and conflicting evidence across clients | "Signals across clients"; the rows each cell names |
| Compare the signed-out, sample and connected presentations | "One surface, three presentations" |
| Reconcile open issues against the latest alpha; attach only verified gaps | "Reconciling the open issues and plan rows"; `gaps.md` lists only verified gaps, each with its owner, for the lead to attach |
| Attach the checklist or decision table and link the inspected revision | `states.csv` and this summary; the revision is linked at the top |
| Mark missing evidence explicitly | Each row's `label`; "Evidence gaps" below; "none at base" in a row's `signal` |
| Check the Settings overlay after dismissal in both themes | "The Settings window", rows UI-01 and UI-02 |
| Every row has one owner, one authoritative source and a test fixture | `check.mjs` refuses a row without one owner path, a source range holding its symbol, or a fixture; 13 rows have only a synthetic fixture, and the 15 rows no test proves say so with `fixture_proves` no |
| Mark merged, in progress, blocked or new | `status`, plus unknown for JOB-02, whose branch could not be found |
| A missing signal cannot produce a positive claim | Rows whose signal is "none at base" are new, in progress or unknown, and `check.mjs` refuses one as merged; gaps G-01, G-05, G-08, G-09, G-23, G-24 and G-25 are where the code itself claims more than its signal says |
| The settlement path through approval-core, persistence and dispatch | "The one settlement path" |
| The five questions in the brief | "Five questions, answered from the code" |

## Evidence gaps

- The Tauri shell was not run: the Settings check ran in Chromium against the browser build. WebKit's handling of a
  press outside is not measured.
- The phone app was not run on a device or a simulator; the phone's rows rest on `packages/mobile-ui` and its tests.
- No real LINE, Linear or other provider was called: dispatch rows rest on the API's tests in workerd with stubbed
  providers.
- The Rust tests the code rows cite were not run here (the brief allows no Rust build); CI ran them on the inspected
  revision ("Checks").
- Thai words are proposals; none was reviewed by the owner.
- Rows 365, 368, 370 and 371 were read only as far as the table says.

## Open questions

For the owner:

1. Answering offline (APR-08, G-04): no client queues an answer. The desktop refuses one from a kept read, the phone
   and the web never make a kept ask answerable, and a link page turns both answers off until it is back (rows APR-08,
   MODE-08 and MODE-09), as the decision of 24 Nov 2026 says (`docs/decisions/archive.md:958`); the flow spec and the
   term list draw a queue
   (`docs/design/redesign/flows/approvals.md:23`, `docs/design/redesign/flows/approvals.md:68`,
   `docs/design/redesign/flows/approvals.md:114`). #1153 rules a queue out.
2. A helper approving a send or a post (APR-12): approval-core allows a helper messages and replies only; the redesign
   README suggests more (`docs/design/redesign/README.md:76`).
3. The road Connected's chat takes (PROV-03): #1002.
4. Manut AI's free allowance as a chat road (PROV-01). The hosted Buddy (`apps/desktop/src/runtime/hosted.ts:223`) and
   the chooser's branch for it (`apps/desktop/src/runtime/ownKey.ts:321-327`) are built and tested, but no runtime takes
   that road. Practice, the only runtime that constructs the chooser, hands it no hosted Buddy and a read that always
   says off (`apps/desktop/src/runtime/mock/host.ts:2553-2557`), and Connected's chat does not use the chooser
   (PROV-03). It is not a gap, because nothing says otherwise: Settings shows the allowance as Coming soon, and
   Automatic's hint names only a kept key and a coding agent (`apps/desktop/src/settings/BuddyAiPage.tsx:132-140`,
   `apps/desktop/src/i18n/en/bai.ts:7`). If the backend said it was on, Connected's Settings would offer the allowance
   and show its use (`apps/desktop/src/settings/BuddyAiPage.tsx:107-112`,
   `apps/desktop/src/settings/BuddyAiPage.tsx:123-131`) while the chat kept its own road (G-17). Whether Connected's
   chat should take it is the owner's call in #1002 (`docs/buddy-ai.md:108-111`), and `docs/buddy-ai.md:120-124` keeps
   it off until the owner sets its size and prices.

For the lead:

1. G-02, the Settings window's press outside, fits #1115's "safe dismissal"; it may be small enough for an item of its
   own.
2. G-05 (words that promise a check no code makes) and G-06 (a new reply after an unknown one) sit under #1153, with
   #1105 owning how an unknown is classed.
3. For #1107 and #1109: a journey step that shows an ask, a send or a review can take its state and words from the row
   ids here; the UI kit's status control would need the states of DSP-01 to DSP-06 kept apart, and an offline,
   read-only state for a card.

## Checks

The TypeScript tests and the Settings window's check ran in this item's worktree at `7b3b0ee71`, with this item's files
added, on 14 and 15 Dec 2026 (Bangkok). The checker, its tests, the lint and the pre-push rules last ran on 15 Dec 2026
at this branch's head, after alpha was merged into it: the checker reads each cited file that is not this item's at
`7b3b0ee71` through git, so the merge does not change what it checks. The CI results are CI run 49328941810's, on the
inspected revision. None of this item's checks is in CI's default run, as the brief asks.

| Check | Result |
| --- | --- |
| The paths, lines, links, fixtures, quoted words and tables in this item, and the README's summary, within "Limits of the checks" (`check.mjs`) | PASS |
| The checker's own tests (`check.test.mjs`) | PASS: 29 of 29, and with any of 15 rules taken out, its test fails |
| The Settings window, in both themes, by four ways out | FAIL: 6 passed and 2 failed. The failure is the finding (row UI-02, gap G-02), not a fault in the check |
| The TypeScript tests the rows cite, in six runs | PASS: 795 tests in 31 files |
| The desktop's own Settings spec | SKIPPED here, as CI ran it on the inspected revision: PASS in Desktop Playwright shard 6 of 8 |
| The Rust tests the rows cite | SKIPPED here, as the brief allows no Rust build: PASS in CI's Desktop Rust jobs on macOS and Linux |
| The type check | SKIPPED: this item adds no TypeScript file and changes none |
| Lint: `pnpm lint`, and oxlint on this folder | PASS: both exit 0 |
| Whitespace: `git diff --cached --check` | PASS: exit 0 |
| CodeRabbit's pre-push rules: `cr-prepush.py` | PASS: clean |

### The checker

It needs `pnpm install`, for the Markdown parser it borrows from the desktop, and the inspected revision in the local
clone.

```sh
node docs/ux/m0/1108/check.mjs
```

```text
PASS rows: 58 rows: 58 sources with their symbol in range, 82 tests found by their declaration, 18 synthetic fixtures, 74 strings found where cited
PASS paths: 744 cited paths and lines resolve at 7b3b0ee71 or in this item
PASS links: 11 links resolve: GitHub links at 7b3b0ee71 or this item's branch, and relative links to files that exist
PASS tables: 175 Markdown table rows parse, each with its header's cell count
PASS summary: README's summary lists 58 rows, each column as states.csv has it
all checks passed against 7b3b0ee71f3c14c26f3da0b813add099923a7df3
```

### The checker's tests

```sh
node --test docs/ux/m0/1108/check.test.mjs
```

29 tests, 29 passed, 0 failed. On 15 Dec 2026, eleven of them were written or extended before their rule, and each
failed first for the reason it names: a fixture's empty title, a title found only as a declaration, a title in a
comment or a skipped test, line 0 and a range that runs backwards, code blocks taken from the parser, a fence that
never closes, a directory at the inspected revision, a relative link, a merged row with no signal, and the summary's
columns (two tests). Then 15 rules were taken out of `check.mjs` one at a time: a line that starts with a pipe in no
table, the cell counts, a file over the size limit, a clone without the inspected revision, a directory at the
revision, an empty test title, a test inside a skipped describe, a fence that never closes, an unclosed block's last
line, line 0, a range that runs backwards, a relative link to a missing file, a merged row with no signal, the
summary's columns other than the status, and a summary table with no Status. Each time, that rule's test was the one
that failed (28 passed, 1 failed). With `check.mjs` restored, all 29 passed.

### Limits of the checks

What `check.mjs` holds, and what it leaves to a reader:

- **Paths and lines.** It reads a path that starts with `apps/`, `packages/`, `docs/`, `.claude/` or `.github/`, with
  the line or range written right after it, and checks that the file exists and that the lines are inside it, counted
  from 1 and running forwards. It does not read a bare file name (`roles.ts`), or a line written without its path
  (`:68` after `approvals.md:23`). It checks that a cited line exists, not that it says what the sentence says, except
  a row's `symbol`, which must be inside its `source` range, and a row's quoted words.
- **Fixtures.** A test a fixture names must be declared once by that title: as the first argument of `it(`, `test(`,
  `describe(` or `test.describe(`, a string or a template with nothing inserted, found by rolldown's parser, which the
  desktop's vite depends on; or in Rust, a function whose attribute lines just above it hold `#[test]` and no
  `#[ignore]`. A title in a comment, inside a longer title, in a skipped or todo test, inside a skipped `describe`, or
  declared twice is refused, and so is a file the parser cannot read. A Rust test inside a block comment would still be
  read. Whether a test passed is not the checker's to say: "Checks" gives each run.
- **Why a declaration, not a search for the words.** A plain search finds a title in a comment, in a longer title and
  in a test that never runs, so a fixture could name a test that is not one. Every title the table cites is declared in
  one of the forms above, and the parser was already installed, so no package is added.
- **Words.** A row's quoted words are found where its `copy_origin` says. Words quoted in this README or in `gaps.md`
  are not checked.
- **Ids and issues.** The README's summary is held to the table, column by column. A row id, a gap id or an issue
  number written in prose is not checked.
- **Links.** A GitHub link must name `7b3b0ee71` or this item's branch, and a relative link a file or folder that
  exists. A link to another site or to a heading is not followed.
- **Markdown.** Code blocks and tables are read by the Markdown parser, so a fence of tildes, a longer fence and an
  indented block are all code, and a fence that never closes fails.

### The Settings window

The command and the eight results are in "The Settings window" above.

### The cited TypeScript tests

Each ran from its package's folder:

```sh
# packages/approval-core: 4 files, 105 tests, PASS; then 1 file, 29 tests, PASS
pnpm exec vitest run test/rules.test.ts test/in-memory-store.test.ts test/cases.test.ts test/wire.test.ts
pnpm exec vitest run test/allowance.test.ts
# packages/mobile-ui: 1 file, 25 tests, PASS
pnpm exec vitest run test/offline.test.tsx
# apps/desktop: 14 files, 370 tests, PASS
pnpm exec vitest run src/runtime/runtime.test.ts src/runtime/http/offline.test.ts src/runtime/http/cache.test.ts \
  src/runtime/http/shop.test.ts src/runtime/http/answering.test.ts src/runtime/http/decided.test.ts \
  src/runtime/http/mission.test.ts src/runtime/ownKey.test.ts src/runtime/artifactAsks.test.ts \
  src/pages/menuPages.test.tsx src/code/lane.test.ts src/code/LaneRowLine.test.tsx src/code/command.test.ts \
  src/settings/window/SettingsWindow.test.tsx
# apps/web: 4 files, 96 tests, PASS
pnpm exec vitest run test/OwnerApp.test.tsx test/OwnerAppStaleAnswer.test.tsx test/appNeeds.test.ts test/ApprovePage.test.tsx
# apps/api, in workerd: 7 files, 170 tests, PASS
pnpm exec vitest run test/session-decisions.test.ts test/task-actions.test.ts test/line-connector.test.ts \
  test/approvals-route.test.ts test/pilot.test.ts test/made.test.ts test/artifact-links.test.ts
```

Every test file a row cites ran in these, except three. `packages/approval-core/test/store-contract.ts` is a suite with
no runner of its own, and `packages/approval-core/test/in-memory-store.test.ts` and
`packages/approval-core/test/cases.test.ts` run it. `apps/desktop/e2e/settings-window.spec.ts` and the Rust tests ran
in CI (below). `apps/desktop/src/runtime/http/decided.test.ts` and `apps/api/test/approvals-route.test.ts` ran as well,
though no row cites them.

### From CI: the Rust tests and the desktop's Settings spec

```sh
gh run view 49328941810 --job 151793109230 --log   # Desktop Rust (macOS, 2 of 2): success
gh run view 49328941810 --job 151793109168 --log   # Desktop Rust (Linux): success
gh run view 49328941810 --job 151793109722 --log   # Desktop Playwright (shard 6 of 8): success
```

Both Rust logs hold these two lines:

```text
test review::tests::a_pull_request_that_changed_since_the_ask_is_not_merged ... ok
test review::tests::under_the_mark_the_ask_and_the_yes_are_bound_to_the_mark_s_head_and_update_time ... ok
```

The Playwright shard's log holds this line, in a shard where 272 tests passed and 25 were skipped:

```text
✓  179 e2e/settings-window.spec.ts:25:1 › opens over the chat, which stays drawn behind it, and closes on Esc with the keyboard on the person's name (3.0s)
```

### Lint, whitespace and the pre-push rules

```sh
pnpm lint                                                         # exit 0
pnpm exec oxlint --format json docs/ux/m0/1108                    # exit 0: 4 files, 155 rules, no diagnostics
git diff --cached --check                                         # exit 0
python3 .claude/skills/coderabbit-standard/scripts/cr-prepush.py  # cr-prepush: clean
```

`pnpm lint` reads the apps' and packages' sources, which leave this folder out, so oxlint was also run on this folder.
The type check was not run, as this item adds no TypeScript file and changes none.
