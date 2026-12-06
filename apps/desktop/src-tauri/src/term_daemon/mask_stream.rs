//! The terminal's stream masker (item 205b, `docs/terminal-masking.md`): what keeps a key out of what a terminal shows.
//! It reads a terminal's output batch by batch and hands on the same bytes with every key the shared patterns find
//! (`mask.rs`, held to `packages/mask-secrets/test/secrets.cases.json`) written as one `•` per cell the key took.
//!
//! It runs its own [`ControlSequenceScanner`] over the bytes, a byte at a time, and splits them into text (what the
//! scanner reads in its Ground state: printable characters, tabs, `\r` and `\n`), transparent controls (SGR and OSC 8
//! hyperlinks, which colour or link text without moving the cursor) and breaking controls (every other sequence and C0
//! control). The patterns read the current line's text with the transparent controls set aside, so a key coloured part
//! way through is still one key; a breaking control ends the text being read, so a cursor move between two halves of a
//! key is no part of either. Every control passes through whole and unchanged, in its order.
//!
//! A key can arrive split across two reads, so the end of a batch's unended line is held back while it could still be part
//! of one ([`StreamMasker::feed`]), at most [`HOLD_BYTES`] and at most [`HOLD_TIME`] past the batch that brought it. A
//! flush ([`StreamMasker::flush`], [`StreamMasker::poll`]) never lets a held part out unmasked: it masks what the patterns
//! find, and also anything a key's continuation would make them find. A private key block is masked a line at a time as
//! it streams, so a block of kilobytes needs no holdback of kilobytes.
//!
//! Nothing uses it yet: item 205c puts it in the daemon's `Terminal::output` and the stderr reader.
use std::ops::Range;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use regex::Regex;
use unicode_width::UnicodeWidthChar;

use super::scanner::{ControlSequence, ControlSequenceScanner, State};
use crate::mask;

/// The most text held back at the end of a batch. A key a program writes at once nearly always lands in one batch (the
/// daemon reads up to 64 KiB within 4 ms, and macOS hands output over about 1 KiB a read), so this only has to cover a
/// key cut by a read's end.
pub const HOLD_BYTES: usize = 512;

/// The longest held text waits past the batch that brought it: below one frame at 120 Hz, so a held keystroke is not seen
/// to wait.
pub const HOLD_TIME: Duration = Duration::from_millis(8);

/// How much of an unended line's sent text is kept for the patterns to read once it passes [`CONTEXT_MAX`]: enough for a
/// secret's name and its `=` before a value still arriving, so a progress bar redrawn with `\r` for an hour does not make
/// each batch read the hour's output again.
const CONTEXT_KEEP: usize = 1024;
const CONTEXT_MAX: usize = 4096;
/// The longest an unended line is kept whole when it has no carriage return to cut at.
const CONTEXT_HARD: usize = 65536;

/// The current line's state, apart from the scanner's.
pub struct StreamMasker {
    scanner: ControlSequenceScanner,
    /// The current line's text since the last line end or breaking control, kept whole (up to [`CONTEXT_MAX`]) so the
    /// patterns read a value with its name before it even when the name went out in an earlier batch.
    line: String,
    /// How much of `line` has been handed on.
    sent: usize,
    /// Transparent controls not yet handed on, each at its place in `line`, in order.
    ctls: Vec<(usize, Vec<u8>)>,
    /// The control sequence being read, its bytes and what the scanner made of it so far.
    run: Vec<u8>,
    events: Vec<ControlSequence>,
    /// Whether a flush already handed on the start of the sequence being read, so its other bytes follow at once.
    run_sent: bool,
    /// A UTF-8 character being read in text, and whether a flush already handed on its start.
    ch: Vec<u8>,
    ch_sent: bool,
    /// Whether the character being read was cut by a flush inside a masked value: a cell stands for it already, and its
    /// bytes are kept here, never handed on.
    ch_drop: bool,
    /// Whether the lines now are a private key block's body.
    block: bool,
    /// When the oldest byte still held arrived.
    since: Option<Instant>,
}

impl Default for StreamMasker {
    fn default() -> Self {
        Self::new()
    }
}

impl StreamMasker {
    pub fn new() -> Self {
        StreamMasker {
            scanner: ControlSequenceScanner::default(),
            line: String::new(),
            sent: 0,
            ctls: Vec::new(),
            run: Vec::new(),
            events: Vec::new(),
            run_sent: false,
            ch: Vec::new(),
            ch_sent: false,
            ch_drop: false,
            block: false,
            since: None,
        }
    }

    /// One batch of a terminal's output, read at `now`: what may be handed on now, masked. The end of the current line is
    /// held back while it could still be part of a key: its last run of token characters (letters, digits, `_`, `-`, `+`,
    /// `/`, `=`, `.`), anything a key's continuation would make the patterns mask (a value after a secret's name and `=`
    /// or `:`, a known prefix), a key the patterns already find there, and, in a key block, the whole unended line. More
    /// than [`HOLD_BYTES`] held is flushed at once.
    pub fn feed(&mut self, bytes: &[u8], now: Instant) -> Vec<u8> {
        let mut out = Vec::with_capacity(bytes.len() + 16);
        // a hold that ran out leaves before this batch is read, so it is never held past HOLD_TIME for want of a `poll`
        if self.deadline().is_some_and(|due| due <= now) {
            self.flush_into(&mut out);
        }
        // the text held when this batch came, so the hold's clock restarts when all of it has left
        let held_to = (self.line.len() > self.sent).then_some(self.line.len());
        for &b in bytes {
            self.byte(b, &mut out);
        }
        if self.line.len() > self.sent {
            let spans = mask::mask_spans(&self.line);
            let end = self.hold_from(&spans);
            self.emit(&spans, end, &mut out);
        } else {
            // controls set aside at the line's end, with no text after them held
            self.emit(&[], self.line.len(), &mut out);
        }
        if self.pending() > HOLD_BYTES {
            self.flush_into(&mut out);
        }
        if held_to.is_some_and(|old| self.sent >= old) {
            self.since = None;
        }
        if self.holding() {
            self.since.get_or_insert(now);
        } else {
            self.since = None;
        }
        self.trim();
        out
    }

    /// When what is held must be flushed, if anything is held.
    pub fn deadline(&self) -> Option<Instant> {
        self.since.map(|t| t + HOLD_TIME)
    }

    /// What is held, flushed when its time is up at `now`; nothing otherwise.
    pub fn poll(&mut self, now: Instant) -> Vec<u8> {
        match self.deadline() {
            Some(due) if due <= now => self.flush(),
            _ => Vec::new(),
        }
    }

    /// Everything held, handed on now (at a time out, before a handover, when the terminal ends). What the patterns find
    /// is masked; so is anything a key's continuation would make them find, however short (`ghp_ab`, `password: hu`), since
    /// its end may still be on its way; and in a key block, all of it. A flush hides more, never less. The line goes on, so
    /// text after it is still read with what came before.
    pub fn flush(&mut self) -> Vec<u8> {
        let mut out = Vec::new();
        self.flush_into(&mut out);
        out
    }

    /// Bytes held back: the text not yet handed on, the sequence being read and the controls queued behind the text. All
    /// count against [`HOLD_BYTES`], so an unfinished control string cannot grow without a limit.
    fn pending(&self) -> usize {
        self.line.len() - self.sent + self.run.len() + self.ch_held() + self.ctls.iter().map(|(_, b)| b.len()).sum::<usize>()
    }

    /// The bytes of a cut character still held: none once a flush wrote a cell for it (its bytes are kept only to be dropped).
    fn ch_held(&self) -> usize {
        if self.ch_drop { 0 } else { self.ch.len() }
    }

    fn holding(&self) -> bool {
        self.line.len() > self.sent || !self.ctls.is_empty() || !self.run.is_empty() || self.ch_held() > 0
    }

    /// One byte, read as the scanner reads it.
    fn byte(&mut self, b: u8, out: &mut Vec<u8>) {
        let in_char = self.scanner.in_char();
        let events = &mut self.events;
        self.scanner.feed(&[b], |e| events.push(e));
        if !self.run.is_empty() || self.run_sent {
            if self.run_sent {
                out.push(b);
            } else {
                self.run.push(b);
            }
            if self.scanner.state() == State::Ground && !self.scanner.in_char() {
                self.run_end(out);
            }
            return;
        }
        if !self.ch.is_empty() || self.ch_sent {
            if in_char && (0x80..=0xbf).contains(&b) {
                if self.ch_sent && !self.ch_drop {
                    out.push(b);
                } else {
                    self.ch.push(b);
                }
                if self.scanner.in_char() {
                    return;
                }
                let ch = std::mem::take(&mut self.ch);
                let sent = std::mem::replace(&mut self.ch_sent, false);
                let dropped = std::mem::replace(&mut self.ch_drop, false);
                if self.scanner.state() != State::Ground {
                    // a C1 control written in UTF-8 (U+009B, U+009D) opened a sequence; a dropped character's bytes were
                    // never handed on, so the sequence is handed on whole
                    self.run = ch;
                    self.run_sent = sent && !dropped;
                } else if !sent {
                    match std::str::from_utf8(&ch).ok().and_then(|s| s.chars().next()) {
                        Some(c) if !('\u{80}'..='\u{9f}').contains(&c) => self.text(c, out),
                        _ => self.breaking(&ch, out),
                    }
                }
                return;
            }
            // The character was cut short. The scanner read it as one non-ASCII character, which moves nothing, and the
            // emulator shows a replacement for it, so its bytes pass as a control of their own; `b` is read below in the
            // state the scanner is in now.
            let ch = std::mem::take(&mut self.ch);
            self.ch_sent = false;
            // a cut character's bytes inside a masked value were never handed on, and a cell stands for them
            if !std::mem::replace(&mut self.ch_drop, false) && !ch.is_empty() {
                self.breaking(&ch, out);
            }
        }
        if self.scanner.state() != State::Ground {
            self.run.push(b);
        } else if self.scanner.in_char() {
            self.ch.push(b);
        } else if matches!(b, 0x20..=0x7e | b'\t' | b'\r' | b'\n') {
            self.text(char::from(b), out);
        } else {
            // a C0 control, DEL, or a byte that starts no UTF-8 character
            self.breaking(&[b], out);
        }
    }

    /// A control sequence has ended.
    fn run_end(&mut self, out: &mut Vec<u8>) {
        let bytes = std::mem::take(&mut self.run);
        let transparent = transparent(&self.events, &bytes);
        self.events.clear();
        if std::mem::replace(&mut self.run_sent, false) {
            // a flush handed it on already, and all the text before it
            if !transparent {
                self.forget_line();
            }
        } else if transparent {
            self.ctls.push((self.line.len(), bytes));
        } else {
            self.breaking(&bytes, out);
        }
    }

    /// A breaking control: the text before it is masked and handed on as a flush does, then the control, and the text
    /// after it is read afresh. A key block goes on across it: a block's lines are what end it.
    fn breaking(&mut self, bytes: &[u8], out: &mut Vec<u8>) {
        self.flush_text(out);
        out.extend_from_slice(bytes);
        self.forget_line();
    }

    /// The current line is no longer read: a breaking control ended it. A key block's header already on it opens the block
    /// all the same (a program may follow the header with a control before its line end), so the body is still masked.
    fn forget_line(&mut self) {
        if !self.block && mask::opens_key_block(&self.line) {
            self.block = true;
        }
        self.line.clear();
        self.sent = 0;
        // everything of the line has left, so what is held from here is timed from its own batch
        self.since = None;
    }

    fn text(&mut self, c: char, out: &mut Vec<u8>) {
        self.line.push(c);
        if c == '\n' {
            self.line_end(out);
        }
    }

    /// A line has ended: masked whole and handed on. In a key block, a line of base64 or a PEM header is masked whole
    /// (its line end kept), and any other line ends the block and is read as any line is.
    fn line_end(&mut self, out: &mut Vec<u8>) {
        let body = self.block && block_body(&self.line);
        self.block &= body;
        let spans = if body { vec![0..self.line.trim_end_matches(['\r', '\n']).len()] } else { mask::mask_spans(&self.line) };
        self.emit(&spans, self.line.len(), out);
        if !body && mask::opens_key_block(&self.line) {
            self.block = true;
        }
        self.line.clear();
        self.sent = 0;
        self.since = None;
    }

    /// Where to stop handing on the current line at a batch's end: the start of what is held.
    fn hold_from(&self, spans: &[Range<usize>]) -> usize {
        if self.block {
            return self.sent;
        }
        let len = self.line.len();
        let run = self.line.chars().rev().take_while(|&c| token_char(c)).map(char::len_utf8).sum::<usize>();
        let mut from = len - run;
        // a key the patterns find that reaches the end, or one a continuation would make them find
        for s in spans.iter().filter(|s| s.end == len) {
            from = from.min(s.start);
        }
        for s in probed(&self.line, false).iter().filter(|s| s.end > len) {
            from = from.min(s.start);
        }
        // never hand on part of a key and hold the rest
        for s in spans.iter().rev() {
            if s.start < from && from < s.end {
                from = s.start;
            }
        }
        from.max(self.sent)
    }

    /// [`StreamMasker::flush`]: the held text, then a sequence or a character begun and not ended.
    fn flush_into(&mut self, out: &mut Vec<u8>) {
        let in_value = self.flush_text(out);
        if !self.run.is_empty() {
            out.append(&mut self.run);
            self.run_sent = true;
        }
        if !self.ch.is_empty() && !self.ch_drop {
            if in_value {
                // a continuation would make this character part of a value: it is written as a cell, and its bytes are kept
                // to be dropped, so no part of it is shown. (Its width is not known yet; one cell is the common case.)
                out.extend_from_slice(mask::mask_mark().chars().next().unwrap_or('*').encode_utf8(&mut [0; 4]).as_bytes());
                self.ch_drop = true;
            } else {
                out.append(&mut self.ch);
            }
            self.ch_sent = true;
        }
        self.since = None;
    }

    /// The current line's text not yet handed on, masked as a flush masks it. Whether what comes next would be part of a
    /// masked value: a key block, a key the patterns find at the line's end, or a name or prefix whose value is still to come.
    fn flush_text(&mut self, out: &mut Vec<u8>) -> bool {
        let len = self.line.len();
        let (spans, in_value) = if self.block {
            (if self.sent == len { Vec::new() } else { vec![self.sent..len] }, true)
        } else {
            let mut all = mask::mask_spans(&self.line);
            // the continuations that need a separator (a JSON web token's dots, a URL's `@`) are tried here and not at each batch
            let probes = probed(&self.line, true);
            let in_value = all.iter().chain(&probes).any(|s| s.start < s.end && s.start <= len && s.end >= len);
            all.extend(probes.into_iter().filter(|s| s.start < len).map(|s| s.start..s.end.min(len)));
            (if self.sent == len { Vec::new() } else { merged(all) }, in_value)
        };
        self.emit(&spans, len, out);
        in_value
    }

    /// `line[sent..end]` handed on, with each part of `spans` in it written as cells, and the transparent controls up to
    /// `end`. A tab, `\r` or `\n` in a key stays as it is, so the cursor goes where it went; every other character becomes
    /// one `•` per cell it takes. The controls that stood inside a key go after its mask, in their order, so the colours
    /// after it are as they were.
    fn emit(&mut self, spans: &[Range<usize>], end: usize, out: &mut Vec<u8>) {
        let mut cell = [0; 4];
        let cell = mask::mask_mark().chars().next().unwrap_or('*').encode_utf8(&mut cell).as_bytes().to_vec();
        let mut ctls = std::mem::take(&mut self.ctls).into_iter().peekable();
        let mut spans = spans.iter().filter(|s| s.end > self.sent && s.start < end && s.start < s.end).peekable();
        let mut i = self.sent;
        while i < end {
            match spans.peek() {
                Some(s) if s.start <= i => {
                    let stop = s.end.min(end);
                    let mut inside = Vec::new();
                    for (k, c) in self.line[i..stop].char_indices() {
                        while let Some((_, b)) = ctls.next_if(|x| x.0 <= i + k) {
                            // a control at the key's start stands before its mask
                            if k == 0 { out.extend(b) } else { inside.extend(b) }
                        }
                        match c {
                            '\t' | '\r' | '\n' => out.push(c as u8),
                            _ => (0..c.width().unwrap_or(0)).for_each(|_| out.extend_from_slice(&cell)),
                        }
                    }
                    out.extend(inside);
                    if stop == s.end {
                        spans.next();
                    }
                    i = stop;
                }
                next => {
                    let stop = next.map_or(end, |s| s.start.min(end));
                    for (k, c) in self.line[i..stop].char_indices() {
                        while let Some((_, b)) = ctls.next_if(|x| x.0 <= i + k) {
                            out.extend(b);
                        }
                        out.extend_from_slice(c.encode_utf8(&mut [0; 4]).as_bytes());
                    }
                    i = stop;
                }
            }
        }
        while let Some((_, b)) = ctls.next_if(|x| x.0 <= end) {
            out.extend(b);
        }
        self.ctls = ctls.collect();
        self.sent = end;
    }

    /// Drops the start of a long unended line once it is handed on, keeping [`CONTEXT_KEEP`] bytes of it before what is not.
    /// It waits for a carriage return as the last text handed on (a redrawn line starts afresh there): a value still arriving
    /// may stand after a name that a cut would drop, and the patterns could not tell the rest of it from plain text. A line
    /// with none is cut only once it passes [`CONTEXT_HARD`], so its memory is still bounded.
    fn trim(&mut self) {
        if self.sent <= CONTEXT_MAX || (!self.line[..self.sent].ends_with('\r') && self.line.len() <= CONTEXT_HARD) {
            return;
        }
        let mut cut = self.sent - CONTEXT_KEEP;
        while !self.line.is_char_boundary(cut) {
            cut -= 1;
        }
        self.line.drain(..cut);
        self.sent -= cut;
        for c in &mut self.ctls {
            c.0 -= cut;
        }
    }
}

/// Whether a control sequence's events are a transparent control: SGR (`CSI ... m`) or an OSC 8 hyperlink, ended by BEL
/// or by ST (`ESC \`, which the scanner reports as an escape of its own).
fn transparent(events: &[ControlSequence], bytes: &[u8]) -> bool {
    // the scanner leaves a C0 control inside a sequence out of its events, and a backspace, tab, line feed, vertical tab, form
    // feed or carriage return there still moves the cursor, so it makes the sequence a breaking one
    if bytes.iter().any(|b| matches!(b, 0x08..=0x0d)) {
        return false;
    }
    let link = |s: &str| s.starts_with("8;");
    match events {
        [ControlSequence::Csi(_, b'm')] => true,
        [ControlSequence::Osc(s)] => link(s),
        [ControlSequence::Osc(s), ControlSequence::Escape(e, b'\\')] => link(s) && e.is_empty(),
        _ => false,
    }
}

/// A character a key's run is made of. `.` and `:` are too, past the design's list: a JSON web token's parts are joined by
/// dots and a Telegram bot's token starts with its number and a colon, so a key cut just after either is held whole
/// rather than sent up to the cut. Holding more only waits longer.
fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '+' | '/' | '=' | '.' | ':')
}

/// Whether a line in a private key block is part of its body: base64, a PEM header (`Proc-Type: 4,ENCRYPTED`) or blank,
/// as the shared `blocks` patterns read a body.
fn block_body(line: &str) -> bool {
    static BODY: OnceLock<Regex> = OnceLock::new();
    BODY.get_or_init(|| Regex::new(r"^[ \t]*(?:[A-Za-z0-9+/=]*|[A-Za-z][A-Za-z-]*: [A-Za-z0-9,-]+)\r?\n?$").expect("block body"))
        .is_match(line)
}

/// The spans the patterns would find in `line` if a key's body went on after it: `line` with a few made-up continuations
/// (mixed case, lower-case hex, upper case, a number and a dash as Slack's app tokens start, and mixed case closed by a
/// double or a single quote, as a quoted value after a secret's name is), each read by [`mask::mask_spans`]. Each is 72
/// characters, past the longest count the shared patterns ask of a body (60, xAI's). Built here, so no scanner reads the
/// source as holding a key.
fn probed(line: &str, deep: bool) -> Vec<Range<usize>> {
    static PADS: OnceLock<[String; 6]> = OnceLock::new();
    static JOINED: OnceLock<Vec<String>> = OnceLock::new();
    let pads = PADS.get_or_init(|| {
        let mixed = "aB3dE5gH7jK9".repeat(6);
        ["0a1b2c3d".repeat(9), "A1B2C3D4".repeat(9), format!("1-{mixed}"), format!("{mixed}\""), format!("{mixed}'"), mixed]
    });
    // A flush also tries the continuations that carry a separator inside them, which a key of several parts needs and the
    // pads above lack: dotted parts (a JSON web token, SendGrid's), dashed parts (Postman's), a `@` after a URL's
    // password, and an underscore after Resend's 8 to 10 characters. Held text is a run of token characters either way,
    // so only a flush needs them, and a flush is rare.
    let joined = JOINED.get_or_init(|| {
        let mixed = "aB3dE5gH7jK9".repeat(6);
        // a JSON web token's second part starts `eyJ` as its first does, so the pads for it are cut at each of the places a
        // read could end in it
        let mut v = vec![
            format!("{mixed}.eyJ{mixed}.{mixed}"),
            format!("eyJ{mixed}.{mixed}"),
            format!("yJ{mixed}.{mixed}"),
            format!("J{mixed}.{mixed}"),
            format!("{mixed}.{mixed}"),
            format!("{mixed}@db.example"),
            format!("{mixed}-{mixed}"),
        ];
        v.extend((0..=10).map(|k| format!("{}_{mixed}", &mixed[..k])));
        // a key of an exact length (AWS's temporary ids, 16 upper-case characters after `ASIA`) ends with a word edge, so a
        // pad that runs on past the count makes no match: these end at each count a key could have been cut at
        v.extend((0..=16).map(|k| format!("{} ", &"A1B2C3D4E5F6G7H8"[..k])));
        v
    });
    let extra = joined.iter().filter(|_| deep);
    merged(pads.iter().chain(extra).flat_map(|p| mask::mask_spans(&format!("{line}{p}"))).collect())
}

/// `spans` in order, with those that overlap or touch made one.
fn merged(mut spans: Vec<Range<usize>>) -> Vec<Range<usize>> {
    spans.sort_by_key(|s| s.start);
    let mut out: Vec<Range<usize>> = Vec::with_capacity(spans.len());
    for s in spans {
        match out.last_mut() {
            Some(last) if s.start <= last.end => last.end = last.end.max(s.end),
            _ => out.push(s),
        }
    }
    out
}

#[cfg(test)]
#[path = "mask_stream_tests.rs"]
mod tests;
