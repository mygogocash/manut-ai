//! Source-level, manifest, and lockfile security audit for `linux-secrets`.
//!
//! Runs on every platform (Linux, macOS, and Windows) and fails if:
//! - any source file under `src/` references networking, process execution,
//!   disk writes (plaintext fallback), interactive Secret Service `Unlock`,
//!   autolaunching `Connection::new_session` / `BusType::Session`, disallowed
//!   D-Bus transports, raw dynamic loading / FFI, or stdout/stderr/dbg logging;
//! - `Cargo.toml` declares any crate besides `zeroize = "=1.9.2"`,
//!   `dbus = "=0.9.12"`, and `libc = "=0.2.191"`, or any dev/build dependency;
//! - `Cargo.lock` contains any crate, version, source, or checksum outside the
//!   exact allowed set or missing from `apps/desktop/src-tauri/Cargo.lock`;
//! - `StoreError` carries any payload bytes (`size_of::<StoreError>() > 1`).

use std::fs;
use std::path::{Path, PathBuf};

use linux_secrets::StoreError;

/// Forbidden identifier prefixes (left word boundary matched).
const FORBIDDEN_PREFIX_TOKENS: &[(&str, &str)] = &[
    // Networking
    ("TcpStream", "TCP networking"),
    ("TcpListener", "TCP listener"),
    ("UdpSocket", "UDP networking"),
    ("ToSocketAddrs", "DNS/socket resolution"),
    ("SocketAddr", "socket address"),
    ("IpAddr", "IP address"),
    ("reqwest", "HTTP client"),
    ("ureq", "HTTP client"),
    // Process creation
    ("posix_spawn", "POSIX process creation"),
    ("execve", "POSIX exec"),
    ("execvp", "POSIX exec"),
    // Dynamic loading
    ("dlopen", "dynamic library loading"),
    ("dlsym", "dynamic symbol lookup"),
];

/// Forbidden exact patterns in comment-stripped source files under `src/`.
const FORBIDDEN_SUBSTRINGS: &[(&str, &str)] = &[
    ("std::net", "Rust standard library networking"),
    ("std::process", "Rust standard library process module"),
    ("Command::new", "process execution via Command"),
    // Zero plaintext fallback on disk: `src/` must never create or write files.
    (
        "fs::write",
        "filesystem write (plaintext fallback forbidden)",
    ),
    (
        "File::create",
        "file creation (plaintext fallback forbidden)",
    ),
    (
        "OpenOptions",
        "file open/write options (plaintext fallback forbidden)",
    ),
    (
        "create_dir",
        "directory creation (plaintext fallback forbidden)",
    ),
    (
        "write_all",
        "byte-stream write (plaintext fallback forbidden)",
    ),
    // Must connect strictly via validated `Connection::new_address`, never autolaunching session APIs.
    (
        "Connection::new_session",
        "autolaunching D-Bus session helper",
    ),
    ("Connection::new_system", "system bus connection"),
    ("BusType::Session", "autolaunching D-Bus session channel"),
    ("BusType::System", "system bus channel"),
    ("Channel::get_private", "autolaunching private bus channel"),
    // Must fail closed on locked keyrings without triggering interactive GUI unlock.
    ("\"Unlock\"", "interactive Secret Service Unlock call"),
    // Disallowed non-local D-Bus transport strings.
    ("\"tcp:", "TCP D-Bus transport"),
    ("\"nonce-tcp:", "nonce-TCP D-Bus transport"),
    ("\"unixexec:", "process-spawning D-Bus transport"),
    ("\"autolaunch:", "autolaunch D-Bus transport"),
    ("dbus-launch", "dbus-launch subprocess"),
    ("secret-tool", "secret-tool CLI"),
    // Raw FFI / native link attributes.
    ("extern \"C\"", "raw C FFI block"),
    ("extern \"C-unwind\"", "raw C-unwind FFI block"),
    ("extern \"system\"", "raw system FFI block"),
    ("#[link(", "raw native link attribute"),
    // Secret-leaking printing / debug macros.
    ("println!", "stdout logging macro"),
    ("eprintln!", "stderr logging macro"),
    ("print!", "stdout printing macro"),
    ("eprint!", "stderr printing macro"),
    ("dbg!", "debug printing macro"),
];

fn collect_rs_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<PathBuf> = fs::read_dir(dir)
        .expect("read src dir")
        .map(|e| e.expect("dir entry").path())
        .collect();
    entries.sort();
    for path in entries {
        if path.is_dir() {
            collect_rs_files(&path, out);
        } else if path.extension().and_then(|s| s.to_str()) == Some("rs") {
            out.push(path);
        }
    }
}

fn strip_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        if (bytes[i] == b'r' || (bytes[i] == b'b' && i + 1 < len && bytes[i + 1] == b'r'))
            && is_raw_string_start(bytes, i)
        {
            let start = i;
            if bytes[i] == b'b' {
                i += 1;
            }
            i += 1;
            let mut hashes = 0usize;
            while i < len && bytes[i] == b'#' {
                hashes += 1;
                i += 1;
            }
            i += 1;
            while i < len {
                if bytes[i] == b'"' {
                    let mut h = 0usize;
                    while h < hashes && i + 1 + h < len && bytes[i + 1 + h] == b'#' {
                        h += 1;
                    }
                    if h == hashes {
                        i += 1 + hashes;
                        break;
                    }
                }
                i += 1;
            }
            out.push_str(&src[start..i]);
            continue;
        }

        if bytes[i] == b'\''
            && let Some(end) = char_literal_end(bytes, i)
        {
            out.push_str(&src[i..end]);
            i = end;
            continue;
        }

        if bytes[i] == b'"' {
            let start = i;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' && i + 1 < len {
                    i += 2;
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

        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }

        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            i += 2;
            let mut depth = 1usize;
            while i < len && depth > 0 {
                if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
                    depth += 1;
                    i += 2;
                } else if bytes[i] == b'*' && i + 1 < len && bytes[i + 1] == b'/' {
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

fn char_literal_end(bytes: &[u8], start: usize) -> Option<usize> {
    let len = bytes.len();
    if start + 2 >= len || bytes[start] != b'\'' {
        return None;
    }
    if bytes[start + 1] == b'\\' {
        if start + 3 >= len {
            return None;
        }
        let mut j = start + 3;
        while j < len && j < start + 14 {
            if bytes[j] == b'\'' {
                return Some(j + 1);
            }
            if bytes[j] == b'\n' {
                return None;
            }
            j += 1;
        }
        return None;
    }
    let rest = std::str::from_utf8(&bytes[start + 1..]).ok()?;
    let ch = rest.chars().next()?;
    let close = start + 1 + ch.len_utf8();
    if close < len && bytes[close] == b'\'' {
        Some(close + 1)
    } else {
        None
    }
}

fn is_raw_string_start(bytes: &[u8], idx: usize) -> bool {
    if idx > 0 && is_ident_char(bytes[idx - 1]) {
        return false;
    }
    let mut i = idx;
    if bytes[i] == b'b' {
        i += 1;
    }
    if i >= bytes.len() || bytes[i] != b'r' {
        return false;
    }
    i += 1;
    while i < bytes.len() && bytes[i] == b'#' {
        i += 1;
    }
    i < bytes.len() && bytes[i] == b'"'
}

fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn contains_prefix_token(haystack: &str, token: &str) -> bool {
    let bytes = haystack.as_bytes();
    let mut start = 0;
    while let Some(rel) = haystack[start..].find(token) {
        let pos = start + rel;
        let left_ok = pos == 0 || !is_ident_char(bytes[pos - 1]);
        if left_ok {
            return true;
        }
        start = pos + 1;
    }
    false
}

fn collapse_path_spaces(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut chars = src.chars().peekable();
    while let Some(c) = chars.next() {
        if c == ':' && chars.peek() == Some(&':') {
            while out.ends_with([' ', '\t']) {
                out.pop();
            }
            out.push_str("::");
            chars.next();
            while matches!(chars.peek(), Some(' ' | '\t')) {
                chars.next();
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn scan_source(label: &str, source: &str) -> Vec<String> {
    let stripped = strip_comments(source);
    let normalized = collapse_path_spaces(&stripped);
    let mut hits = Vec::new();

    for &(token, reason) in FORBIDDEN_PREFIX_TOKENS {
        if contains_prefix_token(&normalized, token) {
            hits.push(format!("{label}: forbidden token `{token}` ({reason})"));
        }
    }
    for &(needle, reason) in FORBIDDEN_SUBSTRINGS {
        if normalized.contains(needle) {
            hits.push(format!("{label}: forbidden pattern `{needle}` ({reason})"));
        }
    }

    hits
}

fn audit_cargo_toml(toml_text: &str) -> Vec<String> {
    let mut errors = Vec::new();
    let mut section = String::new();
    let mut saw_workspace = false;
    let mut saw_edition_2024 = false;
    let mut saw_rust_1_88 = false;
    let mut saw_mit = false;
    let mut saw_publish_false = false;
    let mut saw_zeroize_exact = false;
    let mut saw_dbus_exact = false;
    let mut saw_libc_exact = false;

    for (line_no, raw_line) in toml_text.lines().enumerate() {
        let line = raw_line.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line.to_string();
            if section == "[workspace]" {
                saw_workspace = true;
            } else if section.contains("dev-dependencies") || section.contains("build-dependencies")
            {
                errors.push(format!(
                    "Cargo.toml:{}: disallowed dependency section {section}",
                    line_no + 1
                ));
            } else if section != "[package]"
                && section != "[dependencies]"
                && section != "[target.'cfg(target_os = \"linux\")'.dependencies]"
            {
                errors.push(format!(
                    "Cargo.toml:{}: unexpected Cargo.toml section {section}",
                    line_no + 1
                ));
            }
            continue;
        }

        match section.as_str() {
            "[package]" => {
                if line == r#"edition = "2024""# {
                    saw_edition_2024 = true;
                } else if line == r#"rust-version = "1.88""# {
                    saw_rust_1_88 = true;
                } else if line == r#"license = "MIT""# {
                    saw_mit = true;
                } else if line == "publish = false" {
                    saw_publish_false = true;
                }
            }
            "[dependencies]" => {
                if let Some((key, val)) = line.split_once('=') {
                    let key = key.trim();
                    let val = val.trim();
                    if key != "zeroize" {
                        errors.push(format!(
                            "Cargo.toml:{}: disallowed dependency `{key}`",
                            line_no + 1
                        ));
                    } else if val.contains(r#"version = "=1.9.2""#) || val == r#""=1.9.2""# {
                        saw_zeroize_exact = true;
                    } else {
                        errors.push(format!(
                            "Cargo.toml:{}: zeroize must be pinned exactly to =1.9.2",
                            line_no + 1
                        ));
                    }
                }
            }
            "[target.'cfg(target_os = \"linux\")'.dependencies]" => {
                if let Some((key, val)) = line.split_once('=') {
                    let key = key.trim();
                    let val = val.trim();
                    match key {
                        "dbus" => {
                            if val.contains(r#"version = "=0.9.12""#) || val == r#""=0.9.12""# {
                                saw_dbus_exact = true;
                            } else {
                                errors.push(format!(
                                    "Cargo.toml:{}: dbus must be pinned exactly to =0.9.12",
                                    line_no + 1
                                ));
                            }
                        }
                        "libc" => {
                            if val.contains(r#"version = "=0.2.191""#) || val == r#""=0.2.191""# {
                                saw_libc_exact = true;
                            } else {
                                errors.push(format!(
                                    "Cargo.toml:{}: libc must be pinned exactly to =0.2.191",
                                    line_no + 1
                                ));
                            }
                        }
                        _ => errors.push(format!(
                            "Cargo.toml:{}: disallowed Linux dependency `{key}`",
                            line_no + 1
                        )),
                    }
                }
            }
            _ => {}
        }
    }

    if !saw_workspace {
        errors.push("Cargo.toml must declare [workspace]".into());
    }
    if !saw_edition_2024 {
        errors.push("Cargo.toml must set edition = \"2024\"".into());
    }
    if !saw_rust_1_88 {
        errors.push("Cargo.toml must set rust-version = \"1.88\"".into());
    }
    if !saw_mit {
        errors.push("Cargo.toml must set license = \"MIT\"".into());
    }
    if !saw_publish_false {
        errors.push("Cargo.toml must set publish = false".into());
    }
    if !saw_zeroize_exact {
        errors.push("Cargo.toml must pin zeroize = \"=1.9.2\"".into());
    }
    if !saw_dbus_exact {
        errors.push("Cargo.toml must pin dbus = \"=0.9.12\"".into());
    }
    if !saw_libc_exact {
        errors.push("Cargo.toml must pin libc = \"=0.2.191\"".into());
    }

    errors
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct LockedPackage {
    name: String,
    version: String,
    source: Option<String>,
    checksum: Option<String>,
}

fn parse_cargo_lock(text: &str) -> Vec<LockedPackage> {
    let mut out = Vec::new();
    let mut cur: Option<LockedPackage> = None;
    for raw in text.lines() {
        let line = raw.trim();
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
        let Some(pkg) = cur.as_mut() else {
            continue;
        };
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
        .filter(|pkg| pkg.name != "linux-secrets" || pkg.source.is_some())
        .filter(|pkg| !app_pkgs.contains(pkg))
        .collect()
}

#[test]
fn crate_sources_pass_security_audit() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let src_dir = manifest_dir.join("src");
    let mut files = Vec::new();
    collect_rs_files(&src_dir, &mut files);
    assert!(!files.is_empty(), "expected Rust source files under src/");

    let mut findings = Vec::new();
    for path in files {
        let rel = path
            .strip_prefix(manifest_dir)
            .unwrap_or(&path)
            .display()
            .to_string();
        let contents = fs::read_to_string(&path).expect("read source file");
        findings.extend(scan_source(&rel, &contents));
    }
    assert!(
        findings.is_empty(),
        "source audit failed:\n{}",
        findings.join("\n")
    );
}

#[test]
fn store_error_carries_zero_payload_bytes() {
    assert_eq!(std::mem::size_of::<StoreError>(), 1);
}

#[test]
fn cargo_toml_allows_only_pinned_dbus_libc_and_zeroize() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let toml_text = fs::read_to_string(manifest_dir.join("Cargo.toml")).expect("read Cargo.toml");
    let errors = audit_cargo_toml(&toml_text);
    assert!(
        errors.is_empty(),
        "Cargo.toml audit failed:\n{}",
        errors.join("\n")
    );
}

#[test]
fn cargo_lock_holds_only_exact_allowed_crates_from_desktop_app_lockfile() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let own_lock = fs::read_to_string(manifest_dir.join("Cargo.lock"))
        .expect("crates/linux-secrets/Cargo.lock must exist");
    let app_lock = fs::read_to_string(manifest_dir.join("..").join("..").join("Cargo.lock"))
        .expect("apps/desktop/src-tauri/Cargo.lock must exist");

    let own_pkgs = parse_cargo_lock(&own_lock);
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "linux-secrets" && p.source.is_none()),
        "linux-secrets must appear in Cargo.lock"
    );
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "dbus" && p.version == "0.9.12"),
        "dbus 0.9.12 must appear in Cargo.lock"
    );
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "libc" && p.version == "0.2.191"),
        "libc 0.2.191 must appear in Cargo.lock"
    );
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "zeroize" && p.version == "1.9.2"),
        "zeroize 1.9.2 must appear in Cargo.lock"
    );

    let allowed_names = [
        "linux-secrets",
        "dbus",
        "libc",
        "libdbus-sys",
        "pkg-config",
        "windows-link",
        "windows-sys",
        "zeroize",
    ];
    for pkg in &own_pkgs {
        assert!(
            allowed_names.contains(&pkg.name.as_str()),
            "unexpected crate in linux-secrets/Cargo.lock: {pkg:?}"
        );
    }

    let extras = lockfile_extras(&own_lock, &app_lock);
    assert!(
        extras.is_empty(),
        "linux-secrets/Cargo.lock drifts from apps/desktop/src-tauri/Cargo.lock: {extras:?}"
    );
}

#[test]
fn source_audit_scanner_catches_every_forbidden_category() {
    let samples = [
        ("use std::net::TcpStream;", "std::net"),
        ("use std :: net :: TcpStream;", "std::net"),
        (
            "let _ = std::process::Command::new(\"sh\");",
            "std::process",
        ),
        (
            "let _ = std::fs::write(\"/tmp/plain\", secret);",
            "fs::write",
        ),
        (
            "let _ = std::fs::File::create(\"/tmp/plain\");",
            "File::create",
        ),
        ("let _ = std::fs::OpenOptions::new();", "OpenOptions"),
        (
            "let _ = Connection::new_session();",
            "Connection::new_session",
        ),
        ("let _ = BusType::Session;", "BusType::Session"),
        ("let _ = Channel::get_private(bus);", "Channel::get_private"),
        ("proxy.method_call(IFACE, \"Unlock\", ());", "\"Unlock\""),
        ("let a = \"tcp:host=127.0.0.1,port=1\";", "\"tcp:"),
        ("let a = \"unixexec:path=/bin/sh\";", "\"unixexec:"),
        ("let a = \"autolaunch:\";", "\"autolaunch:"),
        ("extern \"C\" { fn foo(); }", "extern \"C\""),
        ("println!(\"{secret}\");", "println!"),
        ("dbg!(&secret);", "dbg!"),
    ];
    for (snippet, expected) in samples {
        let hits = scan_source("sample.rs", snippet);
        assert!(
            hits.iter().any(|h| h.contains(expected)),
            "scanner missed `{expected}` in `{snippet}`; got {hits:?}"
        );
    }

    // Extra dependency in Cargo.toml is caught.
    let bad_toml = r#"
[workspace]
[package]
name = "linux-secrets"
version = "0.1.0"
edition = "2024"
rust-version = "1.88"
license = "MIT"
publish = false

[dependencies]
zeroize = "=1.9.2"
reqwest = "0.12"

[target.'cfg(target_os = "linux")'.dependencies]
dbus = "=0.9.12"
libc = "=0.2.191"
"#;
    let toml_errs = audit_cargo_toml(bad_toml);
    assert!(toml_errs.iter().any(|e| e.contains("reqwest")));

    // Lockfile version or checksum drift is caught.
    let app = r#"
[[package]]
name = "zeroize"
version = "1.9.2"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "aaaa"
"#;
    let good = r#"
[[package]]
name = "linux-secrets"
version = "0.1.0"

[[package]]
name = "zeroize"
version = "1.9.2"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "aaaa"
"#;
    assert!(lockfile_extras(good, app).is_empty());
    let wrong_ver = good.replace("1.9.2", "1.9.3");
    assert_eq!(lockfile_extras(&wrong_ver, app).len(), 1);
    let wrong_sum = good.replace("aaaa", "bbbb");
    assert_eq!(lockfile_extras(&wrong_sum, app).len(), 1);
}
