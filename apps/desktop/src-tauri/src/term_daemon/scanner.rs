// Ported from Paradev's ControlSequenceScanner.ts, MIT, Copyright (c) 2025-2026 Superset Inc.
// paradevai/paradev at 3b7eb11e8b5ad77e98e6e3167d67985a9a97b43c. See CREDITS.md and THIRD_PARTY_NOTICES.md.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    Ground,
    Escape,
    Csi,
    Osc,
    String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ScannerSnapshot {
    pub state: State,
    pub sequence: Option<String>,
    pub utf8_remaining: u8,
    pub utf8_lead: u8,
}

impl Default for ScannerSnapshot {
    fn default() -> Self {
        Self {
            state: State::Ground,
            sequence: Some(String::new()),
            utf8_remaining: 0,
            utf8_lead: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ControlSequence {
    Escape(String, u8),
    Csi(String, u8),
    Osc(String),
}

#[derive(Default)]
pub struct ControlSequenceScanner {
    value: ScannerSnapshot,
}

impl ControlSequenceScanner {
    pub fn snapshot(&self) -> ScannerSnapshot {
        self.value.clone()
    }

    pub fn restore(&mut self, snapshot: ScannerSnapshot) {
        self.value = snapshot;
    }

    /// A line ending inside a string or a control is not a safe replay boundary.
    pub fn is_ground(&self) -> bool {
        self.value.state == State::Ground && self.value.utf8_remaining == 0
    }

    /// The state the next byte is read in. The stream masker (`mask_stream.rs`, item 205b) feeds a byte at a time and
    /// reads this, so it knows which bytes were text and which belonged to a sequence.
    pub fn state(&self) -> State {
        self.value.state
    }

    /// Whether a UTF-8 character has begun and not ended, so the next continuation byte belongs to it.
    pub fn in_char(&self) -> bool {
        self.value.utf8_remaining > 0
    }

    pub fn feed(&mut self, bytes: &[u8], mut handle: impl FnMut(ControlSequence)) {
        for &byte in bytes {
            if self.value.utf8_remaining > 0 && (0x80..=0xbf).contains(&byte) {
                self.value.utf8_remaining -= 1;
                if self.value.utf8_remaining == 0 {
                    self.consume(
                        if self.value.utf8_lead == 0xc2 && byte <= 0x9f {
                            byte
                        } else {
                            0xa0
                        },
                        &mut handle,
                    );
                }
                continue;
            }
            if self.value.utf8_remaining > 0 {
                self.consume(0xa0, &mut handle);
            }
            self.value.utf8_remaining = 0;
            if (0xc2..=0xf4).contains(&byte) {
                self.value.utf8_lead = byte;
                self.value.utf8_remaining = if byte < 0xe0 {
                    1
                } else if byte < 0xf0 {
                    2
                } else {
                    3
                };
                continue;
            }
            self.consume(if byte < 0x80 { byte } else { 0xa0 }, &mut handle);
        }
    }

    fn consume(&mut self, byte: u8, handle: &mut impl FnMut(ControlSequence)) {
        if self.value.state == State::Ground && (0x20..0x80).contains(&byte) {
            return;
        }
        if byte == 0x18 || byte == 0x1a {
            self.reset(State::Ground);
            return;
        }
        if byte == 0x1b {
            if self.value.state == State::Osc {
                self.finish_osc(handle);
            }
            self.reset(State::Escape);
            return;
        }
        if byte == 0x9b {
            self.reset(State::Csi);
            return;
        }
        if [0x90, 0x98, 0x9d, 0x9e, 0x9f].contains(&byte) {
            self.reset(if byte == 0x9d {
                State::Osc
            } else {
                State::String
            });
            return;
        }
        if byte == 0x9c || (byte == 7 && self.value.state == State::Osc) {
            if self.value.state == State::Osc {
                self.finish_osc(handle);
            }
            self.reset(State::Ground);
            return;
        }
        if byte < 0x20 || byte == 0x7f {
            return;
        }
        match self.value.state {
            State::Escape => {
                let empty = self.value.sequence.as_deref() == Some("");
                if byte == b'[' && empty {
                    self.value.state = State::Csi;
                } else if byte == b']' && empty {
                    self.value.state = State::Osc;
                } else if b"PX^_".contains(&byte) && empty {
                    self.value.state = State::String;
                } else if (0x20..=0x2f).contains(&byte) {
                    self.append(byte);
                } else {
                    if let Some(s) = self.value.sequence.take() {
                        handle(ControlSequence::Escape(s, byte));
                    }
                    self.reset(State::Ground);
                }
            }
            State::Osc => self.append(byte),
            State::Csi => {
                if (0x40..=0x7e).contains(&byte) {
                    if let Some(s) = self.value.sequence.take() {
                        handle(ControlSequence::Csi(s, byte));
                    }
                    self.reset(State::Ground);
                } else {
                    self.append(byte);
                }
            }
            _ => {}
        }
    }

    fn reset(&mut self, state: State) {
        self.value.state = state;
        self.value.sequence = Some(String::new());
    }

    fn finish_osc(&mut self, handle: &mut impl FnMut(ControlSequence)) {
        if let Some(s) = self.value.sequence.take() {
            handle(ControlSequence::Osc(s));
        }
    }

    fn append(&mut self, byte: u8) {
        if let Some(s) = &mut self.value.sequence {
            // The upstream bound counts characters, including the non-ASCII sentinel, rather than UTF-8 bytes.
            if s.chars().count() < 256 {
                s.push(char::from(byte));
            } else {
                self.value.sequence = None;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sequences_split_at_every_byte_match_whole_and_checkpointed_feeds() {
        // This table exercises every state, terminator, cancellation, UTF-8 control and malformed character path.
        let cases: &[(&[u8], Vec<ControlSequence>)] = &[
            (
                b"\x1b[?2004h",
                vec![ControlSequence::Csi("?2004".into(), b'h')],
            ),
            (b"\x1b=", vec![ControlSequence::Escape("".into(), b'=')]),
            (b"\x1b(0", vec![ControlSequence::Escape("(".into(), b'0')]),
            (
                b"\x1b]0;title\x07",
                vec![ControlSequence::Osc("0;title".into())],
            ),
            (
                b"\x1b]0;title\x1b\\",
                vec![
                    ControlSequence::Osc("0;title".into()),
                    ControlSequence::Escape("".into(), b'\\'),
                ],
            ),
            (
                "\u{9b}?2004h".as_bytes(),
                vec![ControlSequence::Csi("?2004".into(), b'h')],
            ),
            (
                "\u{9d}title\u{9c}".as_bytes(),
                vec![ControlSequence::Osc("title".into())],
            ),
            (
                b"\x1bP[?2004h\x1b\\",
                vec![ControlSequence::Escape("".into(), b'\\')],
            ),
            (b"\x1b_[?2004h\x18", vec![]),
            (b"\x1b^[?2004h\x1a", vec![]),
            (b"\x1bX[?2004h\x18", vec![]),
            ("\u{90}[?2004h\u{9c}".as_bytes(), vec![]),
            ("\u{98}[?2004h\u{9c}".as_bytes(), vec![]),
            ("\u{9e}[?2004h\u{9c}".as_bytes(), vec![]),
            ("\u{9f}[?2004h\u{9c}".as_bytes(), vec![]),
            (
                b"\x1b[?200\x7f4h",
                vec![ControlSequence::Csi("?2004".into(), b'h')],
            ),
            (b"\x1b[?2004\x18h", vec![]),
            (b"\x1b[?2004\x1ah", vec![]),
            (
                "\x1b[?200é4h".as_bytes(),
                vec![ControlSequence::Csi("?200\u{a0}4".into(), b'h')],
            ),
            (
                "\x1b[?200😀4l".as_bytes(),
                vec![ControlSequence::Csi("?200\u{a0}4".into(), b'l')],
            ),
            (b"\xe2\x9b\x80?2004h", vec![]),
            (
                b"\xe2\x1b[?2004h",
                vec![ControlSequence::Csi("?2004".into(), b'h')],
            ),
            (b"\x9b?2004h", vec![]),
        ];
        for (bytes, expected) in cases {
            let mut whole = ControlSequenceScanner::default();
            let mut events = vec![];
            whole.feed(bytes, |e| events.push(e));
            assert_eq!(&events, expected, "{bytes:?}");
            for cut in 0..=bytes.len() {
                for checkpoint in [false, true] {
                    let mut scanner = ControlSequenceScanner::default();
                    let mut got = vec![];
                    scanner.feed(&bytes[..cut], |e| got.push(e));
                    if checkpoint {
                        let snapshot = serde_json::from_slice(
                            &serde_json::to_vec(&scanner.snapshot()).unwrap(),
                        )
                        .unwrap();
                        scanner = ControlSequenceScanner::default();
                        scanner.restore(snapshot);
                    }
                    scanner.feed(&bytes[cut..], |e| got.push(e));
                    assert_eq!(
                        &got, expected,
                        "cut {cut}, checkpoint {checkpoint}, {bytes:?}"
                    );
                    assert_eq!(scanner.snapshot(), whole.snapshot());
                }
            }
        }
    }

    #[test]
    fn oversized_csi_and_osc_are_ignored_until_the_next_control() {
        for opener in ["\x1b[", "\x1b]"] {
            let bytes = format!("{opener}{}h\x07\x1b[4h", "1".repeat(257));
            let mut scanner = ControlSequenceScanner::default();
            let mut got = vec![];
            scanner.feed(bytes.as_bytes(), |e| got.push(e));
            assert_eq!(got, vec![ControlSequence::Csi("4".into(), b'h')]);
        }
    }
}
