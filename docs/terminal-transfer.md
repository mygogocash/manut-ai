# Terminal display transfer

## Item 163a: supported-state proof

`apps/desktop/src/windows/terminalTransfer.ts` is an in-memory transport stand-in. It is not connected to
the app, a Tauri window, a daemon or a real PTY. It keeps one canonical, unopened xterm alive and feeds
it through `sessions/term/engine.ts:feed`. A presentation xterm receives copied screen/output frames.
Neither capture, refusal nor return creates, restarts or closes a program, or sends repaint keys.
Since item 163i the canonical side is `sessions/termOwner.ts`, which every session terminal uses (see "Item 163i: the owner
of a session terminal" below), and the stand-in is a thin shell that runs that owner over a fake program, so these tests
prove the real code. The presentation side is still connected to no window (that is 163j).

The proof uses the installed xterm `6.1.0-beta.338`, SerializeAddon `0.15.0-beta.332` and
UnicodeGraphemesAddon `0.5.0-beta.332`. Both sides enable Kitty keys and Unicode `15-graphemes`.
The small fixtures use 60 columns, 12 rows and 200 scrollback rows. Snapshot construction follows
`engine.ts:park`: SerializeAddon, an absolute cursor correction, `park.ts:extras`, then
`putCarried` after parsing. It does not use `history.ts:serializeTail`.

### Supported-state matrix

The tests compare every cell's text, width, foreground/background and tested SGR styles in both
buffers, wrapping, both cursor positions, viewport, public modes, `innerOf` and `carriedOf`.
Supported fixtures are compared again after subsequent program output, including saved-cursor
restore, tab movement, Kitty stack pops and leaving the alternate screen. Palette encodings with
the same rendered colour and empty cells versus spaces are normalized. These fixtures establish
the cases below, not arbitrary xterm state or pixel-identical browser rendering.

| State | Transfers whole? | Evidence and boundary |
| --- | --- | --- |
| Normal screen, scrollback, colours and tested SGR styles | Yes, for the fixtures | Both buffers' cells, cursors, wrapping and modes match before and after later output. A truncated wrapped first row is refused separately. |
| Alternate screen | Yes, for the fixture | Normal contents remain behind the TUI; leaving alternate restores the same normal screen. Hidden bar cursor and blink state match. |
| Mouse tracking and mouse encodings | Unsupported | Real DECSET 1000/1006 and 1003/1016 fixtures return `mouse tracking`, reusing `cannotPark`. |
| Origin mode | Unsupported | DECSET 6 returns `origin mode`, reusing `cannotPark`. |
| Non-default scroll region | Unsupported | DECSTBM returns `scroll region`, reusing `cannotPark`. |
| Saved cursor and attributes | Yes | DECSC/DECRC in normal and alternate screens; carried cursor position/attributes and later restored output match. |
| Custom tab stops | Yes | Both buffers' tab-stop maps are carried; later tabs land in the same cells. |
| Kitty keyboard protocol | Yes | Flags and nested stacks in both screens survive transfer, stack pops and return to normal. |
| Bracketed paste and tested application modes | Yes | DECSET 2004, application cursor/keypad, insert, reverse-wrap, focus and wrap modes match. A presentation paste is bracketed and reaches the owner once as user input. |
| Graphemes | Yes, for parsed characters | Combining marks, CJK, Hangul, a ZWJ family, a skin-tone sequence and a flag have matching cells and widths. |
| Images: sixel, iTerm2, Kitty and virtual placements | Yes while none is held; unsupported once one is | SerializeAddon plus extras does not carry image pixels, so a picture a program placed and the scrollback still holds returns `images` (`engine-image.ts:holdsPicture`). Pictures on with none placed, which every default terminal is, move whole. A picture that scrolled out no longer counts: the add-on drops each picture when its last row is trimmed. The original add-on stays attached; no image rendering is claimed. Item 163i, below. |
| Partial escape sequence | Unsupported at that boundary | An incomplete CSI returns `mid sequence`. Main consumes the remainder into the same parser and produces `helloRED`. |
| Partial UTF-8 or UTF-16 character | Unsupported at that boundary | A split emoji returns `mid sequence`; its remainder completes the original parser's character. |
| Resize while capture is in flight | Resnapshot required | Canonical resize and the stand-in PTY resize callback precede the new screen sequence. Old generation receipts cannot enable input; a fresh snapshot matches at 42 by 9. |
| Pending wrap at the right margin | Unsupported | The parking cursor correction drops pending wrap. Refusal leaves the canonical next character wrapping normally. |
| Truncated wrapped scrollback | Unsupported | SerializeAddon loses the first row's continuation flag when its preceding row has been evicted. Refuse rather than change future reflow. |
| Selection, designated charset, synchronized output | Unsupported | Existing `cannotPark` checks remain in force; charset and synchronized-output fixtures are exercised here, selection and unknown engine shape in `park.test.ts`. |
| Win32 input extension | Unsupported | If explicitly enabled, DECSET 9001 is refused because this snapshot does not reproduce it. The app's current Kitty-only configuration does not enable it. |

### Ownership, boundary and bounded replay

Capture freezes input synchronously. An ordered barrier waits for preceding PTY messages to finish
parsing, then serializes without an intervening await. Subsequent messages become sequenced output
frames. Delivery acknowledgements remove only the exact generation/sequence at the queue head.
Readiness requires that generation, the last delivered sequence, the current canonical sequence and
an empty display queue to agree. Stale, premature or duplicate receipts cannot enable input or add
PTY credit. Closing returns input to main and invalidates late receipts.

Only canonical processing credits a program, once per PTY message with its UTF-8 byte count,
including empty messages. Display replay never calls credit or history. The presentation does not
call `afterOpen`, install history, bell, clipboard or link handlers, or get host callbacks. Stdin is
disabled while replay is parsed; parser replies emitted while interactive are also filtered out.
Tests observe one canonical bell/OSC 52 action and canonical query replies without duplicate effects.

The owner's display queue retains at most one 4 MiB snapshot and 64 KiB of later output, with at most 32 retained
frames including delivery in flight. The snapshot limit includes serialized carried extras. A
presentation accepts one delivery in flight rather than accumulating another async write queue.
Overflow clears the display queue, invalidates its generation and requests a fresh snapshot; it never
discards canonical parser bytes or withholds canonical credit. A closed receiver retains no queue.
The canonical operation queue models the existing PTY credit-controlled source; it is not a new PTY
backpressure implementation. Callbacks here are synchronous stand-ins, not proof of real IPC timing.

`terminalInput` uses the installed xterm core's synchronous `onUserInput` followed by `onData`, not a
time window after a DOM event. Real xterm `input(..., true)`, `paste` and the existing `ImeInput`
commit path are distinguished from real parser-generated status, cursor and device-attribute replies.
Identical reply bytes deliberately typed by the person remain user input. An absent provenance hook
fails closed. `TERM_INPUT_EVENT` remains useful app prior art, but is not changed or used as proof of
provenance. Tests supply only xterm's absent textarea storage for its unopened paste path; actual DOM
keys, OS IME events and the existing app's paste policy still need later integration verification.

### Fallback and verification limits

For any unsupported state, serialization failure or snapshot size overflow, refuse the move with the
returned reason and leave the same canonical terminal usable in main. Never restart its agent, clear
its screen, detach its images or synthesize a key to obtain a convenient snapshot. A partial sequence
may naturally finish on later output; any later move is a fresh capture. A slow display needs a fresh
snapshot or Return to main. No UI or translated explanation is added in this proof.

Show images defaults to on (`sessions/term/settings.ts`). 163a refused every terminal with the image add-on
attached, so no default terminal could move. Item 163i draws the finer boundary below. Do not silently switch images
off to make detachment available.

`src/windows/terminalTransfer.test.ts` is the proof. Nearby `park`, input, IME and image tests remain
the engine regression coverage. The mutation check temporarily let `delivered` grant PTY credit;
the once-per-message credit test failed, and the mutation was removed. This is not proof of Tauri
transport, hidden-window responsiveness, live PTY delivery, browser pixels or real image transfer.
Those require the later items; terminal detachment remains unavailable in this branch.

## Item 163i: the image boundary

A terminal holds a picture only once a program placed one and while the scrollback still has it. `holdsPicture`
(`sessions/term/engine-image.ts`) answers true when any of these is so:

- The image add-on keeps a decoded picture (sixel, iTerm2 inline images, Kitty pictures placed at the cursor). The add-on
  registers an end marker on the last row each picture covers and drops the picture when xterm trims that row, so storage
  reads empty again once it scrolled out. A picture fully overwritten by text is dropped only with its row, so it is still
  held until then: a refusal that was not needed, never a picture lost.
- A Kitty virtual picture (Unicode placeholders) is kept in the placeholder store. The program may print its placeholders at
  any time with no command, so a kept picture holds even before any cell shows it.
- A placeholder cell (U+10EEEE) is on either screen or in the scrollback while the overlay is on. A copy would show the glyph
  where the overlay blanked it.

Pictures off holds none: a terminal without the add-on swallows picture sequences exactly as a copy of it would. A read
that fails counts as held. Nothing here turns images off, clears a picture or sends a key.

A picture can also arrive after a move. A copy has no image add-on, so a sixel in the output frames would be swallowed
there while the canonical add-on advances its cursor, and the two screens would drift. The engine therefore tells the owner
each time a picture is placed (`PICTURE_EVENT` on the terminal's element: the add-on keeps a new picture, or a Kitty
virtual placement's command is taken). With a display connected the owner drops its generation, which needs a fresh
snapshot, and that snapshot is refused with `images`, so the terminal comes back to main. A picture is the only thing the
owner watches for once a display is up: the other states the matrix refuses at capture time (mouse tracking, a scroll
region, origin mode) are not checked again while it is, so a program that turns one on in the other window keeps its
screen but not that state's input.

## Item 163i: the owner of a session terminal

`sessions/termOwner.ts` holds everything a session terminal's program is given or told, apart from where the terminal is
shown. `sessions/terminals.ts` makes one `TermOwner` per terminal record (lazily, so a record built by hand in a test has
one) and uses it for each of these; the xterm drawn on the page is the main window's display of it, and a copy of its screen
in another window would be a second display.

| What | Where in the owner | Rule |
| --- | --- | --- |
| The program's output and its credit | `forRun(run, io).output`, `known`, `release` | Each message goes into the canonical xterm and is acknowledged once, with its UTF-8 size, in the xterm's write callback, in order, to its own run only. A replaced run's output is drawn and never acknowledged to its successor. What is parsed before the host names the program is owed and acknowledged together by `release`. A display never calls any of this. |
| Text the app draws (a notice that a program ended, an error, the modes taken back after an agent died) | `print` | Parsed like output but no credit. Every canonical write goes through the owner, so a display gets it as a frame. |
| The replies and the person's input | `watch`, `accepts`, `write`, `user` | A program takes input only while it runs and its row is not waiting to be undone (`hostId`, `closed`, `held`): one gate for the xterm's `onData`, a dropped file's path and a bot prompt the person allowed. The xterm's own replies always go. The person's bytes go from the page only while the page is `active`, and from a display only while it is. xterm's `onUserInput` tells the two apart. An xterm without it passes every byte as before and is never offered a display (`input provenance`). |
| The size | `tellSize`, `resize`, `mayFit`, `userResize` | One place tells the program a size, after a drag settles (32 ms), with the redraw nudge when xterm reflowed and came back. A display's size is applied after the messages before it and tells the program at once. The page does not fit the terminal while another display holds it. A fit that changed the size under a connected display ends that display's generation. |
| Closing | `stopProgram` | The one place a program is closed. Showing, hiding, capturing or closing a display never calls it, and the owner has no way to start a program: the sessions store asks the host, and tells the run its id. |

With no display connected, which is every terminal today, a message goes into the xterm in the tick it arrives, exactly as
before. Only `capture` and `resize` are ordered points: each waits for an empty write behind everything already given to
the xterm, runs, and meanwhile the messages after it wait in the owner's queue instead of the xterm. That is the whole of
163a's "capture between two messages", without a promise hop for every message of the program in the common case.

What this item does not do, and 163j must: move a terminal to another window; keep a terminal with a connected display from
parking in main (parking keeps no pending wrap, which the display may still have); mark a row used from a display's input
(the `input` hook is there for it); decide what a display does when a program enters a state the matrix refuses after it
connected; explain a refusal in words. Item 163j, below, does each.

## Item 163j: a session terminal in the second window

A session terminal can be carried to the fixed second window and taken back, with its program untouched. It is **not enabled for a
person**: nothing in the app calls it, and the entry that does (a row's menu, the palette) and shows the person the words below is
163n's. `ownerTerminalMover()` (`windows/owner.ts`) is the one handle: `show(sessionId)` and `back()`. (Since 163n the entry is a
terminal's own menu, Open in its own window, and the key the person sets, through `windows/openInWindow.ts`, which says the words in
the main window; both wait on a switch that is off by default, Settings › Under the hood › Developer.)

### The pieces

| File | Where | What it is |
| --- | --- | --- |
| `windows/terminalMove.ts` | main | The display state machine `main -> opening -> secondary -> returning -> main` for one terminal. It asks the owner whether the screen can be copied at all (`capture`) before any window exists, so a terminal that cannot move makes no window and comes back with its reason in the person's words. Then it makes the window (`windows_open_secondary`, through main's display shell, item 163g's `windows/displayShell.ts`, since train 18) and binds. One second window shows one terminal: another is sent back first. Since train 18 a terminal that goes back gives its window back too (`windows_close_secondary`: revoked and closed), and a window its own Return left open, saying the terminal is back, is given back before the next is made, since the shell registers one at a time; a window the shell holds for anything else (a lane) is never closed from here. |
| `windows/terminalBinding.ts` | main | The carrier. It publishes the owner's screen and then each run of output, and carries out what the window asks, through the owner and nothing else. It ends the display for any reason with `finish`. |
| `windows/terminalWire.ts` | both | A message (frames, a state, an end) as JSON, UTF-8 and base64, cut into pages of the protocol's `terminal` view, and the window's reassembly of them. It imports nothing of either end. |
| `windows/terminalDisplay.ts` | window | The display's logic, with no DOM: takes in pages, drives the passive terminal, gates the person's keys, pastes and size, sends receipts. |
| `windows/terminalPresentation.ts` | window | The passive xterm of 163a, now free of the owner (so the window can reach it). A snapshot is parsed into a new terminal and shown only once whole. |
| `windows/terminalSurface.ts`, `TerminalView.tsx`, `terminalPage.tsx` | window | The page's own terminal (the main window's options, input method and multi-line paste confirm), its one button, and the words over the last screen. Loaded only for a terminal window (`secondary.ts`). Until the display has the first screen it draws 163f's minimal screens (`WaitScreen` in `SecondaryView.tsx`), never 163g's lane view. |
| `windows/terminalWords.ts`, `sessions/term/capture-reasons.ts` | both | The refusal reasons, in one list, and the person's words for each (`second.why*`, `second.termWontMove`), in four languages. |

The owner (`sessions/termOwner.ts`) gains `subscribe` (a wake-up when a frame waits, the screen ended, or the display was taken back),
`peek` (a run of frames without removing them), `size`, `gone`, and a hold on parking while a display is connected. Nothing else of it
changed, and the owner still has no way to start a program.

### How a screen and its output travel

The shell holds one snapshot at a time and limits each (`types.ts` `LIMITS`: 256 KiB a snapshot, 32 KiB a terminal page, 16 MiB a
view), while a screen can be several MiB. So a message is paged and each page is published as its own snapshot, **stop and wait**:
the next page goes out only after the window's `terminal-delivered` for the one in the slot, an intent whose `seen.sequence` names the
page it took in (a receipt for any other page is refused, `stale_sequence`). A screen goes first, alone; then each run of output
(up to 16 KiB of program bytes a message, which stay bytes: base64, not text); then, once the owner agrees nothing waits (`ready`),
a `state` saying the window holds the keys. The owner drops a frame only when the whole message that carried it was taken in, so a
slow window holds no more than the owner's own bounds (64 KiB, 32 frames) and past them is sent a fresh screen. The window decodes
nothing on trust (`decode`): a page out of order, or a message it does not write, makes it ask for the terminal back and say so.

A terminal's intents name their stream, not a screen: `terminal-input` and `terminal-resize` carry the owner's `generation` and
are **not refused for an older screen sequence** (a lane's are). The program prints while the person types, so a key made against the
last screen would otherwise be refused as stale almost every time the program echoes it. Only a sequence from the future is still a
gap. The owner decides the rest: `user` and `userResize` refuse a display that is not the active one and a generation that has moved
on. The same rule is in `windows.rs` `Intent::start` and in `protocol.ts` `startRefusal`, with a test in each.

### Rules, and where each is enforced

| Rule | Enforced in | Tested in |
| --- | --- | --- |
| The display only shows: no ack, no reply to a query, no start, no close, no signal, no link opened | The window's files import no host and no owner (`windows/secondary.test.ts` reads the import graph); the passive terminal's replies are never forwarded (`terminalInput`, and stdin off while a screen is parsed); a hyperlink's click does nothing (`terminalSurface.ts`) | `terminalWindow.test.ts` (one answer to each query, one ack per message), `terminalDisplay.test.ts`, `terminalSurface.test.ts` |
| One writer | The owner's `user` (the page's keys refused while the window holds them, a stale generation refused), the binding (the window's keys only through `user`), the window (no key before the owner says so, none on a screen it has not been told it holds, none once the program ended) | `termOwner.test.ts`, `terminalWindow.test.ts`, `terminalDisplay.test.ts`, mutants W1 to W14 |
| One resize authority | `userResize` and the owner's `mayFit`; the window asks once per screen for the size its box can hold | the same, `second-terminal.spec.ts` |
| The paste gate | The window reuses the main window's multi-line paste confirm (`paste-guard.ts`) and xterm's own bracketing; every paste is a `terminal-input` through the one writer gate, and a paste from the page is refused while the window holds the keys | `second-terminal.spec.ts` (confirm, cancel, one marked paste), `terminalWindow.test.ts` (a 6,000 line paste arrives whole, in order, bracketed once) |
| A state that cannot move is told in words, and the terminal stays | `terminalMove.show` returns `{ ok: false, reason, words }` with no window made; the window shows the same words if the owner later ends it for one (a picture placed while shown) | `terminalMove.test.ts` (every reason the owner has, four languages) |
| Nothing is started, nothing is closed by a display coming or going | `finish` only gives the keys and the size back; `stopProgram` is the sessions store's alone | every end case in `terminalWindow.test.ts` counts `closes`; mutants C1 to C8 |
| A terminal with a connected display is not parked in main | `keepLive` in `term/engine.ts`, set when the owner copies its screen and released when the display goes | `term-park.spec.ts` |

### Closing, crashing, hanging and ending

| What happens | What the owner does | What the person sees |
| --- | --- | --- |
| The window asks for the terminal back (its button, or a failure it detected) | `finish("returned")`: keys and size are main's | The window says it is back, and has no button |
| The window is closed or crashes | The shell revokes it; the next page main publishes is refused, which the keepalive (every 2 s) brings about within seconds: `finish("lost")` after three refusals | Nothing in the window; the terminal is main's again |
| The window is hung (nothing it was sent is taken in) | The page in the slot is not acknowledged for 30 s: `finish("lost")` | As above |
| The program ends while shown | The owner draws the app's line, the window gets it as output and a state with `input: false` | The final screen, and "This program has ended" |
| The row is closed | The store closes the program (once) and disposes the owner: `finish("removed")` | The window says the terminal was closed |
| A picture is placed while shown | `pictureAdded` ends the screen; a fresh copy is refused (`images`): `finish("refused", "images")` | The terminal is main's again, and the window says why |

### What was not checked, and what is left

Everything above ran over the fake shell with real xterms, and in Chromium against a stood-in shell. Not run: a real second window
(creation, the delivery order of the shell's hints between two webviews, how fast one page per snapshot goes through the real IPC,
focus on open, an input method typed in the window), a screen of several MiB, sustained output at a display that cannot keep up
(it is sent a fresh screen again and again, and never becomes the one that types while output outruns it), and main hidden.
Those are 163n's list. Not built: main's "Open in other window" placeholder for a session terminal (while shown, it stays drawn in main
and its keys are refused; a panel pane's slot has one since 163k, below), and the font, find and macOS line-editing keys in the window
(they write settings or reach other owners). Closing the window when the terminal goes back is built (train 18, in the table above). A
copy never sends the terminal's own reports (a focus report, a cursor position): those are the owner's terminal's.

## Item 163k: a bottom-panel pane in the second window

A pane of the bottom panel is carried by the same mover, binding and display as a session terminal: nothing in the window or on the wire
knows which of the two it shows. What changed is who owns the pane's shell and how the pane is named. Like 163j's it is **not enabled for
a person**: only tests and specs call `ownerTerminalMover()`, and the entry that does is 163n's (the same terminal menu entry and key,
behind the same switch, off by default). No terminal backend is new, and the shell
(`windows.rs`) already took a `panel-pane` target; it gained one test.

| What | Where | Rule |
| --- | --- | --- |
| The pane's shell has an owner | `terminal/terms.ts`: `PanelTerm` is an `OwnedTerm` and has a `TermOwner` | The pane's output and its credit (`forRun`, once, after the parse, to its own run), the page's keys and the terminal's replies (`watch`), the size told to the shell (`tellSize`), what the app prints in it (`print`) and the one place its shell is closed (`disposeTerm`, `stopProgram`) are the owner's, as a TERMINALS terminal's are since 163i. The shell still runs in the app and is never the terminal helper's (153f), so a pane that moves stays the app's. |
| A pane is named by its tab and its id | `windows/types.ts` `TerminalTarget`; `terminal/state.ts` `paneIn`; `terminal/terms.ts` `paneOwner` | A target is `{ kind: "session-terminal", sessionId }` or `{ kind: "panel-pane", tabId, paneId }`, compared by kind first (`sameTarget`). A tab's key and a pane's id are counted apart and overlap as numbers (a restored tab's one pane has the tab's key; a split adds a pane no tab has the number of), and a session's id is a string, so `paneOwner` finds a pane only in the tab that holds it, and a session `"1"`, the panel's pane 1 and tab 3's pane 3 are four different terminals. |
| The mover takes either | `windows/terminalMove.ts`: `show(target)`, `shown()`, `MoveDeps.owner(target)`; `windows/owner.ts` `terminalOwnerOf` | One machine, as 163j wrote it. The owner a target names is read by its kind (a session's from the sessions store, a pane's from the panel) and never the other's. `terminalBinding.ts` and `secondary.ts` take either kind of terminal and refuse only a lane's. |
| The slot is a placeholder while the pane is away | `terminal/state.ts` `TermPane.away`, `setPaneAway`; `Panel.tsx` `PanePlaceholder`; `windows/panePlacement.ts` | The pane stays in its tab's layout, so every split, close, swap and zoom around it treats its slot as the pane's, and `PaneBody` draws a placeholder (with a button that asks the mover to bring it back) where the terminal was. The placeholder follows the mover and never leads it: it is up only while the terminal is in the window (`secondary`), not while it is copied or the window made (a terminal that cannot move changes nothing in the panel), and not once it is coming back. A short slot shows the title and the button alone, and a taller one the note too (a pane can be 120 px wide and four rows tall); the block is centred while it fits and starts at the top when it does not. One pane at most, as there is one window; not kept across a restart. |
| Coming back starts no shell | `terminal/terms.ts` `attachTerm`; `Panel.tsx` `PaneBody` | The panel keeps a pane's terminal for the page's life. A pane that returns is mounted into its box again (the effect depends on `away`), which is `attachTerm` with a terminal that exists: no new xterm, no `shell_start`, and its screen is the one it had. |
| A window going never closes a shell | `termOwner.ts` (163j), `terms.ts` `disposeTerm` | The display's end, for any reason, is the binding's `finish`: the keys and the size go back. The only `close` of a pane's shell is its own close (its tab, its x, its shell ended), once. |

Two small things follow from giving the panel an owner, and change what a panel pane does on its own: a size the panel became while its
shell was starting is sent once the shell has an id (it was dropped before), and a size that xterm reflowed and came back to is told
with the redraw nudge a TERMINALS terminal gets. A pane the person typed in, in the window, counts as typed, so a shell that exits there
with an error closes its pane, as one that exited here does. A file dropped on the pane (or on its placeholder) is typed into its shell
whichever window holds the keys, as 163j decided for a session terminal.

Tests: `windows/terminalPane.test.ts` runs the panel's real `terms.ts` over a real unopened xterm and a fake shell host, with the real
mover, binding and display, and counts the host's `start` and `close` in each case; `terminal/state.test.ts` (the slot, and a pane found
only in its tab), `windows/terminalMove.test.ts` and `ownerTerminal.test.ts` (typed targets, the owner by kind, the placeholder wired to
the real mover), `windows/panePlacement.test.ts`, `e2e/panel-away.spec.ts` (the panel in Chromium: the placeholder in the slot, the real
mover over the panel, a pane closed while away) and a `windows.rs` test (the shell holds a pane, a session and another tab's pane of the
same number apart). What is not checked is 163j's list, and a real window: that is 163n's.
