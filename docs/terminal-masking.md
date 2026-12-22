# Masking keys in a terminal's output (design, item 205a)

Item 205 moved masking into the core and found that a terminal's output cannot be masked as a plain filter on the
daemon's byte stream (`docs/decisions/205-mask-in-rust.md`, the row of 3 Dec on terminal output). This is the design
that row sketches, written out so it can be built in rows of its own (listed at the end). Nothing here changes the
stream yet.

## What has to hold

1. **Only ever hide more.** A key the shared patterns find in a line of text (`mask.rs`, held to
   `packages/mask-secrets/test/secrets.cases.json`) never reaches the page, the history ring or a replay. Where the
   masker cannot be sure, it hides.
2. **The screen stays right.** Every control sequence (CSI, OSC, DCS, a lone ESC) passes through whole, in order, with
   its bytes unchanged. A mask never takes a sequence's terminator, so the emulator never stays in the wrong state.
3. **Columns stay where they were.** Full-screen programs, progress bars and the shell's own line editor place text by
   column, so a masked key takes as many cells as the key did.
4. **Typing stays fast.** An echoed keystroke is not held back.
5. **The flow control counts what was sent.** `FLOW_HIGH`, `FLOW_LOW` and the ack the page sends count the bytes the page
   received, which are the masked bytes.

## Where it runs

In the daemon, in `Terminal::output` (`term_daemon/terminals.rs`), before `self.ring.push` and before the delivery. Each
terminal owns a `StreamMasker`; a pipe lane's stderr has a second one. Because masking happens before the ring:

- the history ring (`TERMINAL_HISTORY`, 512 KiB) holds only the masked stream, so a replay after a reconnect, a second
  window or a handover replays masked text;
- `unacked` already adds `bytes.len()` of what is delivered, so acks count the masked bytes with no change to the
  accounting, which a test pins;
- a handover (`term_daemon/handover.rs`) first flushes the masker (masked, as at a timeout below), so no held text is
  lost and none crosses unmasked.

Lanes (`SessionKind::Lane`) are agents' processes whose output the core itself parses. They keep the masking the core
does where their text leaves for the page, and are not masked in the daemon, so no agent's structured output is changed
under its parser.

## The text view

The masker runs its own `ControlSequenceScanner` (`term_daemon/scanner.rs`) over the bytes and splits them into:

- **text**: bytes read in the Ground state, printable characters, tabs, `\r` and `\n`;
- **transparent controls**: SGR (`CSI ... m`, colours and weights) and OSC 8 hyperlinks, which colour or link text inside a
  line without moving the cursor;
- **breaking controls**: every other sequence (cursor moves, erases, scrolling, mode changes, the alternate screen's
  1049), and the C0 controls but tab, `\r` and `\n`.

The current line's text, with transparent controls set aside by position, is what the patterns read, line by line as
`mask_command` reads a command (no value spans a line, nothing is joined across a break). A breaking control ends the
text being read: what is before it is masked and sent, then the control passes. So a key coloured part way through is
still one key to the masker, and a cursor move between two halves of a key is no part of either.

## The mask

Each character of a masked key becomes `•` once per cell it took (two for a wide character, `unicode-width` as the
emulator counts). The transparent controls that stood inside the key are sent after the mask, in their order, so colours
after it are as they were. This shows a key's length, which `••••` in text does not; the length is far less than the key,
and a fixed four-cell mask would move every column after it.

`mask.rs` gains `mask_spans(text) -> Vec<Range<usize>>`, the byte ranges `mask_secrets` would replace, built from the
same passes; its test holds that replacing each span with the mask is `mask_secrets` exactly, on the shared table and the
differential corpus, so the terminal masks exactly what every other surface masks.

## Holding back

A key can arrive split across reads. The daemon reads up to `COALESCE_BYTES` (64 KiB) within `COALESCE_WINDOW` (4 ms), and
macOS hands a terminal's output over about 1 KiB a read, so a key a program writes at once nearly always lands in one
batch. The masker holds back only the end of a batch's current line, and only while it could still be part of a key:

- the line is unended and its last run is token-shaped (letters, digits, `_`, `-`, `+`, `/`, `=`, and since 205b `.`
  and `:`) or follows a secret's name and `=` or `:`;
- the held text is at most 512 bytes and is held at most 8 ms past the batch that brought it, then flushed.

A flush masks what is held as it stands, and in addition masks a trailing run that starts with a known prefix
(`secrets.json` `prefixes`, `whole`) or follows a secret's name, however short, since its end may still be on its way: at a
flush the masker hides more, never less. An echoed keystroke at a prompt is a one-byte batch whose run is usually not a
key's, so it is sent at once; one that extends a token-shaped run waits at most 8 ms.

A private key block is masked as it streams rather than held: once a line holds a `BEGIN ... PRIVATE KEY` header, each
following line that is base64, a PEM header or blank, with spaces or tabs before or after its words (most PEM readers
ignore blanks at a line's end), is masked as soon as it ends, up to the END line or the first other line, so a block of
kilobytes needs no holdback of kilobytes.

## The alternate screen

Full-screen programs (an editor, a pager, `htop`) paint the alternate screen by cursor address, so a key on it can be
painted in pieces in any order, which the text view does not see whole. Masking it needs a shadow of the screen: a
terminal emulator in the daemon, fed the same stream, whose cells are read after each batch; a key found across cells
on a row is masked by writing `•` over those cells (a cursor move, the mask, the cursor put back) after the program's own
bytes. That is its own row, after a check of the emulator crates in the registry (licence, size, speed).

As built (item 205d, `term_daemon/mask_screen.rs`, `docs/decisions/205d-alt-screen-mask.md`), the page is not given the
program's bytes and a mask written over them, since those bytes would still carry the key to the page, the ring, a replay
and a handover. Instead, while a program is on the alternate screen (modes 47, 1047 and 1049, as the shadow sees them):

- the shadow (doy's vt100) is fed every byte, and nothing the program draws is handed on as it wrote it (on the normal
  screen it is given only private modes and resets, so it sees the switch without drawing a shell's output);
- 8 ms (the hold) after the first read that changed the screen, each row is read as a line is (the patterns, and the
  made-up continuations a flush reads, at the end of every run of a key's characters), every key's cells are written as
  `•` in the key's colours in a copy of the shadow, and the page is handed the escape codes that turn the masked screen it
  has into this one (vt100's `contents_diff`; the whole screen after entering it or a resize);
- the controls that draw nothing (modes, queries, the keypad, titles) follow the drawing as the program wrote them, and
  every other sequence is drawn by the render or dropped;
- leaving the alternate screen draws it first, hands on the switch, and the stream masker reads on from there;
- a handover's successor rebuilds its shadow from the ring, which holds only masked bytes, so nothing unmasked crosses;
  origin mode and the scroll region, which the page is never given, travel as the manifest session's `drawing` field;
- a run of a key's characters drawn straight after masked cells is masked as the rest of the key they stand for, and a
  row ending in masked cells is read with a next row that starts with a key's character (item 205f): a successor's
  shadow holds a head drawn before the handover as cells, so its tail drawn after is masked;
- a handover inside a control sequence carries where the scanner stood (the manifest session's `scanning`: the state,
  and a CSI's or an escape's parameters, never an OSC's or a device string's payload), so the successor reads the rest
  of that sequence as the reader does, for both a terminal's output (item 205f) and a running lane's stderr (item 205g);
- the shadows' cells of all live terminals together are bounded at 2 Mi cells (about 256 MiB at the worst), which Open,
  resize and adoption check, beside each terminal's own 1 Mi.

A key drawn in one read, split across reads, or a character at a time in any order within one hold is never handed on;
a key's head is masked whenever it is drawn, and a tail drawn after a handover beside its masked head is masked. A tail
drawn more than a hold before its head shows, as no single screen can tell it from text (closing it means masking text
that only looks like a key's tail, a call left to the owner in item 205f's pull request). On the alternate screen a
hyperlink is not a link, and blink and strike-through are not drawn, since vt100 keeps none of them; underline, bold,
dim, italic, inverse and colours are.

## A key printed on purpose

`cat .env` prints keys the person asked to see. Masking them always is the safe default, and the person still has the
file. A way to show them once, in this terminal, would be an approval that names the terminal and how long, through
`packages/approval-core`. Whether to offer it is the owner's call; this design masks always.

## Speed

From item 205: the core's masker masks about 150 MiB/s at opt-level 3, 0.40 to 0.47 ms for a full 64 KiB batch, 10 to
12% of the window, and only text in the Ground state is read. The scanner is already run once per batch for the modes
(`term_daemon/modes.rs`); the masker runs a second.

## Tests the rows must carry

- Controls pass through byte for byte: strip the text from the input and from the output, and the two are equal, for
  generated streams of text, keys and every kind of sequence.
- A key from each family of the shared table, split at every byte across two batches, and coloured at every position, is
  never in the output.
- Columns: the output's text, with each mask as its cells, has every line the width of the input's.
- A keystroke that is no key is sent in the batch that brought it.
- The ring and a replay hold the masked stream; acks count masked bytes; a handover flushes first.
- Mutants as `check-mask-mutations.py` does: the masker skipped, a transparent control treated as breaking, the flush
  narrowed.

## Rows

- **205b. The stream masker, alone.** `term_daemon/mask_stream.rs`: the text view over the scanner, `mask_spans` in
  `mask.rs` with its equality test, the cell-width mask, the holdback and flush, the streaming key block; the tests
  above that need no daemon. Opus. Built (6 Dec 2026, `docs/decisions/205b-stream-masker.md`): `StreamMasker` with
  `feed(bytes, now)`, `poll(now)`, `deadline()` and `flush()`, not yet called by the daemon. Where it differs from the
  text above: the held run also takes `.` and `:` (a JSON web token's dots, a Telegram token's colon); what is held and
  what a flush masks are found by reading the line again with made-up continuations rather than from a list of
  prefixes and names, so every pattern the table has is covered; a breaking control flushes the text before it as a
  time out does; a sequence or a character cut by a read's end is held with the text before it. Its mutants are in
  `check-mask-mutations.py`.
- **205c. Into the daemon.** `Terminal::output` and the stderr reader mask through it; the ring, replay, ack and
  handover tests; the page's note that the alternate screen is not masked yet. Sonnet, after 205b. Built (6 Dec 2026, `docs/decisions/205c-masker-in-daemon.md`): only a terminal session is masked in the daemon, a pipe lane's stderr has a masker of its own and its stdout none; held text is released by `tick`, before an exit and by `Terminals::flush_held` before a handover; the page shows `termpanel.altNotMasked` while a terminal is on the alternate screen.
- **205d. The alternate screen by cell.** A shadow emulator (a registry check first), cells masked after each batch.
  Opus, after 205c. Built (6 Dec 2026, `docs/decisions/205d-alt-screen-mask.md`): `ScreenMasker` wraps the stream masker
  and draws the alternate screen from a masked vt100 shadow (see "The alternate screen"); the page's note
  `termpanel.altNotMasked` is gone; the daemon wakes at a held output's deadline; three mutants in
  `check-mask-mutations.py`.
- **205f. What 205c and 205d left.** Built (7 Dec 2026, `docs/decisions/205f-leftovers.md`): a tail drawn after a
  handover beside its masked head is masked; the scanner's place inside a control sequence crosses a handover with no
  text (205c's question); three mutants in `check-mask-mutations.py`. Left: a tail drawn more than a hold before its
  head (the owner's call on masking text that only looks like a key), hyperlinks, blink and strike-through on the
  alternate screen (vt100 keeps none of them), the optimised build's speed, and a try with vim, less and htop.
- **205g. Lane stderr scanner across handover.** Built (23 Dec 2026, `docs/decisions/205g-stderr-scanner-handover.md`):
  a running lane's stderr `StreamMasker` now carries its scanner state in the same optional `ManifestSession.scanning`
  field (with no text and no OSC/string payload, sanitized to `valid_scanning` and omitted in text or once exited),
  restores it in `Terminals::adopt`, strips unfinished trailing control sequences when resuming line continuation from
  the masked ring, preserves an open masked value across a resumed OSC terminator, and adds three mutants to
  `check-mask-mutations.py`. The >8 ms tail rule stays with the owner.
- **205e. Showing keys on purpose.** Only if the owner wants it: an approval that shows one terminal's keys for a time.
