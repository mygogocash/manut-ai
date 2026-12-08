//! The terminal's masker for both screens (item 205d, `docs/terminal-masking.md`, "The alternate screen").
//!
//! On the normal screen a terminal's output is a stream of lines, and [`StreamMasker`] masks it as it passes. A
//! full-screen program (an editor, a pager, `htop`) paints the alternate screen by cursor address instead, so a key on it
//! can be drawn in pieces, in any order and over several reads, and no stretch of the bytes holds it whole. So while the
//! program is on the alternate screen its drawing never reaches the page: the daemon keeps a shadow of the screen (doy's
//! vt100), feeds it every byte, and the page is drawn from that shadow with every key's cells written as `•`, through
//! the escape codes vt100 writes to turn the screen the page has into the masked one (`contents_diff`). Only the
//! controls that draw nothing (a mode the page must know, a query the page answers, a title) are handed on as the
//! program wrote them, after the drawing.
//!
//! A row's keys are found as the stream masker finds a line's: the shared patterns (`mask::mask_spans`) and, at the end
//! of each run of a key's characters, the same made-up continuations a flush reads (`mask_stream::probed`), so the head
//! of a key whose tail is not drawn yet is masked too. The tail drawn before its head is the one order a single screen
//! cannot tell from ordinary text, so the drawing is held [`HOLD_TIME`] after the read that changed the screen and the
//! screen read then, as the stream masker holds a line's end: a key drawn within one hold in any order is masked whole.
use std::collections::{HashMap, HashSet};
use std::fmt::Write as _;
use std::num::NonZeroU16;
use std::ops::Range;
use std::time::Instant;

use super::mask_stream::{self, StreamMasker, HOLD_TIME};
use super::records::{self, Drawing, Size};
use super::scanner::{ControlSequence, ControlSequenceScanner, ScannerSnapshot, State};
use crate::mask;

/// The most drawing-free controls kept for the next render before it is drawn at once, so a program that only sends
/// titles or queries cannot grow the daemon's memory.
const CONTROLS_MAX: usize = 64 * 1024;

/// The most bytes of one unfinished control sequence kept. An OSC with no end must not grow the daemon's memory, so past
/// this the rest is skipped up to its terminator and the sequence is dropped.
const RUN_MAX: usize = 64 * 1024;

/// The most bytes of one unfinished inline image kept: the page's image add-on takes a sequence up to 8 MiB, and an image
/// the page can show must reach it. An image draws nothing in the shadow and holds no key's text, so it is queued as a
/// control like a title, with the larger bound only for the sequences that open as an image protocol.
const IMAGE_RUN_MAX: usize = 8 * 1024 * 1024;

/// The most rows' masks kept by their text. A screen that scrolls shows again rows it showed a moment ago, so each is read
/// by the patterns once.
const ROWS_KEPT: usize = 2048;

/// How many of a row's last quotes are each tried as the one that opens an unfinished quoted value.
const QUOTES_PROBED: usize = 8;

/// Private modes the page is not handed while on the alternate screen, because the shadow draws their effect itself:
/// origin mode, wrapping, the cursor shown (its diff carries that), the screens themselves and saving the cursor.
const DRAWING_MODES: [&str; 7] = ["6", "7", "25", "47", "1047", "1048", "1049"];

/// A text read from the screen, with the offset, row, column and width of each cell in it.
type RowText = (String, Vec<(usize, u16, u16, bool)>);

pub struct ScreenMasker {
    stream: StreamMasker,
    /// Reads the bytes for where each control sequence ends, so a switch of screens is found at its byte.
    scanner: ControlSequenceScanner,
    run: Vec<u8>,
    /// Whether the sequence being read passed [`RUN_MAX`] and is being skipped to its end.
    overflow: bool,
    /// Whether the sequence being read opens as an inline image, read once when it reaches [`RUN_MAX`] (its opening bytes
    /// no longer change), so a long payload is not classified again for each of its bytes.
    image: bool,
    events: Vec<ControlSequence>,
    /// A UTF-8 character begun in text and not yet ended.
    ch: Vec<u8>,
    /// The program's screen as it drew it, unmasked. It never leaves this struct.
    shadow: vt100::Parser,
    /// Bytes for the shadow not yet given to it.
    input: Vec<u8>,
    /// Whether G0 and G1 hold DEC's line-drawing set, and whether G1 is shifted in. vt100 has no character sets, so text
    /// in that set is given to the shadow as the box characters the page would show.
    graphics: [bool; 2],
    shifted: bool,
    /// The character sets as they stood when the program entered the alternate screen, which mode 1049 puts back on leaving.
    entry_sets: ([bool; 2], bool),
    /// Whether the program is on the alternate screen, as the shadow sees it.
    alt: bool,
    /// The masked screen the page has now; none when the page must be drawn whole (the screen was entered or resized).
    sent: Option<vt100::Screen>,
    /// Drawing-free controls waiting to follow the next render.
    controls: Vec<u8>,
    dirty: bool,
    since: Option<Instant>,
    /// What the shadow holds that its cells and the ring do not: origin mode and the scroll region, mirrored from the
    /// controls it was given, because vt100 keeps them private. Carried across a handover by [`Self::drawing`].
    drawing: Drawing,
    /// The margins the shadow had before each change of them still waiting in `input`, with the offset in `input` where
    /// the change takes effect, so the pre-scroll read of a byte uses the region the shadow has at that byte.
    margin_marks: Vec<(usize, Option<(u16, u16)>)>,
    rows: HashMap<String, Vec<Range<usize>>>,
    /// The texts of the rows the last scan read as a private key's body. When the header scrolls off the top, the body
    /// rows left on screen are still a body: a row stays one while its text is in this set and is base64 as before.
    bodies: HashSet<String>,
    /// Whether the last read of the screen found a key block's header or body on it. While one is on the screen, the
    /// program's bytes are given to the shadow in steps that read the screen first wherever it could scroll or change.
    watching: bool,
    /// The last two bytes the shadow was given, so a run of dashes split across two batches is found.
    tail: Vec<u8>,
}

impl ScreenMasker {
    pub fn new(size: Size) -> Self {
        let (rows, cols) = dims(size);
        ScreenMasker {
            stream: StreamMasker::new(),
            scanner: ControlSequenceScanner::default(),
            run: Vec::new(),
            overflow: false,
            image: false,
            events: Vec::new(),
            ch: Vec::new(),
            shadow: vt100::Parser::new(rows, cols, 0),
            input: Vec::new(),
            graphics: [false; 2],
            shifted: false,
            entry_sets: ([false; 2], false),
            alt: false,
            sent: None,
            controls: Vec::new(),
            dirty: false,
            since: None,
            drawing: Drawing::default(),
            margin_marks: Vec::new(),
            rows: HashMap::new(),
            bodies: HashSet::new(),
            watching: false,
            tail: Vec::new(),
        }
    }

    /// A masker for a terminal adopted in a handover, from its ring's replay: the bytes the page was handed, which are
    /// already masked, so the shadow starts as the screen the page shows and nothing unmasked crosses the handover. When
    /// the switch to the alternate screen has left the ring, `alternate` (the ring's own record of its modes) says so. The
    /// ring cannot hold what the page is never given (origin mode, the scroll region), so the predecessor's `drawing`
    /// puts them back.
    pub fn resumed(size: Size, replay: &[u8], alternate: bool, drawing: Option<Drawing>) -> Self {
        let mut m = Self::new(size);
        m.stream = StreamMasker::resumed(replay);
        // The replay is read as the live bytes were: mode 1047 is the 47 vt100 knows, with its clearing on leaving.
        let replay = shadow_replay(replay);
        m.shadow.process(&replay);
        if alternate && !m.shadow.screen().alternate_screen() {
            let (rows, cols) = dims(size);
            m.shadow = vt100::Parser::new(rows, cols, 0);
            m.shadow.process(b"\x1b[?1049h");
            m.shadow.process(&replay);
        } else if !alternate && m.shadow.screen().alternate_screen() {
            // The ring says the program left the alternate screen, so the shell's output belongs to the stream masker.
            let (rows, cols) = dims(size);
            m.shadow = vt100::Parser::new(rows, cols, 0);
        }
        m.alt = m.shadow.screen().alternate_screen();
        if m.alt {
            if let Some(d) = drawing {
                m.restore_drawing(d, size);
            }
            m.sent = Some(m.shadow.screen().clone());
        }
        m
    }

    /// Origin mode and the margins back in the shadow. Each moves the cursor home, so the cursor is put back after them,
    /// as an address relative to the margins when origin mode is on.
    fn restore_drawing(&mut self, d: Drawing, size: Size) {
        let (row, col) = self.shadow.screen().cursor_position();
        let rows = size.rows.max(1);
        let margins = d.margins.map(|(t, b)| (t.max(1), b.min(rows))).filter(|(t, b)| t < b);
        if let Some((t, b)) = margins {
            self.shadow.process(format!("\x1b[{t};{b}r").as_bytes());
        }
        if d.origin {
            self.shadow.process(b"\x1b[?6h");
        }
        let top = if d.origin { margins.map_or(0, |(t, _)| t - 1) } else { 0 };
        self.shadow.process(format!("\x1b[{};{}H", row.saturating_sub(top) + 1, col + 1).as_bytes());
        self.drawing = Drawing { origin: d.origin, margins };
    }

    /// Where the program's bytes stand inside a control sequence, for a handover (item 205f); none in text. Only a CSI's
    /// or an escape's parameters go with it, which hold no text; an OSC's or a device string's payload (a title, the
    /// clipboard) stays here, and the successor drops the rest of that sequence. A character half read is not carried:
    /// neither masker hands its start on, so the page never had it.
    pub fn scanning(&self) -> Option<ScannerSnapshot> {
        let s = self.scanner.snapshot();
        let sequence = match s.state {
            State::Ground => return None,
            State::Csi | State::Escape if !self.overflow => s.sequence,
            _ => None,
        };
        Some(ScannerSnapshot { state: s.state, sequence, utf8_remaining: 0, utf8_lead: 0 })
    }

    /// The predecessor's place inside a control sequence put back (item 205f), after [`Self::resumed`], so the rest of the
    /// sequence is read as the rest of it, as the page reads it. On the normal screen the predecessor's flush handed the
    /// sequence's start to the page, so the stream masker passes its rest on as it comes. On the alternate screen the start
    /// never left the predecessor, so a CSI or an escape is rebuilt from its parameters and handed on whole when it ends
    /// (or not at all, as any sequence that draws), and the rest of an OSC or a device string, whose payload did not
    /// travel, is skipped to its end and dropped. A state that is not [`records::valid_scanning`] is ignored, and the
    /// masker reads on from text, as before this item.
    pub fn resume_scanning(&mut self, s: ScannerSnapshot) {
        if !records::valid_scanning(&s) {
            return;
        }
        self.scanner.restore(s.clone());
        match (s.state, s.sequence.as_deref()) {
            (State::Csi, Some(seq)) => self.run = [b"\x1b[", seq.as_bytes()].concat(),
            (State::Escape, Some(seq)) => self.run = [b"\x1b", seq.as_bytes()].concat(),
            _ => self.overflow = true,
        }
        if !self.alt {
            self.stream.resume_scanning(s);
        }
    }

    /// What the shadow holds beyond its cells, for a handover; none while it is the default or the program is on the
    /// normal screen.
    pub fn drawing(&self) -> Option<Drawing> {
        (self.alt && self.drawing != Drawing::default()).then_some(self.drawing)
    }

    /// Origin mode and the scroll region as the controls just given to the shadow leave them, as vt100 reads them.
    fn note_drawing(&mut self, events: &[ControlSequence]) {
        let rows = self.shadow.screen().size().0.get();
        let at = self.input.len();
        for e in events {
            match e {
                ControlSequence::Csi(s, f @ (b'h' | b'l')) if s.starts_with('?') && params(s).any(|p| p == "6") => {
                    self.drawing.origin = *f == b'h';
                }
                ControlSequence::Csi(s, b'r') if s.chars().all(|c| c.is_ascii_digit() || c == ';') => {
                    let mut it = s.split(';').map(|p| p.parse::<u16>().ok().filter(|n| *n != 0));
                    let top = it.next().flatten().unwrap_or(1);
                    let bottom = it.next().flatten().unwrap_or(rows).min(rows);
                    self.margin_marks.push((at, self.drawing.margins));
                    self.drawing.margins = (top < bottom).then_some((top, bottom));
                }
                ControlSequence::Escape(i, b'c') if i.is_empty() => self.drawing = Drawing::default(),
                _ => {}
            }
        }
    }

    /// The terminal was given a new size: the shadow takes it, and the next render draws the page whole.
    /// A program that does not redraw after it must still get the page its new size, so on the alternate screen the
    /// resize starts the hold like a read does, and [`Self::deadline`] reports the render.
    pub fn resize(&mut self, size: Size, now: Instant) {
        let (rows, cols) = dims(size);
        self.process();
        // xterm, and vt100, reset the scroll region when the size changes, but not origin mode.
        if self.shadow.screen().size() != (rows, cols) {
            self.drawing.margins = None;
        }
        self.shadow.set_size(rows, cols);
        self.sent = None;
        self.dirty |= self.alt;
        if self.alt {
            self.since.get_or_insert(now);
        }
    }

    /// One batch of output, read at `now`: what may be handed on now. On the normal screen it is the stream masker's; on
    /// the alternate screen nothing of the program's drawing is, and the render follows at [`Self::deadline`].
    pub fn feed(&mut self, bytes: &[u8], now: Instant) -> Vec<u8> {
        let mut out = Vec::new();
        // the first byte not yet given to the stream masker
        let mut seg = 0;
        for (i, &b) in bytes.iter().enumerate() {
            let in_char = self.scanner.in_char();
            let events = &mut self.events;
            // A sequence being skipped keeps no events: a program that replaces an unfinished OSC again and again would
            // otherwise grow them without end, since the scanner does not return to Ground between the replacements.
            let skipping = self.overflow;
            self.scanner.feed(&[b], |e| {
                if !skipping {
                    events.push(e)
                }
            });
            let ground = self.scanner.state() == State::Ground;
            if self.overflow {
                if ground && !self.scanner.in_char() {
                    self.overflow = false;
                    self.events.clear();
                }
                continue;
            }
            if !self.run.is_empty() {
                self.run.push(b);
                if self.run.len() == RUN_MAX + 1 {
                    self.image = is_image(&self.run);
                }
                if self.run.len() > RUN_MAX && !(self.image && self.run.len() <= IMAGE_RUN_MAX) {
                    self.run.clear();
                    self.events.clear();
                    // A byte that already ended the sequence leaves nothing to skip: setting the flag in Ground would
                    // swallow the next sequence's end, and a switch of screens with it.
                    self.overflow = !(ground && !self.scanner.in_char());
                    continue;
                }
                if ground && !self.scanner.in_char() && self.sequence_end(&bytes[seg..=i], now, &mut out) {
                    seg = i + 1;
                }
                continue;
            }
            if !self.ch.is_empty() {
                if in_char && (0x80..=0xbf).contains(&b) {
                    self.ch.push(b);
                    if !ground {
                        // a C1 control written in UTF-8 opened a sequence
                        self.run = std::mem::take(&mut self.ch);
                    } else if !self.scanner.in_char() {
                        let ch = std::mem::take(&mut self.ch);
                        self.text(&ch);
                    }
                    continue;
                }
                // cut short: the shadow reads it as the page does
                let ch = std::mem::take(&mut self.ch);
                self.text(&ch);
            }
            if !ground {
                self.run.push(b);
            } else if self.scanner.in_char() {
                self.ch.push(b);
            } else {
                self.ground(b);
            }
        }
        self.process();
        if !self.alt {
            out.extend(self.stream.feed(&bytes[seg..], now));
        } else {
            if self.dirty || !self.controls.is_empty() {
                self.since.get_or_insert(now);
            }
            if self.controls.len() > CONTROLS_MAX {
                // Only the controls go out: drawing the screen now would publish a key's tail the hold is keeping until its
                // head can come, and the controls (a title, a query, an image placed by its own cursor move) need no drawing.
                out.append(&mut self.controls);
            }
        }
        out
    }

    /// When what is held must be handed on, if anything is held.
    pub fn deadline(&self) -> Option<Instant> {
        let screen = self.since.map(|t| t + HOLD_TIME);
        match (screen, self.stream.deadline()) {
            (Some(a), Some(b)) => Some(a.min(b)),
            (a, b) => a.or(b),
        }
    }

    /// What is held, handed on when its time is up at `now`.
    pub fn poll(&mut self, now: Instant) -> Vec<u8> {
        let mut out = self.stream.poll(now);
        if self.since.is_some_and(|t| t + HOLD_TIME <= now) {
            self.render(&mut out);
        }
        out
    }

    /// Everything held, handed on now (before a handover, when the program ends): the stream masker's flush, and the
    /// alternate screen drawn masked as it stands.
    pub fn flush(&mut self) -> Vec<u8> {
        let mut out = self.stream.flush();
        if self.alt && (self.dirty || !self.controls.is_empty() || self.sent.is_none()) {
            self.render(&mut out);
        }
        out
    }

    /// Whether the program is on the alternate screen.
    #[cfg(test)]
    pub fn alternate(&self) -> bool {
        self.alt
    }

    /// A byte in text: printable, or a C0 control.
    fn ground(&mut self, b: u8) {
        match b {
            0x0e => self.shifted = true,
            0x0f => self.shifted = false,
            0x07 if self.alt => self.controls.push(b),
            _ => {}
        }
        self.text(&[b]);
    }

    /// Text for the shadow. On the normal screen the shadow is given none: the stream masker reads that screen, and a
    /// shell's output is the daemon's busiest path, so the shadow is not made to draw what it never renders.
    fn text(&mut self, bytes: &[u8]) {
        if !self.alt {
            return;
        }
        let set = self.graphics[usize::from(self.shifted)];
        match bytes {
            [b @ 0x5f..=0x7e] if set => {
                let mut c = [0; 4];
                self.input.extend_from_slice(line_drawing(*b).encode_utf8(&mut c).as_bytes());
            }
            _ => self.input.extend_from_slice(bytes),
        }
        self.dirty |= self.alt;
    }

    /// A control sequence has ended, its last byte the last of `upto` (the bytes since the stream masker was last given
    /// any). Whether the screen switched at it, so the stream masker is given only the bytes after it.
    fn sequence_end(&mut self, upto: &[u8], now: Instant, out: &mut Vec<u8>) -> bool {
        let run = std::mem::take(&mut self.run);
        let events = std::mem::take(&mut self.events);
        let shadow = self.for_shadow(&run, &events);
        let switch = switches(&events);
        if !self.alt {
            // Of the normal screen the shadow is given only private modes (the screens among them, and the cursor
            // shown or hidden, which a program often sets just before it switches) and full resets.
            let mode = matches!(events.as_slice(), [ControlSequence::Csi(s, b'h' | b'l')] if s.starts_with('?'));
            if mode || switch {
                self.input.extend(shadow);
            }
            if switch {
                self.process();
                if self.shadow.screen().alternate_screen() {
                    // The switch is a breaking control to the stream masker: it hands on the text before it and the
                    // switch itself, and holds nothing after.
                    out.extend(self.stream.feed(upto, now));
                    out.extend(self.stream.flush());
                    self.alt = true;
                    self.entry_sets = (self.graphics, self.shifted);
                    self.drawing = Drawing::default();
                    self.sent = None;
                    self.dirty = true;
                    return true;
                }
            }
            return false;
        }
        if switch {
            // Whether the sequence leaves the alternate screen is read on a copy, before anything is drawn: the screen as it
            // stands goes out before the program leaves it, but a mode set beside 1049 on a program that stays has made
            // nothing ready, and drawing then would end the hold a key's tail waits in.
            let (rows, cols) = self.shadow.screen().size();
            self.process();
            let mut probe = vt100::Parser::new(rows, cols, 0);
            *probe.screen_mut() = self.shadow.screen().clone();
            probe.process(&shadow);
            if !probe.screen().alternate_screen() {
                self.render(out);
                self.input.extend(shadow);
                self.process();
                out.extend(&run);
                // The whole draw put the page's sets back to ASCII, so the program's own are selected again for what it
                // writes next (mode 1049 gives back the ones it entered with, as the page does).
                if events.iter().any(|e| matches!(e, ControlSequence::Csi(s, b'l') if s.starts_with('?') && params(s).any(|p| p == "1049"))) {
                    (self.graphics, self.shifted) = self.entry_sets;
                }
                out.extend(self.sets());
                self.alt = false;
                self.drawing = Drawing::default();
                self.sent = None;
                self.dirty = false;
                self.since = None;
                return true;
            }
            // The terminal stays on the alternate screen, so a mode set in the same sequence (mouse tracking beside 1049)
            // still reaches the page, as it would have alone.
            if let Some(passed) = self.passed(&run, &events) {
                self.controls.extend(passed);
            }
            self.input.extend(shadow);
            self.note_drawing(&events);
            self.dirty = true;
            return false;
        }
        if let Some(passed) = self.passed(&run, &events) {
            self.controls.extend(passed);
        }
        self.input.extend(shadow);
        self.note_drawing(&events);
        self.dirty = true;
        false
    }

    /// [`passes`], but a cursor position query is answered for the cursor where the program asked, not where the drawing
    /// after it in the same batch leaves it: the page is put there for the query and back after it. Under origin mode the
    /// row is the one relative to the margins, as the program's own terminal would report it.
    fn passed(&mut self, run: &[u8], events: &[ControlSequence]) -> Option<Vec<u8>> {
        let passed = passes(run, events)?;
        // The parameter is read as a number, as a terminal reads it: `CSI 06n` is the query `CSI 6n` is.
        let query = matches!(events, [ControlSequence::Csi(s, b'n')] if s.trim_start_matches('?').parse::<u16>() == Ok(6));
        // An inline image is drawn by the page at its cursor, which is after the rest of the batch's drawing by the time
        // the page gets it, so it is put where the program drew it, as a query is.
        let image = is_image(run);
        if !query && !image {
            return Some(passed);
        }
        self.process();
        let (row, col) = self.shadow.screen().cursor_position();
        let top = if self.drawing.origin && query { self.drawing.margins.map_or(0, |(t, _)| t - 1) } else { 0 };
        let mut at = format!("\x1b7\x1b[{};{}H", row.saturating_sub(top) + 1, col + 1).into_bytes();
        at.extend(passed);
        at.extend(b"\x1b8");
        Some(at)
    }

    /// The escape codes that select the character sets the program has chosen, for a page that was reset to ASCII.
    fn sets(&self) -> Vec<u8> {
        let mut b = Vec::new();
        for (i, g) in self.graphics.iter().enumerate() {
            b.extend_from_slice(if i == 0 { b"\x1b(" } else { b"\x1b)" });
            b.push(if *g { b'0' } else { b'B' });
        }
        b.push(if self.shifted { 0x0e } else { 0x0f });
        b
    }

    /// The bytes the shadow is given for a sequence: as written, but for the character sets, which are noted here, and
    /// mode 1047, which vt100 does not know and is given as the 47 it is plus the clearing xterm does on leaving it.
    fn for_shadow(&mut self, run: &[u8], events: &[ControlSequence]) -> Vec<u8> {
        match events {
            [ControlSequence::Escape(i, f)] if i == "(" || i == ")" => {
                self.graphics[usize::from(i == ")")] = *f == b'0';
                run.to_vec()
            }
            [ControlSequence::Csi(s, f @ (b'h' | b'l'))] if s.starts_with('?') && params(s).any(|p| p == "1047") => {
                mode_1047(s, *f)
            }
            _ => run.to_vec(),
        }
    }

    /// The bytes waiting are given to the shadow. A key block's header that scrolls off, or is drawn over, before the
    /// screen was read has told nothing of the rows under it, so while a block is on the screen (or the bytes hold
    /// the dashes of a header) they go in one at a time and the screen is read before each byte that can scroll or erase.
    fn process(&mut self) {
        if self.input.is_empty() {
            return;
        }
        let input = std::mem::take(&mut self.input);
        let marks = std::mem::take(&mut self.margin_marks);
        // The dashes of a header may be split across batches, so the last two bytes of the batch before are read with this.
        let mut seen = std::mem::take(&mut self.tail);
        seen.extend_from_slice(&input);
        self.tail = seen[seen.len().saturating_sub(2)..].to_vec();
        let heavy = self.shadow.screen().alternate_screen() && (self.watching || seen.windows(3).any(|w| w == b"---"));
        if !heavy {
            self.shadow.process(&input);
            return;
        }
        // The bytes of one sequence are told from text by a scanner of their own: what a sequence's payload holds moves
        // nothing, so only its start (read below) and its end are where the screen may change.
        let mut scan = ControlSequenceScanner::default();
        for (i, &b) in input.iter().enumerate() {
            // the region in force at this byte: the one before the first change that comes after it
            let margins = marks.iter().find(|(at, _)| *at > i).map_or(self.drawing.margins, |(_, m)| *m);
            if self.may_change_rows(b, scan.is_ground(), margins) {
                let texts = self.row_texts();
                self.classify(&texts);
            }
            scan.feed(&[b], |_| {});
            self.shadow.process(&[b]);
        }
        // The batch's last byte may have completed a header that no later byte in this batch reads the screen after. Reading
        // it now sets `watching`, so the next batch goes in one byte at a time even when it has no dashes of its own and its
        // body scrolls the header off before any render.
        let texts = self.row_texts();
        self.classify(&texts);
    }

    /// Whether byte `b`, given to the shadow now, may scroll the screen or change a row other than by one cell: a line
    /// feed or its kin, the start of any escape sequence (the sequence's effect comes at its end, so the screen is read
    /// before it begins), the start of a C1 control written in UTF-8, or a printed character with the cursor on the last
    /// row of the screen or of the scroll region, where wrapping scrolls.
    fn may_change_rows(&self, b: u8, ground: bool, margins: Option<(u16, u16)>) -> bool {
        if matches!(b, 0x0a..=0x0c | 0x1b | 0xc2) {
            return true;
        }
        // A control's payload or a character's later byte draws nothing of its own.
        if b < 0x20 || !ground || (0x80..=0xbf).contains(&b) {
            return false;
        }
        let screen = self.shadow.screen();
        let (row, col) = screen.cursor_position();
        let (rows, cols) = screen.size();
        let last = rows.get().saturating_sub(1);
        let bottom = margins.map_or(last, |(_, bottom)| bottom.saturating_sub(1).min(last));
        // Wrapping scrolls only from the last column (past it, with a wrap pending), or from the one before it for a
        // character that may take two cells; a character in the middle of the row cannot.
        let reach = if b >= 0xc0 { col.saturating_add(1) } else { col };
        row >= bottom && reach >= cols.get()
    }

    /// The page is brought to the masked screen, then handed the controls that waited.
    fn render(&mut self, out: &mut Vec<u8>) {
        self.process();
        let masked = self.masked();
        let drawing = match &self.sent {
            Some(prev) => masked.contents_diff(prev),
            // Drawn whole: the page's character set is put back to ASCII first, since the box characters come as text.
            None => format!("\x1b(B\x0f{}", masked.contents_formatted()),
        };
        out.extend_from_slice(drawing.as_bytes());
        out.append(&mut self.controls);
        self.sent = Some(masked);
        self.dirty = false;
        self.since = None;
    }

    /// The shadow with every key's cells written as `•` in the key's own colours. The cursor and the colours being drawn
    /// with are put back as they were, so the page's cursor stands where the program's does.
    fn masked(&mut self) -> vt100::Screen {
        let cells = self.masked_cells();
        let screen = self.shadow.screen();
        if cells.is_empty() {
            return screen.clone();
        }
        let (rows, cols) = screen.size();
        let mark = mask::mask_mark().chars().next().unwrap_or('*');
        let mut w = String::from("\x1b7\x1b[?6l");
        for (r, c) in cells {
            let _ = write!(w, "\x1b[{};{}H", r + 1, c + 1);
            if let Some(cell) = screen.cell(r, c) {
                w.push_str(&sgr(cell));
            }
            w.push(mark);
        }
        w.push_str("\x1b8");
        let mut p = vt100::Parser::new(rows, cols, 0);
        *p.screen_mut() = screen.clone();
        p.process(w.as_bytes());
        p.screen().clone()
    }

    /// The cells of every key on the screen, row by row. A row that wraps onto the next, or ends in a key's character
    /// where the next starts with one, is read with it as one text, so a key the program breaks at the edge is one key.
    fn masked_cells(&mut self) -> Vec<(u16, u16)> {
        let cols = self.shadow.screen().size().1.get();
        let texts = self.row_texts();
        let bodies = self.classify(&texts);
        let mut out = Vec::new();
        for ((text, at), body) in texts.into_iter().zip(bodies) {
            // Avoid allocating a single-element Vec for every masked body row during full-screen redraws.
            let single;
            let owned;
            let spans: &[Range<usize>] = if body {
                let trimmed = text.trim_end();
                let lead = trimmed.len() - trimmed.trim_start().len();
                single = lead..trimmed.len();
                std::slice::from_ref(&single)
            } else {
                owned = self.spans(&text);
                &owned
            };
            if spans.is_empty() {
                continue;
            }
            for (off, r, c, wide) in at {
                if spans.iter().any(|s| s.contains(&off)) {
                    out.push((r, c));
                    if wide && c + 1 < cols {
                        out.push((r, c + 1));
                    }
                }
            }
        }
        out
    }

    /// The screen's texts, one for each row or run of rows that is read as one, with the offset, row, column and width of
    /// each cell in it.
    fn row_texts(&self) -> Vec<RowText> {
        let screen = self.shadow.screen();
        let (rows, cols) = (screen.size().0.get(), screen.size().1.get());
        let mut texts: Vec<RowText> = Vec::new();
        let mut text = String::new();
        let mut at = Vec::new();
        for r in 0..rows {
            for c in 0..cols {
                let Some(cell) = screen.cell(r, c) else { continue };
                if cell.is_wide_continuation() {
                    continue;
                }
                at.push((text.len(), r, c, cell.is_wide()));
                match cell.contents() {
                    "" => text.push(' '),
                    s => text.push_str(s),
                }
            }
            let first = |r: u16, c: u16| screen.cell(r, c).and_then(|x| x.contents().chars().next());
            let edge = |r: u16, c: u16| first(r, c).is_some_and(mask_stream::token_char);
            // A row that ends in masked cells joins a next row that starts with a key's character, so a tail drawn on the
            // next row after a handover is read beside the cells that stand for its head (item 205f).
            let mark = mask::mask_mark().chars().next().unwrap_or('*');
            let end_edge = |r: u16| edge(r, cols - 1) || first(r, cols - 1) == Some(mark);
            // A PEM boundary row (`-----BEGIN` or `-----END`) is read by itself: joined at the edge to the base64 row beside
            // it, the pair is read before the block's state is known and the body row is taken for ordinary text.
            let pem = |r: u16| {
                let row: String = (0..cols).filter_map(|c| screen.cell(r, c)).map(|x| x.contents().to_owned()).collect();
                row.trim_start().starts_with("-----")
            };
            let joined = r + 1 < rows
                && (screen.row_wrapped(r) || (end_edge(r) && edge(r + 1, 0) && !pem(r) && !pem(r + 1)));
            if !joined {
                texts.push((std::mem::take(&mut text), std::mem::take(&mut at)));
            }
        }
        texts
    }

    /// Which of the texts are a private key's body, read in order. A key block's body is rows of plain base64 that no
    /// pattern finds alone, so the header row that opens a block makes the rows after it a body, as the stream masker
    /// reads lines (a row that is no body ends it). Also notes which rows were a body, for the next read.
    fn classify(&mut self, texts: &[RowText]) -> Vec<bool> {
        let mut block = false;
        let mut header = false;
        let mut bodies = HashSet::new();
        let mut flags = Vec::with_capacity(texts.len());
        for (text, _) in texts {
            let trimmed = text.trim_end();
            // A row whose text was a body at the last scan is one still, though its header has scrolled off the top, so
            // a base64 row is never shown for the header's leaving. Over-masking a row that repeats a key's text is safe.
            let body = mask_stream::block_body(trimmed) && (block || self.bodies.contains(trimmed));
            block = body;
            if body && !trimmed.trim().is_empty() {
                bodies.insert(trimmed.to_owned());
            }
            if !body && mask::opens_key_block(trimmed) {
                block = true;
                header = true;
            }
            flags.push(body);
        }
        self.watching = header || !bodies.is_empty();
        self.bodies = bodies;
        flags
    }

    /// What is masked in one row's text, read once for each text.
    fn spans(&mut self, text: &str) -> Vec<Range<usize>> {
        if let Some(s) = self.rows.get(text) {
            return s.clone();
        }
        let spans = row_spans(text);
        if self.rows.len() >= ROWS_KEPT {
            self.rows.clear();
        }
        self.rows.insert(text.to_owned(), spans.clone());
        spans
    }
}

/// What a row's text has masked: what the patterns find, and at the end of each run of a key's characters, what a key's
/// continuation would make them find, as a flush masks a line's held end. A blank row needs no reading.
pub(super) fn row_spans(text: &str) -> Vec<Range<usize>> {
    if text.trim().is_empty() {
        return Vec::new();
    }
    let mut all = mask::mask_spans(text);
    let mark = mask::mask_mark().chars().next().unwrap_or('*');
    let mut i = 0;
    while i < text.len() {
        let Some(start) = text[i..].find(mask_stream::token_char).map(|k| i + k) else { break };
        let end = text[start..].find(|c| !mask_stream::token_char(c)).map_or(text.len(), |k| start + k);
        // A run drawn straight after masked cells is the rest of the key they stand for (item 205f). A successor's shadow
        // is built from the masked ring, so a key whose head was drawn before a handover is cells there, and its tail drawn
        // after would otherwise read as plain text, the patterns having nothing of the head to join it to. The stream
        // masker reads a line that ends in cells the same way after a handover. A program's own `•` glued to a word masks
        // that word too: hiding more, never less.
        if text[..start].ends_with(mark) {
            all.push(start..end);
        }
        let from = window(text, start);
        all.extend(
            mask_stream::probed(&text[from..end])
                .into_iter()
                .filter(|s| s.start < end - from)
                .map(|s| from + s.start..from + s.end.min(end - from)),
        );
        i = end;
    }
    // A quote opened and not closed on the row: its value may hold no ASCII run at all (a password in Thai or Japanese),
    // so no run's end is probed. The row is read as if that quote closed here, which is what the closing draw will do.
    // Which quote is the open one is not read by pairing them from the left: an apostrophe in ordinary text before the
    // value (`don't`) would take the pairing and leave the value's own `"` unpaired. So each of the last few quotes is
    // tried as the opener of the value, closed with its own character; a quote that opens nothing adds no span.
    let shown = text.trim_end();
    let quotes: Vec<(usize, char)> = shown.char_indices().filter(|(_, c)| matches!(c, '"' | '\'')).collect();
    // The quote of a named assignment (`password="`) is always tried, however many apostrophes follow it in the value: a
    // fixed count of the last quotes would let a value full of them push its opener out of the probe.
    let assigned = |at: usize| shown[..at].trim_end().ends_with(['=', ':']);
    let mut tried: Vec<(usize, char)> = quotes.iter().rev().take(QUOTES_PROBED).copied().collect();
    tried.extend(quotes.iter().rev().filter(|&&(at, _)| assigned(at)).take(QUOTES_PROBED).copied());
    tried.sort_unstable();
    tried.dedup();
    for (at, q) in tried {
        // read from before the quote, so the secret's name and its `=` stand in the text
        let from = window_or_floor(shown, at);
        let closed = format!("{}{q}", &shown[from..]);
        all.extend(
            mask::mask_spans(&closed)
                .into_iter()
                .filter(|s| s.start < shown.len() - from)
                .map(|s| from + s.start..from + s.end.min(shown.len() - from)),
        );
    }
    mask_stream::merged(all)
}

/// Where the text read before a run starts: up to 128 bytes back, from just after a space, so a secret's name and its
/// `=` are read with the value after them and no key's prefix is cut in two.
fn window(text: &str, start: usize) -> usize {
    let mut floor = start.saturating_sub(128);
    if floor == 0 {
        return 0;
    }
    while !text.is_char_boundary(floor) {
        floor += 1;
    }
    text[floor..start].find(' ').map_or(start, |k| floor + k + 1)
}

/// [`window`], but when no space stands in the 128 bytes before `start`, the text is read from where they begin (on a
/// character boundary) and not from `start` itself, so a secret's name and its `=` just before an opening quote are read
/// with the value after them even when the name has no space before it.
fn window_or_floor(text: &str, start: usize) -> usize {
    let at = window(text, start);
    if at < start {
        return at;
    }
    let mut floor = start.saturating_sub(128);
    while !text.is_char_boundary(floor) {
        floor += 1;
    }
    floor
}

/// Whether a sequence switches screens, or may: a private mode 47, 1047 or 1049 set or reset, or a full reset.
fn switches(events: &[ControlSequence]) -> bool {
    events.iter().any(|e| match e {
        ControlSequence::Csi(s, b'h' | b'l') => {
            s.starts_with('?') && params(s).any(|p| matches!(p, "47" | "1047" | "1049"))
        }
        ControlSequence::Escape(i, b'c') => i.is_empty(),
        _ => false,
    })
}

/// Whether an unfinished sequence opens as an image the page's add-on draws: iTerm's inline image (`OSC 1337;File=`) or a
/// sixel (a device control string whose final byte is `q`).
fn is_image(run: &[u8]) -> bool {
    let osc = run.strip_prefix(b"\x1b]").or_else(|| run.strip_prefix("\u{9d}".as_bytes()));
    if osc.is_some_and(|r| r.starts_with(b"1337;File=")) {
        return true;
    }
    let dcs = run.strip_prefix(b"\x1bP").or_else(|| run.strip_prefix("\u{90}".as_bytes()));
    dcs.is_some_and(|r| r.iter().find(|b| !b.is_ascii_digit() && **b != b';') == Some(&b'q'))
}

/// The bytes of a sequence handed to the page while on the alternate screen, if any: those that draw nothing. A query
/// the page answers (device attributes and status, a mode's state, the window, the version), a private mode that is not
/// one of [`DRAWING_MODES`], the keypad, the cursor's shape, a soft reset, the keyboard's protocol, a title or a colour
/// (OSC but a hyperlink, which vt100 does not keep), a device control string. Every sequence that draws, moves the
/// cursor, sets colours or a character set, and any the masker does not know, is not handed on: the shadow's render
/// draws what it did.
fn passes(run: &[u8], events: &[ControlSequence]) -> Option<Vec<u8>> {
    // C0 controls inside a sequence run as they come; the page is given none of them but BEL, which ends an OSC.
    let clean = || run.iter().copied().filter(|&b| b >= 0x20 || b == 0x1b || b == 0x07).collect::<Vec<u8>>();
    let string = run.starts_with(b"\x1bP") || run.starts_with("\u{90}".as_bytes());
    // The scanner keeps no event for an OSC of more than 256 characters, so an image of any size gives none (or only the
    // escape that is its ST). It is handed on whole when it ended as a string ends, and never when something cut it short.
    let ended = run.ends_with(b"\x07") || run.ends_with(b"\x1b\\") || run.ends_with("\u{9c}".as_bytes());
    if is_image(run) && ended && matches!(events, [] | [ControlSequence::Escape(_, b'\\')]) {
        return Some(clean());
    }
    match events {
        [ControlSequence::Escape(i, b'\\')] if i.is_empty() && string => Some(clean()),
        [ControlSequence::Osc(s)] | [ControlSequence::Osc(s), ControlSequence::Escape(_, b'\\')] => {
            (!s.starts_with("8;")).then(clean)
        }
        [ControlSequence::Escape(i, b'=' | b'>')] if i.is_empty() => Some(clean()),
        [ControlSequence::Csi(s, f)] => {
            let marker = s.chars().next().filter(|c| "?<=>".contains(*c));
            let inter: String = s.chars().rev().take_while(|c| (' '..='/').contains(c)).collect();
            match (marker, inter.as_str(), *f) {
                (Some('?'), "", b'h' | b'l') => {
                    let kept: Vec<&str> = params(s).filter(|p| !DRAWING_MODES.contains(p)).collect();
                    (!kept.is_empty()).then(|| format!("\x1b[?{}{}", kept.join(";"), char::from(*f)).into_bytes())
                }
                (Some('?'), "", b'n' | b'u') | (Some('?'), "$", b'p') => Some(clean()),
                (Some('<' | '=' | '>'), _, _) => Some(clean()),
                (None, "", b'c' | b'n' | b't') | (None, " ", b'q') | (None, "!" | "$", b'p') => Some(clean()),
                _ => None,
            }
        }
        _ => None,
    }
}

/// The bytes vt100 is given for `CSI ? s f` when `s` holds mode 1047: the 47 it knows, with xterm's clearing on leaving.
fn mode_1047(s: &str, f: u8) -> Vec<u8> {
    let kept: Vec<&str> = params(s).map(|p| if p == "1047" { "47" } else { p }).collect();
    let clear = if f == b'l' { "\x1b[2J" } else { "" };
    format!("{clear}\x1b[?{}{}", kept.join(";"), char::from(f)).into_bytes()
}

/// A ring's replay as the shadow reads it: every `CSI ? ... h/l` that holds mode 1047 translated as the live masker
/// translates it, the rest as it was.
fn shadow_replay(replay: &[u8]) -> Vec<u8> {
    static MODE: std::sync::OnceLock<regex::bytes::Regex> = std::sync::OnceLock::new();
    let re = MODE.get_or_init(|| regex::bytes::Regex::new(r"\x1b\[(\?[0-9;]*)([hl])").expect("mode sequence"));
    re.replace_all(replay, |c: &regex::bytes::Captures| {
        let s = String::from_utf8_lossy(&c[1]).into_owned();
        if params(&s).any(|p| p == "1047") {
            mode_1047(&s, c[2][0])
        } else {
            c[0].to_vec()
        }
    })
    .into_owned()
}

/// The numeric parameters of a CSI sequence's text, its private marker and intermediates left out.
///
/// A mode is read as the emulator and the history ring read it, by its number: `047` is 47. Leading zeros are dropped; a
/// parameter that is not plain digits (`47:1`, an empty one) is kept as it is, which no mode's number equals.
fn params(s: &str) -> impl Iterator<Item = &str> {
    s.trim_start_matches(['?', '<', '=', '>'])
        .trim_end_matches(|c: char| (' '..='/').contains(&c))
        .split(';')
        .map(|p| match p.trim_start_matches('0') {
            "" if !p.is_empty() => "0",
            n if p.bytes().all(|b| b.is_ascii_digit()) => n,
            _ => p,
        })
}

/// The SGR that draws a cell as it is drawn: its weight, slant, underline, inversion and colours.
fn sgr(cell: &vt100::Cell) -> String {
    let mut s = String::from("\x1b[0");
    for (on, code) in [(cell.bold(), "1"), (cell.dim(), "2"), (cell.italic(), "3"), (cell.underline(), "4"), (cell.inverse(), "7")] {
        if on {
            s.push(';');
            s.push_str(code);
        }
    }
    for (color, base) in [(cell.fgcolor(), 38), (cell.bgcolor(), 48)] {
        match color {
            vt100::Color::Default => {}
            vt100::Color::Idx(n) => {
                let _ = write!(s, ";{base};5;{n}");
            }
            vt100::Color::Rgb(r, g, b) => {
                let _ = write!(s, ";{base};2;{r};{g};{b}");
            }
        }
    }
    s.push('m');
    s
}

/// DEC's line-drawing set, as xterm shows it.
fn line_drawing(b: u8) -> char {
    const SET: [char; 32] = [
        ' ', '◆', '▒', '␉', '␌', '␍', '␊', '°', '±', '␤', '␋', '┘', '┐', '┌', '└', '┼', '⎺', '⎻', '─', '⎼', '⎽', '├', '┤',
        '┴', '┬', '│', '≤', '≥', 'π', '≠', '£', '·',
    ];
    SET[usize::from(b - 0x5f)]
}

fn dims(size: Size) -> (NonZeroU16, NonZeroU16) {
    let n = |v: u16| NonZeroU16::new(v).unwrap_or(NonZeroU16::MIN);
    (n(size.rows), n(size.cols))
}

#[cfg(test)]
#[path = "mask_screen_tests.rs"]
mod tests;
