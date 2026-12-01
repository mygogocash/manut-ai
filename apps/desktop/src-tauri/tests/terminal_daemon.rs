//! Real headless binary tests. Every key, argument and environment value here is synthetic.
#![cfg(target_os = "macos")]
use manut_lib::term_daemon::{
    self, door, frame,
    messages::{self, Envelope, Message, Role},
    proof::{MutualProof, Side, Transcript},
    records::Version,
};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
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
        child.stdin.take().unwrap().write_all(&KEY).unwrap();
        Self {
            child,
            dir: dir.to_owned(),
        }
    }
    fn ready(&mut self) {
        let until = Instant::now() + Duration::from_secs(8);
        while door::inspect(&self.dir).is_err() {
            assert!(
                self.child.try_wait().unwrap().is_none(),
                "daemon exited before its socket was ready"
            );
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
    stream
        .set_read_timeout(Some(Duration::from_secs(4)))
        .unwrap();
    let mut prefix = [0; 4];
    stream.read_exact(&mut prefix).unwrap();
    let length = frame::frame_length(&prefix).unwrap();
    let mut bytes = vec![0; length];
    bytes[..4].copy_from_slice(&prefix);
    stream.read_exact(&mut bytes[4..]).unwrap();
    messages::decode(&bytes).unwrap().0.message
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
fn client(path: &Path) -> UnixStream {
    let stream = door::connect(path, Zeroizing::new(KEY)).unwrap();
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
            Message::Input {
                id: "s12-0123456789abcdef".into(),
            },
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
            for line in source.lines().filter(|line| line.contains("::bind(")) {
                assert!(
                    line.contains("UnixListener::bind(\"daemon.sock\")")
                        || line.contains("os::bind()"),
                    "unreviewed bind: {line}"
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
    let bytes = frame::encode(&serde_json::to_vec(&open).unwrap(), &[]).unwrap();
    stream.write_all(&bytes).unwrap();
    wait_closed(&mut stream, 4);
    // Output is opaque and rejected here: 153d has no program or retained screen.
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
            ["enabled", "sessions", "state", "version"]
        );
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

#[test]
fn posix_spawn_starts_the_real_binary_in_its_own_session_with_only_a_pipe_key() {
    let temp = Temp::new();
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
    let until = Instant::now() + Duration::from_secs(8);
    while door::inspect(&temp.0).is_err() {
        assert!(Instant::now() < until);
        std::thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(unsafe { libc::getsid(pid as i32) }, pid as i32);
    let mut stream = client(&temp.0);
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
    assert!(daemon.ended(3));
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
