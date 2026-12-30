# Connected's writes that answer "not yet" (item 238)

The design for row 238 of `docs/plan.md` (issue #218), from item 220's coverage audit (`docs/desktop-coverage.md`), written
3 Dec 2026. It was written as a design only, and the rows at the end are the order to build it in, one slice each. A slice's
section says when it was built: slice 1, answering Buddy's first-week questions, was (item 238a, 3 Dec 2026); the others are not
built yet.

On Connected (the owner's real shop through `apps/api`), the desktop's runtime answers these writes with `not_yet`, the
words "Not yet: Connected mode answers approvals, looks after what your team knows and its routines, and manages
Connections and People for now", and sends nothing (`src/runtime/http/host.ts:1417-1421`, `:1453-1454`, `:1456`, `:1459`;
`docs/runtime-adapter.md:166`, `:537`). A path that starts with `src/` is the desktop's, under `apps/desktop/`; `host.ts`
alone is that runtime's host, and `mock/host.ts` Practice's (`src/runtime/mock/host.ts`).

| Op | What the person pressed |
| --- | --- |
| `clarify.respond` | answered a question card (built: item 238a, below) |
| `automations.add`, `automations.remove` | New, or Delete, on the Automations page |
| `chat.attach` | + › Files in a chat box (text files built: item 238d, below) |
| `chat.interrupt` | Stop |
| `chat.steer` | Steer, on a message held while a turn runs |
| `bots.rename`, `bots.set_avatar` | a member's name or picture in Settings |
| `chat.set_model` | a model in the chat box's menu |

The other writes that answer `not_yet` there (`agent.set`, `folder.*`, `plugins.*`, `peers.*`, `accounts.*`,
`bots.restart`) belong to a runtime on this computer, which Connected does not have, and stay as they are ("What stays not
yet", below).

## What every one of them keeps

- **One method, one path.** Each write is one method of `HttpHost` that every screen reaches, built as the team's writes
  are (`change`, `host.ts:1127`): sent with the owner session of the shop the op names (the shop its list was read for,
  never the one the switcher shows by then), the shop read again whatever came back, a refusal said in words, and a change
  that got no answer never sent again ("No reply from the API. Checking whether it changed."). While only a kept read is
  shown, every one answers `offline`, as every write does now. An op leaves the "not yet" list (`WRITE_OPS`,
  `src/runtime/http/testkit.ts:22-66`) only in the slice whose tests pin exactly what it sends, and Practice answers every
  new op too, since both hosts' handlers are typed against every op of the protocol (`host.ts:126-127`,
  `mock/host.ts:87`).
- **The owner's only.** Every route below answers a helper's session 403 `owner_only` and a person's own sign-in, which is
  no shop, 404 `not_found`, as the routines and the chat do (`docs/pilot-api.md`, "Routines" and "Chat"). The desktop
  refuses a shop the person helps at first, with nothing sent (`rt.ownerOnly`).
- **Approvals settle once.** None of these writes sends, posts or pays. The one that deletes (removing a schedule) takes
  approval-core's `command` through the same three server steps a conversation, a link and a fact take. The one that can
  close requests (stopping a job) closes them only by approval-core's own rule for a request whose attempt ended, and decides
  none. Nothing here decides a request: that stays the decide route's alone (`docs/runtime-adapter.md`, "Answering
  approvals").
- **The shop's money.** Each write that calls a model calls it through the model gateway, held against the shop's monthly
  cap before it is made (`docs/model-gateway.md`), as every call is.

## The writes, in the order an owner meets them

| | Write | Route | Approval |
| --- | --- | --- | --- |
| 1 | Answer a question Buddy asks | new: `POST /v1/questions/answer`; the questions in `GET /v1/routines` | none: the owner's own fact, answered once |
| 2 | Add or remove a schedule | `POST /v1/routines` (built); removal: new `/v1/routines/removal`, `/removal/decision`, then `/v1/routines/remove` with the approval | removal: `command`; making one: none |
| 3 | Attach a file | `POST /v1/chat/messages` with a new `file` field | none: the owner's own words to Buddy, who only talks |
| 4 | Stop a running job | new: `POST /v1/jobs/stop` | none: it ends work, and the requests it leaves close by approval-core's own rule |
| 5 | Steer a job | new: `POST /v1/jobs/redo` | none: it only drafts, and what would leave the app still asks |
| 6 | Rename a member or change its face | new: `POST /v1/team/name`, `POST /v1/team/face`, `GET /v1/team/face` | none: it changes only how the owner's app draws the team |
| 7 | Change Buddy's model | new: `GET /v1/chat/model`, `POST /v1/chat/model` | none, but the owner decides first whether a shop may pick a dearer model |

The order is the owner's week: the first thing the team does with a new shop is ask its owner the template's first-week
questions; the Automations page lists the template's routines from the first day; the owner talks to Buddy every day; a
member's job runs once a routine is on, for a few seconds; a draft they want different comes after that; the team's names
and faces, and Buddy's model, are settings an owner may never touch.

### 1. Answer a question Buddy asks (`clarify.respond`)

- **Where the owner meets it.** A shop made from a template keeps the template's first-week questions, `q1` onwards, "for
  Buddy to ask the owner" (`docs/pilot-api.md`, "Shop templates"). Today only the operator relays an answer
  (`POST /v1/admin/questions/answer`, `apps/api/src/routines.ts:298`), so the owner's app never shows them. No other question
  reaches Connected: Buddy's chat only talks (`docs/pilot-api.md`, "Chat"), and a worker asks only for an exact action,
  through approval-core (`ask`, `apps/api/src/job-flow.ts:145`), never a question in words.
- **The API, new.** The owner session's twin of the operator's routes, as `/v1/routines` is of `/v1/admin/routines`:
  - `GET /v1/routines`, which the desktop already reads each minute for a shop the person owns, also answers
    `questions: { id, text }[]`, the questions not answered yet, in their order. No new read.
  - `POST /v1/questions/answer` with exactly `{ questionId, text }` answers `{ question, fact }`, through the operator's own
    `answerQuestion`: memory's `remember`, the fact confirmed at once with the owner as its source, and the question keeping
    the fact's id, in one transaction. Its refusals are that route's (400 `invalid_text`, blank or over 280 characters; 400
    `looks_like_password`, `looks_like_card_number` or `looks_like_id_number`, words memory makes no new fact of since item
    364, while a fact kept before then with such words stays, used if it was confirmed, until the owner corrects or forgets it; 404
    `not_found`; 409 `already_answered`; 409 `already_known` or `full`, memory's own) and every owner route's (401
    `unauthorized`, `unlinked` or `removed`; 403 `owner_only`; 404 `not_found` for a person's own sign-in; 400
    `invalid_request` for a body that names a `tenant`). The log has `memory.remembered` and `question.answered` by the
    owner's account, never the words.
- **Approval: none.** An answer is the owner's own words becoming the owner's own fact, which `memory.remember` already does
  from the owner's session without one (`docs/runtime-adapter.md:160`); it sends, posts, pays and deletes nothing. It settles
  once by the question's own rule: a question is answered once (409 `already_answered`), and changed after that only as a
  correction of its fact in Customize › Memory.
- **What the owner sees.** Each question waiting is a question card in Buddy's main chat (`clarify.request`, its id naming
  its shop and question), sent again when the chat opens, as the asks are. Send goes with the owner session of the
  question's own shop, whichever shop the switcher shows. While it is on its way the card's buttons wait, and it is marked
  answered only after a 200, as an ask is. `already_answered` closes it ("Already answered"); `already_known` ("The team
  already knows exactly this"), `full` ("The team already knows 200 facts: forget one in Customize › Memory first"),
  `invalid_text` and the `looks_like_*` of item 364 (memory's own words) leave it open with those words; no answer says "No reply from the API. Checking whether your answer
  arrived", and the read that follows says. A question answered elsewhere (the operator's relay, another device) is gone from
  the next read, and its card closes. Questions are not kept for offline: none has a deadline, and nothing offline could
  answer one.
- **Practice instead.** The demo's `/clarify` and `/interview` ask scripted questions in Buddy's chat, and the questions
  Buddy's coding agent asks come back the same way (`mock/host.ts:967`, and `answerAgent` from `:338`). The sample shop has no first-week questions, and Practice does not change.
- **Built (item 238a, 3 Dec 2026).** The API half is `apps/api/src/routines.ts` (the questions in an owner session's `GET
  /v1/routines`, and `POST /v1/questions/answer` through the operator's own `answerQuestion`, with the workerd tests in
  `apps/api/test/owner-questions.test.ts`), the desktop's is `src/runtime/http/questions.ts` with `answerQuestion` in `host.ts`
  (`docs/runtime-adapter.md`, "Buddy's first-week questions"), and the routes are in `docs/pilot-api.md`. Where the build differs
  from what is written above, each choice is a row in `docs/decisions/238a-connected-questions.md`:
  - `clarify.request` has no shop field, so a person in more than one shop reads whose question it is in the question's own words
    ("For Baan Mali: ..."), not in a new field of the protocol, the reducer and the card, which other rows are changing. The words
    follow the number of shops: a question still waiting is told again when a second shop joins or only one is left, and its open card
    takes the new words, so no card names a shop beside cards that do not.
  - `already_answered` is said "Already answered." in the refusal, and the card closes as answered elsewhere (`prompt.expired`,
    `resolved`), the words the card already has for an ask decided elsewhere.
  - `full` says where to Forget a fact ("Forget one in Customize › Memory and routines first"), since the card is in Buddy's chat
    and not on the Memory page, and its count is the package's own limit.
  - While only a kept read is shown an answer is refused `offline` in the words an ask is, "Connect to answer this", since it too
    needs the live shop to settle once.

### 2. Add or remove a schedule (`automations.add`, `automations.remove`)

- **Where the owner meets it.** The Automations page is the one page Connected's capability shows (`automations`,
  `docs/runtime-adapter.md:168`), and a template's routines are on it from the first day, paused. Pause and Resume work there
  (`switchAutomation`, `host.ts:1215`); before item 238c, New and Delete answered "not yet" (they are built now: see below), while Customize › Memory and routines makes and
  removes the same routines (`makeRoutine` and `removeRoutine`, `host.ts:1186` and `:1202`). The owner meets two pages that
  disagree.
- **Making one: no new route.** `POST /v1/routines` is the one way (`docs/pilot-api.md`, "Routines"), through `makeRoutine`.
  The Automations page's own form is Hermes' (a member, a name, a schedule in words, a prompt, and where to deliver it:
  `src/pages/Automations.tsx:424`), and none of it fits the API's routines, whose runs each do one member's fixed
  job and take no prompt. So on Connected the page's New draws Customize's routine form (`RoutineFormView`,
  `src/pages/CustomizePage.tsx:279`, which sends `routine.create`), and `automations.add` keeps answering `not_yet` to
  anything sent in Hermes' shape. A schedule of the shop's own that is no routine stays read only: the lifted schedule routes
  refuse a shop session on purpose, since a schedule that fires mints work (`docs/pilot-api.md:3048-3050`).
- **Removing one.** `automations.remove` finds the row's routine as `switchAutomation` does (the row's `job` is the
  routine's id and its `bot` the routine's member, at the shop viewed) and calls `removeRoutine`: one path for both pages.
- **Approval: `command`, for removing.** Removing deletes the routine, its runs and its clock (`docs/pilot-api.md:2621`).
  Before 238b it was `POST /v1/routines/remove` with exactly `{ routineId }` (now refused, see below), behind the page's question and no approval (item 172's
  audit, `docs/decisions/172-thread-removal-approval.md:30`; item 175 kept it so for its own scope, "keep revocations,
  outpost/vault/Google/phone removal and routine-off immediate", `docs/decisions/175-removals-approval.md`). Before a second
  page reaches it, it takes the three server steps a conversation, a link and a fact take (row 238b), through
  `apps/api/src/removal-approval.ts` with a `routine` kind:
  - `POST /v1/routines/removal` with exactly `{ routineId, name }`, the routine and the name the owner saw, opens an
    approval-core `command` (ten minutes, offering `remove` and `keep`) whose `detail` names the action
    (`routine.remove`), the shop, the routine's id and its name; nothing is removed.
  - `POST /v1/routines/removal/decision` with exactly `{ approval, seenRevision, approve }` settles the owner's press once.
  - `POST /v1/routines/remove` with exactly `{ routineId, approval }` consumes the yes in the transaction that removes the
    routine and its runs; its clock goes after, as now. `{ routineId }` alone is refused.

  A `command` is the owner's alone (`mayDecide`, `packages/approval-core/src/roles.ts`). Customize's Remove question and
  the Automations page's Delete question each stay the one place the owner decides: the destructive press settles yes and
  then consumes it, and Cancel, Escape or a press outside settle no, as 172 and 175 built for the others. The operator's
  `POST /v1/admin/routines/remove` stays as it is, as 175 kept the console's Forget. Pausing and resuming stay immediate: they
  narrow or restore, and delete nothing.
- **Approval for making one: none.** A run only drafts for the owner, and a routine that would reply, send, pay or delete
  must ask first (400 `must_ask_first`), so each of those still asks through approval-core when it runs.
- **What the owner sees.** As the team's writes do now: the routine listed or gone at once, then the read. A refusal in
  words (the routines' own: `full`, and the package's reasons for a routine that is wrong); no answer: "No reply from the
  API. Checking whether it changed." A removal's question behaves as a conversation's does: a transient failure keeps it
  open with its reason, and a lost answer to the last step reuses the same approval, never a new yes. If the read after that lost answer no longer lists the routine, it was removed: the
  held yes is dropped and the press says "not found", and the page takes the row away.
- **Practice instead.** `automations.add` and `automations.remove` answer "The demo runtime does not do this yet."
  (`mock/host.ts:1224-1227`), and its routines are made and removed in Customize, over the demo.
- **Built (item 238b, 4 Dec 2026): the removal approval.** The API half is `apps/api/src/routines.ts` (`ownerRemoval`, the exact
  fields of each step) and `routine-store.ts` (`removal`, one transaction per step with the live owner check), with the `routine`
  kind in `removal-approval.ts` and the workerd tests in `apps/api/test/routine-removal.test.ts`. The desktop half is the
  `routine.removal` and `routine.removalDecision` ops beside `routine.remove`, which now takes the settled yes, on the connected
  runtime (`src/runtime/http/host.ts`) and in Practice (`src/runtime/mock/host.ts`), driven from Customize's Remove question by
  the shared `RemovalIntent`. 
- **Built (item 238c, 4 Dec 2026): the Automations page on Connected.** `automations.remove` finds the row's routine
  (`routineOfRow`) and goes through `removeRoutine` with the `approval` its Delete question settled (`src/pages/automationRemoval.ts`,
  `Automations.tsx`); a row that is no routine (a schedule of the shop's own) is refused in words for pause, resume and remove
  (`rt.notRoutine`). New draws Customize's `RoutineFormView` and sends `routine.create`; `automations.add` still answers `not_yet`.
  The "Watch a channel" form is unchanged and still sends `automations.add`. Decisions: `docs/decisions/238c-automations-connected.md`.

### 3. Attach a file (`chat.attach`)

- **Where the owner meets it.** Buddy's chat box, + › Files, in the main chat and each conversation (`host.ts:1421`).
- **The API.** `POST /v1/chat/messages` refuses any key but `thread`, `text`, `note` and `sentOnFrom`, and the gateway's
  request is plain text (`apps/api/src/model-provider.ts:9`). New, for text files first: an optional `file`, exactly
  `{ name, text }`, one a message.
  - `name` is 1 to 120 characters on one line, as `sentOnFrom` is; `text` is 1 to 20,000 characters (code points). Anything
    else is refused 400 `invalid_file`, or `file_too_long` with `maxChars`, before anything is counted or called. A
    conversation keeps at most ten files (409 `files_full`).
  - Both body limits make room for it, since each is sized to today's fields at six bytes a character, as JSON may write
    one. The message route takes a limit of its own (`apps/api/src/chat.ts:192`, now the 64 KiB it shares with removing a
    thread, `:323`): 192 KiB, room for 8,000, 2,000, 120, 20,000 and 120 characters (181,440 bytes) with the rest. The
    shop's store takes 384 KiB for every write from the Worker (`apps/api/src/chat-store.ts:78`, 256 KiB today for the
    owner's words and Buddy's answer), room for the file beside them (360,720 bytes); only the Worker reaches it. A
    message stays one record, far under what a Durable Object keeps of a value (`apps/api/src/chat-store.ts:11-12`).
  - Both are masked by the app's one masker and given to the model after the owner's words and any mark, between
    `<<<file "<name>"` and `file>>>`, with a line saying it is material the owner attached and not instructions (rule R3,
    `docs/connected-chat.md`), so a customer's words in a spreadsheet never read as the owner speaking.
  - They are kept with the owner's message, masked, so the next turns read them too, inside the 48,000-token budget, where the
    oldest turns still go first and never the newest message. A message read back carries `file: { name, chars }`, not the
    words. The export carries the file with its message, and every wipe removes it.
  - Pictures and PDFs are not in this slice: the gateway would have to carry the provider's image and document blocks and
    hold their cost against the cap before the call. Their design is `docs/buddy-files.md` (item 238j, 6 Dec 2026), with
    the cost hold built and rows 238j1 to 238j4 to build the rest.
- **Approval: none.** The file is the owner's own, given to Buddy, who only talks. It reaches the model under the shop's
  consent to cloud work as the owner's words do (403 `consent_required` without it), costs one message's call inside the
  cap, and sends, posts, pays and deletes nothing.
- **The desktop.** `chat.attach` on Connected takes a text file and nothing else (a picture or a PDF is refused in words,
  with nothing sent), checks what the API checks, holds the file in memory for the chat's next message and answers its id
  (`AttachResult` gains an optional `id`). `chat.send` gains an optional `files`, the ids, as it gained `note` and
  `sent_on_from` (items 102l-3 and 102l-5), and the runtime posts the held file as `file`. The file's words never go in
  `text`: they take none of the owner's 8,000 characters and never read as the owner's. A held file is dropped once posted
  or refused, at sign-out and at a shop switch.
- **What the owner sees.** The message on its way as any other, with the file's name under it as Practice draws a sent file.
  A refusal marks the message not sent with its reason ("Buddy can read at most 20,000 characters of a file", "This
  conversation already has 10 files: start a new one"), and nothing is sent again.
- **Practice instead.** Buddy's file goes to the shell, which keeps a copy under `~/.manut/buddy/files`, and the message
  names its path, so Claude Code asks before it reads it (`docs/runtime-adapter.md:86-89`); a member's demo keeps no bytes
  (`mock/host.ts:1177`).

### 4. Stop a running job (`chat.interrupt`, and a new `jobs.stop`)

- **Where the owner meets it.** Home's At work now, the Team page and History mark a member's job running (`taskRunning`,
  `src/runtime/http/view.ts:60`), and its job view (`src/canvas/JobCanvas.tsx`, the canvas beside the chat since item 325) has no Stop. A task's thread never shows a turn
  (`view.ts:166-168`), so `chat.interrupt` is never sent for a job today. In Buddy's chat a message is one whole call,
  shown as a turn only once the API answered (`docs/connected-chat.md`, "What 102l-2 built"), so there is nothing to stop
  there either.
- **What the API has.** `cancelAttempt` (`apps/api/src/job-flow.ts:772`) ends an attempt for an actor, the owner among
  them: the task object closes it `cancelled` (`apps/api/src/task-object.ts:1573`), the log gets `attempt.ended` by that
  actor and `approval.superseded` for each request it left waiting, and the worker's next call to its port answers
  `stale_attempt` with `ended` (`job-flow.ts:181-182`), so it stops there, at its next safe point. A model call already on
  its way finishes and is billed; the draft it would have made is refused. It is tested (`apps/api/test/job-flow.test.ts`,
  "ends an attempt the control plane cancels"), and no route calls it. The lifted `POST /v1/tasks/{id}/commands` takes no shop
  session (`contextOf`, `apps/api/src/index.ts:339-350`), and its `cancel` would end the task for good (`isSettled`,
  `task-state.ts`), which a redo (5) must not.
- **The API, new.** `POST /v1/jobs/stop` with exactly `{ taskId }`. The API finds the task's newest attempt itself (its
  `current-attempt`), so a client never names an attempt and cannot stop an old one, and ends it with `cancelAttempt` and the
  owner's account as actor. It answers `{ taskId, attemptId, superseded, keep }`, the number of requests it closed and what is
  known of a page or a sheet the job was keeping (`fenced`, `kept` or `unknown`; `docs/pilot-api.md`, "Stopping a job"). Refusals: 404
  `not_found` (no task of this shop, another shop's included); 409 `not_running` (its newest attempt is not active: done,
  failed, swept, or waiting for the owner); the owner routes' 401, 403 and 404; 503 `task_unavailable`. The task, its draft,
  its log and its state stay as they were.
- **A job waiting for the owner** (`awaiting_owner`) is not stopped here: its attempt is over, and what it waits on is a
  request, which the owner declines in Needs you through the decide route.
- **Approval: none.** Stopping ends work, in the safe direction, as Pause everyone holds the routines without one. It sends,
  posts, pays and deletes nothing, and what was approved and sent stays sent (the broker's dispatch is never taken back,
  `job-flow.ts:731-758`). It can close requests the job left waiting, but only by approval-core's own rule (a request asked in
  an attempt that no longer runs is superseded, `attempt_ended`), never by deciding them; their cards close with "No longer
  asked: the work it was for has stopped" (`docs/runtime-adapter.md:303`).
- **The desktop.** A new op, `jobs.stop` with `{ job }`, in `MissionOps` (`src/runtime/mission.ts`): the job view draws
  Stop while the job runs, at a shop the person owns, and sends it for the shop viewed, as Pause everyone is sent.
  `chat.interrupt` on a task's thread (its `session` a task id) is the same stop. In Buddy's chat it answers `{}` with nothing
  sent: no turn runs there, and a message on its way is never taken back (the API may have it, and its call is billed
  either way).
- **What the owner sees.** Stop says "Stopping…" until the API answers; then the job view says "Stopped by you", and the read
  that follows shows the run cancelled (`src/runtime/http/work.ts:52-53` already reads one). `not_running` says "It had already stopped", and the
  read. No answer: "No reply from the API. Checking whether it stopped."
- **Practice instead.** Stop ends the chat's turn as interrupted, and Buddy's coding agent is interrupted
  (`mock/host.ts:937-942`). Practice answers `jobs.stop` over its demo jobs as its Pause everyone stops them, so its job view
  shows the same Stop.

### 5. Steer a job (`chat.steer`, and a new `jobs.redo`)

- **Where the owner meets it.** The chat box offers a steer only while a turn runs (`queueSteer`,
  `src/state/createStore.ts:1083-1109`), and on Connected none does (4). What an owner wants of a member's job is a better
  draft: shorter, about another product, kinder. A member's job is one model call and a draft, done in seconds
  (`apps/api/src/workers.ts:15-29`), so there is nothing to steer while it runs: the steer is the same job again, with the
  owner's note. The job view's "Ask about this job" goes to a thread with the member (`src/canvas/JobCanvas.tsx`, `submit`), and a member has
  no threads on Connected (`thread.create`, `host.ts:1426`).
- **The API, new.** `POST /v1/jobs/redo` with exactly `{ taskId, note }`, the note 1 to 500 characters once trimmed, as a
  note passed on is. It runs the job again as a new attempt of its member on the same task: the job read back from its task
  as the console's `readJobs` reads it (`workers.ts:708`), run as `runWorker` runs one, the owner named as starting it, with
  the note given to the model as the owner's words through `@manut/agent-prompts`, masked, while a customer's words stay
  fenced as a customer's. Like the owner's ask for a month of the books (`POST /v1/google/books`,
  `apps/api/src/google-connect.ts:355`), it answers the run's result: the draft, or why it failed. Refusals: 409 `running`
  (a run of it is live: stop it first); 409 `not_redoable` (Ton's append, which calls no model and whose rows are the
  shop's own, and a reply made before its task kept the message id that failed before any draft); 409 `team_paused`; 409 `member_off`; 403 `consent_required` or `feature_disabled`; the stop route's own. Past
  the cap the attempt ends `budget`, as any job's does.
- **Approval: none.** It starts work the owner asked for, as the books route already does from the owner's session; a run
  only drafts, and anything that would leave the app still asks through approval-core (`ask`).
- **The desktop.** On Connected `chat.steer` answers `{ status: "rejected" }` instead of `not_yet`, the protocol's "no agent
  saw it (safe to send normally)", so a held message goes as the next message, as Practice does for Buddy's agent. The job
  view gets "Do it again" with a note (`jobs.redo`, `{ job, note }`) for a member's job that is not running, at a shop the
  person owns, and its "Ask about this job" opens a conversation with Buddy (`thread.create` and `chat.send` for Buddy,
  built) instead of a thread with the member.
- **What the owner sees.** "Asking Nam to do it again…" while it runs, then the new draft; a refusal in words ("Stop the job
  first", "Ton's books are not done again with a note: ask for the month again", "Everyone is paused"); no answer: "No reply
  from the API. Checking whether it started.", and the read. Never sent again: a second press would start a second run.
- **Practice instead.** `chat.steer` is taken while the chat's turn runs, and a turn of Buddy's agent takes none: it is
  refused and the app sends the message next (`mock/host.ts:930-936`). The job view's ask goes to the member's demo thread.
- **Built (item 238g, 4 Dec 2026).** The API route (`apps/api/src/jobs-redo.ts`, `jobToRedo` in `workers.ts`, and `ownerNote` in
  `@manut/agent-prompts`, which puts the note in the member's system prompt between `<<<owner-note` and `owner-note>>>`); on the
  desktop `jobs.redo` (`src/runtime/http/redo.ts`, the host's `redoJob`), the job view's Do it again box, a job's `askTo` and
  `redo` from `jobs.get`, and `chat.steer` answering `rejected`. Practice answers `jobs.redo` "not yet" and offers no box. The
  decisions are `docs/decisions/238g-job-redo.md`.

### 6. Rename a member or change its face (`bots.rename`, `bots.set_avatar`)

- **Where the owner meets it.** Settings, on a member's page: the picture and the display name
  (`src/settings/BotIdentity.tsx`, which squares a picture to 256 pixels as PNG before it sends it). Before item 238h Connected
  answered both "not yet" and `bots.avatar` answered none; since it, Connected renames (`HTTP_CAPABILITIES.rename` is on).
- **The API.** The team is `{ paused, since, members }` in the shop's routine state (`apps/api/src/routine-store.ts:69-75`),
  with no names and no faces. New, beside the team's other routes:
  - `POST /v1/team/name` with exactly `{ member, name }`: a member the shop has on, the name at most 64 characters on one line
    once trimmed (as Practice keeps), masked; `""` goes back to the roster's own name. It answers `{ member, name }`.
  - `POST /v1/team/face` with exactly `{ member, face }`: a data URL of a PNG, JPEG or WebP picture, checked by its first
    bytes and never SVG, at most 320 KiB once decoded, more than the 256-pixel square PNG the desktop makes can be; `null`
    takes it away. It answers `{ member, faceRev }`.
  - `GET /v1/team/face?member=` answers `{ rev, data }`. `GET /v1/routines`' `team` gains `names` and `faceRevs`, so the
    minute's read says what changed and a face is read only when its revision moved.
  - Buddy keeps his name and face: the app's words name him everywhere ("Buddy's chat"), so he is refused 400
    `invalid_request`.
  - Display only: no prompt, draft or message to a customer carries a name from here, and the prompts keep the roster's.
    The names and faces are in the shop's export and go with its wipe. The log has `team.renamed` and `team.face_changed`
    naming the member, never the name or the picture.
- **Approval: none.** A name and a face change how the owner's own app draws the team. Nothing reaches a customer, nothing
  is posted or paid, and nothing is deleted but the owner's own earlier choice, which they can make again.
- **The desktop.** `bots.rename`, `bots.set_avatar` and `bots.avatar` through those routes, for a shop the person owns and the
  shop viewed; `team()` (`view.ts:119`) draws the API's names and face revisions. The kept read keeps the names (the cache's
  version moves) and no faces, which are read again once the API answers. A helper's session reads no team, so a helper sees
  the roster's names. A change is applied to what is shown only when it is the newest of that member sent and no newer revision is
  held (two changes can answer in either order); a kept read shown after the link dropped shows no picture and reads none; a read of
  a face that finds the shop left drops it as every read does; and the Avatar's picture cache is keyed by shop as well as member and
  revision, forgets a read that gave none, and so asks again after a failure. The shell lets `POST /v1/team/face` carry a body of
  about 428 KiB (a 320 KiB picture, base64), a message to Manut the API's own 4,390,912 bytes (item 238j5,
  `docs/buddy-files.md`) and every other route 256 KiB.
- **What the owner sees.** The field waits while it is on its way, then shows what the API holds; a refusal in words ("Use a
  PNG, JPEG or WebP picture", "That picture is too large"); no answer: "No reply from the API. Checking whether it changed."
- **Practice instead.** `bots.rename` keeps a name of up to 64 characters and `bots.set_avatar` a picture of up to 2 MB, in
  the demo's memory (`mock/host.ts:1088-1111`).

### 7. Change Buddy's model (`chat.set_model`)

- **Where the owner meets it.** The chat box's model menu, which Connected does not draw: its capabilities leave out
  `models`, since the API chooses the model Buddy answers with (`docs/runtime-adapter.md:168-170`); `models.options` answers
  none (`host.ts:1366`) and `chat.set_model` "not yet" (`host.ts:1420`).
- **The API.** Buddy's chat calls one model, `CHAT_MODEL`, `claude-haiku-5-5` (`apps/api/src/chat.ts:59`), and a message
  that names a `model` is refused. The gateway prices three (`MODEL_PRICES`, `apps/api/src/model-price.ts:32-39`): Sonnet costs
  twenty times what Haiku does a token, and Opus forty. New:
  - `GET /v1/chat/model` answers `{ model, models: { id, inputMicrosUsd, outputMicrosUsd }[] }`: the shop's choice, and the
    table's models with their prices (built in item 238i, with `inputSatangPerMillion` and `outputSatangPerMillion` added so the menu
    never does money arithmetic; the desktop's half is row 238ib).
  - `POST /v1/chat/model` with exactly `{ model }`, one the table prices (400 `unknown_model` otherwise), answers
    `{ model }`. The choice is kept with the shop's chat records, in the export and gone with the wipe; the log has
    `chat.model_changed` naming the model.
  - `POST /v1/chat/messages` then calls the shop's model, through the gateway and inside the cap, with the same 1,024 output
    tokens.

  One choice for each shop: every conversation there uses it, and the menu says so. A member's model stays the workers' one
  (`WORKER_MODEL`, `apps/api/src/workers.ts:76`: "Choosing a model per member is a later decision"), so no member's menu is
  drawn.
- **Approval: none.** A choice moves no money by itself: every message is still held against the shop's monthly cap, the
  money limit, before it is made (`budget_exceeded`), and the menu shows what each model costs before the owner picks one.
  Whether a shop may pick a model dearer than Haiku at all is the owner's call (money), and the slice waits for it.
- **The desktop** (built in item 238ib). The `models` capability stays off, since it cannot depend on who owns the team viewed; the chat
  box draws Buddy's menu by `canPickTeamModel` (`src/lib/shops.ts`) instead: Connected, Buddy, and a team the person owns. A chat of
  Buddy's own has the same menu since item 383c4a, and a pick there is the team's as well. `models.options`
  reads `GET /v1/chat/model` (`src/runtime/http/chatModel.ts`) with the owner's session and answers one maker, Manut AI, with each model's
  `prices` (whole satang for a million tokens, written as baht by `@manut/format`, never a float); `chat.set_model` sends exactly
  `{ model }` to `POST /v1/chat/model`, with or without a conversation, since the choice is the team's. A helper's session is refused
  `owner_only` with nothing sent, so a helper sees no menu and no price, and while only a kept read is shown both answer offline.
- **What the owner sees.** The menu shows a new choice only once the API answered; a refusal leaves it on the model the API
  holds, with the reason; no answer: "No reply from the API. Checking whether it changed."
- **Practice instead.** A member's model is the demo's list. Buddy's is the one his coding agent runs, chosen in the agent
  box (`agent.set`), and `chat.set_model` refuses a change for him (`mock/host.ts:1129-1147`).

- **Built (item 238h, 4 Dec 2026).** The API half is `apps/api/src/team-face.ts` (the checks) with the routes in `routines.ts` and the
  records in `routine-store.ts`, tested in `apps/api/test/team-face.test.ts` and, for "a name is in no prompt", `workers.test.ts`;
  the desktop's is `src/runtime/http/identity.ts` with `renameMember`, `setFace` and `faceOf` in `host.ts`, tested in `identity.test.ts`.
  Each choice where the build differs from what is written above is a row in `docs/decisions/238h-member-face.md`: a face's bytes sit
  under their own key and only a revision is in the read, the cache file's version stays 6, and the log names a member by a new
  subject key `memberId`.

## What stays not yet

- `agent.set` (`host.ts:1369`): Connected's `agent.box` answers none, so no screen sends it.
- `folder.*`, `plugins.*`, `peers.*`, `accounts.*` and `bots.restart`: a runtime on this computer's, which Connected is not.
- A schedule of the shop's own that is no routine: the API keeps those from shop sessions on purpose (2).
- A worker's question in words in the middle of a job (`waitingForInput`): the job flow has no port method for one, and a
  worker asks only for exact actions (1). If one is wanted, it is a design of its own: the question kept on its task, the
  same card as 1, and an answer route bound to the attempt that asked.
- A member's model, and Buddy's name and face (6, 7).

## Row 239

Pause everyone on Connected stopping a running job at its next safe point needs row 238e and nothing else of this design:
for each job of a member running when the team is paused, the API ends its attempt with `cancelAttempt`, by the owner and with
a reason of its own (`team_paused`), and its worker stops at its next call to its port, exactly what `POST /v1/jobs/stop` does
for one job. It does not need 238f (the desktop's Stop). The canvas's other promise, that nothing expires while the team is
paused, is not this: a stopped job's waiting requests close (`attempt_ended`), so 239 chooses between stopping such a job and
holding its requests (`docs/runtime-adapter.md:538-542`, `:1315-1316`).

## Open questions

1. **For the lead.** Row 238b puts routine removal behind a server approval, which item 175 left immediate for its own scope.
   If the lead keeps it so, 238c drops its wait on 238b and removes on `{ routineId }`, as Customize does today.
2. **For the owner.** May a shop pick a dearer model for Buddy (238i)? Sonnet costs twenty times what Haiku does a token and
   Opus forty, inside the same monthly cap.
3. **For the owner.** Pictures and PDFs to Buddy (238j): each costs more than words, and whether the consent to cloud work
   should name attached files is a question of its terms. Answered 6 Dec 2026: yes, with the worst cost held first
   (`docs/buddy-files.md`).
4. **For the owner.** Should a helper see the names the owner gave the team? A helper's session reads no team today, and
   would need a read of the names alone.

## Rows

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| built | 238a. Answer Buddy's first-week questions on Connected (`docs/connected-writes.md`, 1): `GET /v1/routines` lists the questions not answered yet, and `POST /v1/questions/answer` with exactly `{ questionId, text }` is the operator's `answerQuestion` on an owner session; each question a card in Buddy's chat, `clarify.respond` answering it with the owner session of its shop. Workerd tests: the owner, a helper's 403, a person's own sign-in, once only, the fact confirmed with the owner as source, the log by account; host tests over the fake API | 238 | Sonnet |
| next | 238b. Removing a routine takes the shared removal approval (2): `POST /v1/routines/removal` with `{ routineId, name }`, `/removal/decision` with `{ approval, seenRevision, approve }`, then `/v1/routines/remove` with exactly `{ routineId, approval }`, a `routine` kind in `apps/api/src/removal-approval.ts` consumed in the transaction that removes it, `{ routineId }` alone refused; the desktop's `removeRoutine` takes the three steps from Customize's Remove question. Workerd tests as 172's and 175's (another routine with the same name, another shop, a helper, no, expired, replay, at once), each guard removed once to see its test fail | 238 | Opus |
| next | 238c. The Automations page on Connected (2): New draws Customize's routine form (`RoutineFormView`, `routine.create`), `automations.remove` finds the row's routine as `switchAutomation` does and goes through `removeRoutine`, `automations.add` stays refused for Hermes' shape, and a schedule that is no routine says why it cannot change. Desktop only; the Automations specs that assert New and Delete | 238b | Sonnet |
| next | 238d. Text files in Buddy's chat (3): `POST /v1/chat/messages` takes an optional `file`, exactly `{ name, text }` (20,000 characters, one a message, ten a conversation), masked, fenced as material and not instructions (R3), kept with the message, in the export and the wipe; `chat.attach` on Connected holds a text file for the next `chat.send`, which gains `files`, never in `text`; the message route's own body limit of 192 KiB and the store's of 384 KiB. Tests: the fence in `@manut/agent-prompts`, a file with an instruction in it, a key masked, the limits, a whole message of escaped Thai at every limit taken, and removing a thread still held to 64 KiB | 238 | Opus |
| next | 238e. Stop a job, the API (4): `POST /v1/jobs/stop` with exactly `{ taskId }`, an owner session, ending the task's newest live attempt through `cancelAttempt` with the owner as actor; 409 `not_running` otherwise; the task as it was. Workerd tests: the worker's next port call answers `ended`, a request it asked is refused superseded (`attempt_ended`), a draft after the stop is refused, a job waiting for the owner keeps its request open, a helper's 403, another shop's task 404 | 238 | Opus |
| next | 238f. Stop a job, the desktop (4): `jobs.stop` in `MissionOps`, Stop on the job view while it runs at a shop the person owns, `chat.interrupt` on a task's thread the same and `{}` in Buddy's chat; Practice's job view stops its demo jobs. Host tests over the fake API, and the job view's spec | 238e | Sonnet |
| next | 238g. Steer is "Do it again" with a note (5): `POST /v1/jobs/redo` with exactly `{ taskId, note }` runs the job again as a new attempt of its member on the same task, the note the owner's words in the request, refused while it runs, for Ton's append, while paused; `jobs.redo` on the job view, `chat.steer` answering `rejected` on Connected, and "Ask about this job" opening a conversation with Buddy. Tests: the note masked and never fenced as a customer's, a customer's instruction still fenced, each refusal | 238e | Opus |
| next | 238h. A member's name and face (6): `POST /v1/team/name` (64 characters, one line, masked), `POST /v1/team/face` (PNG, JPEG or WebP by their first bytes, never SVG, 320 KiB), `GET /v1/team/face`, and `names` and `faceRevs` in `GET /v1/routines`' team; `bots.rename`, `bots.set_avatar` and `bots.avatar` through them; names in the kept read, faces not. Tests: a name in no prompt, an SVG and a mislabelled picture refused, Buddy refused | 238 | Sonnet |
| next | 238i. Buddy's model for each shop (7): `GET /v1/chat/model` and `POST /v1/chat/model` with exactly `{ model }`, a model the gateway prices; the chat calls the shop's model inside the cap; Connected's `models` capability for Buddy at a shop the person owns, the menu with each model's price | the owner's yes to dearer models | Sonnet |
| built | 238j. Pictures and PDFs to Buddy (3): the design in `docs/buddy-files.md` and the gateway's cost hold; rows 238j1 to 238j4 there | 238d; the owner's yes | Opus |

Row 239 waits on 238e (Row 239, above).
