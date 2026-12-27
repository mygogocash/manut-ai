//! Source-level, manifest, and lockfile security audit for `win-secrets`.
//!
//! Runs on every platform (Windows, macOS, and Linux) and fails if:
//! - any source file under `src/` references networking, process execution, the
//!   Windows registry, the DPAPI local-machine flag, Windows Credential Manager,
//!   raw FFI / dynamic library loading, or unsafe logging/printing of secrets;
//! - `Cargo.toml` declares any crate besides `windows-sys` `=0.61.2` and
//!   `zeroize` `=1.9.2`, any dev/build dependency, or any disallowed
//!   `windows-sys` feature;
//! - `Cargo.lock` contains any crate, version, source, or checksum outside
//!   `win-secrets`, `windows-sys` `0.61.2`, `windows-link` `0.2.1`, and
//!   `zeroize` `1.9.2`, or any external entry missing from
//!   `apps/desktop/src-tauri/Cargo.lock`.

use std::fs;
use std::path::{Path, PathBuf};

/// Exact allowlist of `windows-sys` features permitted in `Cargo.toml`.
const ALLOWED_WINDOWS_SYS_FEATURES: &[&str] = &[
    "Win32_Foundation",
    "Win32_Security",
    "Win32_Security_Authorization",
    "Win32_Security_Cryptography",
    "Win32_Storage_FileSystem",
    "Win32_System_IO",
    "Win32_System_SystemServices",
    "Win32_System_Threading",
];

/// Forbidden identifier prefixes (left word boundary matched, so Win32 `A`/`W`/`Ex`
/// suffixes are caught automatically).
const FORBIDDEN_PREFIX_TOKENS: &[(&str, &str)] = &[
    // Networking (Rust std and Win32)
    ("TcpStream", "TCP networking"),
    ("TcpListener", "TCP listener"),
    ("UdpSocket", "UDP networking"),
    ("ToSocketAddrs", "DNS/socket resolution"),
    ("SocketAddr", "socket address"),
    ("IpAddr", "IP address"),
    ("Win32_Networking", "Win32 networking feature"),
    (
        "Win32_NetworkManagement",
        "Win32 network management feature",
    ),
    ("WinHttp", "WinHTTP client"),
    ("WinInet", "WinINet client"),
    ("InternetOpen", "WinINet networking"),
    ("HttpOpenRequest", "WinINet HTTP request"),
    ("WSAStartup", "Winsock initialization"),
    ("WSASocket", "Winsock socket"),
    ("getaddrinfo", "DNS lookup"),
    ("GetAddrInfo", "Win32 DNS lookup"),
    // Process start (Rust std, Win32, POSIX)
    ("CreateProcess", "Win32 process creation"),
    ("ShellExecute", "Win32 shell execution"),
    ("WinExec", "Win32 process execution"),
    ("NtCreateProcess", "NT process creation"),
    ("RtlCreateUserProcess", "NT process creation"),
    ("posix_spawn", "POSIX process creation"),
    ("execve", "POSIX exec"),
    // Registry
    ("Win32_System_Registry", "Win32 registry feature"),
    ("RegOpenKey", "Win32 registry access"),
    ("RegCreateKey", "Win32 registry write"),
    ("RegSetValue", "Win32 registry write"),
    ("RegSetKeyValue", "Win32 registry write"),
    ("RegQueryValue", "Win32 registry read"),
    ("RegGetValue", "Win32 registry read"),
    ("RegDeleteKey", "Win32 registry delete"),
    ("RegDeleteValue", "Win32 registry delete"),
    ("RegEnumKey", "Win32 registry enum"),
    ("RegEnumValue", "Win32 registry enum"),
    ("HKEY_", "Win32 registry root handle"),
    // DPAPI local-machine flag (must always be per-user)
    ("CRYPTPROTECT_LOCAL_MACHINE", "DPAPI local-machine flag"),
    // Windows Credential Manager (explicitly not used: 2,560-byte cap)
    (
        "Win32_Security_Credentials",
        "Win32 Credential Manager feature",
    ),
    ("CredWrite", "Win32 Credential Manager write"),
    ("CredRead", "Win32 Credential Manager read"),
    ("CredDelete", "Win32 Credential Manager delete"),
    // Dynamic loading / raw FFI evasion
    ("LoadLibrary", "dynamic library loading"),
    ("GetProcAddress", "dynamic symbol lookup"),
    ("GetModuleHandle", "dynamic module lookup"),
];

/// Forbidden exact path/expression substrings in stripped code.
const FORBIDDEN_SUBSTRINGS: &[(&str, &str)] = &[
    ("std::net", "Rust standard library networking"),
    ("std::process", "Rust standard library process module"),
    ("Command::new", "process execution via Command"),
    ("extern \"C\"", "raw C FFI block"),
    ("extern \"C-unwind\"", "raw C-unwind FFI block"),
    ("extern \"system\"", "raw system FFI block"),
    ("extern \"system-unwind\"", "raw system-unwind FFI block"),
    ("extern \"stdcall\"", "raw stdcall FFI block"),
    ("extern \"win64\"", "raw win64 FFI block"),
    ("#[link(", "raw native link attribute"),
    ("println!", "stdout logging macro"),
    ("eprintln!", "stderr logging macro"),
    ("print!", "stdout printing macro"),
    ("eprint!", "stderr printing macro"),
    ("dbg!", "debug printing macro"),
    ("ws2_32", "Winsock DLL reference"),
    ("winhttp", "WinHTTP DLL reference"),
    ("wininet", "WinINet DLL reference"),
    ("urlmon", "URLMon DLL reference"),
    ("dnsapi", "DNS API DLL reference"),
    ("shell32", "Shell32 DLL reference"),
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

/// Strips `//` and nested `/* ... */` comments while preserving string literals
/// and line structure so checks inspect all real code and string contents
/// without false positives on explanatory doc comments.
fn strip_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;

    while i < len {
        // Raw string literal: r"...", r#"..."#, br#"..."#
        if (bytes[i] == b'r' || (bytes[i] == b'b' && i + 1 < len && bytes[i + 1] == b'r'))
            && is_raw_string_start(bytes, i)
        {
            let start = i;
            if bytes[i] == b'b' {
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

        // Byte or char literal (for example `b'"'` or `'"'`), without
        // misinterpreting lifetimes like `'a` or `'static`.
        if bytes[i] == b'\'' {
            if let Some(end) = char_literal_end(bytes, i) {
                out.push_str(&src[i..end]);
                i = end;
                continue;
            }
        }

        // Standard string literal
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

        // Line comment
        if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'/' {
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }

        // Nested block comment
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
        // Escaped char literal: '\n', '\'', '\"', '\x7f', '\u{...}'.
        // Start at `start + 3` so an escaped single quote `'\''` skips the
        // escaped character at `start + 2`.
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
    // Single UTF-8 scalar followed by closing quote (not a lifetime like `'a`).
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

/// Parses every `CryptProtectData(...)` and `CryptUnprotectData(...)` call
/// across newlines and requires its 6th argument (`dwFlags`) to be literally
/// `CRYPTPROTECT_UI_FORBIDDEN`, blocking numeric flags (`0x4`, `4`, `5`),
/// bitwise combinations, or indirect flag variables.
fn audit_dpapi_calls(label: &str, normalized: &str) -> Vec<String> {
    let mut hits = Vec::new();
    let bytes = normalized.as_bytes();
    for fn_name in ["CryptProtectData", "CryptUnprotectData"] {
        let mut search = 0;
        while let Some(rel) = normalized[search..].find(fn_name) {
            let pos = search + rel;
            let left_ok = pos == 0 || !is_ident_char(bytes[pos - 1]);
            let after = pos + fn_name.len();
            let right_ok = after >= bytes.len() || !is_ident_char(bytes[after]);
            search = after;
            if !left_ok || !right_ok {
                continue;
            }
            let mut cursor = after;
            while cursor < bytes.len() && bytes[cursor].is_ascii_whitespace() {
                cursor += 1;
            }
            if cursor >= bytes.len() || bytes[cursor] != b'(' {
                // Import or reference rather than a call expression.
                continue;
            }
            let args_start = cursor + 1;
            let mut depth = 1usize;
            let mut i = args_start;
            let mut args = Vec::new();
            let mut arg_start = args_start;
            while i < bytes.len() && depth > 0 {
                match bytes[i] {
                    b'(' | b'[' | b'{' => depth += 1,
                    b')' | b']' | b'}' => {
                        depth -= 1;
                        if depth == 0 {
                            args.push(normalized[arg_start..i].trim());
                        }
                    }
                    b',' if depth == 1 => {
                        args.push(normalized[arg_start..i].trim());
                        arg_start = i + 1;
                    }
                    _ => {}
                }
                i += 1;
            }
            if depth != 0 || args.len() < 7 {
                hits.push(format!("{label}: malformed {fn_name} call"));
                continue;
            }
            let flags_arg = args[5];
            if flags_arg != "CRYPTPROTECT_UI_FORBIDDEN" {
                hits.push(format!(
                    "{label}: {fn_name} dwFlags must be literally CRYPTPROTECT_UI_FORBIDDEN, got `{flags_arg}`"
                ));
            }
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
    hits.extend(audit_dpapi_calls(label, &normalized));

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
    let mut saw_windows_sys_exact = false;
    let mut in_features = false;

    for (line_no, raw_line) in toml_text.lines().enumerate() {
        let line = raw_line.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            in_features = false;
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
                && section != "[target.'cfg(windows)'.dependencies.windows-sys]"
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
            "[target.'cfg(windows)'.dependencies.windows-sys]" => {
                if in_features {
                    if line == "]" {
                        in_features = false;
                        continue;
                    }
                    let feat = line.trim_end_matches(',').trim();
                    let Some(unquoted) = feat.strip_prefix('"').and_then(|s| s.strip_suffix('"'))
                    else {
                        errors.push(format!(
                            "Cargo.toml:{}: malformed feature line `{line}`",
                            line_no + 1
                        ));
                        continue;
                    };
                    if !ALLOWED_WINDOWS_SYS_FEATURES.contains(&unquoted) {
                        errors.push(format!(
                            "Cargo.toml:{}: disallowed windows-sys feature `{unquoted}`",
                            line_no + 1
                        ));
                    }
                } else if line == r#"version = "=0.61.2""# {
                    saw_windows_sys_exact = true;
                } else if line == "features = [" {
                    in_features = true;
                } else {
                    errors.push(format!(
                        "Cargo.toml:{}: unexpected windows-sys setting `{line}`",
                        line_no + 1
                    ));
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
    if !saw_windows_sys_exact {
        errors.push("Cargo.toml must pin windows-sys = \"=0.61.2\"".into());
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
        .filter(|pkg| pkg.name != "win-secrets" || pkg.source.is_some())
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
fn cargo_toml_allows_only_pinned_windows_sys_and_zeroize() {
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
        .expect("crates/win-secrets/Cargo.lock must exist");
    let app_lock = fs::read_to_string(manifest_dir.join("..").join("..").join("Cargo.lock"))
        .expect("apps/desktop/src-tauri/Cargo.lock must exist");

    let own_pkgs = parse_cargo_lock(&own_lock);
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "win-secrets" && p.source.is_none()),
        "win-secrets must appear in Cargo.lock"
    );
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "windows-sys" && p.version == "0.61.2"),
        "windows-sys 0.61.2 must appear in Cargo.lock"
    );
    assert!(
        own_pkgs
            .iter()
            .any(|p| p.name == "zeroize" && p.version == "1.9.2"),
        "zeroize 1.9.2 must appear in Cargo.lock"
    );

    let allowed_names = ["win-secrets", "windows-sys", "windows-link", "zeroize"];
    for pkg in &own_pkgs {
        assert!(
            allowed_names.contains(&pkg.name.as_str()),
            "unexpected crate in win-secrets/Cargo.lock: {pkg:?}"
        );
    }

    let extras = lockfile_extras(&own_lock, &app_lock);
    assert!(
        extras.is_empty(),
        "win-secrets/Cargo.lock drifts from apps/desktop/src-tauri/Cargo.lock: {extras:?}"
    );
}

#[test]
fn source_audit_scanner_catches_every_forbidden_category() {
    let samples = [
        ("use std::net::TcpStream;", "std::net"),
        ("use std :: net :: TcpStream;", "std::net"),
        ("let _ = WinHttpOpen();", "WinHttp"),
        (
            "let _ = std::process::Command::new(\"cmd\");",
            "std::process",
        ),
        (
            "let _ = std :: process :: Command :: new(\"cmd\");",
            "std::process",
        ),
        (
            "let q = '\"'; unsafe { CreateProcessW(a, b) };",
            "CreateProcess",
        ),
        (
            "let pair = ('\\'', '\"'); unsafe { CreateProcessW(a, b) };",
            "CreateProcess",
        ),
        ("unsafe { ShellExecuteW(a, b) };", "ShellExecute"),
        ("unsafe { RegOpenKeyExW(a, b) };", "RegOpenKey"),
        ("let _ = HKEY_CURRENT_USER;", "HKEY_"),
        (
            "let _ = CRYPTPROTECT_LOCAL_MACHINE;",
            "CRYPTPROTECT_LOCAL_MACHINE",
        ),
        ("CryptProtectData(a, b, c, d, e, 0x4, f);", "dwFlags"),
        (
            "CryptProtectData(\n    a,\n    b,\n    c,\n    d,\n    e,\n    CRYPTPROTECT_UI_FORBIDDEN | 4,\n    f,\n);",
            "dwFlags",
        ),
        (
            "CryptUnprotectData(\n    a,\n    b,\n    c,\n    d,\n    e,\n    flags_var,\n    f,\n);",
            "dwFlags",
        ),
        ("unsafe { CredWriteW(a, 0) };", "CredWrite"),
        ("extern \"system\" { fn Foo(); }", "extern \"system\""),
        ("extern \"C-unwind\" { fn Foo(); }", "extern \"C-unwind\""),
        ("println!(\"{secret}\");", "println!"),
        ("dbg!(&secret);", "dbg!"),
        ("unsafe { LoadLibraryW(p) };", "LoadLibrary"),
    ];
    for (snippet, expected) in samples {
        let hits = scan_source("sample.rs", snippet);
        assert!(
            hits.iter().any(|h| h.contains(expected)),
            "scanner missed `{expected}` in `{snippet}`; got {hits:?}"
        );
    }

    // Valid multiline DPAPI call with literal `CRYPTPROTECT_UI_FORBIDDEN` passes.
    let valid_dpapi = "CryptProtectData(\n    &a,\n    ptr::null(),\n    &e,\n    ptr::null(),\n    ptr::null(),\n    CRYPTPROTECT_UI_FORBIDDEN,\n    &mut out,\n);";
    assert!(scan_source("ok.rs", valid_dpapi).is_empty());

    // Extra dependency in Cargo.toml is caught.
    let bad_toml = r#"
[workspace]
[package]
name = "win-secrets"
version = "0.1.0"
edition = "2024"
rust-version = "1.88"
license = "MIT"
publish = false

[dependencies]
zeroize = "=1.9.2"
reqwest = "0.12"

[target.'cfg(windows)'.dependencies.windows-sys]
version = "=0.61.2"
features = [
    "Win32_Foundation",
    "Win32_Networking_WinHttp",
]
"#;
    let toml_errs = audit_cargo_toml(bad_toml);
    assert!(toml_errs.iter().any(|e| e.contains("reqwest")));
    assert!(
        toml_errs
            .iter()
            .any(|e| e.contains("Win32_Networking_WinHttp"))
    );

    // Extra crate, version drift, or checksum drift in Cargo.lock is caught.
    let app = r#"
[[package]]
name = "zeroize"
version = "1.9.2"
source = "registry+https://github.com/rust-lang/crates.io-index"
checksum = "aaaa"
"#;
    let good = r#"
[[package]]
name = "win-secrets"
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
