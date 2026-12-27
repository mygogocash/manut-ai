//! What one chat may look at and do on this Mac, and every check on the way, with the Mac itself behind [`Desk`] so the
//! tests drive it with a stand-in and nothing here touches the real screen.
//!
//! A chat's agent reaches six tools (their names are Orca's commands, as MCP tools): `list_windows` and
//! `get_app_state` look; `click`, `set_value`, `press_key` and `choose_menu_item` act. Each call passes here twice:
//!
//! 1. **When the agent asks** ([`Room::ask`], from Claude Code's permission request, `tap.rs`). Listing the apps is
//!    free. Looking at an app the person already let this chat look at is free; looking at any other app is a card
//!    ("Let the agent look at TextEdit in this chat?"). Every action is a card that names the app, the window, the
//!    control and the text or key exactly. A target computer use never touches is refused here, before any card.
//! 2. **When it runs** ([`Room::run`], from the MCP server through the shell's socket, `hub.rs`). A look runs only for
//!    an app the person allowed in this chat. An action runs only with a yes the person gave on its card for exactly
//!    that call ([`Room::answered`]), used once and gone, within [`GRANT_TTL`]; it is checked again against the Mac as
//!    it is now (the same control, still not a password field, the app still allowed, the screen not locked) and acts
//!    on the very control the card named. So a rule in the person's own Claude Code settings that would let a tool run
//!    unasked does not let it act: with no yes here, it is refused.
//!
//! What an app says about itself is the app's own words, and a web page in an allowed browser chooses its controls' names
//! freely. So every name, title and value shown or compared is first stripped of invisible format characters
//! ([`clean`]), text to type that holds any is refused, the card says that a control's name comes from the app, and a
//! yes is bound to more than the name: the control's window, its place in that window's tree and its position and size
//! on screen at the moment of the ask ([`Place`]), checked again just before acting.
//!
//! Never, for a look or an action: Manut AI's own windows and web pages, in any app (an agent must not read or answer
//! its own asks: [`own_window`]), System Settings, the places macOS keeps passwords (Keychain Access, Passwords) and the prompts where macOS asks for a
//! password, a fingerprint or a permission ([`REFUSED`]); what a password field holds; anything while the screen is
//! locked or another person's session is in front.

use std::any::Any;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

use super::keys::{self, Chord, Keyboard};
use super::places;
use super::risk;

/// A control on the Mac, as the desk holds it (an accessibility element there, a number in a test).
pub type Handle = Arc<dyn Any + Send + Sync>;

/// A running app with at least one window.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct App {
    pub pid: i32,
    pub name: String,
    /// Its bundle identifier, or empty when it has none.
    pub bundle: String,
    /// The program file it runs, or empty when that cannot be read.
    pub path: String,
    /// It runs as this user (its real and effective user both).
    pub mine: bool,
}

/// One element of a window's accessibility tree, in the order the tree is walked.
#[derive(Clone)]
pub struct Node {
    pub depth: usize,
    /// The accessibility role and subrole (`AXButton`, `AXSecureTextField`).
    pub role: String,
    pub subrole: String,
    /// What the control is called: its title, else its description, else its placeholder.
    pub label: String,
    /// What it holds. Never read for a password field, by the desk, and dropped here again if one ever came.
    pub value: Option<String>,
    pub enabled: bool,
    /// The address it shows, as the app gives it: a web area's page (`AXURL`), a window's document (`AXDocument`).
    pub address: Option<String>,
    pub handle: Handle,
}

impl Node {
    /// A password field: macOS marks it with the secure text field role or subrole.
    pub fn secure(&self) -> bool {
        self.role == SECURE || self.subrole == SECURE
    }
}

/// Where a control is, as the Mac says now: what a yes is bound to besides the control's role and name, because a web
/// page can keep those while it changes what the control does. An action whose control moved or changed place since the
/// ask is refused and asked again. It cannot see a page change what a click does while keeping all of these; the card
/// says that a control's name is the app's own.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Place {
    /// The number of the window it is in (`_AXUIElementGetWindow`), when the Mac says it.
    pub window: Option<u32>,
    /// Its index among its siblings at each level, from the window down.
    pub path: Vec<usize>,
    /// Its position and size on screen in whole points (x, y, width, height), when the Mac says them.
    pub frame: Option<[i64; 4]>,
}

/// A window as the Mac says it is now.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Win {
    /// Its number (`_AXUIElementGetWindow`), which stays the window's own while its title changes; None when the Mac
    /// does not say it.
    pub number: Option<u32>,
    pub title: String,
    /// The addresses it shows where the control is: the window's document (`AXDocument`) and the page of each web area
    /// that holds the control (`AXURL`), as the app gives them.
    pub addresses: Vec<String>,
}

/// Where an app's key presses go now, as the Mac says: the window that has the keyboard, and the control focused in
/// it with its place, or None when the window itself has the focus.
#[derive(Clone)]
pub struct Focus {
    pub window: Win,
    pub control: Option<(Node, Place)>,
}

/// The ranges of Unicode's general category Cf (format characters: the bidi embeddings, overrides, marks and isolates,
/// zero-width spaces and joiners, the byte order mark, tags and the rest), as Unicode 18.0 lists them (read from Node's
/// ICU on 25 Nov 2026 with `/\p{Cf}/u`).
const FORMAT: [(char, char); 21] = [
    ('\u{AD}', '\u{AD}'),
    ('\u{600}', '\u{605}'),
    ('\u{61C}', '\u{61C}'),
    ('\u{6DD}', '\u{6DD}'),
    ('\u{70F}', '\u{70F}'),
    ('\u{890}', '\u{891}'),
    ('\u{8E2}', '\u{8E2}'),
    ('\u{180E}', '\u{180E}'),
    ('\u{200B}', '\u{200F}'),
    ('\u{202A}', '\u{202E}'),
    ('\u{2060}', '\u{2064}'),
    ('\u{2066}', '\u{206F}'),
    ('\u{FEFF}', '\u{FEFF}'),
    ('\u{FFF9}', '\u{FFFB}'),
    ('\u{110BD}', '\u{110BD}'),
    ('\u{110CD}', '\u{110CD}'),
    ('\u{13430}', '\u{1343F}'),
    ('\u{1BCA0}', '\u{1BCA3}'),
    ('\u{1D173}', '\u{1D17A}'),
    ('\u{E0001}', '\u{E0001}'),
    ('\u{E0020}', '\u{E007F}'),
];

/// An invisible format character (general category Cf), which can make text read otherwise than it is.
pub fn format_char(c: char) -> bool {
    FORMAT.iter().any(|(a, b)| (*a..=*b).contains(&c))
}

/// `t` without its invisible format characters: what an app says, as a card or the tree may show it.
pub fn clean(t: &str) -> String {
    t.chars().filter(|c| !format_char(*c)).collect()
}

/// Apple's `kAXSecureTextFieldSubrole`.
pub const SECURE: &str = "AXSecureTextField";

/// What the Mac answers, behind one interface so the tests use a stand-in (`mac.rs` is the real one).
pub trait Desk: Send + Sync {
    /// Whether macOS lets this app use accessibility, read without asking (`AXIsProcessTrusted`).
    fn accessibility(&self) -> bool;
    /// Whether macOS lets this app capture the screen, read without asking (`CGPreflightScreenCaptureAccess`).
    fn screen(&self) -> bool;
    /// The screen is locked or asleep, or this person's session is not the one in front, or that cannot be told.
    fn locked(&self) -> bool;
    /// This app's own process.
    fn own_pid(&self) -> i32;
    /// The running apps that have a window.
    fn apps(&self) -> Vec<App>;
    /// The titles of an app's windows, frontmost first.
    fn windows(&self, pid: i32) -> Result<Vec<String>, String>;
    /// Window `window` (0-based) of app `pid`: its stable window number, title, and verified document and top-level
    /// web-area addresses, failing closed if the address walk hits [`MAX_ADDRESS_SCAN`] or [`MAX_DEPTH`] or an
    /// accessibility read fails.
    fn window_state(&self, pid: i32, window: usize) -> Result<Win, String>;
    /// Current state of app `pid`'s window with stable number `id`, failing if that window closed or its address scan
    /// is incomplete.
    fn window_state_by_id(&self, pid: i32, id: u32) -> Result<Win, String>;
    /// Window `window` (0-based) of app `pid`, walked to at most [`MAX_NODES`] elements and [`MAX_DEPTH`] levels.
    fn tree(&self, pid: i32, window: usize) -> Result<Vec<Node>, String>;
    /// App `pid`'s window with stable number `id`, walked to at most [`MAX_NODES`] elements and [`MAX_DEPTH`] levels.
    fn tree_by_id(&self, pid: i32, id: u32) -> Result<Vec<Node>, String>;
    /// A PNG picture of window `window` (0-based), used by the deliberate snapshot key (`snap.rs`).
    #[cfg(any(target_os = "macos", test))]
    fn picture(&self, pid: i32, window: usize) -> Result<Vec<u8>, String>;
    /// A PNG picture of app `pid`'s window with stable number `id`, failing if that window no longer belongs to `pid`.
    fn picture_by_id(&self, pid: i32, id: u32) -> Result<Vec<u8>, String>;
    /// The control read again now, or None when it is gone.
    fn again(&self, handle: &Handle) -> Option<Node>;
    /// Where the control is now (its window's number, its place in the window's tree, its frame), or None when that
    /// cannot be told.
    fn place(&self, handle: &Handle) -> Option<Place>;
    /// The window the control is in now, its title and the addresses it shows there, or None when that cannot be told.
    fn window_of(&self, handle: &Handle) -> Option<Win>;
    /// A PNG picture of the part of window `place.window` that `place.frame` covers: the control as it looks.
    fn snapshot(&self, place: &Place) -> Result<Vec<u8>, String>;
    /// Where the app's key presses go now: the window that has the keyboard and the control focused in it, or None when
    /// that cannot be told.
    fn focus(&self, pid: i32) -> Option<Focus>;
    /// The app that has the keyboard on this Mac now (the system-wide `AXFocusedApplication`), by its process, or None
    /// when that cannot be told. A snapshot (`snap.rs`) reads the window of this app.
    #[cfg(any(target_os = "macos", test))]
    fn front(&self) -> Option<i32>;
    fn press(&self, handle: &Handle) -> Result<(), String>;
    fn set_value(&self, handle: &Handle, text: &str) -> Result<(), String>;
    /// The keyboard layout in use and the others the person has turned on, read fresh (`keys.rs`).
    fn keyboard(&self) -> Result<Keyboard, String>;
    /// Presses `chord` as the key with virtual key code `code`, found on the layout in use ([`Chord::code`]).
    fn key(&self, pid: i32, chord: &Chord, code: u16) -> Result<(), String>;
    fn menu(&self, pid: i32, path: &[String]) -> Result<(), String>;
}

/// The most elements a look reads, the deepest level, and the chrome-element budget for verifying page addresses.
pub const MAX_NODES: usize = 400;
pub const MAX_DEPTH: usize = 30;
#[cfg(any(target_os = "macos", test))]
pub const MAX_ADDRESS_SCAN: usize = 600;
/// How long a yes waits for its action: Claude Code calls the tool as soon as it has the answer.
pub const GRANT_TTL: Duration = Duration::from_secs(120);
/// The longest text `set_value` types, a label or a value shown, and a menu item's name.
pub const TEXT_CHARS: usize = 2_000;
const SHOWN_CHARS: usize = 200;
/// The largest control a card shows a picture of, in points, and the largest picture: a small likeness, not a window.
const CARD_PICTURE_POINTS: (i64, i64) = (640, 320);
const CARD_PICTURE_BYTES: usize = 256 * 1024;
const MENU_ITEM_CHARS: usize = 100;
const MENU_DEPTH: usize = 6;

pub const LIST: &str = "list_windows";
pub const LOOK: &str = "get_app_state";
pub const CLICK: &str = "click";
pub const SET: &str = "set_value";
pub const KEY: &str = "press_key";
pub const MENU: &str = "choose_menu_item";
/// The tools that change something: each one a card, a yes and one run.
pub const WRITES: [&str; 4] = [CLICK, SET, KEY, MENU];

/// Manut AI's own bundle identifier (`tauri.conf.json`).
pub const OWN_BUNDLE: &str = "xyz.manut.desktop";

/// The apps computer use never looks at or works, each with the words a refusal uses. Bundle identifiers read from
/// this Mac's own `Info.plist` files (macOS 27.2): System Settings, the two places passwords are kept, the login and
/// lock screen and the screen saver, and every prompt where macOS asks for a password, Touch ID, a permission or an
/// "open anyway", with the two helpers that draw the password and Touch ID sheets (XPC services, which the rule in
/// [`refused`] for macOS's own programs covers too).
pub const REFUSED: [(&str, &str); 15] = [
    ("com.apple.systempreferences", "System Settings"),
    ("com.apple.keychainaccess", "Keychain Access, where macOS keeps passwords"),
    ("com.apple.Passwords", "Passwords, where macOS keeps passwords"),
    ("com.apple.security.Keychain-Circle-Notification", "a keychain prompt"),
    ("com.apple.loginwindow", "the login and lock screen"),
    ("com.apple.ScreenSaver.Engine", "the screen saver"),
    ("com.apple.SecurityAgent", "a password prompt"),
    ("com.apple.LocalAuthentication.UIAgent", "a Touch ID or password prompt"),
    ("com.apple.LocalAuthenticationRemoteService", "a Touch ID or password prompt"),
    ("com.apple.SecurityAgentHelper.arm64", "a password prompt"),
    ("com.apple.SecurityAgentHelper.x86_64", "a password prompt"),
    ("com.apple.tcc.AuthorizationPromptService", "a permission prompt"),
    ("com.apple.accessibility.universalAccessAuthWarn", "the Accessibility permission prompt"),
    ("com.apple.UserNotificationCenter", "a system alert"),
    ("com.apple.coreservices.uiagent", "a prompt about opening an app or file"),
];

/// Why Manut AI's own windows and pages are never looked at or worked.
const OWN: &str = "Manut AI's own windows and pages, where you are asked before anything acts";

/// Another copy of Manut AI, which shows asks as this one does: a bundle identifier of Manut AI's (`xyz.manut.`), a
/// name that is Manut AI's, or its program (`manut`, as a build that is not a bundle runs it).
fn own_program(app: &App) -> bool {
    let bundle = app.bundle.to_ascii_lowercase();
    let name = clean(&app.name).trim().to_lowercase();
    let program = app.path.rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    bundle == OWN_BUNDLE || bundle.starts_with("xyz.manut.") || name == "manut" || name.contains("manut ai") || program == "manut"
}

/// The titles Manut AI's own windows and web pages set (`apps/desktop/index.html`, and each page's `documentTitle` in
/// `apps/web/src/{approve,delete,join,app}/strings.ts`, the web being English only), lowercased: a window whose title
/// holds any of them shows where the person answers an ask.
/// The old "shop" titles stay beside the new ones, so a page or a tab still showing the earlier words is still known as ours.
const OWN_TITLES: [&str; 6] = ["manut ai", "approve a reply", "delete your workspace's data", "join a workspace", "delete your shop's data", "join a shop"];

/// The host Manut AI's web pages are served from (`WEB_ORIGIN`, `apps/api/wrangler.jsonc`), and its subdomains.
const OWN_HOST: &str = "manut.xyz";

/// The paths of the pages that answer an ask with a link alone (`apps/web/src/router.tsx`): approve a reply, delete the
/// shop's data, join a shop. On any host, since a page can be served from a preview or from this Mac while developing.
const LINK_PATHS: [&str; 3] = ["/approve/", "/delete/", "/join/"];

/// How many times encoded text is decoded before the room stops: text still encoded past this is not ordinary, so a word
/// of it is hidden whole and an address of it counts as Manut AI's own.
const DECODE_ROUNDS: usize = 8;

fn hex_value(b: u8) -> Option<u8> {
    (b as char).to_digit(16).map(|v| v as u8)
}

/// The ASCII character an escape at the start of `s` names, and how many bytes the escape takes: `%XX` (an address),
/// `&#NN;`, `&#xHH;`, `&sol;` and `&bsol;` (a page's source; a number's `;` may be left out, as browsers allow), and
/// `\uXXXX`, `\xHH` and `\/` (JSON and script). Only ASCII counts: the link paths are ASCII.
fn escape_at(s: &[u8]) -> Option<(u8, usize)> {
    match s {
        [b'%', a, b, ..] => Some((hex_value(*a)? << 4 | hex_value(*b)?, 3)),
        [b'\\', b'/', ..] => Some((b'/', 2)),
        [b'\\', b'x' | b'X', a, b, ..] => {
            let v = hex_value(*a)? << 4 | hex_value(*b)?;
            (v < 0x80).then_some((v, 4))
        }
        [b'\\', b'u' | b'U', a, b, c, d, ..] => {
            let v = [a, b, c, d].iter().try_fold(0u32, |acc, x| Some(acc << 4 | u32::from(hex_value(**x)?)))?;
            (v < 0x80).then_some((v as u8, 6))
        }
        [b'&', b's', b'o', b'l', b';', ..] => Some((b'/', 5)),
        [b'&', b'b', b's', b'o', b'l', b';', ..] => Some((b'\\', 6)),
        [b'&', b'#', rest @ ..] => {
            let (hex, digits) = match rest {
                [b'x' | b'X', d @ ..] => (true, d),
                d => (false, d),
            };
            let n = digits.iter().take_while(|c| if hex { c.is_ascii_hexdigit() } else { c.is_ascii_digit() }).count();
            if n == 0 || n > 7 {
                return None;
            }
            let v = u32::from_str_radix(std::str::from_utf8(&digits[..n]).ok()?, if hex { 16 } else { 10 }).ok()?;
            let semicolon = usize::from(digits.get(n) == Some(&b';'));
            (v < 0x80).then_some((v as u8, 2 + usize::from(hex) + n + semicolon))
        }
        _ => None,
    }
}

/// One round of decoding `bytes`, each output byte with the index in the original text where its encoding began (`from`
/// gives that for `bytes`); and whether anything was decoded.
fn decode_once(bytes: &[u8], from: &[usize]) -> (Vec<u8>, Vec<usize>, bool) {
    let (mut out, mut at, mut changed, mut i) = (Vec::with_capacity(bytes.len()), Vec::with_capacity(bytes.len()), false, 0);
    while i < bytes.len() {
        let (byte, taken) = escape_at(&bytes[i..]).inspect(|_| changed = true).unwrap_or((bytes[i], 1));
        out.push(byte);
        at.push(from[i]);
        i += taken;
    }
    (out, at, changed)
}

/// `raw` decoded until nothing changes, with where each byte began in `raw`; `None` when it is still encoded after
/// `DECODE_ROUNDS` rounds.
fn decode_all(raw: &[u8]) -> Option<(Vec<u8>, Vec<usize>)> {
    let (mut bytes, mut from) = (raw.to_vec(), (0..raw.len()).collect::<Vec<_>>());
    for _ in 0..DECODE_ROUNDS {
        let (next, at, changed) = decode_once(&bytes, &from);
        if !changed {
            return Some((bytes, from));
        }
        (bytes, from) = (next, at);
    }
    (!decode_once(&bytes, &from).2).then_some((bytes, from))
}

/// Decoded text as a browser reads an address: lower case, and a backslash read as a slash.
fn normalized(bytes: &[u8]) -> Vec<u8> {
    bytes.iter().map(|b| if *b == b'\\' { b'/' } else { b.to_ascii_lowercase() }).collect()
}

/// The host(s) and path read from an address after decoding (`decode_all`) and normalizing (`normalized`): `hosts`
/// holds the host of the fully decoded address and, when different, the decoded host from the raw authority so
/// percent-encoded slashes in userinfo (such as `https://x%2fy@bank.example/`) cannot mask the true host.
pub(crate) struct DecodedAddress {
    pub hosts: Vec<String>,
    pub path: String,
}

/// Splits the host (without userinfo, port or trailing dots) and path (without query or fragment) from a lowercased,
/// slash-normalized address string.
fn split_host_and_path(a: &str) -> (&str, &str) {
    let rest = a.split_once("://").map_or(a, |(_, r)| r);
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(end);
    let host = authority
        .rsplit('@')
        .next()
        .unwrap_or("")
        .split(':')
        .next()
        .unwrap_or("")
        .trim_end_matches('.');
    let path = tail.split(['?', '#']).next().unwrap_or("");
    (host, path)
}

/// Strips invisible format characters and WHATWG URL tab/newline characters, and folds Unicode dot separators and
/// fullwidth ASCII characters into their ASCII equivalents.
fn tidy_address_str(s: &str) -> String {
    clean(s)
        .chars()
        .filter(|c| !matches!(c, '\t' | '\r' | '\n'))
        .map(|c| match c {
            '\u{3002}' | '\u{FF0E}' | '\u{FF61}' => '.',
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(u32::from(c) - 0xFEE0).unwrap_or(c),
            _ => c,
        })
        .collect()
}

/// Decodes `address` once for both `own_address` and `places::refused_address`: strips invisible format characters and
/// WHATWG URL tab/newline characters (both before and after decoding, so `%E2%80%8B` and fullwidth escapes are folded),
/// runs `decode_all` up to `DECODE_ROUNDS` rounds, also reads the host from `tauri::Url::parse` (for browser-accepted
/// forms such as `https:/host/` and `https:///host/`), and returns `None` if anything stays encoded past `DECODE_ROUNDS`.
pub(crate) fn decoded_address(address: &str) -> Option<DecodedAddress> {
    let cleaned = tidy_address_str(address);
    let (decoded, _) = decode_all(cleaned.as_bytes())?;
    let full = tidy_address_str(&String::from_utf8_lossy(&normalized(&decoded))).trim().to_string();
    let (full_host, path) = split_host_and_path(&full);
    let mut hosts = Vec::with_capacity(4);
    let mut push_host = |raw: &str| {
        let h = tidy_address_str(raw).to_ascii_lowercase();
        let h = h.trim().trim_end_matches('.');
        if !h.is_empty() && !hosts.iter().any(|existing| existing == h) {
            hosts.push(h.to_string());
        }
    };
    push_host(full_host);
    // Also read hosts as WHATWG URL parsing sees them (handles `https:/host/`, `https:///host/`, etc.).
    for candidate in [cleaned.as_str(), full.as_str()] {
        if let Ok(url) = tauri::Url::parse(candidate) {
            if let Some(h) = url.host_str() {
                push_host(h);
            }
        }
    }
    // Also read the host from the raw authority before decoding `%2f`/`%3f`/`%23`, then decode that host, so an
    // encoded delimiter inside userinfo cannot move the authority boundary past the real host.
    let raw_norm = String::from_utf8_lossy(&normalized(cleaned.as_bytes())).trim().to_string();
    let (raw_host, _) = split_host_and_path(&raw_norm);
    if let Some((raw_dec, _)) = decode_all(raw_host.as_bytes()) {
        let raw_text = tidy_address_str(&String::from_utf8_lossy(&normalized(&raw_dec)));
        let h = raw_text
            .trim()
            .rsplit('@')
            .next()
            .unwrap_or("")
            .split(':')
            .next()
            .unwrap_or("")
            .trim_end_matches('.');
        push_host(h);
    }
    Some(DecodedAddress { hosts, path: path.to_string() })
}

/// Whether `host` equals `domain` or is a subdomain of `domain` (never a suffix like `notexample.com`).
pub(crate) fn host_matches(host: &str, domain: &str) -> bool {
    !host.is_empty()
        && !domain.is_empty()
        && (host == domain
            || (host.len() > domain.len()
                && host.ends_with(domain)
                && host.as_bytes()[host.len() - domain.len() - 1] == b'.'))
}

/// Whether `address` is one of Manut AI's own web pages: any page of its host, or a link page on any host. It is read
/// decoded, as a browser reads it (`%61pprove`, `d%65v.manut.xyz`, a backslash for a slash); one still encoded after
/// `DECODE_ROUNDS` counts as Manut AI's own.
pub fn own_address(address: &str) -> bool {
    let Some(decoded) = decoded_address(address) else { return true };
    if decoded.hosts.iter().any(|h| host_matches(h, OWN_HOST)) {
        return true;
    }
    LINK_PATHS.iter().any(|p| decoded.path.starts_with(p) && decoded.path.len() > p.len())
}

/// Whether a window shows one of Manut AI's own windows or pages, where the person answers what agents ask: by a page
/// address it shows, or, for a browser that gives no address, by the title those pages set.
pub fn own_window(title: &str, addresses: &[String]) -> bool {
    let t = clean(title).to_lowercase().replace('\u{2019}', "'");
    OWN_TITLES.iter().any(|o| t.contains(o)) || addresses.iter().any(|a| own_address(a))
}

/// The byte ranges of `word` that are the secret part of a link to a page that answers an ask by itself, found in the
/// word decoded (`decode_all`), however the link was written; the whole word when it is still encoded after
/// `DECODE_ROUNDS`. A range runs from the secret's first character to the end of the token, as decoded or as written,
/// whichever is longer.
fn secret_spans(word: &str) -> Vec<(usize, usize)> {
    let raw = word.as_bytes();
    let Some((decoded, from)) = decode_all(raw) else { return vec![(0, raw.len())] };
    let norm = normalized(&decoded);
    let token = |b: u8| b.is_ascii_alphanumeric() || b"-._~%".contains(&b);
    // Guard slice bounds and non-empty path length so `windows` can never panic even on edge offsets.
    let find = |at: usize, path: &str| {
        if path.is_empty() {
            return None;
        }
        norm.get(at..)?.windows(path.len()).position(|w| w == path.as_bytes()).map(|i| at + i)
    };
    let mut spans = Vec::new();
    let mut at = 0;
    while let Some((p, path)) = LINK_PATHS.iter().filter_map(|path| find(at, path).map(|p| (p, path))).min_by_key(|(p, _)| *p) {
        // A doubled slash before the token is still the same link.
        let mut start = p + path.len();
        while norm.get(start) == Some(&b'/') {
            start += 1;
        }
        let mut end = start;
        while end < norm.len() && token(norm[end]) {
            end += 1;
        }
        if end > start {
            let first = from[start];
            let mut written = first;
            while written < raw.len() && token(raw[written]) {
                written += 1;
            }
            spans.push((first, from.get(end).copied().unwrap_or(raw.len()).max(written)));
        }
        at = end.max(p + 1);
    }
    spans
}

/// `t` with the secret part of any link to a page that answers an ask by itself taken out (`/approve/<token>` reads
/// `/approve/…`): such a link approves, deletes or joins for whoever opens it, so an agent never reads one. Each word is
/// read decoded first, since an agent decodes a redirect's address, a page's source or a JSON document as easily as a
/// browser does: percent-encoding at any depth up to `DECODE_ROUNDS` and in either case, HTML character references,
/// JSON and script escapes, and a backslash for a slash.
pub fn hide_links(t: &str) -> String {
    let mut spans = Vec::new();
    let mut word: Option<usize> = None;
    for (i, c) in t.char_indices().chain(std::iter::once((t.len(), ' '))) {
        if c.is_whitespace() {
            if let Some(s) = word.take() {
                spans.extend(secret_spans(&t[s..i]).into_iter().map(|(a, b)| (s + a, s + b)));
            }
        } else if word.is_none() {
            word = Some(i);
        }
    }
    let mut out = String::with_capacity(t.len());
    let mut at = 0;
    for (a, b) in spans {
        let mut a = a;
        while a > 0 && !t.is_char_boundary(a) {
            a -= 1;
        }
        let a = a.max(at);
        let mut b = b.min(t.len());
        while !t.is_char_boundary(b) {
            b += 1;
        }
        if b <= a {
            continue;
        }
        out.push_str(&t[at..a]);
        out.push('…');
        at = b;
    }
    out.push_str(&t[at..]);
    out
}

/// Where macOS keeps its own programs: its sealed system volume and the folders under it that the person cannot change.
/// `/usr/local/` is the person's.
fn of_macos(path: &str) -> bool {
    ["/System/", "/usr/", "/bin/", "/sbin/", "/Library/Apple/"].iter().any(|p| path.starts_with(p)) && !path.starts_with("/usr/local/")
}

/// The folders where macOS keeps the apps a person opens themselves (Safari's is on the app cryptex, as this Mac runs it,
/// and the same seen through the Preboot volume).
const MACOS_APPS: [&str; 5] = [
    "/System/Applications/",
    "/System/Applications/Utilities/",
    "/System/Cryptexes/App/System/Applications/",
    "/System/Volumes/Preboot/Cryptexes/App/System/Applications/",
    "/System/Library/CoreServices/Applications/",
];

/// The Finder, the one app a person opens that macOS keeps among its own services.
const FINDER: &str = "/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder";

/// `path` is the program of an app a person opens from one of macOS's Applications folders, or the Finder: an `.app`
/// right in one of those folders, its program right in its `Contents/MacOS`, nothing nested and nothing doubled.
fn macos_app(path: &str) -> bool {
    path == FINDER
        || MACOS_APPS.iter().any(|dir| {
            path.strip_prefix(dir).is_some_and(|rest| {
                let parts: Vec<&str> = rest.split('/').collect();
                matches!(parts.as_slice(), [app, "Contents", "MacOS", program] if app.len() > 4 && app.ends_with(".app") && !program.is_empty())
            })
        })
}

/// Why computer use stays away from `app`, or None when it may look at it. Besides Manut AI and the list above: any
/// window of a program that does not run as this person (the login window, and macOS's prompts that run as the system),
/// any of a program that cannot be read, and any of a program of macOS that is not an app a person opens from one of its
/// Applications folders (its prompts, alerts, agents and helpers, whatever kind of bundle they are and whatever they
/// are called), so a prompt this list does not name yet is still left alone. SecurityAgentHelper and
/// LocalAuthenticationRemoteService, which draw the password and Touch ID sheets, run as the person from XPC services
/// with bundle identifiers, which is why the rule is where a program runs and not what it lacks.
pub fn refused(app: &App, own_pid: i32) -> Option<String> {
    if app.pid == own_pid || own_program(app) {
        return Some(OWN.into());
    }
    if let Some((_, why)) = REFUSED.iter().find(|(b, _)| app.bundle.eq_ignore_ascii_case(b)) {
        return Some((*why).to_string());
    }
    if !app.mine {
        return Some("a window of a program that does not run as you, such as the login window or a macOS prompt".into());
    }
    if app.path.is_empty() || (of_macos(&app.path) && !macos_app(&app.path)) {
        return Some("a window of macOS itself that is not an app you open, such as one of its prompts, alerts or helpers".into());
    }
    None
}

/// What a card shows, as the page draws it in the person's language (`tool.computer` on the ask).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Shown {
    /// `look`, `click`, `set` (typing into an empty field), `replace` (typing in place of everything a field holds),
    /// `key` or `menu`.
    pub act: &'static str,
    pub app: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub window: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub control: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub keys: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub menu: Option<Vec<String>>,
    /// For `replace`, how many characters the field holds at the ask, all of which the text takes the place of.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub replaces: Option<usize>,
    /// A small picture of the control at the moment of the ask, a PNG in base64, when Screen capture is on.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub picture: Option<String>,
    /// What kind of step the control, menu item or key stands for (item 392, `computer/risk.rs`), for click, menu and
    /// key asks. Nothing runs without asking because of this field.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub risk: Option<String>,
}

impl Shown {
    /// The card's title, in English: the page puts it in the person's language from the fields above.
    pub fn title(&self) -> String {
        match self.act {
            "look" => format!("Let the agent look at {} in this chat?", self.app),
            "click" => format!("Click {} in {}?", self.control.as_deref().unwrap_or("a control"), self.app),
            "set" => format!("Type into {} in {}?", self.control.as_deref().unwrap_or("a field"), self.app),
            "replace" => format!("Replace everything in {} ({}) in {}?", self.control.as_deref().unwrap_or("a field"), characters(self.replaces.unwrap_or(0)), self.app),
            "key" => format!("Press {} in {}?", self.keys.as_deref().unwrap_or(""), self.app),
            _ => format!("Choose {} in {}?", self.menu.as_deref().unwrap_or_default().join(" › "), self.app),
        }
    }

    /// The card's lines, in English, each whole: what is touched and exactly what is typed.
    pub fn lines(&self) -> String {
        let mut l = vec![format!("App: {}", self.app)];
        if let Some(w) = &self.window {
            l.push(format!("Window: {w}"));
        }
        if let Some(c) = &self.control {
            l.push(format!("Control: {c}"));
        }
        if matches!(self.act, "click" | "set" | "replace") {
            l.push(format!("The control's name is the one {} gives it (a web page names its own controls), so check it is the one you mean.", self.app));
        }
        if let Some(k) = &self.keys {
            l.push(format!("Keys: {k}"));
        }
        if let Some(m) = &self.menu {
            l.push(format!("Menu: {}", m.join(" › ")));
        }
        if let Some(t) = &self.text {
            l.push(if self.act == "replace" { format!("Replace with: {t}") } else { format!("Text: {t}") });
        }
        if self.act == "look" {
            l.push(format!("It may read the text and controls of {}'s windows and take their picture until this chat ends. Never what a password field holds.", self.app));
        }
        l.join("\n")
    }
}

/// `n` characters, in words: "1 character", "10 characters".
fn characters(n: usize) -> String {
    if n == 1 { "1 character".into() } else { format!("{n} characters") }
}

/// What a yes is for: the very control, key or menu item the card named.
#[derive(Clone)]
enum Target {
    App { key: String },
    /// A click, or with `value` the text put into a field and `held` exactly what the field held at the ask (empty for
    /// typing, else all that the text replaces); `place` is where the control was at the ask.
    Node { pid: i32, role: String, label: String, handle: Handle, value: Option<String>, held: Option<String>, place: Place },
    /// A key press, where it was aimed at the ask, and the key that sends it on the layout then in use.
    Key { pid: i32, aim: Aim, chord: Chord, code: u16 },
    Menu { pid: i32, path: Vec<String> },
}

/// Where a key press was aimed at the ask: the window that had the keyboard, by its number and its title, and the
/// control focused in it, by its role, name and place. A key goes only where all of these still hold.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Aim {
    window: Option<u32>,
    title: String,
    control: Option<(String, String, Place)>,
}

impl Aim {
    fn of(f: &Focus) -> Aim {
        Aim { window: f.window.number, title: f.window.title.clone(), control: f.control.as_ref().map(|(n, p)| (n.role.clone(), n.label.clone(), p.clone())) }
    }
}

/// One ask's card and what its yes would be for.
#[derive(Clone)]
pub struct Ask {
    pub shown: Shown,
    target: Target,
}

/// What happens to an agent's call when it asks.
pub enum Decision {
    /// Nothing to ask: listing the apps, or looking at an app already allowed in this chat.
    Free,
    /// A card for the person (boxed so `Free` and `Refuse` stay compact on the stack).
    Card(Box<Ask>),
    /// Never: computer use does not do it, and says why.
    Refuse(String),
}

/// What a tool answers the agent.
#[derive(Debug, Default, PartialEq)]
pub struct Reply {
    pub text: String,
    /// A PNG picture of a window.
    pub image: Option<Vec<u8>>,
    pub error: bool,
}

impl Reply {
    fn ok(text: impl Into<String>) -> Reply {
        Reply { text: text.into(), image: None, error: false }
    }
    pub fn err(text: impl Into<String>) -> Reply {
        Reply { text: text.into(), image: None, error: true }
    }
}

/// The latest look at one app in this chat: what `element_index` counts in.
struct Look {
    title: String,
    nodes: Vec<Node>,
}

struct Grant {
    tool: String,
    args: Value,
    target: Target,
    at: Instant,
}

#[derive(Default)]
struct State {
    /// The apps (by bundle identifier, else name) the person let this chat look at.
    allowed: Vec<String>,
    looks: HashMap<i32, Look>,
    grants: Vec<Grant>,
}

/// One chat's computer use: what it may look at, its latest looks and the yeses waiting for their action.
pub struct Room {
    desk: Arc<dyn Desk>,
    state: Mutex<State>,
}

pub const NO_YES: &str = "Manut AI has no yes from the person for this action. Each action runs only right after the person allows it once on its card in the chat, and that yes is used once. If they said no, do not try again unless they ask.";
/// Why a key press is not asked about or sent when the window that has the keyboard cannot be told.
const NO_FOCUS: &str = "Computer use cannot tell which window of the app has the keyboard now, so it does not press a key there. Ask the person to click into the window, or use a control's own action instead.";
/// Why a window that shows one of Manut AI's own windows or pages is never looked at or worked.
const OWN_PAGE: &str = "That window shows one of Manut AI's own windows or pages, where the person answers what agents ask, so computer use never looks at or works it, whatever the person allowed. Ask the person to answer it themselves.";
/// Why a refused window of an app not yet allowed in this chat says nothing about which site or bank is open there.
const UNALLOWED_WINDOW: &str = "Computer use never looks at or works that window.";
/// Why a control whose window cannot be told is not touched.
const NO_WINDOW: &str = "Computer use cannot tell which window that control is in now, so it does not touch it. Look again.";
const LOCKED: &str = "The Mac's screen is locked or asleep, or someone else's session is in front, so computer use does nothing now. Ask the person to unlock the Mac and say when.";
const NO_ACCESSIBILITY: &str = "macOS has not given Manut AI Accessibility, so computer use cannot read or work any window. The person turns it on in Manut AI's Settings › Computer.";
/// Why typing into a field whose content cannot be read is not asked about: it would replace what it holds, unseen.
const UNREAD: &str = "Computer use cannot read what that field holds now, so it cannot say whether typing would replace something there, and does not ask. Reach the goal another way, such as the window's own buttons.";
/// Why typing whose field changed after the yes is not done.
const HELD_CHANGED: &str = "The field holds other text than it did when the person said yes, so nothing was typed: typing puts the text in place of everything the field holds. Look again and ask again.";

/// The key an app is allowed under: its bundle identifier, else its name.
fn app_key(app: &App) -> String {
    if app.bundle.is_empty() { app.name.to_lowercase() } else { app.bundle.to_lowercase() }
}

/// `t` cut to `n` characters on one line, without invisible format characters, for a card or a tree.
fn short(t: &str, n: usize) -> String {
    let one = hide_links(&clean(t)).split_whitespace().collect::<Vec<_>>().join(" ");
    if one.chars().count() <= n { one } else { format!("{}…", one.chars().take(n - 1).collect::<String>()) }
}

/// A role as words: `AXTextArea` is "text area".
pub fn role_words(role: &str) -> String {
    let r = role.strip_prefix("AX").unwrap_or(role);
    let mut out = String::new();
    for (i, c) in r.chars().enumerate() {
        if c.is_uppercase() && i > 0 {
            out.push(' ');
        }
        out.extend(c.to_lowercase());
    }
    if out.is_empty() { "element".into() } else { out }
}

/// A control as the card and the tree name it: `button “Save”`, `text field “Name”`, `password field`.
pub fn control_name(n: &Node) -> String {
    let what = if n.secure() { "password field".to_string() } else { role_words(&n.role) };
    if n.label.trim().is_empty() { what } else { format!("{what} “{}”", short(&n.label, SHOWN_CHARS)) }
}

/// `args[k]` as text that is not blank.
fn text_arg<'a>(args: &'a Value, k: &str) -> Option<&'a str> {
    args.get(k).and_then(Value::as_str).filter(|t| !t.trim().is_empty())
}

/// `args[k]` as a whole number of at least 1.
fn index_arg(args: &Value, k: &str) -> Option<usize> {
    args.get(k).and_then(Value::as_u64).filter(|n| *n >= 1 && *n <= 100_000).map(|n| n as usize)
}

/// Why text that holds an invisible format character is refused.
const INVISIBLE: &str = "The text holds an invisible formatting character (such as a right-to-left mark or a zero-width space), so what the person would read on the card is not exactly what would be typed. Send it without that character.";

/// Text the agent may type: not too long, no control character but a line break or a tab, and no invisible format
/// character, so the person reads on the card exactly what is typed.
fn typed_ok(t: &str) -> Result<(), String> {
    if t.chars().count() > TEXT_CHARS {
        return Err(format!("The text is longer than {TEXT_CHARS} characters."));
    }
    if t.chars().any(|c| c.is_control() && c != '\n' && c != '\t') {
        return Err("The text holds a control character that cannot be typed.".into());
    }
    if t.chars().any(format_char) {
        return Err(INVISIBLE.into());
    }
    Ok(())
}

/// The apple menu's own title, as accessibility names it (the Apple logo, U+F8FF), and its name in words.
fn apple_menu(item: &str) -> bool {
    let t = item.trim();
    t == "\u{F8FF}" || t.eq_ignore_ascii_case("apple")
}

impl Room {
    pub fn new(desk: Arc<dyn Desk>) -> Room {
        Room { desk, state: Mutex::new(State::default()) }
    }

    /// The running apps, their names without invisible format characters (an app names itself).
    fn apps(&self) -> Vec<App> {
        self.desk.apps().into_iter().map(|a| App { name: clean(&a.name), bundle: clean(&a.bundle), ..a }).collect()
    }

    /// An app's window titles, without invisible format characters.
    fn windows(&self, pid: i32) -> Result<Vec<String>, String> {
        Ok(self.desk.windows(pid)?.iter().map(|t| clean(t)).collect())
    }

    /// Where an app's keys go now, its window's title and its control's name and value without invisible format
    /// characters; None unless the window that has the keyboard has a number the Mac says, so it is that window and not
    /// another with the same title.
    fn focus(&self, pid: i32) -> Option<Focus> {
        let f = self.desk.focus(pid)?;
        f.window.number?;
        let window = Win { title: clean(&f.window.title), addresses: f.window.addresses.iter().map(|a| clean(a)).collect(), ..f.window };
        Some(Focus { window, control: f.control.map(|(n, p)| (Room::tidy(n), p)) })
    }

    /// A control as the Mac reads it, its name and value without invisible format characters (a snapshot reads its nodes
    /// through this too, `snap.rs`).
    pub(super) fn tidy(n: Node) -> Node {
        Node { label: clean(&n.label), value: n.value.map(|v| clean(&v)), role: clean(&n.role), subrole: clean(&n.subrole), address: n.address.map(|a| clean(&a)), ..n }
    }

    /// The control read again now, tidied.
    fn again(&self, handle: &Handle) -> Option<Node> {
        self.desk.again(handle).map(Room::tidy)
    }

    /// The window a control is in now, its title and addresses without invisible format characters; an error when it
    /// cannot be told, it shows one of Manut AI's own windows or pages, or it shows a refused place (`places.rs`).
    fn window_of(&self, app: &App, handle: &Handle) -> Result<Win, String> {
        let w = self.desk.window_of(handle).ok_or(NO_WINDOW)?;
        let w = Win { title: clean(&w.title), addresses: w.addresses.iter().map(|a| clean(a)).collect(), ..w };
        if own_window(&w.title, &w.addresses) {
            return Err(OWN_PAGE.into());
        }
        if let Some(why) = places::refused_window(app, &w.title, &w.addresses) {
            return Err(why);
        }
        Ok(w)
    }

    /// An error when the window that has the app's keyboard cannot be told, or shows one of Manut AI's own windows or
    /// pages or a refused place (`places.rs`): a menu item acts there. When the app is not yet allowed in this chat,
    /// the refusal omits the site name and group so nothing reveals which site is open.
    fn front_not_own(&self, app: &App) -> Result<(), String> {
        let Some(f) = self.desk.focus(app.pid) else {
            return Err(NO_FOCUS.into());
        };
        let allowed = self.state.lock().unwrap().allowed.contains(&app_key(app));
        if own_window(&f.window.title, &f.window.addresses) {
            return Err(if allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
        }
        if let Some(why) = places::refused_window(app, &f.window.title, &f.window.addresses) {
            return Err(if allowed { why } else { UNALLOWED_WINDOW.into() });
        }
        Ok(())
    }

    /// A small picture of the control at `place` for its card, in base64, when Screen capture is on and the control is
    /// small enough to be a likeness rather than a window's content. Nothing when it cannot be had: the card is whole
    /// without it.
    fn card_picture(&self, place: &Place) -> Option<String> {
        let [_, _, w, h] = place.frame?;
        if place.window.is_none() || w < 1 || h < 1 || w > CARD_PICTURE_POINTS.0 || h > CARD_PICTURE_POINTS.1 || !self.desk.screen() {
            return None;
        }
        let png = self.desk.snapshot(place).ok()?;
        (png.len() <= CARD_PICTURE_BYTES).then(|| super::hub::base64(&png))
    }

    /// The running app the agent names, by bundle identifier or name, in any case.
    fn find(&self, args: &Value) -> Result<App, String> {
        let q = text_arg(args, "app").ok_or("Name the app (`app`): its name or bundle identifier, as `list_windows` gives them.")?.trim();
        let apps = self.apps();
        if let Some(a) = apps.iter().find(|a| !a.bundle.is_empty() && a.bundle.eq_ignore_ascii_case(q)) {
            return Ok(a.clone());
        }
        let named: Vec<&App> = apps.iter().filter(|a| a.name.eq_ignore_ascii_case(q)).collect();
        match named.as_slice() {
            [one] => Ok((*one).clone()),
            [] => Err(format!("No running app with a window is called \"{q}\". Call `list_windows` to see them.")),
            _ => Err(format!("More than one app is called \"{q}\": name it by its bundle identifier.")),
        }
    }

    /// The app, unless computer use never touches it.
    fn target_app(&self, args: &Value) -> Result<App, String> {
        let app = self.find(args)?;
        if let Some(why) = refused(&app, self.desk.own_pid()) {
            return Err(format!("Computer use never looks at or works {why}."));
        }
        if let Some(why) = places::refused_app(&app) {
            return Err(why);
        }
        Ok(app)
    }

    /// The agent asks for `tool` with `args`: free, a card, or refused.
    pub fn ask(&self, tool: &str, args: &Value) -> Decision {
        match self.ask_inner(tool, args) {
            Ok(d) => d,
            Err(why) => Decision::Refuse(why),
        }
    }

    fn ask_inner(&self, tool: &str, args: &Value) -> Result<Decision, String> {
        if !self.desk.accessibility() {
            return Err(NO_ACCESSIBILITY.into());
        }
        if self.desk.locked() {
            return Err(LOCKED.into());
        }
        if tool == LIST {
            return Ok(Decision::Free);
        }
        let app = self.target_app(args)?;
        let shown = |act| Shown { act, app: app.name.clone(), window: None, control: None, text: None, keys: None, menu: None, replaces: None, picture: None, risk: None };
        match tool {
            LOOK => {
                let key = app_key(&app);
                if self.state.lock().unwrap().allowed.contains(&key) {
                    let titles = self.windows(app.pid)?;
                    let w = match args.get("window") {
                        None | Some(Value::Null) => Some(1),
                        Some(_) => index_arg(args, "window"),
                    };
                    if let Some(w) = w.filter(|w| *w >= 1 && *w <= titles.len()) {
                        let win = self.desk.window_state(app.pid, w - 1)?;
                        let title = clean(&win.title);
                        let addresses: Vec<String> = win.addresses.into_iter().map(|a| clean(&a)).collect();
                        if own_window(&title, &addresses) {
                            return Err(OWN_PAGE.into());
                        }
                        if let Some(why) = places::refused_window(&app, &title, &addresses) {
                            return Err(why);
                        }
                    }
                    return Ok(Decision::Free);
                }
                Ok(Decision::Card(Box::new(Ask { shown: shown("look"), target: Target::App { key } })))
            }
            CLICK | SET => {
                let i = index_arg(args, "element_index").ok_or("Name the control by its `element_index` from the latest `get_app_state`.")?;
                let (handle, title) = {
                    let st = self.state.lock().unwrap();
                    let look = st.looks.get(&app.pid).ok_or_else(|| format!("Call `get_app_state` for {} first, then name a control from it.", app.name))?;
                    let n = look.nodes.get(i - 1).ok_or_else(|| format!("There is no element [{i}] in the latest look at {}.", app.name))?;
                    if n.secure() {
                        return Err("Computer use never touches a password field.".into());
                    }
                    (n.handle.clone(), look.title.clone())
                };
                // the control as it is at the moment of the ask, and where: what the card names and the yes is bound to
                let raw = self.desk.again(&handle).ok_or("The control is gone from the window since the look, so nothing is asked. Look again.")?;
                let n = Room::tidy(raw.clone());
                if n.secure() {
                    return Err("Computer use never touches a password field.".into());
                }
                let place = self.desk.place(&handle).ok_or("Computer use cannot tell where that control is on the screen, so it does not ask about it. Look again.")?;
                // the window it is in now, which must not show one of Manut AI's own windows or pages or a refused place
                self.window_of(&app, &handle)?;
                let mut s = Shown {
                    window: Some(title),
                    control: Some(control_name(&n)),
                    risk: (tool == CLICK).then(|| risk::classify(&n.label, &n.role, &n.subrole).risk),
                    ..shown(if tool == CLICK { "click" } else { "set" })
                };
                let mut held = None;
                if tool == SET {
                    let t = args.get("value").and_then(Value::as_str).ok_or("Give the text to put in the field (`value`).")?;
                    typed_ok(t)?;
                    // The Mac puts the text in place of the field's whole value, so what it holds now decides the card:
                    // typing into an empty field, or replacing all of what it holds, said with how much. It is read as
                    // the Mac gives it, before any tidying: an invisible character is still something replaced.
                    let now = raw.value.ok_or(UNREAD)?;
                    let count = now.chars().count();
                    if count > 0 {
                        s.act = "replace";
                        s.replaces = Some(count);
                    }
                    s.text = Some(t.to_string());
                    held = Some(now);
                }
                s.picture = self.card_picture(&place);
                let target = Target::Node { pid: app.pid, role: n.role, label: n.label, handle, value: s.text.clone(), held, place };
                Ok(Decision::Card(Box::new(Ask { shown: s, target })))
            }
            KEY => {
                let chord = keys::parse(text_arg(args, "key").ok_or("Name the key (`key`), for example \"Return\" or \"Cmd+S\".")?)?;
                if let Some(effect) = chord.blocked() {
                    return Err(format!("{} would {effect}, so computer use never sends it. Reach the goal another way, such as the window's own button or menu item.", chord.shown()));
                }
                // the key that types the chord's character on the layout in use, never read as a blocked shortcut on
                // any layout turned on
                let code = chord.code(&self.desk.keyboard()?)?;
                // the key goes to the window that has the keyboard and the control focused there: the card names both,
                // and the yes is bound to them, not to a title another window can share
                let focus = self.focus(app.pid).ok_or(NO_FOCUS)?;
                let app_allowed = self.state.lock().unwrap().allowed.contains(&app_key(&app));
                if own_window(&focus.window.title, &focus.window.addresses) {
                    return Err(if app_allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                }
                if let Some(why) = places::refused_window(&app, &focus.window.title, &focus.window.addresses) {
                    return Err(if app_allowed { why } else { UNALLOWED_WINDOW.into() });
                }
                if focus.control.as_ref().is_some_and(|(n, _)| n.secure()) {
                    return Err("The keyboard is in a password field, and computer use never types into one.".into());
                }
                let s = Shown {
                    window: Some(focus.window.title.clone()),
                    control: focus.control.as_ref().map(|(n, _)| control_name(n)),
                    keys: Some(chord.shown()),
                    risk: Some(risk::classify_key(&chord, focus.control.as_ref().map(|(n, _)| n))),
                    ..shown("key")
                };
                Ok(Decision::Card(Box::new(Ask { shown: s, target: Target::Key { pid: app.pid, aim: Aim::of(&focus), chord, code } })))
            }
            MENU => {
                let path: Vec<String> = args
                    .get("menu")
                    .and_then(Value::as_array)
                    .map(|a| a.iter().filter_map(Value::as_str).map(|s| s.trim().to_string()).collect())
                    .unwrap_or_default();
                let n = args.get("menu").and_then(Value::as_array).map_or(0, Vec::len);
                if path.len() < 2 || path.len() != n || path.len() > MENU_DEPTH || path.iter().any(|p| p.is_empty() || p.chars().count() > MENU_ITEM_CHARS || p.chars().any(char::is_control)) {
                    return Err(format!("Name the menu item as its path of titles (`menu`), from the menu bar down, for example [\"File\", \"Save…\"]: two to {MENU_DEPTH} titles."));
                }
                // the card shows the path exactly as it is matched; a menu's own invisible characters are matched without
                if path.iter().any(|p| p.chars().any(format_char)) {
                    return Err("A menu title holds an invisible formatting character, so the card could not show exactly what is chosen. Name it as `get_app_state` or the menu bar shows it, without that character.".into());
                }
                if apple_menu(&path[0]) {
                    return Err("Computer use never chooses from the Apple menu, which reaches System Settings, logging out and shutting down.".into());
                }
                self.front_not_own(&app)?;
                let s = Shown { menu: Some(path.clone()), risk: Some(risk::classify_menu(&path).risk), ..shown("menu") };
                Ok(Decision::Card(Box::new(Ask { shown: s, target: Target::Menu { pid: app.pid, path } })))
            }
            other => Err(format!("{other} is not a computer use tool.")),
        }
    }

    /// The person allowed `ask` once, on its card: a look lets this chat look at that app until it ends; an action gets
    /// one yes, for exactly this call.
    pub fn answered(&self, tool: &str, args: &Value, ask: &Ask) {
        let mut st = self.state.lock().unwrap();
        match &ask.target {
            Target::App { key } => {
                if !st.allowed.contains(key) {
                    st.allowed.push(key.clone());
                }
            }
            target => st.grants.push(Grant { tool: tool.to_string(), args: args.clone(), target: target.clone(), at: Instant::now() }),
        }
    }

    /// Takes back the newest yes for exactly this call: the answer that gave it never reached the agent.
    pub fn forget(&self, tool: &str, args: &Value) {
        let mut st = self.state.lock().unwrap();
        if let Some(at) = st.grants.iter().rposition(|g| g.tool == tool && &g.args == args) {
            st.grants.remove(at);
        }
    }

    /// The yes for exactly this call, taken so it is never used again; None when there is none.
    fn take(&self, tool: &str, args: &Value) -> Option<Target> {
        let mut st = self.state.lock().unwrap();
        st.grants.retain(|g| g.at.elapsed() < GRANT_TTL);
        let at = st.grants.iter().position(|g| g.tool == tool && &g.args == args)?;
        Some(st.grants.remove(at).target)
    }

    /// The tool runs: everything is checked again against the Mac as it is now.
    pub fn run(&self, tool: &str, args: &Value) -> Reply {
        if !self.desk.accessibility() {
            return Reply::err(NO_ACCESSIBILITY);
        }
        if self.desk.locked() {
            // a yes waiting for this call is spent too: it was for the Mac as it was before the lock
            let _ = self.take(tool, args);
            return Reply::err(LOCKED);
        }
        match tool {
            LIST => self.list(),
            LOOK => self.look(args).unwrap_or_else(Reply::err),
            t if WRITES.contains(&t) => {
                let Some(target) = self.take(tool, args) else { return Reply::err(NO_YES) };
                self.act(target).unwrap_or_else(Reply::err)
            }
            other => Reply::err(format!("{other} is not a computer use tool.")),
        }
    }

    fn list(&self) -> Reply {
        let own = self.desk.own_pid();
        let allowed = self.state.lock().unwrap().allowed.clone();
        let mut out = vec!["Apps with windows on this Mac. You may look at an app with `get_app_state`; the first look at each app in this chat asks the person.".to_string()];
        for app in self.apps().iter().filter(|a| refused(a, own).is_none() && places::refused_app(a).is_none()) {
            let id = if app.bundle.is_empty() { String::new() } else { format!(" ({})", app.bundle) };
            if allowed.contains(&app_key(app)) {
                let titles = self.windows(app.pid).unwrap_or_default();
                out.push(format!("- {}{id}, allowed in this chat, {} window(s):", app.name, titles.len()));
                for (i, t) in titles.iter().enumerate() {
                    let hidden = match self.desk.window_state(app.pid, i) {
                        Ok(win) => {
                            let title = clean(&win.title);
                            let addresses: Vec<String> = win.addresses.into_iter().map(|a| clean(&a)).collect();
                            own_window(t, &addresses)
                                || own_window(&title, &addresses)
                                || places::refused_window(app, t, &addresses).is_some()
                                || places::refused_window(app, &title, &addresses).is_some()
                        }
                        Err(_) => true,
                    };
                    let shown = if hidden {
                        "(not shown)".to_string()
                    } else if t.trim().is_empty() {
                        "(untitled)".to_string()
                    } else {
                        short(t, SHOWN_CHARS)
                    };
                    out.push(format!("  {}. {shown}", i + 1));
                }
            } else {
                // a window's title can say private things: only an app the person allowed shows them
                out.push(format!("- {}{id}", app.name));
            }
        }
        Reply::ok(out.join("\n"))
    }

    fn look(&self, args: &Value) -> Result<Reply, String> {
        let app = self.target_app(args)?;
        if !self.state.lock().unwrap().allowed.contains(&app_key(&app)) {
            return Err(format!("The person has not let this chat look at {}. Looking asks them first, on a card in the chat.", app.name));
        }
        let titles = self.windows(app.pid)?;
        if titles.is_empty() {
            return Err(format!("{} has no window open.", app.name));
        }
        let w = match args.get("window") {
            None | Some(Value::Null) => 1,
            Some(_) => index_arg(args, "window").ok_or("`window` is a window's number from `list_windows`, from 1.")?,
        };
        if w > titles.len() {
            return Err(format!("{} has {} window(s); there is no window {w}.", app.name, titles.len()));
        }
        // Resolve the target window once by stable window identity before reading its tree or capturing a picture.
        let before = self.desk.window_state(app.pid, w - 1)?;
        let title = clean(&before.title);
        let mut addresses: Vec<String> = before.addresses.into_iter().map(|a| clean(&a)).collect();
        if own_window(&title, &addresses) {
            return Err(OWN_PAGE.into());
        }
        if let Some(why) = places::refused_window(&app, &title, &addresses) {
            return Err(why);
        }
        let raw_nodes = match before.number {
            Some(id) => self.desk.tree_by_id(app.pid, id)?,
            None => self.desk.tree(app.pid, w - 1)?,
        };
        let mut nodes: Vec<Node> = raw_nodes.into_iter().map(Room::tidy).collect();
        nodes.truncate(MAX_NODES);
        for a in nodes.iter().filter_map(|n| n.address.clone()) {
            if !addresses.contains(&a) {
                addresses.push(a);
            }
        }
        if own_window(&title, &addresses) {
            return Err(OWN_PAGE.into());
        }
        if let Some(why) = places::refused_window(&app, &title, &addresses) {
            return Err(why);
        }
        // Blank titles of background browser tabs that match Manut AI or a listed place so they are not leaked; also
        // withhold whole-window pictures when any background tab title had to be hidden, since the tab strip is visible
        // in the PNG.
        let mut blanked_tab = false;
        if places::is_browser(&app) {
            for n in &mut nodes {
                let is_tab = n.role == "AXTab" || n.subrole == "AXTabButton";
                if is_tab && (own_window(&n.label, &[]) || places::refused_title(&n.label).is_some()) {
                    n.label = "(not shown)".into();
                    n.value = None;
                    blanked_tab = true;
                }
            }
        }
        for n in nodes.iter_mut().filter(|n| n.secure()) {
            n.value = None;
        }
        let text = render(&app, w, titles.len(), &title, &nodes);
        let mut reply = Reply::ok(text);
        if args.get("picture").and_then(Value::as_bool) == Some(true) {
            if !self.desk.screen() {
                reply.text.push_str("\n\nNo picture: macOS has not given Manut AI Screen capture. The person can turn it on in Settings › Computer.");
            } else if blanked_tab {
                reply.text.push_str("\n\nNo picture: this browser window has a background tab whose title is hidden, so no picture of it was taken.");
            } else if let Some(id) = before.number {
                match self.desk.picture_by_id(app.pid, id) {
                    Ok(png) => {
                        // Re-check the exact captured window by its stable ID after taking the picture so a window
                        // closure, reordering or navigation to a listed place never returns an unverified image.
                        let after = self.desk.window_state_by_id(app.pid, id)?;
                        let after_title = clean(&after.title);
                        let after_addrs: Vec<String> = after.addresses.into_iter().map(|a| clean(&a)).collect();
                        if own_window(&after_title, &after_addrs) {
                            return Err(OWN_PAGE.into());
                        }
                        if let Some(why) = places::refused_window(&app, &after_title, &after_addrs) {
                            return Err(why);
                        }
                        reply.image = Some(png);
                    }
                    Err(e) => reply.text.push_str(&format!("\n\nNo picture: {e}")),
                }
            } else {
                reply.text.push_str("\n\nNo picture: this window has no window number, so its picture could not be verified.");
            }
        }
        self.state.lock().unwrap().looks.insert(app.pid, Look { title, nodes });
        Ok(reply)
    }

    /// The app `pid` names, when it still runs and computer use may still touch it.
    fn still_app(&self, pid: i32) -> Result<App, String> {
        let app = self.apps().into_iter().find(|a| a.pid == pid).ok_or("The app is no longer open, so nothing was done.")?;
        if let Some(why) = refused(&app, self.desk.own_pid()) {
            return Err(format!("Computer use never looks at or works {why}."));
        }
        if let Some(why) = places::refused_app(&app) {
            return Err(why);
        }
        Ok(app)
    }

    fn act(&self, target: Target) -> Result<Reply, String> {
        match target {
            Target::App { .. } => Err(NO_YES.into()),
            Target::Node { pid, role, label, handle, value, held, place } => {
                let app = self.still_app(pid)?;
                let raw = self.desk.again(&handle).ok_or("The control is gone from the window, so nothing was done. Look again.")?;
                let now = Room::tidy(raw.clone());
                if now.secure() {
                    return Err("Computer use never touches a password field.".into());
                }
                if now.role != role || now.label != label {
                    return Err("The control changed since the person said yes, so nothing was done. Look again and ask again.".into());
                }
                // the same name is not enough: the same window, the same place in its tree, the same spot on screen
                if self.desk.place(&handle).as_ref() != Some(&place) {
                    return Err("The control moved or changed its place in the window since the person said yes, so nothing was done. Look again and ask again.".into());
                }
                self.window_of(&app, &handle)?;
                let name = control_name(&now);
                match value {
                    None => {
                        self.desk.press(&handle)?;
                        Ok(Reply::ok(format!("Clicked {name} in {}. Call `get_app_state` to see what changed.", app.name)))
                    }
                    Some(text) => {
                        // the yes was for the field as it was at the ask: empty to type into, or holding exactly what
                        // the card said the text replaces; a yes to type never covers a field filled since
                        if raw.value != held {
                            return Err(HELD_CHANGED.into());
                        }
                        self.desk.set_value(&handle, &text)?;
                        // read back: an app can take the text, change it or ignore it
                        let back = self.again(&handle).and_then(|n| n.value);
                        let how = if back.as_deref() == Some(text.as_str()) { "it now holds exactly that text" } else { "it does not read back as exactly that text, so check with `get_app_state` before going on" };
                        let did = if held.as_deref().is_some_and(|h| !h.is_empty()) { "Replaced everything in" } else { "Typed into" };
                        Ok(Reply::ok(format!("{did} {name} in {}: {how}.", app.name)))
                    }
                }
            }
            Target::Key { pid, aim, chord, code } => {
                let app = self.still_app(pid)?;
                if chord.blocked().is_some() {
                    return Err("Computer use never sends that shortcut.".into());
                }
                // the layout read again: the same key must still type what the card named, and no layout turned on
                // since may read it as a shortcut that is never sent
                if chord.code(&self.desk.keyboard()?)? != code {
                    return Err("The keyboard layout changed since the person said yes, so the key was not pressed. Look again and ask again.".into());
                }
                let now = self.focus(pid).ok_or(NO_FOCUS)?;
                let app_allowed = self.state.lock().unwrap().allowed.contains(&app_key(&app));
                if own_window(&now.window.title, &now.window.addresses) {
                    return Err(if app_allowed { OWN_PAGE.into() } else { UNALLOWED_WINDOW.into() });
                }
                if let Some(why) = places::refused_window(&app, &now.window.title, &now.window.addresses) {
                    return Err(if app_allowed { why } else { UNALLOWED_WINDOW.into() });
                }
                if now.control.as_ref().is_some_and(|(n, _)| n.secure()) {
                    return Err("The keyboard is in a password field, and computer use never types into one.".into());
                }
                if Aim::of(&now) != aim {
                    return Err(format!("A different window or control of {} has the keyboard now, so the key was not pressed. Look again and ask again.", app.name));
                }
                self.desk.key(pid, &chord, code)?;
                Ok(Reply::ok(format!("Pressed {} in {}. Call `get_app_state` to see what changed.", chord.shown(), app.name)))
            }
            Target::Menu { pid, path } => {
                let app = self.still_app(pid)?;
                self.front_not_own(&app)?;
                self.desk.menu(pid, &path)?;
                Ok(Reply::ok(format!("Chose {} in {}. Call `get_app_state` to see what changed.", path.join(" › "), app.name)))
            }
        }
    }
}

/// The tree as the agent reads it: one element a line, `[n]` the number an action names, indented by depth.
pub fn render(app: &App, window: usize, windows: usize, title: &str, nodes: &[Node]) -> String {
    let id = if app.bundle.is_empty() { String::new() } else { format!(" ({})", app.bundle) };
    let mut out = vec![format!("{}{id}, window {window} of {windows}: “{}”", app.name, short(title, SHOWN_CHARS))];
    for (i, n) in nodes.iter().enumerate() {
        let mut line = format!("{}[{}] {}", "  ".repeat(n.depth.min(MAX_DEPTH)), i + 1, control_name(n));
        if n.secure() {
            line.push_str(" (what it holds is never read)");
        } else if let Some(v) = n.value.as_deref().filter(|v| !v.trim().is_empty()) {
            line.push_str(&format!(": {}", short(v, SHOWN_CHARS)));
        }
        if !n.enabled {
            line.push_str(" (disabled)");
        }
        out.push(line);
    }
    if nodes.len() >= MAX_NODES {
        out.push(format!("… the window has more than {MAX_NODES} elements; only these were read."));
    }
    out.join("\n")
}

/// The tool definitions the MCP server lists: the reads marked read-only, the writes marked as needing a person.
pub fn tools() -> Value {
    let app = json!({"type": "string", "description": "The app's name or bundle identifier, as list_windows gives them."});
    let element = json!({"type": "integer", "minimum": 1, "description": "The element's number, [n], from the latest get_app_state of this app."});
    let write_meta = json!({"anthropic/requiresUserInteraction": true});
    json!([
        {"name": LIST, "title": "List apps and windows", "description": "Lists the apps with windows on this Mac. Window titles show only for apps the person let this chat look at.",
         "inputSchema": {"type": "object", "properties": {}}, "annotations": {"readOnlyHint": true}},
        {"name": LOOK, "title": "Look at an app's window", "description": "Reads one window of an app as an accessibility tree of numbered elements, and with picture true also a picture of it. The first look at each app in a chat asks the person.",
         "inputSchema": {"type": "object", "properties": {"app": app, "window": {"type": "integer", "minimum": 1, "description": "The window's number from list_windows; the frontmost when left out."}, "picture": {"type": "boolean", "description": "Also return a picture of the window."}}, "required": ["app"]},
         "annotations": {"readOnlyHint": true}},
        {"name": CLICK, "title": "Click a control", "description": "Presses one element from the latest get_app_state. Asks the person first, every time.",
         "inputSchema": {"type": "object", "properties": {"app": app, "element_index": element}, "required": ["app", "element_index"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": SET, "title": "Type into a field", "description": "Puts text into one text field from the latest get_app_state. An empty field is typed into; a field that holds anything has all of it replaced by the text, and the person's card says so and how many characters it holds. Asks the person first, every time. Never a password field.",
         "inputSchema": {"type": "object", "properties": {"app": app, "element_index": element, "value": {"type": "string", "maxLength": TEXT_CHARS}}, "required": ["app", "element_index", "value"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": KEY, "title": "Press a key", "description": "Presses one key, with modifiers if any (\"Return\", \"Escape\", \"Cmd+S\"), in the control that has the keyboard in the app's focused window. A letter, digit or punctuation mark is the character the key types on the Mac's keyboard layout. Asks the person first, every time. Shortcuts that quit, log out, lock the screen, force quit or empty the Trash are never sent, on any layout.",
         "inputSchema": {"type": "object", "properties": {"app": app, "key": {"type": "string"}}, "required": ["app", "key"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
        {"name": MENU, "title": "Choose a menu item", "description": "Chooses one item from the app's menu bar by its path of titles, such as [\"File\", \"Save…\"]. Asks the person first, every time. Never the Apple menu.",
         "inputSchema": {"type": "object", "properties": {"app": app, "menu": {"type": "array", "items": {"type": "string"}, "minItems": 2, "maxItems": MENU_DEPTH}}, "required": ["app", "menu"]},
         "annotations": {"readOnlyHint": false, "destructiveHint": true}, "_meta": write_meta},
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::computer::stand::{Stand, KEYCHAIN, NOTES, OWN, SETTINGS, TEXTEDIT};

    /// The card's line that says a control's name is the app's own.
    const NAMED: &str = "The control's name is the one TextEdit gives it (a web page names its own controls), so check it is the one you mean.";

    fn room() -> (Arc<Stand>, Room) {
        let s = Arc::new(Stand::new());
        (s.clone(), Room::new(s))
    }

    fn card(r: &Room, tool: &str, args: &Value) -> Ask {
        match r.ask(tool, args) {
            Decision::Card(a) => *a,
            Decision::Free => panic!("{tool} was free"),
            Decision::Refuse(w) => panic!("{tool} was refused: {w}"),
        }
    }

    fn refused(r: &Room, tool: &str, args: &Value) -> String {
        match r.ask(tool, args) {
            Decision::Refuse(w) => w,
            _ => panic!("{tool} {args} was not refused"),
        }
    }

    /// The person lets the chat look at `app`, and the chat looks.
    fn look(r: &Room, app: &str) -> Reply {
        let args = json!({"app": app});
        if let Decision::Card(a) = r.ask(LOOK, &args) {
            r.answered(LOOK, &args, &a);
        }
        r.run(LOOK, &args)
    }

    #[test]
    fn listing_is_free_and_shows_window_titles_only_for_apps_allowed_in_this_chat() {
        let (s, r) = room();
        assert!(matches!(r.ask(LIST, &json!({})), Decision::Free));
        let list = r.run(LIST, &json!({})).text;
        assert!(list.contains("- TextEdit (com.apple.TextEdit)") && list.contains("- Notes"));
        // a window's title can say private things: none before the person allows the app
        assert!(!list.contains("Letter to the bank"));
        assert!(s.calls().is_empty(), "no app's windows were read");
        look(&r, "TextEdit");
        let list = r.run(LIST, &json!({})).text;
        assert!(list.contains("TextEdit (com.apple.TextEdit), allowed in this chat, 2 window(s):\n  1. Untitled\n  2. Letter to the bank.rtf"));
        assert!(!list.contains("Groceries"));
    }

    /// The first look at an app asks; after the person's yes the chat may look at that app (and no other) until it ends.
    #[test]
    fn a_look_at_an_app_asks_once_per_chat_and_reads_only_what_was_allowed() {
        let (s, r) = room();
        let args = json!({"app": "textedit"});
        let a = card(&r, LOOK, &args);
        assert_eq!(a.shown, Shown { act: "look", app: "TextEdit".into(), window: None, control: None, text: None, keys: None, menu: None, replaces: None, picture: None, risk: None });
        assert_eq!(a.shown.title(), "Let the agent look at TextEdit in this chat?");
        // run before the person answered: refused, and the window was not read
        let before = r.run(LOOK, &args);
        assert!(before.error && before.text.contains("has not let this chat look at TextEdit"));
        assert!(s.calls().is_empty());
        r.answered(LOOK, &args, &a);
        let seen = r.run(LOOK, &json!({"app": "TextEdit"}));
        assert!(!seen.error, "{}", seen.text);
        assert!(seen.text.starts_with("TextEdit (com.apple.TextEdit), window 1 of 2: “Untitled”\n[1] window “Untitled”\n  [2] button “Save”\n  [3] text area: Dear bank,"));
        assert!(seen.text.contains("[5] button “Cancel” (disabled)"));
        // now free, for this app only, and the second window by its number
        assert!(matches!(r.ask(LOOK, &json!({"app": "com.apple.TextEdit", "window": 2})), Decision::Free));
        assert!(r.run(LOOK, &json!({"app": "TextEdit", "window": 2})).text.contains("window 2 of 2: “Letter to the bank.rtf”"));
        assert!(r.run(LOOK, &json!({"app": "TextEdit", "window": 3})).error);
        assert!(matches!(r.ask(LOOK, &json!({"app": "Notes"})), Decision::Card(_)));
        assert!(r.run(LOOK, &json!({"app": "Notes"})).error);
        assert!(!s.calls().iter().any(|c| c.starts_with(&format!("tree {NOTES}"))));
        // another chat's room starts with nothing allowed
        let other = Room::new(s.clone());
        assert!(matches!(other.ask(LOOK, &args), Decision::Card(_)));
    }

    /// What a password field holds is never shown, even if the Mac handed it over, and it is never typed into or clicked.
    #[test]
    fn a_password_field_is_never_read_typed_into_or_clicked() {
        let (s, r) = room();
        let seen = look(&r, "TextEdit").text;
        assert!(seen.contains("[4] password field “Password” (what it holds is never read)"));
        assert!(!seen.contains("hunter2"));
        assert!(refused(&r, CLICK, &json!({"app": "TextEdit", "element_index": 4})).contains("password field"));
        assert!(refused(&r, SET, &json!({"app": "TextEdit", "element_index": 4, "value": "x"})).contains("password field"));
        // a field that becomes a password field after the yes is not typed into
        let args = json!({"app": "TextEdit", "element_index": 6, "value": "Mint"});
        let a = card(&r, SET, &args);
        r.answered(SET, &args, &a);
        s.change(TEXTEDIT, 0, 5, |x| x.subrole = SECURE);
        assert!(r.run(SET, &args).text.contains("password field"));
        assert!(s.acts().is_empty());
    }

    /// Manut AI's own windows (where its asks are answered), System Settings and Keychain Access are never looked at,
    /// listed or worked, whatever was allowed.
    #[test]
    fn manut_ai_system_settings_and_the_keychain_are_refused_before_any_card() {
        let (s, r) = room();
        for app in ["Manut AI", "xyz.manut.desktop", "System Settings", "com.apple.systempreferences", "Keychain Access"] {
            let why = refused(&r, LOOK, &json!({"app": app}));
            assert!(why.starts_with("Computer use never looks at or works"), "{app}: {why}");
            assert!(r.run(LOOK, &json!({"app": app})).error, "{app}");
            for (tool, args) in [(CLICK, json!({"app": app, "element_index": 2})), (KEY, json!({"app": app, "key": "Return"})), (MENU, json!({"app": app, "menu": ["File", "Save…"]}))] {
                assert!(matches!(r.ask(tool, &args), Decision::Refuse(_)), "{tool} {app}");
            }
        }
        assert!(refused(&r, LOOK, &json!({"app": "Manut AI"})).contains("Manut AI's own windows"));
        let list = r.run(LIST, &json!({})).text;
        for hidden in ["Manut AI", "System Settings", "Keychain Access"] {
            assert!(!list.contains(hidden), "{hidden}");
        }
        assert!(!s.calls().iter().any(|c| [OWN, SETTINGS, KEYCHAIN].iter().any(|p| c.contains(&format!(" {p}")))));
        let app = |bundle: &str, path: &str, mine: bool| App { pid: 9, name: "x".into(), bundle: bundle.into(), path: path.into(), mine };
        for (bundle, _) in REFUSED {
            assert!(super::refused(&app(&bundle.to_uppercase(), "/Applications/x.app/Contents/MacOS/x", true), 1).is_some(), "{bundle}");
        }
        assert!(super::refused(&app("com.apple.Notes", "/System/Applications/Notes.app/Contents/MacOS/Notes", true), 1).is_none());
    }

    /// One yes, one action: a write runs only after the person's Allow once on its own card, exactly as asked, once.
    #[test]
    fn each_action_runs_once_after_its_own_yes_and_never_without_one() {
        let (s, r) = room();
        look(&r, "TextEdit");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a = card(&r, CLICK, &click);
        assert_eq!(a.shown.title(), "Click button “Save” in TextEdit?");
        assert_eq!(a.shown.lines(), format!("App: TextEdit\nWindow: Untitled\nControl: button “Save”\n{NAMED}"));
        // asked but not answered: nothing runs
        assert_eq!(r.run(CLICK, &click).text, NO_YES);
        r.answered(CLICK, &click, &a);
        // a yes is for exactly the call it was given for: not another control, not another tool
        assert_eq!(r.run(CLICK, &json!({"app": "TextEdit", "element_index": 6})).text, NO_YES);
        assert_eq!(r.run(SET, &json!({"app": "TextEdit", "element_index": 2, "value": "x"})).text, NO_YES);
        let done = r.run(CLICK, &click);
        assert!(!done.error && done.text.starts_with("Clicked button “Save” in TextEdit."), "{}", done.text);
        assert_eq!(s.acts(), [format!("press {TEXTEDIT} 0 1")]);
        // used once: the same call again is refused
        assert_eq!(r.run(CLICK, &click).text, NO_YES);
        // two yeses for the same click are two clicks, and no more
        for _ in 0..2 {
            let a = card(&r, CLICK, &click);
            r.answered(CLICK, &click, &a);
        }
        assert!(!r.run(CLICK, &click).error);
        assert!(!r.run(CLICK, &click).error);
        assert!(r.run(CLICK, &click).error);
        assert_eq!(s.acts().len(), 3);
        // a yes left unused goes after its time
        let a = card(&r, CLICK, &click);
        r.answered(CLICK, &click, &a);
        r.state.lock().unwrap().grants[0].at -= GRANT_TTL;
        assert_eq!(r.run(CLICK, &click).text, NO_YES);
        assert_eq!(s.acts().len(), 3);
    }

    #[test]
    fn typing_shows_the_exact_text_and_reads_it_back() {
        let (s, r) = room();
        look(&r, "TextEdit");
        let args = json!({"app": "TextEdit", "element_index": 6, "value": "Mint Shop\nBangkok"});
        let a = card(&r, SET, &args);
        assert_eq!(a.shown.title(), "Type into text field “Name” in TextEdit?");
        assert_eq!(a.shown.lines(), format!("App: TextEdit\nWindow: Untitled\nControl: text field “Name”\n{NAMED}\nText: Mint Shop\nBangkok"));
        r.answered(SET, &args, &a);
        let done = r.run(SET, &args);
        assert!(done.text.contains("it now holds exactly that text"), "{}", done.text);
        assert_eq!(s.acts(), [format!("set {TEXTEDIT} 0 5 Mint Shop\nBangkok")]);
        for bad in [json!({"app": "TextEdit", "element_index": 6, "value": "a\u{7}b"}), json!({"app": "TextEdit", "element_index": 6, "value": "x".repeat(TEXT_CHARS + 1)}), json!({"app": "TextEdit", "element_index": 6})] {
            assert!(matches!(r.ask(SET, &bad), Decision::Refuse(_)), "{bad}");
        }
    }

    /// A control that changed, went, or whose app quit between the yes and the run is not touched.
    #[test]
    fn an_action_touches_only_the_control_the_card_named() {
        let (s, r) = room();
        look(&r, "TextEdit");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let yes = |r: &Room| {
            let a = card(r, CLICK, &click);
            r.answered(CLICK, &click, &a);
        };
        yes(&r);
        s.change(TEXTEDIT, 0, 1, |x| x.label = "Delete".into());
        assert!(r.run(CLICK, &click).text.contains("changed since the person said yes"));
        s.change(TEXTEDIT, 0, 1, |x| x.label = "Save".into());
        // a fresh look renumbers, and a click names an element of the latest look
        look(&r, "TextEdit");
        yes(&r);
        s.remove(TEXTEDIT, 0, 1);
        assert!(r.run(CLICK, &click).text.contains("gone"));
        let (s, r) = room();
        look(&r, "TextEdit");
        yes(&r);
        s.quit(TEXTEDIT);
        assert!(r.run(CLICK, &click).text.contains("no longer open"));
        assert!(s.acts().is_empty());
        // and an element that is not in the latest look is not asked about
        let (_, r) = room();
        assert!(refused(&r, CLICK, &click).contains("Call `get_app_state` for TextEdit first"));
        look(&r, "TextEdit");
        assert!(refused(&r, CLICK, &json!({"app": "TextEdit", "element_index": 99})).contains("no element [99]"));
    }

    /// Nothing is looked at or done while the screen is locked, and a yes waiting then is spent.
    #[test]
    fn nothing_runs_while_the_screen_is_locked() {
        let (s, r) = room();
        look(&r, "TextEdit");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a = card(&r, CLICK, &click);
        r.answered(CLICK, &click, &a);
        s.lock(true);
        let n = s.calls().len();
        for (tool, args) in [(LIST, json!({})), (LOOK, json!({"app": "TextEdit"})), (CLICK, click.clone())] {
            assert!(refused(&r, tool, &args).contains("locked"), "{tool}");
            let out = r.run(tool, &args);
            assert!(out.error && out.text.contains("locked"), "{tool}");
        }
        assert_eq!(s.calls().len(), n, "the Mac was not read or worked");
        s.lock(false);
        assert_eq!(r.run(CLICK, &click).text, NO_YES, "the yes given before the lock was spent");
        assert!(s.acts().is_empty());
    }

    #[test]
    fn without_accessibility_nothing_is_offered() {
        let s = Arc::new(Stand::new().no_accessibility());
        let r = Room::new(s.clone());
        assert!(refused(&r, LIST, &json!({})).contains("Accessibility"));
        assert!(r.run(LIST, &json!({})).error);
        assert!(s.calls().is_empty());
    }

    #[test]
    fn a_picture_comes_only_with_screen_capture() {
        let (_, r) = room();
        let args = json!({"app": "TextEdit", "picture": true});
        let a = card(&r, LOOK, &args);
        r.answered(LOOK, &args, &a);
        assert_eq!(r.run(LOOK, &args).image.as_deref(), Some(&b"\x89PNG stand-in"[..]));
        assert_eq!(r.run(LOOK, &json!({"app": "TextEdit"})).image, None);
        let s = Arc::new(Stand::new().no_screen());
        let r = Room::new(s.clone());
        let a = card(&r, LOOK, &args);
        r.answered(LOOK, &args, &a);
        let out = r.run(LOOK, &args);
        assert!(out.image.is_none() && out.text.contains("Screen capture"));
        assert!(!s.calls().iter().any(|c| c.starts_with("picture")));
    }

    #[test]
    fn a_key_is_pressed_in_the_window_the_card_named_and_never_a_blocked_shortcut() {
        let (s, r) = room();
        let args = json!({"app": "TextEdit", "key": "cmd+s"});
        let a = card(&r, KEY, &args);
        assert_eq!(a.shown.title(), "Press Cmd+S in TextEdit?");
        assert_eq!(a.shown.lines(), "App: TextEdit\nWindow: Untitled\nKeys: Cmd+S");
        r.answered(KEY, &args, &a);
        assert!(!r.run(KEY, &args).error);
        assert_eq!(s.acts(), [format!("key {TEXTEDIT} Cmd+S 0x01")]);
        // the app's front window changed after the yes: the key is not pressed
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.focus(TEXTEDIT, "Letter to the bank.rtf");
        assert!(r.run(KEY, &args).text.contains("different window"));
        assert_eq!(s.acts().len(), 1);
        for blocked in ["Cmd+Q", "Cmd+Shift+Q", "Ctrl+Cmd+Q", "Cmd+Option+Escape", "Cmd+Shift+Delete"] {
            assert!(refused(&r, KEY, &json!({"app": "TextEdit", "key": blocked})).contains("never sends it"), "{blocked}");
        }
        assert!(matches!(r.ask(KEY, &json!({"app": "TextEdit", "key": "Return Return"})), Decision::Refuse(_)));
    }

    #[test]
    fn a_menu_item_is_chosen_by_its_path_and_never_from_the_apple_menu() {
        let (s, r) = room();
        let args = json!({"app": "TextEdit", "menu": ["File", "Save…"]});
        let a = card(&r, MENU, &args);
        assert_eq!(a.shown.title(), "Choose File › Save… in TextEdit?");
        r.answered(MENU, &args, &a);
        assert!(!r.run(MENU, &args).error);
        assert_eq!(s.acts(), [format!("menu {TEXTEDIT} File › Save…")]);
        for bad in [json!(["Apple", "System Settings…"]), json!(["\u{F8FF}", "Log Out"]), json!(["File"]), json!(["File", ""]), json!(["File", 3]), json!("File › Save")] {
            assert!(matches!(r.ask(MENU, &json!({"app": "TextEdit", "menu": bad})), Decision::Refuse(_)), "{bad}");
        }
    }

    #[test]
    fn an_app_is_named_by_its_bundle_or_its_name_and_an_unknown_one_is_said() {
        let (_, r) = room();
        assert!(refused(&r, LOOK, &json!({"app": "Photoshop"})).contains("list_windows"));
        assert!(refused(&r, LOOK, &json!({})).contains("Name the app"));
        assert!(matches!(r.ask(LOOK, &json!({"app": " com.apple.textedit "})), Decision::Card(_)));
        assert!(refused(&r, "run_shell", &json!({"app": "TextEdit"})).contains("not a computer use tool"));
        assert!(r.run("run_shell", &json!({})).error);
    }

    /// An app names its own controls and windows, and a web page in an allowed browser does so freely. Invisible format
    /// characters (a right-to-left override, a zero-width space) are taken out of everything shown and compared, so a
    /// card cannot read otherwise than what it names, and text to type that holds any is refused: the person sees
    /// exactly what is typed.
    #[test]
    fn invisible_format_characters_are_never_shown_and_never_typed() {
        let (s, r) = room();
        s.change(TEXTEDIT, 0, 1, |x| x.label = "Pay \u{202E}0001 THB\u{202C} now\u{200B}".into());
        let seen = look(&r, "TextEdit").text;
        assert!(seen.contains("[2] button “Pay 0001 THB now”"), "{seen}");
        let click = json!({"app": "TextEdit", "element_index": 2});
        let a = card(&r, CLICK, &click);
        for shown in [a.shown.title(), a.shown.lines(), serde_json::to_string(&a.shown).unwrap()] {
            assert!(!shown.chars().any(|c| matches!(c, '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200B}'..='\u{200F}' | '\u{FEFF}')), "{shown:?}");
        }
        for bad in ["Mint\u{202E}", "a\u{2067}b", "zero\u{200B}width", "\u{FEFF}x", "tag\u{E0041}"] {
            let why = refused(&r, SET, &json!({"app": "TextEdit", "element_index": 6, "value": bad}));
            assert!(why.contains("invisible"), "{bad:?}: {why}");
        }
        // Thai, with its combining vowels and tone marks, and an emoji with its variation selector, type as written
        for ok in ["ร้านมิ้นท์", "สวัสดีค่ะ ☕️"] {
            assert!(matches!(r.ask(SET, &json!({"app": "TextEdit", "element_index": 6, "value": ok})), Decision::Card(_)), "{ok}");
        }
    }

    /// A yes is bound to the control's window, its place in the window's tree and its spot on screen at the moment of the
    /// ask, not only to its role and name, which a web page keeps as it likes: a control that moved, changed its place
    /// or is now in another window is not touched, and the agent asks again.
    #[test]
    fn a_yes_is_bound_to_where_the_control_was_at_the_ask() {
        let click = json!({"app": "TextEdit", "element_index": 2});
        let yes = |r: &Room| {
            let a = card(r, CLICK, &click);
            r.answered(CLICK, &click, &a);
        };
        let edits: [(&str, Box<dyn Fn(&mut crate::computer::stand::Facts)>); 4] = [
            ("moved on screen", Box::new(|x| x.frame[1] += 40)),
            ("resized", Box::new(|x| x.frame[2] = 300)),
            ("another place in the tree, same name", Box::new(|x| x.path = vec![3])),
            ("deeper in the tree, same name", Box::new(|x| x.path = vec![0, 0])),
        ];
        for (what, edit) in edits {
            let (s, r) = room();
            look(&r, "TextEdit");
            yes(&r);
            s.change(TEXTEDIT, 0, 1, edit);
            let out = r.run(CLICK, &click);
            assert!(out.error && out.text.contains("moved or changed its place"), "{what}: {}", out.text);
            assert!(s.acts().is_empty(), "{what}");
            // asked again where it is now, it runs
            yes(&r);
            assert!(!r.run(CLICK, &click).error, "{what}");
        }
        // the name and role are taken as they are at the ask, not at the look
        let (s, r) = room();
        look(&r, "TextEdit");
        s.change(TEXTEDIT, 0, 1, |x| x.label = "Delete all".into());
        assert_eq!(card(&r, CLICK, &click).shown.control.as_deref(), Some("button “Delete all”"));
        // a control that went between the look and the ask is not asked about
        s.remove(TEXTEDIT, 0, 1);
        assert!(refused(&r, CLICK, &click).contains("gone"));
    }

    /// With Screen capture, a click or typing card carries a small picture of the control as it is at the ask; without
    /// it, or for a control as large as a window's content, none, and the card is whole without one.
    #[test]
    fn a_card_shows_a_small_picture_of_the_control_with_screen_capture() {
        let (s, r) = room();
        look(&r, "TextEdit");
        let a = card(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
        assert_eq!(a.shown.picture.as_deref(), Some(super::super::hub::base64(b"\x89PNG control").as_str()));
        assert!(s.calls().contains(&format!("snapshot {} [100, 130, 80, 24]", crate::computer::stand::window_number(TEXTEDIT, 0))));
        assert_eq!(serde_json::to_value(&a.shown).unwrap()["picture"], json!(super::super::hub::base64(b"\x89PNG control")));
        // a key or a menu item has no control to show
        assert!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Return"})).shown.picture.is_none());
        // the text area as large as a document: no picture of its content
        s.change(TEXTEDIT, 0, 2, |x| x.frame = [100, 100, 600, 400]);
        let n = s.calls().len();
        assert!(card(&r, CLICK, &json!({"app": "TextEdit", "element_index": 3})).shown.picture.is_none());
        assert_eq!(s.calls().len(), n, "nothing was captured");
        let s = Arc::new(Stand::new().no_screen());
        let r = Room::new(s.clone());
        look(&r, "TextEdit");
        assert!(card(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2})).shown.picture.is_none());
        assert!(!s.calls().iter().any(|c| c.starts_with("snapshot")));
    }

    /// macOS's password prompt (SecurityAgent) and its Touch ID and password prompt (`coreautha`) run from `.bundle`s,
    /// not `.app`s: refused by their bundle identifiers, and refused anyway when one is not read, as any window of a
    /// program that is part of macOS with no bundle identifier, or of one that does not run as this person.
    #[test]
    fn macos_prompts_are_refused_whatever_kind_of_bundle_they_are() {
        let app = |bundle: &str, path: &str, mine: bool| App { pid: 9, name: "x".into(), bundle: bundle.into(), path: path.into(), mine };
        let agent = "/System/Library/Frameworks/Security.framework/Versions/A/MachServices/SecurityAgent.bundle/Contents/MacOS/SecurityAgent";
        let touch = "/System/Library/Frameworks/LocalAuthentication.framework/Support/coreautha.bundle/Contents/MacOS/coreautha";
        for (bundle, path) in [("com.apple.SecurityAgent", agent), ("com.apple.LocalAuthentication.UIAgent", touch)] {
            assert_eq!(super::refused(&app(bundle, path, true), 1).as_deref(), REFUSED.iter().find(|(b, _)| *b == bundle).map(|(_, w)| *w), "{bundle}");
            // the identifier not read: part of macOS with none
            assert!(super::refused(&app("", path, true), 1).unwrap().contains("macOS itself"), "{path}");
            // running as another user (the system), whatever its identifier
            assert!(super::refused(&app(bundle, path, false), 1).is_some(), "{path}");
        }
        assert!(super::refused(&app("com.apple.TextEdit", "/System/Applications/TextEdit.app/Contents/MacOS/TextEdit", false), 1).unwrap().contains("does not run as you"));
        // a program whose path cannot be read and has no identifier is left alone too
        assert!(super::refused(&app("", "", true), 1).is_some());
        // the person's own program with no bundle (a script's window, say) outside /System stays possible
        assert!(super::refused(&app("", "/Users/k/bin/tool", true), 1).is_none());
        // and through the room: such an app is never offered or looked at
        let (s, r) = room();
        s.add_app(App { pid: 500, name: "SecurityAgent".into(), bundle: String::new(), path: agent.into(), mine: false });
        assert!(refused(&r, LOOK, &json!({"app": "SecurityAgent"})).starts_with("Computer use never looks at or works"));
        assert!(!r.run(LIST, &json!({})).text.contains("SecurityAgent"));
    }

    /// Typing puts the text in place of everything the field holds (the Mac sets the field's value). So a field that
    /// holds anything is a different, stronger card that says so and how much it holds, an empty one is typed into, and
    /// a yes is bound to what the field held at the ask: a yes to type into an empty field never covers it once filled,
    /// and a yes to replace never covers other text.
    #[test]
    fn typing_into_a_field_that_holds_text_says_it_replaces_everything() {
        let (s, r) = room();
        look(&r, "TextEdit");
        // the text area holds "Dear bank," (10 characters)
        let replace = json!({"app": "TextEdit", "element_index": 3, "value": "Thanks!"});
        let a = card(&r, SET, &replace);
        assert_eq!(a.shown.act, "replace");
        assert_eq!(a.shown.title(), "Replace everything in text area (10 characters) in TextEdit?");
        assert_eq!(serde_json::to_value(&a.shown).unwrap()["replaces"], json!(10));
        assert!(a.shown.lines().ends_with("\nReplace with: Thanks!"), "{}", a.shown.lines());
        // an empty field is typed into
        let typing = json!({"app": "TextEdit", "element_index": 6, "value": "Mint"});
        let t = card(&r, SET, &typing);
        assert_eq!((t.shown.act, t.shown.title()), ("set", "Type into text field “Name” in TextEdit?".to_string()));
        assert!(serde_json::to_value(&t.shown).unwrap().get("replaces").is_none());
        // the yes to type, and the field filled before the run: nothing is typed
        r.answered(SET, &typing, &t);
        s.change(TEXTEDIT, 0, 5, |x| x.value = Some("Old name".into()));
        let out = r.run(SET, &typing);
        assert!(out.error && out.text.contains("holds other text"), "{}", out.text);
        // the yes to replace, and the text changed (to as many characters) before the run: nothing is typed
        r.answered(SET, &replace, &a);
        s.change(TEXTEDIT, 0, 2, |x| x.value = Some("Dear Bank.".into()));
        let out = r.run(SET, &replace);
        assert!(out.error && out.text.contains("holds other text"), "{}", out.text);
        assert!(s.acts().is_empty());
        // asked again and allowed, it replaces exactly what the card said
        let a = card(&r, SET, &replace);
        r.answered(SET, &replace, &a);
        assert!(!r.run(SET, &replace).error);
        assert_eq!(s.acts(), [format!("set {TEXTEDIT} 0 2 Thanks!")]);
        // what a field holds counts whole: a lone space, an invisible character, a number, one character
        for (held, n, title) in [(" ", 1, "(1 character)"), ("\u{200B}", 1, "(1 character)"), ("42", 2, "(2 characters)"), ("ร้าน", 4, "(4 characters)")] {
            s.change(TEXTEDIT, 0, 5, |x| x.value = Some(held.into()));
            let a = card(&r, SET, &typing);
            assert_eq!(a.shown.act, "replace", "{held:?}");
            assert_eq!(serde_json::to_value(&a.shown).unwrap()["replaces"], json!(n), "{held:?}");
            assert!(a.shown.title().contains(title), "{held:?}: {}", a.shown.title());
        }
        // a field whose content cannot be read is not asked about: the card could not say what typing replaces
        s.change(TEXTEDIT, 0, 5, |x| x.value = None);
        assert!(refused(&r, SET, &typing).contains("cannot read what"));
    }

    /// macOS's prompts and its helpers are refused by where they run, not only by name: SecurityAgentHelper and
    /// LocalAuthenticationRemoteService run as the person, have bundle identifiers and live under `/System/`, as an
    /// XPC service. A program of macOS is let in only when it is an app a person opens from one of macOS's
    /// Applications folders, or the Finder.
    #[test]
    fn macos_helpers_that_are_not_apps_a_person_opens_are_refused_by_where_they_run() {
        let app = |bundle: &str, path: &str| App { pid: 9, name: "x".into(), bundle: bundle.into(), path: path.into(), mine: true };
        let agent = "/System/Library/Frameworks/Security.framework/Versions/A/MachServices/SecurityAgent.bundle/Contents/XPCServices";
        for (bundle, path) in [
            ("com.apple.SecurityAgentHelper.arm64", format!("{agent}/SecurityAgentHelper-arm64.xpc/Contents/MacOS/SecurityAgentHelper-arm64")),
            ("com.apple.SecurityAgentHelper.x86_64", format!("{agent}/SecurityAgentHelper-x86_64.xpc/Contents/MacOS/SecurityAgentHelper-x86_64")),
            ("com.apple.LocalAuthenticationRemoteService", "/System/Library/PrivateFrameworks/LocalAuthenticationUI.framework/Versions/A/XPCServices/LocalAuthenticationRemoteService.xpc/Contents/MacOS/LocalAuthenticationRemoteService".into()),
            // helpers no list names yet, of every kind a program of macOS comes in
            ("com.apple.example.service", "/System/Library/PrivateFrameworks/Example.framework/XPCServices/Example.xpc/Contents/MacOS/Example".into()),
            ("com.apple.example.extension", "/System/Library/ExtensionKit/Extensions/Example.appex/Contents/MacOS/Example".into()),
            ("com.apple.example.plugin", "/System/Library/CoreServices/Example.bundle/Contents/MacOS/Example".into()),
            ("com.apple.example.nested", "/System/Library/PrivateFrameworks/Example.framework/Versions/A/Resources/Example.app/Contents/MacOS/Example".into()),
            ("com.apple.example.widget", "/System/Applications/Notes.app/Contents/PlugIns/Widget.appex/Contents/MacOS/Widget".into()),
            // macOS's own agents and alerts, which are apps but not ones a person opens
            ("com.apple.notificationcenterui", "/System/Library/CoreServices/NotificationCenter.app/Contents/MacOS/NotificationCenter".into()),
            ("com.apple.controlcenter", "/System/Library/CoreServices/ControlCenter.app/Contents/MacOS/ControlCenter".into()),
            ("com.apple.example.alert", "/System/Library/CoreServices/Example Alert.app/Contents/MacOS/Example Alert".into()),
            ("com.apple.example.safari-agent", "/System/Cryptexes/App/usr/libexec/SafariNotificationAgent".into()),
            ("com.apple.example.protect", "/Library/Apple/System/Library/CoreServices/XProtect.app/Contents/MacOS/XProtect".into()),
            ("com.apple.example.daemon", "/usr/libexec/exampled".into()),
            ("", "/usr/sbin/exampled".into()),
            ("", "/sbin/example".into()),
            // a path that does not read as macOS keeps it is not one, even with an identifier
            ("com.apple.example.doubled", "/System/Applications//Notes.app/Contents/MacOS/Notes".into()),
            ("com.apple.example.unread", String::new()),
        ] {
            assert!(super::refused(&app(bundle, &path), 1).is_some(), "{path}");
        }
        // the apps a person opens from macOS, and every program that is not macOS's, stay possible
        for path in [
            "/System/Applications/Notes.app/Contents/MacOS/Notes",
            "/System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal",
            "/System/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari",
            "/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder",
            "/System/Library/CoreServices/Applications/Archive Utility.app/Contents/MacOS/Archive Utility",
            "/Applications/Shopee.app/Contents/MacOS/Shopee",
            "/usr/local/bin/tool",
            "/opt/homebrew/bin/python3",
            "/Users/k/bin/tool",
        ] {
            assert!(super::refused(&app("com.example.app", path), 1).is_none(), "{path}");
        }
    }

    /// A key press goes to the window that had the keyboard at the ask, bound to that window itself and not to its
    /// title: another window with the same title, an untitled one, or none the Mac can tell gets no key.
    #[test]
    fn a_key_goes_only_to_the_window_that_had_the_keyboard_at_the_ask() {
        use crate::computer::stand::f;
        let (s, r) = room();
        // a second untitled document
        s.add_window(TEXTEDIT, "Untitled", vec![f("AXWindow", "Untitled"), f("AXTextArea", "")]);
        let args = json!({"app": "TextEdit", "key": "Return"});
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.focus_window(TEXTEDIT, Some(2));
        let out = r.run(KEY, &args);
        assert!(out.error, "{}", out.text);
        // no window that can be told: no card, and a yes given before is not used
        s.focus_window(TEXTEDIT, None);
        assert!(matches!(r.ask(KEY, &args), Decision::Refuse(_)));
        s.focus_window(TEXTEDIT, Some(0));
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.focus_window(TEXTEDIT, None);
        assert!(r.run(KEY, &args).error);
        // untitled windows: an empty title is no exemption
        s.set_title(TEXTEDIT, 0, "");
        s.set_title(TEXTEDIT, 2, "");
        s.focus_window(TEXTEDIT, Some(0));
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.focus_window(TEXTEDIT, Some(2));
        assert!(r.run(KEY, &args).error);
        assert!(s.acts().is_empty());
        // the same window, and the keyboard moved to another control, or the control moved: no key
        s.set_title(TEXTEDIT, 0, "Untitled");
        s.focus_window(TEXTEDIT, Some(0));
        s.focus_control(TEXTEDIT, 0, Some(5));
        let a = card(&r, KEY, &args);
        assert_eq!(a.shown.lines(), "App: TextEdit\nWindow: Untitled\nControl: text field “Name”\nKeys: Return");
        r.answered(KEY, &args, &a);
        s.focus_control(TEXTEDIT, 0, Some(1));
        assert!(r.run(KEY, &args).text.contains("different window or control"));
        s.focus_control(TEXTEDIT, 0, Some(5));
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.change(TEXTEDIT, 0, 5, |x| x.frame[1] += 40);
        assert!(r.run(KEY, &args).error);
        // the keyboard in a password field: never a key there, asked or not
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.focus_control(TEXTEDIT, 0, Some(3));
        assert!(r.run(KEY, &args).text.contains("password field"));
        assert!(refused(&r, KEY, &args).contains("password field"));
        assert!(s.acts().is_empty());
        // where all of it still holds, the key is pressed
        s.focus_control(TEXTEDIT, 0, Some(5));
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        assert!(!r.run(KEY, &args).error);
        assert_eq!(s.acts(), [format!("key {TEXTEDIT} Return 0x24")]);
    }

    /// Manut AI's own asks are answered in its own windows and on its web pages (approve a reply, delete the shop's
    /// data, join a shop, the owner's web app): an agent must never press Allow on its own ask, whatever the person
    /// allowed. So any window that shows one of them is never looked at or worked, in any app, and another copy of
    /// Manut AI is its own windows too.
    #[test]
    fn manut_ais_own_windows_and_pages_are_refused_wherever_they_show() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        s.add_window(SAFARI, "Shopee Seller Centre", vec![f("AXWindow", "Shopee Seller Centre"), f("AXButton", "Approve")]);
        assert!(!look(&r, "Safari").error);
        let click = json!({"app": "Safari", "element_index": 2});
        let key = json!({"app": "Safari", "key": "Return"});
        let menu = json!({"app": "Safari", "menu": ["File", "Close Window"]});
        for title in ["Approve a reply", "Delete your shop's data", "Join a shop", "Manut AI", "Approve a reply - Google Chrome", "approve A REPLY", "Approve a\u{200B} reply"] {
            s.set_title(SAFARI, 0, title);
            assert!(r.run(LOOK, &json!({"app": "Safari"})).error, "look {title}");
            for (tool, args) in [(CLICK, &click), (KEY, &key), (MENU, &menu)] {
                assert!(matches!(r.ask(tool, args), Decision::Refuse(_)), "{tool} {title}");
            }
        }
        // a yes given while the window showed a shop is not used once it shows an approval page
        s.set_title(SAFARI, 0, "Shopee Seller Centre");
        look(&r, "Safari");
        for (tool, args) in [(CLICK, &click), (KEY, &key), (MENU, &menu)] {
            let a = card(&r, tool, args);
            r.answered(tool, args, &a);
        }
        s.set_title(SAFARI, 0, "Approve a reply");
        for (tool, args) in [(CLICK, &click), (KEY, &key), (MENU, &menu)] {
            assert!(r.run(tool, args).error, "{tool}");
        }
        assert!(s.acts().is_empty());
        // another copy of Manut AI is its own windows, by its name, its bundle or its program
        let app = |name: &str, bundle: &str, path: &str| App { pid: 9, name: name.into(), bundle: bundle.into(), path: path.into(), mine: true };
        for other in [
            app("Manut AI", "xyz.manut.desktop.dev", "/Users/k/Downloads/Manut AI.app/Contents/MacOS/manut"),
            app("manut", "", "/Users/k/manut-ai/apps/desktop/src-tauri/target/debug/manut"),
            app("Manut\u{200B} AI", "com.example.other", "/Applications/Other.app/Contents/MacOS/Other"),
            app("Helper", "xyz.manut.helper", "/Applications/Helper.app/Contents/MacOS/Helper"),
        ] {
            assert!(super::refused(&other, 1).is_some_and(|w| w.contains("Manut AI")), "{other:?}");
        }
    }

    /// A browser that says which page a window shows is read by that page's address, whatever its title: any page of
    /// Manut AI's host, and a link page (approve, delete, join) on any host. The near misses stay ordinary pages.
    #[test]
    fn manut_ais_own_pages_are_known_by_their_address() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        for own in [
            "https://dev.manut.xyz/approve/Abc-123_x",
            "https://manut.xyz/app/",
            "https://staging.manut.xyz/",
            "HTTPS://MANUT.XYZ./delete/t0k3n",
            "https://user@dev.manut.xyz:443/join/x?y=1",
            "http://localhost:5173/approve/tok",
            "https://pages-preview.example/delete/tok#top",
            "https://dev.manut.xyz\u{200B}/approve/x",
        ] {
            assert!(own_address(own), "{own}");
        }
        for other in ["https://evilmanut.xyz/", "https://manut.xyz.example.com/", "https://shopee.co.th/approve", "https://github.com/x/approve/y", "file:///Users/k/approve/x.txt", "https://example.com/?next=/approve/x", ""] {
            assert!(!own_address(other), "{other}");
        }
        // a window whose web area shows an approval page, titled as anything, is never read or worked
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut page = f("AXWebArea", "Shop");
        page.address = Some("https://shopee.co.th/".into());
        s.add_window(SAFARI, "Shop", vec![f("AXWindow", "Shop"), page, f("AXButton", "Approve")]);
        assert!(!look(&r, "Safari").error);
        let click = json!({"app": "Safari", "element_index": 3});
        let key = json!({"app": "Safari", "key": "Return"});
        let a = card(&r, CLICK, &click);
        r.answered(CLICK, &click, &a);
        s.change(SAFARI, 0, 1, |x| x.address = Some("https://dev.manut.xyz/approve/Abc".into()));
        assert!(r.run(CLICK, &click).text.contains("Manut AI's own"));
        assert!(r.run(LOOK, &json!({"app": "Safari"})).text.contains("Manut AI's own"));
        assert!(matches!(r.ask(CLICK, &click), Decision::Refuse(_)));
        assert!(matches!(r.ask(KEY, &key), Decision::Refuse(_)));
        assert!(s.acts().is_empty());
    }

    /// A link that answers an ask by itself (approve, delete, join) is never read out of any window: its secret part is
    /// taken out of every name, value and title an agent reads.
    #[test]
    fn an_approval_link_is_never_read_out() {
        assert_eq!(hide_links("Open https://dev.manut.xyz/approve/Abc-123_x.y~z%20 now"), "Open https://dev.manut.xyz/approve/… now");
        assert_eq!(hide_links("/DELETE/abc and /join/xyz/"), "/DELETE/… and /join/…/");
        assert_eq!(hide_links("ร้าน /approve/ ok"), "ร้าน /approve/ ok");
        let (s, r) = room();
        s.change(TEXTEDIT, 0, 2, |x| x.value = Some("Approve: https://manut.xyz/approve/S3cr3t-token".into()));
        let seen = look(&r, "TextEdit").text;
        assert!(seen.contains("[3] text area: Approve: https://manut.xyz/approve/…"), "{seen}");
        assert!(!seen.contains("S3cr3t"));
    }

    /// A link that answers an ask by itself is hidden however it is written: an agent reading a redirect's address, a
    /// page's source or a JSON document can decode it as easily as a browser does, so the room decodes first.
    #[test]
    fn an_encoded_approval_link_is_never_read_out() {
        let hidden = [
            // Percent-encoded, as a redirect or a tracking link carries it: once, twice, three times, either case.
            "https%3A%2F%2Fdev.manut.xyz%2Fapprove%2FS3cr3t",
            "https://example.com/?next=%2fapprove%2fS3cr3t&x=1",
            "next=https%253A%252F%252Fmanut.xyz%252Fapprove%252FS3cr3t",
            "%25252Fdelete%25252FS3cr3t",
            "HTTPS%3A%2F%2FMANUT.XYZ%2FAPPROVE%2FS3cr3t",
            "%2FApPrOvE%2fS3cr3t",
            // The path's own letters, or the escape's digits, encoded.
            "https://pages-preview.example/%61pprove/S3cr3t",
            "%2F%6A%6F%69%6E%2FS3cr3t",
            "%%32%46approve%%32%46S3cr3t",
            // A backslash, which a browser reads as a slash, plain or encoded.
            "https://manut.xyz\\approve\\S3cr3t",
            "%5Cjoin%5CS3cr3t",
            // JSON and script escapes.
            r"https:\/\/manut.xyz\/approve\/S3cr3t",
            r"/approve/S3cr3t",
            r"\x2fdelete\x2FS3cr3t",
            // HTML character references.
            "https:&#47;&#47;manut.xyz&#47;approve&#47;S3cr3t",
            "&#x2F;delete&#x2f;S3cr3t",
            "&sol;join&sol;S3cr3t",
            // A doubled slash before the token.
            "https://manut.xyz/approve//S3cr3t",
            // The token itself encoded.
            "https://manut.xyz/approve/%53%33cr3t",
        ];
        for text in hidden {
            let out = hide_links(&format!("Open {text} now"));
            assert!(!out.to_ascii_lowercase().contains("s3cr3t") && !out.contains("%53%33"), "{text} -> {out}");
            assert!(out.contains('…') && out.starts_with("Open ") && out.ends_with(" now"), "{text} -> {out}");
        }
        // Near misses stay as they are.
        for text in ["/approve/ ok", "/approved/S3cr3t", "%2Fapproved%2FS3cr3t", "approve S3cr3t", "%2Fapprove%2F and more", "100%25 sure"] {
            assert_eq!(hide_links(text), text, "{text}");
        }
        // A window showing an encoded address of such a page is Manut AI's own, as a browser would read it.
        for own in [
            "https://pages-preview.example/%61pprove/tok",
            "https://pages-preview.example/approve%2Ftok",
            "https://pages-preview.example\\delete\\tok",
            "https://d%65v.manut.xyz/x",
            "HTTPS://MANUT%2EXYZ/",
        ] {
            assert!(own_address(own), "{own}");
        }
        for other in ["https://pages-preview.example/%61pproved/tok", "https://example.com/?next=%2Fapprove%2Fx"] {
            assert!(!own_address(other), "{other}");
        }
    }

    /// The titles the room knows are the ones Manut AI's own pages set, read from their sources, so a renamed page is not
    /// missed.
    #[test]
    fn every_title_manut_ais_own_pages_set_is_known() {
        let mut titles = Vec::new();
        for src in [
            include_str!("../../../../web/src/approve/strings.ts"),
            include_str!("../../../../web/src/delete/strings.ts"),
            include_str!("../../../../web/src/join/strings.ts"),
            include_str!("../../../../../packages/mobile-ui/src/strings/app.ts"),
        ] {
            titles.extend(src.lines().filter(|l| l.trim_start().starts_with("documentTitle: \"")).map(|l| l.split('"').nth(1).unwrap().to_string()));
        }
        let index = include_str!("../../../index.html");
        titles.push(index.split("<title>").nth(1).and_then(|t| t.split("</title>").next()).unwrap().to_string());
        assert!(titles.len() >= 5, "{titles:?}");
        for t in &titles {
            assert!(own_window(t, &[]), "{t}");
        }
        assert!(!own_window("Shopee Seller Centre", &[]));
    }

    /// A key press is sent by the key that types its character on the layout in use, and the layout is read again just
    /// before it is sent: on a French Mac Cmd+A is the key in the US "Q" place, a layout changed since the yes sends
    /// nothing, and a key some layout turned on reads as Cmd+Q is never sent.
    #[test]
    fn a_key_is_sent_by_the_key_that_types_it_on_the_layout_in_use() {
        use crate::computer::stand::{layout, FRENCH, US};
        let (s, r) = room();
        let (french, us) = (layout("French", &FRENCH), layout("U.S.", &US));
        let only = |l: &crate::computer::keys::Layout| Some(Keyboard { current: l.clone(), others: Vec::new() });
        s.set_keyboard(only(&french));
        let args = json!({"app": "TextEdit", "key": "Cmd+A"});
        let a = card(&r, KEY, &args);
        assert_eq!(a.shown.title(), "Press Cmd+A in TextEdit?");
        r.answered(KEY, &args, &a);
        assert!(!r.run(KEY, &args).error);
        assert_eq!(s.acts(), [format!("key {TEXTEDIT} Cmd+A 0x0C")]);
        // the layout changed between the yes and the run: nothing is pressed
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.set_keyboard(only(&us));
        assert!(r.run(KEY, &args).text.contains("keyboard layout changed"));
        // another layout turned on reads French's A key as Q: refused before any card, and a yes given before is not used
        s.set_keyboard(only(&french));
        let a = card(&r, KEY, &args);
        r.answered(KEY, &args, &a);
        s.set_keyboard(Some(Keyboard { current: french.clone(), others: vec![us.clone()] }));
        assert!(r.run(KEY, &args).text.contains("Cmd+Q would quit the app"));
        assert!(refused(&r, KEY, &args).contains("Cmd+Q would quit the app"));
        // a character no key types there, and a layout that cannot be read: no card
        s.set_keyboard(only(&french));
        assert!(refused(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+1"})).contains("no key types “1”"));
        s.set_keyboard(None);
        assert!(refused(&r, KEY, &args).contains("keyboard layout"));
        assert_eq!(s.acts().len(), 1);
    }

    #[test]
    fn roles_read_as_words() {
        assert_eq!(role_words("AXTextArea"), "text area");
        assert_eq!(role_words("AXButton"), "button");
        assert_eq!(role_words(""), "element");
    }

    #[test]
    fn decision_boxes_ask_to_stay_compact_on_the_stack() {
        assert!(std::mem::size_of::<Decision>() <= 32, "Decision grew to {} bytes", std::mem::size_of::<Decision>());
        assert!(secret_spans("").is_empty());
        assert!(secret_spans("/approve/").is_empty());
        assert_eq!(secret_spans("/approve/secret-token-123").len(), 1);
    }

    /// Every place group (bank, payment, no_bots, passwords, remote_control) is refused for look, click, typing,
    /// key and menu before any card, and hidden from the window list (both refused apps and refused window titles).
    #[test]
    fn every_place_group_refuses_look_click_typing_key_and_menu_before_any_card() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        s.add_app(App { pid: 700, name: "1Password".into(), bundle: "com.1password.1password".into(), path: "/Applications/1Password.app/Contents/MacOS/1Password".into(), mine: true });
        s.add_app(App { pid: 701, name: "AnyDesk".into(), bundle: "com.philandro.anydesk".into(), path: "/Applications/AnyDesk.app/Contents/MacOS/AnyDesk".into(), mine: true });
        s.add_window(700, "Private Vault", vec![f("AXWindow", "Private Vault"), f("AXButton", "Copy")]);
        s.add_window(701, "Remote Desk 123", vec![f("AXWindow", "Remote Desk 123"), f("AXButton", "Connect")]);

        // Password managers and remote control apps are refused before any card and omitted from list_windows.
        for (app_name, expected_word) in [("1Password", "password managers"), ("AnyDesk", "remote control")] {
            for (tool, args) in [
                (LOOK, json!({"app": app_name})),
                (CLICK, json!({"app": app_name, "element_index": 2})),
                (SET, json!({"app": app_name, "element_index": 2, "value": "hi"})),
                (KEY, json!({"app": app_name, "key": "Return"})),
                (MENU, json!({"app": app_name, "menu": ["File", "Open"]})),
            ] {
                let why = refused(&r, tool, &args);
                assert!(why.contains(expected_word), "{app_name} {tool}: {why}");
            }
        }
        let list_before = r.run(LIST, &json!({})).text;
        assert!(!list_before.contains("1Password") && !list_before.contains("AnyDesk"));

        // Allow Safari on a neutral page, then test all five groups in browser windows (address and no-address titles).
        let mut page = f("AXWebArea", "Docs");
        page.address = Some("https://docs.example.test/".into());
        let mut field = f("AXTextField", "Note");
        field.value = Some(String::new());
        s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), page, f("AXButton", "Next"), field]);
        s.add_window(SAFARI, "Sibling Notes", vec![f("AXWindow", "Sibling Notes"), f("AXButton", "Open")]);
        assert!(!look(&r, "Safari").error);

        let click = json!({"app": "Safari", "element_index": 3});
        let typing = json!({"app": "Safari", "element_index": 4, "value": "hello"});
        let key = json!({"app": "Safari", "key": "Return"});
        let menu = json!({"app": "Safari", "menu": ["File", "Reload"]});

        for (title, address, expected_words) in [
            ("Account Summary", Some("https://kbiz.kasikornbank.com/"), vec!["bank", "themselves"]),
            ("Checkout Page", Some("https://checkout.stripe.com/pay/demo"), vec!["payment", "themselves"]),
            ("Seller Portal", Some("https://seller.shopee.co.th/"), vec!["automated use", "file", "connector"]),
            ("Vault", Some("https://my.1password.com/vaults"), vec!["password managers"]),
            ("Host Access", Some("https://remotedesktop.google.com/access"), vec!["remote control"]),
            ("K BIZ - Secret Account 9999", None, vec!["bank", "themselves"]),
            ("Stripe Checkout - Secret Order", None, vec!["payment", "themselves"]),
            ("FlowAccount - Secret Invoice", None, vec!["automated use"]),
            ("Bitwarden - Secret Vault", None, vec!["password managers"]),
            ("Chrome Remote Desktop - Demo Mac", None, vec!["remote control"]),
        ] {
            s.set_title(SAFARI, 0, title);
            s.change(SAFARI, 0, 1, |x| x.address = address.map(str::to_string));

            let list_text = r.run(LIST, &json!({})).text;
            assert!(!list_text.contains(title), "title leaked in list_windows for {title}: {list_text}");
            assert!(list_text.contains("1. (not shown)") && list_text.contains("2. Sibling Notes"), "{list_text}");

            let look_ask_why = refused(&r, LOOK, &json!({"app": "Safari"}));
            let look_run = r.run(LOOK, &json!({"app": "Safari"}));
            assert!(look_run.error, "look {title}");
            for w in &expected_words {
                assert!(look_ask_why.contains(w), "ask look {title}: {look_ask_why}");
                assert!(look_run.text.contains(w), "run look {title}: {}", look_run.text);
            }
            for (tool, args) in [(CLICK, &click), (SET, &typing), (KEY, &key), (MENU, &menu)] {
                let why = refused(&r, tool, args);
                for w in &expected_words {
                    assert!(why.contains(w), "{tool} {title}: {why}");
                }
            }
        }
        assert!(s.acts().is_empty());
    }

    /// Thaimart (`thaimart.com`, `seller.thaimart.com`, encoded addresses and title-only windows) is refused in `no_bots`
    /// for look and every action before any card; look-alikes (`notthaimart.com`, `thaimart.com.example.org`) are not.
    #[test]
    fn thaimart_hosts_subdomains_encoded_and_titles_are_refused_and_lookalikes_are_not() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut page = f("AXWebArea", "Docs");
        page.address = Some("https://docs.example.test/".into());
        let mut field = f("AXTextField", "Search");
        field.value = Some(String::new());
        s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), page, f("AXButton", "Next"), field]);
        assert!(!look(&r, "Safari").error);

        let click = json!({"app": "Safari", "element_index": 3});
        let typing = json!({"app": "Safari", "element_index": 4, "value": "demo"});
        let key = json!({"app": "Safari", "key": "Return"});
        let menu = json!({"app": "Safari", "menu": ["File", "Reload"]});

        for (title, address) in [
            ("Home", Some("https://thaimart.com/")),
            ("Orders", Some("https://seller.thaimart.com/orders")),
            ("Encoded", Some("https://th%61imart.com/")),
            ("Encoded Subdomain", Some("https%3A%2F%2Fseller.thaimart.com%2Flogin")),
            ("Thaimart - Safari", None),
        ] {
            s.set_title(SAFARI, 0, title);
            s.change(SAFARI, 0, 1, |x| x.address = address.map(str::to_string));
            assert!(refused(&r, LOOK, &json!({"app": "Safari"})).contains("automated use"), "ask look {title}");
            let look_reply = r.run(LOOK, &json!({"app": "Safari"}));
            assert!(look_reply.error && look_reply.text.contains("automated use"), "run look {title}");
            for (tool, args) in [(CLICK, &click), (SET, &typing), (KEY, &key), (MENU, &menu)] {
                let why = refused(&r, tool, args);
                assert!(why.contains("automated use") && why.contains("Thaimart"), "{tool} {title}: {why}");
            }
        }

        // Look-alikes are not matched by the Thaimart entry.
        for lookalike in ["https://notthaimart.com/", "https://thaimart.com.example.org/"] {
            s.set_title(SAFARI, 0, "Sample Page");
            s.change(SAFARI, 0, 1, |x| x.address = Some(lookalike.into()));
            assert!(!r.run(LOOK, &json!({"app": "Safari"})).error, "lookalike refused: {lookalike}");
            assert!(matches!(r.ask(CLICK, &click), Decision::Card(_)), "click lookalike: {lookalike}");
        }
        assert!(s.acts().is_empty());
    }

    /// A yes granted while a tab showed an ordinary page is never used if the tab navigates to a listed host (including
    /// subdomains, userinfo/ports and encoded URLs) before the action runs.
    #[test]
    fn a_tab_that_changes_to_a_listed_place_between_ask_and_run_is_refused() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut page = f("AXWebArea", "Docs");
        page.address = Some("https://docs.example.test/".into());
        let mut field = f("AXTextField", "Note");
        field.value = Some(String::new());
        s.add_window(SAFARI, "Docs", vec![f("AXWindow", "Docs"), page, f("AXButton", "Continue"), field]);
        assert!(!look(&r, "Safari").error);

        let click = json!({"app": "Safari", "element_index": 3});
        let typing = json!({"app": "Safari", "element_index": 4, "value": "demo"});
        let key = json!({"app": "Safari", "key": "Return"});
        let menu = json!({"app": "Safari", "menu": ["File", "Reload"]});

        for next_url in [
            "https://kbiz.kasikornbank.com/transfer",
            "https://user:pass@seller.shopee.co.th:8443/orders",
            "https://s%65ller.th%61imart.com/payouts",
            "https://x%2fy@checkout.stripe.com/pay",
        ] {
            s.set_title(SAFARI, 0, "Docs");
            s.change(SAFARI, 0, 1, |x| x.address = Some("https://docs.example.test/".into()));
            for (tool, args) in [(CLICK, &click), (SET, &typing), (KEY, &key), (MENU, &menu)] {
                let a = card(&r, tool, args);
                r.answered(tool, args, &a);
            }
            // Tab navigates to the listed host before any action runs, keeping the same title and control tree.
            s.change(SAFARI, 0, 1, |x| x.address = Some(next_url.into()));
            for (tool, args) in [(CLICK, &click), (SET, &typing), (KEY, &key), (MENU, &menu)] {
                let reply = r.run(tool, args);
                assert!(reply.error, "{tool} ran after navigating to {next_url}: {}", reply.text);
            }
        }
        assert!(s.acts().is_empty());
    }

    /// Hardening checks from security review: menus fail closed when focus is unknown; unallowed browsers never reveal
    /// which bank is open; toolbar/address-bar controls on a listed page with an unlisted title are refused; windows
    /// with more than MAX_NODES elements before the web area are still refused; pictures re-check after capture;
    /// background browser tab titles matching listed places are blanked; and ordinary non-browser documents or browser
    /// pages with known non-listed addresses are not falsely refused by title.
    #[test]
    fn places_hardening_covers_focus_privacy_large_trees_pictures_tabs_and_documents() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut bank_page = f("AXWebArea", "Login");
        bank_page.address = Some("https://kbiz.kasikornbank.com/".into());
        s.add_window(SAFARI, "K BIZ", vec![f("AXWindow", "K BIZ"), bank_page, f("AXButton", "Sign in")]);

        // Before Safari is allowed in this chat, press_key and choose_menu_item refuse without naming the bank.
        for (tool, args) in [
            (KEY, json!({"app": "Safari", "key": "Escape"})),
            (MENU, json!({"app": "Safari", "menu": ["File", "Print…"]})),
        ] {
            let why = refused(&r, tool, &args);
            let low = why.to_ascii_lowercase();
            assert!(!low.contains("kasikorn") && !low.contains("kbank") && !low.contains("bank"), "{tool} leaked bank name: {why}");
        }

        // Menus fail closed when the focused window cannot be told.
        s.focus_window(SAFARI, None);
        assert!(refused(&r, MENU, &json!({"app": "Safari", "menu": ["File", "Print…"]})).contains("cannot tell which window"));
        s.focus_window(SAFARI, Some(0));

        // Ordinary documents in non-browser apps (TextEdit) are never refused by title.
        s.add_window(TEXTEDIT, "thaimart-orders.csv", vec![f("AXWindow", "thaimart-orders.csv"), f("AXButton", "Save")]);
        assert!(!look(&r, "TextEdit").error);
        let csv_look = r.run(LOOK, &json!({"app": "TextEdit", "window": 3}));
        assert!(!csv_look.error, "{}", csv_look.text);

        // Browser page with known non-listed address and listed-sounding title (Google Sheets) stays allowed, and
        // background tabs matching listed places are blanked in look output.
        let mut sheets = f("AXWebArea", "Sheet");
        sheets.address = Some("https://docs.google.com/spreadsheets/d/demo".into());
        let mut bg_tab = f("AXRadioButton", "K BIZ - Account 1234");
        bg_tab.subrole = "AXTabButton";
        let mut ok_tab = f("AXRadioButton", "Budget 2026");
        ok_tab.subrole = "AXTabButton";
        let mut url_bar = f("AXTextField", "Address");
        url_bar.value = Some(String::new());
        s.add_window(
            SAFARI,
            "Facebook Ads budget - Google Sheets",
            vec![f("AXWindow", "Facebook Ads budget - Google Sheets"), sheets, bg_tab, ok_tab, url_bar],
        );
        // Allow Safari using window 2 (Google Sheets).
        let look_w2 = json!({"app": "Safari", "window": 2});
        let a = card(&r, LOOK, &look_w2);
        r.answered(LOOK, &look_w2, &a);
        let seen = r.run(LOOK, &look_w2);
        assert!(!seen.error, "{}", seen.text);
        assert!(seen.text.contains("Budget 2026") && !seen.text.contains("K BIZ"), "background tab leaked: {}", seen.text);

        // With a hidden background tab present, requesting a picture omits the image so the tab strip does not leak it.
        let hidden_pic = r.run(LOOK, &json!({"app": "Safari", "window": 2, "picture": true}));
        assert!(!hidden_pic.error && hidden_pic.image.is_none(), "picture leaked hidden background tab: {:?}", hidden_pic);
        assert!(hidden_pic.text.contains("background tab"), "{}", hidden_pic.text);

        // Once no background tab is hidden, a tab that navigates to a listed host DURING picture_by_id is refused and
        // never returns the image.
        s.change(SAFARI, 1, 2, |x| x.label = "Notes".into());
        s.on_picture(|st| st.change(SAFARI, 1, 1, |x| x.address = Some("https://kbiz.kasikornbank.com/".into())));
        let pic = r.run(LOOK, &json!({"app": "Safari", "window": 2, "picture": true}));
        assert!(pic.error && pic.image.is_none(), "picture returned after navigation: {:?}", pic);

        // A window with more than MAX_NODES elements (but within MAX_ADDRESS_SCAN) before its AXWebArea is still
        // refused via window_state.
        let mut many = vec![f("AXWindow", "Shopee Seller Centre")];
        for i in 0..MAX_NODES + 5 {
            many.push(f("AXStaticText", &format!("item {i}")));
        }
        let mut late_web = f("AXWebArea", "Portal");
        late_web.address = Some("https://seller.shopee.co.th/".into());
        many.push(late_web);
        s.add_window(SAFARI, "Shopee Seller Centre", many);
        let look_w3 = json!({"app": "Safari", "window": 3});
        assert!(refused(&r, LOOK, &look_w3).contains("automated use"));
        assert!(r.run(LOOK, &look_w3).error);
        let list_text = r.run(LIST, &json!({})).text;
        assert!(list_text.contains("3. (not shown)"), "{list_text}");
    }

    /// Incomplete address scans (exceeding MAX_ADDRESS_SCAN or a failed accessibility read) fail closed across listing,
    /// looking and every action, and window closures or reorderings before or during capture never return another
    /// window's picture or validate a different window at the same ordinal.
    #[test]
    fn incomplete_address_scans_window_reorders_and_blanked_tabs_fail_closed() {
        use crate::computer::stand::{f, SAFARI, SAFARI_PATH};
        let (s, r) = room();
        s.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });

        // Window 1 (index 0): allowed page A.
        let mut page_a = f("AXWebArea", "Docs");
        page_a.address = Some("https://example.com/a".into());
        let mut field_a = f("AXTextField", "Search");
        field_a.value = Some(String::new());
        s.add_window(SAFARI, "Docs A", vec![f("AXWindow", "Docs A"), page_a, f("AXButton", "Go"), field_a]);

        // Window 2 (index 1): refused bank page B.
        let mut page_b = f("AXWebArea", "Portal");
        page_b.address = Some("https://kbiz.kasikornbank.com/".into());
        s.add_window(SAFARI, "Account Summary", vec![f("AXWindow", "Account Summary"), page_b, f("AXButton", "Transfer")]);

        // Window 3 (index 2): allowed page C.
        let mut page_c = f("AXWebArea", "Notes");
        page_c.address = Some("https://example.com/c".into());
        s.add_window(SAFARI, "Notes C", vec![f("AXWindow", "Notes C"), page_c, f("AXButton", "Save")]);

        // Allow Safari using window 1 (Docs A) and capture a valid look handle on A.
        let look_w1 = json!({"app": "Safari", "window": 1});
        let a = card(&r, LOOK, &look_w1);
        r.answered(LOOK, &look_w1, &a);
        let first = r.run(LOOK, &json!({"app": "Safari", "window": 1, "picture": true}));
        assert!(!first.error && first.image.is_some(), "normal allowed window should return picture");

        // 1. Window exceeding MAX_ADDRESS_SCAN (601 non-web-area chrome controls before a bank AXWebArea, with a benign
        // title) must fail closed in list_windows, ask(LOOK), run(LOOK), press_key and choose_menu_item, and on any
        // action targeting its controls.
        let mut oversized = vec![f("AXWindow", "Account Summary")];
        for i in 0..MAX_ADDRESS_SCAN {
            oversized.push(f("AXGroup", &format!("chrome {i}")));
        }
        let mut hidden_bank = f("AXWebArea", "Bank");
        hidden_bank.address = Some("https://kbiz.kasikornbank.com/".into());
        oversized.push(hidden_bank);
        s.add_window(SAFARI, "Account Summary", oversized);
        let look_w4 = json!({"app": "Safari", "window": 4});
        assert!(r.run(LIST, &json!({})).text.contains("4. (not shown)"));
        assert!(refused(&r, LOOK, &look_w4).contains("too many controls"));
        assert!(r.run(LOOK, &look_w4).error);
        s.focus_window(SAFARI, Some(3));
        assert!(!refused(&r, KEY, &json!({"app": "Safari", "key": "Escape"})).is_empty());
        assert!(!refused(&r, MENU, &json!({"app": "Safari", "menu": ["File", "Print…"]})).is_empty());

        // 2. Simulated accessibility read failure on window 1 fails closed everywhere (including click/set on an
        // already-looked control).
        s.focus_window(SAFARI, Some(0));
        s.fail_addresses(SAFARI, 0, true);
        assert!(r.run(LIST, &json!({})).text.contains("1. (not shown)"));
        assert!(!refused(&r, LOOK, &look_w1).is_empty());
        assert!(r.run(LOOK, &look_w1).error);
        assert!(!refused(&r, CLICK, &json!({"app": "Safari", "element_index": 3})).is_empty());
        assert!(!refused(&r, SET, &json!({"app": "Safari", "element_index": 4, "value": "hi"})).is_empty());
        assert!(!refused(&r, KEY, &json!({"app": "Safari", "key": "Escape"})).is_empty());
        assert!(!refused(&r, MENU, &json!({"app": "Safari", "menu": ["File", "Print…"]})).is_empty());
        s.fail_addresses(SAFARI, 0, false);

        // 3. Reordering BEFORE capture: [A (allowed), B (refused bank), C (allowed)], w = 1. A closes after tree_by_id
        // and before picture_by_id, moving B into index 0. picture_by_id looks up A's stable ID, so B is never captured
        // and no PNG is returned.
        let calls_before = s.calls().len();
        s.on_after_tree(|st| {
            st.close_window(SAFARI, 0);
        });
        let reordered_before = r.run(LOOK, &json!({"app": "Safari", "window": 1, "picture": true}));
        assert!(reordered_before.image.is_none(), "refused window B's picture must never be returned: {:?}", reordered_before);
        let new_calls = &s.calls()[calls_before..];
        let bank_id = crate::computer::stand::window_number(SAFARI, 1);
        assert!(!new_calls.iter().any(|c| c == &format!("picture {SAFARI} {bank_id}")), "captured bank window: {new_calls:?}");

        // 4. Reordering DURING capture: fresh [A2 (allowed), B2 (refused), C2 (allowed)] -> during picture_by_id, A2
        // and B2 close so allowed C2 slides into index 0. window_state_by_id looks up A2's stable ID (gone) rather
        // than validating C2 at index 0, so no PNG is returned.
        let (s2, r2) = room();
        s2.add_app(App { pid: SAFARI, name: "Safari".into(), bundle: "com.apple.Safari".into(), path: SAFARI_PATH.into(), mine: true });
        let mut pa = f("AXWebArea", "A2");
        pa.address = Some("https://example.com/a2".into());
        let mut pb = f("AXWebArea", "B2");
        pb.address = Some("https://kbiz.kasikornbank.com/".into());
        let mut pc = f("AXWebArea", "C2");
        pc.address = Some("https://example.com/c2".into());
        s2.add_window(SAFARI, "A2", vec![f("AXWindow", "A2"), pa]);
        s2.add_window(SAFARI, "B2", vec![f("AXWindow", "B2"), pb]);
        s2.add_window(SAFARI, "C2", vec![f("AXWindow", "C2"), pc]);
        let ask2 = card(&r2, LOOK, &look_w1);
        r2.answered(LOOK, &look_w1, &ask2);
        s2.on_picture(|st| {
            st.close_window(SAFARI, 0);
            st.close_window(SAFARI, 0);
        });
        let reordered_during = r2.run(LOOK, &json!({"app": "Safari", "window": 1, "picture": true}));
        assert!(reordered_during.error && reordered_during.image.is_none(), "post-check must not validate C2 at index 0: {:?}", reordered_during);
    }

    /// Click, menu and key asks carry the shell's risk class on `tool.computer.risk` (item 392); look, set and replace
    /// asks leave it absent, and every write still asks on its card as before.
    #[test]
    fn click_menu_and_key_asks_carry_risk_without_skipping_any_card() {
        let (s, r) = room();
        let look_ask = card(&r, LOOK, &json!({"app": "TextEdit"}));
        assert_eq!(look_ask.shown.risk, None);
        assert!(serde_json::to_value(&look_ask.shown).unwrap().get("risk").is_none());
        r.answered(LOOK, &json!({"app": "TextEdit"}), &look_ask);
        r.run(LOOK, &json!({"app": "TextEdit"}));

        // Click on a Thai pay button, a plain button, and an unlisted button ("Save"): all still ask on a card.
        s.change(TEXTEDIT, 0, 1, |x| x.label = "ชำระเงิน".into());
        let pay_click = card(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
        assert_eq!(pay_click.shown.risk.as_deref(), Some("pay"));
        assert_eq!(serde_json::to_value(&pay_click.shown).unwrap()["risk"], json!("pay"));

        s.change(TEXTEDIT, 0, 1, |x| x.label = "เปิด".into());
        let plain_click = card(&r, CLICK, &json!({"app": "TextEdit", "element_index": 2}));
        assert_eq!(plain_click.shown.risk.as_deref(), Some("plain"));

        // Typing (set and replace) keeps risk absent.
        let set_ask = card(&r, SET, &json!({"app": "TextEdit", "element_index": 6, "value": "Mint"}));
        assert_eq!(set_ask.shown.risk, None);
        let replace_ask = card(&r, SET, &json!({"app": "TextEdit", "element_index": 3, "value": "Hi"}));
        assert_eq!(replace_ask.shown.risk, None);

        // Menu asks carry risk across the menu path.
        let print_menu = card(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Print…"]}));
        assert_eq!(print_menu.shown.risk.as_deref(), Some("print"));
        let open_menu = card(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Open"]}));
        assert_eq!(open_menu.shown.risk.as_deref(), Some("plain"));
        let save_menu = card(&r, MENU, &json!({"app": "TextEdit", "menu": ["File", "Save…"]}));
        assert_eq!(save_menu.shown.risk.as_deref(), Some("unknown"));

        // Key asks carry risk from the chord and the focused control.
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Escape"})).shown.risk.as_deref(), Some("plain"));
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+P"})).shown.risk.as_deref(), Some("print"));
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Cmd+Return"})).shown.risk.as_deref(), Some("send"));
        s.change(TEXTEDIT, 0, 1, |x| x.label = "ลบข้อมูล".into());
        s.focus_control(TEXTEDIT, 0, Some(1));
        assert_eq!(card(&r, KEY, &json!({"app": "TextEdit", "key": "Return"})).shown.risk.as_deref(), Some("delete"));
    }
}
