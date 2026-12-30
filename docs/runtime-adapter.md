# The desktop's runtime adapter to apps/api (reading a shop, and answering its approvals)

The desktop app's screens talk to one runtime through the protocol in `apps/desktop/src/lib/protocol.ts`
(`src/runtime/adapter.ts` is the seam). Until now the only runtime was the in-process demo (`src/runtime/mock`). This
adds a second one, Connected, that reads one shop's work from `apps/api` and answers what waits for the owner through
the API's decide route, where approval-core settles each request once. It changes nothing else: every other write answers
"not yet".

Status on 23 Nov 2026: built and tested on `feat/desktop-runtime-adapter`, behind a developer setting. Practice (the
demo) stays the default, so a fresh install still reaches no network. The offline cache (see Offline, below) is built and
tested on `feat/desktop-offline-cache`, on top of it. Answering approvals (below) is built and tested on
`feat/desktop-answers-approvals`, 24 Nov 2026, with fakes of the API and no real sign-in yet. Several shops (below) is
built and tested on `feat/desktop-shop-switcher`, 24 Nov 2026, the same way. A shop the person owns, whole (below), is
built and tested on `feat/connected-whole-shop`, 24 Nov 2026, the same way: its tasks, its team, Mission Control's jobs
and activity log, and the owner's routine and pause writes. Customize › Memory and routines (below) is built and tested on
`feat/connected-memory-routines`, 24 Nov 2026, the same way: what the team knows, and making and removing a routine. The task
list (below) is built and tested on `feat/task-list`, 24 Nov 2026 (December item 44): every read takes the newest tasks from
`GET /v1/tasks`, a page at a time, and never the export, which carries every task's whole history. Older tasks (below) are built
and tested on `feat/show-older`, 25 Nov 2026 (December item 52), the same way: a shop with more than its newest 50 says so on
History and the activity log, and Show older reads the next page from the cursor the minute's read stopped at. How a card closes
when nobody here answered it (below) is built and tested on `feat/how-decided`, 25 Nov 2026 (December item 55), the same way: an ask
that left the open approvals on its own closes saying whether it was approved or declined and by whom, taken back, ended or timed out.
The live feed (below) is built and tested on `feat/live-feed`, 25 Nov 2026 (December item 61), and switched off: while the API says
it is on, a change at a shop the person is in shows within seconds instead of at the next minute's read. A shop the person helps at
(below) is built and tested on `feat/helper-session`, 25 Nov 2026 (December item 69), the same way: it is marked as theirs to help at, its
asks are answered with their helper session, and each page that is the owner's says so instead of an empty list. Buddy's chat on
Connected (below) is built and tested on `feat/connected-chat-desktop`, 27 Nov 2026 (item 102l-2), the same way: a message to Buddy
goes to the API's chat with the owner session of the shop the chat is of, and the shop's conversations are listed beside its tasks.

## Choosing it

Settings › Developer has a Runtime row: Practice or Connected. Connected asks for the API origin: `https://host[:port]`,
or plain `http://` to this computer only (`localhost`, `127.0.0.1`, `[::1]`), with no path and no user name
(`src/runtime/setting.ts`). The choice is kept on this computer in `manut.runtime` (the mode and the origin, never a
token) and applies at the next start, because the store is built around one runtime. The page offers Restart to apply; like any reload, that stops lane scripts, chats of agents other than Claude Code and Codex, and extra split panes in the bottom panel.
The terminals in Terminals, each bottom-panel tab's focused shell (extra split siblings stop on reload), and the chats of Claude Code and Codex (a helper's lane excepted, which a restart stops) are
taken up by the new page and carry on (items 213, 214 and 214b), and the page says so. Saving
Practice, or another origin, also deletes the last read of the shop that was kept for offline use (`saveRuntimeChoice`
in `src/runtime/link.ts` is the only code that saves the choice, and a test keeps it so).

Each is named in an owner's words, one line each (`signin.practice` and `signin.connected`): Practice is "a sample shop to
try the app on this computer", and Connected is "your real shop". The words are said wherever the person chooses: under
the Runtime row, in Settings › General's Sign in group, which marks the one running ("On now"), and on the first run's
Welcome. Only Developer's Runtime row changes the choice; General says to choose Connected there, and says it where no API
address was ever saved.

A quiet line above the account row says which runtime this is: "Practice mode", or "Connected to dev.manut.xyz", or
how the link stands ("Signed out · …", "Offline · …", "Not answering · …"); while the API cannot be reached and a read
is kept, "Offline. Showing what was here at 14:05". Clicking it opens Settings › Developer.
It is not drawn for a WebSocket runtime, which only the Playwright suite configures.

## Buddy in Practice mode

Practice's team is staged, but Buddy's answers are not (item 67, 25 Nov 2026). Manut AI has no model key of its own yet, so a
message to Buddy, in its main chat or a thread, goes to the coding agent the person already has on this computer, signed in
with their own account (`src/runtime/mock/buddy.ts`), and the agent's answer streams back as Buddy's, with the turn's usual
working, done and failed states. Only Claude Code answers as Buddy for now; Codex and the others are not offered (see
`docs/decisions.md`). The members (Nam, Pim, Ton, Kit) keep their scripted, labelled demo answers, and the demo's commands
(`/approve`, `/clarify`, `/interview`, `/delegate`, `/shops`) stay scripted in Buddy's chat for the sample shop; any other
slash command goes to the agent, so the person's own skills run by name.

How Claude Code is started (`src-tauri/src/buddy_chat.rs`): in its chat mode on pipes, through the same Claude adapter the
coding sessions use, with the person's normal configuration (their MCP servers, skills, plugins, `CLAUDE.md` and settings, read
from their own home) and the account picked for new sessions. Buddy adds `--permission-mode default`, so everything that acts
asks first whatever the person's settings say; `--no-session-persistence`; and `--append-system-prompt-file` with Buddy's
instructions (`buddyPrompt` in `packages/agent-prompts`: who Buddy is, that it speaks briefly and plainly to an owner who is not
technical, that in Practice the shop is a sample one, and the facts the team may use), written by the shell to a file under
`~/.manut/buddy/prompts` so no page text becomes an argument. It runs in `~/.manut/buddy/chat`, an empty folder of its own,
never in a project. Buddy's chats are their own list in the shell (`buddy_start`, `buddy_input`, `buddy_close`,
`buddy_close_all`, `buddy_file_save`): the page sends only a message, Stop, an answer and the chat box's three choices (below),
and a coding session's reset never stops one. Each conversation has its own process: once `LIVE` (two) are open, a new
start closes the idle one used longest ago, except while every open process is answering, when another process still
starts and more than two run for a while (`spare()` in `src/runtime/mock/buddy.ts`); a conversation that comes back
starts a new one that is first told what was said.

The chat box (item 80): Buddy's box, in its main chat and each thread, is the coding chat's box (`src/chat/box/`), in two rows as
the design canvas draws its ask box: the text, then a + for Add context, the model with its effort, the approval level and Send.

- **Model and effort.** What the person's Claude Code itself listed (`session.models`, `session.efforts`), never a list of ours.
  Before Claude Code has started once since the app opened there is none, and the button names the agent; after, the button
  names the model the chat picked, else the one Claude Code says it runs. Each conversation keeps its own choice
  (`AgentBuddy.box` and `set` in `src/runtime/mock/buddy.ts`, read through the runtime's `agent.box` and `agent.set`). A new one
  starts with the model and the effort picked in Manut's main chat (`begin`, item 383c4b), and never with that chat's approval
  level. A running agent takes a choice at once; a new process is set to it before the conversation's next message, the model once
  that process has listed its models.
- **Approval.** Ask (Claude Code's `default`, where everything that acts asks first; every conversation starts there), Plan
  (`plan`: Claude Code says what it would do, changes nothing, and asks to start on its plan, whose card shows the plan whole),
  and, since item 356 on item 355's rules (`docs/decisions/356-buddy-auto-bypass.md`), Auto (`auto`: Claude Code runs the tool
  calls it judges safe and asks for the rest) and Bypass (`bypassPermissions`: nothing asks). Never `acceptEdits`, which the owner
  did not ask for, and never `dontAsk`. A plan the person says yes to takes Claude Code back to Ask by itself, and the box follows.
  The menu's last line says that at Ask and Plan the person's own Claude Code settings can still let a tool run unasked, as
  Buddy's start always allowed.
- **Bypass** (item 356). A card asks once per chat, keyed by the workspace and the chat (`chat/box/buddySkip.ts`, 355's memory and
  limit), naming the folder the agent works in, each MCP server Claude Code said it connected for the chat (at most `SERVERS_MAX`
  names, then "and others"; before any process has said, that it is not known yet), that their tools then run unasked too, and
  that Manut's computer use is off. Focus starts on Cancel; Cancel, Esc and a click outside leave the level as it was and give the
  focus back to the chip. While it is on, the chip takes the warning tone and the chat's header (main chat or thread) marks it.
  Claude Code takes Bypass only at a start, so the idle process is closed and the conversation's next message starts one in Bypass
  (`buddy_start` with `mode`), handed what was said before as any new process is; it is refused while an answer runs. Only the main
  window may start it (`buddy_bypass_from` in lib.rs, the webview's label read in the handler); a refused start puts the chat back
  at the level it was at, says "Bypass was not turned on: <reason>" in the answer, and answers there. It is never a default: a new
  chat, a thread made from Home's box (whose menu does not offer it) and a chat after the app restarts start in Ask; item 248 may
  keep Auto but never Bypass (`KEPT_MODES`); and Bypass goes with the process it started, so a chat whose process ends or is
  closed for room (`LIVE`) goes back to Ask. Leaving Bypass is an ordinary level sent to the running process.
- **Manut's own tools under Bypass.** Buddy's agent is handed Manut's computer use (`computer/hub.rs`), whose cards ride on Claude
  Code's own permission prompt (`computer/tap.rs`), which Bypass never sends: a Bypass start is not handed it, and Claude Code's
  deny list names it besides (`--disallowedTools mcp__manut-computer mcp__manut-computer__*`, `buddy_chat::BYPASS_DENIED`; its
  Agent SDK permissions page says a deny rule matches "even in `bypassPermissions` mode", and 2.1.339's binary says Bypass
  "auto-approves every tool call (except explicit deny rules)"). Its room refuses every action without a yes from a card anyway
  (`room::NO_YES`). Item 103's `manut-threads` asks through approval-core inside the app for each call, whatever the agent's mode,
  and stays. The app's own MCP list (Settings, MCP and Skills) holds the person's own servers, which the card names.
- **What the shell takes** (`buddy_chat::check`): an approval level of `BUDDY_MODES` but Bypass (`default`, `plan`, `auto`), an
  effort of Claude Code's own levels (`CLAUDE_EFFORTS`), and a model only when that very process listed it at its start
  (`Adapter::models`, which the Claude adapter keeps from its `initialize` answer); before it has listed any, no model is taken.
  Bypass on a running process is refused ("Bypass starts Manut's chat again"). Still refused: a picture as the agent's image input,
  a rewind, a steer, and every mode outside the list (`acceptEdits`, `dontAsk`, Codex's `full-access`, and a flag such as
  `--dangerously-skip-permissions` in a mode's or a model's place).
- **Add context.** Files: the shell keeps a copy under `~/.manut/buddy/files` (`buddy_file_save`, outside the folder the agent
  runs in; a copy older than a day goes at the next save), and the message names it by its path (`Attached file (a copy Manut AI
  saved; open it with your tools): <path>`), so Claude Code asks before it reads it; this was checked with one real message
  through Claude Code 2.1.332 in Buddy's start. Threads take files too. Folder: the native picker; the folder is never copied and
  never added to the agent's folders, the message names it on a line of its own ("Folder: <path>", in the person's language),
  and Claude Code asks before each read there. Mention a teammate: the `@` menu of the team (also by typing `@` at a word's
  start), written `@slug` as a bubble draws a mention. Actions and skills: the `/` menu, the demo's commands then the commands
  and skills Claude Code listed, from an empty box or over text already typed (the action then goes first). No Browser or Drive
  row: Manut AI has neither.
- **Voice** (item 81, the Mac app). Between the controls and Send: the microphone, which puts the words heard into the text
  for the person to correct and send, and voice mode, which sends what was said at a pause through this same chat, reads
  Claude Code's answer aloud and listens again. An ask is never answered by voice: voice mode stops, says there is something
  to approve, and waits for the card. The listening is the shell's (`src-tauri/src/voice.rs`, the Mac's Speech framework,
  on the Mac or, for a language it cannot do by itself, through Apple's servers after the person's yes); nothing reaches
  Claude Code but the message, as if typed. See `docs/voice.md`.

Connected has no box of its own (`agent.box` answers none), and the WebSocket bridge, Hermes', is never asked.

Asks: every permission the agent asks (a command, a file change, an MCP tool) is Buddy's card in its chat or thread, and in
Needs you, offering Allow once and No. The runtime opens it in approval-core's `InMemoryApprovalStore`, stamped with the turn,
and sends the agent only an answer the store settled, once; an ask ends with its turn. An MCP tool's card says the tool and its
server and shows its whole input. A question the agent asks is a question card and goes back the same way.

When it cannot answer, Buddy says why in the person's language and the turn ends Failed: no agent that can answer (which one
works, that its install line is under More agents in the Code page's + menu, and to sign in with `claude auth login`), not
signed in, a Claude Code too old for Buddy's start, or the agent's own words. The model line says what answers: "Claude Code",
or "No coding agent". In a plain browser the stand-in Claude Code of `src/sessions/host.ts` answers, saying it is one, and lists
its stand-in models (`e2e/chat-box.spec.ts` walks the box on it).

Practice therefore reaches the shell for Buddy (which agents are installed, and Buddy's chat) and for nothing else. Connected's
Buddy answers through the API's chat instead, on the shop owner's session (Buddy's chat on Connected, below).

## What it reads, and how each call maps to the API

Each read first asks which shops the person is in (`GET /v1/shops`; Several shops, below). In none, as before shops, the
read is the signed-in tenant's, four reads made together through the session, the task list's pages one after the other
(`src/runtime/http/shop.ts`):

| Request | Gives | Notes |
| --- | --- | --- |
| `GET /v1/tasks?limit=25`, then `&cursor=` | the newest 50 tasks, each with its exact-action proposals, its runs, its newest draft and the entries of its log the screens read | The task list (`docs/pilot-api.md`, "The shop's tasks, a page at a time"): two pages at most, each from the cursor the page before gave, so no task is read twice or skipped while tasks are made. The screens keep the tasks oldest first, as the export listed them, so a sort with ties shows as before. A shop with more than 50 shows its newest 50, keeps the cursor the read stopped at, and says there is more; Show older reads the pages after it (Older tasks, below). Until 24 Nov 2026 this was `GET /v1/tenant/export`, every task with its whole history, read whole every minute; nothing reads the export now. `404 tenant_deleted` reads as no tasks, as the export's did. |
| `GET /v1/approvals?state=open` | approval-core's requests still waiting for an answer, each with where it stands and any note a helper passed on | Read with `@manut/approval-core`'s own decoders (Answering approvals, below). These are the asks. Any refusal fails the read: the API answers 503 rather than leave one out, and a missing ask would read as nobody having asked. |
| `GET /v1/schedules` | the schedules | |
| `GET /v1/inbound/attention` | the inbound attention items | `403 feature_disabled` (the API's inbound flag is off) reads as "no feed", not as a failure. |

A read fails as a whole, with the worst reason first (signed out, then offline, then unavailable), so half a shop is
never shown as the whole one. Decoding never throws: every record keeps the API's whole object in `raw`, a state, an
operation or an event kind the app does not know is kept and shown as the API wrote it, and an entry with no id is kept
in `unreadable` rather than dropped.

The protocol ops are answered from the latest read (`src/runtime/http/host.ts`, `view.ts`):

| Op | Answer |
| --- | --- |
| `hello` | the runtime itself (`bridge: "real"`) |
| `bots.list` | for a shop the person owns, Buddy and the members it has on (A shop the person owns, below); otherwise Buddy alone, standing for the team: online once the shop has been read, working while any task is `running`, `verifying` or `recovering`, or its newest run can still act |
| `thread.list` (Buddy) | every task as one of Buddy's threads, marked the team's work (`kind: "task"`), and beside them, for a shop the person owns, the shop's conversations with Buddy, marked conversations (`kind: "chat"`), read from `GET /v1/chat/threads` with that shop's owner session each time the list is asked for (Buddy's chat on Connected, below); newest activity first, and `needs` marks a task with a request waiting for an answer. History lists both, each task as its job. Recents in the side menu and Search's Recent list the conversations alone (item 383c4c). A member has none: their work is their jobs. |
| `thread.open` | a task: the task as Buddy's notes, what it is for, each action it asked for and how that settled, the draft a member wrote on it (saying nothing was sent), and where it stands now, in the app's language. A conversation: its newest 50 messages, oldest first, from `GET /v1/chat/threads/{id}` with the owner session of its shop, and `older`, the API's `next`, when it has older messages (`thread.older`, below); one made here and not sent to yet has none, and nothing is read for it |
| `thread.older` (Buddy) | Show older, in a conversation (item 102l-6): the messages before the cursor `thread.open` or the last page gave, `GET /v1/chat/threads/{id}?before=<cursor>&limit=50` with the owner session of the conversation's shop, oldest first and drawn as `thread.open` draws them, with the cursor for the page before them (`older`, null at the first message). Refused: a cursor that is not a message id (`invalid_request`), a conversation this run does not know (`not_found`), one the API no longer has (`thread_not_found`), offline, and a page this version cannot read (`unavailable`: an answer whose `next` is no message id is not read as the end of the conversation) |
| `thread.removal.ask` (Buddy) | `{ bot, thread, title }` opens the exact server approval for the conversation and displayed title, with its shop's owner session; answers `{ approval: { id, revision } }`, or `{ approval: null }` for an unsent conversation, with nothing sent |
| `thread.removal.decide` (Buddy) | `{ bot, thread, approval: { id, revision }, approve }` settles the same owner's yes/no through approval-core; called by the confirmation's press, never by opening the ask; answers `{ settled: true }` |
| `thread.remove` (Buddy) | removes one of Buddy's conversations (item 102l-6): `POST /v1/chat/threads/remove` with exactly `{ id, approval }` after `thread.removal.ask` and `thread.removal.decide`, and the owner session of the shop the conversation was listed or made for, once, after the conversation's own messages already on their way; answers `{ thread, archived: false }` and tells the screens (`thread.removed`). One made here and not sent to yet is just dropped, with nothing sent. A task and a member are refused `not_yet`, and a conversation this run no longer knows (removed already, or the sign-in ended) `not_found` ("That is not in this shop any more."), with nothing sent. Refusals are in Buddy's chat on Connected, below |
| `chat.send` (Buddy) | for a shop the person owns, one message to `POST /v1/chat/messages`, exactly `{ text }` for a new conversation or `{ thread, text }`, with the owner session of the shop the chat is of: Buddy's main chat is the shop it was opened for, a conversation the shop it was made or listed for, never the one the switcher shows by then. Buddy's answer is the turn's events, `turn.start`, `message`, `turn.end`, once the API answered; `turn.end` carries the answer's `costSatang` as `usage.cost_satang` when it is whole satang (item 247). A refusal is refused in the person's words, so the store marks the message not sent with its reason. One whose answer was lost or cannot be read is refused `unconfirmed`, which the store marks as not known (item 383c3b). Nothing is queued or sent again. A helper's shop is refused `owner_only` and a person in no shop `no_shop`, with nothing sent; a task (`task_thread`) and a member (`not_yet`) are said nothing. With `may_give: true` (a person typed the words, item 383c3c) they are read as a request for the team first, and when a member has the work the answer has the line that says so (`given`), with no turn and no message posted (Words that may be a request, below) |
| `thread.create` (Buddy) | a conversation prepared here for the shop the switcher shows, with nothing sent (the API makes one only with its first message); the same `key` gives the same one. Refused as `chat.send` is for a helper's shop and a person in no shop; `not_yet` for a member |
| `chat.open` (Buddy) | the attention items as notes ("A Linear issue was changed (ISS-9)"), then, as a runtime replays asks, one approval ask per request still open, oldest first, naming the exact action ("Send on LINE: “…”"), and, for each shop the person owns, a question card per first-week question not answered yet (Buddy's first-week questions, below). The answers offered are yes once and no. Needs you and Home show them. |
| `routines.list`, `automations.list` | the schedules, under Buddy, their days and time as cron and their next run exact; a schedule that is off shows as paused. For a shop the person owns, also each team routine under its member |
| `bots.info` | counts from the read |
| `jobs.stop` | Stop one running job (item 238f): for a shop the person owns, `POST /v1/jobs/stop` with exactly `{ taskId }` and the shop's own owner session, for a task the read lists. Answers `{ job, already }`; the API's `not_running` is `already: true`. `chat.interrupt` on a task's thread is the same stop and answers `{}`; in Buddy's chat it answers `{}` and sends nothing. A helper's is `owner_only`, a person in no shop `not_yet`, a kept read `offline` |
| `jobs.next` | The owner's next step for a member's job (item 237o2): `jobs.get` lists what it offers (`next`: Try again and Skip for a failed run, Start it again for a stopped one, none for one done; no `next` for a task that is no member's job). For a shop the person owns, `POST /v1/jobs/next` with exactly `{ taskId, act, pressId, attemptId }` and the shop's own owner session; a new press is checked against the read first (`moved`, `not_offered`) with nothing sent. A press whose answer was lost is `unknown` and kept, and sent again exactly as it went (the host keeps it per job, so a screen opened again with a new id still sends it), so the API answers `already` while it still keeps the press (its newest 100) and had taken it; a request that never arrived has no record, and its resend is taken as a new press, which can be refused. A `restart` is not held: two different presses on one stopped run can start two runs. A stopped job whose send is dispatching offers no Start it again, since the send may still go; a job whose approval ran out unanswered (read as expired from its time) does offer it only when every one of its actions is rejected or expired, as the desktop and the API both require: another action still proposed withholds Start it again. Answers `{ job, already }`, `job` a restart's new run. A helper's is `owner_only`, a kept read `offline` |
| `jobs.list`, `jobs.get`, `activity.list`, `team.state` | Mission Control from the read (A shop the person owns, below): every task as a job, the activity log, and for a shop the person owns its team's state. A listed job also says how long its runs took (`tookSeconds`, left out while one has no end yet or a time is missing), and one that was stopped says `unsent: true` when each action it asked for is known never to have left, and only then does the line in a chat say that nothing was sent (item 383c3a). `jobs.list` and `activity.list` also say `older: "more"` while the shop has older tasks than they hold and `older: "end"` once Show older has read the last page, and say nothing for a shop whose newest read held every task (Older tasks, below) |
| `jobs.older` | Show older: reads the next page of the shop's older tasks and adds it to what `jobs.list` and `activity.list` list; answers `{ older: "more" \| "end" }` (Older tasks, below) |
| every other read the screens make | empty (`elsewhere.list`, `plugins.list`, `runs.*`, …), or `not_found` for one thing asked by name |
| `approval.respond` | the person's answer, through the decide route (Answering approvals, below) |
| `approval.revise`, `approval.ask_again` | `not_yet` (item 237n): the API never revises a reply (a changed reply is a new proposal) and has no route to prepare an ask again, so Connected's asks carry neither `words` nor `ask_again` and the card offers neither Change nor Ask again. Practice offers both on its scripted reply ask (`docs/decisions/237n-ask-change.md`) |
| `clarify.respond` | the owner's answer to one of Buddy's first-week questions (item 238a), `POST /v1/questions/answer` with exactly `{ questionId, text }` and the owner session of the shop the card's id names (Buddy's first-week questions, below). No other question reaches Connected, so an id that names none of the person's shops or questions is `not_found` |
| `routine.list` | the shop's team routines, then its other schedules as routines, for the shop the switcher shows, with the shop they were read for (`shop`). A shop the person only helps at is refused `owner_only` (Customize › Memory and routines, below). With `fresh: true` (the Allow check of an offered allowance) the read is made after the call and never answered from the kept snapshot: a read that cannot be made fails with its reason |
| `team.add`, `team.removal`, `team.removalDecision`, `team.remove` | for a shop the person owns (items 237e, 327b): every `team.*` op (and `bots.rename`) accepts optional `shop` naming the workspace the caller expects, refused `shop_moved` if the switcher has moved on (and sent as `expectedShop` to `/v1/team/*`). `team.add` adds a member from its template through `POST /v1/team/add` with `{ member, addId?, expectedShop? }` so a lost-reply retry with the same `addId` tells our own add (`alreadyAddedByThisRequest: true`) from another device's race (`409 already_on` -> `AddRaced`) and from an add whose member was already removed while that `addId` is still retained (`409 already_decided` -> terminal `AddSuperseded`, ending retries for that `addId` until an explicit new attempt; API retention is bounded to the last 32 IDs per member and is not permanent); removing one opens the shared removal approval for that member, settles it once and is consumed by `POST /v1/team/remove`, the request held live and never kept offline. `team.state` lists the members still to add as `templates` and optional `memberLimit` when the workspace has a plan cap. Practice keeps a fixed sample team (returning `not_yet` for `team.add` / `team.remove`), while enforcing the same optional `shop` check on `team.state`, `team.pause`, `team.resume`, `team.pauseMember`, `team.resumeMember`, and `bots.rename` |
| `team.pauseMember`, `team.resumeMember` | for a shop the person owns (the redesign's "Pause or remove one member", 5 Dec 2026): Pause everyone's hold for one member on the team, never Buddy, through `POST /v1/team/member/pause` or `/resume` with exactly `{ member }` and the shop's own owner session. The member's routines skip (`member_paused`), nothing new starts for it and a job of its already running stops at its next safe point, as under Pause everyone; its requests stay in Needs you, answerable. `team.state` says who is paused alone as `pausedMembers` (seconds), and `bots.list` flags each one `paused`, kept offline in the sealed read. Practice does the same for its sample team, stopping the member's turns at once as its Pause everyone does, but leaving its asks answerable |
| `team.powers`, `team.setPower` | item 237m: one member's write powers set to Never, or back to Asks first (`answer: "ask"`), owner only, for the shop shown (optional `shop`, refused `shop_moved`), answered as `{ member, never }`. Connected answers `unknown_op` until the API keeps a choice for each member and its workers pass it to `decide`, and the member's page then shows no choice. Practice keeps it for Nam, Pim and Ton by workspace and member (the person's own workspace in `localStorage`, `manut.practice.powers.v1`, so it outlives a restart; a workspace made in Practice for the run only), refuses a helper `not_owner`, a read power or Allowed `not_offered`/`bad_request`, and a write the computer will not keep `unavailable` with nothing changed. `decide` reads the record as the member's staged ask (`/approve`) is made: a Never makes no ask and the member says why. Setting Never withdraws that power's asks still waiting (`prompt.expired`, `cancelled`), and a yes that arrives after a Never set in another window is refused `never` and withdraws the ask; a no is taken as usual |
| `routine.create`, `routine.remove`, `routine.pause`, `routine.resume`, `team.pause`, `team.resume`, and `automations.pause` and `.resume` of a team routine | for a shop the person owns, through apps/api's routines routes with that shop's session (A shop the person owns, and Customize › Memory and routines, below). Every `routine.*` change names the shop its list was read for |
| `routine.run` | Run it again (item 237t): `POST /v1/routines/run` with exactly `{ routineId, press, pressedAt }` and the shop's own owner session, for a routine the read lists. The press id is the idempotency key and `pressedAt` its time, both kept and sent unchanged after a lost answer, so that is the same run; the run it answers becomes the routine's `lastRun` in the kept read. Refusals in words: `running`, a hold by its reason ("Not started: the routine is off."), and the press's own `already_pressed`, `press_expired`, `press_clock` and `too_many_presses`, none sent again by itself. Practice makes a job of the routine's member, whose ask, for work that asks first, waits in Needs you |
| `routine.propose` | the owner's words as a routine to confirm (item 237t), with `request`, the page's id for that one Enter. Connected reads them through the workspace's free allowance (item 237t2, `src/runtime/http/routineWords.ts`): `POST /v1/buddy/hosted/routine` with `{ requestId, words }`, whose answer is only the reading, made into the card by `proposalOf` (the package's `createRoutine`). It says off, spent, unreachable, no consent and "we could not confirm" each in its own words, and `needs_model` only for an API with no such route. Practice reads a few English shapes itself (`src/runtime/mock/routineWords.ts`) and says what it could not read |
| `memory.list` | what the team knows, `GET /v1/memory`, for the shop the switcher shows, read live when the page asks and kept nowhere (Customize › Memory and routines, below) |
| `memory.remember`, `memory.confirm`, `memory.correct` | the owner's say over a fact, to `POST /v1/memory/remember`, `/confirm` or `/correct`, with the shop its list was read for |
| `memory.removal`, `memory.removalDecision`, `memory.forget` | open an exact server request, settle the owner's press once, then consume its yes with Forget |
| `connections.list` | the shop's site sign-ins and outposts, `GET /v1/vault/sign-ins` and `GET /v1/vault/outposts`, for Customize › Connections (below) |
| `connections.add`, `connections.password`, `connections.members`, `connections.rename`, `connections.remove` | the owner's change, to `POST /v1/vault/sign-ins`, `/v1/vault/sign-ins/password`, `/v1/vault/sign-ins/members`, `/v1/vault/outposts/rename` or `/remove` (below) |
| `people.list` | who can use Manut AI for the shop the switcher shows, `GET /v1/people`, including each helper's `lastSeenAt` (newest open device activity or null, item 327b), for Settings › People and My team › People (below) |
| `people.inviteApproval`, `people.inviteApprovalDecision`, `people.invite`, `people.cancelInvite`, `people.remove`, `people.setAway`, `people.clearAway` | the owner's change, to `POST /v1/people/invites/approval`, `/invites/approval/decision`, `/invites` (consuming the approved invite ask atomically when `approval` is given, item 327b), `/invites/revoke`, `/remove`, `/away` or `/away/clear` (below) |
| `people.allowHours`, `people.security`, `people.signOutDevice` | the owner's grant of usual hours to one helper, `POST /v1/people/grants`; each helper's devices for Settings › Shop › Security, `GET /v1/people/security`; and signing one out, `POST /v1/people/devices/sign-out` (item 237k, `docs/people.md`, "Usual hours and the Security page"). A shop the person only helps at is refused `owner_only` with nothing sent |
| `people.mine`, `people.setHours` | the person's own usual hours at a shop they help at, `GET /v1/people/me` and `POST /v1/people/me/hours`, with that shop's helper session (item 237k). A shop they own is refused `helper_only` with nothing sent |
| `consent.read` | whether the team may work for the shop the switcher shows in the cloud, `GET /v1/consent/cloud`, for Settings › Shop › Permission (below). A shop the person only helps at is refused `owner_only` with nothing sent |
| `consent.set` | the owner's switch, to `PUT /v1/consent/cloud` with exactly `{ enabled }` and the session of the shop the consent was read for (below) |
| `budget.read` | the side menu's budget pill (item 247b): the month, spend and cap in whole satang of the shop the switcher shows, `GET /v1/budget` with that shop's own owner session. A shop the person only helps at is refused `owner_only` with nothing sent (this build is not told a helper's grants), a person in no shop is refused `no_shop` and Practice `no_budget`, each with nothing sent, and nothing is sent while only a kept read is shown. Any refusal draws no pill |
| `chat.attach` | Manut only, for a shop the person owns: a file held in memory for the next message and answered with an `id`. It is a text file (UTF-8, no NUL byte, 1 to 20,000 characters; item 238d) or a PNG, JPEG or WebP picture or a PDF of at most 3 MiB, told by its first bytes (item 238j4); anything else is refused in words, with nothing held. `chat.send` names the id in `files` (at most one), and the file is posted as the message's `file`, never inside `text`, in the main chat or in a chat of its own (item 383c4a). Every held file is dropped at the next send, at a shop switch and at sign-out (`docs/connected-writes.md`, 3; `docs/buddy-files.md`) |
| every other write (`chat.steer`, `automations.add`, `jobs.replay`, …) | refused with `not_yet` and a translated "Not yet: Connected mode answers approvals, looks after what your team knows and its routines, and manages Connections and People for now." Nothing is sent to the API. Each one an owner needs is designed, in the order an owner meets it, in `docs/connected-writes.md` (item 238) |

The runtime's capabilities are `automations`, `rename`, `chatJobs` and `threadFiles`, so the Automations page shows, the owner can
rename a member, what a person types for Manut may be read as a request for the team (Words that may be a request, below), a message in
a chat of its own may carry a file, and the screens that need a runtime on this computer (other places, plugins, restarts, coding-CLI
logins) stay hidden. So does the line that says a member has no model yet (`models`), since the API chooses what answers. The one
model menu is for the person who owns the workspace: what they pick answers in every chat with Manut (item 238ib), so his main chat and
each chat of his own have it (`picksTeamModel` in `src/chat/model/teamModel.ts`, item 383c4a).
Nor does it take a message for a member other than Buddy (`memberChats`), so Home's box offers nobody else to send to but Kit on
this Mac, whose work goes to no runtime (item 382b).

`threadFiles` says whether a file may go with a message in a chat of its own (item 383c4a). `chat.attach` names no chat. Connected
answers with an id for the message to name, and Practice with a line for the message to carry, so with either the file goes with the
message it was picked for, whichever chat that is. A gateway keeps the file for the main chat's next message instead, so there a chat of
its own offers none, and what is typed to Manut on Home goes to his main chat, since Home's box takes files. With the other two each
thing asked there is a chat of its own (item 383c4b).

While anyone is connected the shop is read again every minute, and a list asked for more than 15 seconds after the
last read is read again first. What changed between two reads becomes the events the store already follows: a new
waiting request is an `approval.request` (one per revision); one that left is a `prompt.expired` (`timeout` when its
action expired, `cancelled` when its task is gone or the request was asked again at a new revision, `resolved` when it
was decided, with the API's own words in `note` when the person's answer here was refused, and, when nobody here answered it, the
words of how its request was settled from the shop's recent requests, read once for each shop that has such an ask: When nobody
here answered it, below); a new or vanished task is
`thread.added` or `thread.removed`; a
new attention item is a `message` in Buddy's chat; a schedule or team routine change is `routines.update`; the team
changing (a member starting or stopping work, Pause everyone, a member switched on or off) is `bots.update`. A task already listed changes its row only when the list is read again (after a reconnect or a
restart). While the API's live feed is on, a ping from any shop the read shows brings that read, and the events it emits, forward
to within seconds (The live feed, below); a row of a task already listed still changes only when its list is read again. A task that falls out of the newest 50 as newer ones are made
is `thread.removed`, as a task that is gone; it is no thread of Buddy's, but once Show older has read older tasks it stays a job and
in the activity log (Older tasks, below).

Not read in this slice: `/v1/tasks/:id` and its events and actions one by one, `/v1/companies/*`, `/v1/health`, and since
the task list `/v1/tenant/export`, which the desktop has no page to ask for. A shop the person owns is read differently:
below. `/v1/consent/cloud` is read since item 232, by Settings › Shop › Permission alone (below).

## Answering approvals

Built on `feat/desktop-answers-approvals` (`src/runtime/http/approvals.ts`, `answer.ts`, `host.ts`, `session.ts`).
The API side is `apps/api/src/approvals.ts` (docs/pilot-api.md, "Approvals for a session" and "Deciding from a session").

### Where the asks come from

- **approval-core's records, decoded by approval-core.** Each entry of `GET /v1/approvals?state=open` is read with
  `decodeRecord` and `decodeStanding` from `@manut/approval-core`, and answered with `toKnownRequest`, never by hand.
  Each request still open is one ask in Buddy's chat, so Needs you and Home show it. An action a task lists as
  proposed but no request decides is not an ask: nothing on this path could decide it (it still shows in its task's
  notes, "waiting for you").
- **The exact action.** A reply's ask says the reply's own words from its request ("Send on LINE: “…”"). A worker's
  request carries no words, so its ask says its action's, from its task in the task list ("Create a Linear issue: “…”"),
  as it said them from the export before. Otherwise, a task older than the newest 50 among them (also one Show older has read: an ask's words
  come from the newest read's tasks), it says the operation and where it goes, as the API wrote them. A request's `detail` is cut down to the words the card
  shows (the action id, the operation, where it goes, the customer it goes to, the text) before anything keeps it.
- **The message, apart from the action.** The card draws a reply or a message as words to a person (item 380b), from the ask's own fields:
  `copy_text` (or `words`, where the runtime can change them), never cut out of `command`. `how` says how the words go ("Send on LINE") over
  them, from the action's operation; an ask that carries none has its whole `command` there. `amount_satang` is the sum a payment's button
  names: a whole number of satang above zero, up to `Number.MAX_SAFE_INTEGER`. Any other value is left out, and the button says
  Approve, as it does for a refund and a changed order, which are `money` too and carry none. No runtime sends one: neither the API's
  records nor Practice's carry a sum of their own.
- **The revision the person saw.** An ask's id is `<requestId>@<revision>`. The store keeps one card per id, so a
  request revised since is a new card, and the old one closes with "It changed since you saw it. Answer the new
  version". An answer always names the revision in its card's id, never a later one the person has not seen.
- **What this build does not know.** A kind, an option's effect, a record's status or a standing's state it does not
  know is kept as approval-core keeps it (an `unknown` value with the text sent), never dropped: the ask is shown with
  its exact action, offers no answer (`outdated` on the ask, no choices) and says
  "Update the app to answer this", online and offline; the runtime refuses an answer to it and sends nothing. A request
  that offers more than one option of the same effect is treated the same, since each answer the card shows must be
  exactly one option.

### Answering

- **One path.** The card's buttons and Approve on a notification both call `settleApproval` (`src/chat/cards/respond.ts`), the
  store's `respondApproval`, which sends `approval.respond` to the runtime. The host's `answer` is the only code that
  sends a decision.
- **By what it does, never by label.** Allow once is the request's one option that approves, Deny its one option that
  declines. Allow for session and Allow always are never offered and are refused: approval-core has no standing
  approval.
- **Exactly `{ optionId, seenRevision }`.** `POST /v1/approvals/{requestId}/decision` (the id one path segment), with
  the session's bearer token, which the shell's `api_request` keeps apart from the address and the body. No role and no
  `decidedBy`: the API takes who decides from the session (the shop's own session decides as the owner,
  `owner-session`), and refuses a body with anything else.
- **Refused here, with nothing sent:** an ask id the runtime did not make, or for a request the latest read does not
  hold (`not_found`); a card whose revision the latest read has moved past (`changed`); an ask this build cannot answer
  (`update_app`); a choice the request does not offer (`not_offered`); and, while only a kept read is shown, every ask
  ("Connect to answer this").
- **Answered only when the API says so.** The card is marked answered, with the choice, only after a 200 whose
  `result.ok` is true. No answer at all is never taken for one either way.
- **Read again after every answer.** Once the API has answered, the shop is read again at once (a read already on its
  way is waited out first), so Needs you, the card and the task's notes show what the API holds, and the card of a
  request that is over closes in the API's words. A task's row in History changes its `needs` dot only when the list
  is read again, as before.
- **The session's rules for the write** (`ApiSession.write`): refreshed five minutes before expiry like a read; a 401
  gets one refresh and one resend of the same body, which is safe because the API answers 401 from the session before
  it reads the body; a request that got no answer (offline, timed out, a 5xx) is never sent again from here, since the
  API may have it.

### What the person reads

| The API answered | Words (under the card, and on Home's row) | The card |
| --- | --- | --- |
| 200, `result.ok` | | "Allowed once" or "Denied" |
| 403 `not_permitted` | "Only the owner can approve money", "… public posts", "Only the owner can confirm that a payment arrived", "Only the owner can approve changes to the shop's own records" (a command), else "Only the owner can decide this" | stays open for the owner |
| 409 `already_decided` | "Already decided by Mint at 19:42"; "… by you …" (the shop's own session), "… from your LINE link …" (the owner's link), "… by a helper …" (a helper whose name this app was not told), "Already decided at 19:42" (a role this build does not know) | closes with those words |
| 409 `changed` | "It changed since you saw it. Answer the new version" | closes; the new version is a card of its own |
| 409 `superseded` | "No longer asked: the work it was for has stopped" (its attempt or turn ended), "Withdrawn: the team took it back" | closes |
| 410 `expired` | "Expired at 19:42" | closes as timed out |
| 404 `not_found` | "That is not in this shop any more." | closes |
| 403 `consent_required` | "The shop has not agreed yet to let Manut AI send for it" | stays open |
| 403 `feature_disabled` | "Answering is switched off on this API for now" | stays open |
| 400 `invalid_request`, `not_offered`, any other 4xx | "The API could not read the answer, so nothing was decided", "That answer is not offered here", "The API did not take this answer, so nothing was decided" | stays open |
| 401 `removed` | "The owner removed you on Sunday, November 22. Ask them if this is a mistake" | the session ends here, with the kept read |
| 401, twice | "Signed out. Sign in under Settings › General." | |
| no answer, a 5xx, a body that does not say | "No reply from the API. Checking whether your answer arrived" | the read that follows says where it stands |

A time is "19:42" on its own day and "Nov 22 19:42" on another. A helper is named by the name the owner gave them when
the listing has told this app (a note they passed on carries it); the session routes give no other way to a helper's
name yet. A card closes in these words through the protocol's `prompt.expired`, which now carries an optional `note`
the store keeps on the card (`expiredNote`).

### When nobody here answered it

Built on `feat/how-decided` (December item 55): `src/runtime/http/decided.ts` (the words), `host.ts` (`emitLeft`, `closeFromRecent`,
`readRecent`, `settledClosings`) and `answer.ts` (`whoDecided`, `expiredWords` and `supersededWords`, which this and the answer path say
alike). Before it, an ask decided anywhere but this app (the web app, the owner's link page, another device, a helper) closed as
"Answered elsewhere": a shop session reads no tasks, so nothing here could tell a decision from a withdrawal, or say which way it went.

- **One read.** When a read finds asks that left the open approvals and the person did not answer them here, the host asks the shop's
  recent requests how each was settled: `GET /v1/approvals?state=recent`, with no `limit`, so the API's own newest 50 requests that
  stopped waiting, newest asked first, each as approval-core's record and where it stands (`docs/pilot-api.md`, "Approvals for a
  session"). It is read once for each shop that has such an ask, all at the same time, with that shop's own session, or with the
  sign-in's for a person in no shop: at most one read for each shop for each of the minute's reads, and none when no ask left. It is
  a read and nothing else. Nothing here decides, answers or passes on anything, so approval-core's rules (the decide route) stay the
  only way round a request.
- **When it is not made.** For an ask the person answered here: a refusal closes it in the API's own words, and an answer the API took
  is now kept as a closing too, `resolved` (the store has marked the card answered, and `prompt.expired` leaves an answered card as it
  is), so the read that finds the ask gone has nothing to look up. For a request asked again at another revision ("It changed since you
  saw it. Answer the new version": it is still open, and its new version is an ask of its own). For a shop the person's place in ended
  (its asks close in the words that say when, and its session is gone). And when no ask left.
- **Held a few seconds.** The card stays open for the read for 4 seconds at most (`LEFT_READ_MS`). It then closes as it always did
  (`resolved` when the action was decided, `timeout` when it ran out of time, `cancelled` when its task is gone, with no words of its
  own) in every case the read does not speak for: it has not answered by then, fails, answers anything but that list (the open list,
  or a body with no list in it), does not list the request, lists it at another revision than the card showed, says it still
  waits, or says it stands in a way this build does not know. An answer that comes later is never used, and each card closes
  once. One shop's slow read does not hold another shop's cards. A person who signs out, or an app that lets go of the runtime,
  while a read is on its way, closes nothing. If saying how fails for any reason, the card closes as it did before.
- **The words** (`rt.how.*` in en, ko, ja and zh; the others are the answer path's own):

  | Where the record says the request stands | The card closes as | Words |
  | --- | --- | --- |
  | decided, by an option whose effect is approve | `resolved` | "Approved by you at 19:42", "Approved from your LINE link at 19:42", "Approved by Noi at 19:42", "Approved by Mint at 19:42", "Approved by a helper at 19:42", "Approved at 19:42" |
  | decided, by an option whose effect is decline | `resolved` | the same, with "Declined" |
  | decided, by an option the request does not offer, offers twice or whose effect this build does not know | `resolved` | "Already decided by you at 19:42" (the answer path's own words, with no verb) |
  | decided, with no time | `resolved` | "Approved" or "Declined": who is not said either, as "Already decided" does not |
  | withdrawn | `cancelled` | "Withdrawn: the team took it back" |
  | superseded, its attempt or turn ended | `cancelled` | "No longer asked: the work it was for has stopped" |
  | superseded, any other reason | `cancelled` | "No longer waiting for an answer" |
  | expired | `timeout` | "Expired at 19:42", or "Timed out" when the API said no time |

  A time is "19:42" on its own day and "Nov 22 19:42" on another, as everywhere else.
- **Approved or declined is what the option does.** The request's one option with the decision's id says its effect (`approve` or
  `decline`, approval-core's own), and that is read; never the option's id or its label, which can be any words in any language, and a
  request can offer an option called "decline" that approves. The record's own decision is read when the standing is one this build
  does not know, and the standing's when the record's status is one it does not know.
- **Who.** From the decision's `role` and `decidedBy`, which the API takes from the session. The owner's own session or account is "you"
  to the owner, and the owner's name to a helper reading it ("Approved by Noi"; to a helper the owner's decision is never "yours"); the
  owner's link on LINE is "from your LINE link" to the owner. A helper is named by the name a note they passed on carries
  (`passedOn`: in the shop's open list as the app held it, or in the recent list), the one place this app learns a helper's name; the
  shop's people record is not read for it (`GET /v1/people` is the owner's alone, and a second request). Otherwise it is "a helper". A
  role this build does not know is no one in particular, and the words say none. A helper reading another helper's decision may be
  reading their own on another device, so "a helper" is all that can be said. The words never say "on another device" either: the
  API names no device, and an answer this app sent whose reply was lost reaches the read as the owner's own, so "by you" is true of it
  and of a decision made on a phone alike.
- **Ended work.** A request superseded because its attempt or turn ended says "No longer asked: the work it was for has stopped", the
  decide route's own words for the same standing, and not that a newer ask replaced it: approval-core says only that the attempt or
  turn that asked no longer holds the task, and a newer ask may not exist.
- **The revision.** A record at another revision than the card showed says nothing, and the card closes as it did before: a request
  revised after the card was shown and then decided was decided at other words than the card showed, and "Approved" on the old card
  would say the exact words it showed were approved.
- **Only what the API's list holds.** It lists the newest 50 requests that stopped waiting, by when they were asked. A request asked
  before all of them (a busy shop, an ask that waited a long time) is not listed, and its card closes as it did before; `&limit=`
  (up to 200) would reach further, at more reading on the API's side. A helper's name with a decision stays an ask of the API (Next
  slices, 3), so a helper who decided a reply is "a helper" unless they passed something else on.
- **Order.** A closing that waits for the read comes after the other changes the same read shows (a task gone, a new ask); every
  other closing is as soon as the read is taken, as it was.
- **What is kept.** Nothing. The read is not kept in the snapshot or the offline cache (whose version did not change for it), and the
  words are not kept. An ask the kept read showed, and that is not waiting when the API answers again, closes in how it left by the same read, as
  any other. Practice is unchanged: its demo settles its own asks and reaches no API.
- **A helper's refused answer.** The same words now name the owner, where a helper's answer refused because the owner decided first
  said "Already decided by you" or "from your LINE link" (`AnswerContext.owner`, set for a shop where the person is a helper).
- **Tests.** `decided.test.ts` (every closing in the table, the option read by its effect, who, the revision, every record that does not
  speak, the words in four languages) and `decided.host.test.ts` (the runtime end to end over a fake API that lists recent requests as
  apps/api does: each closing under the app's own store, one read for several asks, one for each shop with that shop's session, no read
  when none left or for an ask answered here or asked again or for a shop left, every way the read can say nothing, the wait cut at
  4 seconds with a late answer unused, a sign-out or a stop while it is on the way, a failure in saying how, the person's place in a
  shop ending in the read, and the file on disk the same whether or not the read said how); `several.test.ts` (a helper's refused answer
  names the owner, and the owner's own is "you"); `e2e/google-sheets.spec.ts` (Connected over a stubbed shell: Ton's request settled four
  ways elsewhere and one read that fails, the page's clock moved by hand).

### From a notification

The canvas allows one answer from a notification: "A message request can be approved from the notification", and
"Money never from a notification". Every notification the desktop shows goes through `@manut/notify-rules`
(`src/lib/outside.ts`, `src/lib/notify.ts`), which decides from the request's approval-core kind (the connected runtime's
asks carry it in the protocol event's `kind`; any other ask has none and is owner-only):

- A `message` or a `reply` carries Look first and Approve. Money, public posts, payments, commands and any kind this build
  does not know carry Look first and Later, and nothing that could approve. No notification carries Approve while
  Settings' Hide details is on, or for an ask the card itself offers no Allow once (Update the app to answer this).
- **Approve needs the exact action, whole.** A body that is not the card's exact action, unchanged (cut to fit, a link
  shortened to its host, marks dropped), or that is too long for the system to show whole, is a hidden detail, so it
  carries Look first only: an owner must not approve words they never saw. notify-rules measures it: one line of at most
  72 columns (`WHOLE_COLUMNS`), a wide letter counting two and a mark on a letter none. A browser write's sentence
  (`docs/browser-control.md`) always holds links, so its notification never carries Approve.
- **Approve is the card's own Allow once.** `approveFromNotification` (`store.ts`) calls `settleApproval`, the one path every
  button uses, so the host's `answer` sends exactly `{ optionId, seenRevision }` for the revision the notification named,
  through the decide route, and never a role. If the request is not waiting any more, or the answer is refused, or no word
  came back, the app comes forward on that card (from the menu bar or minimised too) and the card says what happened under
  its buttons, in the API's words (`src/chat/cards/askNote.ts`). A notification answers once; a second press is ignored.
- Look first opens the app on that request, scrolled into view and focused; a click on the notification itself is Look first.
  Later only dismisses.
- Nothing is shown in quiet hours (the request waits in the app), and an ask notifies once per id and revision.
- `src/lib/notify.ask.test.ts` pins all of it for every approval kind, end to end over the fake API, and
  `src/lib/notify.outside.test.ts` pins what reaches the system.

What the plugin does on macOS, read from its installed sources (`@tauri-apps/plugin-notification` 2.8.1,
`tauri-plugin-notification` 2.8.0, `notify-rust` 4.19.0; not run in a live app): a notification shows its action type's
buttons only if an `onAction` listener existed when it was shown, so the page listens once before its first notification;
two or more buttons fold into an "Options" menu, and a click on that menu button itself reports the first button, so the
system is given Approve last; the pressed button is reported by id (`tap` for a click on the notification). The window
badge and Look first need `core:window:allow-set-badge-count`, `allow-show`, `allow-unminimize` and `allow-set-focus`
(`src-tauri/capabilities/default.json`); no Rust changed.

### Offline

As before: an ask from the kept read is shown with its exact action, cannot be answered ("Connect to answer this"),
and nothing is queued or sent later. The cache keeps the open requests as approval-core's wire JSON, their detail cut to
the card's words, with any note passed on, and reads them back with the same decoders as the live read; every version of
the file since 2 keeps them, and the current one is 6 (The offline cache, below). An ask this build cannot answer says
"Update the app to answer this" offline too.

### What a real owner needs

- **A sign-in that reaches their shop.** The answering path is the real one, but the desktop can only sign in by hand
  with a test identity today (Signing in, below), and a pilot shop is a tenant of its own (`pilot:<uuid>`) that no
  session can carry. So an owner needs real sign-in (Sign in with Apple in the app, or LINE Login, which is parked) and
  the API's link from their identity to their shop. With a session for the shop, the desktop decides as the owner, once
  the shop has consented and the API's `officeCloud` and `officeExternalWrites` switches are on.
- **Helpers on the desktop.** Built since (Several shops, and A shop the person helps at, below): a person who helps at a
  shop holds a helper session for it (`mhs1.`, from `POST /v1/shops/session`), decides its messages and replies, passes the
  rest on to the owner, and is shown the owner's pages as the owner's.
- **How it was tested.** The desktop's tests use a fake API whose answers are built with approval-core's own encoders,
  as the API builds them (`approvalJson` in `testkit.ts`); the routes themselves are tested in real workerd in
  `apps/api` (`approvals-route.test.ts`, `session-decisions.test.ts`). By hand, the local API and test identity of
  Signing in, below, reach the routes, but nothing waits for that tenant: a request is opened by a reply proposed
  through a LINE connection (parked) or by a worker's run, which only the operator's `POST /v1/admin/workers/run` starts,
  for a pilot shop no session can carry.

## Several shops

Built on `feat/desktop-shop-switcher` (`src/runtime/http/shops.ts`, `host.ts`, `session.ts`, `cache.ts`, `view.ts`), the
desktop's slice of `docs/several-shops.md`. The API side is `apps/api/src/shops.ts` and `people.ts` (`docs/pilot-api.md`,
"Several shops").

- **The list.** Every read starts with `GET /v1/shops`, with the sign-in. An API from before shops answers it 404, which
  reads as none. In none, the read is the signed-in tenant's, as above; in some, the signed-in tenant is not read at all.
- **A session per shop.** Each shop is opened with `POST /v1/shops/session` and exactly `{ shop }`, with the sign-in (its
  refresh rules apply). The answer's role and token, and its end, are kept with the sign-in in the keychain item, under
  the shop's id (Where the tokens live, below). A shop's requests carry only its own session. A session within a minute of
  its 30 days is opened again before it is sent; one the API answers 401 for any reason but `removed` or `unlinked` is
  opened again once and the request sent once more, a decision too, since the API answers 401 from the credential before
  it reads the body. Two requests that find it ended open it once.
- **What a shop reads.** `GET /v1/approvals?state=open`, with its own session. A shop the person owns is read whole as
  well (A shop the person owns, below): its task list, schedules, attention items and routines, with the same session,
  and its helpers' devices (A helper's new device, below). A shop they help at is read for its asks and nothing else: what a helper sees is the
  owner's call, so it shows Buddy and its asks, and each page that is the owner's says whose it is (A shop the person helps at, below). Every listed shop is
  read each time, at once; one shop that fails (offline, 5xx) fails the whole read, and the kept read stands in for all of
  them.
- **One Needs you.** Every shop's open requests are asks in Buddy's chat, sorted by when each was asked (the protocol
  event's new `asked_at`, which the card keeps as its time). An ask's id is `<shop>/<requestId>@<revision>`, the shop
  written as `encodeURIComponent` writes it, so two shops' asks never share a card and an answer finds its shop from the
  card alone. The event names the shop (`shop`: id, name, owner, the person's role) and, where the role may not decide
  the kind (`mayDecide`), offers no choices and `pass_on` instead; a note passed on rides as `passed_on`. A read that
  shows a waiting ask differently (a note passed on since, a role that moved) sends it again, and the open card takes the
  new fields.
- **Answering.** `approval.respond` on a shop's ask goes to that shop's decide route with that shop's session, exactly
  `{ optionId, seenRevision }`, as above. It is refused here, with nothing sent, when the role there may not decide the
  kind ("Only Noi can approve money"). `approval.pass_on` (new) sends `POST /v1/approvals/{id}/pass-on` with exactly
  `{ note }`, trimmed, with that shop's session; refused here for an owner ("Only a helper passes a request on"), a kind
  the helper decides ("You can decide this one yourself"), a request passed on already, and a note that is empty or over
  500 characters. While only a kept read is shown both answer "Connect to answer this". The shop the switcher shows never
  enters either path.
- **Switching.** `shops.list` gives the shops (owned first), the one viewed and the ones whose place ended this run;
  `shops.switch` changes the one viewed and sends `shops.update`. Nothing new is read for a switch. The store then drops
  what the last shop's pages showed (chats but for the shops' asks, threads, schedules, places) and reads every page again.
- **Making a shop** (`shops.make`, `src/runtime/makeShop.ts`; `docs/several-shops.md`, "A shop its owner makes"). `POST
  /v1/shops/new` with the sign-in and exactly `{ name, ownerName, template }`; a name or a kind the API would refuse is
  refused here with nothing sent. The owner session the API answers is kept in the keychain item with the sign-in, as an
  opened shop's is, the new shop becomes the one viewed, and the read that follows lists it before the op answers. A refusal
  keeps the API's code (`sign_ups_closed`, `too_many_shops` and the rest), and a request that got no answer is never sent
  again. Practice makes the shop in memory, with nothing sent.
- **A place that ended.** 401 `removed` or `unlinked` from a shop's session drops its session and kept read at once and
  closes its asks in words that say when. Each read also looks once, with its own session, at a shop it holds a session
  for that the list no longer has, to say why and when, then drops it. `shops.update` follows either.
- **A helper's new device** (`devices.ts`; `docs/people.md`, "A helper's new device"). After each read is taken, a shop the
  person owns is asked `GET /v1/people/devices` with its own session, in the background, so a slow or failing route never
  holds back the read. A shop they help at is never asked: the API answers a helper's session 403. The answer lists one sign-in for each helper session opened, signed out or not, as `{ id,
  helperId, name, openedAt }`. The host says each one it has not said yet as the protocol's `device.new` (the helper's
  name, the shop, when), once, oldest first. The first look at a shop says none, so a first run does not ring for every
  helper. What it has seen is the ids listed, per shop, in this computer's own storage (`manut.devices.seen`, at most 200
  for a shop). It is not in the kept read, which lasts 7 days and goes at sign-out, and it is no secret, so not in the
  keychain. A shop the person leaves, or no longer owns, takes it with it; signing out leaves it. A read of the devices
  that fails (offline, 5xx, a refusal, an answer this build cannot read) says and forgets nothing, as does one that
  answers after the person signed out. The store shows each one with `showNewDevice` (`notify.ts`) as "Mint signed in on a new device",
  through `showOutside` and notify-rules: quiet hours never silence it and Hide details hides who and where. Look first (and a
  click on the notification) brings the app forward and opens Settings › People for that shop, where its owner can remove
  access (`openPeopleOf`, `store.ts`: it shows the shop, then opens the page, and opens no page when the shop could not be
  shown); the notification is as it was. Later only dismisses. "Notify me" off switches it off, as every notification.
- **Signing out** ends each shop session with `POST /v1/shops/session/end` (the session as the bearer, exactly `{}`),
  together with `DELETE /v1/auth/session`, then clears the keychain item and the kept read whatever the API said; Settings
  says the API was not told when any of them got no answer. A sign-in the API ends has its shop sessions ended the same
  way, without waiting.
- **This Mac's outpost** (`outpost.ts`; `docs/browser-control.md`, "This Mac for the shop the switcher shows"). Register
  this Mac goes with the owner session of the shop the switcher shows, through the host's owner link
  (`HttpHost.ownerLink`, `ShopSessions.writeVia`) and the shell's own command, or with the sign-in while the person is in
  no shops; a shop they help at is refused here with nothing sent. `followSignIn` hears the sign-in and the shop sessions
  held (`ApiSession.onShops`, which also fires as a sign-out lets the sign-in go) and tells the shell every tenant the
  person acts for as owner (`outpost_signed_in` with `tenants`): the signed-in tenant and each shop whose owner session is
  held and has not ended. The shell runs the outpost while the shop its keychain item is for is among them. Calls go one
  at a time, the latest, never twice the same, and the follower looks again when the first of those sessions ends.

## A shop the person owns

Built on `feat/connected-whole-shop` (`src/runtime/http/shop.ts`, `shops.ts`, `view.ts`, `work.ts`, `customize.ts`,
`host.ts`, `cache.ts`), the desktop's half of `docs/several-shops.md`, slice 4. Before it a pilot shop showed only its
asks, Mission Control showed Buddy alone, and every write but an answer was "not yet".

- **What it reads.** Each read asks a shop the person owns, with its own owner session (`mos1.`) and at once, for what
  waits there (`GET /v1/approvals?state=open`), its newest tasks from the task list (`GET /v1/tasks`, two pages of 25 at
  most: each task with its actions, each member's run, the newest draft one wrote, and the entries of its log the screens
  read), its schedules (`GET /v1/schedules`), its attention items (`GET /v1/inbound/attention`) and its team with its
  routines (`GET /v1/routines`). Until 24 Nov 2026 the tasks, schedules and attention items came from the shop's export,
  every task's whole history read every minute; the API now answers an owner session on the schedules and attention
  routes with what the export carried, and the desktop never reads the export (`docs/decisions.md`). A schedule that names
  a `routineId` is that routine's clock and is not listed twice. A shop the person helps at is read for its asks only,
  and every one of those reads answers a helper's session 403 `owner_only`, which reads as "asks only" rather than a
  failure. Anything else that fails (offline, a 5xx, a page of the list that cannot be read) fails the whole read, as
  before: half a shop is never shown as the whole one. A deleted shop's list (404 `tenant_deleted`) reads as no tasks.
- **What the list carries, and what it does not.** Every screen shows what it showed from the export, for a shop of 50
  tasks or fewer (`screens.test.ts` pins each one as the export showed it): Mission Control's team and jobs, the job view,
  History's rows and chips, each task's notes, the activity log and Needs you's words. A job view shows each run's claim,
  handoff, model, tokens and cost, which the list carries from the log, so opening it reads nothing more; the log itself
  stays in the task. The activity log is the listed tasks' drafts and actions, so its span is the newest 50 tasks, and the older ones once Show older
  has read them (Older tasks, below); it reads nothing of its own.
- **Its pages.** The shop being viewed shows its tasks as Buddy's threads in History, as the signed-in tenant's are;
  opening one shows Buddy's notes, now with the draft a member wrote on it ("Nam's draft, for you to read. Nothing was
  sent."). Buddy's chat shows its attention items and every shop's asks.
- **Its team.** `bots.list` is Buddy, who leads, and then the members `GET /v1/routines` says the shop has on, in
  `@manut/member-grants`' order (Nam, Pim, Ton), each with what they do in the onboarding's words. Kit is not listed: the
  API's team has no Kit, who works on this computer. A member is working while a job of theirs runs (its newest run can
  still act, as apps/api's `endingOf` reads it), and while Pause everyone is on every member but Buddy is `paused`. A
  member's chat is empty and they have no threads: the API keeps no chat with a member, and each task is listed once, as
  Buddy's thread. A member's Schedule tab lists their routines, the timing as cron where the tab can say it in the app's
  language (every day, weekdays, one weekday, one day of the month) and the API's own words otherwise.
- **Mission Control.** A job is a task (`work.ts`): its member is the one whose run has it now (the newest claimed; a job
  passed on is the member it went to), else Buddy. Where it stands: waiting for the owner first; then the member's run
  (running, drafted, checked when a run found nothing to write, failed, unconfirmed when a failed or cancelled run has an `unknown`
  action, cancelled; a run that stopped to ask, once its request is over, stands where its action settled); then its
  actions (sent, approved, unconfirmed when any action is `unknown`, failed, or cancelled when every one was declined or
  ran out of time); then the task's own state (`failed` and `cancelled` become `unconfirmed` for an `unknown` action).
  For a member job with any `unknown` action, `nextOf` and the API's `nextOffers` both withhold retry, skip and restart
  (item 360b). Its timeline is each run's claim and each action's
  proposal, approval and send, at the times the API kept. A job's page shows the goal (the task's objective), the draft as
  what happened, the cost its runs reported in whole satang, how long the runs took (none while one runs or a time is
  missing), and one trace step per run in the API's own codes. No recipient is listed: the API names a customer only by a
  LINE id. The activity log is each draft a member wrote (`drafted`, a new status; a reply's words private), each action
  waiting for the owner (`needs_you`), each one that went out (`sent`, or `posted` for a post), and each one that was
  approved and did not end as sent (item 360): `failed`, the API's `failed`, with a red tag. A
  failed LINE reply says it did not go out, since LINE documents that a refused push sends nothing (`pushLineMessage`);
  any other failed action keeps `rt.ev.undoFailedOther` ("Nothing is known to have gone out.") because older desktops
  still report `submit_refused` for a refusal after the press (item 360b added `submit_refused_after_press` and tightened
  Linear create so only explicit `success: false` settles `failed`). `unconfirmed` is the
  API's `unknown`, a call whose answer was lost or is doubtful, which the line says as "We could not confirm" with an amber
  tag and a note to check before trying again, never as failed and never as done. A line that was
  approved says how, from the decider the API recorded (`approval.by`): "You approved it" for the owner's own, "Allowance:
  you said this may go out without asking" for `allowance:<id>` (approval-core's `allowanceIdOf`), and "Approved before it
  went out" for a helper or a decider the app cannot place ("Approved before we tried it" on a failed or unconfirmed line,
  which must not say it went out). There is no "Automatic" line: task-object.ts records a decider
  wherever it writes `approved`, and a member's draft already says it needs no approval. A failed or unconfirmed line is
  dated when the action was handed to its provider, else when it was approved, else when it was proposed, so that it does
  not drop out of the log for want of a time. The log is newest first, and it claims no span (`keptMonths: null`), since
  the tasks are kept until the shop deletes them. Its CSV is named `activity-YYYY-MM.csv`, writes Date and 24-hour Time
  in the workspace's saved `updates.summary` zone (`updatedAt` present). An unset summary, workspace mismatch, invalid
  zone, error or 2-second timeout falls back to the computer's zone, or UTC if unreadable. Closing the dialog, changing
  options, leaving the page or switching workspace during the read cancels that export. The clock header names the zone
  except for UTC, where "Time" distinguishes it from "Time (UTC)", the full ISO 8601 timestamp to the second with its
  own date (item 360b). The export is one
  file (the shell refuses a body over 32 MiB); the design's split of a log
  over 10,000 lines into one file a month waits for a shell command that saves several files
  (`docs/decisions/360-activity-story.md`). `team.state` is the team, the
  routines a pause would hold and the jobs running now (each one whose request waits in Needs you marked `waiting`), with
  `holds: "jobs"` when the team's read says `jobs: "safe_point"` and `holds: "routines"` otherwise; for a shop the person helps at it is
  refused, "Only Noi can see and change the team at Ran Pa Noi.", and for the signed-in tenant it is still "not yet".
- **The owner's writes.** Pausing and resuming one of the team's routines (Customize's routines, and the Automations
  page's pause for a team routine) is `POST /v1/routines/pause` or `/resume` with exactly `{ routineId }`; Pause everyone
  and Resume everyone are `POST /v1/team/pause` and `/resume` with exactly `{}`. Each goes with its shop's own owner
  session, only for a routine the read lists for that shop, and is refused here with nothing sent for a shop the person
  helps at and for the signed-in tenant. A routine change names the shop its list was read for (`shop`), so it goes with that
  shop's session whichever shop the switcher shows by then, and an op that names none is refused (`not_found`), never read as
  the shop viewed; Pause everyone and the Automations page's pause are for the shop viewed. The API's answer is shown at once
  and the shop is read again. A refusal is said in words ("The API did not make this change, so nothing changed."), and a
  change that got no answer is never sent again from here ("No reply from the API. Checking whether it changed."): the read
  that follows says, and is waited for before the refusal is thrown, so the list the page asks for next is that read. None of
  these sends, posts, pays or deletes anything, and approvals still settle only through the decide route. Making and removing
  a routine and the owner's say over what the team knows are Customize › Memory and routines, below. Buddy's chat is Buddy's
  chat on Connected, below. A schedule of the shop's own and every other write stay "not yet".
- **Pause everyone's words.** Since item 239 apps/api's pause holds the team's routines and stops each running job at its
  next safe point: the worker's next call to its port ends its attempt (`cancelled`, `team_paused`), and no attempt starts
  while paused, a pass-on to another member included. A job whose request waits for the owner is not stopped while it
  waits, since ending it would supersede the request and a pause never cancels or answers an ask, nor while an action the
  owner approved has not begun; held, it may only read and carry out that approved action (once, through the begin gate),
  and every other step answers `team_paused`. Its next step once nothing holds it is its safe point. Resuming starts nothing. A request keeps its own expiry, so the canvas's "Nothing
  expires while the team is paused" is still not said. The team's read says `jobs: "safe_point"`, and with it
  `TeamState.holds` is `jobs`: the page says the canvas's "{names} stop at the next safe point.", "What has already gone
  out stays out." and its hint, and the API's own "A job waiting for your answer keeps waiting. Requests in Needs you keep
  waiting until they expire."; each job still running says it stops at the next safe point or waits for the owner's answer
  (`pause.ts` `pauseWords`, `pausedJobLine`). An API without `jobs`, and an offline copy kept before, read as
  `holds: "routines"`, whose words promise only the routines ("Nam, Pim and Ton run no routines until you resume.", "Jobs
  already running are not stopped."). Practice keeps the canvas's.
- **Offline.** Each shop's record in the kept read holds that shop's own read under its id: its asks, and for a shop the
  person owns its tasks (with each run and the newest draft), schedules, attention items, team and routines, copied field
  by field (since version 5 of the file, from the task list: a task no longer keeps how many entries its log holds, which
  the list does not carry. Version 6 seals the same read. A file of any other version is not read, and the next good read
  writes over it). The viewed shop's work is its record's alone. A record of a shop the person helps at that claims any work, or
  work that is not whole, makes the whole file ignored.
- **Tests.** `owned.test.ts` (the shop whole, its team, its routines, Mission Control, the writes and their refusals, a
  helper's view, offline, and under the app's own store), `work.test.ts` (how a task reads as a job), `mission.test.ts`
  (the signed-in tenant's Mission Control), `screens.test.ts` (every screen as the export showed it, kept in
  `screens.export.json`, now from the list), `shop.test.ts` (the list's pages and cursor, the newest 50, a page that fails),
  `cache.test.ts` (version 6, and every earlier version read as nothing kept), and `serveShops` and `serveShop` in
  `testkit.ts`, which answer the task list as apps/api does (`listedJson`, `taskPage`), an owner's schedules, attention
  items, routines and team writes, and a helper's 403. The API's side is `apps/api/test/task-list.test.ts`. Show older's own tests are in Older tasks, below.

## A shop the person helps at

Built on `feat/helper-session` (December item 69, 25 Nov 2026): `src/lib/shops.ts` (`helpedShop`, `ownersWords`), `src/pages/OwnersOnly.tsx`,
the Team, History, activity log, Automations and Home pages, the account row (`src/sidebar/Sidebar.tsx`), and `answer.ts`. A person who
helps at a shop reads and answers what that shop asks of them with their helper session (`mhs1.`), as an owner does with an owner
session. Before it the runtime already opened, read and answered a helper's shop (Several shops, above), but every page that is the owner's
drew an empty list for it ("No team yet", "Nothing here yet", "Nobody is working") or offered a Pause everyone that could only be refused.

- **In the switcher.** A shop the person helps at is listed after the ones they own, marked "Helper" (as before), and the account row now
  marks it too while it is the shop shown ("Helper" after its name), so a person who only helps at one shop, who has no switcher, knows.
  (Since item 323 the mark is on the workspace's name at the top of the sidebar, which opens the switcher for one shop too.)
  Home says "Helping Noi at Ran Pa Noi" where it says "For Baan Mali" of a shop the person owns. The shop is opened with `POST
  /v1/shops/session` and exactly `{ shop }`, with the sign-in, and the API's record of the person says the role: nothing here chooses it.
  The session is kept, opened again near its 30 days and after any 401 but `removed`, and ended at sign-out, exactly as an owner's is
  (`shops.ts`, `session.ts`).
- **What a helper's session is sent, and nothing else:** `GET /v1/approvals?state=open` with each read (every minute, and sooner when the
  feed pings); `GET /v1/approvals?state=recent` once when one of its asks left with no answer from here (When nobody here answered it,
  above); `POST /v1/feed/ticket` with exactly `{}` for the live feed; `POST /v1/approvals/{id}/decision` with exactly `{ optionId,
  seenRevision }`; `POST /v1/approvals/{id}/pass-on` with exactly `{ note }`; and `POST /v1/shops/session/end` with `{}` at sign-out. These
  are the routes `docs/pilot-api.md` ("A helper's own routes", "The shop's live feed") says a helper session is accepted by. It is never
  sent to the task list, the schedules, the attention items, the routines and the team, what the team knows, the people and their devices,
  the vault and outposts, Google Sheets, the consent or the export: each of those answers it 403 `owner_only` (`helper.test.ts` pins the
  whole list).
- **What each page that is the owner's shows** while the switcher shows the helper's shop. The page knows from the role the runtime's shop
  list gives (`helpedShop`, from the store's `shops`), so it reads nothing to find out and draws nothing a helper's session is refused:

  | Page | Shows | Reads |
  | --- | --- | --- |
  | Team | Buddy, who holds the asks, then "Only Noi sees this. You help at Ran Pa Noi. Its team, what each member is doing and Pause everyone are Noi's. What waits for you there is in Needs you." with Open Needs you. No Pause everyone, no side panel, and the palette offers no pause | none (`team.state` is not asked) |
  | History | the same words for its past work, with Open Needs you; no search and no Activity log button | none of the shop's |
  | Activity log | the same words for its log, under the tabs back to History; no filters, events or export | none (`activity.list` is not asked) |
  | Automations | the same words for its routines, in the page's own empty box; no ask box, suggestions or New buttons | none (the runtime's list for the shop is empty, with nothing sent) |
  | Home | "Helping Noi at Ran Pa Noi" under the greeting, what waits for them there, and nothing of who is at work | none of the shop's |
  | Customize › Memory and routines | as built before: "Only the shop's owner sees and changes what the team knows." and "Only Noi can see and change the team at Ran Pa Noi.", with no form | none (refused here `owner_only`) |
  | Customize › Connections | as built before: the vault's "Only the shop's owner sees and changes its sign-ins and outposts." and this Mac's "Only the shop's owner can use this Mac as its outpost."; Google Sheets is not drawn | none (refused here `owner_only`) |
  | Settings › People | as built before: "Only Noi can see and change who can use Manut AI for Ran Pa Noi. Ask Noi if someone should be added or removed.", then the person's own usual hours (item 237k) | `GET /v1/people/me`, and `POST /v1/people/me/hours` once Noi let them |
  | Settings › Shop › Security | not listed, and a link to it opens General: a helper's devices are their owner's to see | none |
  | Settings › Shop › Permission | not listed, nor in the palette, and a link to it opens General: the API shows a helper nothing of the consent | none |

  The runtime's own refusals stay underneath, in case a page or the palette asks anyway: `team.state`, `team.pause`, `team.resume`, every
  `routine.*`, `jobs.older` (`rt.ownerOnly`, in the owner's and the shop's names), `memory.*`, `connections.*`, `google.*`, `people.*`
  and `consent.*` answer `owner_only` with nothing sent, and `jobs.list`, `activity.list`, `automations.list` and `thread.list` list
  nothing for the shop. So do `chat.send` and `thread.create` (Buddy's chat on Connected, below):
  "Only Noi can chat with Buddy at Ran Pa Noi", since a helper's message would spend the owner's money, and the API refuses a
  helper's session on every chat route.
- **What a helper sees of an ask**, as `docs/people.md` says a helper may: every request that waits there, in Needs you with every other
  shop's and naming its shop; the exact action as its request carries it (a reply's own words; a browser write's sentence; for a worker's
  request, the operation and where it goes, since a helper's session reads no tasks; for Ton's books, that they wait for the owner, with the
  month and the sheet's title and none of the books, which the API already cuts for a helper); "Only Noi can approve money" (or public
  posts, a payment, the shop's own records) where approval-core's `mayDecide` says the helper may not decide it, with Ask Noi to pass it on
  with a note once; "Passed on to Noi" and their note once they did; and how an ask that left was settled, with the owner named ("Declined
  by Noi at 19:42"), never "you".
- **Answering.** Allow once and Deny go through the one path every button takes to the shop's decide route with the helper session, exactly
  `{ optionId, seenRevision }`, and approval-core decides with the role the session holds. Refused here, with nothing sent: a kind only the
  owner decides ("Only Noi can approve money"), a card whose revision the read has moved past ("It changed since you saw it. Answer the new
  version"), and while only a kept read is shown ("Connect to answer this"). Refused by the API, in words: `not_permitted` now names the
  owner to a helper ("Only Noi can decide this", `answer.ts`), where it said "Only the owner can decide this"; `changed`, `expired` and
  `superseded` as for an owner; `already_decided` says who: "Already decided by Noi" for the owner's app, session or LINE link, a helper by
  the name a note they passed on carries ("Already decided by Ploy"), else "Already decided by a helper".
- **Removed.** A 401 `removed` from any of the helper session's requests (a read, an answer, a note passed on, the feed's ticket) drops the
  session and the shop's kept read at once, closes its asks in "You no longer have access to Ran Pa Noi. Noi removed you on Sunday,
  November 22. Ask Noi if this is a mistake", and says the same above the account row until dismissed. A `removed` is never answered by
  opening the shop again; the API's list of the person's shops no longer has it at the next read.
- **Offline.** The kept read holds the least a helper's shop needs to show Needs you while the API cannot be reached: its id, name, owner
  and the person's role, and its open requests as approval-core's wire JSON (the detail cut to the card's words, with any note passed on).
  Nothing of its work: a record of a helper's shop that claims any makes the whole file ignored. It is sealed with the same key and in the
  same file as every other shop's (The offline cache, below), and its asks cannot be answered until the API answers again.
- **The live feed.** The helper's shop has a socket of its own, opened with a ticket its helper session minted, as an owned shop's is; the
  API accepts a helper session there (`docs/pilot-api.md`, "The shop's live feed"). A ping brings the minute's read forward, which reads only
  what waits there.
- **Practice.** Its Ran Pa Noi is a shop the person helps at, so its pages now show the same words as a connected helper's shop; its own
  shop is as it was, and nothing of Practice's runtime changed.
- **What it does not do.** The API was not widened: a helper's session reads only what `docs/people.md` says a helper may. The asks of the
  API it leaves are in Next slices, 3.
- **Tests.** `helper.test.ts` (the runtime end to end over the fake API: the switcher's mark, exactly what a helper's session is sent, every
  owner-only op refused or empty with nothing sent, approved, declined, refused for its kind here and by approval-core, an older revision
  here and from the API, already decided by Noi, by Ploy and by a helper, removal, and what the kept file holds), `src/lib/shops.test.ts`
  (`helpedShop`, `ownersWords` in four languages), `src/pages/OwnersOnly.test.tsx` (each page on the app's own store at Practice's Ran Pa
  Noi and at the person's own shop, and the views in four languages), `e2e/helper-shop.spec.ts` (Connected over a stubbed shell: the
  switcher and the row's mark, Home, Team and History in the owner's words, a reply approved with the helper's own session and money left
  for Noi with nothing sent, and nothing else sent with that session) and `e2e/shops.spec.ts` (the row's mark, and a person who only helps
  at one shop).

## Buddy's chat on Connected

Built on `feat/connected-chat-desktop` (item 102l-2, 27 Nov 2026; `src/runtime/http/chat.ts`, `host.ts`, `view.ts`; the screens'
words in `src/threads/kind.ts`), the desktop's half of `docs/connected-chat.md`, B, over the API's chat of item 102l-1 (`docs/pilot-api.md`,
"Chat"). Before it `chat.send` and `thread.create` answered `not_yet`.

- **A message.** Buddy's main chat, and each conversation, sends one message at a time to `POST /v1/chat/messages`: exactly `{ text }`
  when it makes a new conversation, `{ thread, text }` after, trimmed, with the owner session of the shop the chat is of. Buddy's main
  chat is the shop the switcher showed when the chat was opened (`chat.open`), whichever it shows by the time the person presses Send;
  a chat sent to without being opened is the shop shown. A conversation is the shop it was made or listed for, and Home's ask box makes
  one for each thing asked (`thread.create`, then its first message; item 383c4b). The main chat's first message makes a conversation,
  which is then listed with the others (`thread.added`), and its next messages go to it until the chat is opened again (a restart, a
  switch of shop, a reconnect), when the next message starts another: the chat the person sees then holds none of the earlier one,
  which stays in the list. Two messages sent at once go one after the other, so a message sent while the first is making a conversation
  goes to that conversation, never to a second new one. A message sent while the chat is still opening (its `chat.open` waits for the
  shop's read) belongs to the chat being opened: the opening keeps the conversation it made (item 102l-3, which found the race).
- **An answer that comes late** (item 383c3b) is shown only while the shop its message was sent in is the one shown, and in the main chat
  only while that is still the same chat. The main chat starts empty once its shop is shown again, so there only the conversation is told
  (`thread.added`), and the list has the answer. After a sign-out nothing of it is shown or remembered, and a message that waited behind
  it is not sent.
- **Buddy's answer** is the turn's events, `turn.start`, the answer as a `message` (id `<conversation>/<message>`), `turn.end` with
  `done`, tagged with the conversation (`session`) for a conversation, and only once the API answered. A turn that started before the
  API let the message through would end Failed for a refusal (a Failed line, a sound, a notification), where a refused message is a
  message not sent. While the API works on the answer the chat shows Buddy's typing bubble all the same, with no turn: the runtime
  says it answers a message before the message's request ends (`answersOnSend`, src/runtime), and the chat then draws the bubble
  while the person's newest message is on its way (`answeringOnSend`, chat/parts/Typing.tsx: sent in this run, last in the chat, not
  read, refused or held). A refusal ends it with the message marked not sent. The turn says when its work began (`turn.start`'s
  `since`: the moment the message went), so its line reads how long Buddy took, "Worked for 6s", not "0s". An answer the provider refused with nothing said says "Buddy did not answer this one.", and one cut at its length says so
  after it.
- **Refusals**, each in the person's words, so the store marks the message "Not sent" with the reason, as any failed send; no message is
  queued, retried or sent again from here (a press read as a request is, below), and the API keeps nothing for any of them. `feature_disabled` (and the 404 of an API from
  before the chat): "Buddy's chat is not on for this shop yet." `not_configured`: "Buddy cannot answer yet: the team's model is not set
  up." `budget_exceeded`: the shop's spending limit for the month is reached. `not_counted_in`: the Manut AI team has not added the shop
  to the pilot. `owner_only`: only the owner chats there. `consent_required`: the shop must allow cloud work first. `rate_limited`: at
  most 60 an hour, and the time to try again (`retryAfter`). `thread_full`, `threads_full`, `chats_full`, `text_too_long` with the API's
  limits;
  `thread_not_found`. The gateway's other 5xx (`provider_error`, `meter_unavailable`, `chat_unavailable`): Buddy could not answer, and
  nothing was kept. Signed out: the runtime's own words. Refused here first, with nothing sent: a blank message, one over 8,000 characters once trimmed (counted by
  character), a shop the person helps at (`owner_only`), a person in no shop (`no_shop`), a task (`task_thread`: "This is the team's
  work, kept as Buddy's notes"), a member (`not_yet`), and anything while only a kept read is shown (`offline`).
- **No answer** (item 383c3b) is told by how far the message got. One that never left this computer did not go: it is refused `offline`,
  and the store says "Didn't send". So did one whose sign-in or shop session could not be renewed or opened for it, also after the API
  answered it 401: `offline`, `unavailable`, or the API's own code. One that left and brought nothing back may have been taken, and so
  may one answered with a 5xx that has no code of the API's or with a 200 this build cannot read: it is refused `unconfirmed` ("No answer
  came back, so it is not known whether Manut got this. It was not sent again."), the store marks its row `unsure`, and nobody says
  "Didn't send" of it. Its Try again puts the words back in the box, as any failed send's does. A message the shell itself refuses, such
  as one over its limit for a body, is said as not known too, since the shell has one word for all its other failures.
- **Words that may be a request** (item 383c3c; `src/runtime/http/chatAsk.ts`, and `asked` and `gave` in `chat.ts`). A box where a person
  writes to Manut says of a message that it is only what they typed or said there: a chat's box, `./chat`, and Home's box with either key.
  It does not say so of one it brought other words into: the quote of a message that was found, a note, another chat's context or a folder
  (`onlyTyped` in `src/chat/box/carry.ts`). In a message that is back in its box, sent again or changed, a quote, a note and another
  chat's context are text in front of the words, and are told by that, the context only in the language the app shows then. The store
  passes the mark on as `may_give`, to a runtime with the `chatJobs` capability only. Words of the app's own never say so, nor do words asked again (Regenerate),
  a question about a job, "Something was wrong", words sent on from another chat, or a message with a file. Marked words of at most 500
  characters go to `POST /v1/chat/jobs` first, unless the person has picked a character to answer them: exactly
  `{ requestId, expectedShop, words }`, and `thread` once the chat has a conversation, with one `requestId` for each press of Send. The
  chat shows Manut writing meanwhile, as for any message, and the next message waits behind it. What comes of it is one of these:
  - **A member has the work.** `chat.send` answers with the line as the chat keeps it (`given`), which the store puts under the message.
    Manut says nothing, so there is no turn, and nothing is posted to `POST /v1/chat/messages`. The team's work is read again at once, since
    the line tells how the job stands from there. A line that the chat could not keep, or keeps in another conversation, is shown all the
    same, under an id of this app's (`given-<task>`), with a note that it may not be there when the chat is opened again.
  - **No request in the words.** They go to `POST /v1/chat/messages` with `press`, and Manut's turn counts the time and the cost of both.
  - **Nobody could start** (everyone or the member is paused, the member is not on the team, no consent, or the start failed). The message
    is refused with the reason and keeps its words. They are not sent on: Manut would answer them as if nobody had been asked.
  - **No answer that says what became of the press.** The same press is sent again: at most five times, the last at most 32 seconds after
    the first answer that was lost, and only twice when no answer comes back at all. Each is waited for as any request is, so the last can
    take the shell's 30 seconds more. The API starts one job of a press at most, however often it comes. After that the message is refused
    `unconfirmed` ("No answer came back, so it is not known whether the team has this. Look on My team before you send it again."), and the
    words do not go on as a message. The press is kept in memory for up to an hour, among the newest 20, until the person signs out or the
    app is closed: the same words sent again in that workspace, in any chat, ask about the same press. What its reading cost, when an
    answer said it before the end was known (`start_unconfirmed`), is counted with that end, once.
  - **Not on.** An API that says so, or does not know the route, is asked again after ten minutes, and until then the words go straight to
    Manut, but for the words of a press whose end is not known, which are still asked about. No environment has `chatJobs` on
    (`docs/turning-on.md`).
- **Conversations and tasks.** `thread.list` lists both for the shop the switcher shows, each row marked: `kind: "chat"` for a
  conversation, `kind: "task"` for the team's work. A task's header says `"Team's work"` (`src/threads/kind.ts`), while a
  conversation needs no kind pill since Recents holds chats alone (item 383c4d). History already lists each task once, as its
  job (Team), so a conversation is the one listed under Chat. The side menu's Recents and Search's Recent leave the tasks out,
  since a request would stand there twice, as its conversation and as its job (item 383c4c). A conversation's list is read
  each time the list is asked for; a read that fails lists what this run last knew of them, and nothing is listed while only
  a kept read is shown. A conversation's second line is its title, the owner's first words, until its messages are read.
- **A new conversation** (`thread.create`) is prepared here, with nothing sent: the API makes a conversation only with a message (it
  has no route that makes an empty one, and a model call needs a message), and the store asks for the conversation before the person
  has typed anything. Its first message makes it. It keeps the id the screens gave it (`chat-new-…`) for the rest of the run, and is
  listed by the API's id from the next start.
- **Removal** (items 102l-6 and 172). The existing confirmation stays the person's one place to decide.
  `thread.removal.ask` opens an exact server approval naming the conversation id, displayed title and shop, without deciding it.
  `thread.removal.decide` sends the confirmation's yes or no with its revision. Only then can `thread.remove` consume its matching
  settled yes with `{ id, approval }`, once, transactionally with deleting every message. All three steps use the conversation's
  original shop session; asking and consuming wait behind messages already going to it. An unsent conversation is dropped locally.
  Refusals stay in the question and leave the row for a fresh read to reconcile. Missing, mismatched, expired, declined or consumed
  approvals say "This confirmation cannot remove this conversation. Cancel and choose Remove again." A lost response is uncertain;
  the question never opens a new ask or sends a new yes automatically. A repeated consume uses the same id. Cancel, Escape and the
  veil settle no, waiting for an opening answer if necessary; terminal/session-ended confirmations can be dismissed, transient
  failures stay with their reason. The API rechecks the live owner session in the same transaction as consumption, so ownership
  transfer cannot race the deletion. The steps stay available with chat switched off, and are refused while only a kept read is
  shown. See `docs/pilot-api.md`, "Chat", and `docs/connected-chat.md`, "What 172 changed".
- **What it keeps.** Nothing on disk: the read kept for offline use holds no chat, and the ids, titles and counts of the conversations
  this run knows are in memory only, and go at sign-out.
- **Show older** (item 102l-6). A conversation with more than its newest 50 messages says so in `thread.open` (`older`: the API's `next`,
  the id of the oldest message in the page), and `thread.older` reads the 50 before it with the owner session of the conversation's shop,
  whichever shop the switcher shows by then, giving the next cursor, null at the first message. The store holds the cursor beside the chat
  (`Chat.older`) and puts each page above everything the chat holds, without a message it already has; a chat read again shows its newest
  page and its own cursor. Pages are drawn as `thread.open` draws them (a sent-on mark in front from `sentOnFrom`, no reach block after
  `noted: true`; a page never splits an exchange, as the API's counts are even). Nothing read is kept on disk, and the main chat, which
  shows none of an earlier conversation, has none.
- **What it does not do.** Buddy only talks: nothing here starts, sends, posts, pays or decides anything of the shop's, and approvals
  still settle only through the decide route; the one thing deleted is a conversation with Buddy, only after the person was asked.
  Buddy's chats never say that a model is missing, since the API always has one, and only the workspace's owner has a model menu there
  (above).
- **The reach cards' lines** (items 102l-3 and 102l-5, `docs/connected-chat.md`, "What 102l-3 built" and "What 102l-5 changed";
  `src/jobs/reachMarks.ts`). `chat.send` takes `note`, Buddy's note naming the conversations it may reach, which the store's reach cards
  put beside a message while the chat's list holds one (`src/jobs/buddyReach.ts`), and `sent_on_from`, the title of the conversation the
  words were sent on from, which a Send there or Start conversation card sets. The runtime posts each as a field of its own, `note` and
  `sentOnFrom`, beside the words and never joined to them, so the API names a new conversation by the words and the words have all 8,000
  characters (a longer message is refused `text_too_long` as without a note). Anything the API would refuse of either, a note that is not a
  whole note or a title it would not keep (1 to 120 characters once trimmed, one line, no double quote), is refused `invalid_request` with
  nothing sent. `thread.open` reads a conversation back as the screens draw it: a message with `sentOnFrom` with its mark in front
  (`fromChatText`, as on this Mac), and the reach block of an answer to a message with `noted: true` hidden (an answer that was only the
  block is left out). A conversation's name is the API's.
- **Tests.** `chat.test.ts` (each op over the fake API: the session, the body, the turn, the conversation listed and opened, two at
  once, every refusal in words with one request and no turn, blank and too long, signed out, the store marking a refused message
  "Not sent", offline, a helper's shop, a task told from a conversation, the shop after the switcher moved, removal (exactly `{ id, approval }`, the
  shop it was listed for, queued behind its messages, every refusal, a stale list read, a prepared conversation, the team's work) and
  older messages (the pages, the cursor, the session, the refusals, nothing kept), and nothing kept),
  `src/threads/kind.test.ts` (the words), `src/threads/removeAsk.test.ts`, `RemoveConversation.test.tsx` and `ShowOlderMessages.test.ts`
  (the question and Show older), `src/state/chatOlder.test.ts` (the store's pages), and `ownerChatRoutes` in `testkit.ts`, which answers as
  apps/api's chat does (pages by `before` and `limit`, removal by an exact settled approval).

## Older tasks

Built on `feat/show-older` (December item 52): `src/runtime/http/older.ts` (the rules), `shop.ts`, `shops.ts`, `host.ts`, `work.ts`,
and on the pages `src/pages/older.ts`, `ShowOlder.tsx`, `HistoryPage.tsx` and `ActivityPage.tsx`. Before it, a shop with more than its
newest 50 tasks showed only those, and an owner could not reach older ones.

- **Knowing there are more.** The minute's read keeps the cursor it stopped at (`more`, on the shop's work and on the signed-in
  tenant's read): the cursor the second page gave, which is the id of the last task the list looked at, and none when the list ended
  within the 50. A shop of 50 tasks or fewer has none, so nothing is said of older work. `jobs.list` and `activity.list` say
  `older: "more"` while the shop has older tasks than they hold, and `older: "end"` once Show older has read the last page. A list that
  says nothing (Practice's, a shop of 50 tasks or fewer, a read kept from an earlier run) draws nothing.
- **Reading them.** `jobs.older` reads the next page of 25 (`GET /v1/tasks?limit=25&cursor=`) from that cursor with the shop's own owner
  session, or with the sign-in for a person in no shop, as the minute's read does, and adds those tasks to what the lists show, below
  the newest. Pressed again it reads the page after, from the cursor the last page gave. When a page gives none, the lists say `end`,
  and a press after that asks nothing. Two presses at once are one request. A shop the person only helps at lists no tasks, so Show
  older is refused `owner_only` there, with nothing sent.
- **Keeping them** (`older.ts` holds the rules; each is tested alone, and a random walk of making tasks, reading the shop and pressing
  checks that the list stays whole). The pages are kept in memory for each shop while the app runs, so switching shops loses none,
  and they are never written to disk. The cursor is a task's id, so a task made while a person pages moves no cursor. But each
  minute's read holds the newest 50 as of that minute, so a task made pushes the 50th newest out of it, and that task now lies between
  the new read and the older pages. The minute's read takes the tasks it pushes out into the older list (they are already read, so it
  asks the API for nothing), and no task is skipped. A task in both lists shows once, as the newer read has it. A task the shop deleted
  from the newest read is gone, and is not carried. If the new read holds none of the tasks the last one held (50 or more tasks were
  made in between, after a long sleep above all), the tasks between are unread, so the older pages are let go and Show older starts
  again from the new read's cursor: this is the only way the minute's read drops them. A press notes itself before it is sent, so a
  read that lands while its page is on its way carries into the same list, and the page is added only if it starts where the list's
  older tasks end.
- **What is live is only the newest read's.** An older task shows as it was when it was read. It is a job and has its events in the
  activity log, and `jobs.get` opens it. But it makes no member work, it is no job running now (`bots.list`, `team.state`), and it is no
  thread of Buddy's: `thread.list`, `thread.added` and `thread.removed` follow the newest 50 as before, and an ask's words still come
  from the newest read's tasks. `jobs.list` marks its job `older: true`, so the screens that say from the jobs who works and who needs a
  look (My team, Home and the side menu) pass it over (item 381a).
- **When a page cannot be read.** What is shown stays as it was, and the press fails with words that Try again follows: `offline` for
  no network ("Show older needs a connection."), and `unavailable` for a 5xx, an answer that is not JSON, and a 200 that is not a page
  (a `tasks` list and a `next` that is a cursor or null; it is never read as an empty page, or as the end of the list). Any answer that
  is not a page is handled as the minute's read handles it. A 401 gets one new shop session and one resend. A 401 `removed` or
  `unlinked` ends the person's place in the shop (`depart`: the shop leaves, and its asks close in words that say when). A refused
  sign-in signs the person out. Any other refusal, and a 200 that is not a page, has the shop read again, so what changed shows as the
  minute's read shows it. A 400 `invalid_cursor` (the task the cursor named was deleted) also lets the older pages go, so the next
  press starts from the newest read's cursor.
- **Offline.** While only a kept read is shown, Show older is refused `offline` ("Show older needs a connection.") with nothing sent.
  The read shown while the API cannot be reached is this run's last good read, so the older pages already read stay shown, with Show
  older still offered, and are still there when the API answers. The kept read on disk is as it was: the newest 50 (cache version 5,
  6 now that it is sealed), with no cursor and no older task. After a restart with no network the lists therefore say nothing of older work.
- **The screens.** History and the activity log draw one line under their list ("Only the newest work is shown here. There is older
  work.") with a Show older button. Pressing it reads the page and has the page read its list again, so the filters, the search, the
  event picked and the messages shown stay. A press while one is on its way does nothing, and the button keeps its focus. A page that
  could not be read says why in the runtime's own words (as an alert) and offers Try again. Once the list has no more, the line says
  "That is everything. There is no older work." and there is no button. The activity log still draws it when its newest events are
  none, or the filters leave none, since older work may hold some. The words are in en, ko, ja and zh (`older.*`). On the activity
  log, a press also widens the dates when a range of the last days (today, 7 or 30) would hide what it read: the read after the press
  sets the dates from the day of the oldest event the log holds to today, so the older work shows (`widenFor`, `src/pages/activity.ts`).
  A range of the person's own dates stays, and so do the other filters; going back to the last 7 days is a press of its chip. Mission
  Control's jobs are listed in History (a job for each task, with the threads that are not jobs); Home's and a member's Recent work
  show the newest three by design and say nothing of more (Home's, of those that its two lists over it do not speak of: item 382c).
- **Practice.** The demo's lists never say there is more (its sample shop has 6 jobs), so no screen draws Show older there. Its
  `jobs.older` answers `end`, and its sample data is as it was.
- **Tests.** `older.test.ts` (the rules, and the random walk), `older.host.test.ts` (the runtime end to end over a fake API that pages
  as apps/api does: knowing there are more, the next page and the end, one request for two presses, each shop's own session, the pages
  kept through the minute's read, tasks made, deleted, or 50 and more made, a page on its way while a read lands, what is live, every
  way a page can fail, offline, the cache file, and the app's own store), `shop.test.ts` (the cursor, `readTaskPage`),
  `src/pages/older.test.tsx` (the words in four languages, the line and button under History's and the log's lists, each state of the
  press) and `e2e/show-older.spec.ts` (Connected over a stubbed shell: three pages, a walk to the end, a page that fails, the log,
  four languages). `screens.test.ts` and `screens.export.json` are unchanged: a shop of 50 tasks or fewer shows what it showed.
- **Not in this slice.** Older tasks are not Buddy's threads. An older task is not read again until the app restarts or its pages are
  let go. Nothing follows tasks live (the streaming slice). Older pages are never kept for offline use.

## The live feed

Built on `feat/live-feed` (December item 61, 25 Nov 2026) and switched off: `src/runtime/http/feed.ts` (each shop's follower),
`host.ts`, `index.ts` and the app's CSP. The API's half is `apps/api/src/feed.ts` (`docs/pilot-api.md`, "The shop's live feed");
turning it on is the owner's (`docs/turning-on.md`).

- **What it does.** While the API says the feed is on, the host keeps one socket open for each shop the latest read shows, owned
  or helped at, opened with that shop's own session. A ping on any of them moves the next read to a second from now
  (`FEED_DEBOUNCE_MS`), and never sooner than 15 seconds (`FRESH_MS`) after the last read, so the feed never reads more often
  than a screen may. Pings from several shops, or several from one, are one read; a ping that comes while a read is on its way
  gets one more read after it, since that read may have been asked before the change. The read is the minute's read, with each
  shop's own session, so the feed shows nobody anything their sessions could not read, and the minute's timer starts again from
  it. Before the first read and during an outage a ping changes nothing: the host's own retries decide.
- **What a ping carries.** Nothing but that something changed: `{ "v": 1, "seq": n }`. Any other message is ignored, and nothing of
  a message reaches the screens.
- **Asking first.** Before each socket it opens, each shop's follower mints a ticket: `POST /v1/feed/ticket` with exactly `{}` and
  the shop's own session, sent through `shopSessions.write` like every write of the shop's, which opens the session again when it
  has ended. 200 `{ feed: "on", ticket }` opens the socket with that ticket (`ticketOf` takes it only as characters a protocol
  entry may hold). 403 `feature_disabled`, and the 404 of an API from before the feed, are off, and asked again an hour later
  (`FEED_OFF_MS`): a running app takes up a switch turned on within the hour, and at its next start at once. A 401 that ends the
  person's place in the shop ends it as the minute's read does (`depart`). Anything else, a 200 this build cannot read among
  them, is tried again later.
- **The socket.** The page's own `WebSocket`, the only socket the desktop has: macOS's curl (8.7.1) speaks no WebSocket, and the
  shell has no WebSocket crate. A page's WebSocket can send no `Authorization` header, so the ticket goes as one of the
  handshake's protocol entries, `manut-ticket.<ticket>`, beside `manut-feed.v1`, the one protocol the API answers; never in the
  address. A session never goes there: the API's host writes that header into its logs as it is, and a ticket there was spent
  by the socket it opened and is dead 30 seconds after it was minted, so every socket mints its own, a renewal or a try after a
  drop as much as the first. The packaged app's CSP lets the page connect to `wss://manut.xyz` and `wss://*.manut.xyz` and no
  other outside origin (`connect-src` in `src-tauri/tauri.conf.json`, `csp` and `devCsp` alike), so a runtime connected to any
  other origin, a local API among them, has no feed and asks nothing about it (`feedUrl`); `feed.test.ts` keeps the rule and
  the CSP in step.
- **When it drops.** A drop backs off: 2 seconds, doubling each time, up to an hour (`FEED_RETRY_MIN_MS`, `FEED_RETRY_MAX_MS`), so a
  socket that a network or a proxy keeps refusing costs one look an hour. A socket that stayed open a minute (`FEED_STEADY_MS`)
  starts the backoff over. The API closes each socket after its hour (4000), and the next one opens at once after a good run;
  4503 (switched off) waits an hour like an off answer. Every 50 seconds the socket says `ping` (`KEEPALIVE_MS`), which the API's
  runtime answers `pong` without waking the shop's object; no answer in 15 seconds (`PONG_WAIT_MS`) is a drop. The minute's read
  goes on whatever the feed does.
- **Closing.** Signing out, or the API ending the sign-in; the person's place in a shop ending, whichever read, look or answer
  finds it; and the host stopping when its last client lets go, all close the sockets at once. A shop the read no longer shows
  lets its socket go at that read.
- **A person in no shop** is read as their own sign-in's tenant, which is no shop and has no feed: the API answers a person's own
  sign-in 404 there, and the host asks nothing.
- **Unchanged.** Practice, which reaches no network; the offline cache, which keeps nothing of the feed; and every screen's words.
  The feed brings forward the reads the minute's read made and the events they emit, no more: a row of a task already listed still
  changes when its screen reads its list again.
- **Tests.** `feed.test.ts` (each shop's follower over a fake socket and fake timers: the address and the protocols, a fresh
  ticket for every socket, a ping and nothing else, off, the backoff and its cap, a good run starting it over, 4000 and 4503, the
  keepalive, letting shops go, `feedUrl` and the CSP, and what a mint's answer must hold to be a ticket), `feed.host.test.ts`
  (the host over a fake API: a socket for each shop with a ticket its own session minted as a JSON write, no session token in
  any protocol entry, when a ping's read comes, one read for several pings, one more after a read on its way, the session opened
  again, off and missing, a 200 it cannot read, a drop, an origin with no feed, a person in no shop, a ping offline, sign-out,
  the host stopping, a departure found by a read, by an answer and by a look, and a look that ends after the host stopped),
  and `feed.protocols.test.ts` (no file in the repository names the protocol entry that once carried a session). The CSP's
  other directives stay pinned in `src/code/previewFrame.test.ts`. The Connected Playwright specs read the feed's mint as an
  API from before the feed (their fake answers 404); `e2e/memory-routines.spec.ts` leaves it out of the owner's changes it
  lists.

## Customize › Connections

The shop's vault and outposts, for its owner (`src/runtime/http/connections.ts`; the routes are `docs/pilot-api.md`, "The
owner's vault and outposts"; the design is `docs/browser-control.md`, "The owner's Connections").

- **Which session.** `connections.list` reads the shop the switcher shows, with that shop's own session, or the signed-in
  tenant with the sign-in while the person is in no shops. Each change names the shop its row was read for (`shop`,
  null for the signed-in tenant) and goes with that shop's session. A shop the person helps at is refused `owner_only`
  here with nothing sent, and nothing is sent while only a kept read is shown (`offline`). The API answers a person's own
  sign-in 404 `not_found` on the vault routes (24 Nov 2026: a vault is a pilot shop's), which these ops read as
  `no_shop` (`conn.err.noShop`), and `registerThisMac` as `no_shop` (`outpost.err.noShop`).
- **The password** crosses once, a new sign-in's (`connections.add`) as a new password, and as one typed again with a
  change (`connections.change`): the same session reads the sign-ins first, so it is one that works, the shop still has
  the sign-in a new password or a change is for (`sign_in_not_found` otherwise, with nothing sent), and the vault has room
  for a new one (`too_many_sign_ins` at 50, with nothing sent); then one send with no second try after a 401
  (`ApiSession.writeOnce`, or the shop's session as it is held), which answers `not_saved` and asks the owner to type it
  again. What the vault would not take is refused here first: a password empty or over 1,024 characters, and for a new
  sign-in its name, its addresses, its account or its members, by the vault's own rules said once in
  `src/runtime/connections.ts` (`newSignInRefusal`), which Practice keeps too.
- **Who may use a sign-in** (`connections.members`) carries no secret, so it goes as every other change does; members the
  vault would not take (none, a repeat, anyone but Nam, Pim, Ton and Kit) are refused here first.
- **A sign-in's account or addresses** (`connections.change`) sends exactly `{ signInId, origins, username, password }`, the
  password typed again or null. The vault's rule is said once in `src/runtime/connections.ts` (`signInChangeRefusal`) and
  kept here and in Practice: the values by adding's rules first, with nothing read; then, against the account and
  addresses the read lists, `no_change` for the same ones and `password_required` for anything but addresses taken away
  with no password typed, each with nothing sent. A change with no password carries no secret and goes as every other
  change does. The page sends a new password alone, with the account and addresses as they were, as `connections.password`.
- **Removing a sign-in** (`connections.removeSignIn`) carries no secret and goes as every other change does, after the
  page asked the owner in the sign-in's row; it answers the id removed, and `sign_in_not_found` for one already gone.
- **What the tab is shown.** Each sign-in with its account and its sites' addresses (for Remove's question and Change's
  fields; the row itself shows the canvas's lines only), and each outpost, times in seconds; an entry this build cannot
  read whole, an account or an address included, is left out. The page keeps none of it in the store or the kept read: the
  tab asks through a client of the runtime of its own (`src/pages/ConnectionsPane.tsx`).
- **This Mac's own record.** The shell's view of this Mac for the shop shown (`outpost_status`) carries the id its outpost
  has on the shop's list, only when this Mac is that shop's outpost, and never its credential. The tab folds that record
  into this Mac's row (its name, Rename and Remove) and leaves it out of the shop's list; with no id, or an id the list
  does not have, every outpost is listed.

## Customize › Memory and routines

What the team knows, and making and removing its routines, for their owner (`src/runtime/http/memory.ts` for the facts, `host.ts` for
the routines, beside pause and resume; the routes are `docs/pilot-api.md`, "Memory" and "Routines"; the page is
`src/pages/CustomizePage.tsx`, its rules `memory.ts` and `routines.ts` there). The ops are in `src/runtime/memory.ts` and
`src/runtime/routines.ts`: `memory.list`, `memory.remember`, `memory.confirm`, `memory.correct`, `memory.removal`,
`memory.removalDecision`, `memory.forget`, `routine.list`,
`routine.create`, `routine.pause`, `routine.resume` and `routine.remove` (new: the page, the store and Practice had no way to
remove a routine), and since item 237t `routine.propose` and `routine.run` (`docs/decisions/237t-routine-words.md`). Each routine
row carries `lastRun` from the API's `RoutineView.lastRun`: a run, `null` for never ran, or `"unknown"` when the read has none it can
read, which the page says as two different lines; a shop schedule has none and no line.

- **Which session.** `memory.list` and `routine.list` read the shop the switcher shows, with that shop's own owner session, and say
  which shop they read (`shop`; null for a person in no shops). Each change names the shop its list was read for and goes with that
  shop's session, never the one the switcher shows by then. An op that names none is refused, never read as the shop viewed. The
  page reads both halves again when the switcher shows another shop, and does not put a change's answer on a page that shows
  another shop by then (the change itself went to the shop it named).
- **Owner only.** A shop the person only helps at is refused `owner_only` with nothing sent, for the lists as well as the changes,
  as the API refuses a helper's session ("Only Noi can see and change the team at Ran Pa Noi."; for what the team knows, "Only the
  shop's owner sees and changes what the team knows."); the page says so in place of the list, so a helper is not offered a form it
  could only be refused. A shop that is not theirs is `not_found`. A person in no shops has none: the API answers their own
  sign-in 404, so `memory.list`, a fact's four changes, `routine.create` and `routine.remove` say `no_shop` ("No shop is linked to
  your account yet, ...") and send nothing. Their own sign-in's schedules are still listed as routines, shown and never changed:
  pausing one is still "not yet".
- **While offline.** With only a kept read shown, nothing is sent: every change is refused `offline`, and so is `memory.list`,
  since the kept read holds none of what the team knows. `routine.list` still lists the kept read's routines.
- **What a fact's change sends.** Exactly what each route reads and nothing more: `{ text }` to `POST /v1/memory/remember`, `{ id }` to
  `/confirm`, `{ id, text }` to `/correct`, with new words trimmed. Forget opens `/removal` with `{ id, text }`, naming the
  exact words displayed, then its press sends `{ approval, seenRevision, approve }` to `/removal/decision`. Only a settled
  yes permits `{ id, approval }` to `/forget`. Cancel settles no and deletes nothing. A `/removal` answered 404 `not_found` (the
  fact went after the list was read) sends nothing more: the press of Forget takes the row away with its question, as a `/forget`
  that finds the fact gone does, and the list is read again (item 364b). One that got no answer the page could read (offline,
  none in time, one it could not read) is opened again at once, so the next press asks again; one refused for any other reason
  (`fact_changed`: the fact's words changed after they were shown; the owner-only rule; no shop) would be refused again for the
  same words, so the question closes with the refusal's words and the list is read again. Never a `shop`, `tenant` or `role`, which
  the API refuses. What the API would refuse is refused here first, by rules said once beside the protocol (`src/runtime/memory.ts`):
  words that cannot be a fact (empty, only spaces, over 280 characters, Thai counted as letters) are `invalid_text`, and words that
  look like they hold a password, a card number or a full Thai ID number (no passport number and no other country's ID number is
  read) are `looks_like_password`, `looks_like_card_number` or `looks_like_id_number` (item 364), each said by asking
  `@manut/shop-memory` itself (`textRefusal`), so such words never leave the Mac to be kept (Remember, Correct, an answer), and
  leave it only as a kept fact's own words in Forget's `/removal`, which checks only that they can be a fact's
  (`removalTextRefusal`): they are the fact's words as kept, and one kept before item 364 may look private, which is why it is
  forgotten. An id that is not 1 to 64 characters is a fact that is gone (`not_found`). The answer is read field by field: it must be a whole fact, and the one asked about, or the change is
  `unavailable`, never taken as done. Forget's answer names the fact and holds none of it.
- **What a routine's change sends.** `POST /v1/routines` with exactly `{ name, action, trigger }` (the name trimmed, the timing with
  only the fields of its kind), and `asksFirst` only when it was said. It sends no time zone and no member: the API's own apply, the
  shop's Asia/Bangkok, Nam for a reply and Ton for the rest. The shape is checked first, with nothing sent, by `newRoutineRefusal`
  (`src/runtime/routines.ts`), which asks `@manut/routine-rules` itself (a routine that replies, sends, pays or deletes and says it
  need not ask is `must_ask_first`, never quietly changed), and refuses an `asksFirst` that is not true or false as the API does
  (`invalid_request`). `POST /v1/routines/remove` is exactly `{ routineId }`, only for a routine the read lists for that shop, never
  for a schedule of the shop's own. A new routine is listed at once, switched on, and the shop is read again.
- **Whose clock a routine's time is on** (item 70). A routine keeps a time zone of its own (the shop's, Asia/Bangkok unless the API
  was told another), so "Every day at 09:00" is 09:00 there. Wherever the app writes a routine's time or next run it now names that
  zone, "Every day at 09:00 (Bangkok time)", whenever the zone is not this computer's clock, and adds nothing otherwise, so a shop owner
  in Thailand on a Mac set to Bangkok time sees what they saw before. `src/lib/zone.ts` is the one place: `zoneNote`, `withZone` and
  `zoneName`. The computer's zone is read with `Intl` (`computerZone`), and a test pins it with `pinComputerZone` (`src/testSetup.ts`
  pins Bangkok before every test, so no test depends on the machine). Two zones are the same when they show the same offset from UTC at
  thirteen points across a year, so Asia/Calcutta equals Asia/Kolkata and a zone that only shares today's offset does not count. A zone is
  named by its city and "time" ("New York time"), or by its offset ("GMT+5:30") when it has no city (an offset zone, UTC, Etc/GMT-7). A next
  run stays on the routine's own calendar, with the zone named, so its day is the day there. The places: Customize's routines
  (`whenLine` and `nextLine` in `src/pages/routines.ts`; Practice and Connected), and, for the Connected shop's routines and schedules,
  the Automations page (`scheduleLine` in `src/pages/watch.ts`) and a member's Schedule tab and details panel (`cadence`), through
  `Routine.time_zone`, which a job that runs on this computer's own clock does not have. Those two show a next run on the computer's
  clock, which needs no zone. Words with no clock time ("When stock drops under 5") gain none. Tests: `src/lib/zone.test.ts`,
  `routines.test.ts`, `watch.test.ts`, `CustomizePage.test.tsx`, and `view.test.ts` and `owned.test.ts` for the field.
- **Refusals in words** (en, ko, ja and zh; Thai waits):

  | The API answered | Words |
  | --- | --- |
  | 409 `already_known` | "Your team already knows this." |
  | 400 `invalid_text` | "Say it in 1 to 280 characters." |
  | 400 `looks_like_password`, `looks_like_card_number`, `looks_like_id_number` | "That looks like it holds a card number, so your team won't keep these words. What it knows can end up in its answers to anyone. Change them to leave the card number out." (and the same for a password or a PIN, "the password or PIN out", and a full ID number, "the ID number out"); the ChatGPT check says it in its one polite line with the thing's number ("Thing 2: That looks like ...") |
  | the same, to "It's true", Still true or a pick (a fact kept before item 364) | "That fact looks like it holds a card number. Your team still keeps it but can't use it, because what it uses can end up in its answers to anyone. Forget it, then tell your team again without the card number if you need to." (and the same for a password or a PIN, and a full ID number); the doubt card offers Forget beside such a side, since one side of a disagreement cannot be corrected |
  | 409 `full` (memory) | "Your team already holds 200 facts. Forget one first." |
  | 404 `not_found` (a fact) | "That fact is gone already." |
  | 403 `owner_only` | the owner-only words above |
  | 400 `invalid_name`, `invalid_weekdays`, `invalid_time`, `invalid_day`, `invalid_window`, `invalid_threshold` | the form's own words ("Say what it does in a short sentence.", "Pick at least one day.", ...) |
  | 400 `invalid_action`, `invalid_trigger`, `invalid_time_zone` | "That kind of work is not something a routine can do.", "Say when it should run.", "That is not a time zone this app knows." |
  | 400 `must_ask_first` | "A routine like this always asks you first, so it cannot be set to run without asking." |
  | 400 `unknown_member`, `wrong_member` | "That team member does not do this kind of work." |
  | 409 `full` (routines) | "Your team already has 50 routines, the most it keeps. Remove one first." |
  | 404 `not_found` (a routine, or a shop the API has no record of) | "That is not in this shop any more." |
  | 400 `invalid_request`, `invalid_json`, 413 `body_too_large`, 405, `forgotten`, `invalid_source`, any other code | "The API did not make this change, so nothing changed." |
  | no answer, a 5xx (`memory_unavailable`, `routines_unavailable`, `clock_unavailable`, `shop_unavailable`) | "No reply from the API. Checking whether it changed." |
  | 200 with an answer this build cannot read | "The answer was not one this version of the app can read, so it is not shown as done. Checking whether it changed." |

  A read that failed says "What your team knows did not load. Try again." or, for an answer it cannot read whole, "The answer was not
  one this version of the app can read, so nothing is shown.": one fact it cannot read makes the whole list unreadable, since half of
  what the team knows is never shown as all of it.
- **A change that got no answer** (offline, too slow, a 5xx) is never sent again from here, as for pause: the API may have it. The
  host waits for the read that follows before it says so, and the page then reads its list again (without blanking it), so the list
  the owner sees is how things stand. A 401 is the one case that is sent again, as for every shop request: the API answers it
  from the session before it reads the body.
- **What the form offers.** The New routine form offers the kinds of work brief, draft, reply and send (the API also takes pay and
  delete, which the form has never offered), at every kind of time the API takes: every day, chosen days, a day of the month, a window,
  and stock. Each is taken by the API's own rules; a test makes every pair through the fake API and reads `apps/api/src/routine-setup.ts`
  as text to pin who does which kind of work. The API takes a stock routine but gives it no clock, since there is no stock feed (the
  routine says `waitsFor: "stock_feed"`), so it waits and never runs. The form says so plainly, under the stock number: "Stock levels
  are not connected yet, so this routine waits and does not run." The same test fails when the API stops saying it, so the note goes
  with the missing feed. The form sends no time zone, so a time of day means the shop's own (Asia/Bangkok), and a routine's next run
  is read in its own zone.
- **Nothing is kept.** What the team knows is read when the page asks and held in the page's state only: not in the shop's read, the
  offline cache (a plain file; what the team knows can hold the owner's costs and suppliers), an event or an error's words. Routines
  are read with the shop as before, and a created or removed one is shown at once and read again.
- **Practice** answers the same ten ops with `@manut/shop-memory` and `@manut/routine-rules` themselves (`src/runtime/mock/host.ts`):
  the shop its ops name must be the person's own sample shop or one they made (a made shop shows the demo team), Ran Pa Noi, where
  they help, is refused `owner_only` in words, a team keeps at most 50 routines, and it removes a routine for good.
- **Tests.** `src/runtime/http/memory.test.ts` and `routines.test.ts` (each op's request, every refusal and its words, a helper's shop,
  offline, the shop a change names, no resend after no answer, an answer it cannot read), `owned.test.ts` (pause and resume naming
  their shop), `src/runtime/rules.test.ts` (the shared rules), the Practice tests, the pages' tests (the Remove question, the stock
  note, the shop each call names), and `e2e/memory-routines.spec.ts` (Practice, and Connected over a stubbed shell, in four languages
  and three sizes).

## Buddy's first-week questions

A shop made from a template keeps the template's first-week questions, `q1` onwards, for Buddy to ask its owner (`docs/pilot-api.md`,
"Shop templates"). On Connected each one the owner has not answered is a question card in Buddy's chat, and the owner's answer becomes
the team's fact (item 238a, 3 Dec 2026; the design is `docs/connected-writes.md`, 1; the code is `src/runtime/http/questions.ts`, with
`answerQuestion` in `host.ts`).

- **What is read.** For a shop the person owns, the minute's read of `GET /v1/routines` with that shop's own owner session also lists
  `questions: { id, text }[]`, the ones with no answer yet, in the template's order (`ShopWork.questions`, `decodeQuestions` in
  `shop.ts`). A question with an id the API would not take back, or with no words, goes to `unreadable` and is never asked; an answer
  with no list (an API from before the questions) means none. A shop the person only helps at has none: a helper's session reads none.
  No new read was added.
- **The card.** Each question is `clarify.request` for Buddy, its `request_id` naming its shop and its question
  (`pilot%3Ashop-a/question:q1`: the shop as `encodeURIComponent` writes it, then `question:` and the question's own id). So two
  shops' `q1` never share an id, an answer always goes to the shop its card came from, and no ask's id (which ends in `@` and a
  revision) can be taken for one. It has no choices and no deadline. Every shop the person owns asks, whichever one the switcher shows,
  as the asks do. `clarify.request` has no shop field, so a person in more than one shop reads whose question it is in the question's
  own words ("For Baan Mali: When are you open?"), and a person in one shop is not told. The words follow the number of shops: when a
  read finds a second shop, or only one left, each question still waiting is told again in its new words and the store's open card takes
  them (`reducer.ts`: a `clarify.request` that comes again changes the words of a card still open, never of one answered or over, nor of
  an interview), so no card names a shop beside cards that do not. The cards are sent when `chat.open` answers (the store keeps the card
  it already holds, in the words it was last told), and told once when a later read lists a new question.
- **Answering.** `clarify.respond` with `answer` is `POST /v1/questions/answer` with exactly `{ questionId, text }`, the words
  trimmed, and the owner session of the shop the card's id names, never the one the switcher shows by then: no shop, tenant or role.
  It asks for no approval, since the answer is the owner's own fact as what the Memory page remembers is, and it sends, posts, pays
  and deletes nothing. What the API would refuse is refused here first, with nothing sent: words that cannot be a fact are
  `invalid_text`, and words that look like a password, a card number or a full Thai ID number (no passport number and no other
  country's ID number is read) its `looks_like_*` (`factTextRefusal`, the rule said once beside the protocol), an id that names
  none of the person's shops or questions
  is `not_found`, a shop the person only helps at is `owner_only`, and a question the shop's latest read no longer lists is
  `already_answered` and its card closes. The API's answer is read field by field: it must name the question, or the change is
  `unavailable` and the question stays asked. A 200 takes the question off what `chat.open` replays at once, and the shop is read
  again, as for every change here.
- **Refusals in words** (en, ko, ja and zh; Thai waits):

  | The API answered | Words | The card |
  | --- | --- | --- |
  | 409 `already_answered` | "Already answered." | closes, answered elsewhere |
  | 409 `already_known` | "The team already knows exactly this." | stays asked |
  | 409 `full` | "The team already knows 200 facts. Forget one in Customize › Memory and routines first." | stays asked |
  | 400 `invalid_text` | "Say it in 1 to 280 characters." (memory's own words) | stays asked |
  | 400 `looks_like_password`, `looks_like_card_number`, `looks_like_id_number` | memory's own words ("That looks like it holds a card number, so your team won't keep these words. ...") | stays asked |
  | 404 `not_found` | "That is not in this shop any more." | closes, not answered |
  | 403 `owner_only` | the owner-only words ("Only Fon can see and change the team at Baan Mali.") | stays asked |
  | 401 `removed`, `unlinked` | the departure's own words ("You no longer have access to Baan Mali. ...") | closes, not answered, with those words |
  | no answer, a 5xx (`questions_unavailable`, `shop_unavailable`) | "No reply from the API. Checking whether your answer arrived" | stays asked until the read that follows says |
  | 200 that does not name the question | "The answer was not one this version of the app can read, so it is not shown as done. Checking whether it changed." | stays asked |
  | any other code | "The API did not make this change, so nothing changed." | stays asked |

  A change that got no answer is never sent again from here: the API may have it. The host waits for the read that follows before it
  says so, and the card then closes (answered elsewhere) when that read no longer lists the question.
- **When a card closes.** A question a read stops listing was answered somewhere: the operator's relay, another device, or this one.
  Its card closes with `prompt.expired`, reason `resolved`, which the card says as "Answered elsewhere". A card this app answered is
  marked answered by the store only after the API said so, and `prompt.expired` leaves an answered card as it is. A shop the person's
  place in ended closes its cards as not answered, in the words of the departure, as its asks do. A card is closed once: a refused
  answer that closes it takes the question off the held read first, so the read that follows has nothing more to close.
- **Offline.** An answer while only a kept read is shown says "Connect to answer this" and sends nothing, as an ask's does. The
  kept read holds no question (cache.ts keeps none: none has a deadline, nothing offline could answer one, and a kept one would be
  asked again after it was answered elsewhere), so the file's version stays 6 and a file from before reads as none.
- **Practice** does not change: its sample shop has no first-week questions, and its own `/clarify` and `/interview` scripts answer as
  before.
- **Tests.** `src/runtime/http/questions.test.ts` (the cards, the request and its shop, every refusal and its words, closing,
  departure, no reply, offline, and the app's own store), `testkit.ts` (the fake owner session lists and answers as apps/api does:
  `ownerQuestionRoutes`), `cache.test.ts` (nothing kept), `offline.test.ts` and `runtime.test.ts` (an answer is an ask), and
  `apps/api/test/owner-questions.test.ts` for the routes.

## Settings › People

Who can use Manut AI for the shop, for its owner (`src/runtime/http/people.ts`; the routes are `docs/pilot-api.md`, "The owner's
own routes"; the rules are `docs/people.md`). It is a page of Settings, under Shop (`src/pages/PeoplePane.tsx`,
`src/pages/people.ts`), with six ops (`src/runtime/people.ts`).

- **Which session.** `people.list` reads the shop the switcher shows, with that shop's own owner session. Each change names the
  shop its list was read for (`shop`) and goes with that shop's session, never the shop the switcher shows by then. A shop the
  person helps at is refused `owner_only` here with nothing sent, so a helper's session never carries a name, a LINE ID or an
  email to the API, and the page says whose people they are without asking. A person in no shops has none to manage: the API
  answers a person's own sign-in 404 (People exist for pilot shops), so `people.list` says `no_shop` and nothing is sent. Nothing
  is sent either while only a kept read is shown (`offline`).
- **What a change sends.** Exactly what each route reads and nothing more: `{ name, identity }` with the identity exactly
  `{ kind: "line", id }` or `{ kind: "email", address }`; `{ inviteId }`; `{ helperId }`; `{ helperId, until }` with `until`
  as an ISO time (the page makes it the end of the chosen day on this computer's calendar); and `{}`. A name the shop's record
  would not keep (empty, over 80 characters, a control character) and an account the rules would not take are refused here
  first, with nothing sent; whether a cover's day is in the future is the API's to say (`bad_date`), by its clock.
- **What the page is shown.** The owner, each helper and each invite that waits or ran out, field by field; an entry this build
  cannot read is left out, and an answer that is not a people list is `unavailable`. An answer to a change that this build cannot
  read (an invite with no readable status, a removal with no counts) is `unavailable` too, never done. The invite's link is
  `inviteUrl`, shown only if it is an http or https address. Every 5xx reaches the runtime as no answer, because the session keeps
  no body for one, so `not_configured` (an invite link cannot be made) and `people_unavailable` are both said as "No reply from the
  API. Checking whether it changed.", and the page reads the list again to see.
- **Nothing is kept.** The page asks through a client of the runtime of its own (`usePeople`), as Connections does, so the helpers'
  names and accounts and the invite links are in the page's state only: not the store, the kept read of the shop, an event or a
  log. On the loopback bridge the Playwright suite uses (which logs what it is sent, and has no people), Settings has no People.
- **Practice** answers the same six ops with `@manut/people-rules` itself (`src/runtime/mock/people.ts`), so its rules are the
  shop's: the canvas's Fon, Mint and Beam, an invite for one account at a time, removal ending sessions, invites and cover, and
  cover until a day that has not passed. Its invite links end in `.invalid`, which can never be a real address.

## Settings › Shop › Permission

Whether the team may work for the shop in the cloud, for its owner (item 232; `src/runtime/http/consent.ts`; the routes are
`GET` and `PUT /v1/consent/cloud` in `docs/pilot-api.md`; the words and why are `docs/decisions/232-cloud-consent.md`). It is
a page of Settings, under Shop after People (`src/pages/ConsentPane.tsx`, `src/pages/consent.ts`), with two ops
(`src/runtime/consent.ts`).

- **Which session.** `consent.read` reads the shop the switcher shows, with that shop's own owner session; `consent.set` names
  the shop its consent was read for and goes with that shop's session. A shop the person helps at is refused `owner_only` here
  with nothing sent, and Settings lists no Permission for it: the API shows a helper nothing of the consent, so the app shows
  them nothing of it, not even the entry. A person in no shop has none to give (`no_shop`).
- **What a change sends.** Exactly `{ enabled }`, to the one path the shell lets a PUT through to (How requests reach the API,
  below). An answer this build cannot read, or one that is not what was asked, is `unavailable`, never done; a change with no
  answer reads the consent again, and is done only if the consent now is what was asked. If that read fails too, the page shows
  no switch and says the consent may have changed, with Try again. An answer that arrives after a newer read or change began is
  left out (`ConsentOrder` in `src/pages/consent.ts`).
- **What the page says.** The approval link's words (`apps/web/src/approve/strings.ts`), with one switch. On gives the consent
  at once, with no approval card, since giving it sends, posts, pays and deletes nothing; off asks first, in the page's one
  sentence of its own, which says what stops and what still arrives. The API keeps who answered and when, in the same write as
  the consent (`consent.given` or `consent.withdrawn` in the shop's log). The consent is read again when the window comes back
  to the front, as the owner may have answered on a reply link meanwhile.
- **Practice** answers the same two ops (`src/runtime/mock/consent.ts`): its own shop gave the consent nine days before Practice
  started. On the loopback bridge the Playwright suite uses, Settings has no Permission.

## Library: pages shared by a link

An HTML or Markdown page the shop's owner publishes as a link anyone with it can open (item 83; the routes are
`docs/pilot-api.md`, "Artifact links"). Library in the side menu (`src/pages/ArtifactsPage.tsx`, `artifacts.ts`; the page was
called Artifacts until item 381b, and the code keeps that name) and Settings › Library (`src/settings/ArtifactLinksPage.tsx`),
with three ops (`src/runtime/artifacts.ts`) and the asks before each change (`src/runtime/artifactAsks.ts`).

- **The switch.** Settings › Library › Allow publishing public links is off by default, saved on this computer
  (`src/lib/artifactLinks.ts`). While it is off the page offers nothing and every op is refused `switched_off` before anything
  is sent, a read included. Links made before stay open until removed, which needs the switch on again. The API has its own
  switch and its own web address for links (`docs/turning-on.md`); the page says which one is missing.
- **Before anything is sent.** In Practice, and on the WebSocket bridge, the page says links need Manut AI connected to the shop,
  and Practice refuses every op (`practice`). Connected with nobody signed in, it says to sign in: a link belongs to the shop's
  account. A shop the person helps at is refused `owner_only`, and a person in no shop `no_shop`, with nothing sent.
- **The ask.** Share a file as a link reads an HTML or Markdown file on this Mac (nothing is sent) and opens an approval-core
  request of kind `public_post`, offering yes this once or no, whose detail is the whole plan: the shop, the title (the file's
  name), the kind, the size and the text. The page shows the title, the kind, the size and that anyone with the link can open it
  without signing in until it is removed. Publishing settles once (`answerArtifactAsk`), waits at most 15 minutes, and is
  taken back if the page closes first. Remove opens a server request of kind `command` naming the shop, owner, link id and
  displayed title (item 175), and says the link stops at once and cannot be undone. It expires after ten minutes, including
  consumption of a settled yes. Only the destructive press settles yes; Cancel settles no. `RemovalIntent` handles an early
  Cancel and keeps the same request after an uncertain consume.
- **No way round it.** `artifacts.publish` takes only an ask's id. The runtime takes that ask's own plan
  from approval-core (`takeSettled`) only when it was settled with a yes, only for its own kind of change, and only once; an
  ask that waits, was answered no, was withdrawn or expired, or was used already publishes nothing (`not_settled`). So what is
  published is exactly what the person saw, with no exception: when a page comes from something the team made, the ask draws
  `shareSourceText` naming that item and version (item 1132b) before the owner answers. `artifacts.removal` and `artifacts.removalDecision` separately open and decide
  the server request. `artifacts.remove` takes only that request's id after its explicit yes. Both runtime and server check
  the binding, and the server consumes it transactionally with deletion, so the API itself cannot bypass the ask. An agent that asks to
  share a file is shown this same ask (item 246, below).
- **An agent asking to share a file (item 246).** A coding chat's agent asks by ending its answer with a `manut-share` block,
  `{"path": "...", "title": "..."}` and no other key (`src/jobs/shareBlocks.ts`), and the sessions store turns it into a card under
  the answer (`src/jobs/shareChats.ts`, `ShareCards.tsx`). The card opens the very ask above (`askToShare`), with the plan read
  by the shell from the lane's own folder as the file viewer reads it (`lane_file`: git-listed files only, nothing outside the
  lane), and shows its whole text. A file in which either masker would hide anything is refused before anything is asked, so
  the text shown is the text published. Publish settles the ask once and only then calls `artifacts.publish` with its id; Don't
  publish, nobody answering within the 15 minutes, a new message or turn, the chat ending, being stopped or closing, and the
  switch going off each publish nothing. All but Don't publish and the time running out withdraw the ask as they happen (the
  switch is read again at the press too, so turning it on again makes no old card answerable), and a request whose file is
  still being read when one of them happens asks nothing. The agent hears each in words it can act on (at once after a press,
  else in front of its next message). It is offered only while the switch is on, on Connected, and only in a chat the app runs
  as its own (Claude Code, Codex, DSH, oh-my-pi, Grok, OpenCode and the ACP agents), never a terminal, an oh-my-hermes folder
  chat, a draft, a workflow's lane, a helper lane or a chat with no lane folder; the agent is told how to ask in a note in front
  of each message only while it is offered.
- **What a change sends.** `{ title, kind, text }` to `POST /v1/artifacts`, with `source: { made, at }` (`at` in milliseconds)
  when the ask named the made item the page came from ("What the team made", below); removal sends `{ id, title }` to `/removal`,
  `{ approval, seenRevision, approve }` to `/removal/decision`, then `{ id, approval }` to `/remove`, with
  the shop's own owner session. A page the API would refuse (no title, not HTML or Markdown, empty, over 128 KiB, a body over
  the shell's 256 KiB, or a source the API would not take, `invalid_source`) is refused here first. A change that got no answer is never sent again: its ask is used, and the page
  reads the list again.
- **What the page is shown.** The links newest first, each with its kind, size, day and address, and Open (the default
  browser), Copy link and Remove; a link the API sent without an https address, or with a field this build cannot read, makes
  the list unreadable rather than shown in part. A link's `source` (item 1132a) is read too, its time in seconds, and one this
  build cannot read makes the list unreadable the same way; a link with none, as every one made before it, reads as before.
  Nothing is kept: the links live in the page's state only, never the store, the kept read of the shop, an event or a log.

## What the team made

Items 237q and 237q2 (the designs are at the top of `docs/decisions/237q-artifacts-all.md` and in
`docs/decisions/237q2-artifacts-rest.md`). Above the links, the Library page lists every post, page, sheet and file the team
made in the workspace shown, through one op, `made.list` (`src/runtime/made.ts`), `MADE_PAGE` (50) at a time newest first, with a
cursor the page passes back as it is; the page holds at most `MADE_HELD_MAX` (1000) and then says it shows the newest only.
Its two filters, who made it (item 381b) and its kind, choose among the items the page has read; the runtime is not asked again.
Practice reads its sample jobs (`made` on a job in `runtime/mock/seed.ts`, only in the sample workspace). The connected runtime
merges two sources (`runtime/http/made.ts`): the drafts its read of the workspace already holds (a post draft is a post, the daily
summary a file; a reply's draft is not listed, nor the short draft a page or a price list job leaves naming what it kept) and the
pages and sheets the API keeps (`GET /v1/made`, `docs/pilot-api.md`, "What the team made"), which Pim's page and Ton's price list
jobs make (item 237q3). Practice's sample has the same two: Pim's sign-up page and Ton's price list, "Design packages". One cursor of time and id walks both, and a page stops at the API page's last item while the API has more, so
nothing is listed twice or skipped. An API older than the store answers 404, and pages and sheets are then named as `missing`; a
helper the owner does not let see chats is answered `owner_only`, and lists nothing kept. Share… on an item opens the publish ask
above with the item's own text (a sheet as a Markdown table, an HTML page as HTML); in Practice that ask is shown with its Yes
off. That ask's plan also names the item and its version (`source`: the item's id and when it last changed, item 1132a), which
the ask keeps by those two fields alone and words as `shareSourceText` (`src/runtime/artifactAsks.ts`); a yes publishes exactly
that source, and the link then carries it in the owner's list, never on the public page. An item whose id or time the API
would not take is shared without a source, as every page was before. The publish ask (`AskPanel` in `src/pages/ArtifactsPage.tsx`)
draws that line (`shareSourceText`) before the owner confirms, ending item 1132a's exception ("No way round it", above).
Copy copies what the item shows (a sheet as tab-separated rows). A read for a workspace no longer shown is dropped, and a
failed read is said, never shown as an empty list.

For workspace owners, the Library page reads up to `MAX_ARTIFACTS` (50) live links (`artifacts.list`) and marks each
matching made item (`source.made === item.id`, `src/pages/madeLinks.ts`) with `"Shared · Anyone with the link"` (plus the
link count when more than one, and `"Last known"` offline) inside the row's accessible name (item 1132b). Opening a shared
item shows a Shared section listing each matching link's shared time and size, audience (`shr.anyone`), `"Until you stop it"`
(`shr.noEnd`), `"This changed after it was shared"` strictly when `item.at > source.at`, and Open, Copy link and Stop sharing
controls. Stop sharing opens the server-backed `RemovalIntent` ask for that link id alone (keeping the made item and any
other links intact), holds back every other ask on the page while open, announces success only after `perform` resolves
`true`, re-reads first (`reloadThenReport`) on unknown outcomes or `not_found`, and returns focus to that row's Stop sharing
button on Escape (or Try again on refusal). Helpers (`owner_only`) see no marks and never `"Not shared"`, failed reads show
`"Couldn't check sharing"`, Practice shows no marks, links without a `source` attach to no item and are counted with a link
to Settings › Sharing, and workspace switches drop late reads and withdraw any open ask.

The open item's menu (`src/pages/MadeList.tsx`, `src/pages/madeChanges.ts`) holds Rename, Download and Delete…. Rename and
Delete… are offered for an item marked `changeable`: in Practice every sample item, on Connected an item the API keeps in a
workspace the person owns, never a task's draft (the task's) and never a helper's. `made.rename` sends the name and the name the
person saw; `made.removal`, `made.removalDecision` and `made.remove` are the removal ask's three steps through `RemovalIntent`,
as an artifact link's removal is, and Practice answers them the same way for its samples. Download saves what Copy gives through
the shell's `save_text_file` (`src-tauri/src/csv_save.rs`, a txt, md, html or tsv file, the name a suggestion and never a path),
and says it works in the app in a plain browser. A change whose answer was lost reads the list again and says it could not be
confirmed. A workspace switch, a sign-in change and the page going away drop every change on its way and settle an open removal
ask no.

## Skills shared by a link

Item 84 (the routes are `docs/pilot-api.md`, "Skill links"). Behind Settings › Library › Allow sharing skills by link, off by
default and apart from the pages' switch (`src/lib/artifactLinks.ts`): while it is off no skill is read, published or fetched.
The rules a bundle keeps are in three places that say the same thing: `apps/api/src/artifact-store.ts`,
`src/runtime/skillBundle.ts` and `src-tauri/src/skill_links.rs`.

- **Sharing.** The Library page's Share skills as a link offers the person's own skills from Settings › MCP and Skills' list
  (`from: home`, by folder name). The shell reads each folder (`skill_bundle_read`) following no link: a link, a binary, an
  over-large or special file is named and stops the publish, and dot-files are left out and named. A file in which the key masker
  (`packages/mask-secrets`, through `src/lib/secrets.ts`) finds a key stops it too, named, never shown, and so does a skill an agent would act on by itself
  (`fileActsAlone`, below). Otherwise `askToShareSkills` opens a `public_post` whose
  detail is the exact bundle; its Yes is refused (`not_reviewed`) until every file was opened or the tick is set
  (`src/runtime/fileReview.ts`). `artifacts.publishSkills` takes only the ask's id, checks the rules and keys again, and sends
  exactly `{ title, kind: "skills", skills }` (`skills_off` while the switch is off, nothing sent).
- **Installing.** Settings › MCP and Skills › Install skills from a link (`src/settings/mcp/InstallSkills.tsx`). The origin comes
  from `artifacts.list`; a link anywhere else is refused on the page (`installLink.ts`) and by the shell (`skill_link_read`,
  `other_host`) before anything is fetched. The shell fetches `/a/{link}.json` with its curl (`api_link::fetch_link`: no token,
  no redirect, 512 KiB at most), holds it to the rules again and keeps it by id. `skill_install_ask` writes nothing and answers
  the ask; `src/runtime/skillInstallAsks.ts` opens it as approval-core's `command`, holds its Yes for the same review, and only a
  settled Yes reaches `skill_install_settle`, once. The shell then writes each skill as a new folder in Claude Code's `skills/` or
  `~/.agents/skills/` for Codex: the skills folder may not be a link (`link_root`), an existing skill is refused (`exists:<name>`)
  at the ask and again before writing, every folder and file is made new (`create_new`), files are `0644`, and nothing runs.
- **What an agent would act on by itself** (item 113). `src/runtime/skillBundle.ts` `fileActsAlone` and its twin
  `src-tauri/src/skill_links.rs` `file_acts_alone` read every markdown file's settings at its top against an allow-list (`name`,
  `description`, `when_to_use`, `argument-hint`, `disable-model-invocation`, `user-invocable`, `license`, `compatibility`,
  `metadata`), look for a command run as the skill loads (since item 118 in every file that is not a script, and `!` or a
  fence's word followed by a `$`, an argument or a variable, counts as one), and allow only `interface` in a Codex
  `agents/*.yaml`. Anything else,
  or a top they cannot read as plain settings, refuses the skill by file and setting: the publish lists it, the install page
  names it and cannot choose it, and the shell refuses `acts_alone:...` at the ask and before writing. Both run
  `src/runtime/skillActs.cases.json`. The review marks the top SKILL.md as the instructions the agent follows and any file in a
  `scripts` or `bin` folder, with a script's ending, a `#!` line or an executable bit as a script it may ask to run; the install
  card says nothing runs now, and that in a later chat the agent may follow these instructions and ask to run these scripts,
  each step asking as usual.

## Signing in

### What the lifted sign-in supports today

`apps/api` has the sign-in GoSpark had (`src/auth.ts`, `src/auth-object.ts`), and only that:

- `POST /v1/auth/exchange` with `{ provider: "apple", identityToken, nonce, deviceId }`: a Sign in with Apple identity
  token, the raw nonce whose SHA-256 the token's `nonce` claim carries, and a device id. It answers
  `{ accessToken, refreshToken, csrf, expiresIn: 3600, tenant }`. Each identity token works once. The tenant is
  `apple:<subject>`.
- `POST /v1/auth/refresh` with `{ refreshToken, deviceId }` rotates both tokens. The refresh grant lasts 30 days from
  its last use and 90 days at most from the first sign-in (`session_expired`).
- `DELETE /v1/auth/session` with the access token ends the session.
- One behaviour shapes the client: when a request carries an expired access token, the API's verify step deletes the
  refresh grant as well. So the desktop refreshes five minutes before expiry and never sends an expired token.

The `csrf` token is only for company-console writes, which this runtime never makes, so it is not kept.

### What the desktop does (`src/runtime/http/session.ts`)

- Sign in: the exchange above with a new random device id; the session goes into the keychain.
- Every read sends the access token. Five minutes before it expires the session is refreshed first. Refreshes run one
  at a time, because each one rotates both tokens and a second would spend the same refresh token and end the session.
  A 401 gets one refresh and one retry; a second 401, or a refresh the API refuses, ends the session here and clears the
  keychain item.
- Sign out: `DELETE /v1/auth/session`, with `POST /v1/shops/session/end` for each shop session held (Several shops,
  below), then the keychain item is cleared whatever the API said. When the API could not be told, Settings says so; the
  session then ends on its own.
- A new sign-in first ends the session the keychain held, including another origin's (on that origin's own API), so
  replacing the one keychain item never leaves a live session behind.
- Delete account (item 124; `src/settings/DeleteAccount.tsx`): Settings › General, the page the "You" row opens, has an
  Account group whose row opens the page. `ApiSession.deleteAccount` sends `POST /v1/account/deletion` with exactly
  `{ owned: [{ shop, name }] }` (docs/pilot-api.md, "Deleting your own account"), as an ask's answer is sent: once, and
  again only after a 401. Once the API says it is done, the session and its shop sessions are forgotten here without
  calling the API back (it ended them all), the saved runtime becomes Practice for the next start, and the page offers a
  restart rather than making one. A runtime that answers `signed_out` lists no shops, so the account row stops naming
  them. `signIn` also takes Apple's authorization code and sends it with the identity token, so the API can keep the
  token a deletion revokes; the pasted sign-in below has none, and the real Sign in with Apple must pass it.

### The smallest honest path, and what it cannot do yet

The desktop cannot get an Apple identity token by itself, and no deployed environment can exchange one: `dev` has no
`APPLE_CLIENT_ID`, so its exchange answers `400 identity_not_configured`. Settings › Developer therefore takes an
identity token and its nonce by hand. Everything after that is the real path. It works today against a local API that
trusts the backend's committed test key:

1. In `apps/api/.dev.vars` (ignored by git), set `TEST_JWKS_JSON` to the test key set in `apps/api/wrangler.test.json`.
   To create tasks and schedules to read, also set `OFFICE_CLOUD=1` and `OFFICE_ROUTINES=1`; `OFFICE_INBOUND=1` turns
   the attention feed on. Then `pnpm --filter @manut/api dev`.
2. Mint an identity token the way `mintIdentity` in `apps/api/test/auth.test.ts` does: ES256 with the test key `kid
   test-key-1`, `iss` `https://appleid.apple.com`, `aud` `test-client`, any `sub`, an `exp` in the future, and `nonce`
   the SHA-256 hex of a raw nonce you choose.
3. In Settings › Developer choose Connected, save `http://localhost:8787`, paste the token and the raw nonce, sign in,
   and restart.

The other way in is a code sent by email, which Settings › Developer takes too, and Settings › General and the first run's
Welcome, as the one screen (`docs/sign-in-options.md`, "The desktop"): the API has it switched off in every environment, so
the screen says it isn't on yet, and in Practice Developer's runs on a pretend code. The session it makes is kept and
refreshed as an Apple one is.

The signed-in tenant is the identity's own (`apple:<subject>`, or `email:` and a hash of the address), so it starts empty. A pilot shop is a tenant of its own
(`pilot:<uuid>`), and `apps/api/src/pilot.ts` says no session can ever carry such a tenant. So even signed in, the
desktop cannot read a pilot shop's work until the API links an owner's identity to a shop (an API ask below).

### What a shop owner on a Mac would actually do

- Today: nothing on the desktop. Owners have no accounts in week 1; they approve each reply from a signed link on LINE
  (`docs/decisions.md`).
- The intended path is a Sign in with Apple button in the app: the system sheet with Touch ID gives an identity token
  and nonce, and the same exchange runs. It needs, from the owner, an Apple developer team, the App ID
  `xyz.manut.desktop` with the Sign in with Apple capability, builds signed with that team (today's are ad-hoc), and
  `APPLE_CLIENT_ID=xyz.manut.desktop` on the Worker; and, in the app, a small native bridge to AuthenticationServices.
- Thai shop owners live in LINE, so LINE Login would be the friendlier sign-in. That is a second provider in
  `/v1/auth/exchange` (LINE's ID token is a signed JWT with its own key set), plus the link from a signed-in owner to
  their shop.

## Where the tokens live

- In the operating system's keychain, one generic password item (service `xyz.manut.desktop.api`, account `session`),
  holding `{ v, origin, tenant, deviceId, accessToken, refreshToken, accessExpiresAt, signedInAt, shops }` as JSON, where
  `shops` is each shop session by shop id: `{ role, accessToken, expiresAt }` (version 2; a value of version 1, which
  has no `shops`, is read as one with none, and nothing is written for it until something changes). Every write to the
  item, a refresh's new tokens or a shop session kept or dropped, takes its turn and writes what is held at that moment,
  so a refresh never writes back a shop list that a later change replaced, and nothing written after a sign-out brings the
  item back. The shell's
  `api_session_read`, `api_session_write` and `api_session_clear` commands (`apps/desktop/src-tauri/src/api_link.rs`)
  are the only way to it, and the page cannot name any other item. The app makes the item, so macOS lets it read the
  item without asking and asks the person before any other program reads it. Ad-hoc signed development builds change
  signature on each build, so macOS may ask once after a rebuild. A second item beside it (account `outpost`) holds this
  Mac's outpost and its credential (`docs/browser-control.md`); only the shell reads it, and no command gives it to the
  page. The page does not even learn which shop it is for: it tells the shell which shops it acts for as owner, and the
  shell decides (Several shops, above). It learns only the outpost's id, for the shop it asks about. A third item (account
  `shop-cache-key`) holds the key the offline cache is sealed with (The offline cache, below), 64 hex digits; the page is
  handed it, as it is handed the session, and imports it at once as a key script cannot read back.
- In memory, in the page's one `ApiSession` per origin, while the app runs.
- Never in localStorage (which holds only `manut.runtime`), a log, an address, or a command line. A session is never
  sent to any origin but its own.
- Never in the offline cache's file either: it holds what the screens read of the shop and nothing from the session, and
  that sealed (see Offline).
- macOS only for now. On Windows and Linux the keychain commands answer `unavailable`, Settings says "This computer
  cannot keep a session yet", and Connected cannot sign in; nor is any offline copy kept there. The crates either would use are already in the build
  (`windows-sys` for Windows' Credential Manager, `zbus` for Linux's Secret Service); the code is not written.

## How requests reach the API

The webview's own `fetch` cannot be used: the API's session routes answer no CORS, on purpose, and the packaged app's
content security policy allows no outside origin. The fork reaches the outside through programs the shell runs (`gh`
for GitHub), so the shell's `api_request` command runs the system's `curl`, which adds no HTTP library:

- The request (address, method, token, body) goes to curl on its standard input as a config file, so no token is on a
  command line. `-q` keeps the person's `.curlrc` out; `SSLKEYLOGFILE` is removed from curl's environment; curl runs by
  its full system path (`/usr/bin/curl`), so a `curl` earlier on PATH never sees a token.
- A body over 32 KiB is not a line of that config: the config ends with `data-binary = "@-"` and the body follows it on
  the same standard input, exactly as it is (`config_body`, item 238j5). Some versions of curl take at most 100 KiB of one
  config line: at a longer one the older of them make the request without its body, and the newer make none.
- Two routes may carry a larger body than the next point's 256 KiB, as the API takes one there: a member's face
  (`POST /v1/team/face`, about 428 KiB) and a message to Manut, which may bring a picture or a PDF
  (`POST /v1/chat/messages`, 4,390,912 bytes, item 238j5). curl gets a second more than the next point's 30 for each 64 KiB of
  such a body, 97 for the largest.
- The shell itself allows only an https origin or plain http on this computer, only `/v1/` paths with no `..` or `//`,
  only GET, POST and DELETE (and PUT to `/v1/consent/cloud` alone, written exactly: `PUT_PATHS`, item 232), a bearer token of
  the API's own characters, and a body of at most 256 KiB. Redirects are not followed. curl gets 10 seconds to connect and 30
  in all.
- The page learns the status and the body, or one word: `unsent` when curl never reached the host, so that nothing of the request left this
  computer (its exit codes 5, 6, 7 and 35, which all come before it writes the request; item 383c3b), `offline` when no answer came back
  and the request may have arrived (too slow, or the connection ended first), and `failed` for anything else, the shell's own refusals
  among it. A read takes the first two alike. Nothing else crosses, so curl's own messages, which could carry an address, stay in the
  shell.

## Offline, and other failures

The shared host's link is one of: connecting, open, signed out, offline, unavailable. Open is a live read of the API.
A runtime with nothing to show in any other state is closed to the store, which marks its chats stale and ends any turn
it was showing, and reads everything again when the runtime opens: after an outage nothing is replayed, the app's own
re-read brings it back, except that an ask which stopped waiting meanwhile is closed in Needs you (the store keeps the ask
cards it already has). With a kept read (below), offline and unavailable keep the runtime open instead.

- Offline (no network, no such host, nothing listening, too slow): the mode line says "Offline", the host tries again
  after 2 seconds, doubling up to a minute, and, with nothing kept to show, requests are refused with a translated
  "Offline: the Manut AI API cannot be reached.".
- Unavailable (a 5xx, an answer that is not JSON, any 4xx on a read the runtime needs): the same, as "Not answering".
- Signed out (no session, or the API ended it): the host waits until someone signs in in Settings, then reads at once;
  no restart is needed for that. Nothing is shown and nothing is kept (the saved read is deleted).

### The offline cache

Built. When a read fails because the API is offline or not answering, the app shows the last good read of the shop
instead of an empty screen, and says so (`src/runtime/http/cache.ts`, `host.ts`, `shop_cache.rs`).

- **What is kept.** After every good read, the minute's poll included: the tasks with their actions, the requests
  waiting for an answer (so what waits for the owner; approval-core's wire JSON, since version 2 of the file), the schedules,
  the inbound attention items, whether that feed is off, and the time of the read, copied field by field as the runtime
  already decodes them. The API's whole objects and the entries it could not read are left
  out. Never an older task or the cursor Show older reads from (Older tasks, below): the file keeps the newest 50 as it did. Never Buddy's
first-week questions (Buddy's first-week questions, above): a kept one would be asked again after it was answered elsewhere.
  Never a token, a refresh token, the device id or anything else from the keychain, and not the origin or the tenant
  either: the file's name is the only link to them. It does hold the shop's own words: task titles, the exact words of
  replies waiting for the owner and the LINE ids they go to, and schedule prompts. So the file is sealed (below), and the
  owner's alone (0600) as well.
- **Sealed.** Since version 6 the page writes the read sealed with AES-GCM (`src/runtime/http/seal.ts`), under a random
  256-bit key that only the keychain holds: one more item beside the session (account `shop-cache-key`), made by the
  shell from the system's random source (`SecRandomCopyBytes`) the first time a read is kept (`shop_cache_key.rs`,
  `shop_cache_seal_key`), never on a look, and never in a file or a log. Every write has a fresh random 96-bit nonce and
  GCM's 128-bit tag; the version, the origin and the tenant are bound in as associated data, so a file opens only as the
  version and the shop it was written for, even with the key. The file is one line that says its version before anything
  is opened: `{"v":6,"iv":"<16 base64url>","sealed":"<base64url>"}`; its shape is checked whole, with no JSON parser, so a
  file that is not one is never parsed. The page seals with the webview's Web Crypto, a public standard, where
  CommonCrypto's AES-GCM is private interface; it is handed the key as it is handed the session, imports it at once as a
  key script cannot read back, and asks for it once a run. The packaged page (`tauri://localhost`) is a secure context
  with `crypto.subtle`, checked on this Mac in a throwaway Tauri program on the app's Tauri and CSP; so is the development
  server's `http://localhost`. A file that does not open (changed, cut short, of another version, sealed with another key
  or for another shop) is deleted at the look that found it, and with no key in the keychain whatever is on disk is
  deleted without being read: version 5's plain file goes the first time the upgraded app looks during an outage, or is
  written over by the first good read. A keychain that refuses (locked, a denied prompt) keeps and deletes nothing that
  time. On a computer with no keychain (Windows and Linux today) no copy is kept at all, a file found is deleted, and while
  the API cannot be reached the line says "Offline. This computer cannot keep a saved copy yet, so none is shown"
  ("Not answering. …"); during an outage the run's last read in memory still stands in.
- **Where.** `~/.manut/shop-cache/<key>.json`, one file for the one sign-in. With several shops (since version 3 of the
  file), every shop's record in it is under that shop's id, with its name, owner and the person's role, so a shop's asks
  are only ever read back as that shop's (each owned shop's work too, A shop the person owns, above); the shell needs no
  change, since it keeps one file per sign-in and removes any other. The current version is 6 (5's read, sealed), and a file of
  any other is not opened: it is deleted (Sealed, above). A file written while the person was in no shop is the signed-in tenant's own. The key is the SHA-256, in hex, of the
  origin and the tenant, made by the page (`cacheKey`, with a small synchronous SHA-256 in `sha256.ts`, because the Web
  Crypto digest is asynchronous and exists only in a secure context); the shell accepts nothing but 64 hex digits as a
  name, never a path. It is written to a temporary file and renamed, so a crash never leaves half a file; at most 11 MiB of
  sealed text, which holds a read of up to 8 MiB; never through a link; and writing one shop's file removes any other's.
  Three shell commands do it (`shop_cache_write`, `shop_cache_read`, `shop_cache_clear`) and two more give and delete the
  key (`shop_cache_seal_key`, `shop_cache_seal_key_clear`), reached only through `shellCacheStore` in `shell.ts`, and nothing
  there ever raises: a disk that refuses is a cache that is empty. Calls to it run one at a time, in order.
- **When it is shown.** On a failed read (offline or unavailable) the host answers every screen from the last good read of
  this run, else from the file an earlier run kept, looked at once for the outage (an app that starts with no network).
  The runtime stays open, so the screens show it; no request is made per screen, and the host keeps trying as above. The
  line reads "Offline. Showing what was here at 14:05" ("Not answering. Showing what was here at 14:05" for an API that
  answers 5xx), with the day first for a read from another day ("Nov 22 14:05"). Buddy's row, Needs you, Home, History
  and Automations show the read as it was, which is what "at 14:05" qualifies. When the API answers again the host reads,
  replaces the cache with the new read, and the runtime closes and opens once, so the store reads everything again; an
  ask the kept read showed that is not waiting now (decided or expired meanwhile, or its task gone) is closed in Needs you.
- **Asks and writes.** An ask from the kept read is shown with its exact action in Needs you and Buddy's chat, but
  cannot be answered: answering needs the live record. The chat card's answers are greyed out and it says "Connect to
  answer this", and the runtime refuses `approval.respond` with that same message. So is `clarify.respond`, an answer to one of Buddy's first-week
  questions (the kept read holds none to answer). Every other write is refused with the offline message. No write
  is ever queued or sent later; when the app is back online it reads again, and the person does it again. An ask whose
  expiry passes while offline still shows as it was at the time of the read.
- **7 days.** A read more than 7 days old, counted from when it was read, is not shown: the line says "Offline. The saved
  copy is more than 7 days old, so it is not shown" and the runtime is closed, as with nothing kept. A read that was
  showing stops showing when it reaches 7 days. A file that is damaged, from another version of the app, for another
  origin or tenant, or dated more than 5 minutes ahead of this computer's clock is ignored as if none were kept, and one
  bad entry ignores the whole file: half a shop is never shown as the whole one. Such a file stays until the next good read
  writes over it; one that does not open goes at once (Sealed, above).
- **Never how it left.** How a request that left the open approvals was settled (When nobody here answered it, above) is read when it
  leaves and shown on the card; it is kept nowhere, so the file holds what it held before and its version did not change for it.
- **Forgotten.** Signing out in Settings, a session the API ends, a new sign-in over another session (this origin's or
  another's), and saving Practice or another origin in Settings › Developer all delete the file, and then the key it was
  sealed with, even when the disk refuses to remove the file: a copy of it that outlived the forgetting (a backup, a sync
  folder) can never be opened. The next read kept makes a new key.
- **Tests.** `seal.test.ts` (the format, a fresh nonce for every write, a changed byte, a file cut short, another key,
  another version, origin or tenant, no word of the shop in the file, the key that cannot be read back, and the clock-driven
  tests' stand-in held to Web Crypto byte for byte), `cache.test.ts` (what is kept, and the key's life: made at the first read
  kept, deleted with the file, a file that does not open deleted, version 5's deleted unread, no keychain, a keychain that
  refuses), `offline.test.ts` (the runtime over all of it), `shell.test.ts` (the five commands), `shop_cache_key.rs`'s tests
  on a throwaway keychain, and `e2e/cache-sealed.ts` in Chromium and in WebKit (the browser's own Web Crypto, and a restart
  with no network). A read that is on its
  way when the person signs out is not kept afterwards. After the saved choice moves away from the origin the page runs,
  it goes on reading until the next start but keeps nothing more, so the deletion is not undone. Practice never reads the
  cache: its runtime reaches no command of the shell.

## Next slices

1. **Answering approvals: built** (above), through the decide route for a session and approval-core's settle-once
   rules, never a second way round.
2. **Streaming events: the live feed is built, and switched off** (The live feed, above; `docs/pilot-api.md`, "The shop's
   live feed"; December item 61): a tenant-wide feed of pings over a WebSocket each shop's object holds, so a change shows
   within seconds; it brings the one-minute re-read forward and leaves it running underneath. Turning it on is the owner's
   (`docs/turning-on.md`). What it leaves for later: a task's row changing live (the store follows `thread.added` and
   `thread.removed` only, so a row of a task already listed changes when its screen reads its list again); reading only the
   shop that pinged rather than every shop; and the relay, once the owner turns it on (gate G3), as another way to carry the
   same pings.
3. **Asks of the API**, none built here: a way for Pause everyone to stop a job already running, and for a request to wait
   while the team is paused, if the owner wants the canvas's pause; a way to link an owner's identity to their shop; `APPLE_CLIENT_ID` on dev, or a LINE Login
   provider; a tenant-wide event feed (built since: the live feed); a helper's name with a decision (so "Already decided by Mint" does not depend on
   a note she passed on); and, for a helper's shop (A shop the person helps at, above), a worker's request carrying its action's own words in its
   detail, as a reply's does, since a helper's session reads no tasks and its card can say only the operation and where it goes ("shopee.refund to
   RP-118") of what it passes on to the owner. Neither widens what a helper's session may read. A way to say how a request that left on its own was decided is built (When nobody here answered it, above:
   `GET /v1/approvals?state=recent` read when an ask leaves, at one more request). So is the index of a shop's open requests
   this list asked for: the API's approval lookup (December item 48, `docs/pilot-api.md`, "How the shop's approvals are
   found"), so `GET /v1/approvals?state=open` reads only the tasks that may hold an open request, and `state=recent` costs a
   few more reads, not a walk of every task.
4. **Asks of the desktop:** the Sign in with Apple button; keychain support on Windows and Linux. (A helper's own session on the desktop is
   built: A shop the person helps at, above.) (A note a helper passed on with its
   request is drawn on the owner's card, "Passed on by Mint" and the note, and on the helper's as "Passed on to Noi":
   `shopAskLines` in `src/lib/shops.ts`, drawn by `chat/cards/Cards.slot.tsx`.) (Older tasks than the newest 50, which a screen asks for with Show older, are
   built: Older tasks, above. What it leaves for later is at the end of that section.)

## Undoing it

To take only the live feed out: drop `feed`, `feeds`, `timerAt`, `pinged`, `readBy`, `onFeedPing` and `lookAtFeed` in `host.ts`
(`schedule` and `clearTimer` then set no due time), `src/runtime/http/feed.ts` with `feed.test.ts` and `feed.host.test.ts`,
`FakeSocket` and `socketOpener` in `testkit.ts`, `pageSocket` in `index.ts`, and `wss://manut.xyz wss://*.manut.xyz` from
`connect-src` in `src-tauri/tauri.conf.json` (both entries) with the pins in `src/code/previewFrame.test.ts`. With the switch
off nothing needs taking out: every look reads off and no socket opens.

To take only how a card closes when nobody here answered it out: drop `closeFromRecent`, `readRecent`, `settledClosings`, `emitClosing`
and `keepClosing` in `host.ts` (the answer paths set `closings` as they did: only for an answer the API refused with a closing), the
`over` of `leftHow` and `leftShopHow` and the `Unsettled`, `Gone` and `Recent` types, `LEFT_READ_MS` and the `forgotten` counter,
`decided.ts` with `decided.test.ts` and `decided.host.test.ts`, the `rt.how.*` words, and the `recent` list of the fake API in
`testkit.ts` (`settledJson`, `approvalsListing`'s second list); `runtime.test.ts` then expects the closing before the changes again.
`AnswerContext.owner` and `whoDecided`'s `owner` may stay: they are what makes a helper's refused answer name the owner, and `answerAtShop`
gives it.

To take only the seal on the offline cache out (December item 60): remove `src/runtime/http/seal.ts` with `seal.test.ts`;
in `cache.ts` make `keep` write `encodeSnapshot` and `load` read `decodeCached` straight from the store again, and drop
`sealFile`, `openFile`, `key`, `sealing`, `NoKeychain`, `sealKey`, `dropSealKey` and the `unkept` read, with `CACHE_VERSION` 5
again (every sealed file then reads as another version's and the next good read writes a plain one); drop the same two calls
from `shellCacheStore` (`shell.ts`), `UNKEPT` from `host.ts`, the `unkept` line from `modeLine` (`link.ts`) and the
`mode.unkept*` keys; in the shell remove `shop_cache_key.rs` and the `shop_cache_seal_key` and `shop_cache_seal_key_clear`
commands in `lib.rs`, and give `MAX_BYTES` its 8 MiB; in the tests, remove `microtaskCrypto`, `useMicrotaskCrypto`,
`sealedFile`, `openedFile` and `keptPlain` from `testkit.ts` and look at the files' text as it is. A key the keychain
already holds stays there, unused, until someone deletes the item.

To take only the answering out: make `approval.respond` `notYet` again in `host.ts` and remove `answer`, `refresh`,
`closings` and `leftHow` there, `src/runtime/http/answer.ts` with its tests, `ApiSession.write` and the `removed` rule
in `session.ts`, `answering.test.ts`, the `note` of `prompt.expired` and the card's `expiredNote`, and the `rt.no.*`,
`rt.decided.*` and `rt.ask.*` keys. To read the asks from the export again as well: restore `pendingAsks` and `needs`
from the actions in `view.ts`, remove `src/runtime/http/approvals.ts`, the fourth read in `shop.ts`, the requests in the
cache (version 1 again), the `outdated` field (protocol, store, card) and `rt.updateToAnswer`, and the
`@manut/approval-core` dependency.

To take only a helper's pages out (A shop the person helps at, December item 69): drop `helpedShop`, `ownersWords` and `OwnersScreen` from
`src/lib/shops.ts`, `src/pages/OwnersOnly.tsx` with its test, the `helped` and `onNeeds` props and their uses in `TeamPage.tsx`,
`HistoryPage.tsx`, `ActivityPage.tsx`, `Automations.tsx` and `HomePage.tsx`, the `helping` mark in `Sidebar.tsx` with `.acct-role` in
`menu.css`, the named `not_permitted` words in `answer.ts`, the `owners.*` and `home.forHelped` keys, `helper.test.ts` and
`e2e/helper-shop.spec.ts`, and the row's mark in `e2e/shops.spec.ts`. The runtime's own refusals stay, so a helper's shop then shows its empty
lists again; nothing about the API, the cache or the session changes.

To take only several shops out: drop `readAll` and `depart` in `host.ts` (each read is `readShop` again), with
`src/runtime/http/shops.ts`, the `shops` of the keychain value (session.ts; version 1 again), the `shops` and `viewing`
of a read and of the cache file (version 2 again), the shop asks in `view.ts` and `approvals.ts`, the protocol's `shop`,
`asked_at`, `pass_on`, `passed_on`, `approval.pass_on`, `shops.list`, `shops.switch` and `shops.update`, the store's
`shops`, the switcher (`ShopSwitcher.tsx` and its place in `Sidebar.tsx`), the card's shop lines, the Practice shops
(`src/runtime/mock/shops.ts`), and the `shops.`, `card.pass*`, `card.askOwner`, `rt.only.*`, `rt.pass.*` and
`note.atShop` keys.

To take only the whole owned shop out (A shop the person owns): drop the export and routines reads in `shops.ts`
(`readShop`, `workOf`, `SHOP_EXPORT`, `TEAM_ROUTINES`) so a shop reads its asks only, `decodeWork`, `decodeTeam`,
`decodeTeamRoutines` and the attempts and draft of a task in `shop.ts`, the `work`, `team` and `routines` of a part and a
read, `src/runtime/http/work.ts` with `owned.test.ts` and `work.test.ts`, the members in `view.ts` (`team` is Buddy alone
again), the team writes in `host.ts` (`ownedTeam`, `change`, `pauseTeam`, `switchRoutine`, `switchAutomation`,
`showTeam`; the ops answer `not_yet` and `notYetShow` again), version 4 of the cache (3 again), `drafted` and `holds`
and the nullable `keptMonths` in `src/runtime/mission.ts` with the pages' uses of them (`pause.ts` `pauseWords`,
`TeamPage.tsx`, `job.ts`, `teamLine.ts`, `ActivityPage.tsx`), `serveShops`' work in `testkit.ts`, and the `rt.taskDraft`,
`rt.ownerOnly`, `rt.change.*`, `rt.ev.*`, `pause.r.*`, `job.step.drafted` and `act.st.drafted` keys; and give `rt.notYet`
its earlier words.

To take only Customize › Memory and routines out: make `memory.*`, `routine.create` and `routine.remove` `notYet` in `host.ts` (and
`memory.list` `notYetShow`), remove `src/runtime/http/memory.ts` with `memory.test.ts` and `routines.test.ts`, `makeRoutine`,
`removeRoutine`, `noTeam`, `routineWords` and the routine paths in `host.ts`, `routine.create` and `routine.remove` from `TEAM_CHANGES`,
the memory and routine routes in `testkit.ts`; give `rt.notYet` its earlier words; and, in the page, the shop each call names
(`memoryCallsFor`, `routineCallsFor`, the `shop` of every op in `src/runtime/memory.ts` and `routines.ts`), the Remove question
(`ask`, `removing` and `RoutineRow.removable`, with the `routines.remove*`, `routines.keep` and `routines.err.*` keys), the stock note
(`routines.form.stockNote`) and the reload on a shop switch in `CustomizePage.tsx`.

To read the export again in place of the task list (December item 44): read `GET /v1/tenant/export` in `readShop`
(`shop.ts`) and in `ShopSessions.readShop` (`shops.ts`) instead of `readTaskList`, `SHOP_SCHEDULES` and `SHOP_ATTENTION`,
and decode its `tasks`, `schedules` and `attention` in `decodeWork` again; keep the tasks in the export's order, which is
the order `decodeTasks` restores; put version 4 of the cache back with each task's `events` count (`cache.ts`); serve the
export again in `testkit.ts`; and move `screens.test.ts` back onto it, where it must still pass. The API's list
(`apps/api/src/task-list.ts`, `task-listing.ts`, the task object's `/listing`) and the owner's schedules and attention
reads in `shops.ts` can stay or go on their own.

To take only Show older out (December item 52): remove `jobs.older` from `MissionOps`, with the `older` of `jobs.list` and
`activity.list` there, the host's `showOlder`, `readOlder`, `listOf`, `editOlder`, `keepingOlder`, `pressing` and the `more` and `older`
that `atShops` copies, the mock host's `jobs.older` and the store's `missionOlder`; `src/runtime/http/older.ts`, `readTaskPage` and the
`more` and `older` of `ShopWork` and `ShopSnapshot` (`decodeWork`, `readShop`, `workOf` in `shops.ts`) and the `next` of
`TaskListRead`; `shownTasks` in `work.ts` (jobs and the log read `s.tasks` again); the `older` of `JobRow` with what `jobRows`,
`jobsTold`, `runningJobOf` and `failedJobOf` read of it; `src/pages/older.ts`, `ShowOlder.tsx`, the `older` of
`HistoryView` and `ActivityView`, `useJobList` (`useJobs` alone again) and the `.older` rules in `menuPages.css`; the `older.*` keys; and
the tests `older.test.ts`, `older.host.test.ts`, `src/pages/older.test.tsx`, `e2e/show-older.spec.ts` and the cursor tests in
`shop.test.ts`. The offline cache needs nothing: it never held any of it.

To take only the buttons out of notifications: pass no `approve` handler in `notifySessionEvent` (`store.ts`) and remove
`approveFromNotification`, `src/chat/cards/askNote.ts` and its use in `Cards.slot.tsx`; notifications then carry Look first and
Later. The protocol event's `kind` (`view.ts`, `protocol.ts`) is read only for this.

Practice is the default and Connected is reached only through Settings › Developer. To take the slice out, remove
`src/runtime/http/`, `src/runtime/setting.ts`, `src/runtime/link.ts`, `src/settings/DeveloperPage.tsx`,
`src/sidebar/ModeLine.tsx`, the `rt.`, `dev.` and `mode.` dictionary keys, `src-tauri/src/api_link.rs` with its four
commands in `lib.rs`, and the `security-framework` dependency in `Cargo.toml`. To take only the offline cache out, remove
`src/runtime/http/cache.ts` and `sha256.ts` with their tests, the `cache` and `keeping` options and the `cache` view in
`host.ts` (a failed read then drops the shop again), the `onEnd` option in `session.ts`, `shopCache`, `forgetShop` and
`shellCacheStore`, `saveRuntimeChoice` and `useShowingCache` in `link.ts`, the offline line in `Cards.slot.tsx`, the
`rt.connectToAnswer`, `mode.cached*` and `mode.old*` keys, and `src-tauri/src/shop_cache.rs` with its three commands in
`lib.rs`.
