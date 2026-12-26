# A lane or a terminal in a second window (item 163)

Design draft, 29 Nov 2026. Codex, for the lead. Claude Opus decides and commits. No implementation is
claimed here. This document proposes the child rows of item 163; it does not change the plan or handoff.
Decisions proposed for the lead are recorded in [the item ledger](decisions/163-second-window.md).

## What a person gets

Choose **Open in its own window** from a lane's More menu, a TERMINALS row, or a bottom terminal pane. (Since item 163n these
entries exist, with the lane's header button, the palette's row and a key the person sets, behind a switch that is off by default:
Settings › Under the hood › Developer, turned on by the owner once [the checks on a Mac](second-window-checks.md) pass.)
The same lane or terminal moves into an ordinary macOS window that can sit on another display. A lane
keeps its chat, composer, branch, status and existing Diff, Preview, Tests and Files pane. A terminal
keeps the running program and its screen. Opening a window never starts, resumes, approves or types
anything. A failed open leaves the original view usable and explains why.

Recommend one additional window in the first version, with the fixed shell label `secondary`. Asking
for the target already there focuses it. Asking for another target first returns the current target to
main, then moves the new one; an unsaved file or pending action can prevent that replacement. A lane
window does not include another global sidebar, shop switcher or bottom terminal panel. A terminal
window contains one terminal, not a second set of sessions or split layouts. No free-standing empty
window is needed for this first slice.

Each target has one interactive display location. Main keeps its sidebar/board row and an **Open in
other window** placeholder where its full view was. Clicking that row, Answer Kit, Needs you's Open the
chat, the palette, a terminal link or a notification focuses its window. A detached lane's ask has
one in-app decision card, in that lane's window. Main's lists keep their existing summaries and counts,
without a second set of buttons for that detached ask. **Return to main**, the red close button, or
closing that window returns its target; none ends its agent, terminal or preview or removes a lane.

Local display choices include window bounds, focus, scroll, selection and the lane pane's current tab.
Settings, theme, language, keybindings, drafts, file edit buffers, session membership, terminal layouts,
worktrees, asks and their results have one owner. A file buffer moves with its target; returning or
closing cannot discard it. The second window follows main's runtime and shop, with that context named
in its header. Independent shops in different windows and automatic extra-window restore are deferred.
No new runtime dependency, account, daemon, service, secret or recurring charge is proposed.

## What exists today, and why opening another App is unsafe

Paths below are relative to `apps/desktop/` unless written otherwise. The inspected Manut AI baseline
is `73bcecd6` on `docs/second-window-design`.

| Evidence read | Consequence for 163 |
| --- | --- |
| `src/state/store.ts:getStore`, `src/state/createStore.ts:createStore`, `src/state/reducer.ts`, `src/state/selectors.ts` | The singleton is a JavaScript module variable in one webview. It is not shared between windows. `getSnapshot()` contains functions as well as state, so it is not a wire format. |
| `src/main.tsx`, `src/sessions/sessions.ts:getSessions`, `src/sessions/host.tauri.ts:reset` | Startup resets `session_close_all`, `chat_close_all` and previews, restores sessions, starts terminal links/share, phone access and snapshots. Running this entry normally in a second webview could stop existing work and duplicate services. |
| `src/state/chatRoutes.ts`, `src/sessions/sessions.ts:registerRoute` | Session routes contain closures leading to the live agent. Moving only AppState would leave these behind or recreate another agent owner. |
| `src/chat/cards/respond.ts:settleApproval`, `src/state/createStore.ts:respondApproval` | The button calls the store, which uses its current chat route or `approval.respond`; it marks resolved after success. `settleApproval` itself is not a concurrency lock. |
| `src/pages/NeedsPage.tsx`, `src/pages/HomePage.tsx`, `src/state/store.ts:approveFromNotification`, `src/remote/serve.ts` | Needs you was an index opening the chat's card when this was read; since item 380d it draws the card itself and answers through the same call (`decisions/380d-answer-in-place.md`). Allowed system-notification actions and the paired phone already have decision entry points, and so did Home until item 382c. Multi-window work must preserve one settlement path across all of them. |
| `packages/approval-core/src/in-memory-store.ts`, `transitions.ts`, `standing.ts` (repo root) | Pending records leave that state once, with role, revision, option, expiry and running-attempt checks. A synchronized copy of two approval stores would still violate the invariant. |
| `src/sessions/terminals.ts`, `src/terminal/terms.ts`, `src/sessions/host.ts`, `src/terminal/host.ts` | Both session terminals and panel shells have page-owned xterms and callbacks. A Tauri Channel carries output to the page that started it; acknowledgements are once per output message. DOM/xterm objects cannot move between webviews. |
| `src/sessions/term/engine.ts`, `park.ts`, `history.ts` | There is an existing serialize/restore mechanism with cursor, tab-stop and Kitty extras and explicit unsupported states. Saved history alone excludes modes and the alternate screen and cannot reattach a live TUI. |
| `src-tauri/src/design_mode.rs`, `src-tauri/src/lib.rs:setup` | Item 156 builds exactly one configured main window using `from_config` plus its credential-free all-frames picker. Configured automatic creation is off. Preserve this ordering. |
| `src-tauri/src/lib.rs:app_window_guard`, `invoke_handler`, `src-tauri/capabilities/default.json` | Navigation protection currently names only `main`. The outpost is separately denied all custom commands. The only capability names `main`; local application commands also need explicit caller checks, not just plugin ACLs. |
| `src-tauri/src/app_menu.rs`, `src/app/menuClose.ts`, `src-tauri/src/tray.rs`, `src-tauri/src/outpost/mod.rs` | `menu-close` is currently broadcast. Main close normally hides to tray, but actual destruction stops the outpost. Extra windows must not accidentally keep an ownerless process alive after main is destroyed. |

The product vocabulary comes from [code-editor.md](code-editor.md), especially "How an ask is read",
"How a lane is read" and "The pane beside a lane". [paradev-parity.md](paradev-parity.md#look-and-use)
marks multiple windows as absent and assigns this design to 163. Item 153's
[terminal daemon](terminal-daemon.md) is a separate proposal, not an implemented dependency of this one.

## One store, owned by main

Keep the existing `main` webview as the sole live application owner. It alone constructs the runtime,
`createStore`, the sessions store, chat routes, terminal/process hosts, approval stores and ledgers, the
dial, queues, history/resume writers, notifications, sounds and phone/deep-link services. It continues
consuming events and answering bridge requests when hidden. Existing item 136 rules can pause paint
and display clocks, but must not pause this owner work. Shell-managed process and Rust approval ledgers
remain in Rust as today; they are not recreated for a window.

The secondary renderer receives immutable, target-scoped view snapshots and sends explicit user
intents to main. Its cache has a subscription interface for React, but no reducer, runtime connection,
approval ledger, background service, persistence writer or authority to dispatch. It is a view of the
owner, not a second application store. Never import the normal startup path into it. Select the role
from the actual shell caller before dynamically importing owner-only modules; a hash or query string
is not proof of a window's role. Audit reused components for hidden `getStore`, `getSessions`, host,
module-initializer and localStorage writes before enabling them in secondary.

Do not replace the app state with a Rust port, add a hidden third owner window, or synchronize reducers
through localStorage, BroadcastChannel or whole-state Tauri events. Those options add another owner
or a large rewrite. Existing code also has module stores outside `src/state/`, including sessions,
terminal layouts, previews, pane preferences and file edits: each domain stays main-owned. Moving the
entry point alone is insufficient.

### A small shell bridge, not arbitrary remote method calls

Proposed files are `src/windows/` for the view contract/client/owner integration and
`src-tauri/src/windows.rs` for caller checks, lifecycle and transport. Names in this section describe
new interfaces, not existing Tauri APIs.

The shell keeps a registry with the exact window labels, current target, lifecycle state, focus order,
owner epoch and display generation. It can cache the last published projection and bounded intent
receipts in memory. These are transport records, not domain state: Rust cannot decide an ask, send an
agent message or reconstruct an application owner from them.

| Flow | Required contract |
| --- | --- |
| Bootstrap | Derive the caller from Tauri's injected webview, look up its registration and return its role and assigned target. No caller-supplied owner flag, label, shop or raw process id grants access. |
| Read/subscribe | Secondary registers its invalidation listener before asking the shell for its current snapshot. Only main can publish a projection or complete an intent. Secondary reads only its assigned target; events carry wake-up hints, not authoritative state. Read again on focus and reconnect so a lost hint does not strand a view. |
| Snapshot identity | Include protocol version, owner epoch, runtime/shop scope generation, typed target identity, display generation and monotonically increasing sequence. Ignore old/duplicate sequences and epochs; a gap requires a fresh snapshot before enabling actions. |
| Intent | A closed union of target-specific actions: draft/edit, send, interrupt, pane reads/actions, explicit approval/clarification response, terminal input/resize, return and focus. Every mutation has an operation id, a start deadline and the generations the person saw. Reject an expired queued mutation before starting it; a timeout after it starts means unknown, not cancelled. No generic `dispatch`, `invoke`, method-name string, executable callback or path-to-process lookup. Explicit target arguments replace `selectedBot` and `ui.session` fallbacks. |
| Routing | A secondary command enters Rust first. Rust derives and stamps its sender and assigned target, validates the envelope and queues it for main. Main drains that mailbox through an owner-only command and rechecks current domain scope before acting. Main completes a receipt; secondary reads it through its own caller-checked command. A forged Tauri event cannot supply a mailbox entry, a result or a snapshot. |
| Results | Return accepted/refused/pending/unknown with a masked reason and resulting sequence. An IPC acknowledgement is not an agent/action success. Reusing an operation id with another body is refused; replaying the same id returns its receipt without running again. Serialize mutations per target; bound receipt storage with a per-generation operation-sequence high-water mark, so an evicted old id is refused as unknown rather than executed again. Never automatically retry send, input, delete or approve after an unknown outcome. |
| Bounds | Set explicit, tested byte/field/count limits for snapshots, drafts, file buffers, terminal batches and queued intents before coding the transport. Carry large views as bounded pages/chunks with one snapshot identity. Reject overflow or resync, without truncating the exact action of an ask. On owner timeout disable mutations and offer Reconnect or Return to main; a stalled view cannot elect itself owner. |

Use Rust-checked command responses for data and target-specific event hints for prompt updates. Tauri's
`Event` has an id and payload, not an authenticated sender identity. `core:default` includes event emit
permissions, so an event called "from-main" proves nothing. A valid secondary view must not be able to
publish a fake approved state by emitting that name. Rate-limit/coalesce hints and keep mailbox and
receipt limits explicit. Queue acceptance and started/completed receipts must remain distinguishable
so a deadline cannot silently resend a completed effect.

Project only the chosen lane's presentation data and that window's settings, or the chosen terminal's
screen. Do not serialize `AppState & Actions`, closures, all shops, runtime credentials, account
configuration or private `ApprovalItem.tool`. Keep raw tool data and the dial in main. Derive card
words with existing masking rules, preserve every visible part of the exact action, and render
untrusted strings as text. File editing uses the existing lane-bound read/save/conflict path through
main; a view cannot turn a projected filename into an arbitrary filesystem request.

### An ask appears once and settles once

1. A display assignment gives one window the lane's interactive transcript, including its ask cards.
   During transfer the old view loses its buttons before the new view gains them. Main's Needs you
   still shows the ask once, as a card without buttons, and Home lists it, as it lists every ask, with nothing to answer it by.
   `jumpToAsk` and the registered chat route focus the assigned window and scroll its card there.
   Questions, helper/reach cards and other action cards follow the same assignment rule.
2. Main issues an ask render receipt for the exact request and presentation version it published.
   Secondary returns that receipt, the item/request identity and an offered choice, never a replacement
   command or `by` identity. `ApprovalItem` currently has no public revision field: do not pretend it
   does. Main retains a version tied to its canonical item, visible body, options, scope and assignment;
   an updated request invalidates the old receipt. This supplements the runtime's existing revision
   checks without changing the public agent/API event schema.
3. Before any await, main checks assignment, generations, `askOpen`, offered choice, current role/shop
   and receipt, and reserves the canonical ask identity in an in-flight set. It then calls
   `settleApproval(getStore(), bot, canonicalItem, choice)`. Existing `respondApproval`, session route,
   runtime and `packages/approval-core` remain the only decision route. Never implement an independent
   child `approval.respond`, `chat_input` approval or `InMemoryApprovalStore`.
4. Put the single-flight guard at the common owner settlement entry used by existing main cards,
   Home, notification and paired-phone callers as well. Runtime/core settlement remains the final
   arbiter across devices; the guard alone does not replace its atomic transition. A second competing
   choice waits/refreshes and reports the real winner. `by` keeps its existing verified phone meaning;
   a window is not a new approving person.
5. Publish pending before running and settled only after the existing path confirms it. A declined,
   expired, replaced, removed or externally answered ask loses its buttons in every projection.
   A lost response is unknown until main reconciles the current request. `respond.ts:respond` currently
   also returns null when a card has disappeared or is already resolved; null alone does not prove
   that this caller won. Receipts must distinguish confirmed acceptance from an externally settled
   card or an unknown outcome, using the existing runtime result and canonical state. Retrying an
   operation id cannot execute twice. Closing a view while its response is pending changes only where the card
   will be displayed; the same in-flight operation remains main-owned.

System notification approval remains limited to the cases already permitted; no second notification
service starts in secondary. A terminal CLI's own prompt remains terminal input, as
`NeedsPage.tsx:terminalNeedRows` specifies. Do not infer approval from terminal text, manufacture a `y`,
or automatically answer any prompt when a window opens, focuses or closes.

### Shell transport implemented in 163c

`src-tauri/src/windows.rs` holds the native registry and bounded mailbox. Only main is registered at
startup. `register_secondary` and `revoke_secondary` are native seams for the later window factory;
there is no page command to register a label or construct a window. Epoch/scope initially equal 1;
later owner recovery, scope changes and lease-loss handling must advance/revoke registrations before
a real second window is enabled.

Commands inject the actual Tauri `Webview`. `windows_bootstrap` returns its role, target, lifecycle and
generations. `windows_snapshot` and `windows_receipt` require the secondary's assigned identity;
the sequence in this read argument is not a request to publish or advance a snapshot.
`windows_enqueue` validates a 163b intent and stamps its sender and target from registration.
Main alone uses `windows_publish`, `windows_drain`, `windows_complete` and `windows_forget`.
`windows_focus` can show, unminimize and focus only the caller's own native window. Main retains its
existing application commands; a registered secondary has only this closed bridge list. Bridge
methods still check roles, so listing an owner command grants secondary no publishing authority.

The mailbox starts at most one operation at a time. A queued operation's sequence and start deadline
are rechecked when main drains it. Unknown completion retains the active reservation until main
reconciles the outcome. Display revocation refuses queued work, preserves started work and prevents
slot reuse until that work settles. Completed receipts remain until main explicitly releases them
with `windows_forget`; full count or byte budgets refuse new reservations. Releasing a receipt never
resets the generation's operation high-water mark, and an old or capacity-refused id cannot execute
on retry. No emitted page event enters this registry or supplies authoritative data.

All 24 limits (23 from 163b plus `questions` from 265b) and protocol version are compared directly with `src/windows/types.ts` in Rust tests.
The later client must normalize masked Tauri command errors into protocol results and arrange receipt
release. Rust is the transport ledger; the TypeScript `IntentLedger` remains a reference/test stand-in,
not a second live queue. Existing owner domain checks and the sole approval settlement path remain
required after draining. Native window creation, navigation/capability parity and real WebKit checks
remain later items.

### Page start-up and the lane view implemented in 163d

`src/main.tsx` only calls `windows/bootstrap.ts`. The bootstrap asks the shell `windows_bootstrap`, with no argument, and loads
an entry only after the answer: `windows/main.tsx` (`startMain`, the start-up that used to be the body of `main.tsx`, step for
step and once per page load) for main, `windows/secondary.ts` for a secondary. Before the answer no module that builds the
store, the sessions, a runtime or a service has been evaluated. A page the shell does not name as exactly one of the two roles
starts nothing: a failed or refused call, an unknown role, a label that is not the role, a window that is not `ready`, main
with a target, a secondary without one. It leaves a blank window and one console line that carries none of the rejection's
text; it never falls back to main. A page with no shell (the web build, Practice, the browser stand-in the tests drive) is
main, and in a dev build it is started by a script element of the page (`windows/browserStart.ts`, added by `src/main.tsx`), not by
`import()`, because the browser specs reach `window.__manutSessions` as soon as the load event fires and only a script element holds
that event until main's start-up has run; a built page and a page with a shell always ask first. A hash or query string is never read. A shell stand-in in a test must therefore answer `windows_bootstrap`; the ten
Playwright stubs of the shell do, with main's registration.

A secondary's graph was five modules in 163d (`secondary.ts`, `viewClient.ts`, `bridge.ts`, `protocol.ts` and `types.ts`); 163f adds the
screens (`secondaryModel.ts`, `secondaryPage.tsx`, `SecondaryView.tsx`), React, the four dictionaries and five stylesheets, and
`secondary.test.ts` lists exactly those and fails on any other module in it. Since item 221b a lane's window folds its session's
journal from the core itself (`windows/coreFeed.ts`, over `core_hello` and `core_subscribe`, which the shell narrows to the one session
the window shows), with main's own fold and reducer, so the list holds the reducer and its pure helpers too; the walk leaves out a
declaration that names only types, which the build erases, and still refuses the store, the route map, main's first state, the hosts and
the answer paths by name. While main's snapshot is not answering (main's page reloading), the lane draws main's older rows, then the
fold's, then main's asks the fold does not hold. Since item 221c the fold holds this run's asks too, drawn as main's card draws them
(`windows/askRows.ts`, which both projections call), and a card the window drew from the core is answered through the core itself:
`core_lane_answer` names the session, the display the window was shown it under and the ask's generation, the shell checks the first
two against its registry before and right before the answer, requires the third, records the person at this Mac as who decided, and
goes through `ChatSessions::answer`, the one answer path main's `core_answer` takes. An ask decided elsewhere first is refused there
and the card says "Answered elsewhere"; a press while one is going is no second press. Since item 221d an ask the core decided from any
surface (main's card, a phone) reads settled in the window once the core's `ask.decided` line comes, which `ChatSessions::answer` journals
before the answer goes; and while main is not answering, the window's Send and Stop go through the core too (`core_lane_send`,
`core_lane_stop`, checked as the answer is). A send carries a command id the core records first, so the same id is taken once for as long as the core keeps its receipt
(the newest 256; an id older than those is new again). Since item
221e the core never sends it: it is held (`session_core/lane_held.rs`, at most 8 a lane) for main's page, which is told at once
(`lane-held`) or, when it is loading, takes it as it takes its chats up (`core_lane_take`, handed once to one load of the page), and sends
it through its own send (`sessions/windowHeld.ts`): the lead's note, the share and reach notes, the session's title from its first words
and a coding session's files kept for Rewind are made there, and a message that comes while a turn runs waits in main's queue for the
turn's end, as main's own do. While main and the window are both open, main holds a waiting message; the core holds one only while main is
away. The window lists what it holds (`core_lane_held`, `windows/heldSends.ts`): waiting, being sent by main, not sent, or unconfirmed
(the page that took it went before it said), and one main has not taken can be taken back into the box (`core_lane_unsend`), after which
it is never sent. A deliberate sign-out in main (item 377) has the core refuse, from that moment and before main gives the lane back, every
core command of the lane window open then, its sends among them (`Windows::fence_lane`, so `shown_lane` names no lane for it, over a reload
of main's page too), and then forget every held message of every lane with its words (`core_lane_cleared`, main's alone, in that order),
when the shell confirms that word: should main's page fail to load the shell's API (`@tauri-apps/api/core`), or the call be refused or
fail, the word is not tried again, so the lane window open then may not be fenced and the core may keep its held messages, which a take
after the sign-out may send, and `laneClearing` records the word as not confirmed, so every open of a lane's window fails with no window
asked for (`lane_clear_failed`) until a later sign-out's word is confirmed or main's page loads again. A send reads its window under the
held messages' lock, so one that read it before the sign-out holds its message before the clear, which takes it. A window opened after the
sign-out is a new registration and sends as before; main asks the shell for a lane's one (`target.kind === "lane"`) only once the
shell has answered every sign-out's `core_lane_cleared` said so far, one said during the wait too, and confirmed the newest (`laneClearing` in `sessions/windowHeld.ts`,
waited for by `open` in `windows/displayShell.ts`), so the fence never falls on a window the next person opened, and an open whose
answers have not all come within `LANE_CLEAR_WAIT_MS` (5 seconds) fails with no window asked for (`lane_clear_late`). A
terminal's window does not wait for these words and opens whatever their outcome, since the fence governs no terminal's window
(`shown_lane`). A window the shell made while the scope moved (a sign-out, or a switch of shop or connection)
is closed before the lane is bound to it (`begin` in `windows/display.ts`). Main's page hands over none it took before the
sign-out and had not handed over by then: each of those is settled not sent, and the one main was sending is not handed over once the
sign-out has come, even after the wait for the session's files; its row leaves main's chat at the sign-out, and none of its words name the
session. One main handed over before the sign-out keeps what became of it: settled sent, or not sent when its send failed, its row then
marked as any failed send is, or unconfirmed when main's page went before it said. A lost answer is said as "could not confirm" and never
sent again by itself. A Stop names the turn the window was shown
running (the number the core stamps on each `turn.start` and `turn.end`); the core stops it only while that turn runs, under a gate no
message passes meanwhile, and a Stop for a turn that ended, or with no turn running, does nothing and says so. A question the core
decided reads with the words it was answered with, which its `ask.decided` line keeps beside the person's own messages. Since item 221i the window draws Kit's line under a command: main's page, which alone can read it (the session's folder, its keys, the project's settings and the command reader), gives the core the lines it draws for each open ask of a lane through `core_ask_says` (main's alone, not in `CORE_WINDOW_COMMANDS`), the core keeps them as one `ask.says` line of the chat's journal, masked and cut like any journalled text (at most 4 lines of 600 UTF-16 units), once per ask and ask generation and only while that ask is open, and the window draws them where main's card does. An ask that came while main's page was away has none and keeps the plain card; a line is words only and changes nothing of what an answer does. Since item 221f:
the shell marks main as loading when main's page begins loading another (`PageLoadEvent::Started`, `Registry::main_page_loading`) and
hints the window; until the new page's `windows_bootstrap`, the window's snapshot and every intent are refused `not_available` before
anything is recorded, so a cached snapshot never reads as main being up. A Send or Stop pressed in that gap that main's shell refused
goes the core's way once (`laneActions.ts`), and a refusal while main answers stays a refusal. Main's lane view carries `turn`, the
core's number of the turn running, and the window's Stop through main names it (`{"kind":"interrupt","turn":n}`): main stops it
through `chat_stop_turn`, the same turn-bound check the core's `core_lane_stop` makes, and refuses an unnamed Stop while a numbered
turn runs. A lane whose runtime numbers no turns stops unnamed, as before. A held message main does not take within `HELD_WAIT`
(two minutes) reads expired: it is never handed to a page that comes back later, and its words can be put back in the box. A structured
answer (several questions in one ask) reads as main's card reads it, how many of how many ("2 of 3"), with none of the answers' own
words. Since item 221g the stop gate is each chat's own, so one chat's send or Stop never holds up another chat's output, and the core
gives each turn's row an id (`turn_id`, `ct-` with the run's mark and the turn's number, on `turn.start` and `turn.end`) that main's
store and the window's fold both name the turn's row by (and its kept answer, the same id with `-a`). While main is not answering, the
window keeps a turn's row only main holds (a stopped turn's answer, which streamed and is in no journal line) right after the nearest
row both hold; a row of main's own count there (a snapshot from before, a runtime the core does not number) is left out as before.
Since item 221j the window also draws a running turn's words as they stream while main is away: the journal never keeps a `delta`, so
each chat's journal gate keeps its numbered running turn's words in memory (`agent_chat/stream.rs`), masked by the journal's masker
before they are kept, with an unended private key block's body masked beside it a line at a time as the terminal masks one (the newest
8 KiB to 32 KiB stay unsettled and are masked whole at each read, so a key split across pieces is masked; older whole lines are
settled only at a line end no masking reads across, with at least four whole lines after it and outside any private key block, and
with none in reach the hold expires and reads as one mask mark until the answer starts again, crpm9a), at most `STREAM_MAX` (64 KiB of
UTF-8) with the newest kept and a cut mark, and dropped at the turn's end, the chat's exit and close, and with the app's process. The
window reads them with `core_lane_stream` (its own lane and display, read again after the words are taken), every `STREAM_POLL_MS`
(500 ms) while a numbered turn runs and the lane is drawn from the core, and puts them in its fold where the core heard them (after the
turn's `after`-th message, tool call or question), so the message that repeats them takes their place with no blink and no row drawn
twice. A running turn's row keeps its newest whole lines within the row's 32 KiB, with a mark above them where older ones were left
out, or, when its newest line alone does not fit, that line's newest whole characters with the mark directly before them (crpm9a).
Since item 221k a terminal-helper lane's turns carry a core id too, `cl-` with sixteen hex
digits of the lane's record id and the turn's number counted from the lane's history's start, the same live and in every replay, so the
window draws such a lane's streamed words as it draws the app's own chats' (an older page's turn start counts, for a turn that runs across
a restart of the app) and keeps its rows only main holds past the meeting point, from the first of the lane's turns the fold names as the
core does: the journal may hold the lane's earlier turns from a build before that item, unnumbered, which main names by the core's id once
a replay brings them, so those are left out. The journal keeps a lane's replay only past the newest ordinal it holds of the lane, so what
the lane did while no page held it (a reconnect's outage, a reload, the app closed) is kept once (`docs/decisions/221k-window-helper-turns.md`).
A question the replay leaves out as a card (one the person answered) still counts for the streamed words where it was, so after a reload
they follow it as they did live and the words its note took are not drawn again before it.
Since item 221l the window's Stop while main is away also stops a terminal-helper lane's running turn through `core_lane_stop`, naming the turn's `cl-` `turn_id` instead of a numeric `turn` (reading `older` pages too, because a kept lane's turn can outlive an app restart). The core validates the exact `cl-<16hex>-<n>` shape, takes the chat's stop gate and the lane's state lock, refuses a lane that is replaying or running without history (`not_taken`), refuses an idle or exited lane (`not_running`), checks `adapter.in_turn()` and `lane_row_id(&state.id, state.turns) == turn_id` (else `ended`), re-checks `shown_lane` right before writing `Input::Interrupt`, and writes through the same daemon input path as main's Stop. Exceptions: while main's `chat_close_all` briefly detaches kept lanes before reattaching them, `core_lane_stop` refuses `gone` (`not_stopped`); while main is up, main's Stop of a kept lane stays unchanged (`docs/decisions/221l-window-kept-stop.md`). The
words main has not taken are kept in the window's session storage under the scope and the lane, so they last as long as the
window's webview and not past the app (emptied words are kept as a copy too, so a reload does not bring main's older draft back)
(`windows/windowDraft.ts`, at
most the box's 20,000 UTF-16 units and 16 lanes), and the box starts with them after a reload of either page. Every other card still goes
through main and waits for it. The window reads the newest page of the journal from before this run (`journal_read`, its own lane only) at its start, and then one page before the oldest it holds on each press of Show earlier messages or when the list is scrolled to its top, merged by the core's sequence number so no entry is held twice (item 221h; at most `OLDER_PAGES_MAX` pages, 20, the first included, and no page once `FEED_ENTRIES` entries or `FEED_ROWS` rows are held). A page that cannot be read leaves what is shown as it was and offers Try again. The window says when older
messages show only in main (a limit was met), or when part of the conversation could not be shown (a limit, or a gap in the core's sequence). The view client listens for hints before its first read, reads on each hint, on focus, on coming
back online and every second, takes only full shell snapshots, and sends only 163b intents. Main binds one lane with
`windows/owner.ts` (`bindOwnerLane`, which the display of 163g, `windows/display.ts`, calls with the registration that 163f's
`windows_open_secondary` returns for the window it makes; nothing calls the display yet). `laneOwner.ts` publishes that lane through `windows_publish`, at most every 100 ms for a changing lane,
and takes the secondary's request from `windows_drain` before it publishes newer words, so a request is judged against what
the person saw. It carries out `draft`, `send` and `interrupt` through the existing paths with the lane's id (the draft
store by chat key, `sessions.send`, the lane's chat route) and refuses every other action with no effect until its own item.
The scope (runtime and shop) is read again right before each effect. An outcome it cannot know is completed once as `unknown`
and held, never run again. An ask is text in the view, in the words its card uses, until 163e (below) gives an approval a receipt and its choices.

`laneProjection.ts` builds the view: the newest unbroken run of rows that fits one snapshot, text only, with another shop's asks,
raw tool data, choices and every row kind with no words left out. An ask over its cap refuses the whole view and is never cut.
Reloading main, losing a publish's answer after the shell took it, and a changed epoch are 163m's (below, done).

### Asks settled once, implemented in 163e

The one settlement entry is `settleApproval` (`chat/cards/respond.ts`), which the card, Approve on a notification, the paired
phone, Kit's dial and a lane's window all reach. `settleApprovalOutcome` is the same call returning what became of the ask:
`accepted` (the runtime took this caller's choice), `elsewhere` (someone else settled it, it ended, or it is gone), `refused` (nothing
taken, the ask still waits) or `unknown` (no reply came, or the call failed after it began); `settleApproval` is that as the one line
every caller read before, null only for `accepted`. Before the first await it judges the ask against the store's own item (open, not
outdated, the choice offered, the shop the caller saw, what the caller saw, and for the card and a notification that the lane's
asks are not held by another window) and reserves `(chat, request)` in a book kept per store. A second choice waits and hears the
real outcome; a refused first lets the second's own choice have its turn; a first whose reply never came tells the second it is
unknown. `respondApproval` answers `{ ok, code }` so the entry can read the runtime's own word. It stays the only caller of the
store's route to the runtime, and `chat/cards/settleOnce.test.ts` pins that no file of `windows/` holds an approval store, a ledger,
`approval.respond` or `chat_input`.

`windows/askDisplay.ts` says which surface holds a lane's live buttons. `bindOwnerLane` takes them from main before the first live
ask is published (`LaneAccess.hold`) and gives them back after `stop()` has cleared the binding's receipts. The card in main shows
"Answer this in the other window" in place of its buttons, Home's row for the ask stays and its Look brings that window forward,
a notification for the lane has Look first and no Approve, and Needs you keeps the ask's card, without its buttons and with the same words in their place (item 380d). Not done: Look first and
`jumpToAsk` focusing the window that holds the lane (163l). A question's answer from a window is item 265's (below).

`windows/askReceipts.ts` is main's record of what it published. `projectLane` takes an `AskStamper`: an open approval that a window
can answer (no shop, not outdated, not for passing on, Deny or Allow once offered) is an `ask` row with the card's title, the whole
of what it asks, `Deny` then `Allow once` in the card's words, a receipt and a presentation version, `open` or, while an answer is on
its way, `pending`; a settled one is a row whose one option is the choice taken, in the card's settled words, with a receipt that
opens nothing (`settled`). Every other ask is words as in 163d, and a title the protocol cannot carry as a title goes whole under
the card's plain one, never cut. The version counts up each time what the ask shows changes (its words, choices, shop or scope), as
the phone's `Projector` does; the receipt is an unguessable token kept only once the shell took the snapshot. An answer
(`approval-response`) carries the receipt, the item, the request, the version and an offered `choiceId`, never a command or a `by`
(the decoder refuses another field). Main refuses it before any await unless the receipt is the one published last for that ask and
what the ask shows now is what it showed then (`stale_sequence`), the shop is the current one (`stale_scope`), the generations are
current (`stale_display`, `stale_owner`, by 163d's check) and the ask is open and still offers the choice (`not_available` when it
was settled elsewhere, ended, replaced or removed). It publishes `pending`, judges again, and calls the entry with `from: "window"`.
An outcome the entry cannot know is completed once as `unknown`, holds the shell's one active slot, and is read again on every pass:
it ends as `refused` (`not_available`) once the store shows the ask settled, ended or gone, or still waiting after `RECONCILE_MS`.
It never ends as `accepted`; only the runtime's own word is that.

Differences from this design, and what is left: the receipt is a token and a counted version, not a signature. Reloading main with a
receipt out, and a changed epoch, are 163m's (below, done). Multi-pick questions and multi-question interviews within protocol bounds are
now interactive in the window too (item 265b, below). A question the window cannot draw with controls stays answerable in main: one past
a card's limits (`LIMITS.questions` questions, `LIMITS.options - 1` choices per question, `LIMITS.labelBytes` per choice label) or with a
request id the protocol cannot carry (`carriesId`: empty, over `LIMITS.idBytes`, or with a lone surrogate) is words in the window; one
whose words together are over `LIMITS.textBytes` refuses main's whole view (`too_large`) and is words clipped to that size on the core's
path; and one whose item id the protocol cannot carry is not drawn in the window at all.

**Everything the card answers, implemented in 265.** The window offers every button main's card shows for an ask, by the card's own reading
(`code/KitCardParts.tsx` `cardButtons`, which the card draws too): Deny, Allow once, Allow for the session, and for a coding session's ask
Kit's No, Allow once and Always allow in this project, with Kit's words under the command as lines of what it asks. The option's id is the
card's `data-choice` (`always` for Always allow); main finds the button by it and refuses any other. Always allow settles Allow once through
the same `settleApprovalOutcome`, then keeps Kit's rule, as the card does, only once the runtime took it and only while Kit still offers that
very rule (`windows/owner.ts`); the rule is part of the ask's print, so a changed one refuses the old receipt. A question with one answer
(`ClarifyItem` without `multi` or several `questions`, with fewer than 16 choices and each choice's label within 1024 bytes; past either limit it stays words, with no buttons) is an `ask` row with `askKind` `clarification`: its words as the title, a button
for each of the agent's choices named `c0`, `c1` and so on, and the option `other` (`OWN_WORDS`) for the person's own words, which the
window draws as a field and an Answer button. A `clarification-response` carries the receipt and the option; main sends the agent's own
string for a choice (never the window's copy), the trimmed words only for `other`, and refuses words sent with a choice or empty words. It
goes through `settleQuestionOutcome` (`chat/cards/respond.ts`), which keeps a question's answer in the same book as an approval's, by its own
key: main's question card, the paired phone and the window all answer through it, so two of them pressing at once send one answer and the
second hears who won. A question has no approval-core rule: the runtime takes its answer once, and the store marks it answered only then.

**Multi-pick questions and multi-question interviews, implemented in 265b.** The `clarification-response` wire schema and Rust validator
(`src-tauri/src/windows.rs`, `src/windows/protocol.ts`) keep the single-pick `{ choiceId, text }` shape unchanged and add two mutually
exclusive bounded shapes: `{ choiceIds, text }` for a multi-pick question (`1..LIMITS.options` unique choice ids) and `{ answers }` for a
multi-question interview (`1..LIMITS.questions` entries, each `{ questionId, choiceIds, text }` with `0..LIMITS.options` unique ids so
skipped sub-questions send `choiceIds: []`). Both Rust and TypeScript refuse non-empty `text` whenever `other` (`OWN_WORDS`) is not in
`choiceIds`, refuse blank `text` when `other` is selected, and refuse mixed or extra fields fail-closed. In snapshots, an open or pending
clarification ask carries optional `multi: true` or optional `questions` (`2..LIMITS.questions`, mutually exclusive, never on approvals or
settled asks) with main-issued positional ids (`q0`, `q1`, ... and `c0`, `c1`, ...). Main translates validated ids back to the agent's exact
option strings and original `qid` keys (`windows/questionParts.ts`, `windows/laneOwner.ts`) and settles through `settleQuestionOutcome`.
While the second window holds the lane, `judgeQuestion` (`chat/cards/respond.ts`) and `Clarify`/`Interview` (`chat/cards/Cards.slot.tsx`)
hide main's interactive controls, and restore them on release, for every question the window draws with controls (`windowQuestionParts`,
below) and for no other, so every other question stays answerable in main: one over a card's limits, or with a request id the protocol
cannot carry, is words in the window; one whose words together are over `LIMITS.textBytes` refuses main's whole view (`too_large`) and is
words clipped to that size on the core's path; and one whose item id the protocol cannot carry is left out of the window.

One test says which questions the window draws with controls: `windowQuestionParts` (`windows/questionParts.ts`), the card's parts from
`questionParts` with an item id and a request id the protocol carries and words that are there and within `LIMITS.textBytes`. An id the
protocol carries is one `carriesId` (`windows/protocol.ts`) passes, which is the decoders' own check: not empty, within `LIMITS.idBytes`,
and with no lone surrogate, which a Rust string cannot hold (a surrogate pair, such as an emoji's, is one character and is carried). The
lane's rows take the same check for their ids (`build` in `laneProjection.ts`, `wordRow`, `askRow` for an approval's request id, and the
core's `askWordsRow`), so a row whose id the protocol cannot carry is left out, or drawn as words, and never refuses the whole view. A
question card's words go through `wellFormed` after `revealHidden` (`questionParts`), so a lone surrogate in a question or a choice shows
as U+FFFD, while an answer is still made from the agent's own strings; an approval card's title and the whole of what it asks go through
`wellFormed` too (`askParts`), as main's card draws them, and its answer is a button. The window's row (`questionRow`), main's answer path (`laneOwner.ts`), `judgeQuestion` and
`Clarify` all read `windowQuestionParts`, so a question the window does not draw with controls (it shows it as words, or not at all) is
not refused in main as held there. While main is not answering and
the window draws a card from the core (221c), the window turns the ids into the agent's words itself, with the same `clarificationAnswer`:
a choice's exact string, a multi-pick's JSON array as one string, and an interview's answers keyed by the agent's `qid`s; it refuses a
choice the journal masked, which would answer with the mask.

An answer is bound to the presentation the person pressed on, end to end, for approvals and questions alike. The card passes the
`renderReceipt` and `presentationVersion` of the row it drew (`AskShown`), and `laneActions.ts` makes the intent only while the view's row
still carries exactly those, on the first attempt and on each retry. Main refuses a press on a revised ask as `stale_sequence`, which
`intentRunner` retries after reading the view again; the retry ends as `not_available` with nothing sent, where it used to take the
revised row's new receipt and answer an ask the person never saw. The print a receipt is issued for (`askPrint`) holds what an answer
settles though the card does not draw it: the generation the core gave the ask, an approval's revision (item 237n) and an interview's own
`qid`s. Main keys an ask by its request id and replaces a card in place when the core opens the request again, so an ask opened again, or
revised, in the same words is a new presentation, and a press on the old one, or a retry of it, settles nothing. On the core's path the
stamp is the generation the core gave the ask (`core-${ask_gen}`), which the feed compares before it sends; the core opens a reused request
id as a new generation and does not revise an ask in place.

Both decoders read own words as blank the way JavaScript's `trim` does: the shell's `js_blank` counts U+FEFF as white space and U+0085 as
words, where Rust's own `trim` reads both the other way. An interview's answers together must fit one intent: its Submit stays off, and
the card says why, while the action's JSON is over `LIMITS.intentBytes` less `INTENT_ENVELOPE_BYTES` (2 KiB for the intent's envelope,
which is 1,047 bytes at most today), on either path. A single-pick sub-question is a radio group: a press chooses and does not unchoose,
Clear unchooses after it moves focus to the first radio, the arrow keys step from the focused radio, one radio is the tab stop, and the
question's legend names the group. A question with no choices left, one that asks only for words or one whose every choice the journal
masked, draws no group of choices and no hint to pick, only the field for the person's own words. Main's question card takes the focus
when the window takes its controls and the focus is lost (on nothing, or on a control that went with them), and not when the card is
drawn while the window already holds them.

### The fixed window, implemented in 163f

`design_mode.rs` builds every window of the app through one function, `app_window`: a `WindowConfig`, item 156's credential-free picker in
all frames, and an `on_new_window` that answers `Deny`, so a page's `window.open` or a link with a target makes nothing. Main is built once,
in `setup`, from the config as it is (`create: false`). The secondary is `secondary_config`, a clone of main's with only a label, a title,
bounds and a startup visibility of its own (`secondary`, "Manut AI", 1100 by 760 and centred, visible as asked: a machine that started hidden
edits main's `visible` in the config, and the clone must not inherit that), through the same function. The entry, minimum size and the rest are
main's. `secondary_window` fails while a window by that label exists.

A window is made by `windows_open_secondary`, an async command (Tauri says a synchronous one deadlocks on Windows) that takes a target and
nothing else, so an address, a label, bounds or a script of a page's choosing never makes a window. `app_invoke` already lets only main
call every command and gives a registered secondary `BRIDGE_COMMANDS`, which does not list it; `open_secondary` checks the owner again. It
registers the target in 163c's registry first, so the new page's own `windows_bootstrap` finds its role and target, then makes the window
with no lock held (a window's first events run on the main thread and may reach the registry), and revokes the registration when the
window cannot be made. A secondary that is destroyed, by the red button or a crashed page, loses its registration in
`windows::window_event`, so the next open is not refused for a window that is gone; work it had started keeps its slot until main settles it
(`revoke_secondary`). No page calls the command. The More menu, the palette and the display state machine that moves a lane there
(`main -> opening -> secondary`) and the first call of `bindOwnerLane`, which wants the registration the command returns, are 163g's, below.

`capabilities/default.json` named `main` and `secondary` with the nine permissions it had (163o split it: `default.json` is main's alone and `secondary.json` is the second window's, below), and `tauri.conf.json`'s `csp`, `devCsp` and
`dangerousDisableAssetCspModification` are as they were: the new window loads the same local assets through Tauri, so it is given the same
policy. `lib.rs`'s `app_window_guard` holds both windows to `preview::app_window_may_load`, by label (`windows::is_app_window`) and not by
registration, so a secondary the registry has revoked is held to it as well; the outpost's window keeps its own guard.

A secondary draws one of four screens over its view client (`windows/secondaryModel.ts`, `SecondaryView.tsx`). Loading is the wait for main's
first snapshot, which the shell answers with `snapshot_required` until main has published one; after ten seconds it becomes disconnected, and
the client goes on reading. Disconnected is the shell or main not answering (`not_available`, a stale sequence, a gap, an action's own
refusal). Failed is a window whose own assignment is no longer the current one (`stale_owner`, `stale_scope`, `stale_display`,
`wrong_target`, `unsupported_version`) or whose snapshot cannot be read (`malformed`, `too_large`). Ready shows the lane's title as text and
nothing else, until 163g's lane view (below) takes its place. Each screen is drawn from the client's state alone, so they clear when it reads
again. The three messages have no button. The page takes dark or light from the choice saved in the main window, reads it once, and writes
nothing.

To verify in a built app, since a mock runtime keeps neither a window's scripts nor its handlers and shows no page: the picker in the
secondary's frames, the refusal of `window.open` in both windows on each system, the policy header the secondary is given in a release and a
development build, and the secondary reaching the bridge and nothing else in real WebKit (163n).

### The lane in its window, implemented in 163g

Nothing opens the window yet: no button, menu entry or key (item 163n), and `windows/display.ts`'s `openLaneInWindow` has no caller but the
browser specs, through a stand-in for the shell. What follows is what happens once something calls it.

**The display state machine** (`windows/display.ts`, its state in the leaf `displayState.ts`) is `main -> opening -> secondary -> returning ->
main`, run by main alone. Opening asks the shell to make the window (`windows_open_secondary`, which registers the lane first and takes the
registration back when the window cannot be made), then binds the owner's side of the lane to it (`bindOwnerLane`: the lane's ask buttons are
taken from main before the first live ask is published, then the first view goes out), and only when the shell says the window's page has been
given that view (`windows_display`, below) does main's pane for the lane give way (`phase` `secondary`). A window that could not be made, whose
owner binding failed, or whose page was not given the view within `READY_MS` (ten seconds, as long as the window itself waits) leaves the lane
in main with its box and its draft, closes what was made, and says why in a note above the chat (`session-moved-note`, with Dismiss, gone
after eight seconds). Returning runs the other way, once however often it is asked (the placeholder's button, the lane's More menu, the palette's
row, the window's own Return, or a window that closed): no further request is taken and the last operation main runs ends and tells the shell
(`quiesce`, at most `RETURN_WAIT_MS`), the registration is revoked and the window closed (`windows_close_secondary`), and only then are the
lane's buttons and its box main's again. While the lane is in the window main reads the display every second (at once on the shell's hint, and
every 250 ms while the window is coming up) and returns the lane when the shell holds no ready window for it, when the shop or runtime it was
moved under changed (163m refines this), or when the lane no longer exists.

**One transcript, one box, one card.** In main, `ChatPane` (`sessions/SessionView.tsx`) is the placeholder (`windows/MovedLane.tsx`) while the
lane is away: no timeline, no box and so no ask card, since the buttons are held (`askDisplay.ts`, 163e). The pane beside the lane stays in
main until 163h. The window draws the lane from the view and nothing else (`windows/LaneView.tsx`).

**The shell** (`src-tauri/src/windows.rs`) gains two commands, both main's alone (not on `BRIDGE_COMMANDS`, so the caller guard refuses every
other label, and the registry checks the owner again): `windows_display` says whether a secondary is held, whether it is ready or revoked, which
target it has and whether its page has been given a snapshot (`viewed`, set only by the shell's own answer to the page's read); and
`windows_close_secondary` revokes the registration, refuses what waits, lets go of a started operation whose outcome main completed as unknown
(nothing can reconcile it once its window is gone, and held for ever it would keep the one slot so that no later window could be made; its
receipt stays unknown), keeps an operation main is still running, and closes the window (`close`, with `destroy` for one that will not). It
holds no lock while the window closes and does nothing for one that is already gone. A destroyed secondary tells main with the hint
`windows-changed`, which carries no data. The mock runtime has no event loop and never carries out a close, so the real close is 163n's to see.

**The lane view.** The conversation is the rows main published, as text, newest at the foot (the list follows it while the person is there);
an ask is one card: its title, the whole of what it asks (wrapped, never cut), and its choices in the words main gave them, Deny then Allow
once, with no buttons once the ask is going or settled and a line saying which. The box is the owner's draft, typed here: the box starts with
the draft in the first view and is never given a later view's copy of it back (main masks it; a draft that holds a key is locked, 163o), a draft intent follows a pause of 300 ms and by
1.5 s of continuous typing, and Return passes on any words main does not hold before it asks for the lane back and does not return the lane when
it could not (the window would take them with it). A window that goes before its next draft goes loses that tail and says nothing is saved
that was not. Send is one operation however often it is pressed (it is off while one goes, and the draft in flight ends first), clears the box
when main has it, and main clears its own copy of the draft in the same step (`ownerLaneAccess.send`), so a window that goes before clearing
its copy cannot bring a sent message back as a draft. Each action is one intent with an id of its own, counted from the clock in microseconds so
that a page loaded again starts above whatever the last one used; an intent the shell or main refused before it began (an older view, a
deadline passed) is made again against the view read again, at most three times and with a fresh id, and an outcome nobody can know is never made
again by the page. An answer carries the receipt and version the ask was shown with, built again from the view for each attempt, and is
one at a time for each ask. While main does not answer the lane view stays (`stale`: its buttons wait and a line says so, and what is
typed is kept), since replacing it by a message would lose the words in the box. The wire has no role for a row and no flag that a turn
runs, so every row reads the same and Stop is always offered; main says nothing was running when it did nothing.

**What changed from 163d.** The existing send path's `false` ("nothing was sent", with the bubble marked Not sent) is now a refusal with no
effect, not an unknown outcome. 163d held it as unknown, which kept the shell's one slot for ever after a send to a lane whose agent had gone, so
the window could not even ask to be given back; a throw is still unknown. The view client keeps its view when the shell refuses an intent
itself (a stale sequence, a full queue) and reads again; only the shell not answering, or the window's assignment being over, takes the view away.

**Left to the items after this one.** (The pane beside the lane, and its files and edit buffers, are 163h's, below.) Focusing the window from main, Look first
and `jumpToAsk`, the window's keys and menus, and Command+W (163l); main's hide and quit, a reloaded or crashed main, and a shop switch beyond
returning the lane (163m); a question's answer from the window, and Allow for the session and Always
allow (item 265, done above); the button, menu entry and key that open the window, and the real WebKit, VoiceOver and input-method checks
(163n).

### The pane in the window, implemented in 163h

The lane's pane (Diff, Preview, Tests and Files) is now beside its conversation in the lane's window, and main's pane gives way with the chat
while the lane is away (`sessions/SessionView.tsx`: the lane has one interactive display, so main draws neither a second editor nor a second
frame). Nothing opens the window yet (163n). This completes the lane-only milestone; the lifecycle, the native focus and keys and the real WebKit
checks stay with 163l, 163m and 163n.

**The wire grew by one key and two reserved views.** A snapshot carries one view, and the window shows the conversation and the pane together,
so the lane view gains an optional `side`: a pane page or a file, never null and never another lane view (`windows/types.ts`, `protocol.ts`, held
equal by `validate_pane` and `validate_file` in `src-tauri/src/windows.rs`). The `pane` and `file` views 163b reserved gave nothing to carry a
preview's address, a list, a buffer's state or a conflict, so they gain `frame` and `entries`, and `path`, `editable`, `cut`, `state`, `conflict`
and `error`. Every key is closed and bounded, and the key is optional so a lane view without a pane is still valid. A page is cut by byte on a
whole character and held to what a snapshot has room for once written as JSON (`panePages.ts`: one control character costs six bytes); a page
the wire cannot take is left out and the conversation and its asks are published without it, so an ask never waits on a pane.

**Main reads for one lane, by its id** (`windows/paneOwner.ts`, `PanePort` in `owner.ts`). The lane's folder, chat, chip, tests, preview and
files come from `ownerPanePort(store, sessions, laneId)` and are looked up when asked for: never the chat in view, the selected bot or a path
the window sent. The Diff is the lane's folder read by the pane's own rule (`folderReader`: at most once a second, poked by the chat's change
mark); the Tests and the Preview are worded as their views word them, with the app's masker; the file list is the shell's. A window asks for a
pane with `pane-read`, which moves a cursor and returns at once: the page follows in the next snapshot, so a slow read never holds the mailbox's
one slot. A long text is read by pages named by the text they are of (`diff:3fa9c2d1`), and a page of a changed text starts the new one at its
top. A window names a file only by an id of the list main published (`e:<hash of the list>.<index>`), which names nothing in an older list; a path,
a traversal or an id of another lane is refused with no read.

**The edit buffer, the save and the conflict are main's** (`code/editBuffers.ts`, which `FileEditor.tsx` now uses too). The window sends its
words as `file-edit` while they are typed (300 ms after the last key, and at least every 1.5 s), each naming the buffer main issued for that
file and the base it was made on; main puts them in the buffer the main window's editor shows, so the unsaved words, the base and a conflict
are the same ones in either window and outlive both. `file-save` is one request: it checks the file's hash as the main editor does, and ends
accepted when it ran to its end (saved, or the conflict held in the buffer), refused when nothing was written. A conflict is shown in the window
with the editor's three choices, none of which merges: Keep editing hides it here and asks nothing, Load from disk is `file-reload`, and
Overwrite is a `file-save` that main allows only while its buffer holds a conflict, against the version the conflict named. A file goes to the
window in one piece (at most one chunk of the wire and the snapshot's room); a longer one is shown from its beginning and read only, as is one
main masked or mended on the way, since writing back what the window was shown would change the file. Main refuses an edit or a save of a
buffer longer than one page, so a file that grew and was loaded from disk is read only in the window (the editor goes, the words stay to
read), and a buffer held from an earlier editor is brought up to the file as it is when the window opens it. The window edits in a plain text field;
CodeMirror comes into the window's modules in a later item.

**A return never loses an unsaved edit.** The window passes the editor's words on before it asks for the lane back, and does not ask when it
could not (it says so beside the box), as it does for the draft. The buffer stays in main whatever the display does: the lane comes back to
main's pane on Files with that file open and the words in the editor, unsaved, and a window that goes without a return loses at most the last
1.5 s of typing, which it says it did not save. A save is never applied twice: it is one operation with its own id (a replayed id answers its
receipt), its button is off while it goes, and an outcome nobody can know is not made again by the page. Left: a save that never ends holds the
mailbox's one slot as a send that never ends does (163m: given up as unknown when a return stops waiting, below).

**Design is isolated the same way in either window.** The frame and the Design panel are one component (`code/designFrame.tsx`) and the picker's
wiring is one hook (`code/useDesignFrame.ts`), read by the main window's pane and by the window's, over the picker contract in `code/designPick.ts`,
which holds no note and no store: the sandbox, the frame's name and the exact-window, exact-origin and "only when asked" rules are the same code.
The window judges the address main gave by its own rules (`previewFrame.ts`) and draws no frame for one that is not this computer's, not at
localhost, or the window's own. A pick and the person's note become words in the lane's box, in the form a chip goes out in, unsent; adding them
sends nothing. The window cannot start, stop or open a preview (nothing in the protocol does), and `preview-reload` is refused with no effect
since the frame is the window's own: Reload makes the frame again and asks main nothing.

**Not done, on purpose.** The window shows the Diff as text (the main window's review has scopes, a split layout, Viewed marks and folds); it has
no Quick open, search or file create, rename and delete; a question's answer, Allow for the session and the running turn's agent-edit note are
not in the wire. The words are in `second.*` (nine, in four languages) and the editor's own `files.*`.

### Review follow-ups, implemented in 163o

The lead's reviews of 163g and 163h left five things to fix before anything opens the second window (163n). Each has a test that fails
without it; `docs/decisions/163o-window-review-fixes.md` has the calls, what was left and the mutants.

**The secondary's grant is narrower than main's.** `capabilities/default.json` is main's alone, with the nine permissions it had, and
`capabilities/secondary.json` grants nothing at all since item 266 (it granted `core:event:allow-listen` until then, and `allow-unlisten` until 163p, below): the window's hints come on a channel, see "Not done" below. A
script bug in the second window cannot emit an event: an event does not say who sent it, and main's handler of `threads-mcp-call` took one as
a real call from a program (it has been a channel since 163p, so no event of that name is heard by anyone). The window's hint to main goes by command (`windows_hint`, a bridge command: the shell names the event, `windows-changed`, and sends
it to the other window of the pair with no data, and refuses a `to` that is not that window). `lib.rs` pins both files and asks Tauri's own
ACL, as the built app resolves it, what each window may reach; `secondary.test.ts` finds no `emit` in anything the window's page reaches.

**The end of a display tells the shell until it hears.** The shell keeps its one active slot until main tells it how the operation it
started ended, and refuses every later window while it does. While a return has begun or the binding was let go, `laneOwner.ts` tells it
again, a poll apart, up to `END_TELLS` (3) times, as train 18 did for a terminal's end. A bind that fails part of the way lets go of its
listener, subscriptions and timer, once.

**The view's copy of a draft is for reading.** Main shows a draft with a key in it as the mask, and the box used to start from that copy
and push the whole box back, so the key became the mask in main's draft and Send sent the mask. The window now locks its box when the first
view's draft carries the mask (typing, a Design note and Send are off, Return works, a note says the words stay in the main window), and
main refuses, in `check()` before any effect, a draft or a send whose words carry the mask while its own draft holds a key. Typing after a
hidden draft needs a draft action that appends (the wire has none), so it is not offered.

**A return lands on Files, and close and discard reach main.** The window opening a file sets the lane's chip to Files, as a pick in the main
window's own pane does. The wire grows by two actions, `file-close` and `file-discard`, shaped like `file-reload`. Main closes an editor with
nothing unsaved and refuses to close one with unsaved words; `file-discard` throws them away and closes. Main's `file-reload` drops unsaved
words only where its buffer holds a conflict, which is where the editor offers Load from disk, so a request the window's prompt does not
guard cannot throw an edit away.

**The smaller ones.** The pane's end lets a buffer go (`releaseBuffer`): one that is only open is closed first, and one being edited or saved
stays in main with its words. A stale list is refused as `stale_sequence`, as a stale text and a stale entry are, so the runner reads again.
The receipt poll stops when the page's runner is disposed (it ran for 20 s after).

### Review follow-ups, implemented in 163p

The lead's reviews of 163k, 163l and 163o left points under 163n, to be fixed before it opens the window. Each has a test that fails without
it; `docs/decisions/163p-window-review-points.md` has the calls, what was left and the mutants.

**A pane that comes back by itself does not take the keyboard (163k).** A pane that returned because its program printed an inline picture, or
the window stopped answering, took the keyboard in `PaneBody`'s focus effect, so the rest of what the person was typing in the chat box,
Enter included, ran in the shell. `setPaneAway(null)` now moves the panel's `focus` counter, which is what hands the keyboard to the focused
pane, only when the person pressed the placeholder's button (`returnPane`), or when the keyboard is on the page body or inside the panel; and
`PaneBody` no longer takes the keyboard because `away` flipped. A press in Safari moves no focus, so the button is known by its press and not
by where the keyboard is. The "press Return to start a new shell" line is left out while a display in the window holds the terminal's keys
(`shellReturnLine`): the window's display takes no key once the program has ended, so Return does nothing there. Making it work would need a
wire change; the end is still said, and Return in the main window is as it was.

**A held Command+W, a link and a bell (163l).** A hold that began in the other window and outlives it reaches main as repeats with no key-down
before them, and main's guard armed only on a key-down that was not a repeat. It now also arms on the first repeat seen while no press is
held, so such a hold closes at most one thing in main. A link to a lane the window holds raises the window and stops: `followTermLink` asks
`bringLaneForward` before it opens anything, and main is raised only when the window cannot come forward. `notifySessionNote` asks
`secondaryWatching` for the session's chat key, so a lane's bell, a failed start or an end is not notified while the person is looking at that
lane in the window.

**The second window hears less, and hears none of a program's call or a snapshot (163o).** `secondary.json` no longer grants `allow-unlisten`:
Tauri's `unlisten_js` removes an id from every window's listeners and the ids come from one app-wide counter, so a script bug there could
remove main's, and Tauri drops a closed window's listeners itself. The window hears its two events through `windows/quietListen.ts`, whose
stop function ignores the refusal. `threads-mcp-call`, `threads-mcp-gone` and `app-snapshot` were app events, and a listener's target `Any`
matches every `emit_to`: they are carried on a Tauri Channel main's page makes and gives `threads_mcp_listen` and a new `snapshot_listen`,
both commands of main's alone (the caller guard gives a registered secondary the bridge and nothing else), and the shell's side holds no app
handle. Discard and Load from disk are made against the buffer's version at the press, on every attempt the runner makes, so a buffer that
moved in main meanwhile is refused and nothing is thrown away. A file opened in the window sets the lane's chip and leaves main's pane as the
person left it; the pane is shown on Files when the lane comes back (`PanePort.end`).

### Focus, keys and Close Window, implemented in 163l

Nothing opens the window for a person yet (item 163n), so these paths are reached from tests and specs. What changed is who a key, a menu
choice, a notification or a link reaches when two windows exist.

**The shell knows which window has the keyboard** (`src-tauri/src/windows/focus.rs`, part of the registry's one lock). Each app window's own
focus event is recorded, so the two events of a move from one window to the next may arrive in either order: a window that loses the keyboard
clears it only if it was the one recorded, and any other window gaining it (the outpost's, a native dialog) means no app window has it. A
revoked or destroyed secondary never has it, and a new secondary inherits neither the keyboard nor a request of its predecessor's. The
secondary's focus changes tell main with the one hint every change sends (`windows-changed`), and `windows_display` says whether the window has
it (`focused`), which main's display reads.

**Close Window is a request, not an event for every window.** `lib.rs`'s menu handler calls `windows::focus::menu_close`: the window that has
the keyboard now is given one request of its own, and only that window is sent the hint (`menu-close`, as before, but `emit_to` one label).
With no app window holding the keyboard there is no request and no hint, and it never falls back to a window that had the keyboard before
(hidden to the tray, behind a dialog, given back). The hint carries nothing and authorises nothing, since an event does not say who emitted
it: the page asks the shell for its request with `windows_menu_take`, which answers for the webview Tauri says called (main, or the registered
secondary, no other label), hands the request over once, and drops one older than two seconds. A page that was only emitted at, one that
hears a held key's repeat of a hint whose request was taken, and one a hint reached by mistake all ask and are told there is none.

**In the main window** (`app/menuClose.ts`) the page acts on the existing rule (a split pane with the keyboard, a lone terminal when it can be
undone, otherwise the window) only when the shell hands the request over. The press guard reads when the hint came, not when the shell
answered. **In the second window** (`windows/secondaryMenu.ts`) Close Window is Return: the lane's box and an unsaved edit go to main first, as
the button's do, then main is asked to give the lane back and closes the window; a return that could not pass the words on leaves the lane
there and says so, and closing the window instead would lose them, so it never does. A terminal's window gives the terminal back, and closes
itself (`windows_close_self`, the red button's close, on the bridge for the registered secondary alone) when there is nothing to give back: its
first screen has not come, or its display has ended. There is no same-press guard in the second window because a return is one return however
often it is asked. Nothing ends: the agent, the terminal, the preview and the lane stay as they were.

**The window that holds a lane or a terminal comes forward for what a person asks, and main is not moved.** `windows_focus_target` (main's call)
shows, unminimizes and focuses the secondary only when the registry holds it for exactly that target, and says whether it did; `windows_focus_main`
is the tray's Open (it also gives the Dock icon back to an app running as a machine). The page side is `windows/holder.ts`, a leaf the store, the
notification code and the terminal links ask, with the display installing the one forwarder. It is reached by the store's `jumpToAsk` (Needs you's Open the chat,
Home's Look, the ask key, Answer Kit) and `openSession` (a row, the palette, a notification for a session, the lane switcher; main's own change of view after something it did, the next session
once one closes, passes `{ automatic: true }` and moves no window), by a notification's Look first and
a click (`Handlers.forward`: one click moves one window, and main is not raised first), by the approve fallback, by a terminal link
(`followTermLink`), by asking to open the lane or terminal that is already in the window ("Asking for the target already there focuses it"), and by
the placeholder's new button, Show its window. A window the shell cannot bring forward (it is gone, or never came up) gives its lane back first, so
what was asked for is where main shows it. A return the person asked for (the placeholder's button, the More menu, the palette, the window's own
Return or Close Window, a terminal's Return or `back`) brings main forward when the lane or terminal is back; one nobody asked for (the window
closed, the shop changed, the lane went) and the replacing of one terminal by another leave the keyboard where it is.

**Nothing in the background moves a window, or says what the person is looking at.** An ask arriving, output and a finished turn reach no focus
command: they show one notification (no Approve for a lane the window holds, 163e), and none while the person is in the window that holds the
lane (`secondaryWatching`: the window holds the lane and has the keyboard), as for a chat in view in main. The second window imports no
notification code (`secondary.test.ts` names it), so a window cannot show a second notification. A terminal link no longer raises main itself
once the second window is held (`term_link.rs` `raises_main`): the shell cannot tell which session a link names, so main's page finds the window
that holds it and brings that one forward, and brings main forward for a terminal main shows and for a link it does not know. With one window
nothing changed: the shell raised main for a link as it always did.

**The Window menu** lists the app's windows by their titles, which macOS does of the submenu `app_menu.rs` already names `WINDOW_SUBMENU_ID`
(Tauri registers it as the system Window menu), and the second window's native title is now its lane's title as main published it (already
masked), set once when it changes (`publish_titled`), so the two do not both read "Manut AI". A terminal's window keeps the product's title: its
view carries none.

**Not done, on purpose.** The exact card is not focused inside the window: the window comes forward and the ask is its newest row, but the wire
has no way to name an ask to focus (an optional key of the lane view would be a protocol change of its own). No native "Return to Main Window"
item, since the window's own Return, Close Window and the palette are there and a localised native label needs a page-to-shell push of its own.
A held Close Window that outlives the second window reaches main as a new press: the shell sees each repeat of the menu's choice and not the
key's release, so it cannot tell a repeat from a new press, and a timing guess would drop real presses (163p fixed it in the page, below; 163n
is to see on a Mac how a held key behaves after its window closes). A terminal shown in the window is not yet counted as looked at for notifications (the mover is built and no page
creates one until 163n), and a row of a terminal shown in the window does not yet bring its window forward for the same reason: they call
`bringForward` with the terminal's target. For the bottom panel's shells (163k) the same two calls apply with `{ kind: "panel-pane", tabId, paneId }`.
To verify in a built app (163n): macOS's focus events for the key window (the first, after the tray's Open, after Command+Tab, behind a native
dialog), the Window menu's titles, that a new window takes the keyboard, `show_main` after a return, and a held key.

### Hide, quit, a main that starts again and a switch of shop, implemented in 163m

Nothing opens the window for a person yet (item 163n), so every transition here is reached from tests and specs. What changed is what
becomes of the second window when main itself goes, starts again or changes its shop, and of the shell's one slot when an answer is lost
or never comes. Each has a test that fails without it; `docs/decisions/163m-window-lifecycle.md` has the calls and the mutants.

**Main hidden to the tray** (Keep running, or run as a machine) is not main's end, and nothing changed: the owner keeps running hidden, the
second window stays usable, closing it gives its lane or terminal back to the hidden main without bringing main forward, and the tray's
Open and the Dock bring main back. Only main's `Destroyed` is its end (`windows::window_event`).

**Main's window destroyed** (its close set to quit, or a system with no tray) leaves no owner. Main's registration is revoked, so nothing is
published, drained, completed, read or given back from then on; the second window is ended as below and destroyed; and with every window
gone the runtime asks to exit, so the app ends through `ExitRequested` and `RunEvent::Exit` as it did with one window, its doors, outpost
and programs cleaned up once. Before, an open second window kept the app running with no owner, since the runtime asks to exit only when
its last window is gone (tauri-runtime-wry 2.12.5). The outpost's and the previews' windows already closed themselves on main's end for
that reason.

**A quit** (the tray's Quit, Command+Q, an update's restart) goes through `ExitRequested` as before: the terminal helper's card is asked of
main (153f reads main's window, not the second), and the process ends with both windows. Nothing reopens the second window: the registry
and the display state are memory only, so after a relaunch every target starts in main.

**A page of main that starts again** (a reload, a crash WebKit loads again, a change of runtime, which reloads the page) is a new owner.
Main's `windows_bootstrap`, which each page asks once before it loads any owner module, starts an owner: the app's first page claims the
epoch the registry began with, and each later one moves the owner epoch on and ends the second window the page before it made. Its
registration is revoked; what waited in its mailbox is refused as `stale_owner` and never runs; the operation main had started for it is let
go as `unknown` (`owner_timeout`), never accepted or refused and never run again (the high-water mark stays), so the one slot is free; and
the window is closed, with no lock held. Every identity of the old owner is refused from then on (`stale_owner`), the old page's last calls
change nothing, and the new page makes its own window under the new epoch. The new page starts with every lane and terminal in main, by
main's own start-up (its reset and the resume snapshot). A secondary's own page that loads again keeps its registration, as before. What
goes with the old window is what main lost with its own reload: the box's words since its last draft (at most 1.5 s), and an unsaved file
edit, whose buffer was main's memory; a draft main held comes back with the resume snapshot.

**Since item 221 (4 Dec 2026), a lane's window outlives main's reload.** A lane's chat lives in the app's process since rows 213 and
218, so the window the person is working in is no longer closed when main's page starts again. The shell keeps the second window for the
new page when it shows a lane and its page was given its view (or a page before kept it and nobody took it up since): everything the old
page held for it is settled as above (what waited `stale_owner`, the started operation `unknown`, the high-water mark kept), what it
published is dropped, and the registration stays ready, with its target and display generation, under the new epoch
(`Registry::carry_secondary` in `windows.rs`). The window's page, refused as the old owner's, reads its registration again and takes the new
epoch only for that same window (`rebase` in `viewClient.ts`), showing the words it had as waiting meanwhile. The new page takes the window
up once its session list is back (`windows_take_carried`, once; `adopt` in `display.ts`, asked from `main.tsx`): it waits for the lane to be
in its sessions (at most `READY_MS`), checks the runtime and shop it was moved under (kept in session storage, which a reload keeps), binds
the owner as an open would, and lets the display's watch take the lane back if the window is not given its view in time. A lane that does
not come back, another scope and a failed binding give the window back. A terminal's window is still ended and closed, since its screen was
main's page's (row 214 keeps terminals through a reload). What a window now reads of the core itself is row 221's next slice.

**A publish whose answer was lost.** Main offers each snapshot above the highest sequence it ever offered, taken or not, so a snapshot the
shell took without main hearing of it no longer leaves every later publish refused as stale. A request made against that snapshot is
refused before any effect (`sequence_gap`) and is made again by the window against the newer one. A terminal's display is as it was: a page
the shell did not take ends it (`lost`), and the terminal goes back to main.

**An operation that never ends** (a save or a send whose call never answers): a return waits `RETURN_WAIT_MS` for it as before, and when it
has not ended, gives it up as `unknown` (`owner_timeout`) before the window is given back, which is when the shell lets go of the slot. It
is never cancelled and never run again, and what it comes to later is told to nobody. Before, the shell kept the slot until the call
answered, and refused every later window meanwhile.

**The person's switch of shop** gives the lane in the window back first (`switchShop` asks `holder.ts`'s `returnBeforeScopeChange`, which
the display answers), under the shop it was moved under, with the words its window passed on and the note that says why; only then is the
other shop asked for. When an operation the window asked for is still running as the wait ends, the switch is refused and the person told
so (`second.switchWait`); the lane is main's all the same, and every press is refused while that operation still runs, for at most
`SWITCH_HOLD_MS` (30 s) from when it was given up (item 163n; before it the next press switched, which "Try again in a moment" did not say). With no second window nothing changed. A shop the
runtime changes by itself (a sign-out, a shop the person left) is answered as 163g answered it, within a second: main reads the scope
again before every effect and every publish, so nothing is carried across in between. A terminal is not under a shop, and its window stays.

**Not done, on purpose.** No lease: a main page that is alive but stuck is not detected by the shell, but a request that waits past its start
deadline is refused when it is drained and never runs late, and the window shows its view as waiting. The shell's scope generation stays 1:
a change of scope revokes the registration through main's give-back, and the next window is a new display generation. A terminal's resize
whose call never answers would hold the slot as a lane's send did, and is not given up. To verify in a built app (163n): that a reload of
main, and a crash WebKit loads again, close the old window of a terminal and of a lane window that never displayed a snapshot, while a lane window that did (item 221) stays open and returns live; that closing main with the Quit setting ends the app with the second window
open; the menu bar while the app runs as a machine with the second window shown; and how often a hidden main's timers run.

### The final pass, implemented in 163n

Each piece has a test that fails without it; `docs/decisions/163n-window-final.md` has the calls, what is left and the mutants. Nothing
was seen in a built app: the cases a person must see on a Mac are [a checklist](second-window-checks.md), every one of them to verify.

**What opens the window, behind one switch.** `windows/secondWindowSetting.ts` is the switch (`manut.secondWindow`, kept on this computer,
off unless it reads `on`), shown as Settings › Under the hood › Developer › **Lanes and terminals in their own window**. While it is off
nothing a person sees changes. While it is on: the lane's header button and its More menu entry (`MovedLane.tsx` `OpenLaneAction`), the
palette's row for the lane in view, a terminal's own menu for a TERMINALS terminal or a bottom-panel pane (`TermMenu.tsx`), and a key the
person sets (`keys.ts` `open-window`), which has no default chord on any system, as the design's "no new default detach shortcut" asks,
and whose row Settings, its search and the key sheet list only while the switch is on (`keyList.ts` `listedKeyActions`). They all go
through `windows/openInWindow.ts`, which opens nothing while the switch is off whoever asks, and gives the one window up before it shows
another target: a lane comes back with the words its window passed on, a terminal with its program running (the mover's `yieldWindow`),
with main not brought forward, since the window about to be made takes the keyboard. A terminal that cannot move says why in the main
window (`WindowNote.tsx`, the snapshot notice's look, a polite status). Turning the switch off leaves a lane in the window until it is
returned; nothing offers the window again.

**The leftovers of the reviews of 163m and 163p.** A pane that comes back by itself takes the keyboard only from the page body or a panel
terminal's own textarea (`terminal/state.ts` `keyboardIsFree`), not from the panel's find bar, a script's fields or its buttons. A
given-up operation is marked so only once the shell took its unknown, so when every telling failed its own late outcome still frees the
slot (`laneOwner.ts` `abandon`). A refused switch of shop keeps its "Try again in a moment" for every press while the given-up operation
runs, for at most 30 s, timed on a clock that never goes back (`display.ts` `SWITCH_HOLD_MS`, `lingering`, `performance.now`). An open sent just before main reloads no longer leaves a blank,
revoked window: once its window exists the shell checks the registration is still the ready one under the running owner, and closes the
window and refuses when it is not (`windows.rs` `still_made`). After main's page starts again, the channel the page before it gave is let
go: every program call handed on it is answered at once and never handed again (it waited ten minutes), and a snapshot pressed while
main holds no channel is kept, the newest, for 30 s, and handed to the next listen (`threads_mcp`, `computer/snap.rs`). A call whose
card was shown is told it is not known whether it was done, to check before trying again (`UNKNOWN_IF_DONE`): the old page may have
acted on it, a message sent included. A let-in card lost so is `NO_WINDOW`, "Nothing was done", since the program's own call was never
handed. Both shell-wide changes (the answers and the 30 s keep) reach every person whatever the switch says.

**The frame IPC probe.** `lib.rs`'s `frame_ipc_probe_the_second_windows_frames_reach_nothing_and_its_own_page_only_the_bridge` asks Tauri's
own ACL, with the app's real capabilities and its caller guard, what a registered second window may reach: its own page reaches the twelve
bridge commands and `plugin:event|listen` and nothing else; a framed or remote page (five origins) reaches nothing, the bridge and listen
included, and nothing runs; a frame's channel fetch is refused; a revoked window's page reaches no bridge command. Events go further than
the ACL: Tauri lets a listener with target `Any` hear every emit, `emit_to` included (2.12.7 `event/listener.rs` `match_any_or_filter`),
and its event permission has no scope by name, so `windows.rs`'s `every_app_event_the_shell_emits_is_known_and_classed` pins every
app-wide event the shell emits, each classed: a new one fails until it is judged. Four carry data a script bug in the second window's
page could hear by listening for their names (`session-fg`, `term-link`, `disk-level`, `daemon-quit-ask`); none is read as a command or
an answer, and, since item 266, the window's page listens for no event at all: its two hints come down one channel it gives `windows_hear` (`hearHints.ts`). Dictation's words were a fifth (`voice-heard`): since
the lead's review of 163n they go, with dictation's end, on a channel main's page makes for each recognition and gives `voice_listen`
(`voice.rs`, `voice/engine.ts`). The plugins' emits are pinned beside the shell's, each plugin by its locked version and read from its
source where Cargo has it (`every_plugin_the_app_is_built_with_is_known_with_the_app_events_it_emits`). One emits: the deep-link plugin
broadcasts every URL opened with the app's scheme, whole, as `deep-link://new-url`, with no way to aim it at main, so it is a condition on
turning the switch on (`docs/decisions/163n-window-final.md`).

**Packaged content policies.** The second window's page uses nothing the release policy refuses, read from every module it can reach
and its stylesheets (`secondary.test.ts`): no code from a string, no markup written as text, no request but the shell's, no other site's
address, style, font or image. The header each window is given in a release and a development build is the checklist's (7.1).

**Bounds with main hidden.** A hidden WebKit page runs no animation frame and holds its timers to a coarse beat, and nothing of the app
pauses the owner's work then (item 136 only stills drawn loops). With no frame and a one-second beat, a stalled window and 600 messages:
the owner holds at most its transfer limits for the window, every message is parsed and acknowledged once, and the window catches up
whole (`terminalWindow.test.ts`); and a window that never reads costs the shell one page, however much main publishes (`windows.rs`).

**Focus, VoiceOver, input methods, Reduce Motion.** Focus is 163l's, unchanged, with the new entries asking through it. The lane view
gives Chromium's accessibility tree a heading, a labelled conversation and box, named buttons and polite notes; an input method's Enter
in its box sends nothing and the next Enter sends once; nothing in the window animates, with Reduce Motion on or off, since its stylesheets
hold no animation or transition and the conversation follows its newest row without a smooth scroll (`lane-view.spec.ts`). The window's
terminal blinks its cursor only if the person's terminal setting says so, as main's terminals do. VoiceOver, real input methods and
the system's Reduce Motion are the checklist's (section 4).

**Item 266 (a TERMINALS terminal in the window, and the hints by a channel).** A TERMINALS session's terminal shown in the window leaves a
placeholder in main's pane for it (`MovedTerminal`, with Show its window and Bring it back) and not a terminal whose keys are refused. It
follows the mover as the panel's placeholder does (`sessionPlacement.ts`: up only while the terminal is in the window, not while it is
being copied or coming back), through a leaf the store and the notification code read (`termPlacement.ts`, as `displayState.ts` is for a
lane). Its row, a notification's click and the store's open of a session bring the window forward and move nothing (`holder.ts`
`bringTerminalForward`; a window that cannot come forward gives the terminal back first). While the person is in that window, which main
reads from the shell as it does for a lane, the session counts as looked at: no system notification (`notifySessionNote`) and no unseen mark
(`sessions.ts` `watching`). The window's hints go by channel: its page gives `windows_hear` a channel (only the registered second window may;
main's call is refused and main keeps hearing the events), the shell writes "changed" or "menu" down it where it emitted `windows-changed`
and `menu-close` to that window, and a revoked window's channel is dropped. `capabilities/secondary.json` grants nothing, so the window can
hear no event of the app (pinned in `lib.rs`, with the one command added to the bridge's list). The switch is not turned on by default
here: that is the owner's call once the checks pass.

### Terminal display transfer needs proof first

Main keeps the live PTY Channel, terminal identity, canonical parser/xterm state, history and activity
tracking. Secondary gets a presentation xterm with side effects disabled: replay must not ring twice,
write history again, open links, run OSC clipboard actions or answer terminal device queries back into
the PTY. Only the canonical main-side engine supplies protocol replies and output credit. User input
and resize from the active display travel through the checked intent path; inactive displays cannot
type or resize. Do not hand a raw `hostId` to a child as authority.

Use typed targets distinguishing a session terminal from a panel pane. Panel pane numbers and session
ids are not interchangeable. Keep the original slot/split relationship as a placeholder so Return
restores it without creating a shell. Main owns draft/file/paste policy and the existing input gates;
secondary never calls `session_start`, `shell_start`, `session_close`, `ack` or host `resize` directly.

A transfer freezes input, takes a canonical screen snapshot at an output sequence boundary, then
replays subsequent bounded output batches. The child acknowledges display readiness for that exact
generation; only then does it become interactive. Resize updates the canonical state and PTY together
before publishing the resulting screen sequence. The canonical engine acknowledges each PTY output
message once after processing it; the child acknowledges delivery only to the display queue. A slow,
closed or hidden child cannot add PTY credit or grow an unbounded queue. On overflow request a fresh
screen; never discard bytes from the canonical terminal parser.

Reuse the current engine's serialize/restore and `park.ts` extras, not `history.ts:serializeTail`.
SerializeAddon plus extras is not proved to reproduce every live state. **To verify in 163a:** normal
and alternate screens, mouse/origin modes, scroll regions, saved cursor, tab stops, Kitty keys,
bracketed paste, graphemes, images, a partial escape sequence and a resize during capture. Prove
that the input adapter distinguishes user keys/paste/IME from parser-generated `onData` replies; the
existing `TERM_INPUT_EVENT` in `sessions/term/paste-guard.ts` is relevant prior art, not that proof. Reuse the
current unsupported-state checks; if a safe live snapshot cannot be taken, leave that terminal in
main with a clear explanation. Do not restart its agent or send repaint keystrokes as a shortcut.
This is a prerequisite for offering terminal detachment, independent of the lane-only milestone.
Item 153 may later replace the PTY transport; it must still have no second approval owner.

## Build the window with the same protections

Use the configured main window as the template, with a unique explicit label and the same local app
entry. Extend item 156's `design_mode.rs` factory into one shared app-window builder, so main and
secondary both receive the same credential-free all-frames picker. Clone `WindowConfig` before
changing label, title, bounds and startup visibility. Keep `create: false` for main, build it once in
setup, and create secondary on an asynchronous command path. A local entry hash can select the boot
screen, but registration, not the hash, decides the role and target.

In `capabilities/default.json`, add the exact `secondary` label beside `main` and keep the permission
list identical. Today that list is `core:default`, `notification:default`, `dialog:allow-open`,
`process:allow-restart`, `updater:default`, `core:window:allow-set-badge-count`,
`core:window:allow-unminimize`, `core:window:allow-show` and `core:window:allow-set-focus`.
Do not add `*`, an outpost label, a `remote` origin, JavaScript window creation, shell/fs access or a
new plugin grant. If a grant is genuinely required later, evaluate it for both app windows first.
A second view of the same app is no reason to acquire authority the main view lacks.
(163o narrowed the secondary's grant below main's: its own file, `listen` only since 163p. The advice above is the one the narrowing keeps: it never has more than main.)

Plugin capability parity is necessary but insufficient. Locked Tauri allows local custom application
commands without an app ACL manifest, independently of plugin grants. Extend the existing
`invoke_handler` caller guard: main keeps its existing commands; a registered secondary reaches only
the bridge and explicitly scoped window controls, not the raw runtime/process/filesystem/approval
commands; the outpost remains refused and unknown labels are refused. New commands need the same
caller check even if future app ACL permissions are added. The common plugin set remains the same
trust boundary as main, including existing restart/update authority; this design does not claim a
compromised trusted renderer is sandboxed from every other trusted renderer.

Keep both release `csp` and `devCsp` from `tauri.conf.json` unchanged, including the existing development
exceptions and `dangerousDisableAssetCspModification` setting. The new window serves the same local
assets through Tauri, so it receives the same CSP injection. In particular there is no new remote
script source, wildcard connection source or framing exception. CSP, navigation and IPC are separate
guards: apply `preview::app_window_may_load` to both registered app windows, not merely `MAIN`.
Retain frame sandboxing, item 155's preview validation and item 156's exact-frame/origin picker guards.
A loopback frame is not trusted just because the shell permits its navigation. Neither it nor a new
top-level remote navigation may access any command, bridge mailbox or snapshot. Reject unsolicited
new-window requests rather than creating privileged windows for page-supplied URLs.

### Tauri APIs checked in the locked source

`apps/desktop/src-tauri/Cargo.lock` locks `tauri` **2.12.7**. The following references were read in
`$HOME/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/tauri-2.12.7/`, not inferred from Electron
or a current online example:

| Source | Checked API or rule |
| --- | --- |
| `src/webview/webview_window.rs:101,150,489` | `WebviewWindowBuilder::new`, `from_config`, `build`; its own example clones `WindowConfig` and changes `label`. The Windows warning requires asynchronous commands/separate threads rather than synchronous creation handlers. |
| `src/webview/webview_window.rs:1053` | `initialization_script_for_all_frames`; this is the existing picker injection API. |
| `src/webview/webview_window.rs:1606` and `src/ipc/mod.rs:550` | The command-injected `WebviewWindow` comes from the actual message; `webview_ref()` identifies that caller. A payload's label is not needed as identity. |
| `src/lib.rs:1009`, `src/event/mod.rs:146` | `Emitter::emit_to`, including `EventTarget::webview_window`; `Event` exposes only id and payload. Targeted delivery is not sender authentication. |
| `src/app.rs:103,111`, `src/webview/webview_window.rs:1863,2103,2344,2349,2387` | `prevent_close`, `WindowEvent::{CloseRequested,Destroyed,Focused}`, `is_focused`, `unminimize`, `close`, `destroy`, `set_focus`. `close` raises close handling; `destroy` bypasses it and cannot be the normal return path. |
| `src/webview/mod.rs:2005-2108` | IPC origin and ACL checks; local custom commands are not automatically covered by a capability unless the app defines its own ACL manifest. Preserve remote-origin denial and check callers in app code. |
| `permissions/event/autogenerated/reference.md`, `permissions/window/autogenerated/reference.md` | Event default includes listen/emit/emit-to. Window default does not grant arbitrary create. There is no need to widen either default for Rust-created secondary windows. |

**To verify in a built app:** actual CSP on the dynamic window in release and development; event and
Channel ordering; no commands from preview frames; WebKit handling when main is hidden; and native
focus/close/menu behavior. Source reading and Tauri mocks cannot establish those facts.

## Focus, keys, menus and closing

The shell registry receives native focus changes and selects an exact window for each menu event.
Do not broadcast `menu-close` as `lib.rs` does today. Even a per-window Tauri menu listener hears global
menu events (the builder's source says so), so it is not proof of the focused target. Capture the
focused registered window at dispatch, target its hint, and consume its checked menu request once.
No live focused app window means no Close action; it must not close a previously focused hidden one.
The Window menu lists main and the current secondary by their masked display titles and can focus
either; Return to main is available for secondary. New actions use the existing palette/keybinding
registry, with no new default detach shortcut to collide with lane keys. Keep normal system window
cycling. New native labels and page strings go through the four existing language dictionaries.
Focus the target content on an explicit open and restore main focus on return; background output
and new asks alone do not steal the keyboard.

| Person's action or event | Result |
| --- | --- |
| Open the lane/terminal again | Focus its assigned window with show, unminimize and focus; do not change the other window's route or send anything. |
| Click an ask notification, Needs you's Open the chat, Answer Kit or press the ask key | Main resolves the canonical target, brings its assigned window forward and focuses the exact card. For a failed/unready detached display, return to main before showing that card. Never navigate every window to the same ask. |
| Type a key | Only the focused view handles it. Reuse the configured keys and the current field, CodeMirror, terminal, IME and reduced-motion rules. Lane navigation/switcher can focus an assigned target; global Settings opens in main. Register no duplicate OS shortcuts or snapshot services. |
| Close Window / Command+W in secondary | Use the current pane-first rule where applicable, with the existing same-press guard. At its last target, return that target and close the display instead of ending its session. Explicit Close terminal / Stop remains a separate owner action with the current undo/approval rules. No hidden second handler runs in main. |
| Red close button, Alt+F4 or Return to main in secondary | Revoke its input/ask generation, return its target and buffers to main, then close secondary. The registry handles Destroyed too, so a renderer crash returns the assignment without waiting for a page callback. Pending owner operations continue once. |
| Main closes with Keep running, or run-as-machine | Preserve today's hide behavior and its one owner. Secondary can remain visible and usable. Tray/Dock Open brings main back; closing secondary afterwards still leaves the hidden owner running. |
| Main closes with the Quit setting, tray Quit, app Quit or an allowed update restart | Explicitly exit the whole app, including secondary, through the existing shutdown path. Do not merely destroy main and let secondary keep Tauri alive. Outpost, remote door and process cleanup still run once; terminal/lane survival after a quit is item 153, not a promise here. |
| Main reloads/crashes or its owner heartbeat is lost | Disable child mutations immediately on disconnect/lease expiry; no takeover. A new owner epoch invalidates old bridge requests and assignments. Secondary cannot run normal startup or reset the shell. After main recovers, return targets there using the existing resume/reset behavior; reconcile effects before any retry. A stuck native process may still need the person's normal Quit/reopen. |
| Runtime changes, sign-out or shop switch | Freeze/revoke a lane's secondary, return its draft/edit buffers under their original scope, and invalidate its projections before switching. A sign-out the person chose clears the lane's draft first (item 377): main's scope then names it (`draftGen`), so the window's words are refused as out of scope, the core refuses that window's own commands from the sign-out on (`core_lane_cleared` fences it) when the shell confirms that word, and should main's page fail to load the shell's API or the call be refused or fail, the word is not tried again, so that window may stay unfenced and its held messages kept, while no lane's window opens (`lane_clear_failed`) until a later sign-out's word is confirmed or main's page loads again, the lane comes back to the empty draft at the display's next check (about a second, `WATCH_MS`) or, while an operation main runs for the window is under way, once it ends or after at most `RETURN_WAIT_MS` (5 s), and the window's own copy closes with it. When the page cannot keep that number (its session storage refuses the write), the memo of the kept window's scope goes too, so main loaded again gives back any kept window rather than take up one opened before the sign-out. Refuse switching while an in-flight effect cannot yet be reconciled: an operation a return gave up holds every press while it runs, for at most `SWITCH_HOLD_MS` (30 s, item 163n), and nothing it does reaches the other shop either way. A terminal's window stays open across a switch: a terminal is not a shop's, and nothing in its view carries a shop (item 163m). Never retarget an old approval or input to the new shop. |
| Target ends or is removed elsewhere | An ended terminal keeps its final screen. A genuinely removed target becomes an unavailable view with Return to main; it is not recreated. Window closure never invokes lane removal or filesystem cleanup. |
| Relaunch | Restore main with today's resume behavior; all targets start assigned to main. Do not persist a second resume writer or replay saved intents. Extra-window bounds/restore can be added later after owner review. |

The handoff of a display is a state machine: `main -> opening -> secondary -> returning -> main`.
During `opening` and `returning`, only one generation may accept actions. Prepare the new snapshot,
revoke the old interactive display, then grant the new one after its readiness acknowledgement.
Creation failure restores main's lease. A secondary close is completed only after main retains its
buffers; an unresponsive renderer can still be destroyed after the shell has revoked its lease.
Unsaved edits must be copied to the owner while typed, not first on unload; normal close waits for
outstanding buffer acknowledgements. There is no reliable unload promise. A sudden renderer crash
can lose its last unacknowledged keystrokes; retain the latest acknowledged buffer and report recovery
without claiming those missing changes were saved. Focus changes and terminal output do not by themselves mean the person has read a result;
feed actual visibility/focus to main's existing read/unseen and notification rules.

## Threat model and evidence required

Trusted: the installed app assets, Rust shell, main's runtime adapters and existing authenticated
runtime/core decision rules. Untrusted: repository/preview content, agent output, terminal escapes,
external URLs, wire payloads, event names and stale renderers. Windows belong to the same signed-in
person; a new window supplies no new role or consent.

| Threat / boundary | Failure to prevent | Required control | Proof before release |
| --- | --- | --- | --- |
| Second renderer startup | Another reset kills work; two stores each decide the same ask | Role-aware entry before owner imports; one runtime, sessions store and ledger owner | Boot both roles with counters: owner services/reset exactly once; secondary constructs none |
| Duplicate or raced approval | Double click, phone, Home and detached card race an effect | One assigned card, owner single-flight, render receipt, same `settleApproval` and atomic core/runtime transition | Race allow/deny/replay/phone; one decision and one effect; losing caller reads actual result |
| Stale/malicious intent | Another lane's request id, choice, process id or old shop is substituted | Actual caller identity, typed assignment, scope/owner/display generations, current domain and offered-choice check | Wrong target/role/choice, same-id revision, stale epoch and switched-shop cases execute zero effects |
| Forged or lost event | `emit_to` pretends to be main or hides an update | Events only invalidate; command-read snapshots/mailbox/results; sequence resync | Child emits fake snapshot/result/menu hint; nothing becomes authorized; lost hint recovers on focus |
| Preview frame / remote navigation | Project JavaScript gets app commands, phone state or approval rights | Identical CSP, navigation guard for both app labels, no remote capability, sandbox/origin checks, outpost denial | Extend existing `lib.rs` frame-origin command/plugin tests to secondary and unknown labels, plus real WKWebView frame probe |
| Capability drift | A broader second-window permission set bypasses main's limits | One capability permission list, exact two labels; Rust-only creation, no remote or wildcard grants | Parsed capability parity test and packaged-config check; unknown/outpost labels receive no app grant |
| Custom command bypass | A child skips the owner with raw `chat_input`, process or file commands | Fail-closed app invoke caller allowlist independent of plugin ACL | Invoke every existing custom command as secondary/outpost/unknown; only declared bridge/window controls accepted |
| View/data leakage | Whole store, hidden tool commands, credentials or another shop reach secondary | Explicit bounded projection, current scope, existing maskers, no credential transport or payload logs | Sentinel credentials and unrelated-shop data absent; exact visible action retained; URL/frame injection tests |
| Terminal replay | Two consumers acknowledge bytes, reply to device queries, ring, paste or resize | Canonical main parser/Channel/credit; passive display, one input lease; scoped input and resize | Exact ack count, one protocol reply, no replay input/OSC effects, forced close and slow-consumer tests |
| Transfer / unsaved edits | Both displays can type, or close drops a draft/file buffer | Owner-held buffers, revoke-before-grant, generations, crash return and existing save-conflict rules | Output/input and save races across open/close/crash; preserved draft and conflict state; no spawned replacement process |
| Main destruction / reload | Secondary becomes an orphan owner or repeats a send | Explicit app exit or owner recovery; heartbeat fail-closed; no election or automatic mutation replay | Close modes, tray/Dock, forced owner loss and reload with a pending request; no duplicate operation |
| Excess output / windows | Memory grows or owner blocks on a child | One secondary initially, bounded queues/screens, coalescing, main processes output independent of child delivery | High-output fake PTY with hidden/stalled child; bounded buffers and continued canonical processing |

A compromised trusted app renderer remains a risk at main's current privilege level. Do not call
capability parity a new per-lane security sandbox. This item must not increase that level or let
untrusted framed content cross it.

## Implementation phases to propose as plan rows

Rows stay here for the lead to schedule. Each row is a bounded helper task with its own tests and
ledger updates, not authority to merge or ship the feature. Proposed new test filenames are scopes,
not files claimed to exist. Keep secondary creation disabled until its relevant proof gates pass.

| Status | Item / one helper's scope | Depends on | Completion evidence |
| --- | --- | --- | --- |
| proposed | 163a. Prove terminal screen transfer with the existing engine, SerializeAddon and `park.ts` extras, behind a pure transport stand-in; write its supported-state matrix. No window or daemon work. | 163 design accepted | `src/windows/terminalTransfer.test.ts` covers the screen/mode cases above, user-input provenance, boundary capture and resize. Record unsupported states and the fallback without restarting a program. |
| proposed | 163b. Define and validate the bounded view/intent/receipt protocol in `src/windows/`, including generations, explicit targets, result states and replay rules. No UI. | design accepted | Pure contract tests refuse malformed, oversize, stale and conflicting replay envelopes, including replay after receipt eviction; exact ask text is never truncated. |
| proposed | 163c. Add the Rust registry/mailbox and caller guards in `src-tauri/src/windows.rs` and `lib.rs`. No dynamic window yet. | 163b | Rust mocks prove actual caller binding, owner-only publishing/completion, wrong-target denial, bounded queues and rejection of raw commands for secondary/outpost/unknown labels. |
| proposed | 163d. Separate owner and secondary bootstrap, and expose read-only lane projections with explicit target actions through the bridge. Keep existing single-window behavior. | 163b, 163c | Boot/reset/services once; no child store/host constructor; stable subscription/resync tests plus existing store/session tests in touched scope. |
| proposed | 163e. Add owner approval render receipts, common settlement single-flight and assignment-aware ask routing for chat, Home, Needs you, notifications and phone. No new decision ledger. | 163d | Raced and revised asks, externally settled/disappeared cards, lost response and stale shop/display: one `settleApproval` route and one effect. Existing approval-core/notification/phone tests remain meaningful. |
| proposed | 163f. Build the fixed secondary with the shared item 156 factory; extend exact capability labels and navigation guards. Add minimal loading/disconnected/failed views. | 163c, 163d | Rust builder/IPC tests for main and secondary, unchanged CSP/permission list checks, and rejection of arbitrary URL/window creation. Still no user-facing detach action. |
| proposed | 163g. Move the lane transcript and owner-held composer using the display state machine. Add scoped send/interrupt/draft actions and More/palette Return actions, with four-language strings. Leave pane adaptation to 163h. | 163e, 163f | Lane-view browser tests prove one transcript/card, send once, retained draft and creation-failure return. Not enabled yet. |
| proposed | 163h. Adapt the lane pane's existing read/write paths to the explicit lane target; keep file edit buffers/conflicts in main and preview Design isolated. | 163g | Pane-context, diff/test/file reads, save conflict, return with an unsaved edit and Design frame/origin cases. Completes the lane-only milestone, still awaiting lifecycle/native gates. |
| proposed | 163i. Extract canonical terminal output/credit/input ownership from session terminal mounting in `sessions/terminals.ts`, using the 163a matrix. No panel shell changes. | 163a, 163b, 163d | Existing terminal tests plus fake-PTY tests: detach does not start/close a process, exact ack count, passive replay, one writer/resize authority and bounded resync. |
| proposed | 163j. Display one session terminal in secondary and move it back on failure/close, preserving its identity and supported screen state. | 163f, 163i | Transfer/close/crash/ended cases, paste and key gates, unsupported-state explanation; one process before and after. |
| proposed | 163k. Apply the same terminal transport to bottom-panel shells in `terminal/terms.ts` and layout placeholders in `terminal/state.ts`. No new terminal backend. | 163j | Panel pane id versus session id collisions, split-slot return, no `shell_start` on move and no close on window disposal. |
| proposed | 163l. Target native focus/menu/key delivery in the registry, `app_menu.rs`, `menuClose.ts` and the existing notification/deep-link callers. | 163h, 163j, 163k | Focused-target mocks and browser key tests: one Command+W closes one intended thing; no broadcast, background focus theft or duplicate notification. |
| proposed | 163m. Implement main hide/quit, owner-loss/reload and shop/runtime-switch lifecycle handling, preserving tray/outpost shutdown and owner-held buffers. No window restore. | 163l | All close/focus/scope transitions above, pending effects and unsaved buffers, no owner election or orphan secondary. Feature remains off until 163n. |
| proposed | 163n. Final native/security/accessibility pass, packaged CSP checks, documentation/credits and release enablement after the lead's review. No new capability or scope. | 163m | Real macOS two-window checks by the authorized lead/owner, frame IPC probe, changed tests/types/Rust/E2E gates, hidden-main high-output bounds, focus/VoiceOver/IME/Reduce Motion. Mark every unrun platform case to verify. |

Helpers should run the touched Vitest files, desktop typecheck, the whole locked Rust suite when Rust
changes and affected Playwright specs under the standing helper rules. Existing suites to examine
include `state/store.*`, `chat/cards/respond.test.ts`, `sessions/term/park.test.ts`, terminal input/credit
and menu-close tests, plus lane pane, preview-frame, Design, terminal and keyboard browser specs.
A mocked browser cannot prove two actual Tauri webviews. Do not enable terminal detach merely because
the lane milestone passed. Any negative security proof above that is unrun keeps the relevant path off.

## Paradev: behavior reused and precise provenance

The lead supplied `/tmp/lead-cc/paradev-163/`. I read `mw-study.mdx`, `mw-head.mdx` and the eight saved
TypeScript files listed below without installing or running Paradev. The corresponding study commit
is **`2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20`**, as recorded in `docs/paradev-parity.md`.
The supplied `tree-study-sha.txt` and `tree-head-sha.txt` contain **blob hashes and paths**, not the
commits enclosing those trees. Recomputing Git blob hashes from all nine saved sources matches both
manifests, including the two identical docs copies. Thus the inspected files did not differ between
those supplied trees. **To verify:** the newer head's commit id; it is not recorded in these manifests.
Do not infer that id from another item's study or cite a floating `main` as a pinned revision.

Paradev's MIT notice is documented in `paradev-parity.md`: Copyright (c) 2025-2026 Superset Inc. This
is behavioral study, not a source lift. A later implementation that ports registry/screen logic must
retain its notices/tests and add the exact source commit to `CREDITS.md`. No third file is changed by
this design-only task.

| Paradev path at the study commit | What was read / adopt or adapt |
| --- | --- |
| [`apps/docs/content/docs/multiple-windows.mdx`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/docs/content/docs/multiple-windows.mdx) | File/org-menu/palette New window; independent page/org/tab/focus/bounds/zoom; settings and host work shared; same-workspace tabs/panes synchronized with local selection; saved-window restore; different last-window behavior on macOS/Linux. Adopt process continuity on display close, adapt to exclusive lane/terminal display. |
| [`apps/desktop/src/main/lib/window-registry/window-registry.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/main/lib/window-registry/window-registry.ts) | Register/unregister, stable window keys, organization context and focus-order fallback. Adapt to shell-owned exact labels, target assignments and focus routing; no browser-supplied role. |
| [`apps/desktop/src/main/windows/main.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/main/windows/main.ts) | App services initialized once, shared services started with the first window, per-window creation/cleanup and quit snapshot. Adopt once-only service ownership; do not port Electron's webview/plugin/session configuration to Tauri. |
| [`apps/desktop/src/main/lib/window-state/window-state.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/main/lib/window-state/window-state.ts) | Validated bounds/zoom, stable persisted keys, atomic saved-window set and legacy migration. Defer multiple-window persistence; existing main resume keeps ownership. |
| [`apps/desktop/src/lib/trpc/routers/window.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/lib/trpc/routers/window.ts) | `ctx.senderWindow` supplies caller context; `openNew` captures its organization before focus can change. Adopt caller-derived target context; no tRPC dependency. |
| [`apps/desktop/src/renderer/stores/syncPersistedStoreAcrossWindows/syncPersistedStoreAcrossWindows.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/renderer/stores/syncPersistedStoreAcrossWindows/syncPersistedStoreAcrossWindows.ts) | Storage events rehydrate matching Zustand persistence. This is settings synchronization, not proof that two approval stores share one decision authority. Do not reuse it for asks or runtime state. |
| [`apps/desktop/src/lib/window-loader.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/lib/window-loader.ts), [`electron-app/factories/windows/create.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/lib/electron-app/factories/windows/create.ts), [`electron-app/utils/open-initial-window.ts`](https://github.com/paradevai/paradev/blob/2db3bbaf37ffbe24b78c8cdb974bf34632e6fb20/apps/desktop/src/lib/electron-app/utils/open-initial-window.ts) | Common local renderer loading; creation cleanup; install content guards before restoring windows. Adapt as one guarded Tauri factory and safe bootstrap, not `window.open`. |

Paradev lets the same workspace appear in two full windows and its notification click navigates every
open window to that workspace. Manut AI should instead focus the assigned view, retain one interactive
ask card, and keep main as the unique runtime/approval owner. Its host-owned continuity is not evidence
that today's Manut AI terminals survive quitting. Independent organizations and full window restore
also remain outside this first slice.

## Questions for the owner, with recommendations

These are proposed product choices, not permissions to change safety rules. Reversible implementation
calls remain with the lead under `CLAUDE.md`; no answer is required to review this design.

| Question | Recommendation | Tradeoff / what would change it |
| --- | --- | --- |
| One additional window first, or several immediately? | One fixed `secondary` first, reusable for a lane or terminal. | Lower renderer/memory and lifecycle cost on this 8 GB Mac. Expand after measuring real use; several requires bounded registry/capability naming and per-window routing tests. |
| Should the ask be answerable where the lane moved, or always bring main forward? | Keep its one card with the lane; main executes the response through its existing path. | Most natural on another display; needs render receipts and a read-only view adapter. Main-only review is a smaller fallback if that adapter cannot preserve the exact card. Never two stores. |
| Should a second window switch shops independently? | Follow main; return/revoke it on shop/runtime changes. | Avoids a second account/runtime context and wrong-shop drafts/decisions. Independent shops is a separate design. |
| When main is closed with Keep running, should secondary stay visible? | Yes. Main remains the hidden owner; the secondary still works. Quit still ends the whole app. | Matches a person keeping only a terminal on another display, but native hidden-main responsiveness must be proved. If it fails, require main visible until repaired. |
| Reopen secondary automatically after quit/update? | No for the first version; restore all work through main's existing path. | Fewer stale/off-screen windows and no second persistence writer. Add bounded per-display restore later if the owner uses it often. |
| Offer terminal detachment when its full screen/modes cannot be transferred exactly? | Refuse that move with an explanation and leave it running in main; ship lane detachment independently. | A smaller supported terminal set until 163a proves more states. Restarting a program or losing its screen is not an acceptable fallback. |

## What remains to verify

This task checks source and designs behavior; it does not launch the app, change a capability, send a
real agent message or run implementation tests. Remaining evidence belongs to the rows above:

- The newer Paradev head commit's identity; the saved source blobs and study revision are documented.
- Live terminal screen fidelity and output/input/resize ordering, including unsupported modes and
  backpressure. No assumption that a DOM terminal can move or history can restore a live TUI.
- Main's service responsiveness while hidden, and owner-loss detection/recovery under real WebKit.
- Packaged release/dev CSP equality; real frame/remote IPC denial on secondary; outpost isolation.
- macOS menu/focus/Dock/tray/Command+W behavior, close versus quit/update, and no orphan secondary. Item 163m built the close, quit,
  reload and shop-switch transitions and checked them with the shell stood in; that a reload or a crash of main closes the old window,
  that main closed with the Quit setting ends the app with the second window open, and the menu bar while the app runs as a machine with
  the second window shown are not checked in a built app, and are 163n's.
- File/composer buffers, scoped pane actions and all existing ask surfaces under races and shop changes. The pane's reads, a file's edit, save
  and conflict, the return with an unsaved edit and Design's frame are covered with the shell stood in (item 163h), and a save that never ends
  is not. The composer's draft and the
  lane's return are covered by tests with the shell stood in (item 163g); that the real window closes when main gives the display back
  (`windows_close_secondary`), that the hint of its destruction reaches main, that its page is given its view first, an input method's Enter in
  the lane view's box, and the lane view in real WebKit are not, and are 163n's.
- Every case a built app must show is now [the checklist](second-window-checks.md), to verify; item 163n ran none of them.
- Memory/CPU with a high-output detached terminal, keyboard/IME/VoiceOver, Reduce Motion, multiple
  displays and their DPI; Windows/Linux behavior is unverified and must stay unadvertised until checked.
