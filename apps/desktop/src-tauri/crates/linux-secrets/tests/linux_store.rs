//! Real Linux D-Bus transport, Unix socket ownership/symlink checks,
//! `$XDG_RUNTIME_DIR/bus` fallback checks, `SO_PEERCRED` verification on both
//! filesystem and abstract sockets, unique-owner pinning, zero-copy `GetSecret`
//! bounds, and live mock-bus Secret Service wire tests.

#![cfg(target_os = "linux")]

use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use dbus::Message;
use dbus::arg::{IterAppend, RefArg, Variant};
use dbus::blocking::Connection;
use dbus::message::MessageType;
use linux_secrets::{DEFAULT_SERVICE, MAX_VALUE_BYTES, SecretStore, StoreError};

const XDG_CHILD_ENV: &str = "MANUT_LS_XDG_CHILD_MODE";

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(tag: &str) -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let path =
            std::env::temp_dir().join(format!("manut-ls-{tag}-{}-{nanos}", std::process::id()));
        fs::create_dir_all(&path).expect("create temp dir");
        Self { path }
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

struct ChildGuard(Option<Child>);

impl Drop for ChildGuard {
    fn drop(&mut self) {
        if let Some(mut child) = self.0.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[test]
fn empty_and_missing_bus_addresses_fail_closed_with_zero_disk_writes() {
    let watch_dir = TempDir::new("empty-bus");
    let before: Vec<_> = fs::read_dir(watch_dir.path())
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(before.is_empty());

    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, "").unwrap_err(),
        StoreError::Unavailable
    );

    let store = SecretStore::new_with_address(DEFAULT_SERVICE, "");
    assert_eq!(store.kept("session"), Err(StoreError::Unavailable));
    assert_eq!(store.read("session"), Err(StoreError::Unavailable));
    assert_eq!(store.read_bytes("session"), Err(StoreError::Unavailable));
    assert_eq!(
        store.write("session", "secret-token"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(
        store.write_bytes("session", b"secret-bytes"),
        Err(StoreError::Unavailable)
    );
    assert_eq!(store.clear("session"), Err(StoreError::Unavailable));

    let missing_addr = format!(
        "unix:path={}",
        watch_dir.path().join("does-not-exist.sock").display()
    );
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &missing_addr).unwrap_err(),
        StoreError::Unavailable
    );
    let missing_store = SecretStore::new_with_address(DEFAULT_SERVICE, &missing_addr);
    assert_eq!(
        missing_store.write("session", "secret-token"),
        Err(StoreError::Unavailable)
    );

    let after: Vec<_> = fs::read_dir(watch_dir.path())
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    assert!(
        after.is_empty(),
        "fail-closed refusal must never create files on disk"
    );
}

#[test]
fn disallowed_transports_regular_files_and_symlinks_are_refused() {
    let dir = TempDir::new("socket-guards");

    for bad in [
        "tcp:host=127.0.0.1,port=1234",
        "unixexec:path=/bin/true",
        "autolaunch:",
        "unix:path=relative/bus",
        "unix:path=/tmp/../etc/bus",
    ] {
        assert_eq!(
            SecretStore::open_with_address(DEFAULT_SERVICE, bad).unwrap_err(),
            StoreError::PermissionDenied,
            "expected PermissionDenied for {bad}"
        );
    }

    // Regular file at unix:path=... is refused (not a socket).
    let regular = dir.path().join("not-a-socket");
    fs::write(&regular, b"plain").unwrap();
    let reg_addr = format!("unix:path={}", regular.display());
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &reg_addr).unwrap_err(),
        StoreError::PermissionDenied
    );

    // Symlink pointing to a real Unix domain socket is refused.
    let real_sock = dir.path().join("real.sock");
    let _listener = UnixListener::bind(&real_sock).unwrap();
    let link_sock = dir.path().join("link.sock");
    symlink(&real_sock, &link_sock).unwrap();
    let link_addr = format!("unix:path={}", link_sock.display());
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &link_addr).unwrap_err(),
        StoreError::PermissionDenied
    );

    // Real socket with no listener fails closed cleanly (Unavailable).
    let dead_sock = dir.path().join("dead.sock");
    {
        let _dead = UnixListener::bind(&dead_sock).unwrap();
    }
    let dead_addr = format!("unix:path={}", dead_sock.display());
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &dead_addr).unwrap_err(),
        StoreError::Unavailable
    );
}

#[test]
fn invalid_inputs_fail_before_socket_validation() {
    let store = SecretStore::new_with_address(DEFAULT_SERVICE, "tcp:host=127.0.0.1,port=1");
    assert_eq!(store.kept("../bad"), Err(StoreError::InvalidAccount));
    assert_eq!(store.write("session", ""), Err(StoreError::EmptyValue));
    assert_eq!(
        store.write("session", &"x".repeat(MAX_VALUE_BYTES + 1)),
        Err(StoreError::ValueTooLarge)
    );
    assert_eq!(
        store.write_with_label("session", "bad\nlabel", "ok"),
        Err(StoreError::InvalidLabel)
    );

    let bad_svc = SecretStore::new_with_address("bad/service", "");
    assert_eq!(bad_svc.kept("session"), Err(StoreError::InvalidService));
}

#[derive(Clone)]
struct WireItem {
    path: String,
    attrs: BTreeMap<String, String>,
    locked: bool,
    secret: Vec<u8>,
    content_type: String,
}

#[derive(Default)]
struct WireSecretState {
    collection_locked: bool,
    default_collection: String,
    items: Vec<WireItem>,
    next_item_id: u64,
    next_session_id: u64,
    open_sessions: Vec<String>,
    force_create_prompt: Option<String>,
    dismissed_prompts: Vec<String>,
    force_secret_params: Vec<u8>,
    force_bad_secret_type: bool,
    force_oversized_secret: bool,
    force_flood_search: bool,
    saw_non_pinned_dest: bool,
    rpc_destinations: Vec<String>,
}

fn spawn_dbus_daemon_at(addr: &str) -> Option<ChildGuard> {
    let child = Command::new("dbus-daemon")
        .args([
            "--session",
            "--nopidfile",
            "--nofork",
            &format!("--address={addr}"),
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let guard = ChildGuard(Some(child));

    let deadline = Instant::now() + Duration::from_secs(3);
    while Instant::now() < deadline {
        if Connection::new_address(addr).is_ok() {
            return Some(guard);
        }
        thread::sleep(Duration::from_millis(20));
    }
    None
}

fn handle_wire_message(
    msg: &Message,
    server_unique_name: &str,
    state: &Mutex<WireSecretState>,
) -> Option<Message> {
    if msg.msg_type() != MessageType::MethodCall {
        return None;
    }
    let path = msg.path().map(|p| p.to_string()).unwrap_or_default();
    let iface = msg.interface().map(|i| i.to_string()).unwrap_or_default();
    let member = msg.member().map(|m| m.to_string()).unwrap_or_default();
    let dest = msg.destination().map(|d| d.to_string()).unwrap_or_default();

    let mut st = state.lock().unwrap();
    if iface.starts_with("org.freedesktop.Secret.") || iface == "org.freedesktop.DBus.Properties" {
        st.rpc_destinations.push(dest.clone());
        if dest != server_unique_name {
            st.saw_non_pinned_dest = true;
        }
    }

    match (iface.as_str(), member.as_str()) {
        ("org.freedesktop.Secret.Service", "ReadAlias") => {
            let alias: String = msg.read1().ok()?;
            let out = if alias == "default" {
                dbus::Path::new(st.default_collection.as_str()).unwrap()
            } else {
                dbus::Path::new("/").unwrap()
            };
            Some(msg.method_return().append1(out))
        }
        ("org.freedesktop.Secret.Service", "OpenSession") => {
            let (algo, _input): (String, Variant<String>) = msg.read2().ok()?;
            if algo != "plain" {
                return Some(msg.error(
                    &"org.freedesktop.DBus.Error.NotSupported".into(),
                    &std::ffi::CString::new("unsupported").unwrap(),
                ));
            }
            st.next_session_id += 1;
            let sp = format!("/org/freedesktop/secrets/session/s{}", st.next_session_id);
            st.open_sessions.push(sp.clone());
            let mut reply = msg.method_return();
            {
                let mut iter = IterAppend::new(&mut reply);
                iter.append(Variant(""));
                iter.append(dbus::Path::new(sp).unwrap());
            }
            Some(reply)
        }
        ("org.freedesktop.Secret.Session", "Close") => {
            st.open_sessions.retain(|s| s != &path);
            Some(msg.method_return())
        }
        ("org.freedesktop.Secret.Prompt", "Dismiss") => {
            st.dismissed_prompts.push(path);
            Some(msg.method_return())
        }
        ("org.freedesktop.DBus.Properties", "Get") => {
            let (prop_iface, prop_name): (String, String) = msg.read2().ok()?;
            match (prop_iface.as_str(), prop_name.as_str()) {
                ("org.freedesktop.Secret.Collection", "Locked") => {
                    Some(msg.method_return().append1(Variant(st.collection_locked)))
                }
                ("org.freedesktop.Secret.Item", "Locked") => {
                    let Some(item) = st.items.iter().find(|it| it.path == path) else {
                        return Some(msg.error(
                            &"org.freedesktop.Secret.Error.NoSuchObject".into(),
                            &std::ffi::CString::new("missing").unwrap(),
                        ));
                    };
                    Some(msg.method_return().append1(Variant(item.locked)))
                }
                ("org.freedesktop.Secret.Item", "Attributes") => {
                    let Some(item) = st.items.iter().find(|it| it.path == path) else {
                        return Some(msg.error(
                            &"org.freedesktop.Secret.Error.NoSuchObject".into(),
                            &std::ffi::CString::new("missing").unwrap(),
                        ));
                    };
                    let attrs: HashMap<String, String> = item
                        .attrs
                        .iter()
                        .map(|(k, v)| (k.clone(), v.clone()))
                        .collect();
                    Some(msg.method_return().append1(Variant(attrs)))
                }
                _ => Some(msg.error(
                    &"org.freedesktop.DBus.Error.UnknownProperty".into(),
                    &std::ffi::CString::new("unknown").unwrap(),
                )),
            }
        }
        ("org.freedesktop.Secret.Collection", "SearchItems") => {
            if st.force_flood_search {
                let flood: Vec<dbus::Path<'static>> = (0..70)
                    .map(|i| {
                        dbus::Path::new(format!("/org/freedesktop/secrets/collection/login/f{i}"))
                            .unwrap()
                    })
                    .collect();
                return Some(msg.method_return().append1(flood));
            }
            let query: HashMap<String, String> = msg.read1().ok()?;
            let found: Vec<dbus::Path<'static>> = st
                .items
                .iter()
                .filter(|it| query.iter().all(|(k, v)| it.attrs.get(k) == Some(v)))
                .map(|it| dbus::Path::new(it.path.clone()).unwrap())
                .collect();
            Some(msg.method_return().append1(found))
        }
        ("org.freedesktop.Secret.Collection", "CreateItem") => {
            let mut iter = msg.iter_init();
            let props: HashMap<String, Variant<Box<dyn RefArg>>> = iter.read().ok()?;
            let secret: (dbus::Path<'static>, Vec<u8>, Vec<u8>, String) = iter.read().ok()?;
            let _replace: bool = iter.read().ok()?;

            if st.collection_locked {
                return Some(msg.error(
                    &"org.freedesktop.Secret.Error.IsLocked".into(),
                    &std::ffi::CString::new("locked").unwrap(),
                ));
            }
            if let Some(prompt) = st.force_create_prompt.clone() {
                let mut reply = msg.method_return();
                {
                    let mut ap = IterAppend::new(&mut reply);
                    ap.append(dbus::Path::new("/").unwrap());
                    ap.append(dbus::Path::new(prompt).unwrap());
                }
                return Some(reply);
            }

            let mut attrs = BTreeMap::new();
            if let Some(v) = props.get("org.freedesktop.Secret.Item.Attributes")
                && let Some(mut pairs) = v.0.as_iter()
            {
                while let (Some(k), Some(val)) = (pairs.next(), pairs.next()) {
                    if let (Some(ks), Some(vs)) = (k.as_str(), val.as_str()) {
                        attrs.insert(ks.to_owned(), vs.to_owned());
                    }
                }
            }

            st.items.retain(|it| it.attrs != attrs);
            st.next_item_id += 1;
            let item_path = format!(
                "/org/freedesktop/secrets/collection/login/{}",
                st.next_item_id
            );
            st.items.push(WireItem {
                path: item_path.clone(),
                attrs,
                locked: false,
                secret: secret.2,
                content_type: secret.3,
            });

            let mut reply = msg.method_return();
            {
                let mut ap = IterAppend::new(&mut reply);
                ap.append(dbus::Path::new(item_path).unwrap());
                ap.append(dbus::Path::new("/").unwrap());
            }
            Some(reply)
        }
        ("org.freedesktop.Secret.Item", "GetSecret") => {
            let session: dbus::Path<'static> = msg.read1().ok()?;
            if st.force_bad_secret_type {
                return Some(msg.method_return().append1("wrong-wire-type"));
            }
            let Some(item) = st.items.iter().find(|it| it.path == path) else {
                return Some(msg.error(
                    &"org.freedesktop.Secret.Error.NoSuchObject".into(),
                    &std::ffi::CString::new("missing").unwrap(),
                ));
            };
            if item.locked || st.collection_locked {
                return Some(msg.error(
                    &"org.freedesktop.Secret.Error.IsLocked".into(),
                    &std::ffi::CString::new("locked").unwrap(),
                ));
            }
            let value = if st.force_oversized_secret {
                vec![b'x'; MAX_VALUE_BYTES + 1]
            } else {
                item.secret.clone()
            };
            let wire_secret = (
                session,
                st.force_secret_params.clone(),
                value,
                item.content_type.clone(),
            );
            Some(msg.method_return().append1(wire_secret))
        }
        ("org.freedesktop.Secret.Item", "Delete") => {
            let before = st.items.len();
            st.items.retain(|it| it.path != path);
            if st.items.len() == before {
                return Some(msg.error(
                    &"org.freedesktop.Secret.Error.NoSuchObject".into(),
                    &std::ffi::CString::new("missing").unwrap(),
                ));
            }
            Some(msg.method_return().append1(dbus::Path::new("/").unwrap()))
        }
        _ => Some(msg.error(
            &"org.freedesktop.DBus.Error.UnknownMethod".into(),
            &std::ffi::CString::new("unknown").unwrap(),
        )),
    }
}

struct MockSecretDaemon {
    state: Arc<Mutex<WireSecretState>>,
    stop: Arc<AtomicBool>,
    handle: Option<thread::JoinHandle<()>>,
}

impl MockSecretDaemon {
    fn start(bus_addr: &str) -> Self {
        let state = Arc::new(Mutex::new(WireSecretState {
            default_collection: "/org/freedesktop/secrets/collection/login".to_owned(),
            ..Default::default()
        }));
        let stop = Arc::new(AtomicBool::new(false));
        let ready = Arc::new(AtomicBool::new(false));

        let srv_addr = bus_addr.to_owned();
        let srv_state = Arc::clone(&state);
        let srv_stop = Arc::clone(&stop);
        let srv_ready = Arc::clone(&ready);

        let handle = thread::spawn(move || {
            let conn = Connection::new_address(&srv_addr).expect("server dbus connect");
            let unique_name = conn.unique_name().to_string();
            conn.request_name("org.freedesktop.secrets", false, true, true)
                .expect("request org.freedesktop.secrets");
            srv_ready.store(true, Ordering::Release);

            while !srv_stop.load(Ordering::Acquire) {
                if let Ok(Some(msg)) = conn
                    .channel()
                    .blocking_pop_message(Duration::from_millis(20))
                    && let Some(reply) = handle_wire_message(&msg, &unique_name, &srv_state)
                {
                    let _ = conn.channel().send(reply);
                    conn.channel().flush();
                }
            }
        });

        let deadline = Instant::now() + Duration::from_secs(3);
        while !ready.load(Ordering::Acquire) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(ready.load(Ordering::Acquire), "mock dbus server ready");

        Self {
            state,
            stop,
            handle: Some(handle),
        }
    }
}

impl Drop for MockSecretDaemon {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

#[test]
fn real_dbus_wire_secret_service_roundtrip_pinning_zero_copy_and_fail_closed_guards() {
    let dir = TempDir::new("dbus-wire");
    let sock_path = dir.path().join("session.sock");
    let addr = format!("unix:path={}", sock_path.display());
    let _daemon = spawn_dbus_daemon_at(&addr).expect("dbus-daemon must start for Linux wire tests");

    // Without any process owning `org.freedesktop.secrets`, open fails closed.
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &addr).unwrap_err(),
        StoreError::Unavailable
    );

    let mock = MockSecretDaemon::start(&addr);

    let store = SecretStore::open_with_address(DEFAULT_SERVICE, &addr).expect("open store");
    assert_eq!(store.kept("session"), Ok(false));
    assert_eq!(store.read("session"), Ok(None));
    assert_eq!(store.clear("session"), Ok(false));

    // UTF-8 round-trip over real libdbus wire.
    store.write("session", "wire-token-สวัสดี-1").unwrap();
    assert_eq!(store.kept("session"), Ok(true));
    assert_eq!(
        store.read("session").unwrap().unwrap().as_str(),
        "wire-token-สวัสดี-1"
    );

    // Every Secret Service RPC must be addressed to the pinned unique bus owner (`:1.x`).
    {
        let st = mock.state.lock().unwrap();
        assert!(!st.rpc_destinations.is_empty());
        assert!(
            !st.saw_non_pinned_dest,
            "RPC addressed to unpinned destination: {:?}",
            st.rpc_destinations
        );
    }

    // Overwrite and binary non-UTF-8 refusal over real wire.
    store
        .write_bytes("raw-key", &[0x00, 0xff, 0x80, 0x42])
        .unwrap();
    assert_eq!(
        store.read_bytes("raw-key").unwrap().unwrap().as_slice(),
        &[0x00, 0xff, 0x80, 0x42]
    );
    assert_eq!(store.read("raw-key"), Err(StoreError::Corrupt));

    // Zero-copy GetSecret bounds and TypeMismatch -> Corrupt (never Io) over real wire.
    mock.state.lock().unwrap().force_secret_params = vec![1, 2];
    assert_eq!(store.read("session"), Err(StoreError::Corrupt));
    mock.state.lock().unwrap().force_secret_params.clear();

    mock.state.lock().unwrap().force_oversized_secret = true;
    assert_eq!(store.read("session"), Err(StoreError::ValueTooLarge));
    mock.state.lock().unwrap().force_oversized_secret = false;

    mock.state.lock().unwrap().force_bad_secret_type = true;
    assert_eq!(store.read("session"), Err(StoreError::Corrupt));
    mock.state.lock().unwrap().force_bad_secret_type = false;

    // SearchItems flood (> MAX_SEARCH_ITEMS) fails closed with Corrupt on wire decode.
    mock.state.lock().unwrap().force_flood_search = true;
    assert_eq!(store.clear("session"), Err(StoreError::Corrupt));
    mock.state.lock().unwrap().force_flood_search = false;

    // Locked collection fails closed over real wire.
    mock.state.lock().unwrap().collection_locked = true;
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &addr).unwrap_err(),
        StoreError::Locked
    );
    assert_eq!(store.kept("session"), Err(StoreError::Locked));
    assert_eq!(store.read("session"), Err(StoreError::Locked));
    assert_eq!(store.write("session", "x"), Err(StoreError::Locked));
    assert_eq!(store.clear("session"), Err(StoreError::Locked));
    mock.state.lock().unwrap().collection_locked = false;

    // Locked individual item fails closed over real wire.
    mock.state.lock().unwrap().items[0].locked = true;
    assert_eq!(store.kept("session"), Err(StoreError::Locked));
    assert_eq!(store.read("session"), Err(StoreError::Locked));
    assert_eq!(store.clear("session"), Err(StoreError::Locked));
    mock.state.lock().unwrap().items[0].locked = false;

    // Missing default collection ("/") fails closed with Unavailable over real wire.
    mock.state.lock().unwrap().default_collection = "/".to_owned();
    assert_eq!(
        SecretStore::open_with_address(DEFAULT_SERVICE, &addr).unwrap_err(),
        StoreError::Unavailable
    );
    mock.state.lock().unwrap().default_collection =
        "/org/freedesktop/secrets/collection/login".to_owned();

    // Prompt returned on CreateItem is dismissed and fails closed with Locked.
    mock.state.lock().unwrap().force_create_prompt =
        Some("/org/freedesktop/secrets/prompt/p9".to_owned());
    assert_eq!(store.write("session", "new"), Err(StoreError::Locked));
    assert_eq!(
        mock.state.lock().unwrap().dismissed_prompts,
        vec!["/org/freedesktop/secrets/prompt/p9"]
    );
    mock.state.lock().unwrap().force_create_prompt = None;

    // Clear removes the item idempotently and every session was closed.
    assert_eq!(store.clear("session"), Ok(true));
    assert_eq!(store.clear("session"), Ok(false));
    assert!(mock.state.lock().unwrap().open_sessions.is_empty());
}

#[test]
fn real_dbus_abstract_socket_passes_so_peercred_and_roundtrips() {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_nanos();
    let abs_addr = format!(
        "unix:abstract=/tmp/manut-ls-abs-{}-{nanos}",
        std::process::id()
    );
    let _daemon =
        spawn_dbus_daemon_at(&abs_addr).expect("dbus-daemon must start on abstract Unix socket");
    let mock = MockSecretDaemon::start(&abs_addr);

    let store = SecretStore::open_with_address(DEFAULT_SERVICE, &abs_addr)
        .expect("same-UID abstract socket passes SO_PEERCRED");
    store.write("abs-account", "abstract-ok").unwrap();
    assert_eq!(
        store.read("abs-account").unwrap().unwrap().as_str(),
        "abstract-ok"
    );
    assert!(!mock.state.lock().unwrap().saw_non_pinned_dest);
    assert_eq!(store.clear("abs-account"), Ok(true));
}

#[test]
fn xdg_runtime_dir_fallback_enforces_mode_symlink_empty_env_and_live_bus() {
    // Child execution branch (avoids `unsafe std::env::set_var` in parent).
    if let Ok(mode) = std::env::var(XDG_CHILD_ENV) {
        match mode.as_str() {
            "expect_ok" => {
                let store = SecretStore::open(DEFAULT_SERVICE).expect("open via XDG_RUNTIME_DIR");
                store.write("xdg-acct", "xdg-secret").unwrap();
                assert_eq!(
                    store.read("xdg-acct").unwrap().unwrap().as_str(),
                    "xdg-secret"
                );
                assert_eq!(store.clear("xdg-acct"), Ok(true));
            }
            "expect_permission_denied" => {
                assert_eq!(
                    SecretStore::open(DEFAULT_SERVICE).unwrap_err(),
                    StoreError::PermissionDenied
                );
            }
            "expect_unavailable" => {
                assert_eq!(
                    SecretStore::open(DEFAULT_SERVICE).unwrap_err(),
                    StoreError::Unavailable
                );
            }
            other => panic!("unexpected child mode: {other}"),
        }
        return;
    }

    let exe = std::env::current_exe().expect("current test binary");
    let run_child = |mode: &str, dbus_env: Option<&str>, xdg_env: Option<&Path>| {
        let mut cmd = Command::new(&exe);
        cmd.arg("--exact")
            .arg("xdg_runtime_dir_fallback_enforces_mode_symlink_empty_env_and_live_bus")
            .arg("--nocapture")
            .env_remove("DBUS_SESSION_BUS_ADDRESS")
            .env_remove("XDG_RUNTIME_DIR")
            .env(XDG_CHILD_ENV, mode);
        if let Some(d) = dbus_env {
            cmd.env("DBUS_SESSION_BUS_ADDRESS", d);
        }
        if let Some(x) = xdg_env {
            cmd.env("XDG_RUNTIME_DIR", x);
        }
        let out = cmd.output().expect("spawn xdg child");
        assert!(
            out.status.success(),
            "child mode `{mode}` failed:\nstdout:\n{}\nstderr:\n{}",
            String::from_utf8_lossy(&out.stdout),
            String::from_utf8_lossy(&out.stderr)
        );
    };

    // Case A: valid 0700 XDG_RUNTIME_DIR with live dbus-daemon at `<dir>/bus`.
    let root = TempDir::new("xdg-live");
    let runtime_dir = root.path().join("run");
    fs::create_dir(&runtime_dir).unwrap();
    fs::set_permissions(&runtime_dir, fs::Permissions::from_mode(0o700)).unwrap();
    let bus_sock = runtime_dir.join("bus");
    let bus_addr = format!("unix:path={}", bus_sock.display());
    let _daemon = spawn_dbus_daemon_at(&bus_addr).expect("dbus-daemon at XDG_RUNTIME_DIR/bus");
    let _mock = MockSecretDaemon::start(&bus_addr);

    run_child("expect_ok", None, Some(&runtime_dir));

    // Case B: explicit empty DBUS_SESSION_BUS_ADDRESS="" must NOT fall back to XDG_RUNTIME_DIR.
    run_child("expect_unavailable", Some(""), Some(&runtime_dir));

    // Case C: symlinked XDG_RUNTIME_DIR is refused fail-closed with PermissionDenied.
    let link_runtime = root.path().join("run-link");
    symlink(&runtime_dir, &link_runtime).unwrap();
    run_child("expect_permission_denied", None, Some(&link_runtime));

    // Case D: group/world-accessible 0755 XDG_RUNTIME_DIR is refused with PermissionDenied.
    fs::set_permissions(&runtime_dir, fs::Permissions::from_mode(0o755)).unwrap();
    run_child("expect_permission_denied", None, Some(&runtime_dir));

    // Case E: group-accessible 0770 XDG_RUNTIME_DIR is refused with PermissionDenied.
    fs::set_permissions(&runtime_dir, fs::Permissions::from_mode(0o770)).unwrap();
    run_child("expect_permission_denied", None, Some(&runtime_dir));

    // Restore 0700 before drop cleanup.
    fs::set_permissions(&runtime_dir, fs::Permissions::from_mode(0o700)).unwrap();
}
