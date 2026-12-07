use serde::{Deserialize, Deserializer, Serialize, Serializer};
use zeroize::{Zeroize, Zeroizing};

use super::{frame, proof::Side, records::*, Error};

/// No Debug or Clone: a launch plan is consumed once and erased after spawn, including an error path.
#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LaunchPlan {
    pub argv: Vec<String>,
    pub env: Environment,
}

impl Drop for LaunchPlan {
    fn drop(&mut self) {
        self.argv.zeroize();
        for (mut key, mut value) in std::mem::take(&mut self.env) {
            key.zeroize();
            value.zeroize();
        }
    }
}

pub struct Secret32(pub Zeroizing<[u8; 32]>);

impl Serialize for Secret32 {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        self.0.as_ref().serialize(serializer)
    }
}

impl<'de> Deserialize<'de> for Secret32 {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Ok(Self(Zeroizing::new(<[u8; 32]>::deserialize(deserializer)?)))
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OpenRequest {
    pub id: String,
    pub kind: SessionKind,
    pub label: String,
    pub folder: String,
    pub size: Size,
    pub keep: bool,
    pub meta: Metadata,
    pub launch: LaunchPlan,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub reconstruction: Vec<u8>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    App,
    Successor,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CloseSignal {
    Hangup,
    Terminate,
    Kill,
}

/// What the daemon found when it asked Apple's trust service, from its own context, whether it can be reached
/// (`term_daemon::health`). A probe that could not tell is `Healthy`, so a flaky probe never alarms a person. Nothing in
/// the protocol or the app ends a session because of this value (rule S9): it only decides what the page says.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Health {
    Healthy,
    Degraded,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DescriptorSlot {
    Master,
    Stdin,
    Stdout,
    Stderr,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DescriptorRef {
    pub id: String,
    pub slot: DescriptorSlot,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    Refused,
    NotFound,
    Busy,
    UnsupportedVersion,
    InvalidRequest,
}

/// No approval or agent-protocol message belongs here. Raw session bytes are the only input/output payload.
#[derive(Serialize, Deserialize)]
#[serde(tag = "type", deny_unknown_fields)]
pub enum Message {
    #[serde(rename = "challenge")]
    Challenge {
        side: Side,
        nonce: [u8; 16],
        daemon_pid: u32,
    },
    #[serde(rename = "proof")]
    Proof { side: Side, mac: [u8; 32] },
    #[serde(rename = "hello")]
    Hello { protocols: Vec<u16>, role: Role },
    #[serde(rename = "hello-ack")]
    HelloAck {
        protocol: Version,
        app_version: String,
        daemon_pid: u32,
        handover: bool,
        health: Health,
    },
    #[serde(rename = "open")]
    Open { request: OpenRequest },
    #[serde(rename = "open-ok")]
    OpenOk { session: SessionRecord },
    /// `tape` counts the tail's last bytes, which are a lane's opaque reconstruction entry, not standard input. The
    /// daemon keeps that entry only once every byte before it has reached the program; a terminal never has one.
    #[serde(rename = "input")]
    Input {
        id: String,
        #[serde(default, skip_serializing_if = "is_zero")]
        tape: u32,
    },
    #[serde(rename = "resize")]
    Resize { id: String, size: Size },
    #[serde(rename = "close")]
    Close { id: String, signal: CloseSignal },
    #[serde(rename = "list")]
    List {},
    #[serde(rename = "list-reply")]
    ListReply { sessions: Vec<SessionRecord> },
    #[serde(rename = "attach")]
    Attach { id: String, replay: bool },
    #[serde(rename = "detach")]
    Detach { id: String },
    #[serde(rename = "ack")]
    Ack { id: String, bytes: u64 },
    #[serde(rename = "foreground")]
    Foreground { id: String },
    #[serde(rename = "foreground-reply")]
    ForegroundReply { id: String, pid: Option<u32> },
    #[serde(rename = "output")]
    Output { id: String, stream: Stream },
    #[serde(rename = "replay_end")]
    ReplayEnd {
        id: String,
        dropped: u64,
        complete: bool,
        modes: Option<ModesSnapshot>,
    },
    #[serde(rename = "exit")]
    Exit { id: String, code: Option<i32> },
    #[serde(rename = "closed")]
    Closed { id: String },
    #[serde(rename = "error")]
    Error { code: ErrorCode },
    #[serde(rename = "shutdown")]
    Shutdown {},
    #[serde(rename = "prepare_handover")]
    PrepareHandover { token: Secret32 },
    #[serde(rename = "takeover")]
    Takeover { token: Secret32 },
    #[serde(rename = "manifest")]
    Manifest { chunk: ManifestChunk },
    #[serde(rename = "retained")]
    Retained {
        id: String,
        stream: Stream,
        offset: u32,
    },
    #[serde(rename = "descriptors")]
    Descriptors { entries: Vec<DescriptorRef> },
    #[serde(rename = "adopted")]
    Adopted {},
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Envelope {
    pub protocol: Version,
    pub message: Message,
}

impl Message {
    pub fn name(&self) -> &'static str {
        match self {
            Self::Challenge { .. } => "challenge",
            Self::Proof { .. } => "proof",
            Self::Hello { .. } => "hello",
            Self::HelloAck { .. } => "hello-ack",
            Self::Open { .. } => "open",
            Self::OpenOk { .. } => "open-ok",
            Self::Input { .. } => "input",
            Self::Resize { .. } => "resize",
            Self::Close { .. } => "close",
            Self::List { .. } => "list",
            Self::ListReply { .. } => "list-reply",
            Self::Attach { .. } => "attach",
            Self::Detach { .. } => "detach",
            Self::Ack { .. } => "ack",
            Self::Foreground { .. } => "foreground",
            Self::ForegroundReply { .. } => "foreground-reply",
            Self::Output { .. } => "output",
            Self::ReplayEnd { .. } => "replay_end",
            Self::Exit { .. } => "exit",
            Self::Closed { .. } => "closed",
            Self::Error { .. } => "error",
            Self::Shutdown { .. } => "shutdown",
            Self::PrepareHandover { .. } => "prepare_handover",
            Self::Takeover { .. } => "takeover",
            Self::Manifest { .. } => "manifest",
            Self::Retained { .. } => "retained",
            Self::Descriptors { .. } => "descriptors",
            Self::Adopted { .. } => "adopted",
        }
    }

    pub fn validate(&self) -> Result<(), Error> {
        match self {
            Self::Challenge { daemon_pid, .. } | Self::HelloAck { daemon_pid, .. }
                if *daemon_pid == 0 || *daemon_pid > i32::MAX as u32 =>
            {
                return Err(Error::InvalidRecord)
            }
            Self::Hello { protocols, .. } if protocols.is_empty() || protocols.len() > 16 => {
                return Err(Error::InvalidRecord)
            }
            Self::Open { request } => {
                request.size.validate()?;
                request.meta.validate()?;
                let plan = &request.launch;
                if !valid_id(&request.id)
                    || request.label.is_empty()
                    || request.label.len() > 128
                    || request.folder.is_empty()
                    || request.folder.len() > 4096
                    || request.folder.contains('\0')
                    || request.label.contains('\0')
                    || request.reconstruction.len() > 8192
                    || plan.argv.is_empty()
                    || plan.argv.len() > 256
                    || plan.argv[0].is_empty()
                    || plan.argv.iter().any(|a| a.contains('\0'))
                    || plan
                        .env
                        .iter()
                        .any(|(k, v)| k.is_empty() || k.contains(['=', '\0']) || v.contains('\0'))
                {
                    return Err(Error::InvalidRecord);
                }
            }
            Self::OpenOk { session } => session.validate()?,
            Self::ListReply { sessions } => {
                if sessions.len() > MAX_SESSIONS {
                    return Err(Error::InvalidRecord);
                }
                let mut ids = std::collections::HashSet::new();
                let mut ended = 0;
                for session in sessions {
                    session.validate()?;
                    if !ids.insert(&session.id) {
                        return Err(Error::InvalidRecord);
                    }
                    if matches!(session.status, SessionState::Exited { .. }) {
                        ended += 1;
                    }
                }
                if ended > MAX_TOMBSTONES {
                    return Err(Error::InvalidRecord);
                }
            }
            Self::Resize { id, size } => {
                if !valid_id(id) {
                    return Err(Error::InvalidRecord);
                }
                // The size is not checked here: a resize is an input, and one the terminal will not take (past the cell
                // budget, zero) is refused for that terminal alone in `Terminals`. Failing the frame would end the
                // shared app connection for every terminal on it.
                let _ = size;
            }
            Self::Input { id, .. }
            | Self::Ack { id, .. }
            | Self::Foreground { id }
            | Self::ForegroundReply { id, .. }
            | Self::Close { id, .. }
            | Self::Attach { id, .. }
            | Self::Detach { id }
            | Self::Output { id, .. }
            | Self::Exit { id, .. }
            | Self::Closed { id }
            | Self::Retained { id, .. }
                if !valid_id(id) =>
            {
                return Err(Error::InvalidRecord)
            }
            Self::ReplayEnd {
                id,
                modes,
                complete,
                dropped,
            } => {
                if !valid_id(id)
                    || modes.as_ref().is_some_and(|m| m.bytes.len() > 8192)
                    || (*complete && *dropped != 0)
                {
                    return Err(Error::InvalidRecord);
                }
            }
            Self::Manifest { chunk } => chunk.validate()?,
            Self::Descriptors { entries } => {
                let mut seen = std::collections::HashSet::new();
                if entries.is_empty()
                    || entries.len() > 64
                    || entries
                        .iter()
                        .any(|e| !valid_id(&e.id) || !seen.insert((&e.id, e.slot)))
                {
                    return Err(Error::InvalidRecord);
                }
            }
            _ => (),
        }
        Ok(())
    }

    fn validate_tail(&self, length: usize) -> Result<(), Error> {
        match self {
            // A reconstruction entry is part of the same bounded frame, so it can never claim bytes the frame lacks.
            Self::Input { tape, .. } if *tape as usize > length => Err(Error::InvalidRecord),
            Self::Input { .. } | Self::Output { .. } => Ok(()),
            Self::Retained { offset, .. }
                if (*offset as u64 + length as u64) <= LANE_HISTORY as u64 =>
            {
                Ok(())
            }
            Self::Retained { .. } => Err(Error::TooLarge),
            _ if length != 0 => Err(Error::UnexpectedTail),
            _ => Ok(()),
        }
    }
}

pub fn decode(bytes: &[u8]) -> Result<(Envelope, &[u8]), Error> {
    let frame = frame::decode(bytes)?;
    let envelope: Envelope = serde_json::from_slice(frame.json).map_err(|_| Error::InvalidJson)?;
    envelope.message.validate()?;
    envelope.message.validate_tail(frame.tail.len())?;
    Ok((envelope, frame.tail))
}

/// Zeroizing frames and JSON buffers avoid retaining a launch environment or a handover token after send.
pub fn encode(envelope: &Envelope, tail: &[u8]) -> Result<Zeroizing<Vec<u8>>, Error> {
    envelope.message.validate()?;
    envelope.message.validate_tail(tail.len())?;
    let json = Zeroizing::new(serde_json::to_vec(envelope).map_err(|_| Error::InvalidJson)?);
    Ok(Zeroizing::new(frame::encode(&json, tail)?))
}
