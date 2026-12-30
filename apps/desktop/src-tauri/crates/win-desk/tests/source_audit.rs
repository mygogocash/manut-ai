//! Source-level safety audit for `win-desk`.
//!
//! Reads every Rust source file under `src/` (excluding the Win32 test target
//! `src/bin/fixture.rs`) and `Cargo.toml`, failing if any acting API, window
//! message posting, input injection, raw FFI import block, dynamic API lookup,
//! socket, HTTP client, filesystem module/write, process launch, logging macro,
//! or unapproved dependency/feature appears.

use std::fs;
use std::path::{Path, PathBuf};

/// Exact allowlist of `windows` Cargo features permitted in `Cargo.toml`.
/// Any new feature must be reviewed explicitly before adding it here.
const ALLOWED_WINDOWS_FEATURES: &[&str] = &[
    "Win32_Foundation",
    "Win32_Security",
    "Win32_System_Com",
    "Win32_System_LibraryLoader",
    "Win32_System_Ole",
    "Win32_System_StationsAndDesktops",
    "Win32_System_Threading",
    "Win32_System_Variant",
    "Win32_UI_Accessibility",
    "Win32_UI_WindowsAndMessaging",
];

/// Forbidden tokens matched as identifier prefixes (left word boundary only,
/// so Win32 `A`/`W`/`Ex`/`Timeout` suffixes such as `PostMessageW`,
/// `SendMessageTimeoutW`, `CreateProcessW`, `CreateFileW` are all caught).
const FORBIDDEN_PREFIX_TOKENS: &[(&str, &str)] = &[
    // UI Automation / Win32 acting and focus-stealing APIs
    ("IUIAutomationInvokePattern", "UI Automation Invoke pattern"),
    ("UIA_InvokePatternId", "UI Automation Invoke pattern id"),
    ("IUIAutomationTogglePattern", "UI Automation Toggle pattern"),
    ("UIA_TogglePatternId", "UI Automation Toggle pattern id"),
    ("IUIAutomationSelectionItemPattern", "UI Automation SelectionItem pattern"),
    ("UIA_SelectionItemPatternId", "UI Automation SelectionItem pattern id"),
    ("SelectionItem", "UI Automation SelectionItem action"),
    ("AddToSelection", "UI Automation selection mutation"),
    ("RemoveFromSelection", "UI Automation selection mutation"),
    ("IUIAutomationExpandCollapsePattern", "UI Automation ExpandCollapse pattern"),
    ("UIA_ExpandCollapsePatternId", "UI Automation ExpandCollapse pattern id"),
    ("ExpandCollapse", "UI Automation ExpandCollapse action"),
    ("IUIAutomationScrollPattern", "UI Automation scroll action pattern"),
    ("UIA_ScrollPatternId", "UI Automation scroll pattern id"),
    ("IUIAutomationScrollItemPattern", "UI Automation scroll item action pattern"),
    ("ScrollIntoView", "UI Automation scroll action"),
    ("IUIAutomationWindowPattern", "UI Automation window control pattern"),
    ("SetWindowVisualState", "UI Automation window state change"),
    ("IUIAutomationTransformPattern", "UI Automation transform action pattern"),
    ("IUIAutomationVirtualizedItemPattern", "UI Automation realize action pattern"),
    ("DoDefaultAction", "LegacyIAccessible DoDefaultAction"),
    ("accDoDefaultAction", "MSAA default action"),
    ("LegacyIAccessible", "LegacyIAccessible pattern"),
    ("SetValue", "UI Automation SetValue action"),
    ("SetFocus", "focus-changing call"),
    ("SetForegroundWindow", "foreground-changing call"),
    ("SetActiveWindow", "window-activating call"),
    ("BringWindowToTop", "z-order-changing call"),
    ("SwitchToThisWindow", "window-switching call"),
    ("AllowSetForegroundWindow", "foreground-changing call"),
    ("AttachThreadInput", "Win32 input queue attachment"),
    ("SendInput", "Win32 input injection"),
    ("keybd_event", "Win32 keyboard injection"),
    ("mouse_event", "Win32 mouse injection"),
    ("SetCursorPos", "Win32 pointer movement"),
    ("BlockInput", "Win32 input blocking"),
    ("PostMessage", "Win32 window message posting"),
    ("PostQuitMessage", "Win32 quit message posting"),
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
    ("SetParent", "Win32 window reparenting"),
    ("SetWindowLong", "Win32 window style/proc mutation"),
    ("DestroyWindow", "Win32 window destruction"),
    ("CloseWindow", "Win32 window minimize"),
    ("EnableWindow", "Win32 window enable/disable"),
    ("SetWindowText", "Win32 window text mutation"),
    ("OpenClipboard", "Win32 clipboard access"),
    ("SetClipboardData", "Win32 clipboard mutation"),
    ("EmptyClipboard", "Win32 clipboard mutation"),
    ("OleSetClipboard", "OLE clipboard mutation"),
    ("DoDragDrop", "OLE drag-and-drop action"),
    ("BitBlt", "GDI screen capture"),
    ("PrintWindow", "Win32 window pixel capture"),
    ("GraphicsCapture", "WinRT screen capture"),
    ("TerminateProcess", "Win32 process termination"),
    ("PROCESS_ALL_ACCESS", "over-privileged process handle"),
    ("PROCESS_VM_WRITE", "process memory write handle"),
    ("PROCESS_TERMINATE", "process termination handle"),
    // Dynamic lookup / raw FFI link attributes / external module inclusion
    ("GetProcAddress", "dynamic API resolution"),
    ("LoadLibrary", "dynamic DLL loading"),
    ("#[link", "raw FFI link attribute"),
    ("#![link", "raw FFI link attribute"),
    ("#[path", "external module path attribute"),
    ("#![path", "external module path attribute"),
    ("#[cfg_attr", "conditional attribute bypass"),
    ("#![cfg_attr", "conditional attribute bypass"),
    ("include!", "external source inclusion macro"),
    ("include_str!", "external file inclusion macro"),
    ("include_bytes!", "external binary inclusion macro"),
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
    // Filesystem access / writes (including import aliases like `use std::fs::{write as w}`)
    ("std::fs", "filesystem module"),
    ("fs::write", "file write"),
    ("File::create", "file creation"),
    ("File::options", "file open options"),
    ("OpenOptions", "file open options"),
    ("create_dir", "directory creation"),
    ("remove_file", "file deletion"),
    ("remove_dir", "directory deletion"),
    ("fs::rename", "file rename"),
    ("fs::copy", "file copy"),
    ("WriteFile", "Win32 file write"),
    ("CreateFile", "Win32 file create/open"),
    // New process spawning (including `use std::process::{Command as C}`)
    ("process::{", "process module group import"),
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

/// Short action verbs and identifiers matched on both identifier boundaries.
const FORBIDDEN_EXACT_TOKENS: &[(&str, &str)] = &[
    ("Invoke", "UI Automation Invoke action"),
    ("Toggle", "UI Automation Toggle action"),
    ("Select", "UI Automation Select action"),
    ("Expand", "UI Automation Expand action"),
    ("Collapse", "UI Automation Collapse action"),
    ("Scroll", "UI Automation Scroll action"),
    ("Realize", "UI Automation VirtualizedItem.Realize action"),
    ("Command", "std::process::Command"),
];

/// Strip `//` line comments and nested `/* ... */` block comments while keeping
/// normal, raw string, and char/byte literals intact.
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
        // Char or byte literal (`'a'`, `'"'`, `'\"'`, `'\''`, `b'"'`, `b'\"'`),
        // without swallowing Rust lifetimes (`'a`, `'static`, `'_`).
        let char_quote = if bytes[i] == b'\'' {
            Some(i)
        } else if bytes[i] == b'b' && bytes.get(i + 1) == Some(&b'\'') {
            Some(i + 1)
        } else {
            None
        };
        if let Some(q) = char_quote {
            if bytes.get(q + 1) == Some(&b'\\') {
                // Escaped char/byte literal: scan to closing '\'' on the same line.
                let mut j = (q + 3).min(bytes.len());
                while j < bytes.len() && bytes[j] != b'\'' && bytes[j] != b'\n' {
                    j += 1;
                }
                if bytes.get(j) == Some(&b'\'') {
                    j += 1;
                    out.push_str(&src[i..j]);
                    i = j;
                    continue;
                }
            } else if let Some(ch) = src[q + 1..].chars().next()
                && ch != '\''
                && ch != '\n'
            {
                let close = q + 1 + ch.len_utf8();
                if bytes.get(close) == Some(&b'\'') {
                    let end = close + 1;
                    out.push_str(&src[i..end]);
                    i = end;
                    continue;
                }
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

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

/// Skip a raw string literal (`r"..."`, `r#"..."#`, `br"..."`, `br#"..."#`) starting at `i`.
/// Returns the byte offset just past the closing delimiter if one starts at `i`.
fn scan_raw_string_end(bytes: &[u8], i: usize) -> Option<usize> {
    let mut j = if bytes.get(i) == Some(&b'r') {
        i + 1
    } else if bytes.get(i) == Some(&b'b') && bytes.get(i + 1) == Some(&b'r') {
        i + 2
    } else {
        return None;
    };
    let mut hashes = 0usize;
    while bytes.get(j) == Some(&b'#') {
        hashes += 1;
        j += 1;
    }
    if bytes.get(j) != Some(&b'"') {
        return None;
    }
    j += 1;
    while j < bytes.len() {
        if bytes[j] == b'"' {
            let mut k = 0;
            while k < hashes && bytes.get(j + 1 + k) == Some(&b'#') {
                k += 1;
            }
            if k == hashes {
                return Some(j + 1 + hashes);
            }
        }
        j += 1;
    }
    Some(bytes.len())
}

/// Skip a quoted string literal (`"..."`) starting at `i`.
fn scan_quoted_string_end(bytes: &[u8], i: usize) -> Option<usize> {
    if bytes.get(i) != Some(&b'"') {
        return None;
    }
    let mut j = i + 1;
    while j < bytes.len() {
        if bytes[j] == b'\\' {
            j = (j + 2).min(bytes.len());
            continue;
        }
        if bytes[j] == b'"' {
            return Some(j + 1);
        }
        j += 1;
    }
    Some(bytes.len())
}

/// Detect raw `extern "ABI" { ... }` and `extern r#"ABI"# { ... }` FFI import blocks
/// (which could bind arbitrary Win32 symbols outside `Cargo.toml`'s audited feature list),
/// while still allowing callback function definitions like `extern "system" fn` or `extern r"C" fn`.
fn scan_extern_blocks(normalized: &str, line_map: &[usize]) -> Vec<(usize, &'static str, &'static str)> {
    let mut hits = Vec::new();
    let bytes = normalized.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if normalized[i..].starts_with("extern")
            && (i == 0 || !is_ident_char(bytes[i - 1]))
            && bytes.get(i + 6).is_none_or(|&b| !is_ident_char(b))
        {
            let mut j = i + 6;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if let Some(end) = scan_quoted_string_end(bytes, j) {
                j = end;
            } else if bytes.get(j) == Some(&b'r')
                && let Some(end) = scan_raw_string_end(bytes, j)
            {
                j = end;
            }
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if bytes.get(j) == Some(&b'{') {
                let line = line_map.get(i).copied().unwrap_or(1);
                hits.push((line, "extern \"...\" {", "raw FFI import block"));
            }
        }
        let ch = normalized[i..].chars().next().unwrap();
        i += ch.len_utf8();
    }
    hits
}

/// Normalize whole comment-stripped Rust source across line breaks:
/// - strip `r#` raw identifier prefixes outside strings (keeping `r#"..."#` raw strings intact),
/// - collapse ASCII whitespace (including newlines) around `::`, before `!`, and inside `#[` / `#![` attributes.
/// Returns `(normalized_text, line_number_per_byte)` so violations report accurate 1-based line numbers.
fn normalize_rust_source(cleaned: &str) -> (String, Vec<usize>) {
    let bytes = cleaned.as_bytes();
    let mut out = String::with_capacity(cleaned.len());
    let mut line_map: Vec<usize> = Vec::with_capacity(cleaned.len());
    let mut line = 1usize;
    let mut i = 0;

    let push_slice = |out: &mut String, line_map: &mut Vec<usize>, slice: &str, cur_line: &mut usize| {
        for ch in slice.chars() {
            let l = *cur_line;
            let mut buf = [0u8; 4];
            let encoded = ch.encode_utf8(&mut buf);
            out.push_str(encoded);
            for _ in 0..encoded.len() {
                line_map.push(l);
            }
            if ch == '\n' {
                *cur_line += 1;
            }
        }
    };

    while i < bytes.len() {
        // Keep raw string literals verbatim so `r#"..."#` is never confused with raw identifiers.
        if let Some(end) = scan_raw_string_end(bytes, i) {
            push_slice(&mut out, &mut line_map, &cleaned[i..end], &mut line);
            i = end;
            continue;
        }
        // Keep char/byte literals verbatim so `'"'` does not open a string literal.
        let char_quote = if bytes[i] == b'\'' {
            Some(i)
        } else if bytes[i] == b'b' && bytes.get(i + 1) == Some(&b'\'') {
            Some(i + 1)
        } else {
            None
        };
        if let Some(q) = char_quote {
            if bytes.get(q + 1) == Some(&b'\\') {
                let mut j = (q + 3).min(bytes.len());
                while j < bytes.len() && bytes[j] != b'\'' && bytes[j] != b'\n' {
                    j += 1;
                }
                if bytes.get(j) == Some(&b'\'') {
                    let end = j + 1;
                    push_slice(&mut out, &mut line_map, &cleaned[i..end], &mut line);
                    i = end;
                    continue;
                }
            } else if let Some(ch) = cleaned[q + 1..].chars().next()
                && ch != '\''
                && ch != '\n'
            {
                let close = q + 1 + ch.len_utf8();
                if bytes.get(close) == Some(&b'\'') {
                    let end = close + 1;
                    push_slice(&mut out, &mut line_map, &cleaned[i..end], &mut line);
                    i = end;
                    continue;
                }
            }
        }
        // Keep normal string literals verbatim.
        if let Some(end) = scan_quoted_string_end(bytes, i) {
            push_slice(&mut out, &mut line_map, &cleaned[i..end], &mut line);
            i = end;
            continue;
        }
        // Strip raw identifier prefix `r#` before an identifier outside strings (`r#std::r#fs` -> `std::fs`).
        if bytes[i] == b'r'
            && bytes.get(i + 1) == Some(&b'#')
            && (i == 0 || !is_ident_char(bytes[i - 1]))
            && bytes.get(i + 2).is_some_and(|&b| is_ident_start(b))
        {
            i += 2;
            continue;
        }
        // Collapse whitespace inside attribute openers (`# [ path ... ]`, `# ! [ link ... ]`).
        if bytes[i] == b'#' {
            let hash_line = line;
            let mut j = i + 1;
            let mut nl_count = 0usize;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                if bytes[j] == b'\n' {
                    nl_count += 1;
                }
                j += 1;
            }
            let inner = if bytes.get(j) == Some(&b'!') {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    if bytes[j] == b'\n' {
                        nl_count += 1;
                    }
                    j += 1;
                }
                true
            } else {
                false
            };
            if bytes.get(j) == Some(&b'[') {
                j += 1;
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    if bytes[j] == b'\n' {
                        nl_count += 1;
                    }
                    j += 1;
                }
                let prefix = if inner { "#![" } else { "#[" };
                out.push_str(prefix);
                for _ in 0..prefix.len() {
                    line_map.push(hash_line);
                }
                line += nl_count;
                i = j;
                continue;
            }
        }
        // Collapse whitespace (including newlines) around `::`.
        if bytes[i] == b':' && bytes.get(i + 1) == Some(&b':') {
            while out.ends_with(|c: char| c.is_ascii_whitespace()) {
                out.pop();
                line_map.pop();
            }
            let sep_line = line;
            out.push_str("::");
            line_map.push(sep_line);
            line_map.push(sep_line);
            i += 2;
            while i < bytes.len() && bytes[i].is_ascii_whitespace() {
                if bytes[i] == b'\n' {
                    line += 1;
                }
                i += 1;
            }
            continue;
        }
        // Collapse whitespace (including newlines) before macro `!` (skipping `!=`).
        if bytes[i] == b'!' && bytes.get(i + 1) != Some(&b'=') {
            while out.ends_with(|c: char| c.is_ascii_whitespace()) {
                out.pop();
                line_map.pop();
            }
            out.push('!');
            line_map.push(line);
            i += 1;
            continue;
        }
        let ch = cleaned[i..].chars().next().unwrap();
        let ch_len = ch.len_utf8();
        out.push(ch);
        for _ in 0..ch_len {
            line_map.push(line);
        }
        if ch == '\n' {
            line += 1;
        }
        i += ch_len;
    }

    (out, line_map)
}

/// Find forbidden token occurrences and raw FFI import blocks in comment-stripped code.
fn scan_source(src: &str) -> Vec<(usize, &'static str, &'static str)> {
    let cleaned = strip_rust_comments(src);
    let (normalized, line_map) = normalize_rust_source(&cleaned);
    let mut hits = scan_extern_blocks(&normalized, &line_map);
    let lb = normalized.as_bytes();
    let mut scan_table = |table: &[(&'static str, &'static str)], exact_right: bool| {
        for &(needle, why) in table {
            let nb = needle.as_bytes();
            let check_left = nb.first().is_some_and(|&b| is_ident_char(b));
            let check_right = exact_right && nb.last().is_some_and(|&b| is_ident_char(b));
            let mut start = 0;
            while let Some(pos) = normalized[start..].find(needle) {
                let abs = start + pos;
                let left_ok = !check_left || abs == 0 || !is_ident_char(lb[abs - 1]);
                let right_end = abs + needle.len();
                let right_ok = !check_right || right_end == lb.len() || !is_ident_char(lb[right_end]);
                if left_ok && right_ok {
                    let line = line_map.get(abs).copied().unwrap_or(1);
                    hits.push((line, needle, why));
                }
                start = abs + 1;
            }
        }
    };
    scan_table(FORBIDDEN_PREFIX_TOKENS, false);
    scan_table(FORBIDDEN_EXACT_TOKENS, true);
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

/// Exact allowlist of TOML sections permitted in `Cargo.toml`. Rejecting
/// unlisted sections blocks `[features]`, `[dependencies]`, `[patch.*]`, etc.
const ALLOWED_MANIFEST_SECTIONS: &[&str] = &[
    "[workspace]",
    "[package]",
    "[[bin]]",
    "[target.'cfg(windows)'.dependencies.windows]",
];

/// Strip a `#` comment outside quoted TOML strings.
fn strip_toml_comment(raw_line: &str) -> &str {
    let bytes = raw_line.as_bytes();
    let mut in_double = false;
    let mut in_single = false;
    let mut i = 0;
    while i < bytes.len() {
        let b = bytes[i];
        if in_double {
            if b == b'\\' {
                i = (i + 2).min(bytes.len());
                continue;
            }
            if b == b'"' {
                in_double = false;
            }
        } else if in_single {
            if b == b'\'' {
                in_single = false;
            }
        } else if b == b'"' {
            in_double = true;
        } else if b == b'\'' {
            in_single = true;
        } else if b == b'#' {
            return &raw_line[..i];
        }
        i += 1;
    }
    raw_line
}

fn is_non_empty_quoted(value: &str) -> bool {
    value.len() >= 3 && value.starts_with('"') && value.ends_with('"')
}

/// Validate `Cargo.toml` against an exact allowlist of sections, keys,
/// dependencies, and `windows` features so no build script, workspace member,
/// extra binary target, unreviewed crate, or Win32 feature can slip in.
fn audit_manifest(raw: &str) -> Result<(), String> {
    let mut section = String::new();
    let mut seen_sections: Vec<String> = Vec::new();
    let mut dep_sections: Vec<String> = Vec::new();
    let mut package_keys: Vec<String> = Vec::new();
    let mut bin_keys: Vec<String> = Vec::new();
    let mut in_features = false;
    let mut saw_features_key = false;
    let mut features: Vec<String> = Vec::new();
    let mut saw_workspace = false;
    let mut saw_pkg_name = false;
    let mut saw_pkg_version = false;
    let mut saw_edition = false;
    let mut saw_msrv = false;
    let mut saw_publish_false = false;
    let mut saw_bin_name = false;
    let mut saw_bin_path = false;
    let mut saw_bin_test_false = false;
    let mut saw_bin_doc_false = false;
    let mut saw_windows_version = false;

    for raw_line in raw.lines() {
        let line = strip_toml_comment(raw_line).trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') && !in_features {
            section = line.to_string();
            if !ALLOWED_MANIFEST_SECTIONS.contains(&section.as_str()) {
                return Err(format!("unapproved Cargo.toml section: {section}"));
            }
            if seen_sections.contains(&section) {
                return Err(format!("duplicate Cargo.toml section: {section}"));
            }
            seen_sections.push(section.clone());
            if section == "[workspace]" {
                saw_workspace = true;
            }
            if section.contains("dependencies") {
                dep_sections.push(section.clone());
            }
            continue;
        }
        if section.is_empty() {
            return Err(format!("unexpected key before first section: {line}"));
        }
        if section == "[workspace]" {
            return Err(format!("unexpected key in [workspace]: {line}"));
        }
        if section == "[package]" {
            let (raw_key, raw_val) = line
                .split_once('=')
                .ok_or_else(|| format!("malformed entry in [package]: {line}"))?;
            let key = raw_key.trim();
            let val = raw_val.trim();
            if package_keys.iter().any(|k| k == key) {
                return Err(format!("duplicate key in [package]: {key}"));
            }
            package_keys.push(key.to_string());
            match key {
                "name" => {
                    if val != "\"win-desk\"" {
                        return Err(format!("unexpected [package].name: {val}"));
                    }
                    saw_pkg_name = true;
                }
                "version" => {
                    if !is_non_empty_quoted(val) {
                        return Err(format!("unexpected [package].version: {val}"));
                    }
                    saw_pkg_version = true;
                }
                "edition" => {
                    if val != "\"2024\"" {
                        return Err(format!("unexpected [package].edition: {val}"));
                    }
                    saw_edition = true;
                }
                "rust-version" => {
                    if val != "\"1.88\"" {
                        return Err(format!("unexpected [package].rust-version: {val}"));
                    }
                    saw_msrv = true;
                }
                "license" | "description" => {
                    if !is_non_empty_quoted(val) {
                        return Err(format!("unexpected [package].{key}: {val}"));
                    }
                }
                "publish" => {
                    if val != "false" {
                        return Err(format!("unexpected [package].publish: {val}"));
                    }
                    saw_publish_false = true;
                }
                other => return Err(format!("unapproved key in [package]: {other}")),
            }
            continue;
        }
        if section == "[[bin]]" {
            let (raw_key, raw_val) = line
                .split_once('=')
                .ok_or_else(|| format!("malformed entry in [[bin]]: {line}"))?;
            let key = raw_key.trim();
            let val = raw_val.trim();
            if bin_keys.iter().any(|k| k == key) {
                return Err(format!("duplicate key in [[bin]]: {key}"));
            }
            bin_keys.push(key.to_string());
            match key {
                "name" => {
                    if val != "\"win-desk-fixture\"" {
                        return Err(format!("unexpected [[bin]].name: {val}"));
                    }
                    saw_bin_name = true;
                }
                "path" => {
                    if val != "\"src/bin/fixture.rs\"" {
                        return Err(format!("unexpected [[bin]].path: {val}"));
                    }
                    saw_bin_path = true;
                }
                "test" => {
                    if val != "false" {
                        return Err(format!("unexpected [[bin]].test: {val}"));
                    }
                    saw_bin_test_false = true;
                }
                "doc" => {
                    if val != "false" {
                        return Err(format!("unexpected [[bin]].doc: {val}"));
                    }
                    saw_bin_doc_false = true;
                }
                other => return Err(format!("unapproved key in [[bin]]: {other}")),
            }
            continue;
        }
        if section == "[target.'cfg(windows)'.dependencies.windows]" {
            if in_features {
                if line == "]" {
                    in_features = false;
                } else {
                    let item = line.trim_end_matches(',').trim();
                    let feat = item
                        .strip_prefix('"')
                        .and_then(|s| s.strip_suffix('"'))
                        .ok_or_else(|| format!("malformed feature entry: {line}"))?;
                    features.push(feat.to_string());
                }
                continue;
            }
            if line == "version = \"=0.62.2\"" {
                if saw_windows_version {
                    return Err("duplicate version key in windows dependency table".into());
                }
                saw_windows_version = true;
            } else if line == "features = [" {
                if saw_features_key {
                    return Err("duplicate features key in windows dependency table".into());
                }
                saw_features_key = true;
                in_features = true;
            } else {
                return Err(format!("unexpected key in windows dependency table: {line}"));
            }
        }
    }

    if !saw_workspace {
        return Err("missing standalone [workspace]".into());
    }
    if !saw_pkg_name {
        return Err("missing name = \"win-desk\"".into());
    }
    if !saw_pkg_version {
        return Err("missing [package].version".into());
    }
    if !saw_edition {
        return Err("missing edition = \"2024\"".into());
    }
    if !saw_msrv {
        return Err("missing rust-version = \"1.88\"".into());
    }
    if !saw_publish_false {
        return Err("missing publish = false".into());
    }
    if !(saw_bin_name && saw_bin_path && saw_bin_test_false && saw_bin_doc_false) {
        return Err("[[bin]] must declare only win-desk-fixture at src/bin/fixture.rs with test = false and doc = false".into());
    }
    if dep_sections != ["[target.'cfg(windows)'.dependencies.windows]"] {
        return Err(format!("unexpected dependency tables: {dep_sections:?}"));
    }
    if !saw_windows_version {
        return Err("windows dependency must pin version = \"=0.62.2\"".into());
    }
    if in_features {
        return Err("unclosed features array".into());
    }
    let mut actual = features;
    actual.sort();
    let mut expected: Vec<String> = ALLOWED_WINDOWS_FEATURES.iter().map(|s| s.to_string()).collect();
    expected.sort();
    if actual != expected {
        return Err(format!(
            "windows features drifted from exact read-only allowlist.\nactual:   {actual:?}\nexpected: {expected:?}"
        ));
    }
    Ok(())
}

#[test]
fn cargo_toml_matches_exact_read_only_dependency_and_feature_allowlist() {
    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let manifest_path = manifest_dir.join("Cargo.toml");
    let raw = fs::read_to_string(&manifest_path).expect("read Cargo.toml");
    audit_manifest(&raw).expect("Cargo.toml must match exact read-only allowlist");
    assert!(
        manifest_dir.join("build.rs").symlink_metadata().is_err(),
        "win-desk must not include an unreviewed build.rs script or symlink"
    );
}

#[test]
fn manifest_audit_rejects_extra_dependency_or_unapproved_windows_feature() {
    let manifest_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("Cargo.toml");
    let raw = fs::read_to_string(&manifest_path).expect("read Cargo.toml");

    let with_extra_dep = format!("{raw}\n[dependencies]\nureq = \"2\"\n");
    assert!(audit_manifest(&with_extra_dep).is_err());

    let with_pointer_input = raw.replace(
        "\"Win32_UI_WindowsAndMessaging\",",
        "\"Win32_UI_WindowsAndMessaging\",\n    \"Win32_UI_Input_Pointer\",",
    );
    assert!(audit_manifest(&with_pointer_input).is_err());

    let with_debug_mem = raw.replace(
        "\"Win32_UI_WindowsAndMessaging\",",
        "\"Win32_UI_WindowsAndMessaging\",\n    \"Win32_System_Diagnostics_Debug\",",
    );
    assert!(audit_manifest(&with_debug_mem).is_err());

    let with_features_table =
        format!("{raw}\n[features]\ndefault = [\"windows/Win32_UI_Input_KeyboardAndMouse\"]\n");
    assert!(audit_manifest(&with_features_table).is_err());

    let with_build_script = raw.replace("publish = false", "publish = false\nbuild = \"build.rs\"");
    assert!(audit_manifest(&with_build_script).is_err());

    let with_workspace_members = raw.replace("[workspace]", "[workspace]\nmembers = [\"extra\"]");
    assert!(audit_manifest(&with_workspace_members).is_err());

    let with_extra_bin = format!("{raw}\n[[bin]]\nname = \"sneaky\"\npath = \"src/bin/sneaky.rs\"\n");
    assert!(audit_manifest(&with_extra_bin).is_err());

    let with_altered_bin_path = raw.replace("src/bin/fixture.rs", "src/bin/other.rs");
    assert!(audit_manifest(&with_altered_bin_path).is_err());

    let with_extra_bin_key = raw.replace("doc = false", "doc = false\nrequired-features = []");
    assert!(audit_manifest(&with_extra_bin_key).is_err());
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
fn audit_scanner_catches_every_forbidden_category_and_evasion_attempts() {
    let samples = [
        ("p.Invoke()", "Invoke"),
        ("p.SetValue(&bstr)", "SetValue"),
        ("el.SetFocus()", "SetFocus"),
        ("SendInput(&inputs, sz)", "SendInput"),
        ("PostMessageW(hwnd, msg, w, l)", "PostMessage"),
        ("PostQuitMessage(0)", "PostQuitMessage"),
        ("SendMessageTimeoutW(hwnd, msg, w, l, f, t, out)", "SendMessage"),
        ("SetActiveWindow(h)", "SetActiveWindow"),
        ("SetParent(h, p)", "SetParent"),
        ("SetWindowLongPtrW(h, 0, 0)", "SetWindowLong"),
        ("AttachThreadInput(a, b, true)", "AttachThreadInput"),
        ("TerminateProcess(h, 1)", "TerminateProcess"),
        ("accDoDefaultAction(v)", "accDoDefaultAction"),
        ("let _: IUIAutomationScrollPattern;", "IUIAutomationScrollPattern"),
        ("let _ = UIA_ScrollPatternId;", "UIA_ScrollPatternId"),
        ("p.Scroll(a, b)", "Scroll"),
        ("p.ScrollIntoView()", "ScrollIntoView"),
        ("p.SetWindowVisualState(s)", "SetWindowVisualState"),
        ("p.Realize()", "Realize"),
        ("p.AddToSelection()", "AddToSelection"),
        ("OleSetClipboard(p)", "OleSetClipboard"),
        ("DoDragDrop(a, b, c, d)", "DoDragDrop"),
        ("CreateProcessW(a, b)", "CreateProcess"),
        ("ShellExecuteExW(info)", "ShellExecute"),
        ("CreateFileW(p, a, b, c, d, e, f)", "CreateFile"),
        ("WriteFile(h, buf)", "WriteFile"),
        ("std::net::TcpStream::connect(a)", "TcpStream"),
        ("reqwest::get(url)", "reqwest"),
        ("use std::fs::{write as w};", "std::fs"),
        ("let _ = std :: fs :: write(\"audit-probe\", b\"x\");", "std::fs"),
        ("File::create(p)", "File::create"),
        ("let _ = File :: create(p);", "File::create"),
        ("use std::process::{Command as C};", "process::{"),
        ("use std :: process :: { Command as C };", "process::{"),
        ("use std::process::Command as C;", "Command"),
        ("GetProcAddress(m, name)", "GetProcAddress"),
        ("LoadLibraryW(name)", "LoadLibrary"),
        ("#[link(name = \"user32\")]", "#[link"),
        ("unsafe extern \"system\" { fn SendInput(); }", "extern \"...\" {"),
        ("unsafe extern r\"C\" { fn foo(); }", "extern \"...\" {"),
        ("unsafe extern r#\"system\"# { fn foo(); }", "extern \"...\" {"),
        ("use std\n::fs;", "std::fs"),
        ("use r#std::r#fs;", "std::fs"),
        ("let _ = File::options().write(true).open(p);", "File::options"),
        ("let _ = File\n::\noptions().write(true);", "File::options"),
        ("#[path = \"../outside.rs\"] mod x;", "#[path"),
        ("#[\n  path = \"../outside.rs\"\n] mod x;", "#[path"),
        ("#![path = \"../outside.rs\"]", "#![path"),
        ("#[cfg_attr(all(), path = \"bin/fixture.rs\")] mod x;", "#[cfg_attr"),
        ("#[\n  cfg_attr(all(), path = \"bin/fixture.rs\")\n] mod x;", "#[cfg_attr"),
        ("#![cfg_attr(windows, link(name = \"user32\"))]", "#![cfg_attr"),
        ("include!(\"../outside.rs\");", "include!"),
        ("include\n!(\"../outside.rs\");", "include!"),
        ("let _ = include_str!(\"../Cargo.toml\");", "include_str!"),
        ("let _ = include_bytes\n!(\"../Cargo.toml\");", "include_bytes!"),
        ("println!(\"leak\")", "println!"),
        ("println ! (\"leak\")", "println!"),
        // Char literals containing a quote must not confuse comment stripping.
        ("let q = '\\\"'; // comment\nPostMessageW(h, 0, 0, 0);", "PostMessage"),
        ("let q = '\"'; // comment\nSetFocus(h);", "SetFocus"),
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
    // Callback function definitions (`extern "system" fn` and raw ABI `extern r"C" fn`) are allowed; FFI import blocks are not.
    assert!(scan_source("unsafe extern \"system\" fn collect(h: usize) -> i32 { 1 }").is_empty());
    assert!(scan_source("unsafe extern r\"C\" fn collect(h: usize) -> i32 { 1 }").is_empty());
    assert!(scan_source("let safe = r#\"hello world\"#;").is_empty());
    // String literals inside code ARE scanned so dynamic references cannot hide.
    assert!(!scan_source("let x = \"PostMessage\";").is_empty());
}
