use std::collections::VecDeque;

use super::{records::LANE_HISTORY, Error};

/// A raw-byte tail. 153c cuts terminal replay at a line and adds the attribute reset and modes.
pub struct Ring {
    bytes: VecDeque<u8>,
    capacity: usize,
    dropped: u64,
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
