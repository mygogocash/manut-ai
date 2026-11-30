# Terminal display transfer

## Item 163a: supported-state proof

`apps/desktop/src/windows/terminalTransfer.ts` is an in-memory transport stand-in. It is not connected to
the app, a Tauri window, a daemon or a real PTY. It keeps one canonical, unopened xterm alive and feeds
it through `sessions/term/engine.ts:feed`. A presentation xterm receives copied screen/output frames.
Neither capture, refusal nor return creates, restarts or closes a program, or sends repaint keys.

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

Only canonical processing calls the credit callback, once per PTY message with its UTF-8 byte count,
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
