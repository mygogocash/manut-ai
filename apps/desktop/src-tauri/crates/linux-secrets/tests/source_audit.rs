//! Source-level, manifest, lockfile, and positive security-invariant audit for
//! `linux-secrets`.
//!
//! Runs on every platform (Linux, macOS, and Windows) and fails if:
//! - any source file under `src/` references networking, process execution,
//!   disk writes / file-creation escape hatches (plaintext fallback), dangerous
//!   `libc` file/net/exec syscalls, interactive Secret Service `Unlock`,
//!   autolaunching D-Bus session/system/starter APIs, disallowed D-Bus
//!   transports, raw dynamic loading / FFI, or stdout/stderr/dbg logging;
//! - any `unsafe` block appears outside `src/linux.rs` or outside the exact two
//!   audited POSIX calls (`libc::geteuid()` and `libc::getsockopt(..., SO_PEERCRED, ...)`);
//! - `src/linux.rs` drops any positive security invariant (`Channel::open_private`,
//!   `SO_PEERCRED`, `GetNameOwner`, `GetConnectionUnixUser`, `DBUS_TIMEOUT`, or
//!   zero-copy `&[u8]` `GetSecret` decoding);
//! - `Cargo.toml` declares `build`/`links`, any dev/build dependency, any crate
//!   besides `zeroize`, `dbus`, and `libc`, or any non-exact feature set (such as
//!   `dbus`'s `no-string-validation` or `vendored`);
//! - `Cargo.lock` contains any crate, version, source, or checksum outside the
//!   exact allowed set or missing from `apps/desktop/src-tauri/Cargo.lock`;
//! - `StoreError` carries any payload bytes (`size_of::<StoreError>() > 1`).

use std::fs;
use std::path::{Path, PathBuf};

use linux_secrets::StoreError;

/// Forbidden identifier prefixes (left word boundary matched).
const FORBIDDEN_PREFIX_TOKENS: &[(&str, &str)] = &[
    // Networking & DNS
    ("TcpStream", "TCP networking"),
    ("TcpListener", "TCP listener"),
    ("UdpSocket", "UDP networking"),
    ("UnixStream", "raw Unix socket networking"),
    ("UnixListener", "raw Unix socket listener"),
    ("UnixDatagram", "raw Unix datagram socket"),
    ("ToSocketAddrs", "DNS/socket resolution"),
    ("SocketAddr", "socket address"),
    ("IpAddr", "IP address"),
    ("getaddrinfo", "DNS lookup"),
    ("reqwest", "HTTP client"),
    ("ureq", "HTTP client"),
    // Process creation
    ("posix_spawn", "POSIX process creation"),
    ("execve", "POSIX exec"),
    ("execvp", "POSIX exec"),
    ("execl", "POSIX exec"),
    ("execv", "POSIX exec"),
    ("fexecve", "POSIX exec"),
    ("memfd_create", "anonymous memory fd creation"),
    // Dynamic loading
    ("dlopen", "dynamic library loading"),
    ("dlsym", "dynamic symbol lookup"),
];

/// Forbidden exact patterns in comment-stripped, whitespace-normalized `src/`.
const FORBIDDEN_SUBSTRINGS: &[(&str, &str)] = &[
    ("std::net", "Rust standard library networking"),
    ("std::os::unix::net", "Rust standard library Unix sockets"),
    ("std::process", "Rust standard library process module"),
    ("Command::new", "process execution via Command"),
    // Zero plaintext fallback on disk: `src/` must never create, modify, or link files.
    (
        "fs::write",
        "filesystem write (plaintext fallback forbidden)",
    ),
    (
        "File::create",
        "file creation (plaintext fallback forbidden)",
    ),
    (
        "File::options",
        "file open options (plaintext fallback forbidden)",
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
    (
        "write_fmt",
        "formatted byte-stream write (plaintext fallback forbidden)",
    ),
    ("fs::copy", "filesystem copy (disk mutation forbidden)"),
    ("fs::rename", "filesystem rename (disk mutation forbidden)"),
    (
        "fs::hard_link",
        "filesystem hard link (disk mutation forbidden)",
    ),
    ("fs::symlink(", "symlink creation (disk mutation forbidden)"),
    (
        "fs::soft_link",
        "symlink creation (disk mutation forbidden)",
    ),
    (
        "unix::fs::symlink",
        "symlink creation (disk mutation forbidden)",
    ),
    // Dangerous libc file/net/exec syscalls (`libc` is strictly limited to geteuid & SO_PEERCRED).
    ("libc::open", "libc file open"),
    ("libc::openat", "libc file openat"),
    ("libc::creat", "libc file create"),
    ("libc::write", "libc raw write"),
    ("libc::pwrite", "libc raw pwrite"),
    ("libc::fopen", "libc fopen"),
    ("libc::unlink", "libc unlink"),
    ("libc::rename", "libc rename"),
    ("libc::symlink", "libc symlink"),
    ("libc::socket", "libc socket creation"),
    ("libc::connect", "libc raw connect"),
    ("libc::system", "libc shell execution"),
    ("libc::popen", "libc popen execution"),
    ("libc::fork", "libc fork"),
    // Must connect strictly via validated `Channel::open_private` + `SO_PEERCRED`.
    ("::new_session", "autolaunching D-Bus session helper"),
    ("::new_system", "system bus connection"),
    ("::get_private", "autolaunching private bus channel"),
    ("BusType::Session", "autolaunching D-Bus session channel"),
    ("BusType::System", "system bus channel"),
    ("BusType::Starter", "starter bus channel"),
    ("dbus::ffidisp", "legacy D-Bus ffidisp module"),
    ("dbus::nonblock", "nonblock D-Bus module"),
    ("libdbus_sys", "direct raw libdbus-sys FFI"),
    ("dbus_bus_get", "raw libdbus autolaunch call"),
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
    ("extern \"system-unwind\"", "raw system-unwind FFI block"),
    ("#[link(", "raw native link attribute"),
    // Secret-leaking printing / stdio macros and handles.
    ("println!", "stdout logging macro"),
    ("eprintln!", "stderr logging macro"),
    ("print!", "stdout printing macro"),
    ("eprint!", "stderr printing macro"),
    ("dbg!", "debug printing macro"),
    ("io::stdout", "direct stdout handle"),
    ("io::stderr", "direct stderr handle"),
];

/// Positive invariants that MUST remain present in `src/linux.rs`.
const REQUIRED_LINUX_TOKENS: &[(&str, &str)] = &[
    (
        "Channel::open_private",
        "must open private Channel before Hello",
    ),
    (
        "libc::SO_PEERCRED",
        "must verify kernel SO_PEERCRED before Hello",
    ),
    (
        "\"GetNameOwner\"",
        "must pin unique bus owner of org.freedesktop.secrets",
    ),
    (
        "\"GetConnectionUnixUser\"",
        "must verify Secret Service daemon UID matches current_euid",
    ),
    (
        "DBUS_TIMEOUT",
        "must enforce bounded timeout on Hello and Secret Service RPCs",
    ),
    (
        "let value: &[u8] = st.get()",
        "must decode GetSecret zero-copy into &[u8] before exact-capacity Zeroizing copy",
    ),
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

/// Strips `//` and nested `/* ... */` comments while preserving string, byte,
/// and Rust 2024 raw C-string (`cr"..."` / `cr#"..."#`) literals accurately.
fn strip_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        if is_raw_string_start(bytes, i) {
            let start = i;
            if bytes[i] == b'b' || bytes[i] == b'c' {
                i += 1;
            }
            i += 1; // 'r'
            let mut hashes = 0usize;
            while i < len && bytes[i] == b'#' {
                hashes += 1;
                i += 1;
            }
            i += 1; // opening '"'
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

/// Recognizes `r"..."`, `r#"..."#`, `br"..."`, `br#"..."#`, `cr"..."`, and `cr#"..."#`.
fn is_raw_string_start(bytes: &[u8], idx: usize) -> bool {
    if idx >= bytes.len() {
        return false;
    }
    if idx > 0 && is_ident_char(bytes[idx - 1]) {
        return false;
    }
    let mut i = idx;
    if bytes[i] == b'b' || bytes[i] == b'c' {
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

/// Collapses all ASCII whitespace (spaces, tabs, and newlines) around `::` so
/// multiline path-splitting tricks cannot bypass pattern checks.
fn collapse_path_spaces(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let mut chars = src.chars().peekable();
    while let Some(c) = chars.next() {
        if c == ':' && chars.peek() == Some(&':') {
            while out.ends_with(|ch: char| ch.is_ascii_whitespace()) {
                out.pop();
            }
            out.push_str("::");
            chars.next();
            while matches!(chars.peek(), Some(ch) if ch.is_ascii_whitespace()) {
                chars.next();
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Positively audits every `unsafe` token in comment-stripped source:
/// only `src/linux.rs` may use `unsafe`, and every `unsafe { ... }` block must
/// be strictly one of the two audited POSIX calls (`libc::geteuid()` or
/// `libc::getsockopt(..., libc::SO_PEERCRED, ...)`).
fn audit_unsafe_blocks(label: &str, normalized: &str) -> Vec<String> {
    let mut hits = Vec::new();
    let bytes = normalized.as_bytes();
    let mut search = 0;

    while let Some(rel) = normalized[search..].find("unsafe") {
        let pos = search + rel;
        let left_ok = pos == 0 || !is_ident_char(bytes[pos - 1]);
        let after = pos + "unsafe".len();
        let right_ok = after >= bytes.len() || !is_ident_char(bytes[after]);
        search = after;
        if !left_ok || !right_ok {
            continue;
        }

        if label != "src/linux.rs" {
            hits.push(format!("{label}: disallowed `unsafe` outside src/linux.rs"));
            continue;
        }

        let mut cursor = after;
        while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
            cursor += 1;
        }
        if cursor >= bytes.len() || bytes[cursor] != b'{' {
            hits.push(format!(
                "{label}: disallowed non-block `unsafe` (unsafe fn/impl/trait forbidden)"
            ));
            continue;
        }

        let body_start = cursor + 1;
        let mut depth = 1usize;
        let mut i = body_start;
        while i < bytes.len() && depth > 0 {
            match bytes[i] {
                b'{' => depth += 1,
                b'}' => depth -= 1,
                _ => {}
            }
            i += 1;
        }
        if depth != 0 {
            hits.push(format!("{label}: unterminated `unsafe` block"));
            continue;
        }
        let body = normalized[body_start..i - 1].trim();
        let is_geteuid = body == "libc::geteuid()";
        let is_peercred = body.starts_with("libc::getsockopt(")
            && body.contains("libc::SOL_SOCKET")
            && body.contains("libc::SO_PEERCRED")
            && !body.contains(';');
        if !is_geteuid && !is_peercred {
            hits.push(format!(
                "{label}: unexpected `unsafe` block body `{body}` (only geteuid and SO_PEERCRED allowed)"
            ));
        }
    }

    hits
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
    hits.extend(audit_unsafe_blocks(label, &normalized));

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

    const EXPECTED_ZEROIZE: &str =
        r#"{ version = "=1.9.2", default-features = false, features = ["alloc"] }"#;
    const EXPECTED_DBUS: &str = r#"{ version = "=0.9.12", default-features = false }"#;
    const EXPECTED_LIBC: &str = r#"{ version = "=0.2.191", default-features = false }"#;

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
                if let Some((key, _)) = line.split_once('=') {
                    let key = key.trim();
                    if key == "build" || key == "links" {
                        errors.push(format!(
                            "Cargo.toml:{}: disallowed [package] key `{key}`",
                            line_no + 1
                        ));
                    }
                }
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
                    } else if val == EXPECTED_ZEROIZE {
                        saw_zeroize_exact = true;
                    } else {
                        errors.push(format!(
                            "Cargo.toml:{}: zeroize must match exact spec `{EXPECTED_ZEROIZE}`, got `{val}`",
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
                            if val == EXPECTED_DBUS {
                                saw_dbus_exact = true;
                            } else {
                                errors.push(format!(
                                    "Cargo.toml:{}: dbus must match exact spec `{EXPECTED_DBUS}`, got `{val}`",
                                    line_no + 1
                                ));
                            }
                        }
                        "libc" => {
                            if val == EXPECTED_LIBC {
                                saw_libc_exact = true;
                            } else {
                                errors.push(format!(
                                    "Cargo.toml:{}: libc must match exact spec `{EXPECTED_LIBC}`, got `{val}`",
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
        errors.push("Cargo.toml must pin exact zeroize spec".into());
    }
    if !saw_dbus_exact {
        errors.push("Cargo.toml must pin exact dbus spec".into());
    }
    if !saw_libc_exact {
        errors.push("Cargo.toml must pin exact libc spec".into());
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
fn crate_sources_pass_security_audit_and_positive_invariants() {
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
            .to_string()
            .replace('\\', "/");
        let contents = fs::read_to_string(&path).expect("read source file");
        findings.extend(scan_source(&rel, &contents));

        if rel == "src/linux.rs" {
            let stripped = collapse_path_spaces(&strip_comments(&contents));
            for &(needle, reason) in REQUIRED_LINUX_TOKENS {
                if !stripped.contains(needle) {
                    findings.push(format!(
                        "{rel}: missing required security invariant `{needle}` ({reason})"
                    ));
                }
            }
        }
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
    assert!(
        !manifest_dir.join("build.rs").exists(),
        "crates/linux-secrets/build.rs is forbidden"
    );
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
        ("src/sample.rs", "use std::net::TcpStream;", "std::net"),
        ("src/sample.rs", "use std :: net :: TcpStream;", "std::net"),
        (
            "src/sample.rs",
            "let _ = std::os::unix::net::UnixStream::connect(\"/tmp/a\");",
            "std::os::unix::net",
        ),
        (
            "src/sample.rs",
            "let _ = std::process::Command::new(\"sh\");",
            "std::process",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::write(\"/tmp/plain\", secret);",
            "fs::write",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::File::create(\"/tmp/plain\");",
            "File::create",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::File::options().write(true);",
            "File::options",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::OpenOptions::new();",
            "OpenOptions",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::copy(\"a\", \"b\");",
            "fs::copy",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::rename(\"a\", \"b\");",
            "fs::rename",
        ),
        (
            "src/sample.rs",
            "let _ = std::os::unix::fs::symlink(\"a\", \"b\");",
            "unix::fs::symlink",
        ),
        (
            "src/sample.rs",
            "let _ = std::fs::hard_link(\"a\", \"b\");",
            "fs::hard_link",
        ),
        ("src/sample.rs", "let _ = libc::open(p, 0);", "libc::open"),
        (
            "src/sample.rs",
            "let _ = libc::socket(1, 1, 0);",
            "libc::socket",
        ),
        (
            "src/sample.rs",
            "let _ = getaddrinfo(a, b, c, d);",
            "getaddrinfo",
        ),
        (
            "src/sample.rs",
            "let _ = Connection\n::new_session();",
            "::new_session",
        ),
        (
            "src/sample.rs",
            "let _ = LocalConnection::new_session();",
            "::new_session",
        ),
        (
            "src/sample.rs",
            "let _ = BusType::Starter;",
            "BusType::Starter",
        ),
        (
            "src/sample.rs",
            "use dbus::ffidisp::Connection;",
            "dbus::ffidisp",
        ),
        (
            "src/sample.rs",
            "let _ = Channel::get_private(bus);",
            "::get_private",
        ),
        (
            "src/sample.rs",
            "proxy.method_call(IFACE, \"Unlock\", ());",
            "\"Unlock\"",
        ),
        (
            "src/sample.rs",
            "let s = cr#\"a\\\"/*b\"#; let _ = std::fs::write(\"x\", b\"y\");",
            "fs::write",
        ),
        (
            "src/sample.rs",
            "let a = \"tcp:host=127.0.0.1,port=1\";",
            "\"tcp:",
        ),
        (
            "src/sample.rs",
            "let a = \"unixexec:path=/bin/sh\";",
            "\"unixexec:",
        ),
        ("src/sample.rs", "let a = \"autolaunch:\";", "\"autolaunch:"),
        (
            "src/sample.rs",
            "extern \"C\" { fn foo(); }",
            "extern \"C\"",
        ),
        (
            "src/sample.rs",
            "extern \"system-unwind\" { fn foo(); }",
            "extern \"system-unwind\"",
        ),
        ("src/sample.rs", "println!(\"{secret}\");", "println!"),
        ("src/sample.rs", "dbg!(&secret);", "dbg!"),
        (
            "src/sample.rs",
            "let _ = unsafe { libc::geteuid() };",
            "outside src/linux.rs",
        ),
        (
            "src/linux.rs",
            "let _ = unsafe { std::ptr::read(p) };",
            "unexpected `unsafe` block",
        ),
    ];
    for (file_label, snippet, expected) in samples {
        let hits = scan_source(file_label, snippet);
        assert!(
            hits.iter().any(|h| h.contains(expected)),
            "scanner missed `{expected}` in `{snippet}`; got {hits:?}"
        );
    }

    // Allowed `unsafe` blocks in `src/linux.rs` pass.
    let valid_linux = r#"
fn f(fd: i32) {
    let _ = unsafe { libc::geteuid() };
    let _ = unsafe { libc::getsockopt(fd, libc::SOL_SOCKET, libc::SO_PEERCRED, p, &mut len) };
}
"#;
    assert!(scan_source("src/linux.rs", valid_linux).is_empty());

    // Extra dependency, build script, or disallowed dbus feature in Cargo.toml is caught.
    let bad_toml = r#"
[workspace]
[package]
name = "linux-secrets"
version = "0.1.0"
edition = "2024"
rust-version = "1.88"
license = "MIT"
publish = false
build = "evil.rs"

[dependencies]
zeroize = { version = "=1.9.2", default-features = false, features = ["alloc"] }
reqwest = "0.12"

[target.'cfg(target_os = "linux")'.dependencies]
dbus = { version = "=0.9.12", default-features = false, features = ["no-string-validation"] }
libc = { version = "=0.2.191", default-features = false }
"#;
    let toml_errs = audit_cargo_toml(bad_toml);
    assert!(toml_errs.iter().any(|e| e.contains("build")));
    assert!(toml_errs.iter().any(|e| e.contains("reqwest")));
    assert!(toml_errs.iter().any(|e| e.contains("no-string-validation")));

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
