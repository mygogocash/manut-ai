use std::collections::VecDeque;

use super::{records::LANE_HISTORY, Error};

/// A raw-byte tail for stderr and other byte streams. Terminal output uses `TerminalRing`.
pub struct Ring {
    bytes: VecDeque<u8>,
    capacity: usize,
    dropped: u64,
}

/// Terminal output keeps its modes even when their escapes leave the bounded byte ring.
pub struct TerminalRing {
    ring: Ring,
    modes: super::modes::TerminalModes,
    /// Where each retained line starts, and whether insert mode was on there.
    line_starts: VecDeque<(u64, bool)>,
}

impl TerminalRing {
    /// Retained bytes start at a safe line boundary; the scanner snapshot describes the end of those bytes.
    pub fn restore(
        bytes: &[u8],
        dropped: u64,
        modes: super::modes::TerminalModesSnapshot,
        capacity: usize,
    ) -> Result<Self, Error> {
        if bytes.len() > capacity {
            return Err(Error::TooLarge);
        }
        let mut ring = Self::new(capacity)?;
        ring.ring.dropped = dropped;
        if dropped != 0 {
            ring.line_starts.push_back((dropped, modes.replay_insert));
        }
        // The retained bytes are scanned from the state their first byte met, not from a default one.
        ring.modes.set_insert(modes.replay_insert);
        ring.push(bytes);
        ring.modes.restore(modes)?;
        Ok(ring)
    }

    pub fn new(capacity: usize) -> Result<Self, Error> {
        if capacity > super::records::TERMINAL_HISTORY {
            return Err(Error::TooLarge);
        }
        Ok(Self {
            ring: Ring::new(capacity)?,
            modes: super::modes::TerminalModes::default(),
            line_starts: VecDeque::new(),
        })
    }

    pub fn push(&mut self, bytes: &[u8]) {
        let before = self.ring.dropped().saturating_add(self.ring.len() as u64);
        self.ring.push(bytes);
        let floor = self.ring.dropped();
        while self.line_starts.front().is_some_and(|(start, _)| *start < floor) {
            self.line_starts.pop_front();
        }
        for (i, byte) in bytes.iter().enumerate() {
            let line_end = *byte == b'\n' && self.modes.is_ground();
            self.modes.feed(std::slice::from_ref(byte));
            let next = before.saturating_add(i as u64).saturating_add(1);
            if line_end && next >= floor {
                self.line_starts.push_back((next, self.modes.insert()));
            }
        }
    }

    fn start(&self) -> u64 {
        if self.ring.dropped() == 0 {
            return 0;
        }
        self.line_starts
            .front()
            .map(|(start, _)| *start)
            .unwrap_or_else(|| self.ring.dropped().saturating_add(self.ring.len() as u64))
    }

    pub fn bytes(&self) -> Vec<u8> {
        let skip = (self.start() - self.ring.dropped()) as usize;
        self.ring.bytes.iter().skip(skip).copied().collect()
    }

    /// An SGR reset prevents an attribute whose setter was evicted from colouring the whole replay.
    pub fn replay(&self) -> Vec<u8> {
        let mut bytes = b"\x1b[0m".to_vec();
        bytes.extend(self.bytes());
        bytes
    }

    pub fn dropped(&self) -> u64 {
        self.start()
    }
    pub fn mode_snapshot(&self) -> super::modes::TerminalModesSnapshot {
        let mut snapshot = self.modes.snapshot();
        snapshot.replay_insert = match self.line_starts.front() {
            Some((_, on)) if self.ring.dropped() != 0 => *on,
            None if self.ring.dropped() != 0 => snapshot.insert,
            _ => false,
        };
        snapshot
    }

    /// Tombstones keep the scanner and absolute line offsets while releasing all but their smaller tail.
    pub fn shrink(&mut self, capacity: usize) {
        assert!(capacity <= self.ring.capacity);
        let lost = self.ring.bytes.len().saturating_sub(capacity);
        self.ring.bytes.drain(..lost);
        self.ring.dropped = self.ring.dropped.saturating_add(lost as u64);
        self.ring.capacity = capacity;
        self.ring.bytes.shrink_to_fit();
        while self
            .line_starts
            .front()
            .is_some_and(|(s, _)| *s < self.ring.dropped)
        {
            self.line_starts.pop_front();
        }
        self.line_starts.shrink_to_fit();
    }

    /// The existing agent-program boundary owns reclaim epochs; a raw shell's startup modes remain its own.
    pub fn note_shell_ready(&mut self) {
        self.modes.note_shell_ready();
    }
}

impl Ring {
    pub fn new(capacity: usize) -> Result<Self, Error> {
        if capacity > LANE_HISTORY {
            return Err(Error::TooLarge);
        }
        Ok(Self {
            bytes: VecDeque::new(),
            capacity,
            dropped: 0,
        })
    }

    pub fn push(&mut self, bytes: &[u8]) {
        let lost = self
            .bytes
            .len()
            .saturating_add(bytes.len())
            .saturating_sub(self.capacity);
        self.dropped = self.dropped.saturating_add(lost as u64);
        if bytes.len() >= self.capacity {
            self.bytes.clear();
            self.bytes.extend(&bytes[bytes.len() - self.capacity..]);
        } else {
            self.bytes.drain(..lost);
            self.bytes.extend(bytes);
        }
    }

    pub fn bytes(&self) -> Vec<u8> {
        self.bytes.iter().copied().collect()
    }
    pub fn dropped(&self) -> u64 {
        self.dropped
    }
    pub fn len(&self) -> usize {
        self.bytes.len()
    }
    pub fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }
}

/// Lane stdout preserves its prefix. Refusal means stop reading while detached, never drop a protocol line.
pub struct LaneHistory {
    bytes: Vec<u8>,
    capacity: usize,
    complete: bool,
}

impl LaneHistory {
    pub fn restore(bytes: &[u8], capacity: usize, complete: bool) -> Result<Self, Error> {
        let mut h = Self::new(capacity)?;
        if bytes.len() > capacity {
            return Err(Error::TooLarge);
        }
        h.bytes.extend_from_slice(bytes);
        h.complete = complete;
        Ok(h)
    }
    pub fn remaining(&self) -> usize {
        self.capacity - self.bytes.len()
    }
    pub fn invalidate(&mut self) {
        self.complete = false;
    }
    pub fn shrink(&mut self, capacity: usize) {
        if self.bytes.len() > capacity {
            self.bytes.truncate(capacity);
            self.complete = false;
        }
        self.capacity = capacity;
        self.bytes.shrink_to_fit();
    }

    pub fn new(capacity: usize) -> Result<Self, Error> {
        if capacity > LANE_HISTORY {
            return Err(Error::TooLarge);
        }
        Ok(Self {
            bytes: Vec::new(),
            capacity,
            complete: true,
        })
    }

    /// All or nothing, including an overlong line. Once live forwarding has made a gap, retention stays stopped.
    pub fn retain(&mut self, bytes: &[u8]) -> bool {
        if !self.complete || bytes.len() > self.capacity - self.bytes.len() {
            self.complete = false;
            return false;
        }
        self.bytes.extend_from_slice(bytes);
        true
    }

    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }
    pub fn complete(&self) -> bool {
        self.complete
    }
}

#[cfg(test)]
mod tests {
    use super::super::records::{STDERR_HISTORY, TERMINAL_HISTORY, TOMBSTONE_HISTORY};
    use super::*;

    #[test]
    fn terminal_ring_cuts_at_a_line_and_counts_the_entire_discarded_prefix() {
        let mut ring = TerminalRing::new(10).unwrap();
        ring.push(b"old line\nabc\nlast");
        assert_eq!(ring.bytes(), b"abc\nlast");
        assert_eq!(ring.dropped(), 9);
        ring.push(b" more than a ring");
        assert!(ring.bytes().is_empty());
        ring.push(b"\nnew");
        assert_eq!(ring.bytes(), b"new");
        assert_eq!(ring.dropped(), 35);
    }

    #[test]
    fn the_snapshot_keeps_insert_mode_as_it_was_where_the_retained_bytes_start() {
        let mut ring = TerminalRing::new(16).unwrap();
        ring.push(b"\x1b[4hold line\nabc\rX\n");
        let snapshot = ring.mode_snapshot();
        assert!(ring.dropped() > 0);
        assert!(snapshot.insert && snapshot.replay_insert);
        // a restart restores the ring from that snapshot and keeps the same boundary state
        let restored = TerminalRing::restore(&ring.bytes(), ring.dropped(), snapshot, 16).unwrap();
        assert!(restored.mode_snapshot().replay_insert);
        // insert turned on only after the boundary does not reach back to it
        let mut late = TerminalRing::new(20).unwrap();
        late.push(b"old line\nabc\rX\nlast\x1b[4h");
        assert!(late.dropped() > 0);
        let snapshot = late.mode_snapshot();
        assert!(snapshot.insert && !snapshot.replay_insert);
    }

    #[test]
    fn terminal_ring_never_cuts_inside_controls_or_utf8_for_any_chunk_boundary() {
        let cases: &[&[u8]] = &[
            b"old\n\x1b]title\npretend\x07\r\nnew",
            b"old\n\x1bPstring\npretend\x1b\\\r\nnew",
            b"old\n\x1b^string\npretend\x1b\\\r\nnew",
            b"old\n\x1b[123\n456m\r\nnew",
            "old\n\x1b]title😀\npretend\x07\r\nnew".as_bytes(),
        ];
        for input in cases {
            for chunk in 1..=input.len() {
                let mut ring = TerminalRing::new(12).unwrap();
                for bytes in input.chunks(chunk) {
                    ring.push(bytes);
                }
                assert_eq!(ring.bytes(), b"new", "chunk {chunk}: {input:?}");
                assert_eq!(ring.dropped(), (input.len() - 3) as u64);
            }
        }
    }

    #[test]
    fn terminal_ring_feeds_every_byte_even_when_nothing_is_retained() {
        for cap in [0, 8] {
            let mut ring = TerminalRing::new(cap).unwrap();
            ring.push(b"\x1b[?200");
            ring.push(b"4h\n");
            ring.push(&vec![b'x'; 100]);
            assert!(ring.mode_snapshot().is_enabled(2004));
            assert!(ring.bytes().is_empty());
            assert_eq!(ring.dropped(), 109);
        }
    }

    #[test]
    fn terminal_ring_keeps_uncut_prefix_partial_tail_and_exact_boundaries() {
        let mut ring = TerminalRing::new(5).unwrap();
        ring.push(b"a\nb\n");
        assert_eq!(ring.replay(), b"\x1b[0ma\nb\n");
        ring.push(b"c\nd");
        assert_eq!(ring.bytes(), b"b\nc\nd");
        assert_eq!(ring.dropped(), 2);
        ring.push(b"\x1b[");
        assert_eq!(ring.bytes(), b"c\nd\x1b[");
        assert_eq!(
            ring.mode_snapshot().parser.state,
            super::super::scanner::State::Csi
        );
        assert!(TerminalRing::new(TERMINAL_HISTORY + 1).is_err());
    }

    #[test]
    fn tombstone_shrink_keeps_modes_and_absolute_safe_line_offsets() {
        let mut ring = TerminalRing::new(100).unwrap();
        ring.push(b"\x1b[?2004h\nfirst\nlast");
        ring.shrink(7);
        assert!(ring.mode_snapshot().is_enabled(2004));
        assert_eq!(ring.bytes(), b"last");
        assert_eq!(ring.dropped(), 15);
        assert_eq!(ring.replay(), b"\x1b[0mlast");
    }

    #[test]
    fn ring_keeps_newest_bytes_and_counts_every_discard() {
        let mut ring = Ring::new(5).unwrap();
        ring.push(b"abc");
        ring.push(b"def");
        assert_eq!(ring.bytes(), b"bcdef");
        assert_eq!(ring.dropped(), 1);
        ring.push(b"0123456789");
        assert_eq!(ring.bytes(), b"56789");
        assert_eq!(ring.dropped(), 11);
        ring.push(b"");
        assert_eq!(ring.bytes(), b"56789");
    }

    #[test]
    fn ring_zero_capacity_and_production_caps() {
        let mut zero = Ring::new(0).unwrap();
        zero.push(b"abc");
        assert!(zero.is_empty());
        assert_eq!(zero.dropped(), 3);
        assert!(Ring::new(16 * 1024 * 1024 + 1).is_err());
        for cap in [TERMINAL_HISTORY, STDERR_HISTORY, TOMBSTONE_HISTORY] {
            let mut ring = Ring::new(cap).unwrap();
            ring.push(&vec![23; cap + 1]);
            assert_eq!(ring.len(), cap);
            assert_eq!(ring.dropped(), 1);
        }
    }

    #[test]
    fn ring_matches_a_tail_for_every_chunk_boundary() {
        let input: Vec<u8> = (0..250).collect();
        for cap in 0..32 {
            for chunk in 1..25 {
                let mut ring = Ring::new(cap).unwrap();
                for bytes in input.chunks(chunk) {
                    ring.push(bytes);
                }
                assert_eq!(ring.bytes(), input[250 - cap..]);
                assert_eq!(ring.dropped(), (250 - cap) as u64);
            }
        }
    }

    #[test]
    fn lane_history_never_evicts_or_partially_retains_a_line() {
        let mut history = LaneHistory::new(8).unwrap();
        assert!(history.retain(b"ask\n"));
        assert!(history.retain(b"yes\n"));
        assert!(history.complete());
        assert!(!history.retain(b"no\n"));
        assert_eq!(history.bytes(), b"ask\nyes\n");
        assert!(!history.complete());
        assert!(!history.retain(b""));
        assert!(LaneHistory::new(0).unwrap().retain(b""));
        assert!(LaneHistory::new(16 * 1024 * 1024 + 1).is_err());
    }
}
