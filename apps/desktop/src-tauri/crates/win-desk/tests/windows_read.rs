//! Live Windows desktop integration tests for `win-desk`.
//!
//! Runs on Windows only and NEVER skips when the desktop cannot be read: any
//! failure to initialize COM/UI Automation, read the active desktop, start the
//! Win32 fixture, or inspect its controls fails the test.
//!
//! Each test is designed to run in its own OS process (the workflow invokes
//! each test individually with `--exact --test-threads=1`) so `win::init` runs
//! once per process, and `RunningFixture::drop` always terminates the fixture
//! even if an assertion fails.
#![cfg(windows)]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, channel};
use std::time::{Duration, Instant};

use win_desk::policy::{
    self, INTEGRITY_HIGH, INTEGRITY_MEDIUM, INTEGRITY_SYSTEM, Refusal, WindowFacts,
};
use win_desk::privacy::{self, SECURE_ROLE};
use win_desk::types::{AxNode, ReadError, TargetBinding};
use win_desk::win;

const EXPECTED_TITLE: &str = "WinDesk Fixture ร้านมิ้นท์ ทำน้ำปั่น";
const EXPECTED_THAI_LABEL: &str = "ชื่อร้านค้าและผู้ดูแล";
const EXPECTED_NAME_THAI_VALUE: &str = "น้ำทำต่ำ ผู้ซื้อกุ้งญี่ปุ่น";

/// Assemble the fixture secrets at runtime so static log/assertion checks never
/// echo them verbatim into failure output.
fn expected_secrets() -> [String; 2] {
    [
        ["fixture-secret-", "7f3a"].concat(),
        ["fixture-nested-secret-", "9c4e"].concat(),
    ]
}

struct RunningFixture {
    child: Child,
    pid: u32,
    nested_ok: bool,
    focused_ok: bool,
    _out: Receiver<String>,
}

impl Drop for RunningFixture {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn spawn_fixture(args: &[&str]) -> RunningFixture {
    let mut child = Command::new(env!("CARGO_BIN_EXE_win-desk-fixture"))
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("failed to launch win-desk-fixture");
    let stdout = child.stdout.take().expect("fixture stdout pipe");
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });
    // Construct the Drop guard immediately after spawn so a readiness timeout
    // or malformed ready line still terminates and reaps the fixture process.
    let mut fx = RunningFixture {
        child,
        pid: 0,
        nested_ok: false,
        focused_ok: false,
        _out: rx,
    };
    let ready = fx
        ._out
        .recv_timeout(Duration::from_secs(10))
        .expect("win-desk-fixture did not report ready within 10s");
    let mut pid = None;
    for part in ready.split_whitespace() {
        if let Some(v) = part.strip_prefix("pid=") {
            pid = v.parse::<u32>().ok();
        } else if let Some(v) = part.strip_prefix("nested=") {
            fx.nested_ok = v == "1";
        } else if let Some(v) = part.strip_prefix("focused=") {
            fx.focused_ok = v == "1";
        }
    }
    fx.pid = pid.unwrap_or_else(|| panic!("malformed fixture ready line: {ready:?}"));
    fx
}

fn wait_for_fixture_target(expected_pid: u32) -> TargetBinding {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match win::find_target("win-desk-fixture") {
            Ok(binding) if binding.pid == expected_pid => return binding,
            Ok(_) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(err) if Instant::now() >= deadline => {
                panic!("could not find win-desk-fixture window on the desktop: {err}");
            }
            Ok(binding) => {
                panic!(
                    "expected fixture pid {expected_pid}, found pid {}",
                    binding.pid
                );
            }
            Err(_) => std::thread::sleep(Duration::from_millis(50)),
        }
    }
}

fn assert_no_secret_in(surface: &str, haystack: &str) {
    for (idx, secret) in expected_secrets().iter().enumerate() {
        assert!(
            !haystack.contains(secret.as_str()),
            "password secret #{idx} leaked into {surface}"
        );
    }
}

fn find_password_nodes<'a>(nodes: &'a [AxNode], out: &mut Vec<&'a AxNode>) {
    for n in nodes {
        if n.secure {
            out.push(n);
        }
        find_password_nodes(&n.children, out);
    }
}

#[test]
fn reads_fixture_elements_thai_utf8_and_never_reads_passwords() {
    win::init().expect("COM and DPI init must succeed on Windows");
    let desktop = win::probe::active_desktop_name();
    assert_eq!(
        desktop.as_deref(),
        Some("Default"),
        "runner desktop must be readable as Default, got {desktop:?}"
    );

    let fx = spawn_fixture(&[]);
    assert!(
        fx.nested_ok,
        "fixture must have created the nested plain EDIT inside the password control"
    );

    let target = wait_for_fixture_target(fx.pid);
    let snapshot = win::read_window(target, Duration::from_secs(5))
        .expect("reading the fixture window through win-desk must succeed");

    // 1. Thai in the window title, byte-for-byte UTF-8.
    assert_eq!(
        snapshot.title.as_bytes(),
        EXPECTED_TITLE.as_bytes(),
        "window title Thai UTF-8 mismatch"
    );
    let root = snapshot.tree.first().expect("tree must contain window root");
    // A borderless WS_POPUP Win32 window reports UIA_PaneControlTypeId ("group"),
    // while a framed window reports UIA_WindowControlTypeId ("window").
    assert!(
        matches!(root.role.as_str(), "window" | "group"),
        "unexpected root role: {}",
        root.role
    );
    assert_eq!(
        root.title.as_deref().map(str::as_bytes),
        Some(EXPECTED_TITLE.as_bytes()),
        "root AxNode title Thai UTF-8 mismatch"
    );

    // 2. Elements found with their role, name, and value; Thai unchanged byte for byte.
    let thai_label = snapshot
        .elements
        .iter()
        .find(|e| e.role == "text" && e.title.as_deref() == Some(EXPECTED_THAI_LABEL))
        .expect("Thai STATIC label must be present in element table");
    assert_eq!(
        thai_label.title.as_deref().unwrap().as_bytes(),
        EXPECTED_THAI_LABEL.as_bytes()
    );

    let name_field = snapshot
        .elements
        .iter()
        .find(|e| e.role == "field" && e.title.as_deref() == Some("Name"))
        .expect("Name field must be present in element table");
    assert_eq!(
        name_field.value.as_deref().map(str::as_bytes),
        Some(EXPECTED_NAME_THAI_VALUE.as_bytes()),
        "Name field Thai value (tone marks, above/below vowels, sara am) must match byte for byte"
    );

    let button = snapshot
        .elements
        .iter()
        .find(|e| e.role == "button" && e.title.as_deref() == Some("Press me"))
        .expect("Press me button must be present in element table");
    assert_eq!(button.role, "button");

    // 3. Password field listed by role and frame only; nested plain child never read.
    let plain_fields: Vec<_> = snapshot
        .elements
        .iter()
        .filter(|e| e.role == "field")
        .collect();
    assert_eq!(
        plain_fields.len(),
        1,
        "only the Name field may be a plain field (neither password nor its nested child)"
    );

    let pw_rows: Vec<_> = snapshot
        .elements
        .iter()
        .filter(|e| e.role == SECURE_ROLE)
        .collect();
    assert_eq!(pw_rows.len(), 1, "expected exactly one password row");
    assert_eq!(pw_rows[0].title, None);
    assert_eq!(pw_rows[0].label, None);
    assert_eq!(pw_rows[0].placeholder, None);
    assert_eq!(pw_rows[0].id, None);
    assert_eq!(pw_rows[0].value, None);
    assert_eq!(pw_rows[0].dialog, None);

    let mut pw_nodes = Vec::new();
    find_password_nodes(&snapshot.tree, &mut pw_nodes);
    assert_eq!(pw_nodes.len(), 1, "expected exactly one secure AxNode");
    assert_eq!(pw_nodes[0].title, None);
    assert_eq!(pw_nodes[0].value, None);
    assert!(
        pw_nodes[0].children.is_empty(),
        "no child under a password field may be read"
    );

    // 4. Neither secret appears anywhere in the returned snapshot.
    assert_no_secret_in("WindowSnapshot", &format!("{snapshot:?}"));
}

#[test]
fn focused_password_field_and_nested_child_never_leak_secret() {
    win::init().expect("COM and DPI init must succeed on Windows");
    let fx = spawn_fixture(&["--focus-password"]);
    assert!(fx.nested_ok, "nested plain child inside password box must exist");
    assert!(fx.focused_ok, "fixture must have focused its password box");

    let target = wait_for_fixture_target(fx.pid);
    let snapshot = win::read_window(target, Duration::from_secs(5))
        .expect("reading focused-password fixture must succeed");

    // Verify the password field is actually seen as focused (so this really tests focused state).
    assert!(
        privacy::types_into_secure(&snapshot.tree, target, None),
        "password field must report keyboard focus"
    );
    assert_eq!(
        privacy::focused_element(&snapshot.tree, target),
        Some((SECURE_ROLE.to_string(), String::new())),
        "focused password element must report role only and empty name"
    );

    let mut pw_nodes = Vec::new();
    find_password_nodes(&snapshot.tree, &mut pw_nodes);
    assert_eq!(pw_nodes.len(), 1);
    assert!(pw_nodes[0].focused);
    assert_eq!(pw_nodes[0].title, None);
    assert_eq!(pw_nodes[0].value, None);
    assert!(pw_nodes[0].children.is_empty());

    assert_no_secret_in("focused WindowSnapshot", &format!("{snapshot:?}"));
}

#[test]
fn hung_window_hits_the_time_limit_and_returns_error_without_text() {
    win::init().expect("COM and DPI init must succeed on Windows");
    let fx = spawn_fixture(&["--hang"]);
    let target = wait_for_fixture_target(fx.pid);

    let timeout = Duration::from_millis(750);
    let started = Instant::now();
    let err = win::read_window(target, timeout)
        .expect_err("a hung window that never pumps messages must hit the time limit");
    let elapsed = started.elapsed();

    assert_eq!(err, ReadError::TimedOut);
    assert!(
        elapsed < Duration::from_secs(4),
        "hung read should fail near the 750ms limit, took {elapsed:?}"
    );
    let msg = format!("{err} / {err:?}");
    assert!(!msg.contains(EXPECTED_TITLE), "window title leaked into timeout error");
    assert_no_secret_in("timeout error", &msg);
}

#[test]
fn process_probe_and_refused_window_kinds_fail_closed() {
    win::init().expect("COM and DPI init must succeed on Windows");

    // Real process probe checks (live vs exited process).
    let me = std::process::id();
    let my_start = win::probe::start_time(me).expect("own start time must be readable");
    assert_eq!(win::probe::start_time(me), Some(my_start));
    let my_exe = win::probe::image_path(me).expect("own image path must be readable");
    assert!(my_exe.to_ascii_lowercase().ends_with(".exe"));
    let my_il = win::probe::own_integrity_level().expect("own integrity level must be readable");
    let desktop = win::probe::active_desktop_name().expect("active desktop must be readable");

    let mut short_child = Command::new("cmd")
        .args(["/C", "exit 0"])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("spawn short-lived cmd");
    let exited_pid = short_child.id();
    short_child.wait().expect("wait for cmd");
    assert_eq!(win::probe::start_time(exited_pid), None);
    assert_eq!(win::probe::start_time(0), None);

    // Live shared-host refusals via find_target.
    assert_eq!(
        win::find_target("WindowsTerminal"),
        Err(ReadError::Refused(Refusal::SharedHost))
    );
    assert_eq!(
        win::find_target("ApplicationFrameHost"),
        Err(ReadError::Refused(Refusal::SharedHost))
    );

    // Refused window kinds evaluated against the real runner's own pid/integrity/desktop.
    let base = WindowFacts {
        pid: me.wrapping_add(1000).max(1),
        own_pid: me,
        exe_path: Some(r"C:\Apps\demo.exe".into()),
        title: "Ordinary Window".into(),
        class: "DemoClass".into(),
        integrity: Some(my_il.min(INTEGRITY_MEDIUM)),
        own_integrity: Some(my_il),
        desktop: Some(desktop),
        unattributed_frame_host: false,
    };

    let cases = [
        (
            "password manager",
            WindowFacts {
                exe_path: Some(r"C:\Program Files\1Password\1Password.exe".into()),
                ..base.clone()
            },
            Refusal::PasswordManager,
        ),
        (
            "higher integrity",
            WindowFacts {
                integrity: Some(INTEGRITY_HIGH),
                own_integrity: Some(INTEGRITY_MEDIUM),
                ..base.clone()
            },
            Refusal::HigherIntegrity,
        ),
        (
            "SYSTEM integrity",
            WindowFacts {
                integrity: Some(INTEGRITY_SYSTEM),
                ..base.clone()
            },
            Refusal::HigherIntegrity,
        ),
        (
            "Windows Security",
            WindowFacts {
                exe_path: Some(r"C:\Windows\SystemApps\Microsoft.SecHealthUI\SecHealthUI.exe".into()),
                ..base.clone()
            },
            Refusal::WindowsSecurity,
        ),
        (
            "Windows Settings",
            WindowFacts {
                exe_path: Some(r"C:\Windows\ImmersiveControlPanel\SystemSettings.exe".into()),
                ..base.clone()
            },
            Refusal::Settings,
        ),
        (
            "secure desktop",
            WindowFacts {
                desktop: Some("Winlogon".into()),
                ..base.clone()
            },
            Refusal::SecureDesktop,
        ),
        (
            "own process",
            WindowFacts {
                pid: me,
                ..base.clone()
            },
            Refusal::OwnApp,
        ),
    ];

    for (label, facts, expected) in cases {
        let refusal = policy::check_window(&facts)
            .expect_err(&format!("{label} must be refused"));
        assert_eq!(refusal, expected, "{label}");
        let err = ReadError::Refused(refusal);
        let msg = format!("{err} / {err:?}");
        assert!(!msg.contains(&facts.title), "title leaked for {label}");
    }
}

#[test]
fn refuses_live_window_matching_own_app_title_without_reading_it() {
    win::init().expect("COM MTA init must succeed on Windows");
    let refused_title = "Approve a reply";
    let fx = spawn_fixture(&["--title", refused_title]);

    // Wait until the live window is actually visible on the runner's desktop.
    let deadline = Instant::now() + Duration::from_secs(10);
    let binding = loop {
        let found = win::probe::windows()
            .expect("window enumeration must succeed")
            .into_iter()
            .find(|(_, info)| info.owner.pid == fx.pid && info.on_screen)
            .map(|(_, info)| info.owner);
        if let Some(binding) = found {
            break binding;
        }
        assert!(
            Instant::now() < deadline,
            "fixture window with refused title did not appear on screen within 10s"
        );
        std::thread::sleep(Duration::from_millis(50));
    };

    let find_err = win::find_target("win-desk-fixture")
        .expect_err("find_target must refuse a live window matching OWN_TITLES");
    assert_eq!(find_err, ReadError::Refused(Refusal::OwnApp));

    let read_err = win::read_window(binding, Duration::from_secs(5))
        .expect_err("read_window must refuse a live window matching OWN_TITLES");
    assert_eq!(read_err, ReadError::Refused(Refusal::OwnApp));

    let msg = format!("{find_err} / {find_err:?} / {read_err} / {read_err:?}");
    assert!(!msg.contains(refused_title), "refused window title leaked into error");
    assert_no_secret_in("refusal error", &msg);
}

#[test]
fn read_window_binds_snapshot_to_selected_frontmost_window_only() {
    win::init().expect("COM MTA init must succeed on Windows");
    let fx = spawn_fixture(&["--second-window"]);
    let target = wait_for_fixture_target(fx.pid);

    let snapshot = win::read_window(target, Duration::from_secs(5))
        .expect("reading frontmost window of a two-window fixture must succeed");
    assert_eq!(snapshot.title.as_bytes(), EXPECTED_TITLE.as_bytes());
    assert_eq!(snapshot.tree.len(), 1, "snapshot tree must hold only the selected frontmost window");
    assert!(
        snapshot
            .elements
            .iter()
            .any(|e| e.role == "button" && e.title.as_deref() == Some("Press me")),
        "frontmost window button must be present"
    );
    let dumped = format!("{snapshot:?}");
    assert!(
        !dumped.contains("Secondary button") && !dumped.contains("WinDesk Secondary Window"),
        "elements from the overlapping behind window leaked into the frontmost snapshot"
    );
    assert_no_secret_in("two-window WindowSnapshot", &dumped);
}
