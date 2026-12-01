//! Rule S2, the retention and block rules, and lane pipes in the one loop, with stand-in agents on real pipes. Every
//! stand-in is a shell script and every tape entry is opaque bytes: nothing here reads an agent message.
use super::{
    history::History,
    messages::{self, CloseSignal, Envelope, ErrorCode, Message},
    records::*,
    terminals::{tests::request, Delivery, Terminals},
};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

fn open(t: &mut Terminals, script: &str) -> String {
    let mut request = request(1, script, true);
    request.kind = SessionKind::Lane;
    request.label = "stand-in".into();
    request.reconstruction = b"seed".to_vec();
    let id = request.id.clone();
    let out = t.command(1, Message::Open { request }, &[], Instant::now());
    assert!(matches!(out[0].message, Message::OpenOk { .. }));
    id
}
fn until(t: &mut Terminals, f: impl FnMut(&[Delivery]) -> bool) {
    until_within(t, Duration::from_secs(6), f)
}
fn until_within(t: &mut Terminals, wait: Duration, mut f: impl FnMut(&[Delivery]) -> bool) {
    let deadline = Instant::now() + wait;
    loop {
        let out = t.tick(Instant::now());
        if f(&out) {
            return;
        }
        assert!(
            Instant::now() < deadline,
            "pipe stand-in did not reach expected state"
        );
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn tick_for(t: &mut Terminals, wait: Duration) {
    let deadline = Instant::now() + wait;
    while Instant::now() < deadline {
        t.tick(Instant::now());
        std::thread::sleep(Duration::from_millis(3));
    }
}
fn tick_until_file(t: &mut Terminals, path: &Path, length: u64) {
    let deadline = Instant::now() + Duration::from_secs(6);
    while std::fs::metadata(path).map(|m| m.len()).unwrap_or(0) < length {
        t.tick(Instant::now());
        assert!(Instant::now() < deadline, "the stand-in did not receive its input");
        std::thread::sleep(Duration::from_millis(2));
    }
}
fn bytes(out: &[Delivery], stream: Stream) -> Vec<u8> {
    out.iter()
        .filter(|d| matches!(d.message,Message::Output {stream:s,..} if s==stream))
        .flat_map(|d| d.tail.iter().copied())
        .collect()
}
/// One input frame as the app sends it: standard-input bytes, then the tape entry as the frame's last bytes.
fn input(t: &mut Terminals, peer: u64, id: &str, stdin: &[u8], tape: &[u8]) -> Vec<Delivery> {
    t.command(
        peer,
        Message::Input {
            id: id.into(),
            tape: tape.len() as u32,
        },
        &[stdin, tape].concat(),
        Instant::now(),
    )
}
fn stop(t: &mut Terminals, id: &str) {
    t.command(
        1,
        Message::Close {
            id: id.into(),
            signal: CloseSignal::Kill,
        },
        &[],
        Instant::now(),
    );
    let deadline = Instant::now() + Duration::from_secs(4);
    while !t.is_empty() {
        t.tick(Instant::now());
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(2));
    }
}
struct Scratch(PathBuf);
impl Scratch {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!(
            "manut-153h-{name}-{}",
            crate::terminal_status::new_key()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir.canonicalize().unwrap())
    }
    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn s2_lane_detach_preserves_ask_and_writes_zero_bytes_to_standin_until_attached() {
    let dir = Scratch::new("s2");
    let received = dir.path("stdin");
    let mut t = Terminals::default();
    let id = open(&mut t, &format!("printf 'request-id-153h\\n'; while IFS= read -r line; do printf '%s\\n' \"$line\" >> '{}'; printf 'answered:%s\\n' \"$line\"; done", received.display()));
    until(&mut t, |out| {
        bytes(out, Stream::Output)
            .windows(16)
            .any(|b| b == b"request-id-153h\n")
    });
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    // input from the app that let go of it is dropped for this lane alone: no refusal, which would end the connection (train 18
    // review), and, as the stand-in's file and the replays below show, nothing written and no entry kept
    let out = input(&mut t, 1, &id, b"forbidden\n", b"forbidden");
    assert!(out.is_empty());
    tick_for(&mut t, Duration::from_millis(180));
    assert!(!received.exists(), "detached stdin received bytes");
    for _ in 0..2 {
        let out = t.command(
            2,
            Message::Attach {
                id: id.clone(),
                replay: true,
            },
            &[],
            Instant::now(),
        );
        assert_eq!(bytes(&out, Stream::Output), b"request-id-153h\n");
        assert_eq!(bytes(&out, Stream::Reconstruction), b"\0\0\0\x04seed");
        assert!(!received.exists(), "replay wrote an answer");
    }
    assert!(input(&mut t, 2, &id, b"allow-once\n", b"answer").is_empty());
    until(&mut t, |out| {
        bytes(out, Stream::Output) == b"answered:allow-once\n"
    });
    assert_eq!(std::fs::read(&received).unwrap(), b"allow-once\n");
    let out = t.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    assert_eq!(
        bytes(&out, Stream::Reconstruction),
        b"\0\0\0\x04seed\0\0\0\x06answer"
    );
    stop(&mut t, &id);
}

/// The mutation check for S2 (M-S2, "detach keeps the queue") removes the queue's clearing from `detach`: the
/// earlier app's answer then reaches the agent once a new app attaches, and this test fails.
#[test]
fn s2_an_answer_queued_behind_a_full_pipe_never_reaches_the_agent_after_detach_or_a_new_attach() {
    let dir = Scratch::new("queued");
    let (go, received) = (dir.path("go"), dir.path("received"));
    let mut t = Terminals::default();
    let id = open(
        &mut t,
        &format!(
            "printf 'ready\\n'; while ! test -f '{}'; do sleep 0.01; done; exec cat > '{}'",
            go.display(),
            received.display()
        ),
    );
    until(&mut t, |out| bytes(out, Stream::Output) == b"ready\n");
    // The stand-in reads nothing yet, so the pipe fills and the rest waits in the daemon's queue behind it.
    let filler = vec![b'.'; 256 * 1024];
    assert!(input(&mut t, 1, &id, &filler, b"").is_empty());
    assert!(input(&mut t, 1, &id, b"ANSWER-153h\n", b"answer-entry").is_empty());
    tick_for(&mut t, Duration::from_millis(100));
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    std::fs::write(&go, b"go").unwrap();
    // Detached: what the pipe already held drains, and nothing more is written.
    tick_for(&mut t, Duration::from_millis(400));
    let drained = std::fs::read(&received).unwrap_or_default();
    assert!(
        drained.len() < filler.len(),
        "the queued rest of an input was written while detached"
    );
    // A new app attaching is no authority for an answer the earlier app queued.
    let out = t.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    assert!(!out
        .iter()
        .any(|d| matches!(d.message, Message::Error { .. })));
    tick_for(&mut t, Duration::from_millis(400));
    let after = std::fs::read(&received).unwrap();
    assert_eq!(after.len(), drained.len(), "a queued input outlived its app");
    assert!(!after.windows(6).any(|w| w == b"ANSWER"));
    // Part of a line reached the agent and its entry was never kept, so this lane can no longer be rebuilt.
    let snapshot = t.snapshot().unwrap();
    assert!(!snapshot.manifest.sessions[0].retained.complete);
    assert_eq!(snapshot.reconstruction[0], b"\0\0\0\x04seed");
    stop(&mut t, &id);
}

#[test]
fn lane_retention_blocks_detached_at_exact_cap_without_evicting_or_marking_incomplete() {
    let mut h = History::new(SessionKind::Lane, b"seed");
    assert_eq!(h.read_limit(false), LANE_HISTORY);
    h.push(&vec![b'x'; LANE_HISTORY - 2]);
    assert_eq!(h.read_limit(false), 2);
    h.push(b"x\n");
    assert_eq!(h.read_limit(false), 0);
    assert!(h.complete());
    assert_eq!(h.read_limit(true), usize::MAX);
    h.push(b"new\n");
    assert!(!h.complete());
    assert_eq!(h.bytes().len(), LANE_HISTORY);
    assert_eq!(&h.bytes()[LANE_HISTORY - 2..], b"x\n");
    // Once the history no longer reaches back, a detached lane is not read at all: its next write waits for an app.
    assert_eq!(h.read_limit(false), 0);
    h.stderr(&vec![b'e'; STDERR_HISTORY + 1]);
    assert_eq!(h.error_bytes(), vec![b'e'; STDERR_HISTORY]);
}

#[test]
fn lane_daemon_stops_reading_detached_stdout_but_attached_overflow_forwards_and_never_kills() {
    let mut t = Terminals::default();
    let id = open(&mut t, "printf 'ready\\n'; read go; exec /usr/bin/yes x");
    until(&mut t, |out| bytes(out, Stream::Output) == b"ready\n");
    assert!(input(&mut t, 1, &id, b"go\n", b"go").is_empty());
    t.tick(Instant::now());
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    let deadline = Instant::now() + Duration::from_secs(8);
    loop {
        t.tick(Instant::now());
        let snapshot = t.snapshot().unwrap();
        if snapshot.output[0].len() == LANE_HISTORY {
            break;
        }
        assert!(Instant::now() < deadline);
    }
    // Held at the exact cap: the history still reaches back to the start, and the program is blocked, not ended.
    tick_for(&mut t, Duration::from_millis(100));
    let snapshot = t.snapshot().unwrap();
    assert_eq!(snapshot.output[0].len(), LANE_HISTORY);
    assert!(snapshot.manifest.sessions[0].retained.complete);
    assert!(matches!(
        snapshot.manifest.sessions[0].session.status,
        SessionState::Running { .. }
    ));
    let out = t.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    let credit = out.iter().map(|d| d.tail.len() as u64).sum();
    t.command(
        2,
        Message::Ack {
            id: id.clone(),
            bytes: credit,
        },
        &[],
        Instant::now(),
    );
    until(&mut t, |out| !bytes(out, Stream::Output).is_empty());
    assert!(!t.snapshot().unwrap().manifest.sessions[0].retained.complete);
    stop(&mut t, &id);
}

#[test]
fn a_logical_input_in_several_frames_keeps_its_entry_once_and_a_detach_between_frames_invalidates() {
    let dir = Scratch::new("frames");
    let received = dir.path("received");
    let mut t = Terminals::default();
    let id = open(&mut t, &format!("exec cat > '{}'", received.display()));
    let first = vec![b'a'; 300 * 1024];
    assert!(input(&mut t, 1, &id, &first, b"").is_empty());
    assert!(input(&mut t, 1, &id, b"b\n", b"whole-entry").is_empty());
    tick_until_file(&mut t, &received, first.len() as u64 + 2);
    t.tick(Instant::now());
    let snapshot = t.snapshot().unwrap();
    assert!(snapshot.manifest.sessions[0].retained.complete);
    assert_eq!(
        snapshot.reconstruction[0],
        b"\0\0\0\x04seed\0\0\0\x0bwhole-entry"
    );
    // The next input's first frame reaches the agent whole, and the app goes before the frame with its entry.
    assert!(input(&mut t, 1, &id, b"c", b"").is_empty());
    tick_until_file(&mut t, &received, first.len() as u64 + 3);
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    let snapshot = t.snapshot().unwrap();
    assert!(
        !snapshot.manifest.sessions[0].retained.complete,
        "half a line reached the agent"
    );
    assert_eq!(
        snapshot.reconstruction[0],
        b"\0\0\0\x04seed\0\0\0\x0bwhole-entry"
    );
    stop(&mut t, &id);
}

#[test]
fn lane_partial_input_dropped_on_detach_invalidates_reconstruction_and_never_commits_its_tape() {
    let mut t = Terminals::default();
    let id = open(&mut t, "printf 'ready\\n'; /bin/sleep 20");
    until(&mut t, |out| bytes(out, Stream::Output) == b"ready\n");
    let out = input(
        &mut t,
        1,
        &id,
        &vec![b'x'; 128 * 1024],
        b"partial-must-not-commit",
    );
    assert!(out.is_empty());
    t.tick(Instant::now());
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    let snapshot = t.snapshot().unwrap();
    assert!(!snapshot.manifest.sessions[0].retained.complete);
    assert_eq!(snapshot.reconstruction[0], b"\0\0\0\x04seed");
    stop(&mut t, &id);
}

#[test]
fn only_a_lane_takes_a_tape_entry_and_an_entry_never_claims_more_than_its_frame() {
    let mut t = Terminals::default();
    let terminal = request(9, "read line", true);
    let id = terminal.id.clone();
    t.command(
        1,
        Message::Open { request: terminal },
        &[],
        Instant::now(),
    );
    for (tape, tail) in [(3, &b"ab\nxyz"[..]), (9, &b"ab"[..])] {
        let out = t.command(
            1,
            Message::Input {
                id: id.clone(),
                tape,
            },
            tail,
            Instant::now(),
        );
        assert!(matches!(
            out[0].message,
            Message::Error {
                code: ErrorCode::InvalidRequest
            }
        ));
    }
    let envelope = Envelope {
        protocol: Version,
        message: Message::Input {
            id: id.clone(),
            tape: 9,
        },
    };
    assert!(messages::encode(&envelope, b"ab").is_err());
    stop(&mut t, &id);
}

#[test]
fn a_lane_held_back_for_credit_watches_nothing_even_with_unread_stderr() {
    let mut t = Terminals::default();
    let id = open(
        &mut t,
        "(sleep 0.4; printf 'late\\n' >&2) & exec /usr/bin/yes x",
    );
    // The attached app never acknowledges, so its credit runs out and the lane is held back.
    let deadline = Instant::now() + Duration::from_secs(10);
    while !t.descriptors().is_empty() {
        t.tick(Instant::now());
        assert!(Instant::now() < deadline, "the lane was never held back");
    }
    std::thread::sleep(Duration::from_millis(700));
    // The late stderr line is unread now. A one-shot watch on it would wake the loop at once on every pass.
    assert!(t.descriptors().is_empty());
    t.tick(Instant::now());
    assert!(t.descriptors().is_empty());
    stop(&mut t, &id);
}

#[test]
fn a_detached_lane_whose_history_broke_is_not_read_yet_its_exit_still_ends_it() {
    let dir = Scratch::new("unread");
    let go = dir.path("go");
    let mut t = Terminals::default();
    let id = open(
        &mut t,
        &format!(
            "read line; while ! test -f '{}'; do sleep 0.01; done; printf 'unread words\\n'; exit 5",
            go.display()
        ),
    );
    // An input with no tape entry reached the agent, so this history can no longer rebuild the lane.
    assert!(input(&mut t, 1, &id, b"line\n", b"").is_empty());
    tick_for(&mut t, Duration::from_millis(50));
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    std::fs::write(&go, b"go").unwrap();
    let deadline = Instant::now() + Duration::from_secs(5);
    while matches!(t.list()[0].status, SessionState::Running {}) {
        t.tick(Instant::now());
        assert!(Instant::now() < deadline, "an unread lane that ended was never reaped");
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(t.list()[0].status, SessionState::Exited { code: Some(5) });
    let out = t.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    assert!(!bytes(&out, Stream::Output)
        .windows(6)
        .any(|w| w == b"unread"));
    assert!(out
        .iter()
        .any(|d| matches!(d.message, Message::Exit { code: Some(5), .. })));
}

#[test]
fn an_ended_lane_is_a_bounded_tombstone_that_attaches_with_its_exit_and_closes_without_a_signal() {
    let mut t = Terminals::default();
    let id = open(
        &mut t,
        "read go; printf 'last words\\n'; printf 'why\\n' >&2; exit 3",
    );
    assert!(input(&mut t, 1, &id, b"go\n", b"go").is_empty());
    t.tick(Instant::now());
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    let deadline = Instant::now() + Duration::from_secs(5);
    while matches!(t.list()[0].status, SessionState::Running {}) {
        t.tick(Instant::now());
        assert!(Instant::now() < deadline, "the stand-in did not end");
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(t.list()[0].status, SessionState::Exited { code: Some(3) });
    let out = t.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    assert_eq!(bytes(&out, Stream::Output), b"last words\n");
    assert_eq!(bytes(&out, Stream::Stderr), b"why\n");
    // A tombstone keeps no tape, so its replay can never claim a live history.
    assert!(out.iter().any(|d| matches!(
        d.message,
        Message::ReplayEnd {
            complete: false,
            ..
        }
    )));
    assert!(out
        .iter()
        .any(|d| matches!(d.message, Message::Exit { code: Some(3), .. })));
    let out = t.command(
        2,
        Message::Close {
            id: id.clone(),
            signal: CloseSignal::Hangup,
        },
        &[],
        Instant::now(),
    );
    assert!(matches!(out[0].message, Message::Closed { .. }));
    assert!(t.list().is_empty());
}

#[test]
fn an_agent_that_fails_at_once_still_opens_and_its_error_and_exit_reach_the_app() {
    let mut t = Terminals::default();
    for _ in 0..5 {
        let id = open(&mut t, "printf 'not signed in\\n' >&2; exit 7");
        let (mut error, mut code) = (vec![], None);
        until(&mut t, |out| {
            error.extend(bytes(out, Stream::Stderr));
            for d in out {
                if let Message::Exit { code: c, .. } = d.message {
                    code = Some(c);
                }
            }
            code.is_some()
        });
        assert_eq!(code, Some(Some(7)));
        assert_eq!(error, b"not signed in\n");
        t.command(
            1,
            Message::Close {
                id,
                signal: CloseSignal::Hangup,
            },
            &[],
            Instant::now(),
        );
        assert!(t.list().is_empty());
    }
}

#[test]
fn lane_handover_preserves_three_pipes_stderr_tape_and_unknown_exit_without_signalling() {
    if super::handover::isolate(
        module_path!(),
        "lane_handover_preserves_three_pipes_stderr_tape_and_unknown_exit_without_signalling",
    ) {
        return;
    }
    let mut old = Terminals::default();
    let id = open(
        &mut old,
        "printf 'ask\\n'; printf 'error-tail\\n' >&2; read answer; printf 'got:%s\\n' \"$answer\"",
    );
    let mut error = vec![];
    let mut output = vec![];
    until(&mut old, |out| {
        error.extend(bytes(out, Stream::Stderr));
        output.extend(bytes(out, Stream::Output));
        error == b"error-tail\n" && output == b"ask\n"
    });
    let snapshot = old.snapshot().unwrap();
    assert_eq!(
        super::handover::descriptor_refs(&snapshot.manifest)
            .unwrap()
            .len(),
        3
    );
    let (mut sender, mut receiver) = std::os::unix::net::UnixStream::pair().unwrap();
    sender.set_nonblocking(true).unwrap();
    receiver.set_nonblocking(true).unwrap();
    let receive = std::thread::spawn(move || {
        let until = Instant::now() + Duration::from_secs(4);
        let new = super::handover::collect(&receiver, until).unwrap();
        super::handover::send(&mut receiver, Message::Adopted {}, &[], &[], until).unwrap();
        new
    });
    super::handover::transfer(
        &mut sender,
        &mut old,
        Instant::now() + Duration::from_secs(4),
    )
    .unwrap();
    assert!(old.is_empty());
    let mut new = receive.join().unwrap();
    let out = new.command(
        2,
        Message::Attach {
            id: id.clone(),
            replay: true,
        },
        &[],
        Instant::now(),
    );
    assert_eq!(bytes(&out, Stream::Output), b"ask\n");
    assert_eq!(bytes(&out, Stream::Stderr), b"error-tail\n");
    assert_eq!(bytes(&out, Stream::Reconstruction), b"\0\0\0\x04seed");
    assert!(input(&mut new, 2, &id, b"once\n", b"").is_empty());
    let mut got = false;
    let mut exited = false;
    until(&mut new, |out| {
        got |= bytes(out, Stream::Output) == b"got:once\n";
        exited |= out
            .iter()
            .any(|d| matches!(d.message, Message::Exit { code: None, .. }));
        got && exited
    });
}

#[test]
fn s10_lane_uses_real_pipes_and_child_inherits_no_other_session_descriptors() {
    if super::handover::isolate(
        module_path!(),
        "s10_lane_uses_real_pipes_and_child_inherits_no_other_session_descriptors",
    ) {
        return;
    }
    let queue = super::os::Wake::new().unwrap();
    let mut t = Terminals::default();
    let id=open(&mut t,"/usr/bin/python3 -c 'import os; print([fd for fd in range(64) if os.path.exists(\"/dev/fd/%s\" % fd)]); print(os.isatty(0)); input()'");
    let mut output = vec![];
    // Python's start is the heavy part, and under the whole suite on CI's Mac it once took more than six seconds (run
    // 46682129394, item 153l's branch, which changes nothing here), so it has thirty, as the other heavy tests have.
    until_within(&mut t, Duration::from_secs(30), |out| {
        output.extend(bytes(out, Stream::Output));
        output.windows(6).any(|b| b == b"False\n")
    });
    assert_eq!(output, b"[0, 1, 2]\nFalse\n");
    stop(&mut t, &id);
    drop(queue);
}

#[test]
fn s1_pipe_storage_contains_no_agent_parser_or_policy() {
    for source in [
        include_str!("history.rs"),
        include_str!("terminals.rs"),
        include_str!("os/pipes.rs"),
    ] {
        for forbidden in [
            "agent_chat::",
            "approval_core",
            "serde_json::",
            "can_use_tool",
            "requestApproval",
        ] {
            assert!(
                !source.contains(forbidden),
                "daemon storage acquired agent policy: {forbidden}"
            );
        }
    }
}

/// Lanes of their own ids, for the refusals that concern one lane alone (153h review): `open` always names the same one.
fn open_lane(t: &mut Terminals, n: usize, script: &str) -> String {
    let mut request = request(n, script, true);
    request.kind = SessionKind::Lane;
    request.label = "stand-in".into();
    request.reconstruction = b"seed".to_vec();
    let id = request.id.clone();
    let out = t.command(1, Message::Open { request }, &[], Instant::now());
    assert!(matches!(out[0].message, Message::OpenOk { .. }));
    id
}
fn close_all(t: &mut Terminals, ids: &[&str]) {
    for id in ids {
        t.command(1, Message::Close { id: (*id).into(), signal: CloseSignal::Kill }, &[], Instant::now());
    }
    let deadline = Instant::now() + Duration::from_secs(4);
    while !t.is_empty() {
        t.tick(Instant::now());
        assert!(Instant::now() < deadline);
        std::thread::sleep(Duration::from_millis(2));
    }
}
/// An error names no request, so the app fails its whole connection on one, and every kept lane with it.
fn refused(out: &[Delivery]) -> bool {
    out.iter().any(|d| matches!(d.message, Message::Error { .. }))
}
fn echoed(t: &mut Terminals, id: &str, word: &[u8]) {
    let want = [b"got:", word].concat();
    let mut seen = Vec::new();
    until(t, |out| {
        seen.extend(out.iter().filter(|d| matches!(&d.message, Message::Output { id: i, stream: Stream::Output } if i == id)).flat_map(|d| d.tail.iter().copied()));
        seen.windows(want.len()).any(|w| w == want.as_slice())
    });
}
const ECHO: &str = "while IFS= read -r line; do printf 'got:%s\\n' \"$line\"; done";

#[test]
fn a_lane_whose_input_queue_is_full_is_let_go_of_alone_and_the_connection_and_the_other_lanes_stay() {
    let mut t = Terminals::default();
    // an agent that never reads its standard input, and one that does
    let full = open_lane(&mut t, 1, "exec sleep 30");
    let other = open_lane(&mut t, 2, ECHO);
    let mut last = Vec::new();
    for _ in 0..=crate::sessions::INPUT_QUEUE {
        last = input(&mut t, 1, &full, b"x\n", b"");
        assert!(!refused(&last), "one lane's full queue ended the connection");
    }
    assert!(last.iter().any(|d| matches!(&d.message, Message::Detach { id } if *id == full)));
    assert!(t.list().iter().any(|r| r.id == full && !r.attached), "that lane alone was let go of");
    // the other lane is still this app's, and takes its input
    assert!(!refused(&input(&mut t, 1, &other, b"hello\n", b"")));
    echoed(&mut t, &other, b"hello");
    close_all(&mut t, &[&full, &other]);
}

/// Train 18 review: one input is several frames, which the app sends without waiting for an answer, so the frames after the one
/// that let its lane go reach a lane that is no longer this app's. Each is dropped for that lane alone, the frame with the input's
/// entry included, and none is a refusal, which would end the connection and every kept lane on it, whatever the frame count.
#[test]
fn the_frames_of_an_input_after_its_lane_was_let_go_of_are_dropped_for_that_lane_alone() {
    let mut t = Terminals::default();
    let full = open_lane(&mut t, 1, "exec sleep 30");
    let other = open_lane(&mut t, 2, ECHO);
    // the agent reads nothing, and its queue fills to the last input it can hold
    for _ in 0..crate::sessions::INPUT_QUEUE {
        assert!(!refused(&input(&mut t, 1, &full, b"x\n", b"")));
    }
    // the next input's first frame does not fit: the lane is let go of, and the input's other frames are already on their way
    let part = vec![b'y'; 64 * 1024];
    let first = input(&mut t, 1, &full, &part, b"");
    assert!(first.iter().any(|d| matches!(&d.message, Message::Detach { id } if *id == full)));
    for frame in 1..16 {
        assert!(!refused(&input(&mut t, 1, &full, &part, b"")), "frame {frame} after the detach ended the connection");
    }
    assert!(!refused(&input(&mut t, 1, &full, b"y\n", b"cut-entry")), "the frame with the input's entry ended the connection");
    assert!(t.list().iter().any(|r| r.id == full && !r.attached), "that lane alone was let go of");
    // nothing of the cut input is kept for a replay
    let snapshot = t.snapshot().unwrap();
    let at = snapshot.manifest.sessions.iter().position(|s| s.session.id == full).unwrap();
    assert!(!snapshot.reconstruction[at].windows(9).any(|w| w == b"cut-entry"));
    // the other lane is still this app's, and takes its input
    assert!(!refused(&input(&mut t, 1, &other, b"hello\n", b"")));
    echoed(&mut t, &other, b"hello");
    close_all(&mut t, &[&full, &other]);
}

#[test]
fn an_input_that_races_a_lanes_exit_is_dropped_for_that_lane_alone() {
    let mut t = Terminals::default();
    let ended = open_lane(&mut t, 1, "exit 3");
    let other = open_lane(&mut t, 2, ECHO);
    until(&mut t, |out| out.iter().any(|d| matches!(&d.message, Message::Exit { id, .. } if *id == ended)));
    // the app's input was on its way when the agent ended: dropped, and the app hears the exit it already has
    assert!(!refused(&input(&mut t, 1, &ended, b"late\n", b"")), "an input racing an exit ended the connection");
    assert!(!refused(&input(&mut t, 1, &other, b"hello\n", b"")));
    echoed(&mut t, &other, b"hello");
    close_all(&mut t, &[&ended, &other]);
}

#[test]
fn a_late_ack_for_a_lane_this_app_no_longer_holds_is_dropped() {
    let mut t = Terminals::default();
    let id = open_lane(&mut t, 1, "while :; do echo out; sleep 0.01; done");
    until(&mut t, |out| !bytes(out, Stream::Output).is_empty());
    // the helper lets the app go of it (its 30 s wait does this too), and the app's credit for the bytes it drew arrives after
    t.command(1, Message::Detach { id: id.clone() }, &[], Instant::now());
    assert!(!refused(&t.command(1, Message::Ack { id: id.clone(), bytes: 1 }, &[], Instant::now())));
    close_all(&mut t, &[&id]);
}
