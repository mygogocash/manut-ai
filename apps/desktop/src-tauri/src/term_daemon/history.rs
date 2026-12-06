//! Bounded opaque streams. No agent message or reconstruction payload is interpreted here.
use super::{
    modes::TerminalModesSnapshot,
    records::*,
    ring::{LaneHistory, Ring, TerminalRing},
    Error,
};

pub enum History {
    Terminal(TerminalRing),
    Lane {
        output: LaneHistory,
        stderr: Ring,
        reconstruction: LaneHistory,
    },
}
impl History {
    pub fn new(kind: SessionKind, seed: &[u8]) -> Self {
        match kind {
            SessionKind::Terminal => Self::Terminal(TerminalRing::new(TERMINAL_HISTORY).unwrap()),
            SessionKind::Lane => {
                let mut h = Self::Lane {
                    output: LaneHistory::new(LANE_HISTORY).unwrap(),
                    stderr: Ring::new(STDERR_HISTORY).unwrap(),
                    reconstruction: LaneHistory::new(LANE_HISTORY).unwrap(),
                };
                h.journal(seed);
                h
            }
        }
    }
    pub fn journal(&mut self, blob: &[u8]) {
        if blob.is_empty() {
            return;
        }
        if let Self::Lane { reconstruction, .. } = self {
            let mut entry = (blob.len() as u32).to_be_bytes().to_vec();
            entry.extend_from_slice(blob);
            reconstruction.retain(&entry);
        }
    }
    pub fn invalidate(&mut self) {
        if let Self::Lane { output, .. } = self {
            output.invalidate();
        }
    }
    pub fn read_limit(&self, attached: bool) -> usize {
        match self {
            Self::Lane { output, .. } if !attached => {
                if output.complete() {
                    output.remaining()
                } else {
                    0
                }
            }
            _ => usize::MAX,
        }
    }
    pub fn push(&mut self, bytes: &[u8]) {
        match self {
            Self::Terminal(r) => r.push(bytes),
            Self::Lane { output, .. } => {
                output.retain(bytes);
            }
        }
    }
    pub fn stderr(&mut self, bytes: &[u8]) {
        if let Self::Lane { stderr, .. } = self {
            stderr.push(bytes);
        }
    }
    pub fn bytes(&self) -> Vec<u8> {
        match self {
            Self::Terminal(r) => r.bytes(),
            Self::Lane { output, .. } => output.bytes().to_vec(),
        }
    }
    pub fn error_bytes(&self) -> Vec<u8> {
        match self {
            Self::Lane { stderr, .. } => stderr.bytes(),
            _ => vec![],
        }
    }
    pub fn reconstruction(&self) -> Vec<u8> {
        match self {
            Self::Lane { reconstruction, .. } => reconstruction.bytes().to_vec(),
            _ => vec![],
        }
    }
    pub fn replay(&self) -> Vec<u8> {
        match self {
            Self::Terminal(r) => r.replay(),
            _ => self.bytes(),
        }
    }
    pub fn dropped(&self) -> u64 {
        match self {
            Self::Terminal(r) => r.dropped(),
            Self::Lane { output, .. } => {
                if output.complete() {
                    0
                } else {
                    1
                }
            }
        }
    }
    pub fn complete(&self) -> bool {
        match self {
            Self::Terminal(r) => r.dropped() == 0,
            Self::Lane {
                output,
                reconstruction,
                ..
            } => output.complete() && reconstruction.complete(),
        }
    }
    pub fn modes(&self) -> Option<ModesSnapshot> {
        match self {
            Self::Terminal(r) => r.mode_snapshot().encode().ok(),
            _ => None,
        }
    }
    /// Whether the terminal's output left it on the alternate screen, kept even when the switch has left the ring. A
    /// successor's masker reads it (item 205d).
    pub fn alternate(&self) -> bool {
        match self {
            Self::Terminal(r) => r.mode_snapshot().alternate,
            _ => false,
        }
    }
    #[cfg(test)]
    pub fn mode_snapshot(&self) -> TerminalModesSnapshot {
        match self {
            Self::Terminal(r) => r.mode_snapshot(),
            _ => panic!("lane has no terminal modes"),
        }
    }
    pub fn shrink(&mut self, cap: usize) {
        match self {
            Self::Terminal(r) => r.shrink(cap),
            Self::Lane {
                output,
                reconstruction,
                ..
            } => {
                output.shrink(cap.saturating_sub(STDERR_HISTORY));
                reconstruction.shrink(0);
            }
        }
    }
    pub fn restore(
        entry: &ManifestSession,
        output: &[u8],
        stderr: &[u8],
        reconstruction: &[u8],
    ) -> Result<Self, Error> {
        let running = matches!(entry.session.status, SessionState::Running {});
        match entry.session.kind {
            SessionKind::Terminal => {
                if !stderr.is_empty() || !reconstruction.is_empty() {
                    return Err(Error::InvalidRecord);
                }
                let modes = TerminalModesSnapshot::decode(
                    entry.modes.as_ref().ok_or(Error::InvalidRecord)?,
                )?;
                Ok(Self::Terminal(TerminalRing::restore(
                    output,
                    entry.retained.dropped,
                    modes,
                    if running {
                        TERMINAL_HISTORY
                    } else {
                        TOMBSTONE_HISTORY
                    },
                )?))
            }
            SessionKind::Lane => {
                if entry.modes.is_some() {
                    return Err(Error::InvalidRecord);
                }
                Ok(Self::Lane {
                    output: LaneHistory::restore(output, LANE_HISTORY, entry.retained.complete)?,
                    stderr: {
                        let mut r = Ring::new(STDERR_HISTORY)?;
                        r.push(stderr);
                        r
                    },
                    reconstruction: LaneHistory::restore(
                        reconstruction,
                        LANE_HISTORY,
                        entry.retained.complete,
                    )?,
                })
            }
        }
    }
}
