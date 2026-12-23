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
//! The daemon masks a terminal through it on the normal screen (item 205c), inside `mask_screen.rs`'s masker (item 205d).
use std::ops::Range;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use regex::Regex;
use unicode_width::UnicodeWidthChar;

use super::records;
use super::scanner::{ControlSequence, ControlSequenceScanner, ScannerSnapshot, State};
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

/// The most scanner events kept for one control sequence: more than the two a transparent control has.
const EVENTS_MAX: usize = 3;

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
    /// Whether a handover resumed inside an OSC or bare ESC whose payload did not cross (item 205g): an OSC's normal
    /// terminator (BEL, C1 ST, or 7-bit ST even when cut between ESC and `\`) cannot tell an OSC 8 hyperlink from
    /// another OSC, so an open masked value stays masked across that terminator rather than leaking.
    resumed_st: Option<State>,
    /// A UTF-8 character being read in text, and whether a flush already handed on its start.
    ch: Vec<u8>,
    ch_sent: bool,
    /// Whether the lines now are a private key block's body.
    block: bool,
    /// Whether the start of the line was trimmed while a masked value was still arriving, so the value's name is gone and
    /// what follows, up to a space or a quote, is that value and stays masked.
    cont: bool,
    /// The quote that opened the value `cont` stands for, when it is a quoted one: the value then ends at its matching
    /// quote, not at its first space, since the shared patterns let a quoted value hold spaces. Read only while `cont`.
    quote: Option<char>,
    /// Whether the text handed on so far ends inside a backslash escape of a double-quoted value (an odd run of backslashes
    /// at its end), so a `"` that comes first in what follows is part of the value and not its end. Read only while `cont`.
    /// Two readings are kept side by side: a handover cannot tell whether the cell before it stood for a backslash, so the
    /// value is followed both ways and ends only where both have ended. Equal everywhere else.
    esc: (bool, bool),
    /// Whether the value `cont` stands for has not started: a handover came straight after its name (`password=`), so the
    /// first byte that follows decides the delimiter (an opening quote makes it a quoted value, any other byte a bare one).
    /// Read only while `cont`, and cleared once text of the value has been handed on.
    pending: bool,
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
            resumed_st: None,
            ch: Vec::new(),
            ch_sent: false,
            block: false,
            cont: false,
            quote: None,
            esc: (false, false),
            pending: false,
            since: None,
        }
    }

    /// A masker for a terminal or a lane's stderr adopted in a handover, from the masked bytes its ring holds. The
    /// predecessor's line state does not travel (only its scanner's place inside a control sequence does, items 205f
    /// and 205g), so what the ring's last line shows is read for it: a line of only `•` is taken for a key block's row,
    /// so the body rows after it are masked as one, and an unended line that ends in `•` is taken for a value still
    /// arriving, so what follows it up to a space or a quote stays masked. This hides more than it must, never less.
    pub fn resumed(replay: &[u8]) -> Self {
        let mut m = Self::new();
        let tail = &replay[replay.len().saturating_sub(CONTEXT_MAX)..];
        let text = String::from_utf8_lossy(tail);
        let plain = ansi_controls().replace_all(&text, "");
        let mark = mask::mask_mark().chars().next().unwrap_or('*');
        let unended = !plain.ends_with('\n');
        let last = plain.trim_end_matches(['\r', '\n']).rsplit('\n').next().unwrap_or("").trim_end_matches('\r');
        m.block = !last.is_empty() && last.chars().all(|c| c == mark);
        // A value whose name is the last thing the ring shows (`password=`, `password="`) is still to come, and the successor
        // would read it as plain text with the name gone: the probes find the continuation the name asks for, so that is
        // carried as a value arriving, with its opening quote if the ring shows one, and no credential text travels.
        let awaited = unended && probed(last).iter().any(|s| s.start == last.len() && s.end > last.len());
        m.cont = unended && (last.ends_with(mark) || awaited);
        // The cells stand where the value was and its opening quote stays before them, so the successor knows where the
        // value ends without being handed any of its text.
        m.quote = last.trim_end_matches(mark).chars().next_back().filter(|c| matches!(c, '"' | '\''));
        // A cell may stand for a backslash the ring cannot show, so the first `"` after a handover could be an escaped one: it
        // is read as such. A value with no trailing backslash then also masks its real closing quote and the text up to the
        // next one on the line, which hides more, never less.
        // The other reading is that no backslash was there, so a `\"` pair that arrives whole after the handover is one escape.
        m.esc = (m.cont && m.quote == Some('"') && last.ends_with(mark), false);
        // The name came last and no quote has: the value's first byte is still to come and may be its opening quote.
        m.pending = m.cont && m.quote.is_none() && !last.ends_with(mark);
        m
    }

    /// Where the stream's bytes stand inside a control sequence, for a handover (item 205g); none in text. Only a CSI's
    /// or an escape's parameter and intermediate bytes (0x20 to 0x3f, at most 256) go with it, which hold no text; an
    /// OSC's or a device string's payload stays here, and any sequence carrying other bytes drops its buffer so the
    /// carried snapshot always satisfies [`records::valid_scanning`]. A character half read is not carried: the masker
    /// never hands its start on, so the reader never had it.
    pub fn scanning(&self) -> Option<ScannerSnapshot> {
        let s = self.scanner.snapshot();
        let sequence = match s.state {
            State::Ground => return None,
            State::Csi | State::Escape => s
                .sequence
                .filter(|seq| seq.len() <= 256 && seq.bytes().all(|b| (0x20..=0x3f).contains(&b))),
            State::Osc | State::String => None,
        };
        Some(ScannerSnapshot { state: s.state, sequence, utf8_remaining: 0, utf8_lead: 0 })
    }

    /// The predecessor stopped inside a control sequence whose start its flush handed on (items 205f and 205g): the
    /// scanner is put where it stood, so the sequence's rest is passed on as it comes and is never read as text. A state
    /// that is not [`records::valid_scanning`] is ignored, and the masker reads on from text.
    pub fn resume_scanning(&mut self, s: ScannerSnapshot) {
        if !records::valid_scanning(&s) {
            return;
        }
        self.resumed_st = matches!(s.state, State::Osc | State::Escape).then_some(s.state);
        self.scanner.restore(s);
        self.run_sent = true;
    }

    /// One batch of a terminal's output, read at `now`: what may be handed on now, masked. The end of the current line is
    /// held back while it could still be part of a key: its last run of token characters (letters, digits, `_`, `-`, `+`,
    /// `/`, `=`, `.`), anything a key's continuation would make the patterns mask (a value after a secret's name and `=`
    /// or `:`, a known prefix), a key the patterns already find there, and, in a key block, the whole unended line. More
    /// than [`HOLD_BYTES`] held is flushed at once.
    pub fn feed(&mut self, bytes: &[u8], now: Instant) -> Vec<u8> {
        let mut out = Vec::with_capacity(bytes.len() + 16);
        for &b in bytes {
            self.byte(b, &mut out);
        }
        if self.line.len() > self.sent {
            // Reading the line's spans may end a value's continuation; a flush that follows must read them again with
            // it still in force, or the rest of the value would pass as plain text.
            let cont = self.cont;
            let spans = self.line_spans();
            let end = self.hold_from(&spans);
            if self.line.len() - end > HOLD_BYTES {
                self.cont = cont;
                self.flush_into(&mut out);
            } else {
                self.emit(&spans, end, &mut out);
            }
        } else {
            // controls set aside at the line's end, with no text after them held
            self.emit(&[], self.line.len(), &mut out);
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

    fn holding(&self) -> bool {
        self.line.len() > self.sent || !self.ctls.is_empty() || !self.run.is_empty() || !self.ch.is_empty()
    }

    /// One byte, read as the scanner reads it.
    fn byte(&mut self, b: u8, out: &mut Vec<u8>) {
        let in_char = self.scanner.in_char();
        let events = &mut self.events;
        // Only the first few events can make a control transparent (`transparent` reads at most two), so the rest are not
        // kept: an unfinished OSC replaced again and again must not grow them without end.
        self.scanner.feed(&[b], |e| {
            if events.len() < EVENTS_MAX {
                events.push(e)
            }
        });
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
                if self.ch_sent {
                    out.push(b);
                } else {
                    self.ch.push(b);
                }
                if self.scanner.in_char() {
                    return;
                }
                let ch = std::mem::take(&mut self.ch);
                let sent = std::mem::replace(&mut self.ch_sent, false);
                if self.scanner.state() != State::Ground {
                    // a C1 control written in UTF-8 (U+009B, U+009D) opened a sequence
                    self.run = ch;
                    self.run_sent = sent;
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
            if !ch.is_empty() {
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
        let is_st = matches!(self.events.as_slice(), [ControlSequence::Escape(e, b'\\')] if e.is_empty());
        // A resumed OSC carries no payload across handover, so its end (BEL, C1 ST, or 7-bit ST even if the handover
        // cut between ESC and `\`) cannot prove it was not an OSC 8 hyperlink; keeping an already-open continuation
        // hides more, never less.
        let osc_end = match self.resumed_st.take() {
            Some(State::Osc) => self.events.is_empty() || is_st,
            Some(State::Escape) => is_st,
            _ => false,
        };
        let transparent = transparent(&self.events) || osc_end;
        self.events.clear();
        let bytes = std::mem::take(&mut self.run);
        if std::mem::replace(&mut self.run_sent, false) {
            // a flush handed it on already, and all the text before it
            if !transparent {
                self.line.clear();
                self.sent = 0;
                self.cont = false;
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
        self.line.clear();
        self.sent = 0;
        self.cont = false;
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
        // Pass a stack-backed single span for key-block body lines to avoid allocating a Vec per PTY line.
        if body {
            let span = 0..self.line.trim_end_matches(['\r', '\n']).len();
            self.emit(std::slice::from_ref(&span), self.line.len(), out);
        } else {
            let spans = self.line_spans();
            self.emit(&spans, self.line.len(), out);
        }
        if !body && mask::opens_key_block(&self.line) {
            self.block = true;
        }
        self.line.clear();
        self.sent = 0;
        self.cont = false;
        self.since = None;
    }

    /// What the patterns find in the current line, and, when its start was trimmed inside a masked value, the value's
    /// rest: every character up to the next space or quote (the value ends there), however plain it looks on its own.
    fn line_spans(&mut self) -> Vec<Range<usize>> {
        let mut spans = mask::mask_spans(&self.line);
        if self.cont {
            let from = self.sent.min(self.line.len());
            let (quote, skip) = self.value_start(from);
            let end = quote_end(&self.line[from + skip..], quote, self.esc).0.map(|k| from + skip + k);
            self.cont = end.is_none();
            spans.push(0..end.unwrap_or(self.line.len()));
            spans = merged(spans);
        }
        spans
    }

    /// The delimiter of the value `cont` stands for, and how many bytes at `from` are its opening quote and no part of the
    /// value, read without changing anything: a value that has not started is decided by its first byte, if it is here.
    fn value_start(&self, from: usize) -> (Option<char>, usize) {
        if !self.pending {
            return (self.quote, 0);
        }
        match self.line[from..].chars().next() {
            Some(c @ ('"' | '\'')) => (Some(c), 1),
            _ => (None, 0),
        }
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
        for s in probed(&self.line).iter().filter(|s| s.end > len) {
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
        self.flush_text(out);
        if !self.run.is_empty() {
            out.append(&mut self.run);
            self.run_sent = true;
        }
        // A half-read character stays held, not handed on: its end may complete a secret's value, and bytes sent now
        // could not be masked later. It passes when it ends (masked with its line) or is cut short (as a control).
        self.since = None;
    }

    /// The current line's text not yet handed on, masked as a flush masks it.
    fn flush_text(&mut self, out: &mut Vec<u8>) {
        let len = self.line.len();
        if self.sent == len {
            self.emit(&[], len, out);
        } else if self.block {
            let span = self.sent..len;
            self.emit(std::slice::from_ref(&span), len, out);
        } else {
            let mut all = self.line_spans();
            all.extend(probed(&self.line).into_iter().filter(|s| s.start < len).map(|s| s.start..s.end.min(len)));
            let spans = merged(all);
            self.emit(&spans, len, out);
        }
    }

    /// `line[sent..end]` handed on, with each part of `spans` in it written as cells, and the transparent controls up to
    /// `end`. A tab, `\r` or `\n` in a key stays as it is, so the cursor goes where it went; every other character becomes
    /// one `•` per cell it takes. The controls that stood inside a key go after its mask, in their order, so the colours
    /// after it are as they were.
    fn emit(&mut self, spans: &[Range<usize>], end: usize, out: &mut Vec<u8>) {
        if self.cont && end > self.sent {
            // the escape state moves on with what is handed on, so the next read of the value starts from the right one
            let (quote, skip) = self.value_start(self.sent);
            if self.pending {
                self.pending = false;
                self.quote = quote;
            }
            self.esc = quote_end(&self.line[self.sent + skip..end], self.quote, self.esc).1;
        }
        // Keep the encoded mask character on the stack so emitting PTY chunks never allocates a temporary Vec.
        let mut cell_buf = [0u8; 4];
        let cell = mask::mask_mark().chars().next().unwrap_or('*').encode_utf8(&mut cell_buf).as_bytes();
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
    fn trim(&mut self) {
        if self.sent <= CONTEXT_MAX {
            return;
        }
        // a masked value that reaches what was handed on goes on past the cut, without its name
        let sent = self.sent;
        // What a flush would mask too: a quoted value with spaces in it is no span of the patterns until its closing quote
        // comes, and is masked all the while by the probes, so a trim that read only the patterns would end it here.
        let mut spans = self.line_spans();
        let len = self.line.len();
        spans.extend(probed(&self.line).into_iter().filter(|s| s.start < len).map(|s| s.start..s.end.min(len)));
        let spans = merged(spans);
        // A continuation already under way carries its delimiter: the span of a batch that is only more value has no
        // opening quote in the line, and losing the delimiter here would end the value at its first inner space.
        let carried = if self.cont { self.quote } else { None };
        // the quote a span's value is inside: the one just before a fresh span, or one a carried span leaves open
        let quote_of = |line: &str, s: &Range<usize>| {
            // A fresh span is a value the patterns found, which starts just after the quote that opened it: that quote is
            // its delimiter, and an apostrophe inside a double-quoted value must not be read as one.
            if carried.is_none() {
                if let Some(q) = line[..s.start].chars().next_back().filter(|c| matches!(c, '"' | '\'')) {
                    return Some(q);
                }
            }
            let mut inside = carried;
            for c in line[s.clone()].chars() {
                match inside {
                    Some(q) if q == c => inside = None,
                    None if c == '"' || c == '\'' => inside = Some(c),
                    _ => {}
                }
            }
            inside
        };
        let open = spans.iter().find(|s| s.start < s.end && s.end >= sent);
        let quote = open.and_then(|s| quote_of(&self.line, s));
        // A fresh value's escape state is read over the value's own text up to the cut; a continuation already carries it.
        if let (false, Some(s)) = (self.cont, open) {
            let from = s.start.min(sent);
            self.esc = quote_end(&self.line[from..sent], quote, (false, false)).1;
        }
        self.cont = open.is_some();
        self.pending = false;
        self.quote = quote;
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

/// Where a value that began after `quote` ends in `text`: at the first unescaped matching quote, or at the first space or
/// quote of either kind when it began with none. A double-quoted value takes a backslash as escaping the character after
/// it, as the shared patterns do, so an escaped quote is part of the value. `esc` says `text` starts just after a
/// backslash; the second item is whether it ends just after one, for the batch that follows. Both readings of `esc` are
/// followed, and the value ends at the later of the two ends (never at one while the other goes on), so a reading that
/// cannot be told from the other never lets a value's rest out.
fn quote_end(text: &str, quote: Option<char>, esc: (bool, bool)) -> (Option<usize>, (bool, bool)) {
    let a = quote_end_one(text, quote, esc.0);
    if esc.0 == esc.1 {
        return (a.0, (a.1, a.1));
    }
    let b = quote_end_one(text, quote, esc.1);
    let end = match (a.0, b.0) {
        (Some(x), Some(y)) => Some(x.max(y)),
        _ => None,
    };
    (end, (a.1, b.1))
}

fn quote_end_one(text: &str, quote: Option<char>, esc: bool) -> (Option<usize>, bool) {
    let mut escaped = esc;
    for (k, c) in text.char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match quote {
            Some('"') if c == '\\' => escaped = true,
            Some(q) if c == q => return (Some(k), false),
            None if c.is_whitespace() || c == '"' || c == '\'' => return (Some(k), false),
            _ => {}
        }
    }
    (None, escaped)
}

/// Complete control sequences and any unfinished control sequence at the end of a ring's text (items 205f and 205g),
/// so a sequence cut at a handover does not hide a trailing mask cell or pending assignment on the ring's last line.
fn ansi_controls() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(concat!(
            r"\x1b\[[\x20-\x3f]*[@-~]",
            r"|\x1b\][^\x07\x1b\u{9c}]*(?:\x07|\x1b\\|\u{9c})?",
            r"|\x1b[PX^_][^\x1b\u{9c}]*(?:\x1b\\|\u{9c})?",
            r"|\x1b(?:\[[^\x40-\x7e\x18\x1a\x1b]*|[\x20-\x2f]*)$",
            r"|\u{9b}[\x20-\x3f]*[@-~]",
            r"|\u{9b}[^\x40-\x7e\x18\x1a\x1b\u{9c}]*$",
            r"|\u{9d}[^\x07\x1b\u{9c}]*(?:\x07|\x1b\\|\u{9c})?",
            r"|[\u{90}\u{98}\u{9e}\u{9f}][^\x1b\u{9c}]*(?:\x1b\\|\u{9c})?",
        ))
        .expect("controls")
    })
}

/// Whether a control sequence's events are a transparent control: SGR (`CSI ... m`) or an OSC 8 hyperlink, ended by BEL
/// or by ST (`ESC \`, which the scanner reports as an escape of its own).
fn transparent(events: &[ControlSequence]) -> bool {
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
pub(super) fn token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '+' | '/' | '=' | '.' | ':')
}

/// Whether a line in a private key block is part of its body: base64, a PEM header (`Proc-Type: 4,ENCRYPTED`) or blank,
/// as the shared `blocks` patterns read a body, with spaces or tabs before it and after it. Most PEM readers ignore blanks
/// at a line's end (RFC 7468), so a key line padded with them is still the key's, and refusing it ended the body there and
/// showed the lines after it until the END came (CodeRabbit on #1092). Prose of more than one word is still no body. The
/// blanks after the words are read only after words, never beside the blanks before them: the stand-in core's twin runs on
/// JavaScript's backtracking engine, where two runs of blanks around words that may be empty tried every way to split a
/// line of blanks between them, and the three copies are kept the same. A running turn's words mask such a body a line at a
/// time by it too (`agent_chat/stream.rs`, crpm9a), and the lane's dev-server preview reads its twin (`preview.rs`
/// `is_key_block_body`).
pub(crate) fn block_body(line: &str) -> bool {
    static BODY: OnceLock<Regex> = OnceLock::new();
    BODY.get_or_init(|| Regex::new(r"^[ \t]*(?:(?:[A-Za-z0-9+/=]+|[A-Za-z][A-Za-z-]*: [A-Za-z0-9,-]+)[ \t]*)?\r?\n?$").expect("block body"))
        .is_match(line)
}

/// The spans the patterns would find in `line` if a key's body went on after it: `line` with a few made-up continuations
/// (mixed case, lower-case hex, upper case, a number and a dash as Slack's app tokens start, a first part joined to a
/// second by a hyphen, dot or underscore, and mixed case closed by a double or a single quote, as a quoted value after a
/// secret's name is), each read by [`mask::mask_spans`]. Each is 72
/// characters, past the longest count the shared patterns ask of a body (60, xAI's). Built here, so no scanner reads the
/// source as holding a key.
pub(super) fn probed(line: &str) -> Vec<Range<usize>> {
    static PADS: OnceLock<[String; 10]> = OnceLock::new();
    let pads = PADS.get_or_init(|| {
        let mixed = "aB3dE5gH7jK9".repeat(6);
        // a composite key's second part, after a first part of 24 characters (Postman's and SendGrid's keys join two
        // parts by a hyphen or a dot, Resend's by an underscore after a first part of ten)
        let first = "aB3dE5gH7jK9".repeat(2);
        [
            "0a1b2c3d".repeat(9),
            "A1B2C3D4".repeat(9),
            format!("1-{mixed}"),
            format!("{mixed}\""),
            format!("{mixed}'"),
            format!("{first}-{mixed}"),
            format!("{first}.{mixed}"),
            format!("{first}_{mixed}"),
            format!("_{mixed}"),
            mixed,
        ]
    });
    merged(pads.iter().flat_map(|p| mask::mask_spans(&format!("{line}{p}"))).collect())
}

/// `spans` in order, with those that overlap or touch made one. A running turn's words join the masker's spans and a key block's
/// body by it too (`agent_chat/stream.rs`, crpm9a).
pub(crate) fn merged(mut spans: Vec<Range<usize>>) -> Vec<Range<usize>> {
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
