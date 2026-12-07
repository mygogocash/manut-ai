use std::collections::{BTreeMap, HashSet};

use serde::{de::Error as _, Deserialize, Deserializer, Serialize};

use super::scanner::{ScannerSnapshot, State};
use super::Error;

pub const MAX_SESSIONS: usize = 64;
pub const MAX_TOMBSTONES: usize = 20;
pub const TERMINAL_HISTORY: usize = 512 * 1024;
pub const LANE_HISTORY: usize = 16 * 1024 * 1024;
pub const STDERR_HISTORY: usize = 8 * 1024;
pub const TOMBSTONE_HISTORY: usize = 64 * 1024;

/// Each containing record owns its version independently. Only the first layout exists today.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Version;

impl Serialize for Version {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_u16(1)
    }
}

impl<'de> Deserialize<'de> for Version {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        if u16::deserialize(deserializer)? == 1 {
            Ok(Self)
        } else {
            Err(D::Error::custom("unsupported daemon record version"))
        }
    }
}

pub fn negotiate(offered: &[u16]) -> Result<Version, Error> {
    if offered.contains(&1) {
        Ok(Version)
    } else {
        Err(Error::UnsupportedVersion)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionKind {
    Terminal,
    Lane,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Size {
    pub rows: u16,
    pub cols: u16,
}

/// The most cells (rows times columns) a terminal may have: well past any real window, far under the `u16` pair's 4 billion.
pub const MAX_CELLS: u32 = 1 << 20;

/// The most cells all live terminals may hold together. Each cell is 32 bytes and a terminal keeps up to four screens of
/// them (the program's two, the page's copy and the masked one being drawn), so 2 Mi cells is a budget of about 256 MiB at
/// the worst, and 64 terminals of 32 Ki cells each (250 columns by 130 rows) still fit. `MAX_CELLS` bounds one terminal;
/// this bounds the sum, which Open, resize and adoption all check.
pub const MAX_TOTAL_CELLS: u32 = 1 << 21;

/// What a terminal's shadow screen holds beyond its cells, which the page is never handed (origin mode is not one of the
/// modes the page is given) and so the ring cannot replay: carried across a handover so the successor draws the next
/// cursor address where the program meant it. Holds no text.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Drawing {
    pub origin: bool,
    /// The scroll region's first and last rows, one-based, as the program set them.
    pub margins: Option<(u16, u16)>,
}

impl Size {
    pub fn cells(&self) -> u32 {
        u32::from(self.rows) * u32::from(self.cols)
    }

    pub fn validate(&self) -> Result<(), Error> {
        // The masker's shadow screen holds a cell for every row and column, so the daemon refuses a size whose cells
        // would take its memory before the pty or the shadow is made.
        if self.rows == 0 || self.cols == 0 || u32::from(self.rows) * u32::from(self.cols) > MAX_CELLS {
            Err(Error::InvalidRecord)
        } else {
            Ok(())
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ProcessIdentity {
    pub pid: u32,
    /// The same opaque start-time value that running::process_start returns.
    pub started: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "snake_case", deny_unknown_fields)]
pub enum SessionState {
    Running {},
    /// A successor cannot recover a non-child's exit code; null is deliberately different from zero.
    Exited {
        code: Option<i32>,
    },
}

/// Explicit non-secret fields, rather than an unrestricted dictionary of environment-like names.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Metadata {
    pub run_key: Option<String>,
    pub codex_home: Option<String>,
}

impl Metadata {
    pub fn validate(&self) -> Result<(), Error> {
        let bytes = serde_json::to_vec(self).map_err(|_| Error::InvalidRecord)?;
        if bytes.len() > 1024
            || self
                .run_key
                .iter()
                .chain(self.codex_home.iter())
                .any(|s| s.contains('\0'))
        {
            return Err(Error::InvalidRecord);
        }
        Ok(())
    }
}

/// 153c owns the scanner's payload. Its independently versioned bytes are transported without interpretation here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ModesSnapshot {
    pub version: Version,
    pub bytes: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SessionRecord {
    pub version: Version,
    pub id: String,
    pub kind: SessionKind,
    pub label: String,
    pub folder: String,
    pub size: Size,
    pub process: ProcessIdentity,
    pub started_at_ms: u64,
    pub attached: bool,
    pub keep: bool,
    pub meta: Metadata,
    pub status: SessionState,
}

pub fn valid_id(id: &str) -> bool {
    id.rsplit_once('-').is_some_and(|(key, random)| {
        !key.is_empty()
            && key.len() <= 128
            && key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            && random.len() == 16
            && random
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

impl SessionRecord {
    pub fn validate(&self) -> Result<(), Error> {
        self.size.validate()?;
        self.meta.validate()?;
        if !valid_id(&self.id)
            || self.process.pid == 0
            || self.process.pid > i32::MAX as u32
            || self.process.started == 0
            || self.label.is_empty()
            || self.label.len() > 128
            || self.folder.is_empty()
            || self.folder.len() > 4096
            || self.label.contains('\0')
            || self.folder.contains('\0')
        {
            return Err(Error::InvalidRecord);
        }
        Ok(())
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, Error> {
        if bytes.len() > super::MAX_FRAME {
            return Err(Error::TooLarge);
        }
        let record: Self = serde_json::from_slice(bytes).map_err(|_| Error::InvalidJson)?;
        record.validate()?;
        Ok(record)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stream {
    Output,
    Stderr,
    Reconstruction,
}

/// Optional lane-only counts are left out at zero, so terminal frames and fixtures keep their earlier bytes.
pub(super) fn is_zero(value: &u32) -> bool {
    *value == 0
}

/// Retained bytes follow in bounded `retained` frames, by session, stream and offset, never in a file.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Retention {
    pub output_bytes: u32,
    pub stderr_bytes: u32,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub reconstruction_bytes: u32,
    pub dropped: u64,
    pub complete: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManifestSession {
    pub session: SessionRecord,
    pub modes: Option<ModesSnapshot>,
    pub retained: Retention,
    /// The masker's drawing state, when it is not the default; a predecessor from before it carried none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub drawing: Option<Drawing>,
    /// Whether a terminal's retained output went through the screen masker before it was kept. A predecessor from before
    /// the masker wrote none, so a successor does not replay that history as masked (it may hold a credential).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub masked: bool,
    /// Whether a lane's retained stderr went through the stream masker before it was kept. A predecessor from before the
    /// masker wrote none, so a successor does not replay that stderr (it may hold a credential).
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub stderr_masked: bool,
    /// Where a terminal's output stood inside a control sequence when the predecessor handed it over (item 205f), so the
    /// successor's masker reads the program's next bytes in the state the predecessor read them in and never takes the
    /// rest of a sequence for text, nor a sequence's parameters for anything but parameters. Left out in text, where
    /// nearly every handover happens. It holds no text: a CSI's or an escape's parameters only (digits and the few
    /// marks [`ScannerSnapshot`] keeps of them), and never an OSC's or a device string's payload.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scanning: Option<ScannerSnapshot>,
}

/// Whether a carried scanner state is one a masker can resume from and holds no text: inside a sequence, no character
/// half read, and for a CSI or an escape at most 256 parameter or intermediate bytes (0x20 to 0x3f), which no program's
/// text is written in; for an OSC or a device string, nothing of its payload.
pub fn valid_scanning(s: &ScannerSnapshot) -> bool {
    let params = |seq: &str| seq.len() <= 256 && seq.bytes().all(|b| (0x20..=0x3f).contains(&b));
    s.utf8_remaining == 0
        && s.utf8_lead == 0
        && match s.state {
            State::Ground => false,
            State::Csi | State::Escape => s.sequence.as_deref().is_none_or(params),
            State::Osc | State::String => s.sequence.is_none(),
        }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Manifest {
    pub version: Version,
    pub sessions: Vec<ManifestSession>,
}

/// Even mode snapshots can exceed a frame in aggregate, so each chunk holds at most one session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManifestChunk {
    pub index: u16,
    pub parts: u16,
    pub manifest: Manifest,
}

impl ManifestChunk {
    pub fn validate(&self) -> Result<(), Error> {
        if self.parts == 0
            || self.parts as usize > MAX_SESSIONS
            || self.index >= self.parts
            || self.manifest.sessions.len() > 1
            || (self.manifest.sessions.is_empty() && self.parts != 1)
        {
            return Err(Error::InvalidRecord);
        }
        self.manifest.validate()
    }
}

impl Manifest {
    pub fn chunks(&self) -> Result<Vec<ManifestChunk>, Error> {
        self.validate()?;
        let parts = self.sessions.len().max(1) as u16;
        if self.sessions.is_empty() {
            return Ok(vec![ManifestChunk {
                index: 0,
                parts,
                manifest: self.clone(),
            }]);
        }
        Ok(self
            .sessions
            .iter()
            .enumerate()
            .map(|(index, session)| ManifestChunk {
                index: index as u16,
                parts,
                manifest: Manifest {
                    version: Version,
                    sessions: vec![session.clone()],
                },
            })
            .collect())
    }

    /// Refuse missing, repeated, reordered and inconsistent chunks before the successor can adopt anything.
    pub fn assemble(chunks: Vec<ManifestChunk>) -> Result<Self, Error> {
        if chunks.is_empty() || chunks.len() > MAX_SESSIONS {
            return Err(Error::InvalidRecord);
        }
        let parts = chunks.len() as u16;
        let mut manifest = Self {
            version: Version,
            sessions: Vec::new(),
        };
        for (index, chunk) in chunks.into_iter().enumerate() {
            chunk.validate()?;
            if chunk.index as usize != index || chunk.parts != parts {
                return Err(Error::InvalidRecord);
            }
            manifest.sessions.extend(chunk.manifest.sessions);
        }
        manifest.validate()?;
        Ok(manifest)
    }

    pub fn validate(&self) -> Result<(), Error> {
        if self.sessions.len() > MAX_SESSIONS {
            return Err(Error::InvalidRecord);
        }
        let mut ids = HashSet::new();
        let mut tombstones = 0;
        for entry in &self.sessions {
            let session = &entry.session;
            session.validate()?;
            if !ids.insert(&session.id) {
                return Err(Error::InvalidRecord);
            }
            let cap = match session.status {
                SessionState::Exited { .. } => {
                    tombstones += 1;
                    TOMBSTONE_HISTORY
                }
                SessionState::Running {} => match session.kind {
                    SessionKind::Terminal => TERMINAL_HISTORY,
                    SessionKind::Lane => LANE_HISTORY,
                },
            };
            if tombstones > MAX_TOMBSTONES
                || entry.retained.output_bytes as usize > cap
                || entry.retained.stderr_bytes as usize > STDERR_HISTORY
                || entry.retained.reconstruction_bytes as usize > LANE_HISTORY
                || (session.kind == SessionKind::Terminal
                    && entry.retained.reconstruction_bytes != 0)
                || (matches!(session.status, SessionState::Exited { .. })
                    && entry.retained.output_bytes as usize + entry.retained.stderr_bytes as usize
                        > cap)
                || entry.modes.as_ref().is_some_and(|m| m.bytes.len() > 8192)
                || entry.scanning.as_ref().is_some_and(|s| {
                    session.kind != SessionKind::Terminal || !valid_scanning(s)
                })
                || (entry.retained.complete && entry.retained.dropped != 0)
            {
                return Err(Error::InvalidRecord);
            }
        }
        Ok(())
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, Error> {
        if bytes.len() > super::MAX_FRAME {
            return Err(Error::TooLarge);
        }
        let manifest: Self = serde_json::from_slice(bytes).map_err(|_| Error::InvalidJson)?;
        manifest.validate()?;
        Ok(manifest)
    }
}

/// The launch environment is not part of a session or manifest record.
pub type Environment = BTreeMap<String, String>;
