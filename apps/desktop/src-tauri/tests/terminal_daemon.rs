//! Real headless binary tests. Every key, argument and environment value here is synthetic.
#![cfg(target_os = "macos")]
use manut_lib::term_daemon::{
    self, door, frame,
    messages::{self, Envelope, Health, Message, Role},
    proof::{MutualProof, Side, Transcript},
    records::Version,
};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

const KEY: [u8; 32] = [71; 32];
const CANARY: &str = "synthetic-153d-canary-do-not-persist";
static NEXT: AtomicU64 = AtomicU64::new(0);
struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        let root = std::env::temp_dir().canonicalize().unwrap();
        let path = root.join(format!(
            "m153d-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        Self(path)
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}
struct Daemon {
    child: Child,
    dir: PathBuf,
}
impl Daemon {
    fn start(dir: &Path) -> Self {
        Self::with_temp(dir, None)
    }
    fn with_temp(dir: &Path, temp: Option<&Path>) -> Self {
        let (daemon, mut key) = Self::spawn(dir, temp);
        key.write_all(&KEY).unwrap();
        daemon
    }
    /// The daemon and the write end of its key pipe, still open: it reads its key from the pipe once, whenever it gets there.
    fn spawn(dir: &Path, temp: Option<&Path>) -> (Self, ChildStdin) {
        let mut command = Command::new(env!("CARGO_BIN_EXE_manut"));
        command
            .args(["--terminal-daemon", "--dir"])
            .arg(dir)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(temp) = temp {
            command.env("TMPDIR", temp);
        }
        command.env("MANUT_153D_SYNTHETIC", CANARY);
        let mut child = command.spawn().unwrap();
        let key = child.stdin.take().unwrap();
        let daemon = Self {
            child,
            dir: dir.to_owned(),
        };
        (daemon, key)
    }
    fn ready(&mut self) {
        let until = Instant::now() + Duration::from_secs(8);
        while door::inspect(&self.dir).is_err() {
            if let Some(status) = self.child.try_wait().unwrap() {
                // Item 153l: a daemon that holds its lock and has opened its log says there which startup step ended it.
                // One that ended before then wrote nothing, so an empty log names no step: another process's lock, a folder
                // or lock file the checks refuse, an `flock` error, a lock file replaced once it was locked, a refused log
                // and a key that never came all end a start that way. The status and the folder's names narrow it down.
                panic!(
                    "daemon exited before its socket was ready ({status}); its folder holds {:?} and its log says {:?}",
                    names(&self.dir),
                    fs::read_to_string(self.dir.join("daemon.log")).unwrap_or_default()
                );
            }
            assert!(Instant::now() < until, "socket did not become ready");
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    fn ended(&mut self, seconds: u64) -> bool {
        let until = Instant::now() + Duration::from_secs(seconds);
        loop {
            if self.child.try_wait().unwrap().is_some() {
                return true;
            }
            if Instant::now() >= until {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
}
impl Drop for Daemon {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
fn env(message: Message) -> Envelope {
    Envelope {
        protocol: Version,
        message,
    }
}
fn write(stream: &mut UnixStream, message: Message, tail: &[u8]) {
    stream
        .write_all(&messages::encode(&env(message), tail).unwrap())
        .unwrap();
}
fn read(stream: &mut UnixStream) -> Message {
    packet(stream).0
}
fn packet(stream: &mut UnixStream) -> (Message, Vec<u8>) {
    stream
        .set_read_timeout(Some(Duration::from_secs(35)))
        .unwrap();
    let mut prefix = [0; 4];
    stream.read_exact(&mut prefix).unwrap();
    let length = frame::frame_length(&prefix).unwrap();
    let mut bytes = zeroize::Zeroizing::new(vec![0; length]);
    bytes[..4].copy_from_slice(&prefix);
    stream.read_exact(&mut bytes[4..]).unwrap();
    let (envelope, tail) = messages::decode(&bytes).unwrap();
    (envelope.message, tail.to_vec())
}

fn raw(path: &Path) -> UnixStream {
    UnixStream::connect(path.join("daemon.sock")).unwrap()
}
fn closed(stream: &mut UnixStream) -> bool {
    // Darwin may reject socket timeout changes after a peer closes, so inspect closure without socket options.
    stream.set_nonblocking(true).unwrap();
    let mut bytes = [0; 1024];
    match stream.read(&mut bytes) {
        Ok(0) => true,
        Err(e)
            if [
                std::io::ErrorKind::ConnectionReset,
                std::io::ErrorKind::BrokenPipe,
            ]
            .contains(&e.kind()) =>
        {
            true
        }
        Ok(_) => panic!("unexpected frame after refusal"),
        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => false,
        Err(e) => panic!("unexpected read error: {e}"),
    }
}
fn wait_closed(stream: &mut UnixStream, seconds: u64) {
    let until = Instant::now() + Duration::from_secs(seconds);
    while !closed(stream) {
        assert!(Instant::now() < until, "peer stayed open");
        std::thread::sleep(Duration::from_millis(10));
    }
}
#[track_caller]
fn client(path: &Path) -> UnixStream {
    let started = Instant::now();
    let stream = match door::connect(path, Zeroizing::new(KEY)) {
        Ok(stream) => stream,
        Err(error) => panic!("door::connect refused after {:?}: {error:?}", started.elapsed()),
    };
    stream.set_nonblocking(false).unwrap();
    stream
}
fn shutdown(daemon: &mut Daemon) {
    let mut stream = client(&daemon.dir);
    write(&mut stream, Message::Shutdown {}, &[]);
    assert!(daemon.ended(4));
    assert!(daemon.child.try_wait().unwrap().unwrap().success());
}
fn proof_start(path: &Path) -> (UnixStream, MutualProof) {
    let mut stream = raw(path);
    let Message::Challenge {
        side: Side::Daemon,
        nonce,
        daemon_pid,
    } = read(&mut stream)
    else {
        panic!("challenge")
    };
    let client_nonce = [19; 16];
    write(
        &mut stream,
        Message::Challenge {
            side: Side::Client,
            nonce: client_nonce,
            daemon_pid,
        },
        &[],
    );
    let mut proof = MutualProof::new(
        Zeroizing::new(KEY),
        Transcript {
            daemon_nonce: nonce,
            client_nonce,
            daemon_pid,
        },
        Side::Client,
    )
    .unwrap();
    let Message::Proof {
        side: Side::Daemon,
        mac,
    } = read(&mut stream)
    else {
        panic!("proof")
    };
    proof.verify(&mac).unwrap();
    (stream, proof)
}
/// The names in a daemon's folder, sorted: no contents, so nothing a test prints can hold more than the names.
fn names(path: &Path) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(path)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    names.sort();
    names
}
fn contents(path: &Path) -> Vec<u8> {
    let mut out = Vec::new();
    for file in fs::read_dir(path).unwrap() {
        let file = file.unwrap();
        if file.file_type().unwrap().is_file() {
            out.extend(fs::read(file.path()).unwrap());
        } else if file.file_type().unwrap().is_dir() {
            out.extend(contents(&file.path()));
        }
    }
    out
}
fn lacks(bytes: &[u8], value: &[u8]) {
    assert!(
        !bytes.windows(value.len()).any(|part| part == value),
        "synthetic canary leaked"
    );
}

#[test]
fn s1_whole_frame_list_is_pinned() {
    // Compare the actual enum's serde names too, so an added variant cannot hide outside the golden cases.
    let source = include_str!("../src/term_daemon/messages.rs");
    let source = source
        .split("pub enum Message {")
        .nth(1)
        .unwrap()
        .split("pub struct Envelope")
        .next()
        .unwrap();
    let names: Vec<_> = source
        .lines()
        .filter_map(|line| {
            line.trim()
                .strip_prefix("#[serde(rename = \"")
                .and_then(|s| s.strip_suffix("\")]"))
        })
        .collect();
    assert_eq!(
        names,
        [
            "challenge",
            "proof",
            "hello",
            "hello-ack",
            "open",
            "open-ok",
            "input",
            "resize",
            "close",
            "list",
            "list-reply",
            "attach",
            "detach",
            "ack",
            "foreground",
            "foreground-reply",
            "output",
            "replay_end",
            "exit",
            "closed",
            "error",
            "shutdown",
            "prepare_handover",
            "takeover",
            "manifest",
            "retained",
            "descriptors",
            "adopted"
        ]
    );
}

#[test]
fn s1_failed_proof_then_hello_and_input_writes_nothing() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let (mut stream, _) = proof_start(&temp.0);
    // Pipeline a bad proof and a valid hello/input. There must be no hello-ack and no input dispatch.
    let mut bytes = Vec::new();
    for (message, tail) in [
        (
            Message::Proof {
                side: Side::Client,
                mac: [0; 32],
            },
            &[][..],
        ),
        (
            Message::Hello {
                protocols: vec![1],
                role: Role::App,
            },
            &[][..],
        ),
        (
            Message::Input { id: "s12-0123456789abcdef".into(), tape: 0 },
            CANARY.as_bytes(),
        ),
    ] {
        bytes.extend_from_slice(&messages::encode(&env(message), tail).unwrap());
    }
    stream.write_all(&bytes).unwrap();
    wait_closed(&mut stream, 4);
    lacks(&contents(&temp.0), CANARY.as_bytes());
    shutdown(&mut daemon);
}

#[test]
fn authenticated_list_is_empty_and_shutdown_is_explicit() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut stream = client(&temp.0);
    write(&mut stream, Message::List {}, &[]);
    assert!(matches!(read(&mut stream), Message::ListReply { sessions } if sessions.is_empty()));
    write(&mut stream, Message::Shutdown {}, &[]);
    assert!(daemon.ended(3));
    for name in ["daemon.lock", "daemon.log"] {
        let meta = fs::symlink_metadata(temp.0.join(name)).unwrap();
        assert_eq!(meta.mode() & 0o7777, 0o600);
    }
    assert!(!temp.0.join("daemon.sock").exists());
}

#[test]
fn s4_sources_open_only_local_sockets() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/term_daemon");
    for entry in fs::read_dir(root).unwrap() {
        let path = entry.unwrap().path();
        if path.extension().is_some_and(|s| s == "rs") {
            let source = fs::read_to_string(&path).unwrap();
            for forbidden in [
                "TcpListener",
                "TcpStream",
                "UdpSocket",
                "AF_INET",
                "SocketAddr",
                "ToSocketAddrs",
            ] {
                assert!(
                    !source.contains(forbidden),
                    "{} opens or names a network socket: {forbidden}",
                    path.display()
                );
            }
            // The test module is the last `#[cfg(test)]` of os.rs; the two test binds below count only after it.
            let test_module_from = if path.file_name().is_some_and(|n| n == "os.rs") {
                source
                    .lines()
                    .enumerate()
                    .filter(|(_, line)| line.trim() == "#[cfg(test)]")
                    .map(|(number, _)| number)
                    .last()
            } else {
                None
            };
            for (number, line) in source
                .lines()
                .enumerate()
                .filter(|(_, line)| line.contains("::bind("))
            {
                // Item 267's test of the reconnect's prepared sockets (os.rs, `session_tests`) binds two Unix sockets of its own
                // under /tmp, one left stale and one live, to stand for a helper that went away and one that came back. They are
                // local by kind and reviewed by the lead, so they are named here line for line, and accepted only in os.rs after
                // its test module begins: the same statement in production code, or in another file, still fails.
                let in_reviewed_test = test_module_from.is_some_and(|from| number > from)
                    && (line.trim() == "drop(UnixListener::bind(&stale).unwrap());"
                        || line.trim() == "let listener = UnixListener::bind(&live).unwrap();");
                assert!(
                    line.contains("UnixListener::bind(\"daemon.sock\")")
                        || line.contains("os::bind()")
                        || in_reviewed_test,
                    "unreviewed bind: {} line {}: {line}",
                    path.display(),
                    number + 1
                );
            }
        }
    }
}

#[test]
fn s4_binary_descriptors_contain_unix_but_no_network_socket() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let stream = client(&temp.0);
    // Layout checked by compiling offsetof(socket_fdinfo, psi.soi_family) against the installed SDK.
    let pid = daemon.child.id() as i32;
    let need =
        unsafe { libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, std::ptr::null_mut(), 0) };
    assert!(need > 0);
    let mut fds: Vec<libc::proc_fdinfo> =
        vec![
            unsafe { std::mem::zeroed() };
            need as usize / std::mem::size_of::<libc::proc_fdinfo>() + 16
        ];
    let got = unsafe {
        libc::proc_pidinfo(
            pid,
            libc::PROC_PIDLISTFDS,
            0,
            fds.as_mut_ptr().cast(),
            std::mem::size_of_val(fds.as_slice()) as i32,
        )
    };
    assert!(got > 0);
    fds.truncate(got as usize / std::mem::size_of::<libc::proc_fdinfo>());
    let mut unix = 0;
    for fd in fds
        .iter()
        .filter(|fd| fd.proc_fdtype == libc::PROX_FDTYPE_SOCKET as u32)
    {
        let mut info = [0u8; 792];
        let got = unsafe {
            libc::proc_pidfdinfo(
                pid,
                fd.proc_fd,
                3,
                info.as_mut_ptr().cast(),
                info.len() as i32,
            )
        };
        assert_eq!(got, 792, "could not inspect a socket");
        let family = i32::from_ne_bytes(info[184..188].try_into().unwrap());
        assert!(
            ![libc::AF_INET, libc::AF_INET6].contains(&family),
            "network socket on fd {}",
            fd.proc_fd
        );
        if family == libc::AF_UNIX {
            unix += 1;
        }
    }
    assert!(
        unix >= 2,
        "must observe the listener and authenticated connection"
    );
    drop(stream);
}

#[test]
fn s5_wrong_key_and_newer_protocol_are_refused_without_stopping_daemon() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    assert!(door::connect(&temp.0, Zeroizing::new([72; 32])).is_err());
    let (mut stream, mut proof) = proof_start(&temp.0);
    write(
        &mut stream,
        Message::Proof {
            side: Side::Client,
            mac: proof.answer().unwrap(),
        },
        &[],
    );
    write(
        &mut stream,
        Message::Hello {
            protocols: vec![2],
            role: Role::App,
        },
        &[],
    );
    wait_closed(&mut stream, 4);
    assert!(daemon.child.try_wait().unwrap().is_none());
    shutdown(&mut daemon);
}

#[test]
fn s5_stale_socket_is_replaced_after_a_failed_connect() {
    let temp = Temp::new();
    let stale = UnixListener::bind(temp.0.join("daemon.sock")).unwrap();
    fs::set_permissions(
        temp.0.join("daemon.sock"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    let inode = fs::metadata(temp.0.join("daemon.sock")).unwrap().ino();
    drop(stale);
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    assert_ne!(
        fs::metadata(temp.0.join("daemon.sock")).unwrap().ino(),
        inode
    );
    shutdown(&mut daemon);
}

#[test]
fn s5_answering_socket_without_lock_is_never_replaced_or_sent_a_frame() {
    let temp = Temp::new();
    let live = UnixListener::bind(temp.0.join("daemon.sock")).unwrap();
    fs::set_permissions(
        temp.0.join("daemon.sock"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    live.set_nonblocking(true).unwrap();
    let inode = fs::metadata(temp.0.join("daemon.sock")).unwrap().ino();
    assert!(door::connect(&temp.0, Zeroizing::new(KEY)).is_err());
    assert!(
        live.accept().is_err(),
        "client connected without a held lock"
    );
    let mut daemon = Daemon::start(&temp.0);
    assert!(daemon.ended(4));
    assert!(!daemon.child.try_wait().unwrap().unwrap().success());
    let (mut probe, _) = live
        .accept()
        .expect("must probe before considering removal");
    wait_closed(&mut probe, 2);
    assert_eq!(
        fs::metadata(temp.0.join("daemon.sock")).unwrap().ino(),
        inode
    );
    // It held the lock, so it says why it ended (item 153l).
    assert_eq!(
        fs::read_to_string(temp.0.join("daemon.log")).unwrap(),
        "socket_refused\n"
    );
}

fn started(pid: u32) -> u64 {
    let mut info: libc::proc_bsdinfo = unsafe { std::mem::zeroed() };
    let size = std::mem::size_of::<libc::proc_bsdinfo>() as i32;
    assert_eq!(
        unsafe {
            libc::proc_pidinfo(
                pid as i32,
                libc::PROC_PIDTBSDINFO,
                0,
                (&mut info as *mut libc::proc_bsdinfo).cast(),
                size,
            )
        },
        size
    );
    info.pbi_start_tvsec * 1000 + info.pbi_start_tvusec / 1000
}

fn held_lock(path: &Path, protocol: u16, version: &str, pid: u32) -> File {
    let mut lock = OpenOptions::new()
        .create_new(true)
        .read(true)
        .write(true)
        .mode(0o600)
        .open(path.join("daemon.lock"))
        .unwrap();
    assert_eq!(
        unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
        0
    );
    let started = started(pid);
    write!(
        lock,
        "{}",
        serde_json::json!({"pid":pid, "started":started, "version":version, "protocol":protocol})
    )
    .unwrap();
    lock
}

#[test]
fn s5_held_lock_without_socket_is_untouched() {
    let temp = Temp::new();
    let _lock = held_lock(&temp.0, 1, env!("CARGO_PKG_VERSION"), std::process::id());
    let before = fs::read(temp.0.join("daemon.lock")).unwrap();
    let mut daemon = Daemon::start(&temp.0);
    assert!(daemon.ended(4));
    assert_eq!(fs::read(temp.0.join("daemon.lock")).unwrap(), before);
    assert!(!temp.0.join("daemon.sock").exists());
    assert!(!temp.0.join("daemon.log").exists());
    assert!(door::connect(&temp.0, Zeroizing::new(KEY)).is_err());
}

/// Writes a daemon its key and returns once it has taken it. The daemon closes its end of the pipe as soon as it holds its
/// 32 bytes, and its next steps are its folder and its lock, so a write here then fails. The bytes written before that stay
/// in the pipe unread.
fn key_taken(key: &mut ChildStdin) -> Instant {
    key.write_all(&KEY).unwrap();
    let until = Instant::now() + Duration::from_secs(8);
    while key.write_all(&[0]).is_ok() {
        assert!(Instant::now() < until, "the daemon did not take its key");
        std::thread::sleep(Duration::from_millis(2));
    }
    Instant::now()
}

/// Item 153l. Whatever checks that a daemon is there (the app's wait for one it started, Settings' status, `Daemon::ready`
/// here) can only test its lock by taking it, so a check made between a starting daemon's creating `daemon.lock` and its
/// locking it holds the lock for that moment. Once in nine loaded runs of this file a daemon that met one exited before its
/// socket was ready. Here the lock is held from before the daemon starts until it has read its key and a moment more, so it
/// meets the lock held: it must still be running when the lock is let go, and come up. A first start finds the file the
/// check made, with nothing in it; a later one finds the record of the daemon before it, which has ended. Neither names a
/// running daemon, so both are waited for, and the daemon writes its own record whole from the start of the file
/// (`Daemon::ready` reads it). A lock held for good, or under a running daemon's record, is still never taken (the tests
/// above and below).
#[test]
fn s5_a_lock_a_check_holds_for_a_moment_at_the_start_is_waited_for() {
    for after_one_that_ended in [false, true] {
        let temp = Temp::new();
        if after_one_that_ended {
            let mut before = Daemon::start(&temp.0);
            before.ready();
            shutdown(&mut before);
            assert!(fs::metadata(temp.0.join("daemon.lock")).unwrap().len() > 0);
        }
        let check = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .mode(0o600)
            .open(temp.0.join("daemon.lock"))
            .unwrap();
        assert_eq!(
            unsafe { libc::flock(check.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        let (mut daemon, mut key) = Daemon::spawn(&temp.0, None);
        key_taken(&mut key);
        std::thread::sleep(Duration::from_millis(150));
        assert!(
            daemon.child.try_wait().unwrap().is_none(),
            "the daemon gave up on a lock a check held for a moment (after one that ended: {after_one_that_ended}): its \
             folder holds {:?}",
            names(&temp.0)
        );
        drop(check);
        daemon.ready();
        shutdown(&mut daemon);
    }
}

/// Item 153l, the lead's review. A new daemon that finds a running daemon's record in the lock file ends at once, as it did
/// before 153l, and never waits beside it: the daemon that holds the lock may be handing it to its successor, which already
/// holds that daemon's terminals (153g), and a new daemon still trying when the lock is let go would win it about half the
/// time and leave them to end (S9, S13). A plain live daemon is one case. The tests cannot sign a successor, so a hand-over
/// is played by a stand-in predecessor: a lock held under the record of a running process of an older version, as a
/// predecessor's always is (`Backend::reach` hands over only when the daemon's version is not the app's).
#[test]
fn s5_a_new_daemon_that_finds_a_running_daemons_record_ends_at_once() {
    let temp = Temp::new();
    let mut live = Daemon::start(&temp.0);
    live.ready();
    let lock = fs::read(temp.0.join("daemon.lock")).unwrap();
    let log = fs::read(temp.0.join("daemon.log")).unwrap();
    let socket = fs::metadata(temp.0.join("daemon.sock")).unwrap().ino();
    ends_at_once(&temp.0);
    assert_eq!(fs::read(temp.0.join("daemon.lock")).unwrap(), lock);
    assert_eq!(fs::read(temp.0.join("daemon.log")).unwrap(), log);
    assert_eq!(
        fs::metadata(temp.0.join("daemon.sock")).unwrap().ino(),
        socket
    );
    shutdown(&mut live);

    let temp = Temp::new();
    let predecessor = held_lock(&temp.0, 1, "0.0.0", std::process::id());
    let lock = fs::read(temp.0.join("daemon.lock")).unwrap();
    ends_at_once(&temp.0);
    // It touched nothing (S5), and once the predecessor lets go, as it does when it has handed over, the successor takes the
    // lock as the real one does, trying every 10 ms for up to its five seconds. On a loaded Mac the letting go can reach the
    // lock a moment after the drop: on 2 Dec a new open found it still held at once while no process had the file open.
    assert_eq!(names(&temp.0), ["daemon.lock"]);
    assert_eq!(fs::read(temp.0.join("daemon.lock")).unwrap(), lock);
    drop(predecessor);
    let successor = OpenOptions::new()
        .read(true)
        .write(true)
        .open(temp.0.join("daemon.lock"))
        .unwrap();
    let until = Instant::now() + door::SUCCESSOR_LOCK_WAIT;
    while unsafe { libc::flock(successor.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } != 0 {
        assert!(
            Instant::now() < until,
            "the successor could not take the lock its predecessor let go of"
        );
        std::thread::sleep(Duration::from_millis(10));
    }
}

/// Starts a daemon in `dir`, whose lock another holds under a running process's record, and checks that it ends long before
/// a wait for the lock could (`door::LOCK_WAIT`), counted from the moment it took its key.
fn ends_at_once(dir: &Path) {
    let (mut daemon, mut key) = Daemon::spawn(dir, None);
    let took = key_taken(&mut key);
    while daemon.child.try_wait().unwrap().is_none() {
        assert!(
            took.elapsed() < door::LOCK_WAIT / 2,
            "a new daemon kept trying beside a running daemon's lock"
        );
        std::thread::sleep(Duration::from_millis(2));
    }
    assert!(!daemon.child.try_wait().unwrap().unwrap().success());
}

#[test]
fn s5_foreign_newer_and_recycled_pid_locks_receive_no_frame() {
    for (protocol, version, wrong_pid) in [
        (2, env!("CARGO_PKG_VERSION"), false),
        (1, "99.0.0", false),
        (1, "0.0.0", false),
        (1, env!("CARGO_PKG_VERSION"), true),
    ] {
        let temp = Temp::new();
        let _lock = held_lock(&temp.0, protocol, version, std::process::id());
        if wrong_pid {
            let mut value: serde_json::Value =
                serde_json::from_slice(&fs::read(temp.0.join("daemon.lock")).unwrap()).unwrap();
            value["started"] = serde_json::json!(0);
            fs::write(
                temp.0.join("daemon.lock"),
                serde_json::to_vec(&value).unwrap(),
            )
            .unwrap();
        }
        let live = UnixListener::bind(temp.0.join("daemon.sock")).unwrap();
        fs::set_permissions(
            temp.0.join("daemon.sock"),
            fs::Permissions::from_mode(0o600),
        )
        .unwrap();
        live.set_nonblocking(true).unwrap();
        assert!(door::connect(&temp.0, Zeroizing::new(KEY)).is_err());
        assert!(live.accept().is_err(), "untrusted lock led to a connection");
    }
}

#[test]
fn s5_wrong_users_folder_permissions_links_and_files_are_refused() {
    let foreign = Path::new("/private/var/empty");
    assert_ne!(fs::metadata(foreign).unwrap().uid(), unsafe {
        libc::geteuid()
    });
    let mut daemon = Daemon::start(foreign);
    assert!(daemon.ended(3));
    assert!(!daemon.child.try_wait().unwrap().unwrap().success());
    for mode in [0o755, 0o777, 0o1700] {
        let temp = Temp::new();
        fs::set_permissions(&temp.0, fs::Permissions::from_mode(mode)).unwrap();
        let mut daemon = Daemon::start(&temp.0);
        assert!(daemon.ended(3));
        assert_eq!(fs::metadata(&temp.0).unwrap().mode() & 0o7777, mode);
        assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 0);
    }
    let temp = Temp::new();
    let target = temp.0.join("target");
    fs::create_dir(&target).unwrap();
    fs::set_permissions(&target, fs::Permissions::from_mode(0o700)).unwrap();
    let link = temp.0.join("link");
    std::os::unix::fs::symlink(&target, &link).unwrap();
    for path in [&link, &link.join("child")] {
        let mut daemon = Daemon::start(path);
        assert!(daemon.ended(3));
        assert!(!daemon.child.try_wait().unwrap().unwrap().success());
    }
    assert_eq!(fs::read_dir(target).unwrap().count(), 0);
}

#[test]
fn s5_symlink_and_hardlinked_lock_log_and_socket_are_refused() {
    for name in ["daemon.lock", "daemon.log", "daemon.sock"] {
        for hard in [false, true] {
            let temp = Temp::new();
            let target = temp.0.join("target");
            fs::write(&target, CANARY).unwrap();
            fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).unwrap();
            if hard {
                fs::hard_link(&target, temp.0.join(name)).unwrap();
            } else {
                std::os::unix::fs::symlink(&target, temp.0.join(name)).unwrap();
            }
            let mut daemon = Daemon::start(&temp.0);
            assert!(daemon.ended(4));
            assert!(!daemon.child.try_wait().unwrap().unwrap().success());
            assert_eq!(fs::read_to_string(target).unwrap(), CANARY);
            // Item 153l: a refused lock is never taken, so nothing is written (S5); a refused log is never written to;
            // a refused socket ends a daemon that holds its lock, which says so.
            match name {
                "daemon.lock" => assert!(!temp.0.join("daemon.log").exists()),
                "daemon.log" => {}
                _ => assert_eq!(
                    fs::read_to_string(temp.0.join("daemon.log")).unwrap(),
                    "socket_refused\n"
                ),
            }
        }
    }
}

#[test]
fn s6_environment_arguments_output_and_key_never_reach_disk_or_stderr() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut stream = client(&temp.0);
    let cases: Vec<serde_json::Value> =
        serde_json::from_slice(include_bytes!("../test-data/term-daemon/messages-v1.json"))
            .unwrap();
    let mut open = cases
        .into_iter()
        .find(|v| v["message"]["type"] == "open")
        .unwrap();
    open["message"]["request"]["launch"]["argv"] = serde_json::json!(["/bin/echo", CANARY]);
    open["message"]["request"]["launch"]["env"] = serde_json::json!({"SYNTHETIC":CANARY});
    open["message"]["request"]["folder"] = serde_json::json!(temp.0.to_str().unwrap());
    let bytes = frame::encode(&serde_json::to_vec(&open).unwrap(), &[]).unwrap();
    stream.write_all(&bytes).unwrap();
    assert!(matches!(read(&mut stream), Message::OpenOk { .. }));
    let mut output = Vec::new();
    loop {
        let (message, tail) = packet(&mut stream);
        output.extend(tail);
        if matches!(message, Message::Exit { .. }) {
            break;
        }
    }
    assert!(output.windows(CANARY.len()).any(|b| b == CANARY.as_bytes()));
    drop(stream);
    // A client cannot inject output back into the daemon.
    let mut stream = client(&temp.0);
    write(
        &mut stream,
        Message::Output {
            id: "s12-0123456789abcdef".into(),
            stream: term_daemon::records::Stream::Output,
        },
        CANARY.as_bytes(),
    );
    wait_closed(&mut stream, 4);
    shutdown(&mut daemon);
    let mut stderr = Vec::new();
    daemon
        .child
        .stderr
        .take()
        .unwrap()
        .read_to_end(&mut stderr)
        .unwrap();
    let mut stdout = Vec::new();
    daemon
        .child
        .stdout
        .take()
        .unwrap()
        .read_to_end(&mut stdout)
        .unwrap();
    assert!(stderr.is_empty() && stdout.is_empty());
    let disk = contents(&temp.0);
    lacks(&disk, CANARY.as_bytes());
    lacks(&disk, &KEY);
    assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 2);
    for line in fs::read_to_string(temp.0.join("daemon.log"))
        .unwrap()
        .lines()
    {
        assert!(["started", "peer_closed", "proof_pause", "stopped"].contains(&line));
    }
}

#[test]
fn s6_key_must_arrive_on_a_pipe_and_invalid_arguments_stay_silent() {
    let temp = Temp::new();
    for arguments in [
        vec!["--terminal-daemon", "--key", CANARY],
        vec!["--terminal-daemon", "--successor"],
    ] {
        let output = Command::new(env!("CARGO_BIN_EXE_manut"))
            .args(arguments)
            .env_clear()
            .stdin(Stdio::null())
            .output()
            .unwrap();
        assert!(!output.status.success());
        assert!(output.stdout.is_empty() && output.stderr.is_empty());
    }
    let key = temp.0.join("key");
    fs::write(&key, KEY).unwrap();
    let output = Command::new(env!("CARGO_BIN_EXE_manut"))
        .args(["--terminal-daemon", "--dir"])
        .arg(temp.0.join("door"))
        .env_clear()
        .stdin(File::open(key).unwrap())
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert!(!temp.0.join("door").exists());
}

#[test]
fn s11_oversized_and_truncated_frames_close_before_body_allocation() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    for prefix in [u32::MAX, 1_048_573, 0, 3] {
        let mut stream = raw(&temp.0);
        assert!(matches!(read(&mut stream), Message::Challenge { .. }));
        stream.write_all(&prefix.to_be_bytes()).unwrap();
        wait_closed(&mut stream, 2);
    }
    // One more malformed peer reaches the five-failure pause; use a fresh daemon for later assertions.
    let mut stream = raw(&temp.0);
    let _ = read(&mut stream);
    stream.write_all(&1000u32.to_be_bytes()).unwrap();
    stream.write_all(b"short").unwrap();
    stream.shutdown(std::net::Shutdown::Write).unwrap();
    wait_closed(&mut stream, 2);
    assert!(daemon.child.try_wait().unwrap().is_none());
}

#[test]
fn s11_two_pending_peers_reject_a_flood_then_release_capacity() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut first = raw(&temp.0);
    let _ = read(&mut first);
    let mut second = raw(&temp.0);
    let _ = read(&mut second);
    for _ in 0..24 {
        let mut excess = raw(&temp.0);
        wait_closed(&mut excess, 1);
    }
    drop(first);
    drop(second);
    std::thread::sleep(Duration::from_millis(150));
    shutdown(&mut daemon);
}

/// Item 153l. A connection whose other end has closed holds no place, whatever it sent last that the daemon has yet to read.
/// `s2_...` lets go of its two connections and opens a third at once for its `shutdown`; once in 30 loaded runs the daemon
/// took the third before it noticed the two had gone, found both places taken, and closed it without a challenge. An app
/// that writes its last frame and quits leaves that frame unread for a moment too (the lead's review). Here the daemon is
/// stopped while it all happens, as a loaded Mac stops it, so it finds it together when it runs again. Two that are still
/// there keep both places, whatever they have sent (S11).
///
/// On a loaded Mac a close can reach the daemon only as it runs again: with both drops made before the SIGCONT, a daemon
/// instrumented on 2 Dec found a dropped peer open at its first look and gone in the same pass. That is the Mac's timing,
/// not the daemon's, so each case starts from a daemon that holds no peer and is tried again on a refusal, three times in
/// all; a daemon that keeps a closed peer's place is refused every time.
#[test]
fn s11_a_connection_that_has_closed_holds_no_place() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let pid = daemon.child.id() as i32;
    // Every peer the daemon has taken; each is logged `peer_closed` once it is gone.
    let mut taken = 0;
    for last_frame in [false, true] {
        let mut refusals = Vec::new();
        loop {
            until_peers_closed(&temp.0, taken);
            let mut first = client(&temp.0);
            let mut second = client(&temp.0);
            taken += 2;
            assert_eq!(unsafe { libc::kill(pid, libc::SIGSTOP) }, 0);
            if last_frame {
                write(&mut first, Message::List {}, &[]);
                write(&mut second, Message::List {}, &[]);
            }
            drop(first);
            drop(second);
            let mut third = raw(&temp.0);
            assert_eq!(unsafe { libc::kill(pid, libc::SIGCONT) }, 0);
            third
                .set_read_timeout(Some(Duration::from_secs(10)))
                .unwrap();
            let mut prefix = [0; 4];
            match third.read_exact(&mut prefix) {
                Ok(()) => {
                    taken += 1;
                    break;
                }
                Err(error) => refusals.push(error.to_string()),
            }
            assert!(
                refusals.len() < 3,
                "a new connection was closed for two that had gone, three times (each with a last frame unread: \
                 {last_frame}): {refusals:?}; the daemon's log says {:?}",
                fs::read_to_string(temp.0.join("daemon.log")).unwrap_or_default()
            );
        }
    }
    until_peers_closed(&temp.0, taken);
    let mut first = client(&temp.0);
    let mut second = client(&temp.0);
    assert_eq!(unsafe { libc::kill(pid, libc::SIGSTOP) }, 0);
    write(&mut first, Message::List {}, &[]);
    write(&mut second, Message::List {}, &[]);
    let mut excess = raw(&temp.0);
    assert_eq!(unsafe { libc::kill(pid, libc::SIGCONT) }, 0);
    wait_closed(&mut excess, 2);
    // Ended in band: a new connection opened as these two go would meet the same late close.
    write(&mut first, Message::Shutdown {}, &[]);
    assert!(daemon.ended(4));
    assert!(daemon.child.try_wait().unwrap().unwrap().success());
    drop(second);
}

/// Waits until the daemon has logged `peer_closed` for `count` peers, so it holds none of those the test has let go of.
fn until_peers_closed(dir: &Path, count: usize) {
    let until = Instant::now() + Duration::from_secs(10);
    while fs::read_to_string(dir.join("daemon.log"))
        .unwrap_or_default()
        .matches("peer_closed\n")
        .count()
        < count
    {
        assert!(
            Instant::now() < until,
            "the daemon still holds a peer the test let go of"
        );
        std::thread::sleep(Duration::from_millis(5));
    }
}

#[test]
fn s11_three_seconds_is_an_absolute_proof_deadline() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut stream = raw(&temp.0);
    let _ = read(&mut stream);
    let started = Instant::now();
    // Dripping prefix bytes must not restart the deadline.
    stream.write_all(&[0]).unwrap();
    std::thread::sleep(Duration::from_millis(1700));
    stream.write_all(&[0]).unwrap();
    wait_closed(&mut stream, 3);
    assert!(started.elapsed() >= Duration::from_millis(2700));
    assert!(
        started.elapsed() < Duration::from_millis(3700),
        "proof deadline exceeded"
    );
    shutdown(&mut daemon);
}

/// A daemon that answers late, within its own three seconds for the peer, is still reached: the app's window for the
/// answer is longer than the daemon's limit, and the daemon's limit is not changed by this test.
#[test]
fn a_daemon_that_answers_late_within_its_own_limit_is_still_reached() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let pid = daemon.child.id() as libc::pid_t;
    assert_eq!(unsafe { libc::kill(pid, libc::SIGSTOP) }, 0);
    let path = temp.0.clone();
    let connecting = std::thread::spawn(move || door::connect(&path, Zeroizing::new(KEY)));
    // The daemon is stopped for longer than the three seconds the old window allowed, then accepts the waiting peer.
    std::thread::sleep(Duration::from_millis(3500));
    assert_eq!(unsafe { libc::kill(pid, libc::SIGCONT) }, 0);
    let stream = connecting
        .join()
        .unwrap()
        .expect("a daemon that answers within its own limit must not be refused");
    drop(stream);
    shutdown(&mut daemon);
}

/// A daemon that never answers is a timeout, not a refusal: the caller can tell the two apart.
#[test]
fn a_daemon_that_never_answers_is_a_timeout_not_a_refusal() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let pid = daemon.child.id() as libc::pid_t;
    assert_eq!(unsafe { libc::kill(pid, libc::SIGSTOP) }, 0);
    let started = Instant::now();
    let error = door::connect(&temp.0, Zeroizing::new(KEY))
        .expect_err("a stopped daemon must not hand over a connection");
    let waited = started.elapsed();
    assert_eq!(unsafe { libc::kill(pid, libc::SIGCONT) }, 0);
    assert_eq!(error.kind(), std::io::ErrorKind::TimedOut, "{error:?}");
    assert!(waited >= Duration::from_secs(4), "gave up after {waited:?}");
    assert!(waited < Duration::from_secs(10), "waited {waited:?}");
    shutdown(&mut daemon);
}

#[test]
fn s11_five_failed_proofs_pause_new_connections_for_a_minute() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    for _ in 0..5 {
        let (mut stream, _) = proof_start(&temp.0);
        write(
            &mut stream,
            Message::Proof {
                side: Side::Client,
                mac: [0; 32],
            },
            &[],
        );
        wait_closed(&mut stream, 2);
    }
    let mut excess = raw(&temp.0);
    wait_closed(&mut excess, 2);
    assert!(fs::read_to_string(temp.0.join("daemon.log"))
        .unwrap()
        .contains("proof_pause\n"));
}

#[test]
fn switch_and_status_are_read_only_and_only_saved_true_enables() {
    let temp = Temp::new();
    assert!(!term_daemon::settings::enabled(&temp.0));
    assert_eq!(
        serde_json::to_value(term_daemon::settings::status(&temp.0)).unwrap()["state"],
        "off"
    );
    assert_eq!(fs::read_dir(&temp.0).unwrap().count(), 0);
    fs::create_dir(temp.0.join(".manut")).unwrap();
    for (raw, on) in [
        ("", false),
        ("true", false),
        ("{}", false),
        (r#"{"on":"true"}"#, false),
        (r#"{"on":1}"#, false),
        (r#"{"on":true}"#, true),
        (r#"{"on":false}"#, false),
    ] {
        fs::write(temp.0.join(".manut/term-daemon.json"), raw).unwrap();
        assert_eq!(term_daemon::settings::enabled(&temp.0), on);
        let shown = serde_json::to_value(term_daemon::settings::status(&temp.0)).unwrap();
        assert_eq!(
            shown
                .as_object()
                .unwrap()
                .keys()
                .cloned()
                .collect::<Vec<_>>(),
            // `health` is 153i's addition: a word, `unknown` here since a status read never connects to ask
            ["enabled", "health", "held", "quit", "sessions", "state", "version"]
        );
        // item 153f: the metadata read lists nothing and says Ask; only the page-facing status, with a helper running, fills `held`
        assert_eq!(shown["held"], serde_json::json!([]));
        assert_eq!(shown["quit"], "ask");
        assert_eq!(shown["sessions"], 0);
        assert_eq!(shown["health"], "unknown");
        assert!(!temp.0.join(".manut/term-daemon").exists());
    }
}

#[test]
fn socket_deleted_by_temp_cleanup_is_rebound_in_five_seconds() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    fs::remove_file(temp.0.join("daemon.sock")).unwrap();
    let until = Instant::now() + Duration::from_secs(7);
    while !temp.0.join("daemon.sock").exists() {
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(20));
    }
    shutdown(&mut daemon);
}

#[test]
fn overlong_socket_path_uses_the_checked_temp_fallback() {
    let temp = Temp::new();
    let path = temp.0.join("x".repeat(105));
    let mut daemon = Daemon::with_temp(&path, Some(&temp.0));
    daemon.dir = temp.0.join(format!("manut-{}", unsafe { libc::geteuid() }));
    daemon.ready();
    assert!(!path.exists());
    assert_eq!(fs::metadata(&daemon.dir).unwrap().mode() & 0o7777, 0o700);
    shutdown(&mut daemon);
}

/// The descriptors this process has open above the three standard ones.
fn open_descriptors() -> Vec<i32> {
    (3..4096)
        .filter(|fd| unsafe { libc::fcntl(*fd, libc::F_GETFD) } != -1)
        .collect()
}

#[test]
fn posix_spawn_starts_the_real_binary_in_its_own_session_with_only_a_pipe_key() {
    const DRIVER: &str = "MANUT_153E_PIPE_DRIVER";
    if std::env::var_os(DRIVER).is_none() {
        let output = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "posix_spawn_starts_the_real_binary_in_its_own_session_with_only_a_pipe_key",
                "--nocapture",
            ])
            .env(DRIVER, "1")
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        return;
    }
    // Whatever the parent test process had open at the moment it started this driver arrives open here, and in every child. Its other
    // tests run on other threads, and Darwin marks a descriptor close-on-exec only after making it, so a few of theirs can come
    // through (CI's Mac showed [131, 140, 143, 146] in every probe, the same four each time). They are listed here, so a probe that
    // fails names which of its descriptors were made after this point (the prepared pool, the daemon's own and its own), and then
    // marked close-on-exec below, so a probe holds none of them.
    let inherited = open_descriptors();
    let temp = Temp::new();
    // This driver inherits whatever its parent left open without close-on-exec; a CI runner leaves some (131, 140,
    // 143 and 146 in run 46566761008), which every launcher below then lists. They are not the app's, and an
    // isolated test process (`test_process`) starts without them, so they are marked first: what the launchers can
    // list is only what the app prepares next.
    for fd in 3..4096 {
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags >= 0 {
                libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
            }
        }
    }
    // The descriptors a child of this test process sees before the pool exists (item 153i): the pool must add none to them, so
    // each probe below is compared with this listing. It is taken after the marking above, so on CI's Mac too it holds nothing
    // the parent left, and into a file opened close-on-exec, for the reason the probes below give.
    let reports = Temp::new();
    let baseline = {
        let report = reports.0.join("baseline");
        let status = Command::new("/usr/bin/python3")
            .args(["-c", "import os\nfds=[]\nfor fd in range(3,4096):\n try: os.fstat(fd); fds.append(fd)\n except OSError: pass\nprint(fds)"])
            .stdin(Stdio::null())
            .stdout(File::create(&report).unwrap())
            .stderr(Stdio::null())
            .status()
            .unwrap();
        assert!(status.success());
        fs::read_to_string(&report).unwrap().trim().to_string()
    };
    term_daemon::prepare_app_spawn();
    let pid = door::spawn(
        Path::new(env!("CARGO_BIN_EXE_manut")),
        &temp.0,
        &Zeroizing::new(KEY),
    )
    .unwrap();
    struct Reap(u32);
    impl Drop for Reap {
        fn drop(&mut self) {
            unsafe {
                libc::kill(self.0 as i32, libc::SIGTERM);
                libc::waitpid(self.0 as i32, std::ptr::null_mut(), 0);
            }
        }
    }
    let _reap = Reap(pid);
    // The prepared pipe pool is already closed on exec while unrelated app launchers run concurrently. Each launcher
    // reports into a file it opened close-on-exec, never a pipe: std makes a pipe close-on-exec in a second step on
    // macOS, so four launchers with pipes could hand each other theirs (CI run 46555357243) and blame the pool.
    std::thread::scope(|scope| {
        for n in 0..4 {
            let report = reports.0.join(format!("fds-{n}"));
            let (inherited, baseline) = (&inherited, &baseline);
            scope.spawn(move || {
                let status = Command::new("/usr/bin/python3")
                    .args(["-c", "import os\nfds=[]\nfor fd in range(3,4096):\n try: os.fstat(fd); fds.append(fd)\n except OSError: pass\nprint(fds)"])
                    .stdin(Stdio::null())
                    .stdout(File::create(&report).unwrap())
                    .stderr(Stdio::null())
                    .status()
                    .unwrap();
                assert!(status.success());
                let text = fs::read_to_string(&report).unwrap();
                let seen: Vec<i32> = text
                    .trim()
                    .trim_matches(|c| c == '[' || c == ']')
                    .split(',')
                    .filter_map(|n| n.trim().parse().ok())
                    .collect();
                let made_here: Vec<_> = seen.iter().filter(|fd| !inherited.contains(fd)).collect();
                assert!(
                    made_here.is_empty(),
                    "a program started with the pool live holds {made_here:?} (all it holds: {seen:?}; inherited at the start: {inherited:?})"
                );
                // the pool adds none to what a child saw before it existed (item 153i)
                assert_eq!(text.trim(), baseline.as_str(), "the prepared pool reached an ordinary child");
                // and nothing at all: what the parent left open was marked close-on-exec above
                assert_eq!(text.trim(), "[]");
            });
        }
    });
    let until = Instant::now() + Duration::from_secs(8);
    while door::inspect(&temp.0).is_err() {
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(10));
    }
    let second = door::spawn(
        Path::new(env!("CARGO_BIN_EXE_manut")),
        &temp.0,
        &Zeroizing::new(KEY),
    )
    .unwrap();
    let _second_reap = Reap(second);
    assert!(door::spawn(
        Path::new(env!("CARGO_BIN_EXE_manut")),
        &temp.0,
        &Zeroizing::new(KEY)
    )
    .is_err());
    assert_eq!(unsafe { libc::getsid(pid as i32) }, pid as i32);
    let mut stream = door::connect_app(&temp.0, Zeroizing::new(KEY)).unwrap();
    stream.set_nonblocking(false).unwrap();
    write(&mut stream, Message::Shutdown {}, &[]);
}

#[test]
fn no_app_or_session_exits_after_sixty_seconds_and_sigterm_cleans_the_socket() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let started = Instant::now();
    assert!(!daemon.ended(2));
    assert!(daemon.ended(63), "empty daemon did not idle out");
    assert!(started.elapsed() >= Duration::from_secs(58));
    assert!(!temp.0.join("daemon.sock").exists());
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    assert_eq!(
        unsafe { libc::kill(daemon.child.id() as i32, libc::SIGTERM) },
        0
    );
    // An empty daemon ends within a pass of its 25 ms wake, so this limit is only for a loaded machine: it failed once at
    // three seconds on CI's macOS runner (an earlier head of item 207, 2 Dec 2026), as the 153h lane test's six seconds
    // did before 153l gave it thirty. A daemon that ignored SIGTERM would still fail it: it idles out only at sixty
    // seconds, so what ends it earlier than that is the signal.
    assert!(daemon.ended(30), "an empty daemon did not end within thirty seconds of SIGTERM");
    assert!(!temp.0.join("daemon.sock").exists());
}

#[test]
fn a_foreign_daemon_gets_no_client_proof_or_session_frame() {
    let temp = Temp::new();
    let _lock = held_lock(&temp.0, 1, env!("CARGO_PKG_VERSION"), std::process::id());
    let listener = UnixListener::bind(temp.0.join("daemon.sock")).unwrap();
    fs::set_permissions(
        temp.0.join("daemon.sock"),
        fs::Permissions::from_mode(0o600),
    )
    .unwrap();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        write(
            &mut stream,
            Message::Challenge {
                side: Side::Daemon,
                nonce: [16; 16],
                daemon_pid: std::process::id(),
            },
            &[],
        );
        assert!(matches!(
            read(&mut stream),
            Message::Challenge {
                side: Side::Client,
                ..
            }
        ));
        write(
            &mut stream,
            Message::Proof {
                side: Side::Daemon,
                mac: [0; 32],
            },
            &[],
        );
        let mut answer = Vec::new();
        let _ = stream.read_to_end(&mut answer);
        assert!(
            answer.is_empty(),
            "foreign daemon got client proof or a command"
        );
    });
    assert!(door::connect(&temp.0, Zeroizing::new(KEY)).is_err());
    server.join().unwrap();
}

#[test]
fn switch_fifo_and_symlink_fail_off_without_blocking() {
    let temp = Temp::new();
    fs::create_dir(temp.0.join(".manut")).unwrap();
    let path = temp.0.join(".manut/term-daemon.json");
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    assert_eq!(unsafe { libc::mkfifo(name.as_ptr(), 0o600) }, 0);
    let before = Instant::now();
    assert!(!term_daemon::settings::enabled(&temp.0));
    assert!(before.elapsed() < Duration::from_secs(1));
    fs::remove_file(&path).unwrap();
    let real = temp.0.join("real.json");
    fs::write(&real, r#"{"on":true}"#).unwrap();
    std::os::unix::fs::symlink(real, path).unwrap();
    assert!(!term_daemon::settings::enabled(&temp.0));
}

#[test]
fn event_log_rotates_once_at_256_kib_with_private_files() {
    let temp = Temp::new();
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(temp.0.join("daemon.log"))
        .unwrap();
    // Leave no room for the next event, without inventing a log of terminal bytes.
    file.write_all("peer_closed\n".repeat(262_144 / 12).as_bytes())
        .unwrap();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    shutdown(&mut daemon);
    for name in ["daemon.log", "daemon.log.1"] {
        let meta = fs::metadata(temp.0.join(name)).unwrap();
        assert!(meta.len() <= 262_144);
        assert_eq!(meta.mode() & 0o7777, 0o600);
    }
    assert!(!temp.0.join("daemon.log.2").exists());
}

#[test]
fn overlong_temp_fallback_is_refused_without_creating_an_unreachable_socket() {
    let temp = Temp::new();
    let long_temp = temp.0.join("x".repeat(105));
    fs::create_dir(&long_temp).unwrap();
    fs::set_permissions(&long_temp, fs::Permissions::from_mode(0o700)).unwrap();
    let mut daemon = Daemon::with_temp(&long_temp.join("primary"), Some(&long_temp));
    assert!(daemon.ended(4));
    assert!(!daemon.child.try_wait().unwrap().unwrap().success());
    assert_eq!(fs::read_dir(&long_temp).unwrap().count(), 0);
}

#[test]
fn oversized_existing_log_is_refused_and_the_startup_socket_is_cleaned() {
    let temp = Temp::new();
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(temp.0.join("daemon.log"))
        .unwrap();
    file.write_all(&vec![b'x'; 262_145]).unwrap();
    let mut daemon = Daemon::start(&temp.0);
    assert!(daemon.ended(4));
    assert!(!daemon.child.try_wait().unwrap().unwrap().success());
    assert!(!temp.0.join("daemon.sock").exists());
    assert!(!temp.0.join("daemon.log.1").exists());
    assert_eq!(
        fs::metadata(temp.0.join("daemon.log")).unwrap().len(),
        262_145
    );
}

#[test]
fn posix_spawn_fallback_preserves_only_the_checked_temporary_directory() {
    const DRIVER: &str = "MANUT_153D_TEST_SPAWN_ROOT";
    if let Some(root) = std::env::var_os(DRIVER) {
        let root = PathBuf::from(root);
        term_daemon::prepare_app_spawn();
        let pid = door::spawn(
            Path::new(env!("CARGO_BIN_EXE_manut")),
            &root.join("x".repeat(105)),
            &Zeroizing::new(KEY),
        )
        .unwrap();
        struct Reap(u32);
        impl Drop for Reap {
            fn drop(&mut self) {
                unsafe {
                    libc::kill(self.0 as i32, libc::SIGTERM);
                    libc::waitpid(self.0 as i32, std::ptr::null_mut(), 0);
                }
            }
        }
        let _reap = Reap(pid);
        let fallback = root.join(format!("manut-{}", unsafe { libc::geteuid() }));
        let until = Instant::now() + Duration::from_secs(8);
        while door::inspect(&fallback).is_err() {
            assert!(
                Instant::now() < until,
                "spawned helper chose a different fallback"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        let mut stream = client(&fallback);
        write(&mut stream, Message::Shutdown {}, &[]);
        lacks(&contents(&root), CANARY.as_bytes());
        return;
    }
    // Isolate TMPDIR in a driver process instead of racing other tests through process-global environment changes.
    let temp = Temp::new();
    let output = Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "posix_spawn_fallback_preserves_only_the_checked_temporary_directory",
        ])
        .env(DRIVER, &temp.0)
        .env("TMPDIR", &temp.0)
        .env("MANUT_153D_SYNTHETIC", CANARY)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "driver failed: {}",
        String::from_utf8_lossy(&output.stdout)
    );
    assert!(output.stderr.is_empty());
    assert!(temp
        .0
        .join(format!("manut-{}", unsafe { libc::geteuid() }))
        .join("daemon.lock")
        .exists());
}

fn open_terminal(
    stream: &mut UnixStream,
    dir: &Path,
    key: usize,
    script: &str,
    keep: bool,
) -> term_daemon::records::SessionRecord {
    use term_daemon::{
        messages::{LaunchPlan, OpenRequest},
        records::*,
    };
    write(
        stream,
        Message::Open {
            request: OpenRequest {
                id: format!("s{key}-0123456789abcdef"),
                kind: SessionKind::Terminal,
                label: "shell".into(),
                folder: dir.to_str().unwrap().into(),
                size: Size { rows: 24, cols: 80 },
                keep,
                meta: Metadata::default(),
                reconstruction: vec![],
                launch: LaunchPlan {
                    argv: vec!["/bin/sh".into(), "-c".into(), script.into()],
                    env: Environment::from([
                        ("PATH".into(), "/usr/bin:/bin".into()),
                        ("TERM".into(), "xterm-256color".into()),
                    ]),
                },
            },
        },
        &[],
    );
    match read(stream) {
        Message::OpenOk { session } => session,
        _ => panic!("open refused"),
    }
}
fn output_until(stream: &mut UnixStream, needle: &[u8]) -> Vec<u8> {
    let until = Instant::now() + Duration::from_secs(8);
    let mut bytes = Vec::new();
    while !bytes.windows(needle.len()).any(|b| b == needle) {
        let (_, tail) = packet(stream);
        bytes.extend(tail);
        assert!(Instant::now() < until);
    }
    bytes
}
fn list(stream: &mut UnixStream) -> Vec<term_daemon::records::SessionRecord> {
    write(stream, Message::List {}, &[]);
    loop {
        if let Message::ListReply { sessions } = read(stream) {
            return sessions;
        }
    }
}
/// Waits until no program the daemon holds still runs, so the `shutdown` that follows is not answered `busy` (S9). A closed
/// terminal runs until its program has ended and the daemon has read the end of its output, which a loaded Mac reaches later
/// than any fixed pause: once in 30 loaded runs (item 153l) `s9_failed_auth_...` asked 150 ms after `closed`, was answered
/// `busy`, and its daemon rightly kept running.
fn until_none_runs(app: &mut UnixStream) {
    let until = Instant::now() + Duration::from_secs(10);
    while list(app)
        .iter()
        .any(|r| matches!(r.status, term_daemon::records::SessionState::Running {}))
    {
        assert!(Instant::now() < until, "a closed program still runs");
        std::thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn s2_real_pty_detach_wait_attach_shows_one_ask_and_accepts_only_attached_app_input() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut app = client(&temp.0);
    let record = open_terminal(
        &mut app,
        &temp.0,
        1,
        "stty -echo; printf 'ask-once\\n'; read answer; printf 'answered:%s\\n' \"$answer\"",
        true,
    );
    output_until(&mut app, b"ask-once");
    write(
        &mut app,
        Message::Detach {
            id: record.id.clone(),
        },
        &[],
    );
    assert!(!list(&mut app)[0].attached);
    write(
        &mut app,
        Message::Input { id: record.id.clone(), tape: 0 },
        b"bad\n",
    );
    // Dropped for this terminal alone (train 18 review): no refusal, which would end the connection, so the next answer the app
    // reads is its list's. The other app's replay below shows that nothing reached the program.
    write(&mut app, Message::List {}, &[]);
    match read(&mut app) {
        Message::ListReply { sessions } => assert!(!sessions[0].attached),
        other => panic!("input from an app that let go of it was answered: {}", other.name()),
    }
    std::thread::sleep(Duration::from_millis(200));
    let mut next = client(&temp.0);
    write(
        &mut next,
        Message::Attach {
            id: record.id.clone(),
            replay: true,
        },
        &[],
    );
    let mut replay = Vec::new();
    loop {
        let (message, tail) = packet(&mut next);
        replay.extend(tail);
        if let Message::ReplayEnd { modes, .. } = message {
            assert!(modes.is_some());
            break;
        }
    }
    assert_eq!(
        String::from_utf8_lossy(&replay).matches("ask-once").count(),
        1
    );
    assert!(!String::from_utf8_lossy(&replay).contains("answered:"));
    write(
        &mut next,
        Message::Input { id: record.id.clone(), tape: 0 },
        b"yes\n",
    );
    let output = output_until(&mut next, b"answered:yes");
    assert!(!String::from_utf8_lossy(&output).contains("bad"));
    while !matches!(read(&mut next), Message::Exit { .. }) {}
    drop(app);
    drop(next);
    shutdown(&mut daemon);
}

#[test]
fn real_pty_resize_foreground_keep_tombstone_and_explicit_close() {
    use term_daemon::records::{SessionState, Size};
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut app = client(&temp.0);
    let record = open_terminal(
        &mut app,
        &temp.0,
        2,
        "stty -echo; printf 'ready\\n'; read line; stty size; read end",
        true,
    );
    output_until(&mut app, b"ready");
    write(
        &mut app,
        Message::Foreground {
            id: record.id.clone(),
        },
        &[],
    );
    assert!(matches!(
        read(&mut app),
        Message::ForegroundReply { pid: Some(_), .. }
    ));
    write(
        &mut app,
        Message::Resize {
            id: record.id.clone(),
            size: Size {
                rows: 31,
                cols: 101,
            },
        },
        &[],
    );
    write(
        &mut app,
        Message::Input { id: record.id.clone(), tape: 0 },
        b"continue\n",
    );
    output_until(&mut app, b"31 101");
    drop(app);
    std::thread::sleep(Duration::from_millis(100));
    let mut app = client(&temp.0);
    let records = list(&mut app);
    assert_eq!(records.len(), 1);
    assert!(!records[0].attached);
    assert!(matches!(records[0].status, SessionState::Running {}));
    write(
        &mut app,
        Message::Close {
            id: record.id.clone(),
            signal: messages::CloseSignal::Hangup,
        },
        &[],
    );
    assert!(matches!(read(&mut app), Message::Closed { .. }));
    let until = Instant::now() + Duration::from_secs(5);
    while !matches!(list(&mut app)[0].status, SessionState::Exited { .. }) {
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(10));
    }
    write(
        &mut app,
        Message::Attach {
            id: record.id.clone(),
            replay: true,
        },
        &[],
    );
    let mut replay = Vec::new();
    loop {
        let (message, tail) = packet(&mut app);
        replay.extend(tail);
        if matches!(message, Message::Exit { .. }) {
            break;
        }
    }
    assert!(String::from_utf8_lossy(&replay).contains("31 101"));
    drop(app);
    shutdown(&mut daemon);
}

#[test]
fn s9_failed_auth_newer_version_and_shutdown_busy_leave_kept_session_running() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut app = client(&temp.0);
    let record = open_terminal(&mut app, &temp.0, 3, "printf 'ready\\n'; read end", true);
    output_until(&mut app, b"ready");
    write(&mut app, Message::Shutdown {}, &[]);
    assert!(matches!(
        read(&mut app),
        Message::Error {
            code: messages::ErrorCode::Busy
        }
    ));
    assert!(door::connect(&temp.0, Zeroizing::new([9; 32])).is_err());
    assert_eq!(list(&mut app).len(), 1);
    let (mut newer, mut proof) = proof_start(&temp.0);
    write(
        &mut newer,
        Message::Proof {
            side: Side::Client,
            mac: proof.answer().unwrap(),
        },
        &[],
    );
    write(
        &mut newer,
        Message::Hello {
            protocols: vec![65535],
            role: Role::App,
        },
        &[],
    );
    wait_closed(&mut newer, 4);
    assert_eq!(started(record.process.pid), record.process.started);
    assert!(daemon.child.try_wait().unwrap().is_none());
    write(
        &mut app,
        Message::Close {
            id: record.id,
            signal: messages::CloseSignal::Hangup,
        },
        &[],
    );
    assert!(matches!(read(&mut app), Message::Closed { .. }));
    until_none_runs(&mut app);
    drop(app);
    shutdown(&mut daemon);
}

#[test]
fn s13_ad_hoc_prepare_and_successor_are_refused_without_replacing_or_signalling_old_work() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let old_pid = daemon.child.id();
    let mut app = client(&temp.0);
    let record = open_terminal(&mut app, &temp.0, 4, "trap 'printf SIGNALLED' HUP TERM; stty -echo; printf 'ready\\n'; read answer; printf 'alive:%s\\n' \"$answer\"", true);
    output_until(&mut app, b"ready");
    write(
        &mut app,
        Message::PrepareHandover {
            token: messages::Secret32(Zeroizing::new([8; 32])),
        },
        &[],
    );
    assert!(matches!(read(&mut app), Message::Error { .. }));
    let mut successor = Command::new(env!("CARGO_BIN_EXE_manut"))
        .args(["--terminal-daemon", "--dir"])
        .arg(&temp.0)
        .arg("--successor")
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    // Only synthetic pipe material is used; the ad hoc successor may refuse before it reads it.
    let _ = successor.stdin.take().unwrap().write_all(&[7; 64]);
    let result = successor.wait_with_output().unwrap();
    assert!(!result.status.success());
    assert!(result.stdout.is_empty() && result.stderr.is_empty());
    assert_eq!(door::inspect(&temp.0).unwrap().pid, old_pid);
    assert_eq!(list(&mut app)[0], record);
    write(&mut app, Message::Input { id: record.id, tape: 0 }, b"probe\n");
    let bytes = output_until(&mut app, b"alive:probe");
    lacks(&bytes, b"SIGNALLED");
    let until = Instant::now() + Duration::from_secs(3);
    while list(&mut app)
        .iter()
        .any(|r| matches!(r.status, term_daemon::records::SessionState::Running {}))
    {
        assert!(Instant::now() < until, "probe terminal did not end");
        std::thread::sleep(Duration::from_millis(5));
    }
    drop(app);
    shutdown(&mut daemon);
}

#[test]
fn credit_reaches_the_daemon_and_thirty_seconds_without_page_ack_detaches_only_the_session() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut app = client(&temp.0);
    let record = open_terminal(&mut app, &temp.0, 4, "exec /usr/bin/yes credit", true);
    let mut total = 0u64;
    while total < 2 * 1024 * 1024 {
        let (message, tail) = packet(&mut app);
        assert!(matches!(message, Message::Output { .. }));
        total += tail.len() as u64;
    }
    // A list behind the output confirms the socket is live while the PTY is held at its credit mark.
    assert_eq!(list(&mut app).len(), 1);
    write(
        &mut app,
        Message::Ack {
            id: record.id.clone(),
            bytes: total,
        },
        &[],
    );
    let (_, tail) = packet(&mut app);
    assert!(!tail.is_empty());
    let resumed = Instant::now();
    loop {
        app.set_read_timeout(Some(Duration::from_secs(35))).unwrap();
        if matches!(read(&mut app), Message::Detach { .. }) {
            break;
        }
    }
    assert!(resumed.elapsed() >= Duration::from_secs(29));
    let records = list(&mut app);
    assert!(!records[0].attached);
    assert_eq!(started(record.process.pid), record.process.started);
    write(
        &mut app,
        Message::Close {
            id: record.id,
            signal: messages::CloseSignal::Kill,
        },
        &[],
    );
    while !matches!(read(&mut app), Message::Closed { .. }) {}
    until_none_runs(&mut app);
    drop(app);
    shutdown(&mut daemon);
}

#[test]
fn s10_a_program_started_with_other_live_terminals_gets_only_its_three_descriptors() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut app = client(&temp.0);
    let other = open_terminal(&mut app, &temp.0, 10, "read end", true);
    let _probe = open_terminal(&mut app, &temp.0, 11, "exec /usr/bin/python3 -c 'import os; fds=[]\nfor fd in range(4096):\n try: os.fstat(fd); fds.append(fd)\n except OSError: pass\nprint(\"fds:\"+repr(fds))'", true);
    let bytes = output_until(&mut app, b"fds:");
    assert!(
        String::from_utf8_lossy(&bytes).contains("fds:[0, 1, 2]"),
        "{}",
        String::from_utf8_lossy(&bytes)
    );
    while !matches!(read(&mut app), Message::Exit { .. }) {}
    write(
        &mut app,
        Message::Close {
            id: other.id,
            signal: messages::CloseSignal::Hangup,
        },
        &[],
    );
    while !matches!(read(&mut app), Message::Closed { .. }) {}
    until_none_runs(&mut app);
    drop(app);
    shutdown(&mut daemon);
}

#[test]
fn s9_replaced_socket_lock_and_log_never_end_kept_work() {
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let mut app = client(&temp.0);
    let record = open_terminal(&mut app, &temp.0, 12, "printf 'ready\\n'; read end", true);
    output_until(&mut app, b"ready");
    fs::rename(temp.0.join("daemon.lock"), temp.0.join("original.lock")).unwrap();
    fs::write(temp.0.join("daemon.lock"), "foreign").unwrap();
    fs::rename(temp.0.join("daemon.sock"), temp.0.join("original.sock")).unwrap();
    fs::write(temp.0.join("daemon.sock"), "foreign").unwrap();
    fs::rename(temp.0.join("daemon.log"), temp.0.join("original.log")).unwrap();
    // Trigger rotation's checked-inode refusal while a peer is being closed.
    let log = OpenOptions::new()
        .write(true)
        .open(temp.0.join("original.log"))
        .unwrap();
    log.set_len(256 * 1024).unwrap();
    let mut peer = UnixStream::connect(temp.0.join("original.sock")).unwrap();
    assert!(matches!(read(&mut peer), Message::Challenge { .. }));
    drop(peer);
    std::thread::sleep(Duration::from_secs(6));
    assert_eq!(started(record.process.pid), record.process.started);
    assert!(daemon.child.try_wait().unwrap().is_none());
    write(
        &mut app,
        Message::Close {
            id: record.id,
            signal: messages::CloseSignal::Kill,
        },
        &[],
    );
    assert!(matches!(read(&mut app), Message::Closed { .. }));
    // Restore only this test's exact originals so the explicit shutdown can pass its normal checks. They go back before the
    // closed program has ended: an empty daemon whose five-second check finds a replaced lock or socket ends, as it should.
    for name in ["lock", "sock"] {
        fs::remove_file(temp.0.join(format!("daemon.{name}"))).unwrap();
        fs::rename(
            temp.0.join(format!("original.{name}")),
            temp.0.join(format!("daemon.{name}")),
        )
        .unwrap();
    }
    fs::rename(temp.0.join("original.log"), temp.0.join("daemon.log")).unwrap();
    until_none_runs(&mut app);
    drop(app);
    shutdown(&mut daemon);
}

/// A context that cannot look up the user's trust agent, as after an updater relaunch or a dead login session (Paradev's
/// trustd lesson, item 153i): the real binary and the real `security`, under a sandbox that denies that one lookup. None of
/// the daemon's own code is changed or told, so what its probe says is what it would say there.
const NO_TRUST_AGENT: &str = "(version 1)(allow default)(deny mach-lookup (global-name \"com.apple.trustd.agent\"))";

/// Whether the real `security` verifies a system root from this test's own context, bare or under a sandbox that denies
/// nothing. A context that does not reach the trust service (a runner with no user session, say) cannot show a healthy
/// daemon, and one with no sandbox cannot make a degraded one: the test that needs either says so and steps aside. Where the
/// control passes, the daemon must answer as the context does, and a macOS that stopped denying the lookup fails the
/// degraded test instead of passing it quietly.
fn trust_control(sandboxed: bool) -> bool {
    let root = include_str!("../src/term_daemon/trust/apple-root-ca.pem");
    let mut command = if sandboxed {
        let mut c = Command::new("/usr/bin/sandbox-exec");
        c.args(["-p", "(version 1)(allow default)", "/usr/bin/security"]);
        c
    } else {
        Command::new("/usr/bin/security")
    };
    let Ok(mut child) = command
        .args(["verify-cert", "-c", "/dev/stdin", "-p", "basic", "-N", "-L", "-q"])
        .env_clear()
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
    else {
        return false;
    };
    let _ = child.stdin.take().unwrap().write_all(root.as_bytes());
    child.wait().is_ok_and(|s| s.success())
}
fn degraded_context_possible() -> bool {
    trust_control(true)
}

impl Daemon {
    fn degraded(dir: &Path) -> Self {
        let mut command = Command::new("/usr/bin/sandbox-exec");
        command
            .args(["-p", NO_TRUST_AGENT, env!("CARGO_BIN_EXE_manut"), "--terminal-daemon", "--dir"])
            .arg(dir)
            .env_clear()
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut child = command.spawn().unwrap();
        child.stdin.take().unwrap().write_all(&KEY).unwrap();
        Self {
            child,
            dir: dir.to_owned(),
        }
    }
}

/// The daemon's `hello-ack` to an app that has proven itself: raw frames, so nothing of the app's own client decides it.
fn hello_ack(path: &Path) -> Message {
    let (mut stream, mut proof) = proof_start(path);
    write(
        &mut stream,
        Message::Proof {
            side: Side::Client,
            mac: proof.answer().unwrap(),
        },
        &[],
    );
    write(
        &mut stream,
        Message::Hello {
            protocols: vec![1],
            role: Role::App,
        },
        &[],
    );
    read(&mut stream)
}

#[test]
fn hello_ack_says_healthy_when_the_real_probe_reaches_the_trust_service() {
    if !trust_control(false) {
        eprintln!("this context does not reach the trust service; a healthy daemon was not checked");
        return;
    }
    let temp = Temp::new();
    let mut daemon = Daemon::start(&temp.0);
    daemon.ready();
    let Message::HelloAck { health, handover, .. } = hello_ack(&temp.0) else {
        panic!("hello-ack")
    };
    assert_eq!(health, Health::Healthy);
    assert!(!handover);
    let (stream, said) = door::connect_health(&temp.0, Zeroizing::new(KEY)).unwrap();
    assert_eq!(said, Health::Healthy);
    drop(stream);
    // A healthy daemon logs no verdict: the log holds event names only, and "degraded" is one of them.
    assert!(!String::from_utf8_lossy(&contents(&temp.0)).contains("degraded"));
    shutdown(&mut daemon);
}

#[test]
fn s9_a_degraded_daemon_says_so_and_ends_nothing_because_of_it() {
    if !degraded_context_possible() {
        eprintln!("a degraded context cannot be made here (no usable sandbox-exec); nothing was checked");
        return;
    }
    let temp = Temp::new();
    let mut daemon = Daemon::degraded(&temp.0);
    daemon.ready();
    let (mut app, said) = door::connect_health(&temp.0, Zeroizing::new(KEY)).unwrap();
    assert_eq!(said, Health::Degraded, "the probe ran in a context with no trust agent");
    app.set_nonblocking(false).unwrap();
    let record = open_terminal(&mut app, &temp.0, 3, "printf 'ready\\n'; read end", true);
    output_until(&mut app, b"ready");
    // Every path a degraded verdict might tempt: a second hello, a shutdown, a dropped connection and a new one. Each leaves
    // the terminal running as it was, under the same process, and the daemon up.
    let Message::HelloAck { health, .. } = hello_ack(&temp.0) else {
        panic!("hello-ack")
    };
    assert_eq!(health, Health::Degraded);
    write(&mut app, Message::Shutdown {}, &[]);
    assert!(matches!(
        read(&mut app),
        Message::Error {
            code: messages::ErrorCode::Busy
        }
    ));
    drop(app);
    let (mut again, said) = door::connect_health(&temp.0, Zeroizing::new(KEY)).unwrap();
    assert_eq!(said, Health::Degraded);
    again.set_nonblocking(false).unwrap();
    let sessions = list(&mut again);
    assert_eq!(sessions.len(), 1);
    assert!(matches!(sessions[0].status, term_daemon::records::SessionState::Running {}));
    assert_eq!((sessions[0].process.pid, sessions[0].process.started), (record.process.pid, record.process.started));
    assert_eq!(started(record.process.pid), record.process.started);
    assert!(daemon.child.try_wait().unwrap().is_none());
    // The log names the event and nothing else.
    let log = fs::read_to_string(temp.0.join("daemon.log")).unwrap();
    assert!(log.starts_with("started\ndegraded\n"), "{log:?}");
    for line in log.lines() {
        assert!(["started", "degraded", "peer_closed", "proof_pause", "rebound", "stopped"].contains(&line), "{line:?}");
    }
    write(
        &mut again,
        Message::Close {
            id: record.id,
            signal: messages::CloseSignal::Hangup,
        },
        &[],
    );
    assert!(matches!(read(&mut again), Message::Closed { .. }));
    until_none_runs(&mut again);
    drop(again);
    shutdown(&mut daemon);
}
