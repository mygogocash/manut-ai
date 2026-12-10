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
//! - **Masked before it is kept**, by the journal's own masker ([`crate::mask::mask_secrets`]). A key can arrive split across two
//!   pieces, so the newest words stay unsettled ([`STREAM_HOLD`] bytes at least) and are masked whole each time they are read, and only
//!   older lines whose masking nothing after them changes are settled as masked text. The unsettled words are the masker's state: they
//!   never leave this module unmasked, and are wiped with the rest.
//! - **Bounded** at [`STREAM_MAX`] UTF-8 bytes of masked words: past it the oldest whole lines go and [`Streamed::cut`] says so, as the
//!   journal's own limits keep the newest.
//! - **Dropped** at the turn's end (the journal then holds the final words, or the kept answer main's reducer makes from them), at the
//!   chat's exit and close, and with the app's process. It is never written anywhere.

use serde::Serialize;
use serde_json::Value;

/// The most masked words kept for one running turn, in UTF-8 bytes. Past it the oldest whole lines go and the read says it was cut.
pub const STREAM_MAX: usize = 64 * 1024;
/// The newest words left unsettled, so a key split across pieces, or a key block's lines, are masked with what follows them.
pub const STREAM_HOLD: usize = 8 * 1024;
/// The unsettled words past which the oldest are settled: down to a line end at least [`STREAM_HOLD`] before the newest, or, when no
/// line end can be settled safely (a key block still open, a match across every line end), all of them, masked whole together (the
/// hold expires and what it holds is masked, never let out as it is).
pub const STREAM_HOLD_MAX: usize = 32 * 1024;
/// How many line ends a settle tries, newest first, before it settles everything.
const SETTLE_TRIES: usize = 16;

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
    /// Masked words, settled.
    settled: String,
    /// Newer words, not masked yet: the masker's state, read only through [`mask_secrets`].
    open: zeroize::Zeroizing<String>,
    cut: bool,
}

/// Whether `text` ends inside a private key block: a line that opens one with no end line after it.
fn in_key_block(text: &str) -> bool {
    let mut open = false;
    for line in text.lines() {
        if crate::mask::opens_key_block(line) {
            open = true;
        } else if line.contains("-----END ") {
            open = false;
        }
    }
    open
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
        self.open = zeroize::Zeroizing::new(String::new());
        self.cut = false;
    }

    fn push(&mut self, text: &str) {
        self.open.push_str(text);
        if self.open.len() > STREAM_HOLD_MAX {
            self.settle();
        }
    }

    /// Settle the older unsettled words as masked text: up to the newest line end at least [`STREAM_HOLD`] before the end whose
    /// masking alone is what masking everything gives it, outside a key block; else all of them, masked together.
    fn settle(&mut self) {
        let whole = crate::mask::mask_secrets(&self.open);
        let mut limit = self.open.len().saturating_sub(STREAM_HOLD);
        // a line end is one byte, so the search may stop short of a character cut by the hold's edge
        while !self.open.is_char_boundary(limit) {
            limit -= 1;
        }
        let ends = self.open[..limit].match_indices('\n').map(|(i, _)| i + 1).collect::<Vec<_>>();
        let at = ends.iter().rev().take(SETTLE_TRIES).copied().find(|&p| {
            let head = &self.open[..p];
            !in_key_block(head) && whole.starts_with(&crate::mask::mask_secrets(head))
        });
        match at {
            Some(p) => {
                let head = crate::mask::mask_secrets(&self.open[..p]);
                let rest = self.open[p..].to_string();
                self.settled.push_str(&head);
                self.open = zeroize::Zeroizing::new(rest);
            }
            None => {
                self.settled.push_str(&whole);
                self.open = zeroize::Zeroizing::new(String::new());
            }
        }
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
    open: zeroize::Zeroizing<String>,
    cut: bool,
}

impl Taken {
    /// The words, masked, or none when the turn has said nothing since the last point that started its answer again. The same words
    /// for the same state, however often it is read.
    pub(crate) fn read(self) -> Option<Streamed> {
        let mut text = self.settled;
        text.push_str(&crate::mask::mask_secrets(&self.open));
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
    // whole lines are what the window shows of an answer being written, so a cut starts at the next line when there is one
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
        // and a cut never splits a character
        let mut wide = started("ct-0000000000000001-9");
        delta(&mut wide, &"ก".repeat(STREAM_MAX / 3 + 2));
        let read = wide.read().expect("words");
        assert!(read.cut && read.text.chars().all(|c| c == 'ก'));
    }
}
