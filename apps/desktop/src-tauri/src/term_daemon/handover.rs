//! Ownership changes only after a complete, validated transfer and the successor's adopted answer.

use super::{
    frame,
    messages::{self, DescriptorRef, DescriptorSlot, Envelope, Message, Secret32},
    os,
    records::*,
    terminals::Terminals,
};
use std::io::{self, Write};
use std::os::fd::{OwnedFd, RawFd};
use std::os::unix::net::UnixStream;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

pub const WINDOW: Duration = Duration::from_secs(10);

/// The app provides process creation and reconnect, so signed-build policy can use test stand-ins.
pub fn upgrade(
    mut stream: UnixStream,
    key: &[u8; 32],
    spawn: impl FnOnce(&[u8; 64]) -> io::Result<()>,
    mut reconnect: impl FnMut() -> io::Result<UnixStream>,
) -> io::Result<UnixStream> {
    let mut material = Zeroizing::new([0; 64]);
    material[..32].copy_from_slice(key);
    material[32..48].copy_from_slice(&os::random());
    material[48..].copy_from_slice(&os::random());
    let until = Instant::now() + super::door::PROVE;
    send(
        &mut stream,
        Message::PrepareHandover {
            token: Secret32(Zeroizing::new(
                material[32..].try_into().map_err(|_| os::refused())?,
            )),
        },
        &[],
        &[],
        until,
    )?;
    // App workers never receive rights. Only the single-threaded successor may call recvmsg.
    let reply = super::door::receive(&mut stream, &mut super::door::Incoming::new(), until)?;
    if !matches!(reply, Message::HelloAck { handover: true, .. }) {
        return Err(os::refused());
    }
    // Free the preparation connection before S connects, preserving the two-peer limit.
    drop(stream);
    spawn(&material)?;
    let until = Instant::now() + WINDOW;
    let mut delay = Duration::from_millis(10);
    loop {
        deadline(until)?;
        if let Ok(stream) = reconnect() {
            return Ok(stream);
        }
        std::thread::sleep(delay.min(until.saturating_duration_since(Instant::now())));
        delay = (delay * 2).min(Duration::from_millis(200));
    }
}

/// Stable releases and this repository's nightly.YYYYMMDD format have known ordering. Other labels fail closed.
pub fn compatible(remote: &str, current: &str) -> bool {
    fn release(s: &str) -> Option<([u32; 3], u8, u32)> {
        let (base, rank, date) = match s.split_once("-nightly.") {
            Some((base, date)) if date.len() == 8 && date.bytes().all(|b| b.is_ascii_digit()) => {
                (base, 0, date.parse().ok()?)
            }
            Some(_) => return None,
            None => (s, 1, 0),
        };
        let mut parts = base.split('.');
        let mut result = [0; 3];
        for value in &mut result {
            let part = parts.next()?;
            if part.is_empty()
                || part.len() > 1 && part.starts_with('0')
                || !part.bytes().all(|b| b.is_ascii_digit())
            {
                return None;
            }
            *value = part.parse().ok()?;
        }
        parts.next().is_none().then_some((result, rank, date))
    }
    match (release(remote), release(current)) {
        (Some(old), Some(new)) => old <= new,
        _ => false,
    }
}

pub struct Grant {
    token: Secret32,
    pub until: Instant,
}
impl Grant {
    pub fn new(token: Secret32) -> Self {
        Self {
            token,
            until: Instant::now() + WINDOW,
        }
    }
    /// Taking the grant consumes even a wrong or expired attempt. A replay cannot start another transfer.
    pub fn consume(grant: &mut Option<Self>, token: &Secret32) -> io::Result<Instant> {
        let grant = grant.take().ok_or_else(os::refused)?;
        if Instant::now() >= grant.until
            || !super::proof::constant_time_eq(&grant.token.0, &token.0)
        {
            return Err(os::refused());
        }
        Ok(grant.until)
    }
}

pub struct Snapshot {
    pub manifest: Manifest,
    pub output: Vec<Vec<u8>>,
    pub stderr: Vec<Vec<u8>>,
    pub reconstruction: Vec<Vec<u8>>,
    pub descriptors: Vec<RawFd>,
}

fn encode(message: Message, tail: &[u8]) -> io::Result<Zeroizing<Vec<u8>>> {
    messages::encode(
        &Envelope {
            protocol: Version,
            message,
        },
        tail,
    )
    .map_err(|_| os::refused())
}
fn deadline(until: Instant) -> io::Result<()> {
    if Instant::now() >= until {
        Err(io::ErrorKind::TimedOut.into())
    } else {
        Ok(())
    }
}
pub fn send(
    stream: &mut UnixStream,
    message: Message,
    tail: &[u8],
    fds: &[RawFd],
    until: Instant,
) -> io::Result<()> {
    let bytes = encode(message, tail)?;
    let mut offset = 0;
    while offset < bytes.len() {
        deadline(until)?;
        let result = if offset == 0 && !fds.is_empty() {
            os::send_rights(stream, &bytes, fds)
        } else {
            stream.write(&bytes[offset..])
        };
        match result {
            Ok(0) => return Err(os::refused()),
            Ok(n) => offset += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(2))
            }
            Err(e) => return Err(e),
        }
    }
    Ok(())
}

/// Read exactly one bounded frame, never overreading rights that belong to the next descriptor frame.
pub fn receive(
    stream: &UnixStream,
    until: Instant,
) -> io::Result<(Message, Vec<u8>, Vec<OwnedFd>)> {
    let mut bytes = Zeroizing::new(vec![0; 4]);
    let mut fds = vec![];
    let mut offset = 0;
    loop {
        deadline(until)?;
        match os::receive_rights(stream, &mut bytes[offset..], &mut fds) {
            Ok(0) => return Err(io::ErrorKind::UnexpectedEof.into()),
            Ok(n) => offset += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => {
                std::thread::sleep(Duration::from_millis(2));
                continue;
            }
            Err(e) => return Err(e),
        }
        if offset == bytes.len() {
            if bytes.len() == 4 {
                let length = frame::frame_length(&bytes).map_err(|_| os::refused())?;
                bytes.resize(length, 0);
            } else {
                let (envelope, tail) = messages::decode(&bytes).map_err(|_| os::refused())?;
                if !fds.is_empty() && !matches!(envelope.message, Message::Descriptors { .. }) {
                    return Err(os::refused());
                }
                return Ok((envelope.message, tail.to_vec(), fds));
            }
        }
    }
}

pub fn descriptor_refs(manifest: &Manifest) -> io::Result<Vec<DescriptorRef>> {
    let mut refs = vec![];
    for entry in &manifest.sessions {
        if entry.session.kind == SessionKind::Terminal && entry.retained.stderr_bytes != 0 {
            return Err(os::refused());
        }
        if matches!(entry.session.status, SessionState::Running {}) {
            let slots = match entry.session.kind {
                SessionKind::Terminal => vec![DescriptorSlot::Master],
                SessionKind::Lane => vec![
                    DescriptorSlot::Stdin,
                    DescriptorSlot::Stdout,
                    DescriptorSlot::Stderr,
                ],
            };
            for slot in slots {
                refs.push(DescriptorRef {
                    id: entry.session.id.clone(),
                    slot,
                });
            }
        }
    }
    Ok(refs)
}

pub fn transmit(stream: &mut UnixStream, snapshot: &Snapshot, until: Instant) -> io::Result<()> {
    for chunk in snapshot.manifest.chunks().map_err(|_| os::refused())? {
        send(stream, Message::Manifest { chunk }, &[], &[], until)?;
    }
    let count = snapshot.manifest.sessions.len();
    if snapshot.output.len() != count
        || snapshot.stderr.len() != count
        || snapshot.reconstruction.len() != count
    {
        return Err(os::refused());
    }
    for (index, entry) in snapshot.manifest.sessions.iter().enumerate() {
        for (stream_kind, bytes) in [
            (Stream::Output, &snapshot.output[index]),
            (Stream::Stderr, &snapshot.stderr[index]),
            (Stream::Reconstruction, &snapshot.reconstruction[index]),
        ] {
            for (offset, chunk) in bytes.chunks(64 * 1024).enumerate() {
                send(
                    stream,
                    Message::Retained {
                        id: entry.session.id.clone(),
                        stream: stream_kind,
                        offset: (offset * 64 * 1024) as u32,
                    },
                    chunk,
                    &[],
                    until,
                )?;
            }
        }
    }
    let refs = descriptor_refs(&snapshot.manifest)?;
    if refs.len() != snapshot.descriptors.len() {
        return Err(os::refused());
    }
    for (entries, fds) in refs.chunks(64).zip(snapshot.descriptors.chunks(64)) {
        send(
            stream,
            Message::Descriptors {
                entries: entries.to_vec(),
            },
            &[],
            fds,
            until,
        )?;
    }
    Ok(())
}

pub fn transfer(
    stream: &mut UnixStream,
    sessions: &mut Terminals,
    until: Instant,
) -> io::Result<()> {
    sessions.flush_held(Instant::now());
    let snapshot = sessions.snapshot()?;
    transfer_snapshot(stream, sessions, &snapshot, until)
}

fn transfer_snapshot(
    stream: &mut UnixStream,
    sessions: &mut Terminals,
    snapshot: &Snapshot,
    until: Instant,
) -> io::Result<()> {
    transmit(stream, snapshot, until)?;
    let (message, _, fds) = receive(stream, until)?;
    if !matches!(message, Message::Adopted {}) || !fds.is_empty() {
        return Err(os::refused());
    }
    // S13's commit point. Every earlier return preserves the old owner's descriptors and session state.
    sessions.release();
    Ok(())
}

pub fn collect(stream: &UnixStream, until: Instant) -> io::Result<Terminals> {
    let (message, _, fds) = receive(stream, until)?;
    if !fds.is_empty() {
        return Err(os::refused());
    }
    let Message::Manifest { chunk } = message else {
        return Err(os::refused());
    };
    if chunk.index != 0 {
        return Err(os::refused());
    }
    let parts = chunk.parts;
    let mut chunks = vec![chunk];
    for _ in 1..parts {
        let (message, _, fds) = receive(stream, until)?;
        let Message::Manifest { chunk } = message else {
            return Err(os::refused());
        };
        if !fds.is_empty() {
            return Err(os::refused());
        }
        chunks.push(chunk);
    }
    let manifest = Manifest::assemble(chunks).map_err(|_| os::refused())?;
    let refs = descriptor_refs(&manifest)?;
    let mut output = vec![];
    let mut stderr = vec![];
    let mut reconstruction = vec![];
    for entry in &manifest.sessions {
        if !entry.session.keep {
            return Err(os::refused());
        }
        for (stream_kind, size, collection) in [
            (Stream::Output, entry.retained.output_bytes, &mut output),
            (Stream::Stderr, entry.retained.stderr_bytes, &mut stderr),
            (
                Stream::Reconstruction,
                entry.retained.reconstruction_bytes,
                &mut reconstruction,
            ),
        ] {
            let mut bytes = vec![];
            while bytes.len() < size as usize {
                let (message, tail, fds) = receive(stream, until)?;
                match message {
                    Message::Retained { id, stream, offset }
                        if id == entry.session.id
                            && stream == stream_kind
                            && offset as usize == bytes.len()
                            && !tail.is_empty()
                            && bytes.len() + tail.len() <= size as usize
                            && fds.is_empty() =>
                    {
                        bytes.extend(tail)
                    }
                    _ => return Err(os::refused()),
                }
            }
            collection.push(bytes);
        }
    }
    let mut descriptors = vec![];
    while descriptors.len() < refs.len() {
        let (message, _, fds) = receive(stream, until)?;
        let Message::Descriptors { entries } = message else {
            return Err(os::refused());
        };
        let start = descriptors.len();
        if entries.len() != fds.len()
            || start + entries.len() > refs.len()
            || entries != refs[start..start + entries.len()]
        {
            return Err(os::refused());
        }
        descriptors.extend(fds);
    }
    Terminals::adopt(manifest, output, stderr, reconstruction, descriptors)
}

#[cfg(test)]
mod tests;

/// Darwin has no atomic close-on-exec receipt. Test the real successor's process isolation rather than racing
/// unrelated test workers that intentionally spawn children while another test owns just-received rights.
#[cfg(test)]
pub fn isolate(module: &str, name: &str) -> bool {
    let case = format!("{}::{name}", module.split_once("::").unwrap().1);
    if std::env::var("MANUT_TEST_153G_CASE").as_deref() == Ok(case.as_str()) {
        return false;
    }
    assert!(
        os::test_process(&case).unwrap(),
        "isolated test failed: {case}"
    );
    true
}
