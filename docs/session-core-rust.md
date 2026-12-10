# The session core in Rust: a design study (item 207)

The study for plan item 207 (`docs/plan.md`, issue #168), written on 2 Dec 2026 for the lead and the owner. The owner noted
that many AI tools move their engines to Rust, OpenAI's Codex CLI among them (`codex-rs`), and agreed to study it for
Manut AI. Nothing in the product changes with this document. Its calls are rows in
`docs/decisions/207-session-core-rust.md`; the moves it proposes are plan rows 212 to 219 and 221 to 224 at the end, for
the lead to add (220 has been the lead's own row since 3 Dec); "What was checked, and what was not" closes it. A claim that could not be checked here is marked **to verify**.

## In short

- **The question is who owns a session, not which language it is written in.** The Rust core already starts every agent,
  runs the adapter that reads its protocol, and holds each adapter's waiting requests (`agent_chat/`, `acp_chat.rs`).
  What the page owns is everything else a session is: the list, each chat's timeline and turn, the cards of asks waiting,
  the held messages, the work at a turn's end, and the only `Channel` an agent's events reach. Because only that page can
  hear an agent, a page that loads stops every agent the last one started (`reset()`, the first thing
  `windows/main.tsx` does), and a reload mid-turn loses the turn and its ask.
- **Recommendation: move ownership into the core one domain at a time, cheapest first.** A session core in the app's own
  process (`src-tauri/src/session_core/`), not in the terminal daemon, which stays item 153's byte hub. The page becomes
  a view: it folds the core's journal into what it draws and sends commands. It keeps its reducer, its cards, Kit's dial
  for now, and every screen.
- **The first move is small: adopt, do not reset.** A page that loads takes up the chats the app's process still runs,
  through the replay protocol item 153h built for kept lanes, instead of stopping them. That alone keeps an agent, its turn
  and its ask through a reload or a crash of the page. A turn that ends during the reload keeps its answer; until row 219
  only its follow-ups that are safe late run (the finished mark, the notification, the title), and the chat says the rest
  may not have.
- **Asks still settle once, through one rule set.** The core holds each agent ask as an approval-core record, settles it
  once, and only then tells the agent, as kept lanes already do in the page (`sessions/daemonLaneAsks.ts`).
  `packages/approval-core` stays TypeScript for the web app and the API; a Rust port of its 321 lines of rules and the
  package itself run one exported case file, as item 205 does for `mask-secrets`.
- **Reuse.** This repository already holds most of the parts: 153h's replay markers and its rule that a replay runs no
  automation, `DaemonLaneAsks`'s decide-then-deliver, 163's receipts, the daemon's ring and modes, and `running.rs`'s
  memory counters. T3 Code's server (MIT) gives the design of the journal: an event store read after a sequence, receipts
  for commands and an outbox of effects. From `codex-rs` (Apache-2.0, its licence and notice read) little code is worth
  taking: the way its app server keeps a pending approval for a client that goes away and puts it to the next one, and
  `ts-rs` for writing the protocol's types once. Its process handling repeats what the core already does, and its Seatbelt
  profiles belong to a separate, later sandbox item (row 224).
- **Measure before and after** (row 212): a reload mid-turn, memory, start time, and a phone's session with the window
  hidden, plus how often the page reloads or crashes at all and how many asks reach a person that Kit's dial would have
  answered.
- **Not worth it if** the numbers show the page seldom reloads or crashes and a hidden page keeps serving the phone well,
  or if the adapters cannot keep their state through an adoption. The first moves (212 to 216) are worth having even
  then; the rest should wait for the numbers.

## Why now, and what Codex's move says

The owner's note of 2 Dec 2026: many AI tools move their engines to Rust, OpenAI's Codex CLI among them, which moved from
TypeScript to `codex-rs`. What `codex-rs` is, as read here at `1396b2e0` (section 3): a workspace of 175 crates around one
engine (`core`, whose `ThreadManager` holds many conversations at once) that calls the model, runs and sandboxes its tools,
records each session as a JSONL file and asks for approvals; every client is a view of it, the terminal UI in the same
process and the IDE extension and other apps over `app-server`, a JSON-RPC front end whose types are written once in Rust
and exported to TypeScript.

Two things in that shape matter here. The engine owns the session and the clients only show it, which is this study's
proposal. And a pending approval outlives a client that goes away and is put to the next one that connects, which is what
a reload needs. One thing does not carry over: Codex is the agent, so its rewrite was an agent loop in Rust. Manut AI hosts
other people's agents, never runs their tools itself, and already does that hosting in Rust. The move worth making here is
the ownership, not a rewrite.

## 1. What the page owns today that is engine, not view

### What the core already owns

- **Every agent's process.** Chats run on pipes (`ChatSessions::spawn`, `agent_chat/live.rs:654-718`: a reader, an
  adapter and a writer thread each), terminals on a pseudo-terminal (`Sessions::spawn_cmd`, `sessions.rs:1176-1230`),
  DeepSeek Harness one process a message (`dsh_chat.rs`), the ACP agents through `acp_chat.rs`. Codex runs as its own
  `app-server` (`chat_args`, `sessions.rs:186-201`).
- **Every agent's protocol.** The adapters (`agent_chat/claude.rs`, `codex.rs`, `pi.rs`, `acp_chat.rs`) turn the agent's
  lines into the chat's events (`approval.request`, `turn.end` and the rest) and hold its waiting requests in memory:
  `claude.rs:565`, `codex.rs:600-613`, `acp_chat.rs:1299` and `1333`, `pi.rs:607-644`. An answer from the page
  (`chat_input`, `lib.rs:994`) takes the request out and writes the reply to the agent (`live.rs:868-884`).
- **What outlives a quit**, behind a switch that is off by default (`term_daemon/settings.rs:43-47`): kept terminals, and
  Claude Code and Codex chats as kept lanes. The daemon keeps a lane's output (16 MiB) and the app rebuilds its adapter
  from it on the next launch, emitting each ask still waiting once, marked as a replay (`agent_chat/daemon.rs:336-372`).
- The window registry and its receipts (`windows.rs`, item 163c), the doors' transport (`remote_door.rs`,
  `local_door.rs`), the files as a turn left them (`turn_files.rs`) and attachments (`session_files.rs`).

What the core does not keep is a chat's events. `deliver` hands each one straight to the `Channel` the page passed to
`chat_start` (`live.rs:101-110`, `lib.rs:964-988`), nothing is buffered beyond one read's merged text, and a send that
fails is ignored (`let _ = on_event.send(...)`, `lib.rs:980`). The core holds state with `Mutex` maps in `tauri::State`
(`Shell`, `lib.rs:115-124`) and plain threads; tokio is not a direct dependency (it is in `Cargo.lock` through Tauri).

### What the page owns

| What | Where (lines) | On a reload or a crash of the page today |
| --- | --- | --- |
| The session list and each session's record: agent, folder, account, mode, model, the agent's conversation id, lane, status | `sessions/sessions.ts` (`createSessions`, 3,092), kept as one snapshot in localStorage (`app/resume.ts` 314, `app/resumeBoot.ts` 168) | Comes back from the snapshot. A Claude Code or Codex chat that was running starts again with `--resume`; the others come back paused with Resume |
| The listener of each agent's events | the `Channel` made in `chatStart` (`sessions/host.tauri.ts:66-73`) | Gone with the page. So the new page stops every chat and terminal the last one started before anything is drawn (`windows/main.tsx:35-36`, `host.tauri.ts:32-38`; `chat_close_all`, `lib.rs:1992-1994`; `ChatSessions::reset`, `live.rs:918-923`) |
| Each chat's timeline and turn: messages, steps, tool cards, diffs, plans, the turn's state | `state/createStore.ts` (1,673), `state/reducer.ts` (915) | Only the last 40 messages of the newest 20 chats come back, each cut at 4,000 characters (`resume.ts`); steps, cards, diffs and plans are lost |
| Asks waiting for the person | `ApprovalItem`s in the store, and the guard that lets one answer through (`chat/cards/respond.ts`, item 163e) | The agent that asked was stopped, so its ask goes with its turn. Nothing asks again, and the resumed conversation has no turn running |
| Asks the app raises itself | seven `InMemoryApprovalStore`s: `jobs/helperAsks.ts`, `jobs/reachAsks.ts`, `code/reviewAsk.ts`, `runtime/artifactAsks.ts`, `runtime/skillInstallAsks.ts`, `threadsMcp/asks.ts`, `sessions/daemonLaneAsks.ts` | Lost |
| Kit's dial, which answers some asks with no person | `kitAsk` (`sessions.ts:534`), `code/kitAsks.ts` and the command reader in `code/command/`, about 4,000 lines on `@manut/member-grants` | Runs only while a page listens |
| Held messages (the steer queue): sent one per turn as each turn ends | `sessions/steerQueue.ts` (142) | Come back in the chat's box, unsent ("a held message ... lives only in memory", `resumeBoot.ts`) |
| The work at a turn's end: the row's "finished" mark and the notification, the title, the branch, a lane's test runs, a pull request the chat opened, the files as the turn left them for Rewind, helper lanes, Kit's reach, a workflow's next step | `handleAgentEvent` (`sessions.ts:637-896`), `sessions/rewind.ts`, `jobs/helperRuns.ts`, `jobs/reachChats.ts`, `src/workflows/` | A turn that ends while no page listens does none of it |
| Keeping the Mac awake while agents work | the page sends `power_busy` edges (`power.rs:1-3`) | An edge lost in a reload leaves the assertion until it lingers out, or lets the Mac sleep through a turn |
| The second window's owner | main's page drains the window's intents and publishes its views (`windows/bridge.ts`, `windows.rs`); "One store, owned by main" (`docs/second-window.md:62-83`) | Main's new start moves the owner epoch: queued work is refused `stale_owner`, started work becomes unknown, and the window closes (`windows.rs:748-785`, item 163m) |
| A paired phone's host | `remote/serve.ts` (997) and `remote/host.ts` (926), reading the store (`remote/fromStore.ts`); the doors carry only sealed frames, to the page (`remote_door.rs`) | Every phone's stream ends. Row 206 moves the host |
| The connected runtime (Buddy's team on the API) | `runtime/http/host.ts` (1,533): a read every minute and a feed socket per shop | Nothing durable: its asks wait on the API and settle there through approval-core, and the new page reads them again |

Also lost in a reload, by 163's account: the words typed in a box since its last saved draft (at most 1.5 s), a file's
unsaved edits (`code/editBuffers.ts`), and a press made after the reload began but before the new page started (163m,
163n).

### What a hidden window does today

Closing the window hides it by default (Settings, General, "When the window closes"; `tray.rs:1-6`, `tray.rs:78-86`), and
the page keeps running, so everything above keeps working, on WebKit's terms for a hidden page: no animation frame, and
timers held to a coarse beat (163n's row "Bounds with main hidden"). How often those timers run in a built app is a check
for a person that has not been made (`docs/second-window-checks.md`, 5.2). The phone's host, the connected runtime's
minute read and the work at a turn's end all run on them. With that setting off, the close quits the app; then only the
daemon's kept lanes and terminals go on, and nothing is answered until the app is back (item 153's promise,
`docs/terminal-daemon.md:10-15`).

### When the page reloads in a built app

- Switching the runtime between Practice and Connected reloads it on purpose (`restartApp`, `runtime/link.ts:116-121`),
  and Settings says beside the button that this stops the terminals and coding sessions.
- WebKit's content process can end (memory pressure, a crash). wry 0.57.1, the version in `Cargo.lock`, calls a handler
  for that only when one is set (`wkwebview/navigation.rs:121-129`), and this app sets one only for the outpost's browser
  (`outpost/browser.rs:421`). What the main window does then, a blank page or a fresh load, is **to verify** (the second
  window's checks crash a page on purpose, 5.7).
- A development reload, and Command+R if a release build answers it (**to verify**).

How often any of these happens to a person is not known. Row 212 counts it, and that count decides how far past the first
moves this is worth going.

## 2. The shape of a Rust session core

### Where it lives

In the app's own process, as a module beside `agent_chat` (`src-tauri/src/session_core/`):

1. That process already holds every agent and its adapter. Moving ownership there adds no process, socket or handover.
2. It outlives everything the page does: a reload, an ended content process, a hidden window.
3. It keeps item 153's rule that the daemon reads no agent message (rule S1; `term_daemon/lanes_tests.rs:614-631` fails if
   the daemon's storage names `agent_chat`, `approval_core` or an agent's request), so a daemon that outlives an update
   never reads anything with old code. A core in the daemon would break that rule, and its state would need a handover
   that moves more than descriptors and bytes.
4. It keeps the owner's answer of 30 Nov to 153: while the app is closed nothing is allowed, approved or answered. The
   core ends with the app; what outlives the app is still only the daemon's bytes, taken up again as today.

Not chosen:

- **A sibling process of the same binary** (`manut --session-core`, on the daemon's frames, proof, door and client). It
  would let sessions and phones work with the app quit, which is a new promise only the owner can make, and it reopens the
  update problem 153 avoided. Left as an open question below.
- **Today's TypeScript engine moved out of the page without Rust**: a Bun or Node process beside the app, as Paradev's
  `host-service` and T3 Code's server are (`docs/paradev-parity.md:235-237`), or a hidden webview kept only for the
  engine. Either keeps the code as it is. But a sidecar is a second runtime to ship and sign and a third place where
  state lives, a hidden webview has the timer problem above and still ends with WebKit's content process, and neither
  holds the agents, which the core already does.
- **The whole store ported to Rust at once**, which 163 ruled out for the second window ("Those options add another owner
  or a large rewrite", `docs/second-window.md:79-81`). That still holds: this design moves one domain per ticket, each
  with one owner, and leaves the view's reducer where it is.

### How this answers 163's rules

163 said the window registry's records are "transport records, not domain state: Rust cannot decide an ask, send an agent
message or reconstruct an application owner from them" (`docs/second-window.md:92-94`; 163c's row of 29 Nov). Those rules
keep a second owner from growing beside main. Here each ticket makes the core the one owner of its domain and takes that
domain from the page in the same change, so two stores of the same thing never exist. The core records the person's
answer and settles it once; it does not answer for the person. Kit's dial, the one thing that does, stays in the page
until its own cases are shared (row 223, built: `apps/desktop/src/code/dial.cases.json`, written by `dialCases.test.ts` from the calls the dial's own suites make).

### What moves, and where

| Today in the page | In the core | Row |
| --- | --- | --- |
| Every chat stopped on load (`reset()`); the page's `Channel` as the only listener | `session_core::live`: a chat's listener can be replaced, a bounded record of what it sent, each open ask's event kept apart from that bound, the last turn's end a page acknowledged, `chat_list`, `chat_adopt` and `chat_ack` | 213 |
| Every terminal the page started stopped on load | the same for pseudo-terminals, with the ring and modes the daemon already has (153c) | 214 |
| approval-core's rules exist only in TypeScript | `session_core::asks`: the rules in Rust, passing the package's own exported cases | 215 |
| An agent's ask is a card, and a request in its adapter's map | each ask an approval-core record in the core, settled once and then delivered; the `power_busy` edges and the end-of-turn notification from the core | 216 |
| A chat's events live only in the store; the resume snapshot keeps 40 messages | `session_core::journal`: every event with its sequence, in memory and on disk; subscriptions by cursor | 217 |
| The session list in `sessions.ts` and `manut.resume` | `session_core::table`: the records on disk, and the restore at start | 218 |
| Held messages, the Rewind snapshot's trigger, the work at a turn's end | the steer queue and the trigger in the core; an outbox of the page's effects | 219 |
| Main owns the second window's sessions | windows read the core | 221 |
| The phone's host reads the store | the phone's host reads the core | 222 |
| Kit's dial | its cases shared; a port only if the numbers ask for one | 223 |

### What stays in the page

- Everything drawn: React, the timeline's fold for display (`state/reducer.ts`), the cards, the composer and its
  drafts, navigation, xterm, Settings and the four dictionaries.
- The 163e guard in `respond.ts`, which "decides nothing" and only keeps a second request from being made while the
  first is on its way. It then calls the core instead of `chat_input`.
- Kit's dial until row 223, answering through the core like any other surface.
- The work at a turn's end that only adds to the view (a title, the branch, a lane's test lines, a pull request's link),
  taken from the core's outbox by one page, never on a replay.
- The connected runtime (`runtime/http/`): what it shows already lives on the API, and a phone reaches shop asks through
  the web app.
- The asks the app raises itself (helper lanes, Kit's reach, reviews, skill installs, artifacts, the threads MCP) stay with
  their features. While they do, a reload loses them as today and a phone does not see them. From row 219 the two a turn's
  end raises, Start helpers and Kit's reach, are held in the core's outbox until the person settles them, so they survive
  a reload (section 4).

### The protocol between them

Commands, through `invoke`, each with an id the page makes:

- `core_hello() -> { protocol, started, cursor, sessions }`: `started` changes when the app's process starts again, so a
  page knows whether the processes it remembers are the same ones; `sessions` is each session's summary (its status, its
  open asks with their revisions, its turn).
- `core_subscribe({ after }, on_event: Channel) -> { subscription, from }`, once for each window: every event after
  cursor `after`, in order, each as `{ cursor, session, seq, event, replay }`. When `after` is older than what the core
  keeps in memory it reads the session's journal on disk, and when that does not reach back either, the session's summary
  comes with `history_missing`, which the page already shows for a kept lane ("Running without history", with Stop and
  Resume).
- Session commands: `core_start`, `core_send`, `core_steer`, `core_interrupt`, `core_answer`, `core_mode`, `core_model`,
  `core_effort`, `core_rewind`, `core_stop` and `core_close`. Each takes a `command_id` and returns a receipt: accepted
  (with the cursor of the first event it caused), refused (with a code), or unknown. The same `command_id` sent again gets
  the same receipt and changes nothing, so a page that reloads in the middle of a press asks for its receipt instead of
  pressing twice. That is the shape of 163's receipts and of T3 Code's command receipts.
- Hints are events with no payload, as 163's `windows-changed` already is. Data never goes through a global event.
- Each command reads its caller from the webview Tauri hands it, as `windows.rs` does for 163, so a second window can act
  only on the sessions it shows, whatever its message says.

**Why a channel and a cursor, and why the core must hear a page load.** Tauri 2.12.7, the version in `Cargo.lock`,
delivers a channel's message by running its callback id in the webview that made it (`ipc/channel.rs`, `channel_on`).
After a reload the new page has no such callback: a small message is lost in silence, and a large one is dropped with the
comment "the webview was closed (or replaced by a new one with the same label), so nothing would ever fetch this data".
Either way the send returns `Ok`. Delivery is exact only if the core drops a webview's subscriptions when that webview
starts loading a page (`Builder::on_page_load` and `PageLoadEvent::Started`, which the core already uses for previews,
`preview_view.rs:531`), and every page subscribes with the cursor it has, so whatever went into the void is sent again.
Global events (`emit`) would reach every window, carry whole states and miss what happened while a page was loading,
which is why 163 refused them for the second window.

**One definition of the types.** The protocol's types are written once, in Rust with serde, and the page's TypeScript
types are generated from them, with `ts-rs` as a development dependency as codex-rs does, or with `schemars`, which is
already in `Cargo.lock` through Tauri, and a CI check that the generated file is current. Golden journals, recorded
by the core's tests with a stand-in agent, are what the browser specs' mock host (`sessions/host.mock.ts`, 2,541 lines)
plays back, so the mock and the core cannot drift apart unnoticed.

### What `windows/bridge.ts` and the ask paths become

- A second window subscribes to the core for the sessions it shows and sends session commands to the core itself. What
  it draws is the core's journal folded by its own copy of the view's reducer, so it is still "a view of the owner"; the
  owner is now the core. Main's drain and publish stay for what only main has: the window's place, focus, Close Window
  and the pane's layout.
- `chat/cards/settleOnce.test.ts` (from line 327) fails when anything under `windows/` names an approval store,
  approval-core, `chat_input` or `approval.respond`. That rule stays, with `core_answer` added to the names, so a window
  answers only through `respond.ts`.
- Every surface that answers an ask (the card, Home, a notification, a phone, a window, Kit's dial) still goes through
  `settleApprovalOutcome` (`respond.ts:215`), which calls `core_answer` instead of `chat_input`. The core settles once
  and every view hears `approval.resolved` with who decided.

### How asks settle once, with one rule set

1. The core's store keeps approval-core's contract (`packages/approval-core/src/store.ts`: open, revise, withdraw,
   decide, get, standing), each read and write one step under the session's lock. That is the contract's own rule: "an
   `await` between the read and the write would let two decisions both read `pending` and both settle"
   (`in-memory-store.ts`).
2. An agent's ask is opened as kept lanes open it today (`sessions/daemonLaneAsks.ts`): kind `command`, its choices as
   options (`deny` declines, `once` and `session` approve), a question as one `answer` option; withdrawn when the agent
   takes it back, answers it some other way, or ends.
3. Decide, then deliver. Only a decision the rules accept reaches the agent's input, and a delivery that fails stays
   decided and is never sent again (the rule of `DaemonLaneAsks.settle`: "an uncertain reply must never be automatically
   retried"); the card says it was not delivered.
4. One rule set. approval-core stays TypeScript and unchanged for the web app and the API. A script exports its contract
   suite (`test/store-contract.ts`, 747 lines) and its model check (`test/model-check.test.ts`) as one case file in the
   package (`test/cases.json`: each step and the result it must give). Vitest runs the TypeScript store against it, `cargo
   test` runs the core's, and a mutant of each side must fail its own run. Item 205 does the same for secret masking with
   `packages/mask-secrets/test/secrets.cases.json`. No JavaScript engine runs in the core. Built in item 215: the file is
   written by the package's `test/cases.test.ts` (`UPDATE_APPROVAL_CASES=1`), which fails in CI when it is not current;
   it keeps every contract test's calls and the first step of each class of the model check's search (`test/cases.ts`
   says which), and `src-tauri/src/session_core/asks.rs` passes it (`docs/decisions/215-approval-rust.md`).
   Row 216's first slice (4 Dec 2026) built steps 2 and 3 for the chats of the app's own process:
   `src-tauri/src/session_core/agent_asks.rs` opens each ask as the adapter emits it, before any page hears it; `core_answer`
   takes a command id, the request, the option, the revision seen and who decided, and answers with a receipt (accepted,
   refused with approval-core's word, or undelivered); the same command id from the same chat for the same press gets the same receipt, while it is among the newest 512 kept in memory (a receipt is not kept past that. When one is evicted, a press for an ask already settled in a chat that still exists is decided again by the store, which answers `already_decided` and delivers nothing. An app restart drops the old in-memory chat and its store with every receipt, so nothing of it is answered afterwards. An adapter that reuses a request id for a new ask is not protected from such a replay, since the command carries no ask generation, and that is left open). The page's answer route
   (`sessions/coreAnswer.ts`, under `respond.ts`) calls it in place of `chat_input`, and `chat_input`'s own answers are decided
   there too. Lanes the terminal helper keeps still settle under `DaemonLaneAsks`. Its second slice, row 216b (4 Dec 2026,
   `docs/decisions/216b-core-asks-rest.md`), moved the keep-awake edges and the end-of-turn notification of those chats into
   the core: `session_core/turns.rs` counts the chats mid-turn from their adapters' events and sends `power.rs` one edge for
   the first and one for the last, beside the page's own; each turn end's notice is kept in the chat's record
   (`agent_chat/adopt.rs`) and given once to the first page that asks (`chat_notice`), which says it in its own words, so a
   turn's notification can be shown at most once across reloads (a reload after a page claimed the notice and before it showed it can lose that notification) and one that ended with no page is told when the next loads.
5. What approval-core leaves out stays where it is. It has no "approve always" effect, on purpose (`types.ts`), so Always
   allow and Allow for the session approve this one request, and the rule they leave behind is the agent's own (its
   session permission) or Kit's kept rule, as today.
6. The page keeps approval-core for reading only: `requestStanding` for a card's "changed, look again" and `mayDecide`
   for the buttons a role sees.

## 3. Reuse first

### Already in this repository

- **Kept lanes (153h)** built the protocol this design generalises: a replay marked `replay: true` with an ordinal per
  process (`daemon_event`), `session.kept` and `session.live` around it, and the page's rule that a replay "rebuilds state
  only. In particular, it never runs Kit's dial, helper/reach requests, a title run, a watcher, a notification or a queued
  message" (`sessions.ts:659-661`). Row 213 uses all of it unchanged.
- **`DaemonLaneAsks`** (41 lines): an agent's ask as an approval-core record, decide-then-deliver, and a failed delivery
  that stays decided. Row 216 is this, in the core.
- **163's receipts and generations** (`windows.rs`, `windows/protocol.ts`): ids for intents, a ledger that answers the same
  id the same way, and an epoch that tells a new owner from an old one.
- **The daemon's ring and modes** (153c, from Paradev's `TerminalModes` and `ControlSequenceScanner`): what row 214 needs to
  draw a terminal again after a reload.
- **`running.rs`'s counters** (item 154): a process tree's physical footprint on macOS
  (`proc_pid_rusage`, `ri_phys_footprint`, `running.rs:985`), which row 212 reads for the memory measure.

### codex-rs (Apache-2.0)

Read at `1396b2e0e72648cb63530dd2e968ee8dd8508da3`, the newest commit touching `codex-rs` on 2 Dec 2026, through GitHub's
contents API only: nothing was cloned, built or run. **Licence:** Apache-2.0 (`LICENSE`; `codex-rs/Cargo.toml:188`, which
every candidate crate inherits). The repository's `NOTICE` names code derived from Ratatui under MIT, with Ratatui's
copyright lines, and `codex-rs/vendor/bubblewrap/` is under the GNU LGPL v2 and is not a candidate. A project that copies
Apache-2.0 files keeps the licence text with them, marks each file it changes, and carries the `NOTICE`.

Codex already runs here as a client of that code: the core starts it as its own `app-server` and speaks its JSON-RPC
(`chat_args`, `sessions.rs:186-201`; `agent_chat/codex.rs`, 1,704 lines).

Worth taking, all of it small:

1. **How a pending approval outlives its client** (the design, and a few dozen lines if copied).
   `app-server/src/outgoing_message.rs` gives each request to a client an integer id and a one-shot reply;
   `take_connection_callback` (line 800) refuses an answer from a connection the request was not sent to and removes the
   request on the first answer, so a second answer finds nothing. When a client goes (`connection_closed`, line 425) its
   pending approvals stay, and a client that connects again is sent them once more (`replay_requests_to_connection`, line
   634; `app-server/README.md:17`). That is rows 213 and 216's behaviour for a page that reloads. Codex does not replay the
   notifications a client missed (its README asks the client to read everything again, line 136); the journal's cursor
   (row 217) goes further.
2. **The protocol's types written once.** codex-rs derives its TypeScript from its Rust types with `ts-rs` (version 11,
   `Cargo.toml:579`; `app-server-protocol/src/export.rs` writes the types and a JSON Schema). ts-rs is MIT
   (`Aleph-Alpha/ts-rs`, 12.0.0 its newest release) and not in this app's `Cargo.lock`. As a development dependency it
   would write the page's types while `cargo test` runs and never ship in the app; what it builds is **to verify** with
   `cargo tree` when row 217 is built.
3. **The decision words, for the mapping only.** `ReviewDecision` (`protocol/src/protocol.rs:4647`: approved, approved for
   the session, denied, abort, timed out) and the app server's accept, accept for the session, decline and cancel
   (`app-server/src/bespoke_event_handling.rs:2052-2067`) map onto this app's `once`, `session`, `deny` and a Stop. The
   Codex adapter already maps them, so nothing is copied.

Read and not taken:

- **`utils/pty`** (codex-utils-pty, about 126 KB): pseudo-terminal and pipe spawning with process-group kills, on tokio,
  built on `portable-pty` 0.9, the crate this app already uses. The core already gives every chat its own process group so
  a close stops what it started (`live.rs:125`) and supervises it with tested code; taking this would replace working code
  with the same thing on another runtime.
- **`rollout/src/recorder.rs`** (78 KB): a session as a JSONL file, with resume and listing, on `codex-state` and sqlx.
  Row 217's journal is an append-only file per session with a sequence, a few hundred lines of its own; the recorder's file
  naming and flushing are worth reading when it is built.
- **`execpolicy` and `execpolicy-rules`**: prefix rules that allow, ask or refuse a command, with Starlark in the first.
  Kit's dial already reads commands more closely (the command reader in `code/command/`, with fuzz tests and a zsh
  oracle). If the dial ever moves (row 223) its own cases come first, and these are a reference.
- **`sandboxing/src/seatbelt.rs`** and its four `.sbpl` profiles (about 53 KB together): `sandbox-exec` with a policy of
  read only, workspace write or full access. It is the sandbox Codex puts on its own commands, which it already does when
  it runs here. A profile of this app's own around a lane's agent is another question, for row 224. The crate needs
  `codex-protocol`, `codex-utils-pty` and `codex-network-proxy`, so only the file and its profiles would be copied.
- **The engine and its front end** (`core`, its `ThreadManager`, the `app-server` crates), **`protocol` as a dependency**
  (ICU crates, gix-url, schemars and an HTTP client come with it) and **the MCP crates** (`codex-mcp`, `rmcp-client`, tied
  to Codex's sign-in): they are Codex's own agent loop and model client.

### T3 Code (MIT)

T3 Code's server, read at `758f73a7103c0efda3e9a4a333bde0c7a7119cce` (`pingdotgg/t3code`, MIT, read through GitHub's
API on 2 Dec 2026), is the closest design to the one proposed here: its web page is a view of a server that owns the
agents. `apps/server/src/orchestration-v2/EventStore.ts` appends events and reads them back after a sequence, for one
thread or all, by the command that caused them, with the latest sequence; `EffectOutbox.ts` keeps the work events lead to
apart from the events themselves, including `provider-runtime.continue` with a count of processes lost and a cause that
tells an agent's own exit from a server restart; `CommandReceiptStore.ts` keeps one receipt for each command id
(`insertIfAbsent`: accepted or rejected, with the sequence the command led to). It is TypeScript on
Effect and SQLite, so it lifts as a design, not as code: the journal's read after a cursor (row 217), the receipts (rows
213 and 216) and the outbox that runs each effect once and never on a replay (row 219).

### Orca, Paradev, GoSpark and Oh My Hermes

- **GoSpark** (ours): its `ThreadRuntime` and provider events are already ported as `packages/agent-events` (a pure reducer
  that rebuilds a timeline from a log), and its decision binding is in approval-core. Neither is used by the desktop's
  sessions today; the journal's events stay the bridge's (`lib/protocol.ts`), so nothing of GoSpark is needed here.
- **Orca** (MIT, `stablyai/orca`, read at `4eb988cba10d7835ef9af19c6db1dc76b1c483cc`): approval-core already carries its
  settle-once lesson (`transitions.ts`: its decision gate "could settle one twice"). It is an Electron app whose agents run
  in its main process and a Node daemon (`src/main/daemon/`, with `sessions/`, `providers/`, `permissions/` and
  `history/`): the same split as this design, in TypeScript, so nothing lifts as code. Its daemon's rules for who may
  touch a socket's name (`src/main/daemon/AGENTS.md`) are worth reading before any second process of ours gets a socket.
- **Paradev** (MIT): `host-service`, a Node server with SQLite beside its renderer, is the same split again
  (`docs/paradev-parity.md:235-237`); its `pty-daemon` was read for 153.
- **Oh My Hermes** (MIT): the desktop's own start. Its bridge protocol (`lib/protocol.ts`) is what the journal carries.

## 4. The order of moves

Each move is one ticket that ships alone, with the switch it needs, and each begins by pinning today's behaviour with
tests that still pass after it (or that it changes on purpose, saying so). The numbers are row 212's, taken before the
first move and again after each.

| Row | The move | Pins first | Measure after |
| --- | --- | --- | --- |
| 212 | Measures, and nothing moved | (none) | The baseline below |
| 213 | Adopt, do not reset: chats | A reload stops every chat (the `reset` tests, `e2e/window-bootstrap.spec.ts`); a kept lane's replay shows one card and only a press answers (`e2e/daemon-lanes.spec.ts`); a replay runs no follow-up (`sessions.ts:630`, `659-661`) | A reload mid-turn: the same process, the turn goes on, the ask shows once; a turn that ends during the reload is marked finished once and says what did not run; an ask whose turn's output passed the bound still shows and answers once |
| 214 | Adopt, do not reset: terminals | What `session_close_all` stops today, and the daemon's attach tests | A terminal redrawn after a reload, its program still running |
| 215 | approval-core's rules in Rust, one case file | The package's own suite, unchanged | Both suites green on the one file; a mutant of each side fails |
| 216 | Asks in the core | 163e's guard (`settleOnce.test.ts`), the phone's Allow, Kit's answers, the kept lane's replay | An ask answered from the card, the phone and a window settles once; a reload mid-ask keeps it; a turn that ends during a reload notifies once |
| 217 | The journal | The resume snapshot's tests, the replay rule (`sessions.ts:659`) | A reload mid-turn draws the whole chat; memory of the core and of the page |
| 218 | The session list in the core | `app/resume.test.ts`, `restore` in `sessions.ts` | Start time to the list and to each continuing chat |
| 219 | Turn-end work in the core | The steer queue's tests, Rewind's, a workflow's next step | A turn that ends during a reload: its held message goes, its Rewind point exists, its title comes once; a page that goes between taking an effect and finishing it leaves no workflow step run twice |
| 221 | The second window reads the core | 163's window tests and specs | A main reload no longer closes the window |
| 222 | The phone's host reads the core | Row 206's tests | A phone's list, open and Allow with the window hidden for an hour |
| 223 | Kit's dial: its cases shared | `code/command` and `kitAsks` tests | None of its own: the lead decides on a port once row 222 has shipped, from row 212's count of asks the dial would have answered |
| 224 | A Seatbelt profile around a lane's agent: a study and a spike, apart from the moves above | (none; a switch that stays off) | What Claude Code and Codex can still do inside it |

**Between rows 213 and 219, a turn that ends while no page listens.** Row 213 replays to an adopting page under 153h's
rule, so nothing automatic runs twice: a replayed event rebuilds state only (`sessions.ts:659-661`), and neither a helper
lane's run nor a workflow hears it (`sessions.ts:630`). A turn that ended during the reload would then lose, without a
word, every follow-up a live turn's end runs (`sessions.ts:849-894`). So the page acknowledges each turn's end once it
has handled it (`chat_ack`, with the event's ordinal), and on adoption a turn whose end no page acknowledged is one no page
handled. The last event the core sent cannot be that mark: a send to a page that has stopped still returns `Ok`, and a
content process that ends says nothing until the next page loads. For such a turn, the adopting page runs once only what
is safe late and needs no memory of the turn: the finished mark, the notification (until row 216 sends every one from the
core), the agent's title and branch, and a title run. The rest waits for row 219, and the turn says so in one line (it
ended while Manut AI reloaded, so its other follow-ups may not have run): it has no Rewind point of its own, no Start
helpers or reach card, no test lines or pull request link read from it, and a helper lane's end and a workflow's next step
go unheard. A turn the old page handled but whose acknowledgement was lost runs the safe part again: the mark and the reads
change nothing and a title run is skipped once the chat has a title (`wantsTitle`, `sessions/titleWords.ts:31-36`), so only
the notification can repeat, once for each page that handled the turn's end without acknowledging it, until row 216 sends
every one from the core. Held messages are back in the box unsent, as after any reload today. None of this is worse than
today, where the reload stops the agent in the middle of the turn.

**What row 213 built (4 Dec 2026).** The record is `agent_chat/adopt.rs` beside `agent_chat/live.rs` (not yet a
`session_core` module: it is the first piece of one, and moves with row 217's journal). Only Claude Code's and Codex's chats
are taken up, since only their adapters say every request their agent waits on (`Adapter::adoptable`); every other chat stops
on a load as before. The asks an adoption replays are read under the adapter's own lock, so none arrives or settles between
the reading and the replay. Past the bound an adopted chat's asks are answered, though it takes no message, since its adapter
is the one that ran all along. The browser specs of this row are left for a second slice; the decisions are in
`docs/decisions/213-adopt-chats.md`.

**What row 217 built (4 Dec 2026), and the journal's interface for rows 218 and 219.** The journal is
`src-tauri/src/session_core/journal.rs`, the first file of `session_core`. Every event of a chat the page started for a
SESSIONS row, adopted or not, and each message the person sent (`user.message`, once the chat took it) is kept by
`agent_chat/adopt.rs`'s recorder and `ChatSessions::input`; streamed `delta` pieces are not. Each entry is masked by item
205's masker (ids excepted), numbered in its session (`seq`, across runs) and across sessions (`cursor`, within one run),
held in memory (2 MiB a session, 24 MiB in all) and written to `~/.manut/journal/<session>.jsonl` (0600, a version marker
per run, 32 MiB a file). The whole interface, small on purpose:

| In Rust (`Journal`) | Command | What it does |
| --- | --- | --- |
| `append(session, event)` | (none: the core's own) | Keep an event; send it to every subscription |
| `hello(webview)` | `core_hello` | `{ protocol, started, cursor, page }`: `page` is the token this window's page subscribes with, moved on when the window's page loads again |
| `subscribe(webview, page, after, started, send)` | `core_subscribe({ page, after, started }, onEvent)`, `page` from `core_hello` (a request of a page the window has left is refused) | Catch-up after the cursor (`replay: true`), then live, until the window's page loads again; `missing` names sessions the file no longer reaches |
| `read(session, before, max)` | `journal_read({ session, before?, max? })` | A page of one session, oldest first, newest before `before`; `more` when older entries exist |
| `prune(keep)` | `journal_prune({ keep })` | Forget every session not in `keep` |
| `drop_webview(label)` | (page load, `chat_pages`) | End a window's subscriptions |

The page's types (`Entry`, `Delivered`, `Hello`, `Subscribed`, `Read`) are generated by `ts-rs` into
`src/sessions/journalProtocol.gen.ts`. Row 218 restores its records beside the journal and appends `session.*` events
through `append`; row 219's outbox can mark an effect by the `cursor` of the turn end that raised it. Today the page uses
`journal_read` only, after a restart, to put the conversation above a restored chat (`sessions/journalFold.ts`, through
`chat.older`), and still hears live events on each chat's channel; the subscription, the timeline's full fold and the mock
host's golden journals are the row's later slices (`docs/decisions/217-core-journal.md`).

**What row 218 built (4 Dec 2026), and the session list's interface for row 219.** A first slice: the core holds and saves
the SESSIONS records, and `manut.resume` keeps only the view. The list is `src-tauri/src/session_core/table.rs`, read from
`~/.manut/sessions.json` (0600, written whole through a rename, `{ "sessions": 1, "at", "list" }`) when the app starts. Each
record is the page's own JSON (`SavedSession` in `app/resume.ts`), its chat text, error and names masked by item 205's masker;
the core checks its shape and reads the fields it acts on through a typed `SessionRecord`.

| In Rust (`Table`) | Command | What it does |
| --- | --- | --- |
| `open(path)` | (none: at start, in `setup`) | Read the list from its file; another version or a broken file is no list |
| `read()` | `core_sessions()` | `{ v, saved, at, list }` (`CoreSessions`, generated into `src/sessions/sessionTable.gen.ts`); `saved` is false until there is a list |
| `save(at, list)` | `core_sessions_save({ at, list })` | Keep and write the list; refused whole past 10,000 rows or 8 MiB, or for a record with no id, agent or folder |
| `records()` | (none: the core's own) | Each record's `id`, `agent`, `cwd`, `view`, `running`, `daemon_kept`, `draft`, `account`, `mode`, `model`, `effort`, `agent_session`, `lane_dir` and `helper` |

The page (`app/coreSessions.ts`, `app/resumeBoot.ts`) reads the list before it restores, and main draws nothing until then; each
snapshot then sends the list to the core and keeps the view alone, marked `sessionsIn: "core"`. A core that does not answer or
refuses a save leaves the list in the snapshot as before, and the next boot restores whichever is newer (`joinResume`). Left for
the next slices: the core starting the chats that continue before the page draws (from `records()`, as `chat_start` would with
the account's environment, the lane's folder, mode, model and effort, and the page then taking each up through row 213's
`chat_list` and `chat_adopt`), `session.*` events in the journal, and `sessions.ts` sending commands instead of saving whole
records. Row 219's outbox names a row by `SessionRecord::id`. The decisions are in `docs/decisions/218-core-sessions.md`.

**Row 219's outbox, when a page goes between taking an effect and finishing it.** The outbox replaces row 213's
acknowledgement. The core marks an effect taken, with the page that took it, before handing it over, and the page reports
it done once it has run; an effect no page took is run once by the next page. An effect taken and not done when its page
went is uncertain, and the next page treats it by what it does. One that only reads or records what is already so runs
again: the title and branch reads, a title run (which `wantsTitle` skips once there is a title), a lane's test lines, and a
pull request's link, which records the same request again (`link`, `code/chatPull.ts:83`). A card the person has to press
(Start helpers, a reach) is done when the person settles it, not when it is drawn: until then every page that loads shows
it again under its effect's id, so a second showing replaces the first. Its answer is decided in the core once, as row
216's asks are, and only then carried out; a carrying-out the page did not finish is said on the card and never repeated
by itself. One that acts
(a workflow's next step, or anything that sends, starts or changes something) never runs again by itself: the turn says
the step may not have run and offers it to the person, the rule `DaemonLaneAsks` keeps for an uncertain delivery.

**What row 219 built (4 Dec 2026), a first slice.** The outbox is `src-tauri/src/session_core/outbox.rs`, with every rule
above under test, and `session_core/turn_end.rs` is what the core does as a turn ends: it keeps the turn's Rewind point
(`turn_files::end_now`, the same `Book::end` the page asked for through `turn_files_end`) and raises the finished mark, the
agent's title, the branch and, for an answer that finished, a title run. Both run on the chat's reader, in row 213's recorder
(`agent_chat/adopt.rs`), before the end reaches a page, for every chat a page may take up; the end then carries the ids it
raised (`outbox`). The page (`workOutbox` in `sessions/sessions.ts`) takes a chat's work as it hears an end live, and once a
taken-up chat's replay is drawn; a turn whose work it takes then says in one line that its other follow-ups may not have run,
and notifies. The outbox replaces row 213's `chat_ack` and the `unhandled` mark: a replay is state only.

| In Rust (`Outbox`) | Command | What it does |
| --- | --- | --- |
| `raise(session, turn, outcome, kinds)` | (none: `TurnEnd::ended`) | Raise an end's effects, once each, named `<session>:<turn>:<kind>` |
| `take(page, session)` | `core_outbox_take({ session })` | Hand over what waits (marked taken first), what is uncertain, and each unsettled card once to a page |
| `done(page, ids)` | `core_outbox_done({ ids })` | Forget what the page ran, dismissed or carried out; never a card the person has not settled |
| `page_gone(page)` | (page load, `chat_pages`) | Taken and not done: reads wait again, acts become uncertain, cards wait to be shown again |
| `post(session, turn, kind, outcome, payload)` | `core_outbox_post(...)` | A page's own card or step, under the same rules (the next slice uses it) |
| `settle(page, id, command_id, answer)` | `core_outbox_settle(...)` | A card decided once, a receipt per command id, then carried out by the page that settled it |

The types are generated into `src/sessions/outbox.gen.ts` by `the_page_types_are_current` (`UPDATE_JOURNAL_TYPES=1`). Left for
the next slices: the steer queue in the core (a held message going at a turn's end with no page), and the page posting Start
helpers, a reach, a workflow's next step, a lane's test lines and a pull request's link, after which the line about other
follow-ups goes. The decisions are in `docs/decisions/219-core-turn-end.md`.

**What row 218b built (7 Dec 2026): a pull request's link from the outbox.** The recorder keeps the running turn's commands that
may have opened a pull or merge request (`turn_end::pull_candidate`: a `tool.end` that ran, with `gh pr create` or `glab mr create`
among its words, its output cut to its last 4 KiB, at most 8 a turn), and the turn's end raises `pull_link` with them as its payload.
It only records, so it is a read: a page that took it and went leaves it to the next. The page links each with the same
`noteChatPull` it runs on a command it hears live, so a request opened while the page reloaded is linked too. A lane's test lines
need nothing in the outbox: they come back with the replay (item 267), which holds the last 16 MiB of a chat. Still left: the steer
queue in the core, and the page posting Start helpers, a reach and a workflow's next step; the line about other follow-ups stays until
they are in. The decisions are in `docs/decisions/218b-leftovers.md`.

**What row 218c built (9 Dec 2026): a mock core for the browser specs.** `src/sessions/mockCore.ts`, wired from `host.mock.ts` only
when a spec sets `__manutMockCore`, answers what the page reads from the core with the Rust core's own rules: `chatList` and
`chatAdopt` (the chat's record replayed between `session.kept` and `session.live`, every event marked a replay, an exit after
`session.live`, refused while a page listens), the journal with its sequence and cursor (`journalRead`, `journalPrune`; the person's
message and every event but a `delta` or a replay, except an event of a 33rd distinct session, the oldest entries past 200 a session, and an event whose storage write failed, which are not kept), the outbox (`outboxTake` with `again`, `outboxDone`; the finished mark, the title,
the branch, a title run for an answer that finished, and a `pull_link` carrying the turn's `gh pr create` or `glab mr create`
commands) and the notice of a turn end, given once (`chatNotice`, `takeNotice` in `sessions.ts`). The core's process state lives in the
tab's storage, so a reload keeps it and `__manutMockCoreRestart` plus a reload drops it as an app restart does; the journal lives in
local storage and survives both. `e2e/mock-core.spec.ts` draws a chat through a reload, through a turn that ended while no page
listened (`__manutMockCoreAway`) and through a restart. The mock differs from the Rust core where a browser page cannot read the
difference: no running turn survives a reload, no `core_sessions` table, no `core_subscribe`, no acting effect or card, no Rewind point
and no `core_answer` receipt. Each difference and each limit is a row in `docs/decisions/218c-mock-core.md`. The start-time measure on
a built app is in the next section.

**What row 221 built (4 Dec 2026), a first slice: a main reload no longer closes a lane's window.** The shell keeps the second window for
the next page of main when it shows a lane that came up (`Registry::carry_secondary`, `OwnerStart::Carried` in `windows.rs`): the old page's
mailbox is settled as 163m settles it, what it published is dropped, and the registration stays ready under the new owner epoch. The
window's view client reads its registration again when it is refused as the old owner's (`rebase` in `windows/viewClient.ts`), and the new
page takes the window up once its session list is back (`windows_take_carried`, main's alone and once; `adopt` in `windows/display.ts`).
Main's drain and publish still carry the lane's view and its commands; terminal windows are still closed by a reload. Left for the next
slices: the window subscribing to the core for its lane (`core_subscribe` filtered by the webview's registration to the one session it
shows, the window folding the journal with its own copy of the view's reducer, which 163's import rule for a secondary's page has to allow)
and sending that session's commands to the core itself, and the browser specs of the reload. The decisions are in
`docs/decisions/221-window-core.md`. Items 221b and 221c built those: the window folds its lane's journal itself and answers the asks
it drew from it through `core_lane_answer` (`docs/decisions/221b-window-core-rest.md`, `docs/decisions/221c-window-acts-core.md`); item
221d sends and stops from the window through the core while main is away (`core_lane_send`, `core_lane_stop`), keeps the window's words on
this computer until main takes them, and journals each decision of an ask (`ask.decided`) so the window reads a card settled elsewhere
(`docs/decisions/221d-window-send-core.md`). Item 221e holds a window's send for main's page to send through its own send
(`session_core/lane_held.rs`, `core_lane_take`), numbers each turn and binds a window's Stop to the one it names (`Turns::running`), and
keeps a question's answer words on its `ask.decided` line (`docs/decisions/221e-window-turn-stop.md`). Item 221f makes the turn-bound stop
one function for the window's Stop through the core and through main (`ChatSessions::stop_turn`, `chat_stop_turn`), has each chat's
reader take the stop gate so a turn the agent starts by itself is read either before a Stop's check or after its interrupt, and expires a
held message main has not taken in `HELD_WAIT` (two minutes) so it is never sent late (`docs/decisions/221f-window-core-rest.md`). Item
221g makes the stop gate each chat's own (`ChatSessions::gate`, dropped with its chat) and stamps each turn's row id (`turn_id`,
`Turns::observe_stamp`, `turns::row_id`), which main's store and the window's fold both use (`docs/decisions/221g-gate-row-ids.md`).
Item 221k stamps a row id on a terminal-helper lane's turns too, from the lane's own history (`turns::lane_row_id`, `State::number` in
`agent_chat/daemon.rs`), the same live and in every replay, and has the journal keep a lane's replay only past the newest ordinal it holds
of the lane, and each chat's journal gate hear one the same way, so what a lane did while no page held it is kept and streamed once
(`docs/decisions/221k-window-helper-turns.md`).

What row 212 measures, on a built app, with the same steps before and after each move:

- **A reload mid-turn.** Start a Claude Code chat on a stand-in task that waits on an ask, reload the page (Settings'
  runtime switch is the reload a person can make), and record: is it the same process (its pid and start time), does the
  turn go on, does the ask show once and settle once, do held messages go, and how long until the chat can be used.
- **Memory.** The physical footprint of the app's process, of main's WebKit content process and of the daemon, read by
  `running.rs`'s counters: idle; with 5 chats; with 20 chats of 2,000 events each. A journal in the core moves memory from
  the content process to the app's process; the sum should not grow by more than the journal's bound.
- **Start time.** From the process's start to the first paint, to the session list drawn, and to each continuing chat's
  first event; cold (after a login) and warm.
- **A phone with the window closed.** Closing the window hides it by default, so: with the window hidden for 1, 15 and 60
  minutes, the time a phone's list, open, catch-up and Allow take over the local road (a stand-in phone on this Mac, item
  108's machine client), beside the second window's check 5.2 (how often a hidden page's timers run).
- **How often the page loads again in a launch**, counted on this computer only (main's `PageLoadEvent::Started` after the
  first), and shown in Settings' Report a problem.
- **How often main's content process ends**, counted apart from the page loads, since whether a new page follows an end
  is still to verify: observed as the outpost's browser observes its own (`webViewWebContentProcessDidTerminate:`,
  `outpost/browser.rs:421`), passed on to wry so nothing else changes, and shown beside the page loads in Report a problem.
- **Asks the dial would have answered.** Each ask a person answers on any surface, the phone included, that reached them
  without Kit's dial: a replayed one today (a kept lane's), an adopted chat's after row 213, one held with no page
  after row 216. For each, the verdict of the dial's rules is worked out and never used, as `savesAlone` works one out
  (`readIn` and `decideAsk`, `code/kitAsks.ts` and `code/ask.ts:215`), never through `kitAnswer`, which records the
  chat's folders and moves as it reads. Counted on this computer only from row 212 on, shown in Report a problem, and read
  before the first move and after rows 213, 216 and 222. The lead decides on porting the dial from it once row 222 has
  shipped; row 223 shares the cases a port would need.

These numbers need the built app. Helpers do not open the app's window on the owner's Mac (the helper's rules), so row 212
builds the counters and the stand-ins, and the owner runs the steps, or lets a helper run them on the Paradev Mac. The steps,
and the tables for the numbers, are the next section.

### Row 212's steps, and the table for the numbers

Who runs them: the owner, or a helper on the Paradev Mac with the owner's go. A helper does not open the app's window on the
owner's Mac and does not make a release build there, so row 212's helper wrote the tools below and ran none of these steps on a
built app. Each step says what it records, and the list after them says what only a built app can show (**to verify**). Run
every step on the build before row 213 and again on the build after each later row that moves something into the core (rows
213 to 222), and write the build's commit and whether it is a release or a debug build in the first column of each table.

What row 212 built for the steps:

| Tool | Where | What it does |
| --- | --- | --- |
| The counters | Settings, Report a problem: the "Measures" lines of the report | How often main's page loaded again in this launch and in all launches kept, how often main's content process ended, the start (first paint, session list drawn, each continuing chat's first event) and the asks a person answered that Kit's dial was never given. Numbers only, kept in `~/.manut/measures.json` on this computer (the last 30 launches), never sent anywhere. Nothing leaves this Mac unless the person chooses to copy or send the report |
| The stand-in agent | `apps/desktop/scripts/standin-claude.sh` | Stands in for Claude Code. A message makes it do what a recorded run did: stop at an ask (a Write that needs permission) and go on only when the answer comes back. A message with `fill 2000` in it makes the turn 2,000 short messages and no ask. It keeps a note of what it saw, one line each, in the file named by `STANDIN_CLAUDE_NOTE` |
| The stand-in phone | `apps/desktop/src/remote/testkit/standinPhone.ts`, run against a built app by `standinPhone.live.test.ts` | A paired desktop that comes to the Mac by the local door after the window has been hidden for 1, 15 and 60 minutes and times the session's start, the list, opening a chat, catching up and Allow (both steps, with a passkey), then prints the rows as the table below |

**Before the first step.**

1. Quit the app and start the build. Keep the Mac on power and awake for the whole run (`caffeinate -i` in front of the long
   command does it for that command).
2. In Settings, Providers, Claude Code, first write down what **Program path** and **Environment variables** hold now (an
   empty path reads "Found on its own", which is the usual), because they are put back after the steps. Then set **Program
   path** to the full path of `apps/desktop/scripts/standin-claude.sh` (it is executable). Under **Environment variables** add
   `STANDIN_CLAUDE_NOTE` with the value `/tmp/manut-standin-claude.log` so the note is where a shell can read it. Providers
   should now name the version `2.1.319 (Claude Code stand-in for Manut AI item 212)` (**to verify**).
3. Make an empty folder (`mkdir /tmp/standin-shop`) and start a Claude Code chat in it. Leave Kit's dial for that project as
   a new project has it: the stand-in's ask waits for a person only while the dial leaves that ask to them. The stand-in
   never writes in the folder.
4. Steps 2 and 3 want Settings, Terminal, **Keep terminals running** on, and **When I quit** set to **Ask me**, so that the
   chats are kept lanes held by the daemon and a quit can be **Keep running and quit**; write which way it was in the Build
   column. Steps 1 and 4 run with it off, as an ordinary session. That the stand-in works as a kept lane is **to verify**.
5. Before each step, `rm -f /tmp/manut-standin-claude.log`. After it, `cat` the file: each line says the time, the agent's
   process id (`pid=`) and one thing the agent saw: `started in`, `took message N`, `sent standin-ask-...`, `answered
   standin-ask-... allow` (or `deny`), `held a message while waiting on ...`, `filling N messages`, `ended turn N`,
   `an answer came when no ask waited` (the app answered twice), `input closed`. The chat holds a message sent during a turn
   and sends it when the turn ends (`sessions/steerQueue.ts`), so `held a message while waiting` is written only for a message
   that reaches the agent during its ask, which is a held message's **Steer**; a held message that is sent after the turn is
   `took message N`.

**1. A reload mid-turn.** Today a reload stops the agent (`sessions/host.ts` `reset`), so the "before" column will say so; the
point is that the same steps say what the move changed. Before step 1, record the current **Runtime** in Settings, Developer.

1. Send `one` in the chat. The card "Allow Write to change note.txt?" shows and the agent waits. Note the agent's process id
   (the last `started in` line of the note) and its start time (`ps -o lstart= -p <pid>`).
2. Send `two` and `three` while the ask waits. Verify that both rows show **Waiting** in the chat. Neither message is sent
   to the stand-in until the turn ends. Leave both rows waiting without pressing **Steer**.
3. In Settings, Report a problem, press **Read again** and note "main's page loaded again N times" and "main's content
   process ended N times" for this launch.
4. Reload the page the way a person can: in Settings, Developer, pick the other **Runtime** and press **Restart to apply**
   (it is `window.location.reload()`, `runtime/link.ts` `restartApp`), or Command+R if the build answers it (**to verify**;
   write which one you used). Start a stopwatch as you press it.
5. Record: the seconds until the chat shows its history and takes a message; the same agent process or a new one (`ps -p
   <pid>` and the note's `started in` lines: a second line with another `pid=` is a new process; `input closed` on the first is
   the old one stopped); whether the ask shows once, twice or not at all; press Allow once and see that the note says
   `answered standin-ask-...-1 allow` once and never `an answer came when no ask waited`. If the queue survived, verify that
   `two` starts the next turn and the second ask appears while `three` still shows **Waiting**. Press **Allow** on that second
   ask, then check the chat and note to confirm that `two` and `three` were delivered in that order. If the queue did not survive,
   record whether they are gone or back in the box. In Report a problem after **Read again**, check that "main's page
   loaded again" went up by one and "main's content process ended" did not. The same report's line "The latest load, a reload"
   gives the first paint, the session list and each continuing chat's first event from the reload's own start, which is the
   page's own reading of the time to a usable chat.

**2. Memory.** Physical footprint, in MB, of three processes, in three states.

- *The app's process:* on the Code page, Kit's panel shows **What keeps running**, and **Machine resources** in it has a row
  **Manut AI** with "CPU x, Memory y". It is read with `running.rs`'s counters (`ri_phys_footprint`), only while the panel
  shows.
- *Main's content process* and *the daemon* are not in that panel (the app does not know the content process's id, and the
  daemon is not one of the panel's roots), so read them from outside, as the same quantity: Activity Monitor's **Memory** column
  for the process, or `footprint <pid>` and its `phys_footprint` line. Main's content process shows as "Manut AI Web Content"
  (`docs/second-window-checks.md` 5.7 tells main's from another window's: with only main open there is one; with
  more, run the busy loop that check gives in main's console and take the one near 100% CPU). The daemon is `manut
  --terminal-daemon`, the same program with no window (`docs/terminal-daemon.md`); it exists only when **Keep terminals running**
  is on, and holds the kept terminals and lanes. Find it with `ps -ax -o pid,command | grep -- --terminal-daemon`, and write
  "none" when there is none.
- *Idle:* the app just started on the Code page with no chat open, one minute after the window drew. *5 chats:* five Claude
  Code chats in the folder, each sent `fill 2000` (the stand-in answers in about a second). *20 chats:* the same with twenty.
  Leave the window open on the Code page, and take the three readings once the last chat has ended its turn and the numbers
  have stopped moving (wait a minute).

**3. Start time.** Read it in Settings, Report a problem: "This launch's start, from the process's start: first paint, session
list, continuing chats' first events", in milliseconds.

- Have the five chats of step 2 first, with **Keep terminals running** on, and quit with **Keep running and quit**: on the next
  start the app takes the five kept lanes up again, and each is a continuing chat whose first event gets a number. That they
  all continue, and which others do, is **to verify**, and "none continued" is a result.
- *Cold:* log out and back in (or restart the Mac), start the app, open the Code page, wait ten seconds, read the line. *Warm:*
  quit with **Keep running and quit** and start the app again, three times, and write all three.
- The session list is told when the Code page draws it, so leave the app on the Code page when you quit, if it opens where it
  was left (**to verify**). Otherwise the list's number is the time until a person opened Code, and means nothing.

**4. A phone with the window hidden.** With the stand-in phone, over the local door, with the window hidden for 1, 15 and 60
minutes. Allow settles an ask, so three asks have to be waiting one after another: the chat holds a message sent while an ask
waits and sends it when that turn ends, one for each turn (`sessions/steerQueue.ts`), and the stand-in agent asks again when it
takes it. That send is the page's, so with the window hidden it goes when the page's timers next run; a visit that finds no ask
yet says so in its Allow cell. The stand-in phone signs Allow only for an ask of the stand-in agent (its id
begins `standin-ask-`) and opens the first chat that waits for a person, so **leave no other work waiting on this Mac**: any other
open ask is left alone, and the table says so in that visit's Allow cell, but the visit then times that other chat.

1. In Settings, Sharing and access, turn on **Reach this Mac from your phone** (it needs the app connected to the shop first,
   in Settings, Developer) and then **Reach this machine over the local network** ("Agree and turn on").
2. Check that the stand-in chat has no ask waiting (no "Allow Write to change note.txt?" card): an ask left from an earlier run
   is the first the phone settles, which shifts every visit by one and leaves the last message's ask open, so answer or deny it
   first. Then, in the stand-in chat, send `one`, and then `two` and `three` while its ask waits: the chat holds those two, and
   sends one as each turn ends, so each Allow is followed by the next ask, one for each visit.
3. First write down the entries named "Mac, Manut AI" that Settings, Sharing and access lists now (usually none), and pair no
   other desktop until step 4 is over. Then press **Pair a phone** and **Copy link**, and within two minutes, in a terminal in
   this repository:

   ```sh
   caffeinate -i env STANDIN_PHONE_LINK='<the link>' pnpm --filter @manut/desktop exec vitest run src/remote/testkit/standinPhone.live.test.ts
   ```

   The link works once and for two minutes, so a shell's history that keeps it holds nothing. It prints four digits: type them into the app where it says "Type the four digits your phone shows." and press **Pair**
   (one try). The Mac keeps the desktop the run pairs however the run ends, so the run unpairs its own desktop at the end,
   finished or stopped, by the device id the Mac gave it (the protocol's `revoke`, which a device may send for itself with no
   passkey), and says "This run unpaired its own desktop from the Mac." It does not use a name or a time for that: the Mac lists a
   desktop you pair for real under the same name, and one paired meanwhile has a time at or after the run's start as well. With the
   digits it prints the rule for the cases it cannot do it in (it never learned its id, the Mac did not answer, or you killed it),
   and prints it again with a failure to unpair: unpair the entry named "Mac, Manut AI" that was not in your list, and no other.
   That a real Mac takes the revoke is **to verify**. The run then asks you to close the app's window (with **When the window closes** set to **Keep running**, closing
   hides it) and, after thirty seconds, visits at 1, 15 and 60 minutes, each time with a new session, and prints the table.
   `STANDIN_PHONE_MARKS="0.2,0.5"` is a dry run of the same code. It never prints the link or a key.
4. Afterwards the note should hold three `answered ... allow` lines (each Allow reached the agent). In Settings, Sharing and
   access, check that the run's desktop is gone from the list. The run may report that it could not confirm cleanup even if
   the entry is gone. If the entry is still listed, unpair the one that was not in your list. Run check 5.2 of `docs/second-window-checks.md` beside it: how often a
   hidden page's timers run is what the numbers here depend on.

**Put Claude Code back.** When steps 1 to 4 are done, and before the week of use, return Settings, Providers, Claude Code to
what you wrote down before the first step: set **Program path** back (empty, "Found on its own", if it was), remove
`STANDIN_CLAUDE_NOTE` and anything else you added under **Environment variables**, and check that Providers names Claude Code's
own version again. Until then every Claude Code chat starts the stand-in, which answers with a recorded run and writes nothing.
In Settings, Developer, restore the **Runtime** value you recorded before step 1 and press **Restart to apply** if you changed
it. Do the same after each later run of the steps on another build.

**5. A week of use.** Once a day for a week, read the Measures lines in Report a problem and write the "All N launches counted"
and the asks line in the last table. If the page loaded again or the content process ended almost never, section 5's first risk
applies.

**What only a built app can show, and no helper checked** (**to verify**):

1. That the handler for main's content process ending (macOS only, `lib.rs`) counts the end and then reloads the page as
   Tauri's own did: do check 5.7 and read "main's content process ended 1 time" and one more page load.
2. That the page's paint timing, the session list's mark and a continuing chat's first event are told on a real WebKit page. The
   page's side is tested with stand-ins and in a browser (`e2e/report-problem.spec.ts`).
3. That the stand-in phone's real sockets work: the relay's and the door's, the wait for the four digits, the address the Mac
   tells a paired desktop, and the Mac taking the run's own `revoke` at the end. Everything it is made of is tested in memory against the real Mac side on both roads
   (`remote/testkit/standinPhone.test.ts`); the file that dials is skipped unless a link is given.
4. Command+R in a release build; which of the stand-in's chats continue at start; and that the stand-in works as a kept lane.

**The numbers.** One row for each build and run; leave a cell blank when a step was not run.

*Reload mid-turn* (step 1)

| Build | Reloaded by | Agent process: same or new | Turn went on | Ask shown | Allow settled once | `two` and `three` | Seconds to a usable chat | Page loads again, content ends |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | | | | | | | |

*Memory, MB* (step 2)

| Build | Idle: app, content, daemon | 5 chats: app, content, daemon | 20 chats of 2,000: app, content, daemon | Sum, 20 chats |
| --- | --- | --- | --- | --- |
| | | | | |

*Start, ms from the process's start* (step 3)

| Build | Cold or warm | First paint | Session list | Continuing chats' first events |
| --- | --- | --- | --- | --- |
| Release build of `e02a76ac4` (`pnpm tauri build --bundles app`, no updater files), no row's move built yet beyond 218b; Apple M5 Max, 36 GiB, macOS 27.2.1; a fresh throw-away home folder; launch 1 of 3 | First launch of a new home, the app not run since the build; not a cold start after a login | 148 ms (the load began 869 ms after the process started, so 1,017 ms from the process's start) | Not read: the app opens on Home, and the list is told only when the Code page draws it | None: a new home has no chat to continue |
| Same build and home; launch 2 of 3 | Warm: started again 21 s after the first | 157 ms (load began at 197 ms, so 354 ms) | Not read | None |
| Same build and home; launch 3 of 3 | Warm | 147 ms (load began at 220 ms, so 367 ms) | Not read | None |

How the three were taken (item 218c, 9 Dec 2026): the app was built from `apps/desktop` and started from its bundle's own binary three
times, each with `HOME` set to an empty folder made for it, so its counters and its sessions never touched the
owner's `~/.manut/measures.json` (a changed `HOME` does not move the macOS keychain, which the app did not need to read to paint; it was not checked), and each run was ended after 18 s. The numbers are read from that folder's `.manut/measures.json`, the file
Settings, Report a problem reads (`measures_read`), whose `firstPaintMs` is from the load beginning and `beganMs` from the process's start.
The session list's number and each continuing chat's are `null` and empty, and can be read only with a person at the window: the list is
told when the Code page draws it, which takes a press, and a continuing chat needs a chat the earlier run left (a kept lane or a chat of
the app's own process) and an agent signed in, which a helper does not set up on the owner's Mac (the helper's rules: no clicking in
another app, no spending the owner's plan). What would read them is step 3 above on the owner's Mac, or on the Paradev Mac with the owner's go.

*A phone with the window hidden* (step 4; paste the printed table)

| Build | Window hidden | Connect | List | Open | Catch-up | Allow |
| --- | --- | --- | --- | --- | --- | --- |
| | | | | | | |

*A week of use* (step 5)

| Day | Page loads again (all launches) | Content process ends (all launches) | Asks answered without the dial: answered, would allow, would refuse |
| --- | --- | --- | --- |
| | | | |

## 5. Risks, and what would make the move not worth it

- **The page seldom reloads.** If row 212 counts almost no reloads or ended content processes in a week of the owner's
  use, and the hidden window serves the phone well, then the moves after 216 buy little for their size. Rows 212 to 216
  are still worth it: the switch of runtime stops nobody's work, an ask settles once wherever it is answered, and the
  phone's host (206) has something to read with no page.
- **An adapter's state.** Row 213 keeps the live adapter, so nothing is rebuilt; but 153h's question, what each adapter
  holds that its lines do not say (a model, a mode, an effort picked by the person), returns for row 218's restart at
  start. An adapter that cannot be rebuilt keeps today's Resume.
- **Two folds.** The page folds the journal into the timeline, and the core folds it into each session's summary (status,
  open asks, turn) for the phone, the sidebar's marks and the dial. If they disagree a row says "needs you" with no card.
  The golden journals run through both, and a test compares their summaries.
- **Two rule sets.** approval-core in TypeScript and in Rust could drift. The one case file and a mutant on each side are
  what stop it. The gap is a change to the package that never reaches the cases, so the package's own rule
  (`store.ts`: `test/store-contract.ts` "is the suite every implementation must pass") gains a check in CI that the
  exported file is current.
- **The mock host.** The browser specs run on `sessions/host.mock.ts` (2,541 lines), not on the core; every protocol change
  is made twice. Golden journals shrink that, but do not remove it.
- **Memory on 8 GB Macs.** A journal per session in the app's process must be bounded (an amount per session and in all,
  with the rest on disk) and masked before it is written (item 205's Rust masking), or a long session grows the process
  the person cannot reload.
- **Rust's cost to the team.** Most features are written in the page, and each moved domain is Rust that helpers build
  with `cargo test` on a busy 8 GB Mac. Moving only ownership (the process, the journal, the asks, the list) and leaving
  the views keeps that small: of the page's 180,889 lines outside tests, the moves touch the session engine
  (`sessions.ts`'s 3,092 and what it calls to own things), not the screens.
- **The second window and the phone change twice.** 163 and 206 are built on main as owner; rows 221 and 222 change them
  again. Doing 206 after 216 and 217 would build it once.
- **A bug in the core costs more than a bug in the page.** A reload clears the page's state today; a bug in the core needs
  the app restarted, with every chat in it. The core is written to go on past a lock a panicking thread left behind (as
  `preview_view.rs` already reads one) and past one chat's failure, and what it writes to disk carries a version the next
  release reads, as 153's records do, since an update restarts the app.
- **What is not a reason.** Speed: the page's TypeScript is not the slow part, and the agents' own turns are. Codex's move
  does not argue for a rewrite here either: Codex is the agent and runs its own tools, while Manut AI hosts other agents and
  its Rust core already holds them. What carries over is the split between an engine and its views.

## Open questions for the owner

1. **Sessions with the app quit.** Should agents and a phone keep working while the app is quit, which needs a session
   process that outlives it? *Recommend:* no, keep 153's promise that nothing is answered while the app is closed; the
   daemon's kept lanes already keep the work running.
2. **Kit's dial with no page.** While no page listens (during a reload, or after rows 216 and 222 with the window hidden
   and the page slowed), should asks the dial would answer wait for the person? *Recommend:* yes; a person asked more is
   safe, and row 212's count of asks the dial would have answered says whether to port it (row 223).
3. **How far to go.** *Recommend:* build rows 212 to 216, then decide on 217 onward from row 212's numbers.

## Proposed plan rows

For the lead to add to `docs/plan.md`, in its table's form. Each is one helper's ticket with its own tests. They skip 220,
which the plan gave to the desktop's feature coverage on 3 Dec.

| Order | Work | Waits on | Model |
| --- | --- | --- | --- |
| next | 212. Measures before the session core moves (item 207, `docs/session-core-rust.md`): counters kept on this computer only and shown in Report a problem, for how often main's page loads again in a launch, for how often main's content process ends (apart from the page loads, observed as the outpost's browser observes its own and passed on to wry, and counted whether or not a page loads after it), for start time (the first paint, the session list drawn, each continuing chat's first event) and for asks a person answered that Kit's dial would have answered (an ask that reached them without the dial, with the verdict of the dial's rules worked out as `savesAlone` does and never through `kitAnswer`, which records the chat's folders as it reads); a stand-in agent that waits on an ask, and a stand-in phone on the local road; and steps for the owner (or a helper on the Paradev Mac, with the owner's go) to record on a built app a reload mid-turn (the same process or not, the turn, the ask, held messages, the time to a usable chat), memory (the app's process, main's content process and the daemon, through `running.rs`'s counters, idle and with 5 and 20 chats) and a phone's list, open and Allow with the window closed (hidden) for 1, 15 and 60 minutes. The numbers go in the study | | Sonnet |
| next | 213. Adopt, do not reset: chats (item 207): a page that loads takes up the chats the app's process still runs instead of stopping them (`chat_close_all` in `reset()`). The core keeps what each chat sent, bounded as a kept lane is (16 MiB), and each ask's event (`approval.request`, `clarify.request`) apart from that bound for as long as its adapter still holds the request, since an adapter may keep no more than the request's id (Codex's keeps its RPC id, `codex.rs:58`, `600-613`), so an adopting page gets every ask still held after the replay, even past the bound. It lets a new page's `Channel` replace the old one (`chat_list`, `chat_adopt`), drops a webview's listeners on `PageLoadEvent::Started`, and replays through 153h's markers (`replay`, an ordinal, `session.kept` and `session.live`), so a replay runs no dial, watcher, title or notification; past the bound the chat says Running without history, with Stop and Resume, and its open asks still show. The page acknowledges each turn's end once it has handled it (`chat_ack`), since the core's last send is no mark (a stopped page and an ended content process both take a send with `Ok`): for a turn whose end no page acknowledged, the adopting page runs once only what is safe late (the finished mark, the notification until row 216, the agent's title and branch, a title run) and says on that turn that its other follow-ups may not have run, until row 219 (the study's section 4). Kept lanes and every other start behave as today, and Settings' line beside the runtime switch changes. A Rust test with a stand-in agent reloads mid-turn, mid-ask, as a turn ends, and after a turn's end was sent but never acknowledged; a browser spec reloads with a turn and an ask (one card, only a press answers), with a turn that ends during the reload (marked finished once, the line shown, no held message sent, nothing run twice, the next turn's end as usual), and with an open ask whose turn's output then passes the bound (the card still there after the reload, answered once) | 212 | Opus |
| next | 214. Adopt, do not reset: terminals the page started (item 207): `session_close_all` on load gives way to an adoption, with a ring of each terminal's output and its modes kept in the app (153c's `TerminalModes` and scanner, as the daemon keeps them), so a reload redraws a terminal whose program kept running. Rust tests on the ring and the adoption; a browser spec reloads with a terminal running | 213 | Sonnet |
| next | 215. approval-core's rules in Rust, with one case file (item 207): a script exports `packages/approval-core`'s contract suite (`test/store-contract.ts`) and model check (`test/model-check.test.ts`) as `test/cases.json`; vitest runs the package against it; `src-tauri/src/session_core/asks.rs` ports the rules (`transitions.ts`, `standing.ts`, `roles.ts`, `binding.ts`) and passes the same file under `cargo test`, with a mutant on each side that fails; CI fails when the file is not current. Nothing uses the Rust store yet, and the package is unchanged for the web app and the API, as 205 did for `mask-secrets` | | Opus |
| next | 216. Asks in the core (item 207): each agent ask (`approval.request`, `clarify.request`) is opened as an approval-core record in the core when its adapter emits it, decided there once, and only then delivered (`DaemonLaneAsks`'s rule: a failed delivery stays decided). `respond.ts` calls `core_answer` (a command id, the request, the option, the revision seen, who) instead of `chat_input`, so the card, Home, a notification, the phone, a window and Kit's dial all reach one store; an adopting page gets each open ask once; the `power_busy` edges and the end-of-turn notification come from the core, which sends one for every turn's end, a turn that ended during a reload included, while the page sends none from then on (row 213's late one goes), with a test that such a turn notifies once. 163e's tests and `settleOnce.test.ts` stay, with `core_answer` among the names a window may not use | 213, 215 | Opus |
| later | 217. The journal (item 207): every event of a session kept by the core with its sequence and a cursor across sessions, bounded in memory and written to a file of its own per session (0600, masked by 205's Rust masking, with a version), read by a window through `core_subscribe` after the cursor it has. The page folds the journal into the timeline, so a reload or a restart draws the whole chat rather than the snapshot's last 40 messages. The protocol's types are written once in Rust and generated for the page (`ts-rs` as codex-rs does, or `schemars`), and golden journals are what the mock host plays. Built once row 212's numbers say it is worth it | 205, 213 | Opus |
| later | 218. The session list in the core (item 207): the records `sessions.ts` keeps (agent, folder, account, mode, model, conversation id, lane, status, the kept flag) held and saved by the core, which restores them at start and starts the chats that continue before the page draws; `manut.resume` keeps only the view (the chat shown, the panel, drafts); `sessions.ts` reads the list and sends commands | 217 | Opus |
| later | 219. A turn's end in the core (item 207): the steer queue (held messages sent one per turn), the trigger of a turn's Rewind point (`turn_files.rs` is Rust already) and the row's end marks move to the core; the page's effects (a title, the branch, a lane's test runs, a pull request's link, helper lanes, Kit's reach, a workflow's next step) are taken from an outbox in the core, each once, by one page, never on a replay. The core marks an effect taken before a page runs it and done when the page says so; an effect a page took and did not finish runs again only if it reads or records what is already so (a title, the branch, test lines, a pull request's link), and is offered to the person, never run again by itself, if it acts (a workflow's next step). A card the person presses (Start helpers, a reach) is done only when the person settles it, so every page that loads shows it again until then, and its answer is decided in the core once and only then carried out, never twice (the study's sections 2 and 4). So a turn that ended during a reload runs them too and row 213's line on it goes | 216, 217, 218 | Opus |
| later | 221. The second window reads the core (item 207): a window subscribes to the core for the sessions it shows and sends their commands to it; main's drain and publish stay for the window's place, focus and layout; a main reload no longer closes the window. 163's tests and specs move with it | 217 | Opus |
| later | 222. The phone's host reads the core (items 206 and 207): list, open and catch-up from the core's summaries and journal (the cursor is the journal's), Allow and answers through `core_answer` after the passkey check, so a phone works through a reload and with the window closed; best built as part of 206 once 216 and 217 are in | 206, 216, 217 | Opus |
| later | 223. Kit's dial, its cases shared (item 207): the dial's decisions from `code/kitAsks.ts` and the command reader's tests (`code/command/`) exported as one case file, so a port could be checked; whether to move the dial into the core is not this row's: the lead decides it once row 222 has shipped, from row 212's count of asks a person answered that the dial would have answered, read then | 216 | Sonnet |
| later | 224. A Seatbelt profile around a lane's agent (item 207; a study and a spike behind a switch that stays off): codex-rs's `sandboxing/src/seatbelt.rs` and its `.sbpl` profiles (Apache-2.0, read at `1396b2e0`; its licence, `NOTICE` and changed-file marks carried, credited in `CREDITS.md`) as the base of a profile that lets a lane's agent write only in its lane and its own folders, measured against what Claude Code and Codex need (their own sandboxes, the keychain, the network, git); the owner decides whether to go on. Beside row 210's containers | | Opus |

## What was checked, and what was not

Checked, on 2 Dec 2026, in this worktree (made from `alpha` at `79607d69`), by reading:

- The page: `sessions/sessions.ts` (its head, its outline, the event handler at lines 577 to 906, and on 3 Dec the
  wrapper that feeds it, `onAgentEvent`, `kitAsk` and `writeTitle`, with `sessions/titleWords.ts`'s `wantsTitle` and `code/chatPull.ts`'s `noteChatPull` and `link`),
  `sessions/host.ts`, `sessions/host.tauri.ts`, `sessions/sessionTypes.ts`, `sessions/daemonLaneAsks.ts`,
  `sessions/steerQueue.ts`'s head, `windows/main.tsx`, `windows/bridge.ts`, `app/resume.ts`, `app/resumeBoot.ts`,
  `app/hidden.ts`, `state/createStore.ts`'s head, `state/reducer.ts`'s approval cases, `chat/cards/respond.ts`,
  `chat/cards/settleOnce.test.ts`'s window rule, `code/kitAsks.ts`'s head (and on 3 Dec its `kitAnswer`, `savesAlone` and
  `readIn`) and `code/command.ts`, the heads of
  `runtime/http/host.ts`, `runtime/http/session.ts` and `runtime/index.ts`, `runtime/link.ts`'s `restartApp`, the heads of
  `remote/host.ts`, `remote/serve.ts` and `remote/fromStore.ts`, and `e2e/daemon-lanes.spec.ts`. Line counts by `wc -l`.
- The core: a reader's map of `sessions.rs`, `agent_chat/`, `acp_chat.rs`, `term_daemon/`, `windows.rs`, the doors and
  `lib.rs`, with the lines this study leans on read again here: `chat_start` (`lib.rs:964-988`), `deliver` and `reset`
  (`agent_chat/live.rs`), the kept lane's replay (`agent_chat/daemon.rs:336-372`), `tray.rs`, `power.rs`'s head, `outpost/browser.rs`'s forwarder of an ended content process and `agent_chat/codex.rs`'s map of open asks (3 Dec), the
  process groups, `Cargo.toml` and `Cargo.lock` (tauri 2.12.7, wry 0.57.1, tokio only through Tauri, `schemars` in the tree,
  no `ts-rs`).
- Tauri 2.12.7's `ipc/channel.rs` (`channel_on`) and `Builder::on_page_load`, and wry 0.57.1's handler for an ended content
  process, in the local cargo registry. (Context7 could not be used in this session.)
- `packages/approval-core` (all of `src`, and its tests' names and sizes), `packages/agent-events`' heads, `CREDITS.md`.
- The docs: `docs/second-window.md`'s owner, transport and reload sections and 163's decisions (through a reader, with
  163c's row of 29 Nov and 163m's of 2 Dec read here), `docs/second-window-checks.md` 5.2, `docs/terminal-daemon.md`'s
  promise, lanes, phases and the owner's answers, `docs/paradev-parity.md` and `docs/t3code-parity.md`.
- `openai/codex` at `1396b2e0e72648cb63530dd2e968ee8dd8508da3`, through GitHub's contents API only, by a reader (77
  calls): `LICENSE`, `NOTICE`, the workspace's manifest, about 25 crates' manifests or listings, and the files section 3
  names. T3 Code at `758f73a7` (the server's listing and the heads of `EventStore.ts`, `EffectOutbox.ts` and
  `CommandReceiptStore.ts`), Orca at `4eb988cb`
  (its listings and `src/main/daemon/AGENTS.md`), and ts-rs's licence and newest release, the same way.

Not checked:

- Nothing was run: no app, no window, no measure. Every number section 4 names is still to be taken (row 212).
- What a release build does when main's content process ends, and whether it answers Command+R (**to verify**).
- How often a hidden page's timers run in a built app (the second window's check 5.2).
- What each adapter holds that its lines do not say (a model, a mode, an effort): row 213 keeps the live adapter, so this
  matters first for row 218's restart.
- In codex-rs: the timeouts and output caps of `utils/pty`; what happens to an ordinary approval with no client attached;
  who calls `replay_requests_to_connection`; `bwrap/build.rs`, `third_party/` and the licences of its git-pinned
  dependencies; `core/src/unified_exec/` and `codex-state`. Its 175 crates were not all described.
- What `ts-rs` brings into the build (`cargo tree`), and T3 Code's and Orca's code beyond the files named.
