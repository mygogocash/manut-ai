//! Source-level safety audit for `win-desk`.
//!
//! Reads every Rust source file under `src/` (excluding the Win32 test target
//! `src/bin/fixture.rs`) and `Cargo.toml`, failing if any acting API, window
//! message posting, input injection, socket, HTTP client, file write, process
//! launch, logging macro, or graphics/capture/input Cargo feature appears.

use std::fs;
use std::path::{Path, PathBuf};

/// Forbidden tokens matched as identifier prefixes (left word boundary only,
/// so Win32 `A`/`W`/`Ex`/`Timeout` suffixes such as `PostMessageW`,
/// `SendMessageTimeoutW`, `CreateProcessW`, `CreateFileW` are all caught).
const FORBIDDEN_PREFIX_TOKENS: &[(&str, &str)] = &[
    // UI Automation / Win32 acting and focus-stealing APIs
    ("IUIAutomationInvokePattern", "UI Automation Invoke pattern"),
    ("UIA_InvokePatternId", "UI Automation Invoke pattern id"),
    ("SetValue", "UI Automation SetValue action"),
    ("SetFocus", "focus-changing call"),
    ("SetForegroundWindow", "foreground-changing call"),
    ("BringWindowToTop", "z-order-changing call"),
    ("SwitchToThisWindow", "window-switching call"),
    ("AllowSetForegroundWindow", "foreground-changing call"),
    ("IUIAutomationTogglePattern", "UI Automation Toggle pattern"),
    ("UIA_TogglePatternId", "UI Automation Toggle pattern id"),
    ("SelectionItem", "UI Automation SelectionItem action"),
    ("IUIAutomationSelectionItemPattern", "UI Automation SelectionItem pattern"),
    ("UIA_SelectionItemPatternId", "UI Automation SelectionItem pattern id"),
    ("ExpandCollapse", "UI Automation ExpandCollapse action"),
    ("IUIAutomationExpandCollapsePattern", "UI Automation ExpandCollapse pattern"),
    ("UIA_ExpandCollapsePatternId", "UI Automation ExpandCollapse pattern id"),
    ("DoDefaultAction", "LegacyIAccessible DoDefaultAction"),
    ("LegacyIAccessible", "LegacyIAccessible pattern"),
    ("SendInput", "Win32 input injection"),
    ("keybd_event", "Win32 keyboard injection"),
    ("mouse_event", "Win32 mouse injection"),
    ("SetCursorPos", "Win32 pointer movement"),
    ("BlockInput", "Win32 input blocking"),
    ("PostMessage", "Win32 window message posting"),
    ("SendMessage", "Win32 window message sending"),
    ("SendNotifyMessage", "Win32 window message sending"),
    ("PostThreadMessage", "Win32 thread message posting"),
    ("DispatchMessage", "Win32 message dispatch"),
    ("BroadcastSystemMessage", "Win32 broadcast message"),
    ("SetWindowsHookEx", "Win32 input hook"),
    ("SetWinEventHook", "Win32 event hook"),
    ("RegisterHotKey", "Win32 global hotkey"),
    ("ShowWindow", "Win32 window state change"),
    ("MoveWindow", "Win32 window move"),
    ("SetWindowPos", "Win32 window reposition"),
    ("DestroyWindow", "Win32 window destruction"),
    ("CloseWindow", "Win32 window minimize"),
    ("EnableWindow", "Win32 window enable/disable"),
    ("SetWindowText", "Win32 window text mutation"),
    ("OpenClipboard", "Win32 clipboard access"),
    ("SetClipboardData", "Win32 clipboard mutation"),
    ("EmptyClipboard", "Win32 clipboard mutation"),
    ("BitBlt", "GDI screen capture"),
    ("PrintWindow", "Win32 window pixel capture"),
    ("GraphicsCapture", "WinRT screen capture"),
    ("PROCESS_ALL_ACCESS", "over-privileged process handle"),
    ("PROCESS_VM_WRITE", "process memory write handle"),
    ("PROCESS_TERMINATE", "process termination handle"),
    // Never cache ValuePattern.Value globally
    ("UIA_ValueValuePropertyId", "caching ValuePattern.Value would pre-fetch password text"),
    // Sockets and HTTP
    ("std::net", "network socket module"),
    ("TcpStream", "TCP socket"),
    ("TcpListener", "TCP listener"),
    ("UdpSocket", "UDP socket"),
    ("UnixStream", "Unix socket"),
    ("UnixListener", "Unix listener"),
    ("reqwest", "HTTP client"),
    ("hyper", "HTTP client"),
    ("tungstenite", "WebSocket client"),
    ("WinHttp", "WinHTTP client"),
    ("InternetOpen", "WinINet client"),
    // File writes
    ("fs::write", "file write"),
    ("File::create", "file creation"),
    ("OpenOptions", "file open options"),
    ("create_dir", "directory creation"),
    ("remove_file", "file deletion"),
    ("remove_dir", "directory deletion"),
    ("fs::rename", "file rename"),
    ("fs::copy", "file copy"),
    ("WriteFile", "Win32 file write"),
    ("CreateFile", "Win32 file create/open"),
    // New process spawning
    ("process::Command", "new process launch"),
    ("Command::new", "new process launch"),
    ("CreateProcess", "Win32 process launch"),
    ("ShellExecute", "Win32 shell execution"),
    ("WinExec", "Win32 process launch"),
    // Logging macros (no window title or text may be logged)
    ("println!", "stdout logging"),
    ("eprintln!", "stderr logging"),
    ("print!", "stdout logging"),
    ("eprint!", "stderr logging"),
    ("dbg!", "debug logging"),
    ("log::", "logging crate"),
    ("tracing::", "tracing crate"),
];

/// Short UIA action verbs matched on both identifier boundaries.
const FORBIDDEN_EXACT_TOKENS: &[(&str, &str)] = &[
    ("Invoke", "UI Automation Invoke action"),
    ("Toggle", "UI Automation Toggle action"),
    ("Select", "UI Automation Select action"),
    ("Expand", "UI Automation Expand action"),
    ("Collapse", "UI Automation Collapse action"),
];

/// Strip `//` line comments and nested `/* ... */` block comments while keeping
/// normal and raw string literals intact.
fn strip_rust_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let mut i = 0;
    while i < bytes.len() {
        // Raw string literal: r"...", r#"..."#, br"...", br#"..."#
        let raw_prefix = if bytes[i] == b'r' {
            Some(i + 1)
        } else if bytes[i] == b'b' && bytes.get(i + 1) == Some(&b'r') {
            Some(i + 2)
        } else {
            None
        };
        if let Some(mut j) = raw_prefix {
            let mut hashes = 0usize;
            while bytes.get(j) == Some(&b'#') {
                hashes += 1;
                j += 1;
            }
            if bytes.get(j) == Some(&b'"') {
                let start = i;
                j += 1;
                while j < bytes.len() {
                    if bytes[j] == b'"' {
                        let mut k = 0;
                        while k < hashes && bytes.get(j + 1 + k) == Some(&b'#') {
                            k += 1;
                        }
                        if k == hashes {
                            j += 1 + hashes;
                            break;
                        }
                    }
                    j += 1;
                }
                out.push_str(&src[start..j]);
                i = j;
                continue;
            }
        }
        // Quoted string literal
        if bytes[i] == b'"' {
            let start = i;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(bytes.len());
                    continue;
                }
                if bytes[i] == b'"' {
                    i += 1;
                    break;
                }
                i += 1;
            }
            out.push_str(&src[start..i]);
            continue;
        }
        // Line comment
        if bytes[i] == b'/' && bytes.get(i + 1) == Some(&b'/') {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Block comment (supports Rust nesting)
        if bytes[i] == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            let mut depth = 1usize;
            while i < bytes.len() && depth > 0 {
                if bytes[i] == b'/' && bytes.get(i + 1) == Some(&b'*') {
                    depth += 1;
                    i += 2;
                } else if bytes[i] == b'*' && bytes.get(i + 1) == Some(&b'/') {
                    depth -= 1;
                    i += 2;
                } else {
                    if bytes[i] == b'\n' {
                        out.push('\n');
                    }
                    i += 1;
                }
            }
            continue;
        }
        let ch = src[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Find forbidden token occurrences in comment-stripped code.
fn scan_source(src: &str) -> Vec<(usize, &'static str, &'static str)> {
    let cleaned = strip_rust_comments(src);
    let mut hits = Vec::new();
    for (line_idx, line) in cleaned.lines().enumerate() {
        let lb = line.as_bytes();
        let mut scan_table = |table: &[(&'static str, &'static str)], exact_right: bool| {
            for &(needle, why) in table {
                let nb = needle.as_bytes();
                let check_left = nb.first().is_some_and(|&b| is_ident_char(b));
                let check_right = exact_right && nb.last().is_some_and(|&b| is_ident_char(b));
                let mut start = 0;
                while let Some(pos) = line[start..].find(needle) {
                    let abs = start + pos;
                    let left_ok = !check_left || abs == 0 || !is_ident_char(lb[abs - 1]);
                    let right_end = abs + needle.len();
                    let right_ok = !check_right || right_end == lb.len() || !is_ident_char(lb[right_end]);
                    if left_ok && right_ok {
                        hits.push((line_idx + 1, needle, why));
                    }
                    start = abs + 1;
                }
            }
        };
        scan_table(FORBIDDEN_PREFIX_TOKENS, false);
        scan_table(FORBIDDEN_EXACT_TOKENS, true);
    }
    hits
}

fn collect_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .expect("read src directory")
        .map(|e| e.expect("dir entry").path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect_rs_files(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
            out.push(path);
        }
    }
}

#[test]
fn library_sources_contain_no_acting_network_file_write_process_or_logging_calls() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let src_dir = manifest_dir.join("src");
    let fixture_rel = Path::new("src").join("bin").join("fixture.rs");

    let mut files = Vec::new();
    collect_rs_files(&src_dir, &mut files);

    let mut audited = Vec::new();
    let mut violations = Vec::new();
    for file in files {
        let rel = file.strip_prefix(manifest_dir).unwrap();
        if rel == fixture_rel {
            continue;
        }
        audited.push(rel.to_string_lossy().replace('\\', "/"));
        let content = fs::read_to_string(&file).expect("read source file");
        for (line, token, why) in scan_source(&content) {
            violations.push(format!("{}:{line}: forbidden `{token}` ({why})", rel.display()));
        }
    }

    // Fail closed if expected source files were not scanned.
    for expected in [
        "src/lib.rs",
        "src/types.rs",
        "src/privacy.rs",
        "src/policy.rs",
        "src/winlist.rs",
        "src/uia.rs",
        "src/win/mod.rs",
        "src/win/probe.rs",
        "src/win/ax.rs",
    ] {
        assert!(
            audited.iter().any(|p| p == expected),
            "audit missed expected file {expected}; scanned: {audited:?}"
        );
    }

    assert!(
        violations.is_empty(),
        "read-only source audit failed:\n{}",
        violations.join("\n")
    );
}

#[test]
fn cargo_toml_enables_only_read_only_windows_features_and_edition_2024() {
    let manifest_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
    let raw = fs::read_to_string(&manifest_path).expect("read Cargo.toml");
    // Strip TOML comments so explanations of what is omitted are not flagged.
    let code: String = raw
        .lines()
        .map(|l| l.split('#').next().unwrap_or(""))
        .collect::<Vec<_>>()
        .join("\n");

    assert!(code.contains("[workspace]"), "crate must declare its own [workspace] table");
    assert!(code.contains("edition = \"2024\""), "crate must use edition 2024");
    assert!(code.contains("rust-version = \"1.88\""), "crate must set rust-version = 1.88");
    assert!(code.contains("publish = false"), "crate must set publish = false");

    for forbidden in [
        "Win32_UI_Input_KeyboardAndMouse",
        "Graphics",
        "Capture",
        "WinRT",
        "Imaging",
        "reqwest",
        "hyper",
        "tungstenite",
        "tokio",
        "ureq",
    ] {
        assert!(
            !code.contains(forbidden),
            "Cargo.toml must not enable forbidden feature or dependency `{forbidden}`"
        );
    }
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct LockedPackage {
    name: String,
    version: String,
    source: Option<String>,
    checksum: Option<String>,
}

fn parse_cargo_lock(text: &str) -> Vec<LockedPackage> {
    let mut out = Vec::new();
    let mut cur: Option<LockedPackage> = None;
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line == "[[package]]" {
            if let Some(pkg) = cur.take() {
                out.push(pkg);
            }
            cur = Some(LockedPackage {
                name: String::new(),
                version: String::new(),
                source: None,
                checksum: None,
            });
            continue;
        }
        let Some(pkg) = cur.as_mut() else { continue };
        let parse_val = |prefix: &str| -> Option<String> {
            line.strip_prefix(prefix)
                .and_then(|v| v.strip_prefix('"'))
                .and_then(|v| v.strip_suffix('"'))
                .map(str::to_string)
        };
        if let Some(v) = parse_val("name = ") {
            pkg.name = v;
        } else if let Some(v) = parse_val("version = ") {
            pkg.version = v;
        } else if let Some(v) = parse_val("source = ") {
            pkg.source = Some(v);
        } else if let Some(v) = parse_val("checksum = ") {
            pkg.checksum = Some(v);
        }
    }
    if let Some(pkg) = cur.take() {
        out.push(pkg);
    }
    out
}

fn lockfile_extras(crate_lock: &str, app_lock: &str) -> Vec<LockedPackage> {
    let app_pkgs = parse_cargo_lock(app_lock);
    parse_cargo_lock(crate_lock)
        .into_iter()
        .filter(|pkg| pkg.name != "win-desk" || pkg.source.is_some())
        .filter(|pkg| !app_pkgs.contains(pkg))
        .collect()
}

#[test]
fn cargo_lock_holds_only_crates_and_versions_already_in_the_desktop_apps_lockfile() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let own_lock = fs::read_to_string(manifest_dir.join("Cargo.lock"))
        .expect("crates/win-desk/Cargo.lock must exist");
    let app_lock = fs::read_to_string(manifest_dir.join("..").join("..").join("Cargo.lock"))
        .expect("apps/desktop/src-tauri/Cargo.lock must exist");

    let own_pkgs = parse_cargo_lock(&own_lock);
    assert!(
        own_pkgs.iter().any(|p| p.name == "win-desk" && p.source.is_none()),
        "win-desk itself must appear in its Cargo.lock"
    );
    assert!(
        own_pkgs.iter().any(|p| p.name == "windows" && p.version == "0.62.2"),
        "windows 0.62.2 must appear in crates/win-desk/Cargo.lock"
    );

    let extras = lockfile_extras(&own_lock, &app_lock);
    assert!(
        extras.is_empty(),
        "crates/win-desk/Cargo.lock contains crates/versions/checksums not in apps/desktop/src-tauri/Cargo.lock: {extras:?}"
    );
}

#[test]
fn lockfile_subset_check_catches_new_crate_or_version_or_checksum_drift() {
    let app = r#"
[[package]]
name = "windows"
version = "0.62.2"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "aaaa"
"#;
    let good = r#"
[[package]]
name = "win-desk"
version = "0.1.0"

[[package]]
name = "windows"
version = "0.62.2"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "aaaa"
"#;
    assert!(lockfile_extras(good, app).is_empty());

    let extra_crate = format!(
        "{good}\n[[package]]\nname = \"reqwest\"\nversion = \"0.12.0\"\nsource = \"registry\"\nchecksum = \"bbbb\"\n"
    );
    assert_eq!(lockfile_extras(&extra_crate, app).len(), 1);

    let wrong_version = good.replace("0.62.2", "0.62.3");
    assert_eq!(lockfile_extras(&wrong_version, app).len(), 1);

    let wrong_checksum = good.replace("aaaa", "cccc");
    assert_eq!(lockfile_extras(&wrong_checksum, app).len(), 1);
}

#[test]
fn audit_scanner_catches_every_forbidden_category() {
    let samples = [
        ("p.Invoke()", "Invoke"),
        ("p.SetValue(&bstr)", "SetValue"),
        ("el.SetFocus()", "SetFocus"),
        ("SendInput(&inputs, sz)", "SendInput"),
        ("PostMessageW(hwnd, msg, w, l)", "PostMessage"),
        ("SendMessageTimeoutW(hwnd, msg, w, l, f, t, out)", "SendMessage"),
        ("CreateProcessW(a, b)", "CreateProcess"),
        ("ShellExecuteExW(info)", "ShellExecute"),
        ("CreateFileW(p, a, b, c, d, e, f)", "CreateFile"),
        ("WriteFile(h, buf)", "WriteFile"),
        ("std::net::TcpStream::connect(a)", "TcpStream"),
        ("reqwest::get(url)", "reqwest"),
        ("std::fs::write(p, b)", "fs::write"),
        ("File::create(p)", "File::create"),
        ("Command::new(\"cmd\")", "Command::new"),
        ("println!(\"leak\")", "println!"),
    ];
    for (snippet, expected) in samples {
        let hits = scan_source(snippet);
        assert!(
            hits.iter().any(|(_, tok, _)| *tok == expected),
            "scanner failed to catch `{snippet}` (got {hits:?})"
        );
    }
    // Plain doc comments explaining what is omitted must not cause false positives.
    assert!(scan_source("// Never calls Invoke, SetValue, SetFocus, SendInput, or PostMessage.\n").is_empty());
    // String literals inside code ARE scanned so dynamic references cannot hide.
    assert!(!scan_source("let x = \"PostMessage\";").is_empty());
}
