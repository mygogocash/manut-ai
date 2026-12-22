//! The code editor's preview (docs/code-editor.md, "The preview of a lane"; the page is src/code/previewRun.ts and
//! previewStore.ts): a lane's project started with its own dev server, in the lane's own folder, so the developer sees what
//! Kit made in their browser without starting anything by hand.
//!
//! What runs is chosen by the page, from the lane folder's `package.json` and the names at its root, which [`read`] reads
//! (`@manut/preview-command`, which never chooses a script that looks like it publishes, nor one whose pre or post script
//! does). The shell runs it only when it is one of the sixteen commands that can be chosen (`pnpm`, `yarn`, `bun` or `npm`,
//! then `run`, then `dev`, `start`, `preview` or `serve`), only while the folder's `package.json` is still the very text the
//! page chose from, and only in a lane's own folder under `~/.manut/lanes` (lane.rs), never in the developer's own folder,
//! which can hold a real `.env.local`. The program is found on the folders a chat's agent is found on
//! (`sessions::host_dirs`) and started with its arguments as a list, never through a shell.
//!
//! What it runs with: an environment that starts empty. A dev server needs a few variables to run at all, and those are the
//! only ones taken from the app's own: `PATH` as a chat gets it, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG` and the
//! `LC_*` ones. `TERM` is `dumb`, since the output goes to a pipe that the page reads as plain lines. Then each secret the
//! preview knows of is set to the value the page sends (`previewEnv`: a sample, unless the owner added that very secret), set
//! explicitly so that it wins over a `.env` file a framework loads (Vite, Next.js and dotenv leave a variable that is already
//! set alone). Nothing else of the app's environment reaches it: not a key the person exported in their shell, not the app's
//! own settings.
//!
//! Output: stdout's and stderr's lines go to the page as they come, a few at a time. Across a webview reload the shell
//! retains a bounded ring of the last [`HISTORY_LINES`] lines and up to [`EARLY_URL_LINES`] early URL-bearing lines in
//! memory only (never on disk or in a log) so the reloaded page can re-adopt a live preview and recover its address or
//! exit status (item 269b).
//!
//! Process ownership (item 269b): the Rust desktop shell (`Shell.previews`) owns every preview process for the lifetime
//! of the app process. When main's page reloads, `detach_pages` drops the outgoing page's channel sink while keeping the
//! dev server running; the reloaded page passes its open lanes' folders to `preview_close_all(keep)` (which reaps any
//! orphaned preview whose lane closed or whose worktree no longer exists) and reattaches to live previews via
//! `preview_list` and `preview_adopt`. On app exit (`RunEvent::Exit`), [`Previews::close_all`] stops every preview
//! process group cleanly so nothing runs unseen after the app quits. What keeps running lists each preview as a kind of
//! its own (running.rs `Kind::Preview`).
//!
//! Its page: the page draws the preview's address in a frame beside the lane (src/code/previewFrame.ts), and the app's
//! window lets itself and its frames load only its own pages and addresses of this computer ([`app_window_may_load`], which
//! lib.rs makes the main window's navigation hook). Open and the frame keep one rule for what an address of this computer
//! is ([`loopback_url`]), tested on the page's own table (src/code/__fixtures__/loopback.json).
#![cfg_attr(not(unix), allow(dead_code))]

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::ffi::OsString;
use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use crate::lane;
use crate::sessions::{signal_group, ProcessTree};

/// The package managers a preview may be started with, and the scripts: the same lists as `@manut/preview-command`
/// (packages/preview-command/src/index.ts), so a command the page could not have chosen is refused here.
pub const MANAGERS: [&str; 4] = ["pnpm", "yarn", "bun", "npm"];
pub const SCRIPTS: [&str; 4] = ["dev", "start", "preview", "serve"];

/// The largest `package.json` read: a big one is a few tens of KiB. One past this is sent as unreadable.
const PACKAGE_MAX: u64 = 512 * 1024;
/// The largest `.env.example` read; a bigger one gives no samples.
const ENV_EXAMPLE_MAX: u64 = 64 * 1024;
/// The most names at a folder's root sent: the page looks only for a lockfile among them.
const NAMES_MAX: usize = 1_000;
/// The most secrets one start takes, the longest name and the longest value.
const SECRETS_MAX: usize = 200;
const SECRET_NAME_MAX: usize = 128;
const SECRET_VALUE_MAX: usize = 4_096;
/// A line longer than this (a minified bundle printed whole) is cut here, and the rest of it up to its end is dropped.
const LINE_BYTES: usize = 4_096;
/// Lines go to the page this often, and at most this many at once: the page keeps far fewer, so a flood is cut to its end.
const BATCH_EVERY: Duration = Duration::from_millis(50);
const BATCH_MAX: usize = 500;
/// How long a preview has to end after the hang-up before it is killed: a chat's close gives its agent as long.
const GRACE: Duration = Duration::from_millis(1_500);
/// When the app quits, or the page reloads and reaps orphans, everything goes sooner.
const GRACE_ALL: Duration = Duration::from_millis(400);
/// How many recent output lines are retained in memory so a reloaded page recovers the preview's tail (`previewRun.ts` TAIL).
pub const HISTORY_LINES: usize = 200;
/// Maximum number of exited-while-detached preview records kept waiting for a reloaded page before evicting the oldest.
const MAX_DETACHED_EXITED: usize = 32;
/// Maximum UTF-8 byte length of an optional page session key (`agent:s1` or `term:s1`).
const SESSION_KEY_MAX: usize = 64;
/// Maximum UTF-8 byte length of a stored command label shown on adoption.
const LABEL_MAX: usize = 512;

/// What a lane's folder holds for the page to choose a command from: its `package.json` (none: there is no such file; empty:
/// one that could not be read, a link, too big or not text, which the page reads as unreadable), the names at its root, and
/// its `.env.example` (none: there is none to read).
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub package_json: Option<String>,
    pub files: Vec<String>,
    pub env_example: Option<String>,
}

/// What a running preview hands the page: lines it printed (stdout and stderr, in the order they arrived), and once, how it
/// ended: its exit code (none: a signal ended it) and whether the shell stopped it (Stop, the session closing, a reload
/// reaping an orphan, the app quitting) rather than it ending by itself.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PreviewOut {
    Lines(Vec<String>),
    Exit { code: Option<i32>, stopped: bool },
}

/// How a preview ended while detached from any page, returned inside [`AdoptedPreview`].
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PreviewExit {
    pub code: Option<i32>,
    pub stopped: bool,
}

/// Summary of a detached preview kept by the shell across a webview reload (`preview_list`). Contains no environment
/// variables or secrets.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ListedPreview {
    pub id: u32,
    pub folder: String,
    /// When the caller passed its open lane folder spellings (possibly symlinked), the caller's spelling that resolved
    /// through [`lane_folder`] to this preview's canonical `folder`, so the page matches symlinks identically to reset.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub matched_folder: Option<String>,
    pub label: String,
    pub since: u64,
    pub session_key: Option<String>,
    pub exited: bool,
}

/// Snapshot returned when a reloaded page reattaches to a shell-owned preview (`preview_adopt`).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdoptedPreview {
    pub id: u32,
    pub folder: String,
    pub label: String,
    pub since: u64,
    pub session_key: Option<String>,
    pub url_lines: Vec<String>,
    pub lines: Vec<String>,
    pub exit: Option<PreviewExit>,
}

/// Validates a page preview key (`agent:s<digits>` or `term:s<digits>`) so untrusted strings never enter the registry.
pub fn valid_session_key(key: &str) -> bool {
    if key.len() > SESSION_KEY_MAX {
        return false;
    }
    let Some(rest) = key.strip_prefix("agent:s").or_else(|| key.strip_prefix("term:s")) else {
        return false;
    };
    !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_digit())
}

/// Masks any secret patterns and clips a preview command label to [`LABEL_MAX`] bytes on a UTF-8 character boundary.
fn sanitize_label(raw: &str) -> String {
    let masked = crate::mask::mask_secrets(raw);
    if masked.len() <= LABEL_MAX {
        return masked;
    }
    let end = (0..=LABEL_MAX).rev().find(|&i| masked.is_char_boundary(i)).unwrap_or(0);
    masked[..end].to_string()
}

/// Strips ANSI terminal escape sequences (OSC, CSI, and two-byte escapes) matching `packages/dev-url/src/index.ts`.
fn strip_ansi_escapes(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == 0x1b && i + 1 < bytes.len() {
            match bytes[i + 1] {
                b']' => {
                    i += 2;
                    while i < bytes.len() {
                        if bytes[i] == 0x07 {
                            i += 1;
                            break;
                        }
                        if bytes[i] == 0x1b && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
                            i += 2;
                            break;
                        }
                        i += 1;
                    }
                    continue;
                }
                b'[' => {
                    i += 2;
                    while i < bytes.len() && (0x30..=0x3f).contains(&bytes[i]) {
                        i += 1;
                    }
                    while i < bytes.len() && (0x20..=0x2f).contains(&bytes[i]) {
                        i += 1;
                    }
                    if i < bytes.len() && (0x40..=0x7e).contains(&bytes[i]) {
                        i += 1;
                    }
                    continue;
                }
                b if (b'@'..=b'Z').contains(&b) || b == b'\\' || b == b'-' || b == b'_' => {
                    i += 2;
                    continue;
                }
                _ => {}
            }
        }
        let ch = text[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

/// Extracts the first usable loopback dev-server URL from `line` (matching `packages/dev-url/src/index.ts` `findDevUrl`),
/// emitting only normalized `{scheme}://{host}[:{port}]/` with zero userinfo, path, query, or secrets.
fn extract_loopback_dev_url(line: &str) -> Option<String> {
    let plain = strip_ansi_escapes(line);
    let lower = plain.to_ascii_lowercase();
    let mut pos = 0;
    while let Some(rel) = lower[pos..].find("://") {
        let sep = pos + rel;
        let (scheme, start) = if lower[..sep].ends_with("https") {
            ("https", sep - 5)
        } else if lower[..sep].ends_with("http") {
            ("http", sep - 4)
        } else {
            pos = sep + 3;
            continue;
        };
        // Enforce a word boundary before `http(s)` as `\bhttps?://` does.
        if start > 0 && plain[..start].chars().next_back().is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
            pos = sep + 3;
            continue;
        }
        let rest = &plain[sep + 3..];
        let end = rest.find(|c: char| c.is_whitespace() || matches!(c, '/' | '?' | '#' | ')' | '"' | '\'' | '<' | '>')).unwrap_or(rest.len());
        let authority = rest[..end].trim_end_matches(|c| matches!(c, '.' | ',' | ';' | ':'));
        if !authority.is_empty() && !authority.contains('@') {
            let parsed = if authority.starts_with('[') {
                authority.find(']').and_then(|close| {
                    let host = &authority[..=close];
                    let tail = &authority[close + 1..];
                    if tail.is_empty() {
                        Some((host, None))
                    } else {
                        tail.strip_prefix(':').map(|p| (host, Some(p)))
                    }
                })
            } else {
                match authority.find(':') {
                    Some(colon) => Some((&authority[..colon], Some(&authority[colon + 1..]))),
                    None => Some((authority, None)),
                }
            };
            if let Some((host_raw, port_raw)) = parsed {
                let host = host_raw.to_ascii_lowercase();
                if matches!(host.as_str(), "localhost" | "127.0.0.1" | "[::1]" | "0.0.0.0" | "[::]") {
                    let port_ok = match port_raw {
                        None => Some((if scheme == "https" { 443u16 } else { 80u16 }, false)),
                        Some(p) if !p.is_empty() && p.len() <= 5 && p.bytes().all(|b| b.is_ascii_digit()) => {
                            p.parse::<u16>().ok().filter(|&n| n >= 1).map(|n| (n, true))
                        }
                        Some(_) => None,
                    };
                    if let Some((port, explicit_port)) = port_ok {
                        let shown = if host == "[::1]" { "[::1]" } else { "localhost" };
                        let is_default = (scheme == "https" && port == 443) || (scheme == "http" && port == 80);
                        return Some(if is_default && !explicit_port {
                            format!("{scheme}://{shown}/")
                        } else {
                            format!("{scheme}://{shown}:{port}/")
                        });
                    }
                }
            }
        }
        pos = sep + 3;
    }
    None
}

/// Whether `line` contains a URI scheme followed by a non-whitespace body (`\b[a-z][a-z0-9+.-]*://\S+`), matching
/// `previewRun.ts`'s `printedAddress` rule that blocks listener fallback when a server printed a non-loopback address.
fn has_printed_address(line: &str) -> bool {
    let plain = strip_ansi_escapes(line);
    let bytes = plain.as_bytes();
    let mut pos = 0;
    while let Some(rel) = plain[pos..].find("://") {
        let sep = pos + rel;
        let after = sep + 3;
        if after < bytes.len() && !plain[after..].chars().next().is_some_and(char::is_whitespace) {
            let mut start = sep;
            while start > 0 && matches!(bytes[start - 1], b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'+' | b'.' | b'-') {
                start -= 1;
            }
            // The JavaScript rule's `\b[a-z]` accepts any letter in the run with a non-word character before it (the
            // start, `-`, `.`, `+`, or anything outside the run), so `-http://x` and `1.https://x` count too.
            let is_word = |b: u8| b.is_ascii_alphanumeric() || b == b'_';
            if (start..sep).any(|p| bytes[p].is_ascii_alphabetic() && (p == 0 || !is_word(bytes[p - 1]))) {
                return true;
            }
        }
        pos = sep + 3;
    }
    false
}

/// Current wall-clock timestamp in milliseconds since the Unix epoch, used for `PreviewRun.since`.
fn now_millis() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64
}

// ---------------------------------------------------------------------------------------------
// The checks, pure
// ---------------------------------------------------------------------------------------------

/// `cwd` as a real path, when it is a lane's own folder or a folder inside one: two names or more below `~/.manut/lanes`, or
/// inside a folder a record names (lane.rs `in_a_lane`), read after every link is followed, so a link there that points at the developer's folder is not a
/// lane's. `not_a_lane` otherwise.
pub fn lane_folder(home: &Path, cwd: &Path) -> Result<PathBuf, String> {
    let refuse = || "not_a_lane".to_string();
    if !cwd.is_absolute() {
        return Err(refuse());
    }
    let real = fs::canonicalize(cwd).map_err(|_| refuse())?;
    // under `~/.manut/lanes`, or inside the folder of a lane made under a folder the person chose (a record names it)
    let default = fs::canonicalize(lane::lanes_dir(home)).ok().and_then(|lanes| {
        let rest = real.strip_prefix(&lanes).ok()?;
        Some(rest.components().count() >= 2 && rest.components().all(|c| matches!(c, Component::Normal(_))))
    });
    if !(default == Some(true) || lane::in_a_record(home, &real)) || !real.is_dir() {
        return Err(refuse());
    }
    Ok(real)
}

/// The manager and the script of `argv`, when it is exactly `[manager, "run", script]` from the two lists. Anything else,
/// a path for the program, another word, one more argument, is `bad_command`: the page chose it, and a page that sends
/// something else is not running a preview.
pub fn check_argv(argv: &[String]) -> Result<(&'static str, &'static str), String> {
    let bad = || "bad_command".to_string();
    let [manager, run, script] = argv else { return Err(bad()) };
    let manager = MANAGERS.iter().find(|m| *m == manager).ok_or_else(bad)?;
    let script = SCRIPTS.iter().find(|s| *s == script).ok_or_else(bad)?;
    if run != "run" {
        return Err(bad());
    }
    Ok((manager, script))
}

/// The variables a dev server needs to run, taken from the app's own environment when it has them. `PATH` and `TERM` are
/// the shell's own (see [`preview_env`]).
const PASSED: [&str; 6] = ["HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG"];

/// A locale category (`LC_ALL`, `LC_CTYPE`, …): passed on like `LANG`, so a dev server prints in the person's own form.
fn is_locale(name: &str) -> bool {
    name.strip_prefix("LC_").is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|b| b.is_ascii_uppercase() || b == b'_'))
}

/// The names a secret may not have: the ones the preview needs to run with the shell's own values, and the loader's
/// (`DYLD_*`, `LD_*`), which choose what a program loads before it runs. The page never sends one (`previewSecrets` leaves
/// them out); one that arrives anyway refuses the start rather than starting with a part of what was asked.
fn reserved(name: &str) -> bool {
    PASSED.contains(&name) || name == "PATH" || name == "TERM" || is_locale(name) || name.starts_with("DYLD_") || name.starts_with("LD_")
}

/// Whether each secret can be set as it is: a variable's name (a letter or `_`, then letters, digits and `_`), not
/// [`reserved`], a value with no NUL in it, and not too many or too long. `bad_env` otherwise.
pub fn check_secrets(secrets: &[(String, String)]) -> Result<(), String> {
    let bad = || "bad_env".to_string();
    if secrets.len() > SECRETS_MAX {
        return Err(bad());
    }
    for (name, value) in secrets {
        let mut bytes = name.bytes();
        let first = bytes.next().is_some_and(|b| b.is_ascii_alphabetic() || b == b'_');
        let named = first && name.len() <= SECRET_NAME_MAX && bytes.all(|b| b.is_ascii_alphanumeric() || b == b'_');
        if !named || reserved(name) || value.len() > SECRET_VALUE_MAX || value.contains('\0') {
            return Err(bad());
        }
    }
    Ok(())
}

/// The whole environment a preview starts with, from `app` (the app's own environment, as pairs), the `path` a chat would
/// get and the checked `secrets`: [`PASSED`] and the locale categories when the app has them, `LANG` as a chat gets it
/// when the app has none, `TERM=dumb`, `PATH`, and then each secret, which nothing else here can name. In name order.
pub fn preview_env(app: &[(OsString, OsString)], path: OsString, secrets: &[(String, String)]) -> Vec<(OsString, OsString)> {
    let mut env: BTreeMap<OsString, OsString> = BTreeMap::new();
    for (name, value) in app {
        let Some(n) = name.to_str() else { continue };
        if PASSED.contains(&n) || is_locale(n) {
            env.insert(name.clone(), value.clone());
        }
    }
    // A Mac app started from the Finder has no LANG; a chat's agent then gets this one, and so does a preview.
    env.entry("LANG".into()).or_insert_with(|| "en_US.UTF-8".into());
    env.insert("TERM".into(), "dumb".into());
    env.insert("PATH".into(), path);
    for (name, value) in secrets {
        env.insert(name.into(), value.into());
    }
    env.into_iter().collect()
}

/// `PATH` as a chat's agent gets it (`sessions::launch_for`): the program's own folder first, so a `#!/usr/bin/env node`
/// script beside it finds the Node it came with, then the folders it was looked for on.
fn child_path(program: &Path, dirs: &[PathBuf]) -> Result<OsString, String> {
    let mut all: Vec<PathBuf> = program.parent().map(|p| vec![p.to_path_buf()]).unwrap_or_default();
    all.extend(dirs.iter().cloned());
    std::env::join_paths(all.iter().filter(|d| d.is_dir())).map_err(|e| e.to_string())
}

/// The path of `url` when it is on an address of this computer, as `@manut/dev-url` shows one: `http` or `https`, then
/// `localhost`, `127.0.0.1` or `[::1]`, a port or none, and then the path, which starts at the first `/`. None otherwise: no
/// other host, no sign-in part (`localhost@evil.example`), no space, no look-alike (`localhost.evil.example`).
fn loopback_path(url: &str) -> Option<&str> {
    let rest = url.strip_prefix("http://").or_else(|| url.strip_prefix("https://"))?;
    let (authority, path) = rest.split_at(rest.find('/')?);
    // the host, and what follows it: nothing, or `:` and the port
    let (host, port) = match authority.strip_prefix("[::1]") {
        Some(after) => ("[::1]", after),
        None => authority.split_at(authority.find(':').unwrap_or(authority.len())),
    };
    if !matches!(host, "localhost" | "127.0.0.1" | "[::1]") {
        return None;
    }
    let port_ok = match port.strip_prefix(':') {
        None => port.is_empty(),
        Some(digits) => (1..=5).contains(&digits.len()) && digits.bytes().all(|b| b.is_ascii_digit()) && digits.parse::<u32>().is_ok_and(|p| (1..=65_535).contains(&p)),
    };
    port_ok.then_some(path)
}

/// Whether `url` is an address of this computer that a preview printed, as `@manut/dev-url` shows one: [`loopback_path`]'s
/// rule, and a closing `/` with nothing after it. Open sends that and only that to the browser, and the page puts that and only
/// that in the frame beside a lane (src/code/previewFrame.ts `loopbackUrl`, tested on the same table).
pub fn loopback_url(url: &str) -> bool {
    loopback_path(url) == Some("/")
}

/// `url` is `base` or a page under it: nothing more of the host or port may follow (`tauri://localhost.evil` is not).
fn under(url: &str, base: &str) -> bool {
    url.strip_prefix(base).is_some_and(|rest| rest.is_empty() || rest.starts_with(['/', '?', '#']))
}

/// Whether the app's own window may load `url`, in itself or in one of its frames: the app's own pages (`tauri://localhost`
/// on macOS and Linux, `http(s)://tauri.localhost` on Windows, and in a debug build the dev server, which is on this computer),
/// an empty frame (`about:blank`, `about:srcdoc`), or a page on an address of this computer by [`loopback_path`]'s rule, which
/// is where the frame beside a lane shows a preview's page and where a dev server's own pages lead. Nothing else: a link in
/// the preview's page to another site, or anything that would take the window away from the app, is cancelled here. The
/// navigation hook is told only the address, not whether the window or a frame is moving, so this one rule is the frame's
/// and the window's; the frame's sandbox keeps the window out of its reach, and the app's CSP lets a frame load only
/// localhost (tauri.conf.json `frame-src`), never the app's own pages.
pub fn app_window_may_load(url: &str) -> bool {
    empty_frame(url) || app_page(url) || loopback_path(url).is_some()
}

/// An empty frame or page, which loads nothing from anywhere: a frame starts on one, and the drawings draw in `srcdoc` ones.
fn empty_frame(url: &str) -> bool {
    matches!(url.split(['?', '#']).next(), Some("about:blank" | "about:srcdoc"))
}

/// One of the app's own pages as a release build serves them.
fn app_page(url: &str) -> bool {
    under(url, "tauri://localhost") || under(url, "http://tauri.localhost") || under(url, "https://tauri.localhost")
}

/// What the frame hook (`crate::frame_hook`, lib.rs `app_window_guard`) lets the app's window load, now that it knows the
/// window from its frames (item 269). It stands in front of wry's hook, which still asks [`app_window_may_load`], so it can
/// only refuse more.
///
/// - **The window** (`Navigating::Page`) loads only the app's own pages, `about:blank`, and in a debug build the dev server
///   that serves them (`dev`, the origin Tauri loads the app from, as `http://localhost:5207`). Never a preview's page or
///   another loopback address: a link that somehow reached the top would otherwise put a dev server's page where the app
///   was, with the app's window around it.
/// - **A frame** (`Navigating::Frame`) loads only empty frames and pages on an address of this computer by
///   [`loopback_path`]'s rule, which is where the frame beside a lane shows a preview's page. Never the app's own pages,
///   and never the dev server's origin in a debug build, which is the app to Tauri: so a frame cannot hold the app with
///   its origin whatever the CSP says, as the page's own rule already keeps it (src/code/previewFrame.ts).
pub fn app_window_may_load_for(url: &str, navigating: crate::frame_hook::Navigating, dev: Option<&str>) -> bool {
    let at_dev = dev.is_some_and(|dev| under(url, dev));
    match navigating {
        crate::frame_hook::Navigating::Page => url.split(['?', '#']).next() == Some("about:blank") || app_page(url) || at_dev,
        crate::frame_hook::Navigating::Frame => empty_frame(url) || (loopback_path(url).is_some() && !at_dev),
    }
}

// ---------------------------------------------------------------------------------------------
// Reading a lane's folder
// ---------------------------------------------------------------------------------------------

/// A small file's text: none when there is no such file; `Err` when it is there but is a link, not a plain file, larger
/// than `max`, or not text. A link is never followed: Kit could point one at a file outside the lane.
fn read_small(path: &Path, max: u64) -> Result<Option<String>, ()> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(()),
    };
    if !meta.file_type().is_file() || meta.len() > max {
        return Err(());
    }
    let mut text = String::new();
    fs::File::open(path).and_then(|f| f.take(max + 1).read_to_string(&mut text)).map_err(|_| ())?;
    if text.len() as u64 > max {
        return Err(());
    }
    Ok(Some(text))
}

/// The folder's `package.json` as the page reads it: its text, none when there is none, and empty when it is there but
/// cannot be read (the page then says it could not read it).
fn package_of(dir: &Path) -> Option<String> {
    match read_small(&dir.join("package.json"), PACKAGE_MAX) {
        Ok(text) => text,
        Err(()) => Some(String::new()),
    }
}

/// What a lane's folder holds for the page to choose a command from ([`Project`]). Only a lane's own folder is read.
pub fn read(home: &Path, cwd: &Path) -> Result<Project, String> {
    if cfg!(not(unix)) {
        return Err("unsupported".into());
    }
    let dir = lane_folder(home, cwd)?;
    let mut files: Vec<String> = fs::read_dir(&dir).map(|rd| rd.flatten().take(NAMES_MAX).map(|e| e.file_name().to_string_lossy().into_owned()).collect()).unwrap_or_default();
    files.sort();
    Ok(Project { package_json: package_of(&dir), files, env_example: read_small(&dir.join(".env.example"), ENV_EXAMPLE_MAX).ok().flatten() })
}

// ---------------------------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------------------------

/// One stream's bytes as lines: split on a line feed, a carriage return before it taken off, and a line redrawn in place
/// (a progress bar's carriage returns) read as what shows last. A line longer than [`LINE_BYTES`] is cut there and the
/// rest of it dropped, so one huge line costs a bounded look.
#[derive(Default)]
struct Lines {
    pending: Vec<u8>,
    skipping: bool,
}

impl Lines {
    fn push(&mut self, bytes: &[u8], out: &mut Vec<String>) {
        for &b in bytes {
            if b == b'\n' {
                if !self.skipping {
                    out.push(line_text(&self.pending));
                }
                self.pending.clear();
                self.skipping = false;
            } else if !self.skipping {
                self.pending.push(b);
                if self.pending.len() >= LINE_BYTES {
                    out.push(line_text(&self.pending));
                    self.pending.clear();
                    self.skipping = true;
                }
            }
        }
    }

    fn end(&mut self, out: &mut Vec<String>) {
        if !self.pending.is_empty() && !self.skipping {
            out.push(line_text(&self.pending));
        }
        self.pending.clear();
    }
}

fn line_text(raw: &[u8]) -> String {
    let text = String::from_utf8_lossy(raw);
    let text = text.strip_suffix('\r').unwrap_or(&text);
    text.rsplit('\r').next().unwrap_or("").to_string()
}

/// Output stream origin preserved alongside each raw line so one pipe cannot corrupt the other pipe's PEM key-block state.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Pipe {
    Stdout,
    Stderr,
}

/// Reads `r` to its end, handing each tagged line to `tx`.
fn read_lines(mut r: impl Read, pipe: Pipe, tx: mpsc::Sender<(Pipe, String)>) {
    let mut lines = Lines::default();
    let mut buf = [0u8; 8 * 1024];
    let mut out = Vec::new();
    loop {
        match r.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                lines.push(&buf[..n], &mut out);
                for l in out.drain(..) {
                    if tx.send((pipe, l)).is_err() {
                        return;
                    }
                }
            }
        }
    }
    lines.end(&mut out);
    for l in out {
        let _ = tx.send((pipe, l));
    }
}

// ---------------------------------------------------------------------------------------------
// The running previews
// ---------------------------------------------------------------------------------------------

type Sink = Box<dyn FnMut(PreviewOut) + Send>;

/// Per-preview stream state shared between the output batcher, process waiter, reload detachment, and page adoption.
/// Lock ordering rule: never acquire `Previews.live` while holding `StreamState`.
struct StreamState {
    /// Active page listener; `None` while detached across a webview reload.
    sink: Option<Sink>,
    /// Reset generation at which `sink` was attached (spawn or adopt), so an older preempted `close_except` never
    /// clears a newer page's adopted listener.
    attached_reset: u64,
    /// Bounded tail of recent masked output lines so a reloaded page recovers what the preview printed without raw secrets.
    lines: VecDeque<String>,
    /// First usable loopback dev-server URL seen anywhere in the run, tracked independently of generic `://` lines so
    /// early docs or dependency URLs can never crowd out the preview address past `HISTORY_LINES`.
    first_loopback_url: Option<String>,
    /// First masked printed-address marker seen anywhere in the run, preserving `printedAddress` (which blocks listener
    /// fallback for non-loopback servers) even if more than `HISTORY_LINES` lines follow and no loopback URL ever prints.
    first_address_line: Option<String>,
    /// True while a private key block opened on stdout continues across subsequent stdout lines/batches.
    in_stdout_key_block: bool,
    /// True while a private key block opened on stderr continues across subsequent stderr lines/batches.
    in_stderr_key_block: bool,
    /// Exit status recorded once the process finishes.
    exit: Option<PreviewExit>,
    /// True once exit has been delivered to a page or the entry has been reaped.
    closed: bool,
}

impl StreamState {
    fn new(sink: Sink, attached_reset: u64) -> Self {
        Self {
            sink: Some(sink),
            attached_reset,
            lines: VecDeque::new(),
            first_loopback_url: None,
            first_address_line: None,
            in_stdout_key_block: false,
            in_stderr_key_block: false,
            exit: None,
            closed: false,
        }
    }

    #[cfg(test)]
    fn record_lines(&mut self, batch: &[String]) -> Vec<String> {
        let tagged: Vec<(Pipe, String)> = batch.iter().map(|line| (Pipe::Stdout, line.clone())).collect();
        self.record_pipe_lines(&tagged)
    }

    /// Masks raw shell output lines once per pipe origin (preserving multi-line private key block state across reads
    /// and batches without letting one pipe reset the other), updates `lines`, `first_loopback_url`, and
    /// `first_address_line`, and returns the redacted batch for any live sink.
    fn record_pipe_lines(&mut self, batch: &[(Pipe, String)]) -> Vec<String> {
        let mut out = Vec::with_capacity(batch.len());
        for (pipe, line) in batch {
            let in_key = match pipe {
                Pipe::Stdout => self.in_stdout_key_block,
                Pipe::Stderr => self.in_stderr_key_block,
            };
            let body = in_key && is_key_block_body(line);
            let next_in_key = if body { true } else { crate::mask::opens_key_block(line) };
            match pipe {
                Pipe::Stdout => self.in_stdout_key_block = next_in_key,
                Pipe::Stderr => self.in_stderr_key_block = next_in_key,
            }
            let redacted = if body {
                if line.trim().is_empty() {
                    String::new()
                } else {
                    crate::mask::mask_mark().to_string()
                }
            } else {
                if self.first_loopback_url.is_none() {
                    if let Some(url) = extract_loopback_dev_url(line) {
                        self.first_loopback_url = Some(url);
                    }
                }
                let masked = crate::mask::mask_secrets(line);
                if self.first_address_line.is_none() && has_printed_address(line) {
                    // Keep a redacted scheme marker if secret masking removed the URI itself so listener fallback stays blocked.
                    self.first_address_line = Some(if has_printed_address(&masked) {
                        masked.clone()
                    } else {
                        "redacted://address".to_string()
                    });
                }
                masked
            };
            if self.lines.len() >= HISTORY_LINES {
                self.lines.pop_front();
            }
            self.lines.push_back(redacted.clone());
            out.push(redacted);
        }
        out
    }

    fn url_lines(&self) -> Vec<String> {
        if let Some(ref url) = self.first_loopback_url {
            vec![url.clone()]
        } else if let Some(ref line) = self.first_address_line {
            vec![line.clone()]
        } else {
            Vec::new()
        }
    }
}

/// Whether `line` is a PEM private key body or header line continuing an open key block (matching `mask_stream::block_body`,
/// blanks after the line's words included, as most PEM readers ignore them).
fn is_key_block_body(line: &str) -> bool {
    static BODY: OnceLock<regex::Regex> = OnceLock::new();
    BODY.get_or_init(|| {
        regex::Regex::new(r"^[ \t]*(?:(?:[A-Za-z0-9+/=]+|[A-Za-z][A-Za-z-]*: [A-Za-z0-9,-]+)[ \t]*)?\r?\n?$")
            .expect("key block body regex")
    })
    .is_match(line)
}

struct Live {
    pid: u32,
    /// The child's original identity is kept before its reaper can release the pid.
    started: Option<u64>,
    /// The lane folder it runs in, as a real path: one preview per folder.
    folder: PathBuf,
    /// Masked command label shown on adoption.
    label: String,
    /// Start timestamp in Unix milliseconds.
    since: u64,
    /// Validated page key (`agent:s<n>` or `term:s<n>`) for matching back to the right lane after reload.
    session_key: Option<String>,
    /// Reset generation at spawn time, so a `close_except` from an earlier page does not detach a newer start.
    born_reset: u64,
    child: Arc<Mutex<Child>>,
    tree: Arc<Option<ProcessTree>>,
    exited: Arc<AtomicBool>,
    /// The shell is ending it (Stop, the session, a reload reaping an orphan, the app quitting): its end then says so.
    stopped: Arc<AtomicBool>,
    stream: Arc<Mutex<StreamState>>,
}

/// Every preview this app started that has not ended (or ended while detached and awaits adoption/reaping).
#[derive(Default)]
pub struct Previews {
    live: Arc<Mutex<HashMap<u32, Live>>>,
    next: AtomicU32,
    /// Monotonic page-reload generation bumped by [`Previews::detach_pages`] so stale adoptions fail closed.
    page_gen: AtomicU64,
    /// Monotonic reset counter bumped by a close-except reset (the ticketed form, `close_except_at`) and by [`Previews::close_all`].
    resets: AtomicU64,
    /// Starts one at a time, so two at once never both find the lane's folder free.
    starting: Mutex<()>,
}

impl Previews {
    pub fn new() -> Arc<Previews> {
        Arc::new(Previews::default())
    }

    /// Start a preview of the lane folder `cwd` with `argv`, once the folder's `package.json` is still `package` (the text the
    /// page chose from; `changed` otherwise, and the page reads it again) and no preview runs there (`running`). `secrets` are
    /// the variables set over the few the preview needs ([`preview_env`]). Its lines and its end go to `sink`. The id it
    /// answers names it to [`Previews::stop`] and to what keeps running.
    #[cfg(test)]
    pub fn start<F>(&self, home: &Path, cwd: &Path, argv: &[String], package: &str, secrets: &[(String, String)], sink: F) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        self.start_for(home, cwd, argv, package, secrets, None, None, sink)
    }

    /// Starts a preview with an optional validated page `session_key` stored for reload re-adoption.
    #[allow(clippy::too_many_arguments)]
    pub fn start_for<F>(
        &self,
        home: &Path,
        cwd: &Path,
        argv: &[String],
        package: &str,
        secrets: &[(String, String)],
        session_key: Option<&str>,
        expected_gen: Option<u64>,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        if cfg!(not(unix)) {
            return Err("unsupported".into());
        }
        let dir = lane_folder(home, cwd)?;
        let (manager, script) = check_argv(argv)?;
        check_secrets(secrets)?;
        let dirs = crate::sessions::host_dirs();
        let program = crate::accounts::resolve(manager, &dirs, crate::sessions::is_program_file, crate::platform::Os::current()).ok_or_else(|| format!("missing:{manager}"))?;
        let path = child_path(&program, &dirs)?;
        let label = format!("{manager} run {script}");
        self.start_with_meta(&dir, &program, script, path, package, secrets, &label, session_key, expected_gen, sink)
    }

    /// Starts a preview once the folder is checked and the program found: `program run <script>` in `dir`.
    #[allow(clippy::too_many_arguments)]
    #[cfg(test)]
    fn start_with<F>(&self, dir: &Path, program: &Path, script: &str, path: OsString, package: &str, secrets: &[(String, String)], sink: F) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        let label = format!("{} run {script}", program.file_name().map(|n| n.to_string_lossy()).unwrap_or_default());
        self.start_with_meta(dir, program, script, path, package, secrets, &label, None, None, sink)
    }

    #[allow(clippy::too_many_arguments)]
    fn start_with_meta<F>(
        &self,
        dir: &Path,
        program: &Path,
        script: &str,
        path: OsString,
        package: &str,
        secrets: &[(String, String)],
        label: &str,
        session_key: Option<&str>,
        expected_gen: Option<u64>,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        self.start_command(
            dir,
            program,
            &[OsString::from("run"), OsString::from(script)],
            path,
            secrets,
            label,
            session_key,
            expected_gen,
            sink,
            || if package_of(dir).as_deref() == Some(package) { Ok(()) } else { Err("changed".into()) },
        )
    }

    /// A repository's Run list uses the same process tree, sample environment, output and Stop as an ordinary preview.
    #[cfg(test)]
    pub fn start_scripts<F>(&self, home: &Path, cwd: &Path, hash: &str, secrets: &[(String, String)], sink: F) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        self.start_scripts_for(home, cwd, hash, secrets, None, None, sink)
    }

    /// Starts a project's scripts preview with an optional validated page `session_key` stored for reload re-adoption.
    pub fn start_scripts_for<F>(
        &self,
        home: &Path,
        cwd: &Path,
        hash: &str,
        secrets: &[(String, String)],
        session_key: Option<&str>,
        expected_gen: Option<u64>,
        sink: F,
    ) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        if cfg!(not(unix)) {
            return Err("unsupported".into());
        }
        let dir = lane_folder(home, cwd)?;
        check_secrets(secrets)?;
        let (argv, vars) = crate::lane_scripts::preview(home, &dir, hash)?;
        let mut env = secrets.to_vec();
        env.extend(vars);
        let path = std::env::join_paths(crate::sessions::host_dirs()).map_err(|_| "bad_env")?;
        // Commands passed to `/bin/sh -c <runner> manut-lane <cmd...>` start at index 4 (`lane_scripts::argv`).
        let label = argv
            .get(4..)
            .unwrap_or(&[])
            .iter()
            .map(|c| c.to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join("\n$ ");
        self.start_command(&dir, Path::new(&argv[0]), &argv[1..], path, &env, &label, session_key, expected_gen, sink, || {
            crate::lane_scripts::preview(home, &dir, hash).map(|_| ())
        })
    }

    #[allow(clippy::too_many_arguments)]
    fn start_command<F>(
        &self,
        dir: &Path,
        program: &Path,
        args: &[OsString],
        path: OsString,
        secrets: &[(String, String)],
        label: &str,
        session_key: Option<&str>,
        expected_gen: Option<u64>,
        sink: F,
        check: impl FnOnce() -> Result<(), String>,
    ) -> Result<u32, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        let _turn = self.starting.lock().unwrap_or_else(|e| e.into_inner());
        // A start dispatched by a page that has since reloaded is refused before anything runs (and checked again at the
        // listing below, for a reload that lands while the program spawns).
        if expected_gen.is_some_and(|g| self.page_gen.load(Ordering::SeqCst) != g) {
            return Err("reloaded".into());
        }
        check()?;
        {
            let mut map = self.live.lock().unwrap_or_else(|e| e.into_inner());
            if map.values().any(|l| l.folder == dir && !l.exited.load(Ordering::SeqCst)) {
                return Err("running".into());
            }
            // Clear any stale exited-while-detached snapshot for this folder before starting a fresh preview.
            map.retain(|_, l| !(l.folder == dir && l.exited.load(Ordering::SeqCst)));
        }
        let app: Vec<(OsString, OsString)> = std::env::vars_os().collect();
        let mut cmd = Command::new(program);
        cmd.args(args)
            .current_dir(dir)
            .env_clear()
            .envs(preview_env(&app, path, secrets))
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Its own group, so Stop ends what it started too (the `node` under `pnpm`), as a chat's close does.
            cmd.process_group(0);
        }
        let mut child = cmd.spawn().map_err(|e| format!("spawn: {e}"))?;
        let pid = child.id();
        let started = crate::running::process_start(pid);
        let tree = Arc::new(ProcessTree::adopt(&child));
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;
        let id = self.next.fetch_add(1, Ordering::SeqCst) + 1;
        let child = Arc::new(Mutex::new(child));
        let exited = Arc::new(AtomicBool::new(false));
        let stopped = Arc::new(AtomicBool::new(false));
        let born_reset = self.resets.load(Ordering::SeqCst);
        let stream = Arc::new(Mutex::new(StreamState::new(Box::new(sink), born_reset)));
        let output_done = Arc::new(AtomicBool::new(false));
        let clean_label = sanitize_label(label);
        let clean_key = session_key.filter(|k| valid_session_key(k)).map(str::to_owned);
        let since = now_millis();
        // Listed before anything watches it, so a program that ends at once is still taken off the list when it does. The page
        // generation is compared under the same lock `detach_pages` takes to drop sinks: a reload either landed first (this
        // start is stopped here, so no process holds the outgoing page's sink) or lands after and detaches this listing too.
        let mut map = self.live.lock().unwrap_or_else(|e| e.into_inner());
        if expected_gen.is_some_and(|g| self.page_gen.load(Ordering::SeqCst) != g) {
            drop(map);
            signal_group(Some(pid), true);
            {
                let mut c = child.lock().unwrap_or_else(|e| e.into_inner());
                let _ = c.kill();
                let _ = c.wait();
            }
            if let Some(t) = tree.as_ref() {
                t.kill();
            }
            return Err("reloaded".into());
        }
        map.insert(
            id,
            Live {
                pid,
                started,
                folder: dir.to_path_buf(),
                label: clean_label,
                since,
                session_key: clean_key,
                born_reset,
                child: child.clone(),
                tree: tree.clone(),
                exited: exited.clone(),
                stopped: stopped.clone(),
                stream: stream.clone(),
            },
        );
        drop(map);

        let (tx, rx) = mpsc::channel::<(Pipe, String)>();
        let tx2 = tx.clone();
        thread::spawn(move || read_lines(stdout, Pipe::Stdout, tx));
        thread::spawn(move || read_lines(stderr, Pipe::Stderr, tx2));
        {
            let (stream, output_done) = (stream.clone(), output_done.clone());
            thread::spawn(move || {
                while let Ok(first) = rx.recv() {
                    let mut batch = vec![first];
                    let deadline = Instant::now() + BATCH_EVERY;
                    loop {
                        let left = deadline.saturating_duration_since(Instant::now());
                        if left.is_zero() {
                            break;
                        }
                        match rx.recv_timeout(left) {
                            Ok(l) => batch.push(l),
                            Err(_) => break,
                        }
                    }
                    let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
                    if !st.closed {
                        let mut masked_batch = st.record_pipe_lines(&batch);
                        if masked_batch.len() > BATCH_MAX {
                            masked_batch.drain(..masked_batch.len() - BATCH_MAX);
                        }
                        if let Some(ref mut f) = st.sink {
                            f(PreviewOut::Lines(masked_batch));
                        }
                    }
                }
                // Both pipes reached their end.
                output_done.store(true, Ordering::SeqCst);
            });
        }
        {
            let (child, tree, exited, stopped, live, stream) =
                (child.clone(), tree.clone(), exited.clone(), stopped.clone(), self.live.clone(), stream.clone());
            thread::spawn(move || {
                let code = loop {
                    if let Ok(Some(st)) = child.lock().unwrap_or_else(|e| e.into_inner()).try_wait() {
                        break st.code();
                    }
                    thread::sleep(Duration::from_millis(40));
                };
                exited.store(true, Ordering::SeqCst);
                // What it started and left behind goes with it, so nothing of a preview runs on unseen after it ended.
                if let Some(t) = tree.as_ref() {
                    t.kill();
                }
                let deadline = Instant::now() + Duration::from_millis(800);
                while !output_done.load(Ordering::SeqCst) && Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(10));
                }
                // True when nobody can reach this record any more: its Exit went to a page, or a cleanup closed the stream
                // while this waiter had not yet set `exited` (the cleanup saw a live child, its hang-up found it gone, and it
                // left the record for us). A closed stream is not evictable and listing and adoption skip it, so keeping it
                // would hold its retained output until app exit.
                let delivered = {
                    let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
                    let exit = PreviewExit { code, stopped: stopped.load(Ordering::SeqCst) };
                    st.exit = Some(exit);
                    if let Some(mut f) = st.sink.take() {
                        st.closed = true;
                        f(PreviewOut::Exit { code: exit.code, stopped: exit.stopped });
                        true
                    } else {
                        st.closed
                    }
                };
                let mut map = live.lock().unwrap_or_else(|e| e.into_inner());
                if delivered {
                    map.remove(&id);
                } else {
                    // Cap exited-while-detached records so memory remains bounded even if no page reloads.
                    prune_detached_exited(&mut map);
                }
            });
        }
        Ok(id)
    }

    /// Current page-reload generation, captured synchronously by `preview_adopt` before dispatching blocking work so an
    /// outgoing page's queued adoption cannot attach to a newer reload generation.
    pub fn page_gen(&self) -> u64 {
        self.page_gen.load(Ordering::SeqCst)
    }

    /// Drops the outgoing page's channel sinks on main webview reload while keeping live preview processes running in
    /// the shell so the reloaded page can re-adopt them (item 269b).
    pub fn detach_pages(&self) {
        self.page_gen.fetch_add(1, Ordering::SeqCst);
        self.resets.fetch_add(1, Ordering::SeqCst);
        let streams: Vec<Arc<Mutex<StreamState>>> =
            self.live.lock().unwrap_or_else(|e| e.into_inner()).values().map(|l| l.stream.clone()).collect();
        for stream in streams {
            let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
            st.sink = None;
        }
    }

    /// Lists every detached preview whose lane folder still exists and passes [`lane_folder`] so a reloaded page can
    /// adopt matching previews and reap any orphans. Never returns environment variables or secrets.
    #[cfg(test)]
    pub fn list_detached(&self, home: &Path) -> Vec<ListedPreview> {
        self.list_detached_for(home, &[])
    }

    /// Lists the previews no page holds, with the caller's open lane folder spellings: resolves each through [`lane_folder`]
    /// so symlinked paths (for example `/var/...` vs `/private/var/...`) match the canonical `folder` identically to
    /// the close-except reset.
    pub fn list_detached_for(&self, home: &Path, folders: &[PathBuf]) -> Vec<ListedPreview> {
        let mut requested_by_canonical: HashMap<PathBuf, String> = HashMap::new();
        for raw in folders {
            if let Ok(canon) = lane_folder(home, raw) {
                requested_by_canonical.entry(canon).or_insert_with(|| raw.to_string_lossy().into_owned());
            }
        }
        let snapshot: Vec<(u32, PathBuf, String, u64, Option<String>, Arc<Mutex<StreamState>>)> = self
            .live
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|(id, l)| (*id, l.folder.clone(), l.label.clone(), l.since, l.session_key.clone(), l.stream.clone()))
            .collect();
        let mut out = Vec::new();
        for (id, folder, label, since, session_key, stream) in snapshot {
            if lane_folder(home, &folder).is_err() {
                continue;
            }
            let st = stream.lock().unwrap_or_else(|e| e.into_inner());
            if st.sink.is_none() && !st.closed {
                let matched_folder = requested_by_canonical.get(&folder).cloned();
                out.push(ListedPreview {
                    id,
                    folder: folder.to_string_lossy().into_owned(),
                    matched_folder,
                    label,
                    since,
                    session_key,
                    exited: st.exit.is_some(),
                });
            }
        }
        out.sort_by_key(|p| p.id);
        out
    }

    /// Reattaches `sink` to detached preview `id` for the current page generation.
    #[cfg(test)]
    pub fn adopt<F>(&self, home: &Path, id: u32, sink: F) -> Result<AdoptedPreview, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        self.adopt_for_page(home, id, self.page_gen(), sink)
    }

    /// Reattaches `sink` to detached preview `id` bound to `expected_gen` (captured before dispatching worker threads),
    /// returning its preserved loopback/address URL marker, masked output tail, and exit status if it ended while
    /// detached. Refuses with `not_a_lane` if the worktree vanished, `stale` if a newer reload began, `attached` if
    /// another listener already owns it, or `gone` if unknown or already reaped.
    pub fn adopt_for_page<F>(&self, home: &Path, id: u32, expected_gen: u64, sink: F) -> Result<AdoptedPreview, String>
    where
        F: FnMut(PreviewOut) + Send + 'static,
    {
        if self.page_gen.load(Ordering::SeqCst) != expected_gen {
            return Err("stale".into());
        }
        let found = self.live.lock().unwrap_or_else(|e| e.into_inner()).get(&id).map(|l| {
            (l.folder.clone(), l.label.clone(), l.since, l.session_key.clone(), l.stream.clone())
        });
        let Some((folder, label, since, session_key, stream)) = found else {
            return Err("gone".into());
        };
        lane_folder(home, &folder)?;
        let (url_lines, lines, exit) = {
            let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
            if self.page_gen.load(Ordering::SeqCst) != expected_gen {
                return Err("stale".into());
            }
            if st.closed {
                return Err("gone".into());
            }
            if st.sink.is_some() {
                return Err("attached".into());
            }
            let url_lines = st.url_lines();
            let lines: Vec<String> = st.lines.iter().cloned().collect();
            let exit = st.exit;
            if exit.is_some() {
                st.closed = true;
            } else {
                st.attached_reset = self.resets.load(Ordering::SeqCst);
                st.sink = Some(Box::new(sink));
            }
            (url_lines, lines, exit)
        };
        if exit.is_some() {
            self.live.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
        }
        Ok(AdoptedPreview {
            id,
            folder: folder.to_string_lossy().into_owned(),
            label,
            since,
            session_key,
            url_lines,
            lines,
            exit,
        })
    }

    /// Stop preview `id` and everything it started: `stopping` once the hang-up is sent (what still runs after the grace is
    /// killed), `gone` when it ended already or there is no such preview. Its end then says it was stopped.
    pub fn stop(&self, id: u32) -> &'static str {
        let found = self
            .live
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&id)
            .map(|l| (l.pid, l.child.clone(), l.tree.clone(), l.exited.clone(), l.stopped.clone(), l.stream.clone()));
        let Some((pid, child, tree, exited, stopped, stream)) = found else {
            return "gone";
        };
        if exited.load(Ordering::SeqCst) {
            stream.lock().unwrap_or_else(|e| e.into_inner()).closed = true;
            self.live.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
            return "gone";
        }
        if !hang_up(pid, &child, &stopped) {
            return "gone";
        }
        thread::spawn(move || finish(pid, &child, &tree, &exited, GRACE));
        "stopping"
    }

    /// Whether preview `id` runs as process `pid`: what keeps running names a preview by both, so its Stop reaches only the
    /// preview it listed.
    pub fn is(&self, id: u32, pid: u32) -> bool {
        self.live.lock().unwrap_or_else(|e| e.into_inner()).get(&id).is_some_and(|l| l.pid == pid && !l.exited.load(Ordering::SeqCst))
    }

    /// Stops every preview whose folder is not in `keep` (or whose worktree is no longer a valid lane folder), while
    /// preserving live previews belonging to kept lanes across a webview reload. An empty `keep` list stops everything.
    #[cfg(test)]
    pub fn close_except(&self, home: &Path, keep: &[PathBuf]) {
        if keep.is_empty() {
            self.close_all();
            return;
        }
        let ticket = self.reserve_reset();
        self.close_except_at(home, keep, ticket);
    }

    /// Takes the next reset ticket. A caller that queues its close work on a blocking worker takes the ticket when the
    /// request is dispatched and passes it to the ticketed close-except, so a request queued before a reload cannot run
    /// after the replacement page's reset holding the newest ticket and stop what that page kept.
    pub fn reserve_reset(&self) -> u64 {
        self.resets.fetch_add(1, Ordering::SeqCst) + 1
    }

    /// Closes the previews outside `keep`, with a ticket taken earlier by [`Previews::reserve_reset`]. A newer reset makes it stop at
    /// its first ticket check, before it stops or detaches anything.
    pub fn close_except_at(&self, home: &Path, keep: &[PathBuf], ticket: u64) {
        if keep.is_empty() {
            return;
        }
        let page_gen = self.page_gen.load(Ordering::SeqCst);
        let kept: HashSet<PathBuf> = keep.iter().filter_map(|p| lane_folder(home, p).ok()).collect();
        let all: Vec<(u32, PathBuf, u64, u32, Arc<Mutex<Child>>, Arc<Option<ProcessTree>>, Arc<AtomicBool>, Arc<AtomicBool>, Arc<Mutex<StreamState>>)> = self
            .live
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|(id, l)| (*id, l.folder.clone(), l.born_reset, l.pid, l.child.clone(), l.tree.clone(), l.exited.clone(), l.stopped.clone(), l.stream.clone()))
            .collect();

        let mut handles = Vec::new();
        let mut remove_ids = Vec::new();
        for (id, folder, born_reset, pid, child, tree, exited, stopped, stream) in all {
            if self.resets.load(Ordering::SeqCst) != ticket {
                break;
            }
            // Never detach or stop a preview started by or after this reset generation.
            if born_reset >= ticket {
                continue;
            }
            let keep_it = kept.contains(&folder) && lane_folder(home, &folder).is_ok();
            if keep_it {
                // Re-check reset and page generations under the stream lock so a preempted reset never clears a newer
                // page's adopted listener.
                let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
                if self.resets.load(Ordering::SeqCst) == ticket
                    && self.page_gen.load(Ordering::SeqCst) == page_gen
                    && st.attached_reset < ticket
                {
                    st.sink = None;
                }
                continue;
            }
            // Checked again under the stream lock, which adoption takes too: a newer reset that kept this preview and let the
            // replacement page adopt it makes this older reset leave it alone, and an adoption that comes after this check
            // waits for the lock until the hang-up below has been sent.
            let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
            if self.resets.load(Ordering::SeqCst) != ticket || st.attached_reset >= ticket {
                continue;
            }
            if exited.load(Ordering::SeqCst) {
                st.closed = true;
                remove_ids.push(id);
            } else if hang_up(pid, &child, &stopped) {
                handles.push(thread::spawn(move || finish(pid, &child, &tree, &exited, GRACE_ALL)));
                remove_ids.push(id);
            } else {
                st.closed = true;
                remove_ids.push(id);
            }
        }
        for h in handles {
            let _ = h.join();
        }
        if !remove_ids.is_empty() {
            let mut map = self.live.lock().unwrap_or_else(|e| e.into_inner());
            for id in remove_ids {
                if map.get(&id).is_some_and(|l| l.exited.load(Ordering::SeqCst)) {
                    map.remove(&id);
                }
            }
        }
    }

    /// Stop every preview, and wait until each has ended or been killed: the app quitting, or a reload with no lanes to
    /// keep.
    pub fn close_all(&self) {
        let ticket = self.reserve_reset();
        self.close_all_at(ticket);
    }

    /// [`Previews::close_all`] with a ticket taken earlier by [`Previews::reserve_reset`]: stops everything unless a newer
    /// reset has been reserved since or a page reload detached streams, which supersedes it.
    pub fn close_all_at(&self, ticket: u64) {
        self.close_all_at_for_page(ticket, None);
    }

    /// [`Previews::close_all_at`] scoped to an expected page reload generation captured synchronously before
    /// dispatching background cleanup work.
    pub fn close_all_at_for_page(&self, ticket: u64, expected_gen: Option<u64>) {
        if self.resets.load(Ordering::SeqCst) != ticket
            || expected_gen.is_some_and(|g| self.page_gen.load(Ordering::SeqCst) != g)
        {
            return;
        }
        let all: Vec<(u32, u32, Arc<Mutex<Child>>, Arc<Option<ProcessTree>>, Arc<AtomicBool>, Arc<AtomicBool>, Arc<Mutex<StreamState>>)> = self
            .live
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(|(id, l)| (*id, l.pid, l.child.clone(), l.tree.clone(), l.exited.clone(), l.stopped.clone(), l.stream.clone()))
            .collect();
        let mut handles = Vec::new();
        let mut dead_ids = Vec::new();
        for (id, pid, child, tree, exited, stopped, stream) in all {
            let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
            if self.resets.load(Ordering::SeqCst) != ticket
                || expected_gen.is_some_and(|g| self.page_gen.load(Ordering::SeqCst) != g)
            {
                break;
            }
            if exited.load(Ordering::SeqCst) {
                st.closed = true;
                dead_ids.push(id);
            } else if hang_up(pid, &child, &stopped) {
                handles.push(thread::spawn(move || finish(pid, &child, &tree, &exited, GRACE_ALL)));
                dead_ids.push(id);
            } else {
                st.closed = true;
                dead_ids.push(id);
            }
        }
        for h in handles {
            let _ = h.join();
        }
        if !dead_ids.is_empty() {
            let mut map = self.live.lock().unwrap_or_else(|e| e.into_inner());
            for id in dead_ids {
                if map.get(&id).is_some_and(|l| l.exited.load(Ordering::SeqCst)) {
                    map.remove(&id);
                }
            }
        }
    }

    /// Every preview still running: its id, its program's process id and its folder (what keeps running walks from these).
    pub fn roots(&self) -> Vec<(u32, u32, PathBuf, Option<u64>)> {
        self.live.lock().unwrap_or_else(|e| e.into_inner()).iter().filter(|(_, l)| !l.exited.load(Ordering::SeqCst)).map(|(id, l)| (*id, l.pid, l.folder.clone(), l.started)).collect()
    }

    #[cfg(test)]
    fn count(&self) -> usize {
        self.live.lock().unwrap_or_else(|e| e.into_inner()).len()
    }
}

/// Evicts the oldest exited-while-detached records past [`MAX_DETACHED_EXITED`] so memory stays bounded.
fn prune_detached_exited(map: &mut HashMap<u32, Live>) {
    // Only a stream that has recorded its final exit, has no page listening and is still open counts: the waiter sets
    // `exited` before it drains the output, and an attached preview must still deliver its last lines and `Exit`.
    fn evictable(l: &Live) -> bool {
        if !l.exited.load(Ordering::SeqCst) {
            return false;
        }
        let st = l.stream.lock().unwrap_or_else(|e| e.into_inner());
        st.exit.is_some() && st.sink.is_none() && !st.closed
    }
    let mut dead: Vec<u32> = map.iter().filter(|(_, l)| evictable(l)).map(|(id, _)| *id).collect();
    if dead.len() <= MAX_DETACHED_EXITED {
        return;
    }
    dead.sort_unstable();
    let drop_count = dead.len() - MAX_DETACHED_EXITED;
    for id in dead.into_iter().take(drop_count) {
        // Looked at again at the eviction itself, under the stream's lock, so a page that adopted it in between keeps it.
        let Some(stream) = map.get(&id).map(|l| l.stream.clone()) else { continue };
        let mut st = stream.lock().unwrap_or_else(|e| e.into_inner());
        if st.exit.is_some() && st.sink.is_none() && !st.closed {
            st.closed = true;
            map.remove(&id);
        }
    }
}

/// The hang-up to a preview's group, sent while its program is held, so the program cannot end and be reaped (and its
/// number go to another process) between the look and the signal. False when it had ended already.
fn hang_up(pid: u32, child: &Arc<Mutex<Child>>, stopped: &AtomicBool) -> bool {
    let mut c = child.lock().unwrap_or_else(|e| e.into_inner());
    if !matches!(c.try_wait(), Ok(None)) {
        return false;
    }
    stopped.store(true, Ordering::SeqCst);
    signal_group(Some(pid), false);
    true
}

/// After the hang-up: whatever still runs once `grace` has passed is killed, and the group with it.
fn finish(pid: u32, child: &Arc<Mutex<Child>>, tree: &Arc<Option<ProcessTree>>, exited: &AtomicBool, grace: Duration) {
    let deadline = Instant::now() + grace;
    while !exited.load(Ordering::SeqCst) && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(25));
    }
    if !exited.load(Ordering::SeqCst) {
        let mut c = child.lock().unwrap_or_else(|e| e.into_inner());
        match c.try_wait() {
            Ok(None) => {
                signal_group(Some(pid), true);
                let _ = c.kill();
                let _ = c.wait();
                exited.store(true, Ordering::SeqCst);
            }
            Ok(Some(_)) => {
                exited.store(true, Ordering::SeqCst);
            }
            Err(_) => {}
        }
    }
    if let Some(t) = tree.as_ref() {
        t.kill();
    }
}

// ---------------------------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn words(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    fn os(pairs: &[(&str, &str)]) -> Vec<(OsString, OsString)> {
        pairs.iter().map(|(k, v)| (OsString::from(k), OsString::from(v))).collect()
    }

    fn pairs(env: &[(OsString, OsString)]) -> Vec<(String, String)> {
        env.iter().map(|(k, v)| (k.to_string_lossy().into_owned(), v.to_string_lossy().into_owned())).collect()
    }

    #[test]
    fn only_the_sixteen_commands_the_page_can_choose_are_run() {
        for m in MANAGERS {
            for s in SCRIPTS {
                assert_eq!(check_argv(&words(&[m, "run", s])), Ok((m, s)), "{m} run {s}");
            }
        }
        for bad in [
            &[][..],
            &["pnpm"],
            &["pnpm", "run"],
            &["pnpm", "run", "build"],
            &["pnpm", "run", "deploy"],
            &["pnpm", "exec", "dev"],
            &["pnpm", "dev"],
            &["pnpm", "run", "dev", "--", "--host"],
            &["/opt/homebrew/bin/pnpm", "run", "dev"],
            &["sh", "-c", "pnpm run dev"],
            &["npx", "run", "dev"],
            &["pnpm;rm", "run", "dev"],
            &["Pnpm", "run", "dev"],
            &["pnpm", "RUN", "dev"],
            &["pnpm", "run", "dev "],
        ] {
            assert_eq!(check_argv(&words(bad)), Err("bad_command".to_string()), "{bad:?}");
        }
    }

    #[test]
    fn the_environment_starts_empty_and_takes_only_what_a_dev_server_needs_then_the_samples() {
        let app = os(&[
            ("HOME", "/Users/you"),
            ("USER", "you"),
            ("LOGNAME", "you"),
            ("SHELL", "/bin/zsh"),
            ("TMPDIR", "/var/folders/xy/T/"),
            ("LANG", "th_TH.UTF-8"),
            ("LC_ALL", "th_TH.UTF-8"),
            ("LC_CTYPE", "UTF-8"),
            ("TERM", "xterm-256color"),
            ("PATH", "/somewhere/else"),
            // what the person exported in their shell, and the app's own: none of it reaches a preview
            ("OPENAI_API_KEY", "sk-real-key-from-the-shell"),
            ("AWS_SECRET_ACCESS_KEY", "real"),
            ("PROMPTPAY_SHOP_ID", "0812345678"),
            ("NODE_OPTIONS", "--require /tmp/x.js"),
            ("DYLD_INSERT_LIBRARIES", "/tmp/x.dylib"),
            ("LC_", "not a category"),
            ("lc_all", "not one either"),
            ("MANUT_RUNTIME", "connected"),
        ]);
        let secrets = vec![("PROMPTPAY_SHOP_ID".to_string(), "0000000000".to_string()), ("STRIPE_SECRET_KEY".to_string(), "sample-stripe_secret_key".to_string())];
        assert_eq!(check_secrets(&secrets), Ok(()));
        let env = pairs(&preview_env(&app, "/opt/homebrew/bin:/usr/bin:/bin".into(), &secrets));
        let want: Vec<(String, String)> = [
            ("HOME", "/Users/you"),
            ("LANG", "th_TH.UTF-8"),
            ("LC_ALL", "th_TH.UTF-8"),
            ("LC_CTYPE", "UTF-8"),
            ("LOGNAME", "you"),
            ("PATH", "/opt/homebrew/bin:/usr/bin:/bin"),
            // the sample, set explicitly over the real one the app's environment had, so a .env file does not win either
            ("PROMPTPAY_SHOP_ID", "0000000000"),
            ("SHELL", "/bin/zsh"),
            ("STRIPE_SECRET_KEY", "sample-stripe_secret_key"),
            ("TERM", "dumb"),
            ("TMPDIR", "/var/folders/xy/T/"),
            ("USER", "you"),
        ]
        .iter()
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
        assert_eq!(env, want);
    }

    #[test]
    fn an_app_with_no_lang_gives_the_preview_the_one_a_chat_gets_and_no_secret_means_none_set() {
        let env = pairs(&preview_env(&os(&[("HOME", "/Users/you")]), "/usr/bin".into(), &[]));
        assert_eq!(env, [("HOME", "/Users/you"), ("LANG", "en_US.UTF-8"), ("PATH", "/usr/bin"), ("TERM", "dumb")].iter().map(|(k, v)| (k.to_string(), v.to_string())).collect::<Vec<_>>());
    }

    #[test]
    fn a_secret_cannot_take_the_name_of_what_the_preview_runs_with_nor_be_malformed() {
        let one = |n: &str, v: &str| check_secrets(&[(n.to_string(), v.to_string())]);
        for ok in ["API_KEY", "_TOKEN", "promptpay_shop_id", "A", "STRIPE_SECRET_KEY_2"] {
            assert_eq!(one(ok, "sample-value"), Ok(()), "{ok}");
        }
        for name in ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TMPDIR", "LANG", "TERM", "LC_ALL", "LC_CTYPE", "DYLD_INSERT_LIBRARIES", "LD_PRELOAD", "", "1KEY", "API-KEY", "A KEY", "KEY=1", "ÄPI_KEY"] {
            assert_eq!(one(name, "x"), Err("bad_env".to_string()), "{name:?}");
        }
        assert_eq!(one(&"K".repeat(SECRET_NAME_MAX + 1), "x"), Err("bad_env".to_string()));
        assert_eq!(one("API_KEY", "a\0b"), Err("bad_env".to_string()));
        assert_eq!(one("API_KEY", &"v".repeat(SECRET_VALUE_MAX + 1)), Err("bad_env".to_string()));
        let many: Vec<(String, String)> = (0..=SECRETS_MAX).map(|i| (format!("KEY_{i}"), "v".to_string())).collect();
        assert_eq!(check_secrets(&many), Err("bad_env".to_string()));
    }

    /// The page's own table (src/code/previewFrame.test.ts runs it against `loopbackUrl`), so the shell's rule and the page's
    /// are one rule: the address Open hands the browser is the address the frame may show.
    fn loopback_table() -> (Vec<String>, Vec<String>) {
        let table: serde_json::Value = serde_json::from_str(include_str!("../../src/code/__fixtures__/loopback.json")).unwrap();
        let list = |key: &str| table[key].as_array().unwrap().iter().map(|v| v.as_str().unwrap().to_string()).collect::<Vec<_>>();
        (list("ok"), list("bad"))
    }

    #[test]
    fn open_takes_only_an_address_of_this_computer_as_the_dev_url_reader_shows_one() {
        let (ok, bad) = loopback_table();
        assert!(ok.len() > 10 && bad.len() > 40);
        for url in &ok {
            assert!(loopback_url(url), "{url}");
        }
        for url in &bad {
            assert!(!loopback_url(url), "{url:?}");
        }
    }

    #[test]
    fn the_app_window_loads_its_own_pages_empty_frames_and_this_computers_addresses_and_nothing_else() {
        for url in [
            // the app's own page, as each system serves it, and its pages under it
            "tauri://localhost",
            "tauri://localhost/",
            "tauri://localhost/index.html?x=1#y",
            "http://tauri.localhost/",
            "https://tauri.localhost/settings",
            // a debug build's dev server
            "http://localhost:5207/",
            // the frame beside a lane, and a dev server's own pages in it
            "http://localhost:5173/",
            "http://localhost:5173/checkout?step=2#pay",
            "https://localhost:3000/@vite/client",
            "http://127.0.0.1:8080/admin",
            "http://[::1]:5173/about",
            "about:blank",
            "about:srcdoc",
            "about:blank#top",
        ] {
            assert!(app_window_may_load(url), "{url}");
        }
        for url in [
            "https://example.com/",
            "http://192.168.110.34:5382/other.html",
            "http://localhost.evil.example:5173/",
            "http://localhost:5173@evil.example/",
            "http://you@localhost:5173/",
            "http://0.0.0.0:5173/",
            "http://127.0.0.2:5173/",
            "http://localhost:0/",
            "http://localhost:65536/",
            "tauri://localhost.evil.example/",
            "tauri://localhost@evil.example/",
            "tauri://evil.example/",
            "http://tauri.localhost.evil.example/",
            "https://tauri.localhost:8443/",
            "ipc://localhost/preview_open",
            "asset://localhost/etc/passwd",
            "about:config",
            "data:text/html,<p>hi</p>",
            "blob:tauri://localhost/0f0f",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "manut://terminal/1",
            "ws://localhost:5173/",
            "",
        ] {
            assert!(!app_window_may_load(url), "{url}");
        }
        // every address Open takes, the window may show; any path on one is the dev server's own page
        let (ok, _) = loopback_table();
        for url in &ok {
            assert!(app_window_may_load(url), "{url}");
            assert!(app_window_may_load(&format!("{url}page?q=1")), "{url}page");
        }
    }

    #[test]
    fn the_frame_hook_holds_the_window_to_the_apps_pages_and_a_frame_to_loopback_ones_and_never_lets_more_through() {
        use crate::frame_hook::Navigating::{Frame, Page};
        let dev = Some("http://localhost:5207");
        // The window: the app's own pages, about:blank, and in a debug build the dev server that serves them.
        for url in ["tauri://localhost", "tauri://localhost/index.html?x=1#y", "http://tauri.localhost/", "https://tauri.localhost/settings", "about:blank", "about:blank#top"] {
            assert!(app_window_may_load_for(url, Page, None), "page {url}");
            assert!(app_window_may_load_for(url, Page, dev), "page {url}");
        }
        assert!(app_window_may_load_for("http://localhost:5207/", Page, dev));
        assert!(app_window_may_load_for("http://localhost:5207/settings?x=1", Page, dev));
        // ... and never a preview's page or any other address of this computer, nor the dev server in a release build.
        for url in ["http://localhost:5173/", "http://127.0.0.1:8080/admin", "http://[::1]:5173/about", "https://localhost:3000/", "http://localhost:52070/", "http://127.0.0.1:5207/", "about:srcdoc", "https://example.com/"] {
            assert!(!app_window_may_load_for(url, Page, dev), "page {url}");
        }
        assert!(!app_window_may_load_for("http://localhost:5207/", Page, None));
        // A frame: empty frames and loopback pages, the preview's own and the dev server's pages in it.
        for url in ["about:blank", "about:srcdoc", "http://localhost:5173/", "http://localhost:5173/checkout?step=2#pay", "https://localhost:3000/@vite/client", "http://127.0.0.1:8080/admin", "http://[::1]:5173/about"] {
            assert!(app_window_may_load_for(url, Frame, dev), "frame {url}");
        }
        // ... and never the app's own pages, the dev server that serves them in a debug build, or another site.
        for url in ["tauri://localhost", "tauri://localhost/index.html", "http://tauri.localhost/", "https://tauri.localhost/", "http://localhost:5207/", "http://localhost:5207/settings", "https://example.com/", "http://192.168.110.34:5382/"] {
            assert!(!app_window_may_load_for(url, Frame, dev), "frame {url}");
        }
        assert!(app_window_may_load_for("http://localhost:5207/", Frame, None), "with no dev server, 5207 is only a port");
        // Widen nothing: whatever either side lets through, wry's hook's one rule lets through too.
        let (ok, bad) = loopback_table();
        let mut every: Vec<String> = ok.iter().chain(bad.iter()).cloned().collect();
        for url in ["tauri://localhost.evil.example/", "tauri://localhost@evil.example/", "ipc://localhost/preview_open", "asset://localhost/etc/passwd",
            "data:text/html,<p>hi</p>", "blob:tauri://localhost/0f0f", "file:///etc/passwd", "javascript:alert(1)", "about:config", "", "http://localhost:5207@evil.example/"] {
            every.push(url.to_owned());
        }
        for url in &every {
            for navigating in [Page, Frame] {
                for dev in [None, dev] {
                    if app_window_may_load_for(url, navigating, dev) {
                        assert!(app_window_may_load(url), "{navigating:?} {url} is let through only where wry's hook lets it");
                    }
                }
            }
        }
    }

    #[test]
    fn lines_are_split_cut_and_read_as_what_shows_last() {
        let mut l = Lines::default();
        let mut out = Vec::new();
        l.push(b"  VITE v7.1.2  ready\r\n  \x1b[32m\xe2\x9e\x9c\x1b[39m  Local:   http://localhost:", &mut out);
        l.push(b"5173/\nbuilding 10%\rbuilding 90%\rbuilt\nhalf a line", &mut out);
        l.end(&mut out);
        assert_eq!(out, ["  VITE v7.1.2  ready", "  \x1b[32m\u{279c}\x1b[39m  Local:   http://localhost:5173/", "built", "half a line"]);

        let mut l = Lines::default();
        let mut out = Vec::new();
        let long = vec![b'x'; LINE_BYTES * 3];
        l.push(&long, &mut out);
        l.push(b"\nnext\n", &mut out);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0].len(), LINE_BYTES);
        assert_eq!(out[1], "next");
    }

    // ---- folders --------------------------------------------------------------------------------------------------

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("manut-preview-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d.canonicalize().unwrap()
    }

    /// A home with a lane's folder in it (`~/.manut/lanes/web-app/promptpay-qr`) and the developer's own folder beside it.
    fn home_with_lane(name: &str) -> (PathBuf, PathBuf, PathBuf) {
        let home = tmp(name);
        let lane = home.join(".manut").join("lanes").join("web-app").join("promptpay-qr");
        fs::create_dir_all(lane.join("apps").join("web")).unwrap();
        let own = home.join("code").join("web-app");
        fs::create_dir_all(&own).unwrap();
        (home, lane, own)
    }

    #[test]
    fn only_a_lanes_own_folder_or_one_inside_it_is_a_place_for_a_preview() {
        let (home, lane, own) = home_with_lane("folders");
        assert_eq!(lane_folder(&home, &lane), Ok(lane.clone()));
        assert_eq!(lane_folder(&home, &lane.join("apps/web")), Ok(lane.join("apps/web")));
        let refused = Err("not_a_lane".to_string());
        // the developer's own folder, the lanes' folder itself and a project's folder of lanes, a relative path, a file
        assert_eq!(lane_folder(&home, &own), refused);
        assert_eq!(lane_folder(&home, &home.join(".manut/lanes")), refused);
        assert_eq!(lane_folder(&home, &home.join(".manut/lanes/web-app")), refused);
        assert_eq!(lane_folder(&home, Path::new("web-app/promptpay-qr")), refused);
        assert_eq!(lane_folder(&home, &lane.join("..").join("..").join("..").join("..").join("code").join("web-app")), refused);
        fs::write(lane.join("package.json"), "{}").unwrap();
        assert_eq!(lane_folder(&home, &lane.join("package.json")), refused);
        assert_eq!(lane_folder(&home, &home.join(".manut/lanes/web-app/gone")), refused);
        // a link in the lanes' folder that points at the developer's folder is the developer's folder
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&own, home.join(".manut/lanes/web-app/linked")).unwrap();
            assert_eq!(lane_folder(&home, &home.join(".manut/lanes/web-app/linked")), refused);
        }
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn reading_a_lane_gives_its_package_json_its_root_names_and_its_env_example_and_never_follows_a_link() {
        let (home, lane, own) = home_with_lane("read");
        assert_eq!(read(&home, &own), Err("not_a_lane".to_string()));
        assert_eq!(read(&home, &lane), Ok(Project { package_json: None, files: vec!["apps".into()], env_example: None }));
        fs::write(lane.join("package.json"), r#"{"scripts":{"dev":"vite"}}"#).unwrap();
        fs::write(lane.join("pnpm-lock.yaml"), "lockfileVersion: '9.0'\n").unwrap();
        fs::write(lane.join(".env.example"), "STRIPE_SECRET_KEY=\n").unwrap();
        assert_eq!(
            read(&home, &lane),
            Ok(Project {
                package_json: Some(r#"{"scripts":{"dev":"vite"}}"#.into()),
                files: vec![".env.example".into(), "apps".into(), "package.json".into(), "pnpm-lock.yaml".into()],
                env_example: Some("STRIPE_SECRET_KEY=\n".into()),
            })
        );
        // a link where package.json or .env.example would be is not read: package.json is then unreadable, the example none
        let secret = own.join("id_rsa");
        fs::write(&secret, "PRIVATE").unwrap();
        fs::remove_file(lane.join("package.json")).unwrap();
        fs::remove_file(lane.join(".env.example")).unwrap();
        std::os::unix::fs::symlink(&secret, lane.join("package.json")).unwrap();
        std::os::unix::fs::symlink(&secret, lane.join(".env.example")).unwrap();
        let p = read(&home, &lane).unwrap();
        assert_eq!(p.package_json, Some(String::new()));
        assert_eq!(p.env_example, None);
        // too big to read is unreadable too
        fs::remove_file(lane.join("package.json")).unwrap();
        fs::write(lane.join("package.json"), vec![b' '; PACKAGE_MAX as usize + 1]).unwrap();
        assert_eq!(read(&home, &lane).unwrap().package_json, Some(String::new()));
        let _ = fs::remove_dir_all(&home);
    }

    // ---- real runs ------------------------------------------------------------------------------------------------

    /// What a preview's sink got, and a way to wait for it.
    #[derive(Clone, Default)]
    struct Got(Arc<Mutex<Vec<PreviewOut>>>);

    impl Got {
        fn sink(&self) -> impl FnMut(PreviewOut) + Send + 'static {
            let got = self.0.clone();
            move |o| got.lock().unwrap().push(o)
        }
        fn lines(&self) -> Vec<String> {
            self.0.lock().unwrap().iter().flat_map(|o| if let PreviewOut::Lines(l) = o { l.clone() } else { vec![] }).collect()
        }
        fn exit(&self) -> Option<PreviewOut> {
            self.0.lock().unwrap().iter().find(|o| matches!(o, PreviewOut::Exit { .. })).cloned()
        }
        fn wait(&self, what: &str, until: impl Fn(&Got) -> bool) {
            let deadline = Instant::now() + Duration::from_secs(20);
            while !until(self) {
                assert!(Instant::now() < deadline, "waited for {what}: {:?}", self.0.lock().unwrap());
                thread::sleep(Duration::from_millis(20));
            }
        }
    }

    /// A stand-in for a package manager in the lane: a shell script that does what `script` says, given its own name and the
    /// words `run <script>`.
    #[cfg(unix)]
    fn manager(home: &Path, script: &str) -> PathBuf {
        let bin = home.join("bin");
        fs::create_dir_all(&bin).unwrap();
        let p = bin.join("pnpm");
        crate::test_programs::write_program(&p, format!("#!/bin/sh\n{script}\n"), 0o755);
        p
    }

    #[cfg(unix)]
    fn alive(pid: u32) -> bool {
        unsafe { libc::kill(pid as libc::pid_t, 0) == 0 }
    }

    const PACKAGE: &str = r#"{"scripts":{"dev":"vite"}}"#;

    #[test]
    #[cfg(unix)]
    fn a_preview_runs_in_its_lane_with_its_own_words_and_environment_and_stop_ends_its_whole_group() {
        let (home, lane, _) = home_with_lane("run");
        fs::write(lane.join("package.json"), PACKAGE).unwrap();
        // it says where it is and what it was given, then starts a helper of its own (a dev server's `node` under `pnpm`)
        let program = manager(&home, "echo \"args $*\"\necho \"cwd $(pwd -P)\"\n/usr/bin/env | /usr/bin/sort\n/bin/sleep 300 &\necho \"helper $!\"\necho \"  Local:   http://localhost:5173/\"\nwait");
        let previews = Previews::default();
        let got = Got::default();
        let secrets = vec![("PROMPTPAY_SHOP_ID".to_string(), "0000000000".to_string())];
        let id = previews.start_with(&lane, &program, "dev", format!("{}:/usr/bin:/bin", program.parent().unwrap().display()).into(), PACKAGE, &secrets, got.sink()).unwrap();
        got.wait("its address", |g| g.lines().iter().any(|l| l.contains("http://localhost:5173/")));
        let lines = got.lines();
        assert!(lines.contains(&"args run dev".to_string()), "{lines:?}");
        assert!(lines.contains(&format!("cwd {}", lane.display())), "{lines:?}");
        // the environment it got: what a dev server needs, and the sample over everything else
        let env: Vec<&String> = lines.iter().filter(|l| l.contains('=') && !l.starts_with(' ')).collect();
        let names: Vec<&str> = env.iter().map(|l| l.split('=').next().unwrap()).collect();
        assert!(lines.contains(&"PROMPTPAY_SHOP_ID=0000000000".to_string()), "{lines:?}");
        assert!(lines.contains(&"TERM=dumb".to_string()), "{lines:?}");
        assert!(names.contains(&"PATH") && names.contains(&"LANG"), "{names:?}");
        for name in &names {
            assert!(PASSED.contains(name) || is_locale(name) || ["PATH", "TERM", "PROMPTPAY_SHOP_ID", "PWD", "SHLVL", "OLDPWD", "_"].contains(name), "{name} reached the preview: {lines:?}");
        }
        // cargo's own variables are in this test's environment and must not be in the preview's
        assert!(std::env::var_os("CARGO_PKG_NAME").is_some());
        assert!(!names.iter().any(|n| n.starts_with("CARGO") || n.starts_with("RUST")), "{names:?}");

        let helper: u32 = lines.iter().find_map(|l| l.strip_prefix("helper ")).unwrap().trim().parse().unwrap();
        let roots = previews.roots();
        assert_eq!(roots.len(), 1);
        let (rid, pid, folder, started) = roots[0].clone();
        assert!(started.is_some());
        assert_eq!((rid, folder), (id, lane.clone()));
        assert!(previews.is(id, pid) && !previews.is(id, pid + 1) && !previews.is(id + 1, pid));
        assert!(alive(pid) && alive(helper));

        assert_eq!(previews.stop(id), "stopping");
        got.wait("its end", |g| g.exit().is_some());
        assert!(matches!(got.exit(), Some(PreviewOut::Exit { stopped: true, .. })), "{:?}", got.exit());
        let deadline = Instant::now() + Duration::from_secs(5);
        while (alive(helper) || alive(pid)) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!alive(helper), "the helper it started outlived Stop");
        assert!(previews.roots().is_empty());
        assert_eq!(previews.stop(id), "gone");
        // nothing after its end
        let n = got.0.lock().unwrap().len();
        thread::sleep(Duration::from_millis(150));
        assert_eq!(got.0.lock().unwrap().len(), n);
        let deadline = Instant::now() + Duration::from_secs(2);
        while previews.count() > 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(previews.count(), 0);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_preview_that_ends_by_itself_says_its_code_and_was_not_stopped() {
        let (home, lane, _) = home_with_lane("ends");
        fs::write(lane.join("package.json"), PACKAGE).unwrap();
        let program = manager(&home, "echo 'Error: Cannot find module vite' >&2\nexit 3");
        let previews = Previews::default();
        let got = Got::default();
        previews.start_with(&lane, &program, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], got.sink()).unwrap();
        got.wait("its end", |g| g.exit().is_some());
        assert_eq!(got.exit(), Some(PreviewOut::Exit { code: Some(3), stopped: false }));
        assert_eq!(got.lines(), ["Error: Cannot find module vite"]);
        assert!(previews.roots().is_empty());
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_preview_starts_only_from_the_package_json_the_page_read_and_once_per_lane() {
        let (home, lane, _) = home_with_lane("once");
        fs::write(lane.join("package.json"), PACKAGE).unwrap();
        let program = manager(&home, "/bin/sleep 300");
        let previews = Previews::default();
        // Kit changed the scripts after the page read them: the page must read them again
        let edited = r#"{"scripts":{"dev":"vite","predev":"vercel deploy --prod"}}"#;
        fs::write(lane.join("package.json"), edited).unwrap();
        assert_eq!(previews.start_with(&lane, &program, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], |_| {}), Err("changed".to_string()));
        assert_eq!(previews.count(), 0);
        fs::write(lane.join("package.json"), PACKAGE).unwrap();
        let first = Got::default();
        let id = previews.start_with(&lane, &program, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], first.sink()).unwrap();
        // one preview per lane: a second start there is refused while the first runs, wherever in the lane it is asked
        assert_eq!(previews.start_with(&lane, &program, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], |_| {}), Err("running".to_string()));
        previews.close_all();
        first.wait("its end", |g| g.exit().is_some());
        assert!(matches!(first.exit(), Some(PreviewOut::Exit { stopped: true, .. })));
        assert!(previews.roots().is_empty());
        // and again, once it has ended
        let again = Got::default();
        let id2 = previews.start_with(&lane, &program, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], again.sink()).unwrap();
        assert_ne!(id, id2);
        assert_eq!(previews.stop(id2), "stopping");
        again.wait("its end", |g| g.exit().is_some());
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn start_refuses_a_folder_that_is_not_a_lane_a_command_it_cannot_run_and_a_bad_secret_before_anything_runs() {
        let (home, lane, own) = home_with_lane("refuse");
        fs::write(own.join("package.json"), PACKAGE).unwrap();
        fs::write(lane.join("package.json"), PACKAGE).unwrap();
        let previews = Previews::default();
        let dev = words(&["pnpm", "run", "dev"]);
        assert_eq!(previews.start(&home, &own, &dev, PACKAGE, &[], |_| {}), Err("not_a_lane".to_string()));
        assert_eq!(previews.start(&home, &lane, &words(&["pnpm", "run", "build"]), PACKAGE, &[], |_| {}), Err("bad_command".to_string()));
        assert_eq!(previews.start(&home, &lane, &dev, PACKAGE, &[("PATH".into(), "/tmp".into())], |_| {}), Err("bad_env".to_string()));
        assert_eq!(previews.count(), 0);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn valid_session_key_accepts_only_bounded_agent_or_term_keys() {
        for ok in ["agent:s1", "agent:s99999", "term:s1", "term:s42"] {
            assert!(valid_session_key(ok), "{ok}");
        }
        for bad in [
            "",
            "agent:",
            "agent:s",
            "term:s",
            "other:s1",
            "agent:s1/../../x",
            "agent:s1\n",
            "agent:1",
            &format!("agent:s{}", "1".repeat(SESSION_KEY_MAX)),
        ] {
            assert!(!valid_session_key(bad), "{bad:?}");
        }
    }

    #[test]
    #[cfg(unix)]
    fn reload_detach_keeps_matching_lane_reaps_orphans_and_adopts_live_output() {
        let (home, lane_a, _) = home_with_lane("adopt-live");
        let lane_b = home.join(".manut").join("lanes").join("web-app").join("orphan-lane");
        fs::create_dir_all(&lane_b).unwrap();
        fs::write(lane_a.join("package.json"), PACKAGE).unwrap();
        fs::write(lane_b.join("package.json"), PACKAGE).unwrap();
        // Print the dev server URL early, then flood more than HISTORY_LINES lines so the URL leaves the tail, then wait
        // on a trigger file before printing one post-reload line so we verify live streaming after adoption.
        let trigger = lane_a.join("continue");
        let script = format!(
            "echo '  Local:   http://localhost:5173/'\ni=0\nwhile [ $i -lt 230 ]; do echo \"log-$i\"; i=$((i+1)); done\necho 'READY_BEFORE_RELOAD'\nwhile [ ! -f '{}' ]; do /bin/sleep 0.05; done\necho 'AFTER_RELOAD'\n/bin/sleep 300",
            trigger.display()
        );
        let prog_a = manager(&home, &script);
        let bin_b = home.join("bin-b");
        fs::create_dir_all(&bin_b).unwrap();
        let prog_b = bin_b.join("pnpm");
        crate::test_programs::write_program(&prog_b, "#!/bin/sh\n/bin/sleep 300\n", 0o755);

        let previews = Previews::default();
        let got_a = Got::default();
        let id_a = previews
            .start_with_meta(&lane_a, &prog_a, "dev", format!("{}:/usr/bin:/bin", prog_a.parent().unwrap().display()).into(), PACKAGE, &[], "pnpm run dev", Some("agent:s7"), None, got_a.sink())
            .unwrap();
        let id_b = previews
            .start_with_meta(&lane_b, &prog_b, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", Some("agent:s8"), None, |_| {})
            .unwrap();
        got_a.wait("pre-reload marker", |g| g.lines().iter().any(|l| l == "READY_BEFORE_RELOAD"));

        // Page reloads: sinks detach, then the new page keeps only lane_a and reaps orphan lane_b.
        previews.detach_pages();
        previews.close_except(&home, std::slice::from_ref(&lane_a));

        // Orphan lane_b was stopped and removed; lane_a is still alive and listed as detached.
        assert_eq!(previews.stop(id_b), "gone");
        let listed = previews.list_detached(&home);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, id_a);
        assert_eq!(listed[0].folder, lane_a.to_string_lossy());
        assert_eq!(listed[0].label, "pnpm run dev");
        assert_eq!(listed[0].session_key.as_deref(), Some("agent:s7"));
        assert!(!listed[0].exited);

        // Adopt lane_a into the new page: early URL line survives past 200 log lines, and live output flows to new sink.
        let adopted_got = Got::default();
        let snap = previews.adopt(&home, id_a, adopted_got.sink()).unwrap();
        assert_eq!(snap.id, id_a);
        assert_eq!(snap.exit, None);
        assert_eq!(snap.lines.len(), HISTORY_LINES);
        assert_eq!(snap.lines.last().map(String::as_str), Some("READY_BEFORE_RELOAD"));
        assert!(snap.url_lines.iter().any(|l| l.contains("http://localhost:5173/")), "{:?}", snap.url_lines);
        // Once attached, a second adopt is refused and list_detached no longer returns it.
        assert_eq!(previews.adopt(&home, id_a, |_| {}), Err("attached".to_string()));
        assert!(previews.list_detached(&home).is_empty());

        // Trigger output after reload and verify it reaches the new sink and not the detached one.
        let old_count = got_a.lines().len();
        fs::write(&trigger, "go").unwrap();
        adopted_got.wait("post-reload line", |g| g.lines().iter().any(|l| l == "AFTER_RELOAD"));
        assert_eq!(got_a.lines().len(), old_count, "detached sink received lines after reload");

        previews.close_all();
        adopted_got.wait("close_all exit", |g| g.exit().is_some());
        assert!(previews.roots().is_empty());
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_close_except_queued_before_a_newer_reset_stops_nothing() {
        let (home, lane_a, _) = home_with_lane("stale-ticket");
        let lane_b = home.join(".manut").join("lanes").join("web-app").join("other-lane");
        fs::create_dir_all(&lane_b).unwrap();
        fs::write(lane_b.join("package.json"), PACKAGE).unwrap();
        let bin = home.join("bin-t");
        fs::create_dir_all(&bin).unwrap();
        let prog = bin.join("pnpm");
        crate::test_programs::write_program(&prog, "#!/bin/sh\n/bin/sleep 300\n", 0o755);
        let previews = Previews::default();
        let id_b = previews.start_with_meta(&lane_b, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", Some("agent:s9"), None, |_| {}).unwrap();

        // The older request took its ticket at dispatch; a newer page's reset was taken before the older worker ran.
        let old = previews.reserve_reset();
        let _newer = previews.reserve_reset();
        previews.close_except_at(&home, std::slice::from_ref(&lane_a), old);
        assert_eq!(previews.count(), 1, "the stale request stopped a preview");

        // The same request with the newest ticket does stop the preview that no kept lane names.
        let fresh = previews.reserve_reset();
        previews.close_except_at(&home, std::slice::from_ref(&lane_a), fresh);
        assert_eq!(previews.stop(id_b), "gone");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_close_all_queued_before_a_newer_reset_stops_nothing_and_a_current_one_stops_all() {
        let (home, lane_a, _) = home_with_lane("stale-close-all");
        fs::write(lane_a.join("package.json"), PACKAGE).unwrap();
        let bin = home.join("bin-ca");
        fs::create_dir_all(&bin).unwrap();
        let prog = bin.join("pnpm");
        crate::test_programs::write_program(&prog, "#!/bin/sh\n/bin/sleep 300\n", 0o755);
        let previews = Previews::default();
        let id = previews.start_with_meta(&lane_a, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", None, None, |_| {}).unwrap();

        // An empty-keep request waiting in the queue took its ticket at dispatch; a newer reset (which kept the preview) came after.
        let old = previews.reserve_reset();
        let _newer = previews.reserve_reset();
        previews.close_all_at(old);
        assert_eq!(previews.roots().len(), 1, "the stale empty-keep request stopped a preview");

        let fresh = previews.reserve_reset();
        previews.close_all_at(fresh);
        assert_eq!(previews.stop(id), "gone");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_close_all_dispatched_before_a_reload_does_not_stop_detached_previews() {
        let (home, lane_a, _) = home_with_lane("reload-close-all");
        fs::write(lane_a.join("package.json"), PACKAGE).unwrap();
        let bin = home.join("bin-rca");
        fs::create_dir_all(&bin).unwrap();
        let prog = bin.join("pnpm");
        crate::test_programs::write_program(&prog, "#!/bin/sh\n/bin/sleep 300\n", 0o755);
        let previews = Previews::default();
        let id = previews.start_with_meta(&lane_a, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", None, None, |_| {}).unwrap();

        let old_gen = previews.page_gen();
        let old_ticket = previews.reserve_reset();
        previews.detach_pages();
        previews.close_all_at_for_page(old_ticket, Some(old_gen));
        assert_eq!(previews.roots().len(), 1, "stale pre-reload cleanup stopped a detached preview");

        let cur_gen = previews.page_gen();
        let cur_ticket = previews.reserve_reset();
        previews.close_all_at_for_page(cur_ticket, Some(cur_gen));
        assert_eq!(previews.stop(id), "gone");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_start_dispatched_before_a_reload_is_refused_and_leaves_no_process() {
        let (home, lane_a, _) = home_with_lane("start-straddles-reload");
        fs::write(lane_a.join("package.json"), PACKAGE).unwrap();
        let bin = home.join("bin-sr");
        fs::create_dir_all(&bin).unwrap();
        let prog = bin.join("pnpm");
        crate::test_programs::write_program(&prog, "#!/bin/sh\n/bin/sleep 300\n", 0o755);
        let previews = Previews::default();
        let dispatched_at = previews.page_gen();
        previews.detach_pages();
        let r = previews.start_with_meta(&lane_a, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", None, Some(dispatched_at), |_| {});
        assert_eq!(r, Err("reloaded".to_string()));
        assert_eq!(previews.count(), 0, "a start of the outgoing page was listed with its sink");
        assert!(previews.roots().is_empty());
        // A start dispatched by the current page still runs.
        let id = previews.start_with_meta(&lane_a, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", None, Some(previews.page_gen()), |_| {}).unwrap();
        assert_eq!(previews.stop(id), "stopping");
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn a_close_except_does_not_stop_a_preview_a_newer_page_attached_at_this_ticket() {
        let (home, lane_a, _) = home_with_lane("attached-at-ticket");
        let lane_b = home.join(".manut").join("lanes").join("web-app").join("other-lane-2");
        fs::create_dir_all(&lane_b).unwrap();
        fs::write(lane_b.join("package.json"), PACKAGE).unwrap();
        let bin = home.join("bin-at");
        fs::create_dir_all(&bin).unwrap();
        let prog = bin.join("pnpm");
        crate::test_programs::write_program(&prog, "#!/bin/sh\n/bin/sleep 300\n", 0o755);
        let previews = Previews::default();
        let id_b = previews.start_with_meta(&lane_b, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", None, None, |_| {}).unwrap();
        let ticket = previews.reserve_reset();
        // An adoption that completed first records the reset it attached at; the older worker then finds it attached.
        previews.live.lock().unwrap().get(&id_b).unwrap().stream.lock().unwrap().attached_reset = ticket;
        previews.close_except_at(&home, std::slice::from_ref(&lane_a), ticket);
        assert_eq!(previews.roots().len(), 1, "the reset stopped a preview a page had adopted");
        previews.close_all();
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    #[cfg(unix)]
    fn pruning_counts_only_closed_out_detached_streams() {
        let mut map: HashMap<u32, Live> = HashMap::new();
        let mut streams = Vec::new();
        for id in 1..=(MAX_DETACHED_EXITED as u32 + 1) {
            let mut child = Command::new("/bin/sh").args(["-c", "exit 0"]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().unwrap();
            let pid = child.id();
            let _ = child.wait();
            let stream = Arc::new(Mutex::new(StreamState::new(Box::new(|_| {}), 0)));
            // Id 1 is the one still delivering: `exited` is set, but its exit is not recorded and its page is attached.
            if id != 1 {
                let mut st = stream.lock().unwrap();
                st.sink = None;
                st.exit = Some(PreviewExit { code: Some(0), stopped: false });
            }
            streams.push(stream.clone());
            map.insert(id, Live {
                pid, started: None, folder: PathBuf::from(format!("/tmp/lane-p-{id}")), label: "pnpm run dev".into(), since: id as u64,
                session_key: None, born_reset: 0, child: Arc::new(Mutex::new(child)), tree: Arc::new(None),
                exited: Arc::new(AtomicBool::new(true)), stopped: Arc::new(AtomicBool::new(false)), stream,
            });
        }
        // MAX_DETACHED_EXITED records are eligible, so none is evicted, and the attached one is untouched.
        prune_detached_exited(&mut map);
        assert_eq!(map.len(), MAX_DETACHED_EXITED + 1);
        assert!(!streams[0].lock().unwrap().closed, "an attached stream was closed by the cap");
    }

    /// A cleanup that read `exited` as false, found its hang-up too late and closed the stream leaves the record to the
    /// waiter, which must remove it: a closed stream is neither listed, adopted nor evicted (item 269b, CodeRabbit round 4).
    #[test]
    #[cfg(unix)]
    fn waiter_removes_a_record_a_cleanup_closed_before_the_exit_was_recorded() {
        let (home, lane, _) = home_with_lane("closed-race");
        fs::write(lane.join("package.json"), PACKAGE).unwrap();
        let trigger = lane.join("die");
        let prog = manager(&home, &format!("echo 'BOOT'\nwhile [ ! -f '{}' ]; do /bin/sleep 0.05; done\nexit 3", trigger.display()));
        let previews = Previews::default();
        let got = Got::default();
        let id = previews.start_with_meta(&lane, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", None, None, got.sink()).unwrap();
        got.wait("boot", |g| g.lines().iter().any(|l| l == "BOOT"));
        previews.detach_pages();
        let stream = previews.live.lock().unwrap().get(&id).unwrap().stream.clone();
        {
            // Held across the child's exit, so the waiter reaches the stream after the cleanup's close and not before it.
            let mut st = stream.lock().unwrap();
            st.closed = true;
            fs::write(&trigger, "now").unwrap();
            let deadline = Instant::now() + Duration::from_secs(10);
            while !previews.live.lock().unwrap().get(&id).is_some_and(|l| l.exited.load(Ordering::SeqCst)) && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(20));
            }
            st.closed = true;
        }
        let deadline = Instant::now() + Duration::from_secs(10);
        while previews.count() != 0 && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(previews.count(), 0, "a closed, exited record stayed in the map");
    }

    #[test]
    #[cfg(unix)]
    fn reload_delivers_detached_exit_and_refuses_removed_worktree() {
        let (home, lane_a, _) = home_with_lane("adopt-exit");
        let lane_gone = home.join(".manut").join("lanes").join("web-app").join("removed-lane");
        fs::create_dir_all(&lane_gone).unwrap();
        fs::write(lane_a.join("package.json"), PACKAGE).unwrap();
        fs::write(lane_gone.join("package.json"), PACKAGE).unwrap();

        let trigger = lane_a.join("die");
        let prog_a = manager(
            &home,
            &format!("echo 'BOOT'\nwhile [ ! -f '{}' ]; do /bin/sleep 0.05; done\necho 'CRASHED' >&2\nexit 7", trigger.display()),
        );
        let bin_g = home.join("bin-g");
        fs::create_dir_all(&bin_g).unwrap();
        let prog_g = bin_g.join("pnpm");
        crate::test_programs::write_program(&prog_g, "#!/bin/sh\n/bin/sleep 300\n", 0o755);

        let previews = Previews::default();
        let got_a = Got::default();
        let id_a = previews
            .start_with_meta(&lane_a, &prog_a, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", Some("term:s3"), None, got_a.sink())
            .unwrap();
        let id_g = previews
            .start_with_meta(&lane_gone, &prog_g, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", Some("agent:s4"), None, |_| {})
            .unwrap();
        got_a.wait("boot", |g| g.lines().iter().any(|l| l == "BOOT"));

        // Detach on reload, let lane_a crash while detached, and delete lane_gone's worktree from disk.
        previews.detach_pages();
        fs::write(&trigger, "now").unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        while previews.list_detached(&home).iter().find(|p| p.id == id_a).is_none_or(|p| !p.exited) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        let _ = fs::remove_dir_all(&lane_gone);

        // Deleted worktree is neither listed nor adoptable, and close_except reaps its live process.
        assert!(!previews.list_detached(&home).iter().any(|p| p.id == id_g));
        assert_eq!(previews.adopt(&home, id_g, |_| {}), Err("not_a_lane".to_string()));
        previews.close_except(&home, &[lane_a.clone(), lane_gone.clone()]);
        assert_eq!(previews.stop(id_g), "gone");

        // Adopting the detached-exited lane_a delivers its final lines and exit code, then removes the record.
        let snap = previews.adopt(&home, id_a, |_| {}).unwrap();
        assert_eq!(snap.exit, Some(PreviewExit { code: Some(7), stopped: false }));
        assert!(snap.lines.iter().any(|l| l == "CRASHED"), "{:?}", snap.lines);
        assert_eq!(previews.adopt(&home, id_a, |_| {}), Err("gone".to_string()));
        assert_eq!(previews.count(), 0);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn stream_state_preserves_loopback_url_past_early_urls_and_masks_secrets() {
        // Assemble the synthetic fixture at runtime so secret-scanning never mistakes a test token for a real key.
        let fake_secret = ["sk", "_live_", "51AbCdEfGhIjKlMnOpQrStUvWxYz123456"].concat();
        let secret_prefix = &fake_secret[..16];
        let mut state = StreamState::new(Box::new(|_| {}), 0);
        // Six early documentation/dependency URLs must not crowd out a later loopback preview address.
        let mut lines: Vec<String> = (1..=6).map(|i| format!("docs: https://docs.example.com/guide/{i}")).collect();
        lines.push("  \x1b[32m➜\x1b[39m  Local:   \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m".to_string());
        lines.push(format!("leaked key: {fake_secret}"));
        lines.extend((0..=HISTORY_LINES).map(|i| format!("tail-line-{i}")));
        state.record_lines(&lines);

        assert_eq!(state.lines.len(), HISTORY_LINES);
        assert_eq!(state.lines.front().map(String::as_str), Some("tail-line-1"));
        assert_eq!(state.lines.back().map(String::as_str), Some("tail-line-200"));
        assert_eq!(state.url_lines(), vec!["http://localhost:5173/".to_string()]);
        assert!(!state.lines.iter().any(|l| l.contains(secret_prefix)));

        // A server that prints only a non-loopback address (plus a secret) retains a masked address marker past 200 lines.
        let mut non_local = StreamState::new(Box::new(|_| {}), 0);
        let mut remote_lines = vec![format!("Network: http://192.168.1.5:5173/ token={fake_secret}")];
        remote_lines.extend((0..=HISTORY_LINES).map(|i| format!("noise-{i}")));
        non_local.record_lines(&remote_lines);
        let urls = non_local.url_lines();
        assert_eq!(urls.len(), 1);
        assert!(urls[0].contains("http://192.168.1.5:5173/"), "{urls:?}");
        assert!(!urls[0].contains(secret_prefix), "{urls:?}");

        // Multi-byte UTF-8 directly before short schemes or http:// must never panic on a char boundary.
        assert_eq!(extract_loopback_dev_url("➜http://localhost:5173/"), Some("http://localhost:5173/".to_string()));
        assert_eq!(extract_loopback_dev_url("➜ftp://example.com"), None);
        assert!(has_printed_address("➜ftp://example.com"));
        // A scheme after `-` or `.` still has a word boundary before its first letter, as the JavaScript rule reads it.
        assert!(has_printed_address("-http://192.168.1.5:5173/"));
        assert!(has_printed_address("1.https://example.com/"));
        assert!(!has_printed_address("a_http://"));
        assert!(!has_printed_address("1://x"));
        assert_eq!(extract_loopback_dev_url("สวัสดีhttp://127.0.0.1:8080/ok"), Some("http://localhost:8080/".to_string()));

        // Secrets in the live tail itself are masked before entering StreamState.
        let mut tail_state = StreamState::new(Box::new(|_| {}), 0);
        let tail_out = tail_state.record_lines(&[format!("STRIPE_SECRET_KEY={fake_secret}")]);
        assert_eq!(tail_state.lines.len(), 1);
        assert_eq!(tail_out, vec![tail_state.lines[0].clone()]);
        assert!(!tail_state.lines[0].contains(secret_prefix), "live tail must mask secret prefix");
    }

    #[test]
    fn stream_state_redacts_multiline_key_block_across_batches_and_preserves_diagnostics() {
        let mut state = StreamState::new(Box::new(|_| {}), 0);
        let begin = ["-----BEGIN ", "RSA PRIVATE KEY-----"].concat();
        let body_a = "MIIEowIBAAKCAQEA7V5k9exampleSecretBodyLineOne1234";
        let body_b = "Proc-Type: 4,ENCRYPTED";
        let end = ["-----END ", "RSA PRIVATE KEY-----"].concat();

        let batch1 = state.record_lines(&[begin.clone(), body_a.to_string()]);
        assert_eq!(batch1, vec![crate::mask::mask_secrets(&begin), "••••".to_string()]);

        let batch2 = state.record_lines(&[
            body_b.to_string(),
            end.clone(),
            "ready: listening on http://127.0.0.1:5173/".to_string(),
        ]);
        assert_eq!(
            batch2,
            vec![
                "••••".to_string(),
                crate::mask::mask_secrets(&end),
                "ready: listening on http://127.0.0.1:5173/".to_string(),
            ]
        );
        assert!(!state.lines.iter().any(|l| l.contains(body_a) || l.contains("Proc-Type")));
        assert_eq!(state.url_lines(), vec!["http://localhost:5173/".to_string()]);
    }

    /// A body line with blanks after its base64, which most PEM readers ignore, keeps the key block open (CodeRabbit on #1092):
    /// it and the body line after it are masked. Refused, the padded line ended the block, and both showed.
    #[test]
    fn stream_state_keeps_a_key_block_open_across_a_body_line_padded_with_blanks() {
        let mut state = StreamState::new(Box::new(|_| {}), 0);
        let begin = ["-----BEGIN ", "RSA PRIVATE KEY-----"].concat();
        let body_a = "MIIEowIBAAKCAQEA7V5k9exampleSecretBodyLineOne1234";
        let body_b = "MIIEowIBAAKCAQEA7V5k9exampleSecretBodyLineTwo5678";

        let out = state.record_lines(&[begin.clone(), format!("{body_a}  \t"), body_b.to_string()]);
        assert_eq!(out, vec![crate::mask::mask_secrets(&begin), "••••".to_string(), "••••".to_string()]);
        assert!(!state.lines.iter().any(|l| l.contains("SecretBodyLine")));
    }

    #[test]
    fn stream_state_keeps_stdout_and_stderr_key_block_state_separate() {
        let mut state = StreamState::new(Box::new(|_| {}), 0);
        let begin = ["-----BEGIN ", "RSA PRIVATE KEY-----"].concat();
        let body = "MIIEowIBAAKCAQEA7V5k9exampleSecretBodyLineOne1234";
        let end = ["-----END ", "RSA PRIVATE KEY-----"].concat();

        let out = state.record_pipe_lines(&[
            (Pipe::Stdout, begin.clone()),
            (Pipe::Stderr, "Retrying in 2s".to_string()),
            (Pipe::Stdout, body.to_string()),
            (Pipe::Stdout, end.clone()),
        ]);
        assert_eq!(
            out,
            vec![
                crate::mask::mask_secrets(&begin),
                "Retrying in 2s".to_string(),
                "••••".to_string(),
                crate::mask::mask_secrets(&end),
            ]
        );
        assert!(!state.lines.iter().any(|l| l.contains(body)));
    }

    #[test]
    #[cfg(unix)]
    fn detached_exited_cap_evicts_oldest_past_limit() {
        let mut map = HashMap::new();
        let mut streams = Vec::new();
        for id in 1..=(MAX_DETACHED_EXITED as u32 + 1) {
            let mut child = Command::new("/bin/sh")
                .args(["-c", "exit 0"])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap();
            let pid = child.id();
            let _ = child.wait();
            let stream = Arc::new(Mutex::new(StreamState::new(Box::new(|_| {}), 0)));
            {
                let mut st = stream.lock().unwrap();
                st.sink = None;
                st.exit = Some(PreviewExit { code: Some(0), stopped: false });
            }
            streams.push((id, stream.clone()));
            map.insert(
                id,
                Live {
                    pid,
                    started: None,
                    folder: PathBuf::from(format!("/tmp/lane-{id}")),
                    label: "pnpm run dev".into(),
                    since: id as u64,
                    session_key: None,
                    born_reset: 0,
                    child: Arc::new(Mutex::new(child)),
                    tree: Arc::new(None),
                    exited: Arc::new(AtomicBool::new(true)),
                    stopped: Arc::new(AtomicBool::new(false)),
                    stream,
                },
            );
        }

        prune_detached_exited(&mut map);
        assert_eq!(map.len(), MAX_DETACHED_EXITED);
        assert!(!map.contains_key(&1), "oldest detached exited preview should be evicted");
        assert!(streams[0].1.lock().unwrap().closed, "evicted stream should be marked closed");
        for id in 2..=(MAX_DETACHED_EXITED as u32 + 1) {
            assert!(map.contains_key(&id), "newer exited preview {id} should remain");
        }
    }

    #[test]
    #[cfg(unix)]
    fn adopt_for_page_refuses_stale_gen_and_list_detached_for_matches_symlinked_folder() {
        let (home, lane_a, _) = home_with_lane("adopt-symlink");
        fs::write(lane_a.join("package.json"), PACKAGE).unwrap();
        let link_home = home.parent().unwrap().join(format!("link-{}", home.file_name().unwrap().to_string_lossy()));
        let _ = fs::remove_file(&link_home);
        std::os::unix::fs::symlink(&home, &link_home).unwrap();
        let symlinked_lane = link_home.join(".manut").join("lanes").join("web-app").join("promptpay-qr");

        let prog = manager(&home, "echo 'Local: http://localhost:5173/'\n/bin/sleep 300");
        let previews = Previews::default();
        let got = Got::default();
        let id = previews
            .start_with_meta(&lane_a, &prog, "dev", "/usr/bin:/bin".into(), PACKAGE, &[], "pnpm run dev", Some("agent:s1"), None, got.sink())
            .unwrap();
        got.wait("url", |g| g.lines().iter().any(|l| l.contains("5173")));

        let old_gen = previews.page_gen();
        previews.detach_pages();
        // A queued adopt from the outgoing page (carrying old_gen) is refused as stale without touching the live preview.
        assert_eq!(previews.adopt_for_page(&home, id, old_gen, |_| {}), Err("stale".to_string()));

        // Listing with a symlinked lane spelling returns matched_folder so the page matches canonical paths identically to reset.
        let listed = previews.list_detached_for(&home, &[symlinked_lane.clone()]);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, id);
        assert_eq!(listed[0].matched_folder.as_deref(), Some(symlinked_lane.to_string_lossy().as_ref()));

        // Adopting with the current generation succeeds.
        let cur_gen = previews.page_gen();
        let snap = previews.adopt_for_page(&home, id, cur_gen, |_| {}).unwrap();
        assert_eq!(snap.id, id);

        previews.close_all();
        let _ = fs::remove_file(&link_home);
        let _ = fs::remove_dir_all(&home);
    }
}
