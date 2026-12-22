//! A running turn's streamed words, kept by the core while the turn runs (item 221j, `docs/decisions/221j-window-stream.md`).
//!
//! Streamed `delta` events are never journalled (`session_core/journal.rs`): the `message` after them repeats the words whole. So
//! while main's page is away (a reload, a crash), a lane's own window, which draws the lane from the journal, would show a running
//! turn without its words until the turn ended. Each chat's journal gate ([`super::adopt::JournalGate`]) therefore keeps the words of
//! its running turn here, in memory only, and a lane's window reads them beside the journal (`core_lane_stream`).
//!
//! - **What is kept** is what main's chat shows of the turn: the words since the latest point where its reducer starts the answer
//!   being written again (`state/reducer.ts`: a `message`, which repeats the words whole; a `tool.start`, after which what came before
//!   is commentary on the call; a `clarify.request`, whose note takes the words). [`Streamed::after`] counts those points in the turn,
//!   so the window puts the words exactly where the core heard them, and never beside the message that already holds them.
//! - **Masked before it is kept**: what the journal's own masker masks of the words as they are ([`crate::mask::mask_spans`]), and
//!   besides it the body of each private key block a line at a time, as the terminal masks one ([`shown`]). A key can arrive split
//!   across two pieces, so the newest words stay unsettled ([`STREAM_HOLD`] bytes at least, [`STREAM_HOLD_MAX`] at most) and are masked
//!   whole each time they are read. Older whole lines are settled as masked text only at a clean line end ([`Stream::settle`]): outside
//!   any key block, with at least [`SETTLE_LINES`] whole lines after it, and one no masking reads across, so the lines before it are
//!   masked with everything after them in reach and the words after it need nothing before it, now or once more words come. With no
//!   clean line end in reach the hold expires ([`Stream::expire`]): what it holds becomes one mask line, never let out as it is, and the
//!   stretch keeps nothing more until the answer starts again (crpm9a, `docs/decisions/crpm9a-stream-mask.md`). The unsettled words
//!   are the masker's state: they never leave this module unmasked, and are wiped with the rest.
//! - **Bounded** at [`STREAM_MAX`] UTF-8 bytes of masked words: past it the oldest whole lines go and [`Streamed::cut`] says so, as the
//!   journal's own limits keep the newest.
//! - **Dropped** at the turn's end (the journal then holds the final words, or the kept answer main's reducer makes from them), at the
//!   chat's exit and close, and with the app's process. It is never written anywhere.

use std::ops::Range;

use serde::Serialize;
use serde_json::Value;
use zeroize::Zeroizing;

use crate::mask::{key_block_begin, key_block_end, mask_mark, mask_secrets, mask_spans};
use crate::term_daemon::mask_stream::{block_body, merged};

/// The most masked words kept for one running turn, in UTF-8 bytes. Past it the oldest whole lines go and the read says it was cut.
pub const STREAM_MAX: usize = 64 * 1024;
/// The fewest newest words a settle leaves unsettled, in UTF-8 bytes: every line settled is masked with at least this much of what
/// follows it. What the shared patterns read across a line end is counted in lines, not bytes ([`SETTLE_LINES`]), and a private key
/// block can be longer still: a settle never cuts one ([`key_blocks`]).
pub const STREAM_HOLD: usize = 8 * 1024;
/// The most unsettled words, in UTF-8 bytes. One byte past it the oldest are settled, at the newest clean line end that leaves between
/// [`STREAM_HOLD`] and this many held ([`Stream::settle`]); with none in reach (one line longer than the reach, a key block open across
/// it) the hold expires and what it holds is masked as one mark, never let out as it is ([`Stream::expire`]).
pub const STREAM_HOLD_MAX: usize = 32 * 1024;
/// How many line ends a settle tries, newest first, before the hold expires.
const SETTLE_TRIES: usize = 32;
/// The fewest whole lines a settle leaves after the line end it settles at. No shared pattern but a key block's reads across more line
/// ends than this (a `ghp_…` or a key broken over lines takes four, `login` and its `password` on two lines one; the test
/// `no_pattern_but_a_key_blocks_reads_across_more_line_ends_than_a_settle_leaves` below holds it on every pattern), but one may
/// wait any distance along a line (`login alice`, a line of spaces, then `password …`). So a settle checked only against the words so
/// far would let a later piece finish a masking across it, with its first part settled out of reach (CodeRabbit on #1092). With this
/// many whole lines after it, all such a masking could read has come, and the check sees it.
pub(crate) const SETTLE_LINES: usize = 4;

/// What a lane's window reads of its lane's running turn (`core_lane_stream`).
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Streamed {
    /// The row id the core gave the turn (`turn_id` on its `turn.start`, item 221g).
    pub turn_id: String,
    /// How many points of the turn started the answer being written again before these words (a `message`, a `tool.start`, a
    /// `clarify.request`): the words follow the `after`-th of them in the journal, and come before the next.
    pub after: u32,
    /// The words, masked, the newest [`STREAM_MAX`] bytes.
    pub text: String,
    /// Older words of the same stretch went past the limit.
    pub cut: bool,
}

/// One chat's running turn's words. Kept inside the chat's journal gate, under its lock.
#[derive(Default)]
pub(crate) struct Stream {
    /// The running turn's row id; none while no turn the core numbered runs.
    turn: Option<String>,
    after: u32,
    /// Masked words, settled: whole lines, and the mark of an expired hold.
    settled: String,
    /// Newer words, not masked yet: the masker's state, read only through [`shown`].
    open: Zeroizing<String>,
    cut: bool,
    /// The hold expired ([`Stream::expire`]): the rest of this stretch of the answer is not kept, as nothing before it is left to
    /// mask it with.
    closed: bool,
}

/// A private key block in a running turn's words, from a line that opens one ([`key_block_begin`]).
struct Block {
    /// Where its BEGIN marker is.
    marker: Range<usize>,
    /// Where its body ends: the rest of the marker's line and the base64, PEM header or blank lines after it ([`block_body`]),
    /// as the terminal reads a body.
    body: usize,
    /// Where it ends: the end of the first END marker after it, or the end of the words while none has come. The shared `whole`
    /// pattern masks everything from a BEGIN marker to the END marker after it, however far apart (secrets.json), so no line end
    /// inside is settled.
    end: usize,
}

/// The private key blocks in `text`, oldest first, read a line at a time as the terminal reads them (`term_daemon/mask_stream.rs`):
/// a line that is not part of a body ends it, and may open the next.
fn key_blocks(text: &str) -> Vec<Block> {
    let mut blocks: Vec<Block> = Vec::new();
    // every BEGIN marker says PRIVATE KEY, so words without it have no block and skip the walk
    if !text.contains("PRIVATE KEY") {
        return blocks;
    }
    // Every END marker, found in one walk of the words, so each block finds the first one after its marker's line by a search
    // rather than by reading the rest of the words again (CodeRabbit on #1092). A marker never holds a line end, so none starts
    // before a line's start and ends after it: the first found from a line on is the first `key_block_end` finds there.
    let mut ends: Vec<Range<usize>> = Vec::new();
    let mut from = 0;
    while let Some(m) = key_block_end(&text[from..]) {
        ends.push(from + m.start..from + m.end);
        from += m.end;
    }
    let (mut at, mut in_body) = (0, false);
    for line in text.split_inclusive('\n') {
        let next = at + line.len();
        if in_body && block_body(line) {
            if let Some(block) = blocks.last_mut() {
                block.body = next;
            }
        } else {
            in_body = false;
            if let Some(marker) = key_block_begin(line) {
                // the marker's own line has no END marker after it, so the end is looked for from the next line on
                let end = ends.get(ends.partition_point(|e| e.start < next)).map_or(text.len(), |e| e.end);
                blocks.push(Block { marker: at + marker.start..at + marker.end, body: next, end });
                in_body = true;
            }
        }
        at = next;
    }
    blocks
}

/// `text` as a read shows it: what the journal's masker masks of it, read from the words as they are ([`mask_spans`]), and besides
/// that the body of each key block in it, a line at a time. The masker masks an ended block whole, but of a block whose END marker
/// has not come it masks only base64 lines right after the BEGIN marker, so a PEM header, or a body after one, would show while it
/// streams. The two are joined, not done one after the other: masking the body first took from the masker what it reads beside the
/// body, a `login` on the BEGIN marker's line before a `password` on the next or a key's first part before its rest, and the
/// password showed (CodeRabbit on #1092). So every byte either masks is masked, and once the END marker comes the block is masked
/// whole, as the journal masks it.
fn shown(text: &str) -> String {
    let blocks = key_blocks(text);
    if blocks.is_empty() {
        return mask_secrets(text);
    }
    let mut spans = mask_spans(text);
    for block in &blocks {
        let mut at = block.marker.end;
        for line in text[block.marker.end..block.body].split_inclusive('\n') {
            let words = line.trim_end_matches(['\n', '\r']).len();
            if !line[..words].trim().is_empty() {
                spans.push(at..at + words);
            }
            at += line.len();
        }
    }
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    for span in merged(spans) {
        out.push_str(&text[last..span.start]);
        out.push_str(mask_mark());
        last = span.end;
    }
    out.push_str(&text[last..]);
    out
}

/// The line ends of `text` from `from` to `to` bytes, newest first, but those inside a key block ([`Block::end`]).
fn line_ends<'a>(text: &'a str, from: usize, to: usize, blocks: &[Block]) -> impl Iterator<Item = usize> + 'a {
    // a line end is one byte that is never part of another character, so the place after it is always a character's start
    let bytes = &text.as_bytes()[..to.min(text.len())];
    // The blocks' places, made one where they overlap, are walked newest first beside the line ends, so each line end is checked
    // against one place, not against every block before it (CodeRabbit on #1092): `k` counts the places that start before it.
    let inside = merged(blocks.iter().map(|b| b.marker.start..b.end).collect());
    let mut k = inside.len();
    (0..bytes.len()).rev().filter(move |&i| bytes[i] == b'\n').map(|i| i + 1).take_while(move |&p| p >= from).filter(move |&p| {
        while k > 0 && inside[k - 1].start >= p {
            k -= 1;
        }
        !(k > 0 && p < inside[k - 1].end)
    })
}

impl Stream {
    /// Hear one of the chat's events, in the order the chat sent them, before the journal does.
    pub(crate) fn observe(&mut self, event: &Value) {
        match event.get("event").and_then(Value::as_str) {
            Some("turn.start") => {
                self.clear();
                self.after = 0;
                // only a turn the core numbered: its id is the one the window's fold names the turn's row by
                self.turn = event
                    .get("turn_id")
                    .and_then(Value::as_str)
                    .filter(|id| !id.is_empty() && id.len() <= crate::session_core::turns::ROW_ID_MAX)
                    .map(str::to_string);
            }
            Some("turn.end" | "exit") => self.drop_turn(),
            Some("message" | "tool.start" | "clarify.request") if self.turn.is_some() => {
                self.clear();
                self.after = self.after.saturating_add(1);
            }
            Some("delta") if self.turn.is_some() => {
                if let Some(text) = event.get("text").and_then(Value::as_str) {
                    self.push(text);
                }
            }
            _ => {}
        }
    }

    /// The turn is over, or the chat is: nothing is kept.
    pub(crate) fn drop_turn(&mut self) {
        self.clear();
        self.turn = None;
        self.after = 0;
    }

    fn clear(&mut self) {
        self.settled = String::new();
        self.open = Zeroizing::new(String::new());
        self.cut = false;
        self.closed = false;
    }

    fn push(&mut self, text: &str) {
        if self.closed {
            return;
        }
        self.open.push_str(text);
        if self.open.len() > STREAM_HOLD_MAX {
            self.settle();
        }
    }

    /// Settle the older unsettled words as masked text, at the newest clean line end that leaves between [`STREAM_HOLD`] and
    /// [`STREAM_HOLD_MAX`] bytes held: outside every key block ([`key_blocks`]), with at least [`SETTLE_LINES`] whole lines after it,
    /// and where masking the lines before it and the words after it apart gives exactly what masking them together does, so no
    /// masking reads across it, now or once more words come. A line end only: a pattern may wait any distance along one line for
    /// what it masks (a value after its name and a run of spaces, a password at the end of a long command), so a line is settled
    /// only when it has ended. With no clean line end in reach, the hold expires.
    fn settle(&mut self) {
        let text = &*self.open;
        let (lo, hi) = (text.len() - STREAM_HOLD_MAX, text.len() - STREAM_HOLD);
        let blocks = key_blocks(text);
        let whole = shown(text);
        // the newest line end with SETTLE_LINES whole lines after it, or none (0) while fewer have ended
        let decided = text.bytes().enumerate().rev().filter(|&(_, b)| b == b'\n').nth(SETTLE_LINES).map_or(0, |(i, _)| i + 1);
        let mut clean = None;
        for p in line_ends(text, lo, hi.min(decided), &blocks).take(SETTLE_TRIES) {
            let tail = shown(&text[p..]);
            if !whole.ends_with(&tail) {
                continue;
            }
            let head = shown(&text[..p]);
            if head.len() + tail.len() == whole.len() && whole.starts_with(&head) {
                clean = Some((p, head));
                break;
            }
        }
        match clean {
            Some((p, head)) => {
                let rest = Zeroizing::new(self.open[p..].to_string());
                self.settled.push_str(&head);
                self.open = rest;
                self.trim();
            }
            None => self.expire(&whole, hi, &blocks),
        }
    }

    /// The hold expired with no clean line end in reach: what it holds is masked as one mark on its own line, never let out as it is,
    /// and the rest of this stretch of the answer is not kept (until a `message`, `tool.start` or `clarify.request` starts it again,
    /// or the turn ends), as nothing it held is left to mask what follows with. Of what it held, only the whole lines before the
    /// newest line end at least [`STREAM_HOLD`] before its end that masking them alone shows as masking everything does are kept.
    fn expire(&mut self, whole: &str, hi: usize, blocks: &[Block]) {
        let text = &*self.open;
        let head = line_ends(text, 0, hi, blocks)
            .take(SETTLE_TRIES)
            .map(|p| shown(&text[..p]))
            .find(|head| whole.starts_with(head.as_str()))
            .unwrap_or_default();
        self.settled.push_str(&head);
        if !self.settled.is_empty() && !self.settled.ends_with('\n') {
            self.settled.push('\n');
        }
        self.settled.push_str(mask_mark());
        self.settled.push('\n');
        self.open = Zeroizing::new(String::new());
        self.closed = true;
        self.trim();
    }

    /// Keep the newest [`STREAM_MAX`] bytes of the settled words, whole lines, and remember that older ones went.
    fn trim(&mut self) {
        let (kept, cut) = newest(&self.settled, STREAM_MAX);
        if cut {
            self.settled = kept.to_string();
            self.cut = true;
        }
    }

    /// What a read needs, cloned under the chat's lock so the masking runs after it ([`Taken::read`]). None while no numbered turn runs.
    pub(crate) fn take(&self) -> Option<Taken> {
        Some(Taken { turn_id: self.turn.clone()?, after: self.after, settled: self.settled.clone(), open: self.open.clone(), cut: self.cut })
    }

    /// The running turn's words as a window reads them ([`Stream::take`] then [`Taken::read`]).
    #[cfg(test)]
    pub(crate) fn read(&self) -> Option<Streamed> {
        self.take().and_then(Taken::read)
    }
}

/// A running turn's words as they were when read, the newest not masked yet: it never leaves this module but through [`Taken::read`].
pub(crate) struct Taken {
    turn_id: String,
    after: u32,
    settled: String,
    open: Zeroizing<String>,
    cut: bool,
}

impl Taken {
    /// The words, masked, or none when the turn has said nothing since the last point that started its answer again. The same words
    /// for the same state, however often it is read.
    pub(crate) fn read(self) -> Option<Streamed> {
        let mut text = self.settled;
        text.push_str(&shown(&self.open));
        if text.is_empty() {
            return None;
        }
        let (kept, cut) = newest(&text, STREAM_MAX);
        Some(Streamed { turn_id: self.turn_id, after: self.after, text: kept.to_string(), cut: self.cut || cut })
    }
}

/// The newest at most `max` bytes of `text`, starting at a whole line when one starts within them, and whether anything went.
fn newest(text: &str, max: usize) -> (&str, bool) {
    if text.len() <= max {
        return (text, false);
    }
    let mut from = text.len() - max;
    while !text.is_char_boundary(from) {
        from += 1;
    }
    let rest = &text[from..];
    // whole lines are what the window shows of an answer being written, so a cut starts at a line: here when one starts here (the
    // first line that fits is kept, CodeRabbit on #1092), else at the next one when there is one
    if text.as_bytes()[from - 1] == b'\n' {
        return (rest, true);
    }
    let rest = match rest.find('\n') {
        Some(i) if i + 1 < rest.len() => &rest[i + 1..],
        _ => rest,
    };
    (rest, true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn started(id: &str) -> Stream {
        let mut s = Stream::default();
        s.observe(&json!({"event": "turn.start", "turn": 1, "turn_id": id}));
        s
    }

    fn delta(s: &mut Stream, text: &str) {
        s.observe(&json!({"event": "delta", "text": text}));
    }

    #[test]
    fn a_running_turns_words_are_kept_and_read_the_same_twice() {
        let mut s = started("ct-0000000000000001-1");
        assert_eq!(s.read(), None, "nothing said yet");
        delta(&mut s, "Hello ");
        delta(&mut s, "there\nsecond line");
        let first = s.read().expect("words");
        assert_eq!(first, Streamed { turn_id: "ct-0000000000000001-1".into(), after: 0, text: "Hello there\nsecond line".into(), cut: false });
        assert_eq!(s.read(), Some(first), "a second read gives the same words");
    }

    #[test]
    fn a_turn_the_core_did_not_number_keeps_nothing() {
        let mut s = Stream::default();
        s.observe(&json!({"event": "turn.start", "turn": 1}));
        delta(&mut s, "words");
        assert_eq!(s.read(), None);
        let mut long = Stream::default();
        long.observe(&json!({"event": "turn.start", "turn_id": "x".repeat(crate::session_core::turns::ROW_ID_MAX + 1)}));
        delta(&mut long, "words");
        assert_eq!(long.read(), None, "an id past the core's own length is none of the core's");
        // a delta before any turn started is kept nowhere
        let mut none = Stream::default();
        delta(&mut none, "early");
        assert_eq!(none.read(), None);
    }

    #[test]
    fn the_words_go_at_the_turns_end_its_exit_and_close() {
        for end in [json!({"event": "turn.end", "outcome": "done"}), json!({"event": "exit"})] {
            let mut s = started("ct-0000000000000001-2");
            delta(&mut s, "said");
            s.observe(&end);
            assert_eq!(s.read(), None);
            // and nothing after it is kept until the next numbered turn starts
            delta(&mut s, "late");
            assert_eq!(s.read(), None);
        }
        let mut s = started("ct-0000000000000001-3");
        delta(&mut s, "said");
        s.drop_turn();
        assert_eq!(s.read(), None, "the chat's close");
    }

    #[test]
    fn each_point_that_starts_the_answer_again_clears_the_words_and_is_counted() {
        let mut s = started("ct-0000000000000001-4");
        delta(&mut s, "Let me look.");
        s.observe(&json!({"event": "tool.start", "tool_id": "t1", "name": "read"}));
        assert_eq!(s.read(), None, "words before a tool call are its commentary");
        delta(&mut s, "Found it.");
        assert_eq!(s.read().map(|r| (r.after, r.text)), Some((1, "Found it.".into())));
        s.observe(&json!({"event": "message", "id": "m1", "text": "Found it."}));
        assert_eq!(s.read(), None, "the message holds them now");
        delta(&mut s, "More");
        s.observe(&json!({"event": "clarify.request", "request_id": "r1"}));
        delta(&mut s, "after");
        assert_eq!(s.read().map(|r| (r.after, r.text)), Some((3, "after".into())));
        // a new turn starts the count again
        s.observe(&json!({"event": "turn.start", "turn": 2, "turn_id": "ct-0000000000000001-5"}));
        delta(&mut s, "x");
        assert_eq!(s.read().map(|r| (r.turn_id, r.after)), Some(("ct-0000000000000001-5".into(), 0)));
    }

    /// A key split across two pieces, at every byte, is masked when read, as the journal masks the whole message.
    #[test]
    fn a_key_split_across_pieces_is_masked_at_every_split() {
        let key = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl";
        let said = format!("the key is {key} ok");
        let expected = crate::mask::mask_secrets(&said);
        assert!(!expected.contains(key), "the masker masks the key whole");
        for at in 1..said.len() {
            if !said.is_char_boundary(at) {
                continue;
            }
            let mut s = started("ct-0000000000000001-6");
            delta(&mut s, &said[..at]);
            delta(&mut s, &said[at..]);
            let read = s.read().expect("words").text;
            assert_eq!(read, expected, "split at {at}");
            // a half alone read before the rest came is masked too, or shows no part that the whole masks as a key
            let mut half = started("ct-0000000000000001-6");
            delta(&mut half, &said[..at]);
            assert_eq!(half.read().map(|r| r.text).unwrap_or_default(), crate::mask::mask_secrets(&said[..at]));
        }
    }

    /// A key that straddles the point where older words are settled is masked whole: the settle keeps it unsettled.
    #[test]
    fn a_key_across_the_settle_point_is_masked_whole() {
        let key = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl";
        let mut s = started("ct-0000000000000001-7");
        // lines of filler, then a key split over two pieces, then enough to make the hold settle
        let filler = "plain words of an answer\n".repeat(STREAM_HOLD_MAX / 25);
        delta(&mut s, &filler);
        delta(&mut s, &format!("token {}", &key[..20]));
        delta(&mut s, &format!("{} done\n", &key[20..]));
        delta(&mut s, &"more words after it\n".repeat(STREAM_HOLD / 10));
        let read = s.read().expect("words").text;
        assert!(!read.contains(key) && !read.contains(&key[..20]) && !read.contains(&key[20..]), "no part of the key shows");
        assert!(s.open.len() <= STREAM_HOLD_MAX, "the hold settled");
    }

    /// A private key block streamed a line at a time, past the hold, is masked: no line of its body shows.
    #[test]
    fn a_key_block_past_the_hold_is_masked() {
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n".repeat(8);
        let block = format!("-----BEGIN PRIVATE KEY-----\n{body}-----END PRIVATE KEY-----\n");
        let mut s = started("ct-0000000000000001-8");
        delta(&mut s, &"words before\n".repeat(STREAM_HOLD_MAX / 13 - 40));
        for line in block.split_inclusive('\n') {
            delta(&mut s, line);
        }
        delta(&mut s, &"words after\n".repeat(STREAM_HOLD / 12 + 10));
        let read = s.read().expect("words").text;
        assert!(!read.contains("MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj"), "the block's body is masked");
    }

    /// A provider-prefixed key, built here so no scanner reads the source as holding one.
    const KEY: &str = "sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789AbCdEfGhIjKl";

    /// Words of exactly `n` bytes that no pattern finds anything in, with blanks and no line end.
    fn words(n: usize) -> String {
        let mut w = "word ".repeat(n / 5);
        w.push_str(&" ".repeat(n % 5));
        w
    }

    /// Lines of words of exactly `n` bytes that no pattern finds anything in, the last of them blanks with no line end yet.
    fn lines(n: usize) -> String {
        let line = "plain words of an answer\n";
        let mut w = line.repeat(n / line.len());
        w.push_str(&" ".repeat(n % line.len()));
        w
    }

    /// What a read gives once the hold has expired with nothing before it: the one mark on its own line.
    fn expired() -> String {
        format!("{}\n", mask_mark())
    }

    /// Whether `read` shows six characters or more in a row of the key's secret part.
    fn shows_key(read: &str) -> bool {
        let secret = &KEY["sk-ant-api03-".len()..];
        (0..=secret.len() - 6).any(|i| read.contains(&secret[i..i + 6]))
    }

    /// CodeRabbit on #1055 (crpm9a): 32760 spaces and the first 20 characters of a key in one piece, which takes the hold past its most
    /// with no line end to settle at, then the key's rest. Settling everything held, masked, then read the rest with nothing before it,
    /// and the key's last 41 characters showed. Now the hold expires: what it held reads as one mark, and the key's rest is not kept.
    #[test]
    fn the_threads_key_split_past_the_holds_most_is_masked() {
        let mut s = started("ct-0000000000000001-10");
        let spaces = " ".repeat(32760);
        delta(&mut s, &format!("{spaces}{}", &KEY[..20]));
        assert_eq!(s.read().expect("words").text, expired());
        delta(&mut s, &KEY[20..]);
        let read = s.read().expect("words").text;
        assert!(!shows_key(&read), "no part of the key shows: {:?}", read.trim_start());
        assert_eq!(read, expired(), "the rest of the stretch is not kept");
        assert!(s.open.is_empty());
    }

    /// CodeRabbit on #1055 (crpm9a), its second input: a private key block whose BEGIN line ends the piece that takes the hold past its
    /// most, with no line end before the hold's edge, then its body a line at a time and its END. No line of the body shows at any read.
    #[test]
    fn a_key_block_begun_as_the_hold_passes_its_most_is_masked() {
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
        let mut s = started("ct-0000000000000001-11");
        delta(&mut s, &format!("{}-----BEGIN PRIVATE KEY-----", " ".repeat(32760)));
        for _ in 0..8 {
            delta(&mut s, &format!("\n{body}"));
            assert!(!s.read().expect("words").text.contains(&body[..16]), "the body is masked as it streams");
        }
        delta(&mut s, "\n-----END PRIVATE KEY-----\nafter\n");
        assert_eq!(s.read().expect("words").text, expired());
    }

    /// A key split at every byte across the point where the hold passes its most. After words with no line end the hold expires, so
    /// every split reads as the one mark; after whole lines it settles at a line end, and every split reads as the journal's masker
    /// masks all the words. No part of the key shows either way.
    #[test]
    fn a_key_split_at_every_byte_across_the_holds_most_is_masked() {
        let said = format!("the key is {KEY} ok");
        for (before, expected) in [
            (words(STREAM_HOLD_MAX), expired()),
            (lines(STREAM_HOLD_MAX), crate::mask::mask_secrets(&format!("{}{said}", lines(STREAM_HOLD_MAX)))),
        ] {
            assert!(!shows_key(&expected));
            for at in 0..=said.len() {
                let mut s = started("ct-0000000000000001-12");
                delta(&mut s, &format!("{before}{}", &said[..at]));
                delta(&mut s, &said[at..]);
                let read = s.read().expect("words").text;
                assert!(!shows_key(&read), "split at {at}: {}", &read[read.len().saturating_sub(80)..]);
                assert_eq!(read, expected, "split at {at}");
                assert!(s.open.len() <= STREAM_HOLD_MAX);
            }
        }
    }

    /// A private key block whose body is longer than the hold's reach, a line at a time: every place the hold could settle at is in the
    /// block, so the hold expires. No line of the body shows at any read, the words before the block stay, and once the answer starts
    /// again (a message) its words show.
    #[test]
    fn a_key_block_open_across_the_holds_most_is_masked() {
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
        let mut s = started("ct-0000000000000001-13");
        delta(&mut s, "Here is the key:\n-----BEGIN PRIVATE KEY-----\n");
        for i in 0..STREAM_HOLD_MAX / 65 + 200 {
            delta(&mut s, &format!("{body}\n"));
            if i % 64 == 0 {
                assert!(!s.read().expect("words").text.contains(&body[..16]), "line {i}");
            }
            assert!(s.open.len() <= STREAM_HOLD_MAX);
        }
        delta(&mut s, "-----END PRIVATE KEY-----\nThat was it.\n");
        let read = s.read().expect("words").text;
        assert!(!read.contains(&body[..16]), "{}", &read[read.len().saturating_sub(200)..]);
        assert!(read.starts_with("Here is the key:\n"), "{}", &read[..read.len().min(200)]);
        s.observe(&json!({"event": "message", "id": "m1", "text": "done"}));
        delta(&mut s, "Next.\n");
        assert_eq!(s.read().map(|r| r.text), Some("Next.\n".into()));
    }

    /// A named value longer than the hold's reach (`token=` and 46 KiB with no break), in pieces: the line has no end to settle at, so
    /// the hold expires, and the value's rest, still to come, is not kept.
    #[test]
    fn a_value_longer_than_the_holds_reach_never_shows() {
        let piece = "AbCdEfGh0123456789".repeat(64);
        let mut s = started("ct-0000000000000001-14");
        delta(&mut s, "Set it with token=");
        for i in 0..40 {
            delta(&mut s, &piece);
            assert!(!s.read().expect("words").text.contains("AbCdEfGh0123"), "piece {i}");
            assert!(s.open.len() <= STREAM_HOLD_MAX);
        }
        delta(&mut s, " and that is all.\n");
        assert_eq!(s.read().expect("words").text, expired());
    }

    /// The hold's most: words of exactly `STREAM_HOLD_MAX` bytes are all held, and read as the journal masks them. One byte more of
    /// whole lines settles the oldest at a line end and leaves between `STREAM_HOLD` and `STREAM_HOLD_MAX` held, and a key whose first
    /// part ended the words is masked whole once its rest comes; one byte more of a line with no end expires the hold.
    #[test]
    fn the_hold_at_its_most_and_one_past_it() {
        let mut at = started("ct-0000000000000001-15");
        let first = format!("{}{}", lines(STREAM_HOLD_MAX - 20), &KEY[..20]);
        assert_eq!(first.len(), STREAM_HOLD_MAX);
        delta(&mut at, &first);
        assert_eq!((at.settled.len(), at.open.len()), (0, STREAM_HOLD_MAX), "at the most nothing is settled");
        assert_eq!(at.read().expect("words").text, crate::mask::mask_secrets(&first));
        delta(&mut at, &KEY[20..]);
        assert_eq!(at.read().expect("words").text, crate::mask::mask_secrets(&format!("{}{KEY}", lines(STREAM_HOLD_MAX - 20))));
        let mut past = started("ct-0000000000000001-15");
        delta(&mut past, &format!("{}{}", lines(STREAM_HOLD_MAX - 19), &KEY[..20]));
        assert!(!past.closed && past.settled.ends_with('\n'), "one past it settles whole lines");
        assert!((STREAM_HOLD..=STREAM_HOLD_MAX).contains(&past.open.len()), "and leaves the hold between its least and most: {}", past.open.len());
        delta(&mut past, &KEY[20..]);
        let read = past.read().expect("words").text;
        assert!(!shows_key(&read));
        assert_eq!(read, crate::mask::mask_secrets(&format!("{}{KEY}", lines(STREAM_HOLD_MAX - 19))));
        let mut line = started("ct-0000000000000001-15");
        delta(&mut line, &words(STREAM_HOLD_MAX));
        assert_eq!(line.read().expect("words").text, words(STREAM_HOLD_MAX), "a line at the most is held");
        delta(&mut line, "w");
        assert_eq!((line.read().expect("words").text, line.closed), (expired(), true), "one past it expires the hold");
    }

    /// A key broken over two lines whose first line ends where the hold would settle: the words before that line end, masked alone,
    /// mask the first line as the whole masks it, but the second line masked alone shows. So the hold settles at another line end.
    #[test]
    fn a_key_broken_over_lines_at_the_settle_point_is_masked_whole() {
        let second = "Zm9vYmFyQkFaMTIzNDU2Nzg5";
        assert_eq!(crate::mask::mask_secrets(second), second, "masked alone the second line shows");
        let line = "plain words of an answer\n";
        let said = format!("{}{KEY}\n{second}\n{}", line.repeat(981), line.repeat(327));
        // the newest line end at least STREAM_HOLD before the end is the one after the key's first line
        let edge = said.len() - STREAM_HOLD;
        assert!(said.len() > STREAM_HOLD_MAX && said[..edge].rfind('\n') == Some(line.len() * 981 + KEY.len()));
        let mut s = started("ct-0000000000000001-16");
        delta(&mut s, &said);
        let read = s.read().expect("words").text;
        assert!(!read.contains(second) && !shows_key(&read));
        assert_eq!(read, crate::mask::mask_secrets(&said));
    }

    /// `.netrc`'s login and password on two lines, the login's line ending where the hold would settle: masked alone, the password's line
    /// shows its password, which the masker masks only after a login. So the hold settles at another line end.
    #[test]
    fn a_password_after_its_login_across_the_settle_point_is_masked() {
        let login = "machine example.com login alice\n";
        let password = "password hunter2secret\n";
        assert!(crate::mask::mask_secrets(&format!("{login}{password}")).contains("password ••••"));
        assert_eq!(crate::mask::mask_secrets(password), password);
        let line = "plain words of an answer\n";
        let said = format!("{}{login}{password}{}", line.repeat(982), line.repeat(327));
        let edge = said.len() - STREAM_HOLD;
        assert!(said.len() > STREAM_HOLD_MAX && said[..edge].rfind('\n') == Some(line.len() * 982 + login.len() - 1));
        let mut s = started("ct-0000000000000001-17");
        delta(&mut s, &said);
        let read = s.read().expect("words").text;
        assert!(!read.contains("hunter2secret"), "the password never shows");
        assert_eq!(read, crate::mask::mask_secrets(&said));
    }

    /// An encrypted private key block streamed before its END line: the journal's masker masks such a body only once the END has come
    /// (its lines after the PEM headers are not base64 right after the BEGIN line), so it is masked a line at a time as it streams, as the
    /// terminal masks one. Once the END has come, it reads as the journal masks it.
    #[test]
    fn an_unended_key_blocks_body_is_masked_as_it_streams() {
        let begin = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n";
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n";
        let mut s = started("ct-0000000000000001-18");
        delta(&mut s, &format!("The key:\n{begin}"));
        delta(&mut s, body);
        delta(&mut s, &body[..20]);
        let read = s.read().expect("words").text;
        assert!(!read.contains("MIIEvQIB") && !read.contains("AES-128-CBC,0123"), "{read:?}");
        assert!(read.starts_with("The key:\n"));
        delta(&mut s, &body[20..]);
        let end = "-----END RSA PRIVATE KEY-----\nafter\n";
        delta(&mut s, end);
        let all = format!("The key:\n{begin}{body}{body}{end}");
        assert_eq!(s.read().expect("words").text, crate::mask::mask_secrets(&all));
    }

    /// CodeRabbit on #1092: a body line with blanks after its base64, which most PEM readers ignore, is a line of the body still, read
    /// before the END has come. Refused, it ended the body there, so it and every body line after it showed until the END came.
    #[test]
    fn a_body_line_padded_with_blanks_keeps_an_unended_block_masked() {
        let begin = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n";
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
        let said = format!("The key:\n{begin}{body}  \t \n{body}\n");
        assert!(block_body(&format!("{body} \t\r\n")) && !block_body("a line of prose  \n"), "prose is still no body");
        let mut s = started("ct-0000000000000001-23");
        delta(&mut s, &said);
        let read = s.read().expect("words").text;
        assert!(!read.contains("MIIEvQIB") && !read.contains("C7VJTUt9Us8cKj"), "{read:?}");
        assert!(read.starts_with("The key:\n"));
        assert_eq!(key_blocks(&said).iter().map(|b| b.body).collect::<Vec<_>>(), [said.len()]);
    }

    /// CodeRabbit on #1092: bullets the words held before a masked value, in words that also hold a key block, read as the journal
    /// masks them. Read from the text, the bullets looked like the curl pass's own mask, and the read showed `curl ••••` alone.
    #[test]
    fn bullets_the_words_held_beside_a_key_block_read_as_the_masker_masks_them() {
        let m = mask_mark();
        let mut s = started("ct-0000000000000001-24");
        delta(&mut s, &format!("curl {m} -u user:demo\n-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n"));
        let read = s.read().expect("words").text;
        assert!(read.starts_with(&format!("curl {m} -u user:{m}\n")), "{read:?}");
    }

    /// A line that holds a whole key block, its line ends escaped as in a JSON value, and then begins another opens the second: its
    /// encrypted body is masked a line at a time as it streams, and it is a block no settle falls in. Only the line's first BEGIN
    /// marker was read before, and the END after it refused the line, so the second block's headers and body showed.
    #[test]
    fn a_block_begun_after_a_whole_block_on_its_line_is_held() {
        let whole = "-----BEGIN PRIVATE KEY-----\\nMIIEvQIBADANBgkqhkiG9w0B\\n-----END PRIVATE KEY-----";
        let begin = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF\n\n";
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj\n";
        let said = format!("{{\"key\": \"{whole}\"}} {begin}{body}");
        let mut s = started("ct-0000000000000001-22");
        delta(&mut s, &said);
        let read = s.read().expect("words").text;
        assert!(!read.contains("AES-128-CBC,0123") && !read.contains("C7VJTUt9Us8cKj") && !read.contains("MIIEvQ"), "{read:?}");
        let blocks = key_blocks(&said);
        assert_eq!(blocks.iter().map(|b| &said[b.marker.clone()]).collect::<Vec<_>>(), ["-----BEGIN RSA PRIVATE KEY-----"]);
    }

    /// CodeRabbit on #1092: a `.netrc` login on a private key block's BEGIN line and its password on the next line, which ends the
    /// block's body. Masking the body first took the login from the masker, and the password showed. Joined, the password is masked
    /// as the journal masks it, and the BEGIN line's rest as a body is; so is a key's first part on that line before its rest on the
    /// next, which is no line of a body.
    #[test]
    fn what_the_masker_reads_beside_a_key_blocks_body_stays_masked() {
        let m = mask_mark();
        let netrc = "-----BEGIN PRIVATE KEY----- machine example.com login alice\npassword hunter2secret\n";
        assert!(!crate::mask::mask_secrets(netrc).contains("hunter2secret"), "the journal's masker masks it");
        let mut s = started("ct-0000000000000001-19");
        delta(&mut s, netrc);
        assert_eq!(s.read().expect("words").text, format!("{m}\npassword {m}\n"));
        let piece = "Ij_Kl0123456789AbCd";
        let split = format!("-----BEGIN PRIVATE KEY----- {}\n{piece}\n", &KEY[..24]);
        assert!(!block_body(&format!("{piece}\n")) && !crate::mask::mask_secrets(&split).contains(piece), "a key's rest the masker masks");
        let mut s = started("ct-0000000000000001-19");
        delta(&mut s, &split);
        let read = s.read().expect("words").text;
        assert!(!read.contains(piece) && !shows_key(&read), "{read:?}");
    }

    /// CodeRabbit on #1092, the order things come in: lines, a `.netrc` login line and a line of spaces with no end yet, past the hold's
    /// most, then the password in the next piece. The login line's end was a clean place to settle while the password had not come, so
    /// it was settled, and the password, masked with nothing before it, showed. A settle now leaves SETTLE_LINES whole lines after it,
    /// the login's among them, so the password is masked with its login.
    #[test]
    fn a_password_that_comes_after_a_settle_is_masked_with_its_login() {
        let said = format!("{}machine example.com login alice\n{}", "plain words of an answer\n".repeat(1024), " ".repeat(8193));
        assert!(said.len() > STREAM_HOLD_MAX);
        let mut s = started("ct-0000000000000001-20");
        delta(&mut s, &said);
        assert!(!s.settled.is_empty() && !s.closed, "the hold settled");
        delta(&mut s, "password hunter2secret\n");
        let read = s.read().expect("words").text;
        assert!(!read.contains("hunter2secret"), "{:?}", read.trim_start_matches("plain words of an answer\n").trim_start());
        assert_eq!(read, crate::mask::mask_secrets(&format!("{said}password hunter2secret\n")));
    }

    /// The settle's line limit: a line end with exactly SETTLE_LINES whole lines after it is settled at. With one line fewer after it,
    /// no line end in reach has enough, and the hold expires, keeping the whole lines before it.
    #[test]
    fn a_settle_leaves_settle_lines_whole_lines_and_one_fewer_expires() {
        let first = format!("{}\n", "a".repeat(4096));
        for after in [SETTLE_LINES, SETTLE_LINES - 1] {
            let ended = "x\n".repeat(after);
            let rest = words(STREAM_HOLD_MAX + 1 - first.len() - ended.len());
            let mut s = started("ct-0000000000000001-21");
            delta(&mut s, &format!("{first}{ended}{rest}"));
            if after == SETTLE_LINES {
                assert_eq!((s.settled.as_str(), s.closed, s.open.len()), (first.as_str(), false, ended.len() + rest.len()));
            } else {
                assert_eq!((s.settled.clone(), s.closed), (format!("{first}{ended}{}\n", mask_mark()), true));
            }
        }
    }

    /// The blocks' ends found in one walk are the ends a search from each block's next line finds, and the line ends a settle may
    /// take, walked beside the blocks' merged places, are the line ends outside every block (CodeRabbit on #1092): on ended blocks,
    /// unended ones, an END before the next BEGIN and after it, and many blocks before a long open one.
    #[test]
    fn the_blocks_and_line_ends_found_in_one_walk_are_those_a_search_finds() {
        let (begin, end, body) = ("-----BEGIN PRIVATE KEY-----\n", "-----END PRIVATE KEY-----\n", "MIIEvQIBADANBgkqhkiG9w0B\n");
        let mut texts = vec![
            format!("a\n{begin}{body}{end}b\n{begin}{body}c\n"),
            format!("{begin}{body}{begin}{body}{end}after\n{end}"),
            format!("{begin}x\n{end}{end}{begin}{body}"),
            format!("{}{begin}{}", format!("w\n{begin}{body}{end}").repeat(300), body.repeat(200)),
        ];
        texts.push(texts.concat());
        for text in &texts {
            let blocks = key_blocks(text);
            let mut at = 0;
            let mut seen = 0;
            for line in text.split_inclusive('\n') {
                let next = at + line.len();
                if let Some(b) = blocks.iter().find(|b| b.body >= next && b.marker.start >= at && b.marker.start < next) {
                    assert_eq!(b.end, key_block_end(&text[next..]).map_or(text.len(), |m| next + m.end), "{text:?}");
                    seen += 1;
                }
                at = next;
            }
            assert_eq!(seen, blocks.len());
            let slow: Vec<usize> = (1..=text.len()).rev().filter(|&p| text.as_bytes()[p - 1] == b'\n').filter(|&p| !blocks.iter().any(|b| b.marker.start < p && p < b.end)).collect();
            assert_eq!(line_ends(text, 0, text.len(), &blocks).collect::<Vec<_>>(), slow, "{text:?}");
        }
    }

    /// A cut that falls where a line starts keeps that line (CodeRabbit on #1092): one line of 64 bytes past `STREAM_MAX` keeps the
    /// newest `STREAM_MAX / 64` whole lines, not one fewer; a cut inside a line still starts at the next.
    #[test]
    fn a_cut_where_a_line_starts_keeps_that_line() {
        let line = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.\n";
        let text = line.repeat(STREAM_MAX / 64 + 1);
        assert_eq!(newest(&text, STREAM_MAX), (&text[64..], true));
        // one byte more puts the cut one byte into the second line, so it starts at the third
        let text = format!("{text}!");
        assert_eq!(newest(&text, STREAM_MAX), (&text[128..], true));
    }

    /// The most line ends one match of `hir` can hold, or none when there is no most: a repeat with no most of anything that can
    /// hold one has none.
    fn most_line_ends(hir: &regex_syntax::hir::Hir) -> Option<u32> {
        use regex_syntax::hir::{Class, HirKind};
        match hir.kind() {
            HirKind::Empty | HirKind::Look(_) => Some(0),
            HirKind::Literal(l) => Some(l.0.iter().filter(|&&b| b == b'\n').count() as u32),
            HirKind::Class(Class::Unicode(c)) => Some(u32::from(c.ranges().iter().any(|r| r.start() <= '\n' && '\n' <= r.end()))),
            HirKind::Class(Class::Bytes(c)) => Some(u32::from(c.ranges().iter().any(|r| r.start() <= b'\n' && b'\n' <= r.end()))),
            HirKind::Repetition(r) => match (most_line_ends(&r.sub)?, r.max) {
                (0, _) => Some(0),
                (n, Some(max)) => Some(n * max),
                (_, None) => None,
            },
            HirKind::Capture(c) => most_line_ends(&c.sub),
            HirKind::Concat(all) => all.iter().map(most_line_ends).sum(),
            HirKind::Alternation(all) => all.iter().map(most_line_ends).try_fold(0, |most, n| n.map(|n| most.max(n))),
        }
    }

    /// No shared pattern but a key block's reads across more line ends than a settle leaves whole after it ([`SETTLE_LINES`]): each
    /// pattern the journal's masker runs, read as the regex crate reads it, holds at most that many in one match, and a key broken over
    /// lines takes all of them. A key block's has no most (it is masked whole however long), which is why a settle never cuts a block.
    /// A pattern added or changed to read across more fails here until the settle waits for it.
    #[test]
    fn no_pattern_but_a_key_blocks_reads_across_more_line_ends_than_a_settle_leaves() {
        let mut most = 0;
        for (source, block) in crate::mask::pass_sources() {
            let n = most_line_ends(&regex_syntax::parse(&source).expect("a pattern the regex crate built"));
            if block {
                assert_eq!(n, None, "{source}");
                continue;
            }
            let n = n.unwrap_or_else(|| panic!("a pattern with no most line ends: {source}")) as usize;
            assert!(n <= SETTLE_LINES, "{n} line ends: {source}");
            most = most.max(n);
        }
        assert_eq!(most, SETTLE_LINES, "a settle waits for no more lines than a pattern can read across");
    }

    /// The limit: the newest `STREAM_MAX` bytes, from a whole line, with the cut said; at the limit nothing is cut.
    #[test]
    fn past_the_limit_the_newest_words_stay_and_the_cut_is_said() {
        let line = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.\n"; // 64 bytes
        assert_eq!(line.len(), 64);
        let mut at = started("ct-0000000000000001-9");
        delta(&mut at, &line.repeat(STREAM_MAX / 64));
        let read = at.read().expect("words");
        assert_eq!((read.text.len(), read.cut), (STREAM_MAX, false), "exactly at the limit nothing is cut");
        let mut past = started("ct-0000000000000001-9");
        delta(&mut past, &line.repeat(STREAM_MAX / 64));
        delta(&mut past, "!");
        let read = past.read().expect("words");
        assert!(read.cut, "one byte past the limit is cut");
        assert!(read.text.len() <= STREAM_MAX);
        assert!(read.text.ends_with('!') && read.text.starts_with('0'), "the newest stay, from a whole line");
        // far past it, through the settles, it stays bounded and still says so
        let mut far = started("ct-0000000000000001-9");
        for _ in 0..40 {
            delta(&mut far, &line.repeat(STREAM_HOLD / 64));
        }
        let read = far.read().expect("words");
        assert!(read.cut && read.text.len() <= STREAM_MAX && far.settled.len() <= STREAM_MAX);
        // and a cut never splits a character, of a line or of words with no line end
        let mut wide = started("ct-0000000000000001-9");
        let thai = format!("{}\n", "ก".repeat(21));
        for _ in 0..STREAM_MAX / thai.len() + 2 {
            delta(&mut wide, &thai);
        }
        let read = wide.read().expect("words");
        assert!(read.cut && read.text.len() <= STREAM_MAX && read.text.starts_with('ก'));
        assert!(read.text.chars().all(|c| c == 'ก' || c == '\n'));
        let long = "ก".repeat(STREAM_MAX / 3 + 2);
        let (kept, cut) = newest(&long, STREAM_MAX);
        assert!(cut && kept.len() <= STREAM_MAX && kept.chars().all(|c| c == 'ก'));
    }
}
